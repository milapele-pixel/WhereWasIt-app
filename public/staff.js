import { api, photo, when } from "./common.js";
import { downloadMatchDraft, prepareGmail, createGmailDraft } from "./mail.js";
import { places, landmarks, center, zoom, officialMap, parkName } from "./park.js";

const workers = ["Sam", "Alex"];
const usableArea = (value) =>
  Boolean(value?.trim() && !/^(unsure|unknown)$/i.test(value.trim()));
const escape = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );

const maps = new WeakMap();

const symbols = {
  paths: "M3 5l6-2 6 2 6-2v16l-6 2-6-2-6 2zM9 3v16m6-14v16",
  aerial: "M2 5h20v14H2zM2 16l6-6 5 5 3-3 6 6M16 8h1",
  pin: "M12 22S4 14 4 9a8 8 0 1 1 16 0c0 5-8 13-8 13ZM9 9a3 3 0 1 0 6 0 3 3 0 0 0-6 0",
  castle: "M2 21V8l3-5 3 5v4h8V8l3-5 3 5v13ZM2 9h6m8 0h6M10 21v-4a2 2 0 0 1 4 0v4M12 12V2l3 2-3 1",
  carousel: "M12 5 2 11h20L12 5V2h3M5 11v9h14v-9M3 21h18M10 11v9m4-9v9",
  cafe: "M3 8h14v6a5 5 0 0 1-5 5H8a5 5 0 0 1-5-5zM17 9h2a3 3 0 1 1 0 6h-2M7 5V3m6 2V3M2 21h18",
  manor: "M2 11 12 3l10 8M5 9v12h14V9M10 21v-6h4v6M12 9v2M17 6V3h2v5",
  mountain: "M2 20 10 5l8 15Zm11-10 3-5 6 15h-4M7 11l3 2 3-2",
  globe: "M2 12a10 10 0 1 0 20 0 10 10 0 0 0-20 0m0 0h20M12 2q-8 10 0 20 8-10 0-20",
  bag: "M4 8h16l1 13H3zM8 11V7a4 4 0 0 1 8 0v4",
  add: "M3 7h5l2-3h4l2 3h5v13H3ZM12 10v7m-3.5-3.5h7",
  list: "M8 6h13M8 12h13M8 18h13M3 6h1m-1 6h1m-1 6h1",
};

function icon(key) {
  return `<svg class="ww-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${symbols[key]}"/></svg>`;
}

function landmarkIcon(name) {
  if (/castle/i.test(name)) return "castle";
  if (/carrou?sel/i.test(name)) return "carousel";
  if (/caf[eé]/i.test(name)) return "cafe";
  if (/manor/i.test(name)) return "manor";
  if (/mountain/i.test(name)) return "mountain";
  return "globe";
}

export function parsePin(value) {
  const coordinates = /^Pin:\s*(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)(?:\s+.*)?$/is.exec(value?.trim());
  if (!coordinates) return null;
  const lat = Number(coordinates[1]);
  const lng = Number(coordinates[2]);
  return Math.abs(lat) <= 85 && Math.abs(lng) <= 180 ? { lat, lng } : null;
}

function removeMap(container) {
  maps.get(container)?.map.remove();
  maps.delete(container);
}

