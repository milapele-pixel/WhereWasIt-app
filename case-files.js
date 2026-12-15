import { createHash } from "node:crypto";

// Explicit fields keep contact details, access tokens and internal IDs out of summaries.
function details({ description, place, date, time, clock }) {
  return { description, place, date, comment: time, clock };
}

function searchEvent({ worker, area, findId }) {
  return { worker, area, action: findId ? "found" : "not-found", findId };
}

export function recordSearch(report, action, findId) {
  report.searchHistory ??= report.lastSearch ? [searchEvent(report.lastSearch)] : [];
  report.searchHistory.push({
    at: new Date().toISOString(), action, worker: report.worker, area: report.area, findId,
  });
}

export function caseFiles({ reports, finds }) {
  const files = new Map();
  function json(path, value) {
    files.set(path, Buffer.from(JSON.stringify(value, null, 2) + "\n"));
  }
  function photo(path, item) {
    if (!item.photo) return null;
    files.set(path, Buffer.from(item.photo.split(",")[1], "base64"));
    return path;
  }
  for (const find of finds) {
    if (!/^[\w-]+$/.test(find.id)) throw Error("Invalid find ID");
    const base = "found-items/" + find.id;
    json(base + ".json", {
      id: find.id, ...details(find), photo: photo(base + ".jpg", find),
      verifiedReport: reports.find(r => r.verified === find.id)?.ref ?? null,
    });
  }
  for (const report of reports) {
    const { ref, status, worker, area, checks, lastSearch, verified } = report;
    if (!/^W-\d+$/.test(ref)) throw Error("Invalid report reference");
    const history = "search-history/" + ref + ".json";
    const assignedTo = verified ? null : worker ?? null;
    json(history, {
      ref, assignedTo, area: assignedTo ? area : null,
      checkedAreas: checks,
      events: report.searchHistory ?? (lastSearch ? [searchEvent(lastSearch)] : []),
    });
    json("reports/" + ref + ".json", {
      ref, status, ...details(report), exactLocation: report.known,
      photo: photo("photos/" + ref + ".jpg", report),
      searchHistory: history,
      verifiedItem: verified ? "found-items/" + verified + ".json" : null,
    });
  }
  return files;
}

// One writer, with newer snapshots replacing queued ones. A failed copy must
// never cause a successful case submission to be submitted again.
export function createFileSync(write, retryMs = 30000) {
  const synced = new Map();
  let latest, running, retry;
  async function flush() {
    while (latest) {
      const state = latest;
      latest = null;
      try {
        const files = [...caseFiles(state)];
        const failures = [];
        async function copy() {
          while (files.length && !failures.length) {
            const [path, bytes] = files.pop();
            const hash = createHash("sha256").update(bytes).digest("hex");
            if (synced.get(path) === hash) continue;
            try {
              await write(path, bytes, !synced.has(path));
              synced.set(path, hash);
            } catch (error) {
              synced.delete(path);
              failures.push(error);
            }
          }
        }
        await Promise.all(Array.from({ length: 4 }, copy));
        if (failures.length) throw failures[0];
      } catch {
        console.warn("Case file sync incomplete. Retrying in the background.");
        latest ??= state;
        retry = setTimeout(() => schedule(latest), retryMs);
        retry.unref();
        break;
      }
    }
    running = null;
  }
  function schedule(state) {
    clearTimeout(retry);
    latest = state;
    running ??= Promise.resolve().then(flush);
    return running;
  }
  return schedule;
}
