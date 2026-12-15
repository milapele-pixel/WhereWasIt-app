import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { storage, readState, saveState, syncFiles } from "./storage.js";
import { recordSearch } from "./case-files.js";
import { matches, conflictingTypes } from "./match.js";
import { parkTimeZone } from "./public/park.js";

function requireValue(value, message = "Check your inputs and retry.") {
  if (!value) throw new Error(message);
}
function item(input, photoRequired = false) {
  const { description, place = "", time = "", date = "", clock = "", photo = "" } = input;
  requireValue(
    [description, place, time].every(
      (v) => typeof v === "string" && v.length <= 3000,
    ) && (photoRequired || description.trim()),
  );
  requireValue(
    typeof photo === "string" &&
      ((!photoRequired && !photo) || /^data:image\/jpeg;base64,[a-zA-Z0-9+/=]+$/.test(photo)),
    photoRequired ? "Add a photo of the found item." : "Choose a valid photo.",
  );
  requireValue(
    typeof date === "string" && (!date || (
      /^\d{4}-\d{2}-\d{2}$/.test(date) &&
      new Date(date).toJSON()?.slice(0, 10) === date
    )) &&
    typeof clock === "string" && (!clock || /^([01]\d|2[0-3]):[0-5]\d$/.test(clock)),
    "Choose a valid date and time.",
  );
  return { description, place, time, date, clock, photo };
}
function foundItem(input, place = "") {
  const day = new Intl.DateTimeFormat("sv-SE", {
    timeZone: parkTimeZone, year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date());
  return item({ description: input.description ?? "", photo: input.photo, place, date: day }, true);
}
async function refresh(state) {
  const available = state.finds.filter(
    (f) => !state.reports.some((r) => r.verified === f.id),
  );
  for (const report of state.reports) {
    if (report.verified) continue;
    const suggestions = await matches(
      report,
      available.filter((f) => !report.rejected.includes(f.id)),
    );
    report.links = suggestions.map(({ id, visual }) => ({ id, visual }));
    const candidate = report.lastSearch?.findId;
    if (candidate && available.some(f => f.id === candidate) && !report.rejected.includes(candidate)) {
      report.links = [
        { id: candidate, visual: "Worker-reported find" },
        ...report.links.filter(link => link.id !== candidate),
      ];
    }
  }
}
// Older cases can contain suggestions saved before type checks were introduced.
async function filterSavedSuggestions({ reports, finds }) {
  const byId = new Map(finds.map(find => [find.id, find]));
  for (const report of reports) {
    if (report.verified) continue;
    const kept = [];
    for (const link of report.links) {
      const find = byId.get(link.id);
      if (!find) continue;
      if (report.lastSearch?.findId === link.id || !(await conflictingTypes(report, find))) {
        kept.push(link);
      }
    }
    report.links = kept;
  }
}
function update(state, input) {
  const report = state.reports.find((r) => r.ref === input.ref);
  requireValue(report, "Unknown case");
  const { action, area = "", worker, id } = input;
  if (action === "return" && report.verified) {
    report.status = "Returned";
    return;
  }
  requireValue(!report.verified, "Already verified");
  if (action === "assign") {
    requireValue(
      ["Sam", "Alex"].includes(worker) && typeof area === "string",
      "Choose a worker.",
    );
    const searchArea = /^(unsure|unknown)$/i.test(area.trim()) ? "" : area.trim();
    requireValue(searchArea.length <= 3000, "Shorten the search area to 3,000 characters.");
    Object.assign(report, { area: searchArea, worker, assignmentId: randomUUID(), status: "Search assigned" });
    recordSearch(report, action);
  } else if (["check", "not-found", "found"].includes(action)) {
    requireValue(
      worker && report.worker === worker && area === report.area &&
        (action === "check" || input.assignmentId === report.assignmentId),
      "Refresh your assignment.",
    );
    if (area && !report.checks.includes(area)) report.checks.push(area);
    if (action === "check") {
      recordSearch(report, action);
      report.status = "Search active";
      return;
    }
    const found = action === "found";
    const findId = found ? randomUUID() : null;
    if (found) {
      requireValue(input.item, "Add a photo of the found item.");
      state.finds.unshift({ ...foundItem(input.item, area), id: findId });
    }
    recordSearch(report, action, findId);
    Object.assign(report, {
      worker: null,
      assignmentId: null,
      status: found ? "Found, desk review" : "Not found yet",
      lastSearch: { id: randomUUID(), worker, area, findId },
    });
  } else {
    requireValue(
      report.links.some((link) => link.id === id),
      "Refresh possible matches.",
    );
    if (action === "reject") {
      report.rejected.push(id);
      if (report.status === "Found, desk review" && report.lastSearch?.findId === id)
        report.status = "Reported";
    }
    else if (action === "verify") {
      requireValue(
        input.privateDetailChecked === true,
        "Confirm that you checked a private identifying detail with the guest.",
      );
      Object.assign(report, { verified: id, status: "Verified" });
    } else throw Error("Unknown action");
  }
}
async function handle(url, input) {
  const path = url.pathname;
  if (path === "/api/gmail") {
    const id = (await readFile(".local/gmail-client-id", "utf8").catch(() => "")).trim();
    return { clientId: /^\d+-[a-z0-9-]+\.apps\.googleusercontent\.com$/.test(id) ? id : "" };
  }
  if (path === "/api/info") return { storage };
  const state = await readState();
  const { reports, finds } = state;
  if (path === "/api/desk" || (path === "/api/action" && input?.action === "verify")) {
    await filterSavedSuggestions(state);
  }
  if (!input) {
    if (path === "/api/desk")
      return {
        finds,
        reports: reports.map(({ links, token, requestId, searchHistory, ...r }) => ({
          ...r,
          matches: r.verified ? [] : links.map((link) => ({
            ...finds.find((f) => f.id === link.id),
            ...link,
          })),
        })),
      };
    if (path === "/api/worker") {
      const name = url.searchParams.get("name");
      return {
        finds: [],
        reports: reports
          .filter((r) => r.worker && r.worker === name && !r.verified)
          .map(({ email, token, links, requestId, searchHistory, ...r }) => ({
            ...r,
            matches: [],
          })),
      };
    }
    const guest = reports.find((r) => path === "/api/status/" + r.token);
    requireValue(guest, "Case unavailable");
    return { ref: guest.ref, status: guest.status };
  }
  let result = { ok: true };
  if (path === "/api/reports") {
    const { requestId, email, known } = input;
    requireValue(
      typeof requestId === "string" &&
        requestId &&
        typeof email === "string" &&
        /^[^\s@]+@[^\s@]+$/.test(email),
    );
    const previous = reports.find((r) => r.requestId === requestId);
    if (previous) return { ref: previous.ref, token: previous.token };
    result = {
      ref: "W-" + String(reports.length + 1).padStart(3, "0"),
      token: randomUUID(),
    };
    reports.unshift({
      ...item(input),
      ...result,
      requestId,
      email,
      known,
      status: "Reported",
      checks: [],
      links: [],
      rejected: [],
    });
  } else if (path === "/api/finds") {
    finds.unshift({ ...foundItem(input), id: randomUUID() });
  } else if (path === "/api/action") update(state, input);
  else throw Error("Unknown operation");
  if (
    !["assign", "check", "not-found", "return"].includes(input.action) ||
    path !== "/api/action"
  )
    await refresh(state);
  await saveState(state);
  return result;
}
let queue = Promise.resolve();
const port = Number(process.env.PORT || 4173);
createServer(async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    const url = new URL(req.url, "http://localhost");
    if (!url.pathname.startsWith("/api/")) {
      const path = url.pathname;
      if (path === "/" || path === "/index.html" || /^\/(demo|report|desk|workers)\/$/.test(path)) {
        const target = path === "/" || path === "/index.html" ? "/demo" : path.slice(0, -1);
        res.writeHead(302, { Location: target + url.search });
        return res.end();
      }
      const file = ["/demo", "/report", "/desk", "/workers"].includes(path)
        ? "index.html" : path.slice(1);
      requireValue(/^[a-z]+\.(css|js|html|png)$/.test(file));
      const data = await readFile("public/" + file);
      res.setHeader(
        "Content-Type",
        file.endsWith("png")
          ? "image/png"
          : file.endsWith("js")
            ? "text/javascript"
            : file.endsWith("css")
              ? "text/css"
              : "text/html",
      );
      return res.end(data);
    }
    res.setHeader("Content-Type", "application/json");
    if (url.pathname === "/api/transcribe") {
      requireValue(
        req.method === "POST" &&
          req.headers["content-type"] === "application/octet-stream",
      );
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        requireValue(size <= 4 * 1024 * 1024, "Recording too long.");
        chunks.push(chunk);
      }
      requireValue(size && size % 4 === 0, "Invalid recording.");
      const { transcribe } = await import("./voice-server.js");
      const text = await transcribe(Buffer.concat(chunks));
      return res.end(JSON.stringify({ text }));
    }
    let input;
    if (req.method === "POST") {
      requireValue(req.headers["content-type"] === "application/json");
      let raw = "";
      req.setEncoding("utf8");
      for await (const part of req) {
        raw += part;
        requireValue(raw.length < 2500000);
      }
      input = JSON.parse(raw);
    }
    if (url.pathname === "/api/describe") {
      requireValue(input?.photo);
      const { photo } = item({ description: "Photo", photo: input.photo });
      const { describe } = await import("./match.js");
      const description = await describe(photo);
      return res.end(JSON.stringify({ description }));
    }
    if (url.pathname === "/api/update-draft") {
      requireValue(input, "Choose a report.");
      const { reports } = await readState();
      const report = reports.find(row => row.ref === input.ref);
      requireValue(report?.status === "Not found yet", "No search update is ready for this report.");
      const { makeUpdateDraft } = await import("./draft.js");
      return res.end(JSON.stringify(await makeUpdateDraft(report)));
    }
    const job = queue.then(() => handle(url, input));
    queue = job.catch(() => {});
    res.end(JSON.stringify(await job));
  } catch (error) {
    res.writeHead(400);
    res.end(JSON.stringify({ error: error.message }));
  }
}).listen(port, "127.0.0.1", () => {
  console.log("WhereWasIt http://127.0.0.1:" + port, storage);
  queue = readState().then(state => { syncFiles(state); })
    .catch(() => console.warn("Could not load cases for initial file sync."));
});