export function parkMap(container, selectedPlace, onPick, report) {
  const active = maps.get(container);
  if (active && active.onPick === onPick && active.report === report && container.contains(active.map.getContainer())) {
    active.map.invalidateSize();
    active.select(selectedPlace);
    return active.select;
  }
  removeMap(container);
  container.innerHTML = `<div class="park-atlas" aria-label="${escape(parkName)} landmarks" role="region"></div>
    <div class="ww-map-footer">
      <span class="ww-location-icon">${icon("pin")}</span>
      <span class="ww-map-status" role="status"></span>
      <a target="_blank" rel="noopener noreferrer" href="${escape(officialMap)}">Official park map ↗</a>
    </div>`;
  const viewport = container.querySelector(".park-atlas");
  const status = container.querySelector(".ww-map-status");
  const L = window.L;
  if (!L) {
    viewport.hidden = true;
    status.textContent = "Map unavailable. Use the landmark list.";
    return;
  }
  const map = L.map(viewport, { scrollWheelZoom: false, minZoom: 14, maxZoom: 19 });
  const selected = parsePin(selectedPlace) || landmarks.find(point => point.name === selectedPlace);
  map.setView(selected ? [selected.lat, selected.lng] : center, zoom);
  if (!selected) {
    map.fitBounds(landmarks.map(point => [point.lat, point.lng]), {
      padding: [32, 35], maxZoom: zoom,
    });
  }
  const tiles = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
    maxZoom: 19,
  });
  const aerial = L.tileLayer("https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=ORTHOIMAGERY.ORTHOPHOTOS&STYLE=normal&TILEMATRIXSET=PM&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}&FORMAT=image/jpeg", {
    attribution: 'Orthoimagery © <a href="https://geoservices.ign.fr/bdortho">IGN France</a>',
    maxZoom: 19,
  });
  const warning = document.createElement("span");
  status.after(warning);
  for (const layer of [tiles, aerial]) {
    layer.on("tileerror", () => {
      if (!map.hasLayer(layer)) return;
      if (layer === aerial) {
        map.removeLayer(aerial);
        tiles.addTo(map);
        warning.textContent = "Aerial imagery unavailable. Showing paths.";
      } else {
        warning.textContent = "Tiles unavailable. Try the landmark list.";
      }
    });
    layer.on("add", () => { warning.textContent = ""; });
  }
  aerial.addTo(map);
  const landmarkLayer = L.layerGroup().addTo(map);
  const layers = L.control.layers({
    [icon("paths") + "Paths"]: tiles,
    [icon("aerial") + "Aerial"]: aerial,
  }, {[icon("pin") + "Landmarks"]: landmarkLayer}, {
    collapsed: false,
  }).addTo(map);
  const toolbar = layers.getContainer();
  toolbar.classList.add("ww-layers");
  viewport.before(toolbar);
  const pins = landmarks.map(({name, lat, lng}, index) => {
    const labels = [];
    if (report?.place === name) labels.push("Guest clue");
    if (report?.area === name) labels.push("Assigned");
    const checked = report?.checks.includes(name);
    if (checked) labels.push("Checked");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "ww-pin" + (checked ? " ww-checked" : "");
    const label = [name, ...labels].join(" · ");
    button.setAttribute("aria-label", label);
    button.innerHTML = icon(landmarkIcon(name));
    button.style.setProperty("--pin-color", ["#6bb3c9", "#f7ac39", "#fe805f", "#8570ba", "#f45572", "#359797"][index % 6]);
    const marker = L.marker([lat,lng], {
      keyboard: false,
      riseOnHover: true,
      icon: L.divIcon({className: "ww-marker", html: button, iconSize: [36,36]}),
    }).addTo(landmarkLayer);
    marker.bindTooltip(escape(label), {direction:"top", offset:[0,-18], className:"ww-landmark"});
    button.onfocus = () => marker.openTooltip();
    button.onblur = () => {
      if (button.getAttribute("aria-pressed") !== "true") marker.closeTooltip();
    };
    button.onclick = event => {
      event.stopPropagation();
      if (!onPick) {
        marker.openTooltip();
        return;
      }
      select(name);
      onPick(name);
    };
    return {name, marker, button, label};
  });
  // Keep the original guest location visible when staff move their search area.
  const history = new Map();
  for (const place of new Set([report?.place, report?.area, ...(report?.checks ?? [])])) {
    const point = parsePin(place);
    if (!point) continue;
    const labels = [];
    if (place === report.place) labels.push("Guest clue");
    if (place === report.area) labels.push("Assigned");
    if (report.checks.includes(place)) labels.push("Checked");
    const label = labels.join(" · ");
    const marker = L.circleMarker(point, {
      radius: 8, color: "white", weight: 3, fillOpacity: 1,
      fillColor: report.checks.includes(place) ? "#097344" : "#0067a6",
      interactive: false,
    }).bindTooltip(label, {permanent:true, direction:"top", offset:[0,-10]});
    history.set(place, {label, marker});
  }
  const pinpoint = L.marker(center, {
    draggable: Boolean(onPick),
    autoPan: true,
    zIndexOffset: 1200,
    title: onPick ? "Drag to adjust the location" : "Search location",
    icon: L.divIcon({className: "ww-pinpoint", iconSize:[32,32], iconAnchor:[16,37]}),
  });
  function choosePoint({lat, lng}) {
    const place = `Pin: ${lat.toFixed(6)}, ${lng.toFixed(6)}`;
    select(place);
    onPick(place);
  }
  if (onPick) {
    map.on("click", event => choosePoint(event.latlng.wrap()));
    pinpoint.on("dragend", () => choosePoint(pinpoint.getLatLng().wrap()));
  }
  function select(place) {
    const selectedPin = pins.find(pin => pin.name === place);
    const point = parsePin(place);
    const hint = onPick ? "Tap anywhere to drop a pin." : selectedPlace || parkName;
    container.querySelector(".ww-location-icon").innerHTML = icon(selectedPin ? landmarkIcon(place) : "pin");
    status.textContent = selectedPin?.label || hint;
    for (const [location, {marker}] of history) {
      if (location === place) marker.remove();
      else if (!map.hasLayer(marker)) marker.addTo(map);
    }
    if (point) {
      const label = history.get(place)?.label;
      status.textContent = [label, place, onPick ? "Drag pin to adjust." : ""].filter(Boolean).join(" · ");
      pinpoint.setLatLng(point).addTo(map);
      map.panInside(point, {padding:[48,65], animate:false});
    } else {
      pinpoint.remove();
    }
    for (const pin of pins) {
      const active = pin.name === place;
      pin.button.setAttribute("aria-pressed", String(active));
      pin.marker.setZIndexOffset(active ? 800 : 0);
      if (active) {
        map.panTo(pin.marker.getLatLng(), {animate:false});
        pin.marker.openTooltip();
      } else {
        pin.marker.closeTooltip();
      }
    }
  }
  maps.set(container, {map, select, onPick, report});
  select(selectedPlace);
  return select;
}

