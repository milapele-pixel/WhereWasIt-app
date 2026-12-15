import { setupVoice } from "./voice.js";
import { api, photo, when } from "./common.js";
import { parkMap } from "./staff.js";

import { places } from "./park.js";

const prompts = [
  [
    "What did you lose?",
    "Include the colour, brand or a detail that makes it yours.",
  ],
  [
    "Do you know where you lost it?",
    "Tap anywhere on the map, even on a path between rides. Drag the pin to adjust it.",
  ],
  [
    "Check your report",
    "Check the details and leave an email so the park team can reach you.",
  ],
];

// All three steps share a single form so that edits survive back navigation.
export function guest(root) {
  if (location.hash.startsWith("#case/")) {
    receipt(root, location.hash.slice(6));
    return;
  }
  root.innerHTML = `
    <form class="guest-ticket" novalidate>
      <div class="guest-cover">
        <div class="guest-banner">Lost item report</div>
        <h1></h1>
        <img src="/carousel.png" alt="" class="guest-carousel">
      </div>
      <div class="guest-panel">
        <div class="guest-steps">
          <span id="step-label"></span>
          <div class="guest-progress" aria-hidden="true"><span></span><span></span><span></span></div>
        </div>
      <section>
        <label for="guest-description">Item description</label>
        <p class="guest-tip"></p>
        <div class="voice-field">
          <textarea id="guest-description" required maxlength="700" name="description" rows="3" placeholder="Describe your item…"></textarea>
          <button type="button" class="secondary" data-speak="description"></button>
        </div>
        <div id="photo-feedback" aria-live="polite"></div><div id="preview" hidden><img alt="Your item"><button type="button" class="secondary">Remove photo</button></div>
      </section>
      <section hidden>
        <strong id="location-question">How well do you remember the spot? <span class="required-mark">*</span></strong>
        <div class="guest-tools guest-location-choices" role="group" aria-labelledby="location-question">
          <button type="button" class="secondary" data-known="yes" aria-pressed="false">Exact spot</button>
          <button type="button" class="secondary" data-known="no" aria-pressed="false">Last seen</button>
          <button type="button" class="secondary" data-known="unsure" aria-pressed="false">Unsure</button>
        </div>
        <p class="guest-tip"></p>
        <div id="guest-map"></div>
        <div id="clues">
          <label for="guest-place">Location</label>
          <div class="voice-field">
            <textarea id="guest-place" name="place" rows="2" maxlength="160" placeholder="Type a place or choose below"></textarea>
            <button type="button" class="secondary" data-speak="place"></button>
          </div>
          <div class="guest-places" id="place-suggestions" hidden></div>
          <details><summary>Choose a landmark</summary>
          <div class="guest-places">
            ${places.map((place) => `<button type="button">${place}</button>`).join("")}
          </div>
          </details>
          <label for="guest-date">Date <span class="required-mark">*</span></label>
          <input id="guest-date" name="date" type="date" required>
          <label for="guest-comment">Comment</label>
          <div class="voice-field">
            <textarea name="comment" id="guest-comment" maxlength="700" rows="3" placeholder="Anything else that could help us find it?"></textarea>
            <button type="button" class="secondary" data-speak="comment"></button>
          </div>
        </div>
      </section>
      <section hidden>

        <p class="guest-tip"></p>
        <img id="review-photo" alt="Your item" hidden>
        <label for="review-text">What you lost</label>
        <textarea rows="3" maxlength="700" id="review-text"></textarea>
        <p id="review-clues"></p>
        <label for="guest-email">Email for updates</label>
        <input type="email" name="email" id="guest-email" required autocomplete="email" placeholder="you@example.com">
      </section>
      <div role="status"></div>
      <footer>
        <button type="button" class="secondary" id="previous">← Back</button>
        <button type="submit"></button>
        <button type="button" class="secondary" id="attach"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 6h4l2-3h6l2 3h4q1 0 1 1v12q0 1-1 1H3q-1 0-1-1V7q0-1 1-1Z"/><circle cx="12" cy="13" r="4"/></svg>Add photo</button>
        <input type="file" accept="image/*" hidden>
      </footer>
      </div>
    </form>`;
  const form = root.querySelector("form");
  const find = (selector) => form.querySelector(selector);
  const { description, place, date, comment, email } = form.elements;
  form.addEventListener("keydown", event => {
    if (event.key === "Enter" && !event.isComposing && event.target.matches("input[type=email], input[type=date]"))
      event.preventDefault();
  });
  const message = find("[role=status]");
  const next = find("[type=submit]");
  const previous = find("#previous");
  const review = find("#review-text");
  const map = find("#guest-map");
  const suggestions = find("#place-suggestions");

  const requestId = crypto.randomUUID();
  let step = 0;
  let locationChoice;
  let picture = "";
  const cancelVoice = setupVoice(form, message);

  function show(index) {
    cancelVoice?.();
    step = index;
    message.textContent = "";
    form
      .querySelectorAll(".guest-panel > section")
      .forEach((section, i) => (section.hidden = index !== i));
    find(".guest-cover h1").textContent = prompts[index][0];
    find(".guest-panel > section:not([hidden]) .guest-tip").textContent = prompts[index][1];
    find("#step-label").textContent = `Step ${step + 1} of 3`;
    find(".guest-progress").querySelectorAll("span").forEach((segment, i) => {
      segment.classList.toggle("filled", i <= step);
    });
    previous.hidden = !step;
    find("#attach").hidden = step !== 0 || Boolean(picture);
    next.textContent = step === 2 ? "Submit report" : "Continue";
    if (step === 1) refreshPlaces();
    if (index > 0) form.scrollIntoView({ block: "start" });
    if (step === 2) {
      review.value = description.value;
      find("#review-photo").hidden = !picture;
      if (picture) find("#review-photo").src = picture;
      find("#review-clues").textContent = [
        ...(locationChoice === "unsure"
          ? ["Location unsure"]
          : [locationChoice === "yes" ? "Lost at" : "Last seen", place.value.trim()]),
        when({ date: date.value, time: comment.value }),
      ].filter(Boolean).join(" · ");
    }
  }
  show(0);
  previous.onclick = () => show(step - 1);
  review.oninput = () => (description.value = review.value);

  window.addEventListener("hashchange", () => cancelVoice?.(), { once: true });

  const picker = find("#attach + input");
  const feedback = find("#photo-feedback");
  let suggested = "";
  let revision = 0;
  const preview = find("#preview");
  find("#attach").onclick = () => picker.click();
  find("#preview button").onclick = () => {
    revision++;
    if (description.value === suggested) description.value = "";
    suggested = picture = feedback.textContent = "";
    preview.hidden = true;
    find("#attach").hidden = false;
  };
  picker.onchange = async () => {
    const file = picker.files[0];
    if (!file) return;
    picker.value = "";
    const version = ++revision;
    feedback.textContent = "Preparing photo…";
    next.disabled = find("#attach").disabled = true;
    try {
      picture = await photo(file);
      find("#preview img").src = picture;
      preview.hidden = false;
      find("#attach").hidden = true;
      feedback.textContent = "Looking at your photo…";
      next.disabled = false;
      find("#attach").disabled = false;
      const result = await api("/api/describe", { photo: picture });
      if (version !== revision) return;
      if (!result.description) throw Error();
      if (
        !description.value.trim() &&
        form.dataset.voiceActive !== "description" &&
        step === 0
      ) {
        suggested = description.value = result.description;
        feedback.textContent =
          "Suggested from your photo. Edit anything that looks off.";
      } else {
        feedback.textContent = "Photo suggestion: " + result.description;
      }
    } catch {
      if (version !== revision) return;
      feedback.textContent = picture
        ? "Please describe the item by voice or text."
        : "Try a different photo or continue without one.";
    } finally {
      if (version === revision && step === 0)
        next.disabled = find("#attach").disabled = false;
    }
  };
  const choices = form.querySelectorAll("[data-known]");
  const placeLabels = {
    yes: "Where did you lose it?",
    no: "Where do you last remember having it?",
    unsure: "Location",
  };
  function chooseLocation(choice) {
    locationChoice = choice;
    for (const option of choices)
      option.setAttribute("aria-pressed", option.dataset.known === choice);
    find("[for=guest-place]").textContent = placeLabels[choice];
    message.textContent = "";
  }
  for (const button of choices) {
    button.onclick = () => {
      chooseLocation(button.dataset.known);
      if (locationChoice === "unsure") {
        if (form.dataset.voiceActive === "place") cancelVoice?.();
        place.value = "";
        refreshPlaces();
      }
    };
  }
  const placeButtons = form.querySelectorAll(".guest-places button");
  function refreshPlaces() {
    suggestions.hidden = true;
    for (const option of placeButtons)
      option.setAttribute("aria-pressed", option.textContent === place.value);
    if (!map.hidden) {
      parkMap(map, place.value, pickPlace);
    }
  }
  function pickPlace(name) {
    cancelVoice?.();
    const notes = place.value.match(/^Pin: [\d.-]+, [\d.-]+(\s.+)$/s)?.[1];
    place.value =
      name.startsWith("Pin:") && notes
        ? (name + notes).slice(0, place.maxLength)
        : name;
    placeChanged();
  }
  function placeChanged() {
    if (locationChoice === "unsure" && place.value.trim()) chooseLocation("no");
    refreshPlaces();
  }
  place.oninput = () => {
    placeChanged();
    const query = place.value.trim().toLowerCase();
    const options = query && !place.value.includes("\n")
      ? places.filter(name => name.toLowerCase().includes(query) && name.toLowerCase() !== query).slice(0, 4)
      : [];
    suggestions.replaceChildren(...options.map(name => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = name;
      button.onclick = () => pickPlace(name);
      return button;
    }));
    suggestions.hidden = !options.length;
  };
  for (const option of placeButtons)
    option.onclick = () => pickPlace(option.textContent);
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (next.disabled) return;
    if (form.dataset.voiceActive) {
      message.textContent = "Finish or cancel voice input before continuing.";
      return;
    }
    cancelVoice?.();
    if (!description.value.trim()) {
      message.textContent = "Describe your item to continue.";
      return;
    }
    if (step === 1) {
      if (!locationChoice) {
        message.textContent = "Choose Exact spot, Last seen or Unsure.";
        return;
      }
      if (locationChoice !== "unsure" && !place.value.trim()) {
        message.textContent = "Choose a location or select Unsure.";
        return;
      }
    }
    if (step === 1 && !date.reportValidity()) return;
    if (step < 2) return show(step + 1);
    if (!email.reportValidity()) return;
    next.disabled = previous.disabled = email.disabled = review.disabled = true;
    message.textContent = "Saving your report…";
    try {
      const saved = await api("/api/reports", {
        description: description.value.trim(),
        photo: picture,
        known: locationChoice === "yes",
        place: locationChoice === "unsure" ? "Unsure" : place.value.trim(),
        date: date.value,
        // The API keeps free-form notes in the original time field.
        time: comment.value.trim(),
        email: email.value.trim(),
        requestId,
      });
      if (form.isConnected) location.hash = "case/" + saved.token;
    } catch (error) {
      message.textContent = error.message;
      next.disabled =
        previous.disabled =
        email.disabled =
        review.disabled =
          false;
    }
  };
}

async function receipt(root, token) {
  root.innerHTML = `<article class="guest-ticket guest-receipt">
    <div class="guest-banner">Your claim ticket</div>
    <section><h1>Loading report…</h1><p role="status"></p>
    <p>Keep this reference for park staff.</p></section></article>`;
  const ticket = root.querySelector(".guest-ticket");
  const status = ticket.querySelector("[role=status]");
  try {
    const result = await api("/api/status/" + encodeURIComponent(token));
    ticket.querySelector("h1").textContent = result.ref;
    status.textContent = result.status;
  } catch (error) {
    ticket.querySelector("h1").textContent = "Couldn’t load ticket";
    status.textContent = error.message;
  }
}