function item(record) {
  return `${record.photo ? `<img alt="Item" src="${escape(record.photo)}">` : ""}
    <strong>${escape(record.description || "Found item")}</strong>
    <small>${[record.place, when(record)].filter(Boolean).map(escape).join(" · ")}</small>`;
}

function statusText(report, desk) {
  return desk && report.status === "Not found yet" && report.matches.length
    ? "Not found; check for a match"
    : report.status;
}

function emailDraft(report, find) {
  const pickup = Boolean(report.verified);
  const key = report.ref + "/" + (pickup ? "pickup/" + report.verified : find?.id ?? "update");
  const title = pickup ? "Pickup" : find ? "Possible match" : "Search update";
  return `<div class="ww-email-draft" data-ref="${escape(key)}" data-find="${escape(find?.id || "")}">
    <h3>${title} email draft</h3>
    <label>To<input name="recipient" value="${escape(report.email)}" readonly></label>
    <label>Subject<input name="subject"></label>
    <label>Message<textarea name="body" rows="6"></textarea></label>
    <div class="ww-row">
      ${find?.photo ? '<button type="button" class="ww-open-email">Save Gmail draft</button>'
        : '<a class="ww-open-email" target="_blank" rel="noopener noreferrer">Open Gmail ↗</a>'}
      ${find?.photo ? `<a class="ww-photo" download="${escape(report.ref)}-found-item.jpg" href="${escape(find.photo)}">Download photo</a>` : ""}
      <button type="button" class="secondary ww-copy-email">Copy message</button>
    </div>
    ${find?.photo ? `<small>Saving uploads the message and this photo to Gmail Drafts. Nothing is sent.</small>
      <a class="ww-inbox" hidden target="_blank" rel="noopener noreferrer" href="https://mail.google.com/mail/#drafts">Open Gmail Drafts ↗</a>
      <button type="button" class="secondary ww-download">Download email with photo</button>` : ""}
    <p class="ww-draft-feedback" role="status"></p>
  </div>`;
}

function comparisons(report, finds) {
  if (report.verified) {
    const found = finds.find((find) => find.id === report.verified);
    return `<section class="ww-matches">${found ? item(found) : ""}
      ${emailDraft(report, found)}
      ${report.status === "Returned" ? "" : '<button data-action="return">Mark returned</button>'}</section>`;
  }
  return `<section class="ww-matches">
    <h3>Possible matches</h3>
    ${report.matches.length ? "" : "<p>No match logged yet. This search stays open.</p>"}
    ${report.matches
      .map(
        (find) => `<div class="ww-match">
      <div class="ww-pair"><div><small>Guest report</small>${item(report)}</div>
      <div><small>Found item</small>${item(find)}</div></div>
      <p>${escape(find.visual || "Text comparison")}</p>
      ${emailDraft(report, find)}
      <label><input type="checkbox"> I checked a private identifying detail with the guest</label>
      <div class="ww-row"><button data-action="verify" data-id="${escape(find.id)}" disabled>Verify match</button>
      <button class="secondary" data-action="reject" data-id="${escape(find.id)}">Reject</button></div></div>`,
      )
      .join("")}
    ${!report.matches.length ? emailDraft(report) : ""}
    </section>`;
}

export function staff(root, role) {
  const desk = role === "desk";
  let name = workers[0];
  let selected;
  let lastSnapshot;
  let busy = false;
  let loading = false;
  let completion;
  let showFinds = false;
  let latestData;
  const drafts = new Map();
  let clientId = "";
  if (desk) api("/api/gmail").then(config => {
    clientId = config.clientId;
    if (clientId) prepareGmail();
  }).catch(() => {});
  root.innerHTML = `<div class="ww-staff">
    <div class="ww-row"><h1>${desk ? "Lost & found" : "Check next"}</h1>
      ${desk ? "" : '<select aria-label="Worker"><option>Sam</option><option>Alex</option></select>'}
      <button class="ww-log">${icon("add")} Log a find</button></div>
    ${desk ? `<div class="ww-sections" role="group" aria-label="Desk sections">
      <button class="secondary" aria-pressed="true">Guest reports</button>
      <button class="secondary" aria-pressed="false" data-finds>Found items <span></span></button>
    </div>` : ""}
    <form class="ww-form" hidden>
      <h2>Log a found item</h2>
      <label>Photo (required)<input name="image" type="file" accept="image/*" required></label>
      <label>Description (optional)<textarea name="description" rows="3" maxlength="500"></textarea></label>
      <button>Save find</button> <button type="button" class="secondary">Cancel</button>
    </form>
    <datalist id="ww-places">${places.map((place) => `<option>${place}</option>`).join("")}</datalist>
    <p role="status"></p><div class="ww-board"></div></div>`;
  const shell = root.querySelector(".ww-staff");
  const board = shell.querySelector(".ww-board");
  const message = shell.querySelector("[role=status]");
  const form = shell.querySelector("form");
  const sections = shell.querySelectorAll(".ww-sections button");
  sections.forEach(button => {
    button.onclick = () => {
      showFinds = button.hasAttribute("data-finds");
      sections.forEach(tab => tab.setAttribute("aria-pressed", tab === button));
      message.textContent = "";
      if (latestData) render(latestData);
    };
  });
  function showFindForm(report) {
    completion = report;
    form.reset();
    form.querySelector("h2").textContent = report ? "Report found · " + report.ref : "Log a found item";
    form.querySelector("button").textContent = report ? "Send find to desk" : "Save find";
    form.hidden = false;
    form.elements.image.focus();
  }
  shell.querySelector(".ww-log").onclick = () => {
    if (form.hidden) showFindForm();
    else form.elements.image.focus();
  };
  form.querySelector("[type=button]").onclick = () => {
    form.hidden = true;
    completion = undefined;
  };
  if (!desk)
    shell.querySelector("select").onchange = (event) => {
      name = event.target.value;
      form.hidden = true;
      completion = undefined;
      selected = null;
      removeMap(board.querySelector(".ww-map"));
      board.replaceChildren();
      lastSnapshot = null;
      refresh();
    };

  async function save(button, task) {
    if (busy) return;
    busy = button.disabled = true;
    message.textContent = "Saving…";
    try {
      message.textContent = await task();
      lastSnapshot = null;
    } catch (error) {
      message.textContent = error.message;
    } finally {
      busy = button.disabled = false;
      refresh();
    }
  }
  form.onsubmit = (event) => {
    event.preventDefault();
    save(event.submitter || form.querySelector("button"), async () => {
      const { description, image } = form.elements;
      const report = completion;
      const foundItem = {
        description: description.value.trim(),
        photo: await photo(image.files[0]),
      };
      if (report) {
        await api("/api/action", {
          action: "found", ref: report.ref, area: report.area,
          worker: report.worker, assignmentId: report.assignmentId, item: foundItem,
        });
      } else {
        await api("/api/finds", foundItem);
      }
      form.reset();
      form.hidden = true;
      completion = undefined;
      return report ? "Find sent to the desk for review." : "Found item logged.";
    });
  };

  function render({ reports, finds }) {
    const activeDraftField = board.querySelector(
      '.ww-email-draft :is([name="subject"], [name="body"]):focus',
    );
    removeMap(board.querySelector(".ww-map"));
    if (desk) {
      const owned = new Set(reports.map(row => row.verified).filter(Boolean));
      const unclaimed = finds.filter(find => !owned.has(find.id));
      shell.querySelector("[data-finds] span").textContent = unclaimed.length;
      if (showFinds) {
        board.innerHTML = unclaimed.length
          ? `<div class="ww-inventory">${unclaimed.map(find => `<article>${item(find)}</article>`).join("")}</div>`
          : `<p class="ww-empty">${icon("bag")}No unclaimed items.</p>`;
        return;
      }
    }
    const report = reports.find((row) => row.ref === selected) || reports[0];
    if (!report) {
      board.innerHTML = `<p class="ww-empty">${icon("bag")}${desk ? "No reports yet." : "No searches assigned to " + name + "."}</p>`;
      return;
    }
    selected = report.ref;
    const area = report.area ?? (usableArea(report.place) ? report.place : "");
    const closed = report.verified || report.status === "Returned";
    board.innerHTML = `<div class="ww-queue">
      ${reports
        .map(
          (
            row,
          ) => `<button class="secondary" aria-pressed="${row.ref === selected}">
        <small>${escape(row.ref)} · ${escape(statusText(row, desk))}</small>
        <strong>${escape(row.description)}</strong><span>${icon("pin")}${escape(row.area || row.place || "Unknown place")}</span></button>`,
        )
        .join("")}
      </div>
      <article class="ww-detail">
        <small>${escape(selected)} · ${escape(statusText(report, desk))}</small>
        <h2>${escape(report.description)}</h2>
        ${report.photo ? `<img src="${escape(report.photo)}" alt="Guest item">` : ""}
        <p>${report.known ? "Lost at" : "Last remembered at"} <b>${escape(report.place || "Unknown")}</b>${when(report) ? " · " + escape(when(report)) : ""}</p>
        <div class="ww-row"><strong>${report.worker ? escape(report.worker) + " · " + escape(area || "General search") : report.lastSearch ? "Last checked by " + escape(report.lastSearch.worker) : "Unassigned"}</strong>
          <button class="secondary ww-switch">${icon("list")} Show list</button></div>
        <div class="ww-map"></div>
        <div class="ww-list" hidden>${[
          ...new Set([...places, area, report.place, ...report.checks].filter(Boolean)),
        ]
          .map(
            (place) =>
              `<p>${places.includes(place) ? places.indexOf(place) + 1 + ". " : ""}${escape(place)}${place === report.place ? " · Guest clue" : ""}${place === report.area ? " · Assigned" : ""}${report.checks.includes(place) ? " · Checked" : ""}</p>`,
          )
          .join("")}</div>
        <p>Checked · ${escape(report.checks.join(", ") || "None yet")}</p>
        ${
          closed
            ? ""
            : desk
              ? `<div class="ww-row">
          <input aria-label="Search area" maxlength="3000" list="ww-places" placeholder="Search area (optional)" value="${escape(area)}">
          <select aria-label="Assign to">${workers.map((worker) => `<option ${worker === report.worker ? "selected" : ""}>${worker}</option>`).join("")}</select>
          <button data-action="assign">Assign</button></div>`
              : '<div class="ww-row"><button type="button" class="ww-found">Found item</button><button type="button" class="secondary" data-action="not-found">Not found</button></div>'
        }
        ${desk ? comparisons(report, finds) : ""}
      </article>`;
    board.querySelectorAll(".ww-queue button").forEach((button, index) => {
      button.onclick = () => {
        selected = reports[index].ref;
        if (completion && completion.ref !== selected) {
          form.hidden = true;
          completion = undefined;
        }
        message.textContent = "";
        render({ reports, finds });
      };
    });
    const map = board.querySelector(".ww-map");
    const list = board.querySelector(".ww-list");
    const areaInput = board.querySelector('[aria-label="Search area"]');
    const foundButton = board.querySelector(".ww-found");
    if (foundButton) foundButton.onclick = () => showFindForm(report);
    const mapLocation = desk && parsePin(report.place) ? report.place : area;
    parkMap(map, mapLocation, null, report);
    board.querySelector(".ww-switch").onclick = (event) => {
      map.hidden = !map.hidden;
      list.hidden = !map.hidden;
      if (!map.hidden) maps.get(map)?.map.invalidateSize();
      event.currentTarget.innerHTML = map.hidden ? icon("paths") + " Show map" : icon("list") + " Show list";
    };
    board.querySelectorAll(".ww-match").forEach((card) => {
      card.querySelector('input[type="checkbox"]').onchange = (event) => {
        card.querySelector('[data-action="verify"]').disabled = !event.target.checked;
      };
    });
    board.querySelectorAll(".ww-email-draft").forEach(draftPanel => {
      const find = report.verified
        ? finds.find(candidate => candidate.id === report.verified)
        : report.matches.find(candidate => candidate.id === draftPanel.dataset.find);
      const key = draftPanel.dataset.ref;
      if (!drafts.has(key)) {
        const draft = {};
        if (find && !report.verified) {
          draft.subject = "Possible match for your lost item · " + report.ref;
          const question = find.photo
            ? "Is this the item you’re looking for? Please see the attached photo."
            : "Could you confirm whether this is yours?\n\n" + find.description;
          draft.body = `Hello,\n\nWe’ve found an item that could match your description. ${question}\n\nPlease reply with a detail that would help us confirm it belongs to you.\n\nGuest Services`;
        } else if (report.verified) {
          draft.subject = "Your lost item · " + report.ref;
          draft.body = `Hello,\n\nWe found your item! Please bring your reference ${report.ref} to the park’s lost and found desk to arrange pickup.\n\nGuest Services`;
        } else {
          draft.subject = "Update on your lost item · " + report.ref;
          draft.body = `Hello,\n\nWe haven’t found your lost item yet. Your report is still open, and we’ll contact you if we find it.\n\nReported item: ${report.description}\n\nGuest Services`;
        }
        drafts.set(key, draft);
      }
      const draft = drafts.get(key);
      const subject = draftPanel.querySelector('[name="subject"]');
      const body = draftPanel.querySelector('[name="body"]');
      const openEmail = draftPanel.querySelector(".ww-open-email");
      const download = draftPanel.querySelector(".ww-download");
      if (download) download.onclick = () => downloadMatchDraft(report, draft, find.photo);
      const feedback = draftPanel.querySelector(".ww-draft-feedback");
      const inbox = draftPanel.querySelector(".ww-inbox");
      function showSaveState() {
        openEmail.disabled = Boolean(draft.saving || draft.saved);
        subject.disabled = body.disabled = Boolean(draft.saving);
        inbox.hidden = !draft.saved && !draft.failure;
        feedback.textContent = draft.saving ? "Saving with photo…"
          : draft.saved ? "Saved with photo. Check Drafts in the account you selected."
          : draft.failure || "";
      }
      if (inbox) openEmail.onclick = () => {
        if (draft.saving || draft.saved) return;
        if (!clientId) {
          feedback.textContent = "Gmail isn’t configured. Download the email with photo instead.";
          return;
        }
        updateDraftLink();
        draft.saving = createGmailDraft(clientId, report, { subject: draft.subject, body: draft.body }, find.photo)
          .then(() => { draft.saved = true; })
          .catch(error => { draft.failure = error.message; })
          .finally(() => { delete draft.saving; });
        showSaveState();
        draft.saving.then(showSaveState);
      };
      function updateDraftLink() {
        if (inbox && (subject.value !== draft.subject || body.value !== draft.body)) {
          draft.saved = false;
          draft.failure = "";
          showSaveState();
        }
        draft.subject = subject.value;
        draft.body = body.value;
        if (inbox) return;
        const params = new URLSearchParams({
          view: "cm", fs: "1", to: report.email, su: draft.subject, body: draft.body,
        });
        openEmail.href = "https://mail.google.com/mail/?" + params;
      }
      const copy = draftPanel.querySelector(".ww-copy-email");
      function populateDraft() {
        subject.value = draft.subject;
        body.value = draft.body;
        subject.disabled = body.disabled = copy.disabled = false;
        openEmail.hidden = false;
        feedback.textContent = draft.source === "ai" ? "AI draft. Review before sending." : "";
        updateDraftLink();
        if (inbox) {
          showSaveState();
          draft.saving?.then(showSaveState);
        }
      }
      populateDraft();
      subject.oninput = body.oninput = () => {
        draft.edited = true;
        updateDraftLink();
      };
      // The standard update stays usable while the local model starts.
      if (!find && !report.verified && report.status === "Not found yet" && !draft.edited) {
        if (!draft.suggestion) {
          draft.suggestion = api("/api/update-draft", { ref: report.ref }).catch(() => null);
        }
        draft.suggestion.then(result => {
          if (result?.source !== "ai" || draft.edited || !draftPanel.isConnected ||
              draftPanel.contains(document.activeElement)) return;
          Object.assign(draft, result);
          populateDraft();
        });
      }
      copy.onclick = async () => {
        try {
          await navigator.clipboard.writeText(body.value);
          feedback.textContent = "Message copied.";
        } catch {
          feedback.textContent = "Couldn’t copy automatically. Select and copy the message.";
        }
      };
      if (activeDraftField?.closest(".ww-email-draft").dataset.ref === key) {
        const field = activeDraftField.name === "subject" ? subject : body;
        field.focus({ preventScroll: true });
        field.setSelectionRange(
          activeDraftField.selectionStart,
          activeDraftField.selectionEnd,
          activeDraftField.selectionDirection,
        );
      }
    });
    board.querySelectorAll("[data-action]").forEach((button) => {
      button.onclick = () => {
        const { action, id } = button.dataset;
        const privateDetailChecked = action === "verify"
          ? button.closest(".ww-match").querySelector('input[type="checkbox"]').checked
          : undefined;
        if (privateDetailChecked === false) return;
        save(button, async () => {
          const worker = desk ? board.querySelector("select")?.value : name;
          await api("/api/action", {
            ref: report.ref,
            action,
            id,
            worker,
            assignmentId: report.assignmentId,
            area: areaInput?.value.trim() ?? area,
            privateDetailChecked,
          });
          if (action === "not-found") {
            if (completion?.ref === report.ref) {
              form.hidden = true;
              completion = undefined;
            }
            return "Search result sent back to the desk.";
          }
          return "Case updated.";
        });
      };
    });
  }

  async function refresh() {
    if (busy || loading || !shell.isConnected) return;
    loading = true;
    const requested = name;
    try {
      const data = await api(desk ? "/api/desk" : "/api/worker?name=" + name);
      const snapshot = JSON.stringify(data);
      if (requested === name && !busy && snapshot !== lastSnapshot) {
        latestData = data;
        render(data);
        lastSnapshot = snapshot;
      }
    } catch (error) {
      message.textContent = error.message;
    } finally {
      loading = false;
    }
  }
  const interval = setInterval(
    () => (shell.isConnected ? refresh() : clearInterval(interval)),
    4000,
  );
  return refresh();
}
