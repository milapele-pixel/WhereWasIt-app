const icon =
  '<svg aria-hidden="true" viewBox="0 0 24 24"><rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v4M8 22h8"/></svg>';
const rate = 16000;
const seconds = 30;

function setAction(button, label) {
  button.title = label;
  const field = button.dataset.speak;
  const target = field === "place" ? "location" : field;
  button.setAttribute("aria-label", field === "description" ? label : label + " " + target);
  if (label === "Speak") button.innerHTML = icon;
  else button.textContent = label === "Stop" ? "■" : "×";
}

async function decode(blob) {
  if (!blob.size || blob.size > 12 * 1024 * 1024)
    throw Error("Choose an audio clip under 12 MB.");
  const decoder = new OfflineAudioContext(1, 1, rate);
  const audio = await decoder.decodeAudioData(await blob.arrayBuffer());
  if (audio.duration > seconds + 1)
    throw Error("Choose an audio clip of 30 seconds or less.");
  const mono = new OfflineAudioContext(
    1,
    Math.min(rate * seconds, audio.length),
    rate,
  );
  const source = mono.createBufferSource();
  source.buffer = audio;
  source.connect(mono.destination);
  source.start();
  return (await mono.startRendering()).getChannelData(0);
}

export function setupVoice(form, message) {
  const buttons = form.querySelectorAll("[data-speak]");
  const panel = document.createElement("div");
  panel.className = "voice-panel";
  panel.innerHTML =
    '<span role="status"></span><button type="button" class="secondary">Upload audio</button>';
  const hint = panel.querySelector("span");
  const upload = panel.querySelector("button");
  const picker = document.createElement("input");
  picker.type = "file";
  picker.accept = "audio/*,.webm,.m4a,.wav";
  let current;
  let lastButton;

  function end() {
    if (!current) return;
    const { button, stream, timer, controller } = current;
    current = null;
    delete form.dataset.voiceActive;
    clearTimeout(timer);
    controller.abort();
    stream?.getTracks().forEach((track) => track.stop());
    setAction(button, "Speak");
    delete button.dataset.recording;
    for (const control of buttons) control.disabled = false;
  }

  function cancel() {
    end();
    panel.remove();
    lastButton = null;
  }

  function begin(button) {
    cancel();
    lastButton = button;
    form.dataset.voiceActive = button.dataset.speak;
    message.textContent = "";
    current = { button, controller: new AbortController() };
    button.after(panel);
    upload.hidden = true;
    for (const control of buttons) control.disabled = control !== button;
    return current;
  }

  function retry(session, text) {
    if (session !== current) return;
    end();
    hint.textContent = text;
    upload.hidden = false;
  }

  async function convert(session, blob) {
    if (session !== current) return;
    const { button, controller } = session;
    const field = form.elements[button.dataset.speak];
    setAction(button, "Cancel");
    delete button.dataset.recording;
    hint.textContent = "Transcribing… The first use may take a moment.";
    try {
      const samples = await decode(blob);
      const response = await fetch("/api/transcribe", {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream" },
        signal: controller.signal,
        body: samples,
      });
      const result = await response.json();
      if (session !== current) return;
      if (!response.ok || !result.text) {
        retry(
          session,
          result.error || "No words detected. Try again or type your answer.",
        );
        return;
      }
      field.value = [field.value.trim(), result.text]
        .join(" ")
        .trim()
        .slice(0, field.maxLength);
      field.dispatchEvent(new Event("input"));
      end();
      hint.textContent = "Check your words and edit if needed.";
      field.focus();
    } catch (error) {
      retry(
        session,
        error.name === "Error"
          ? error.message
          : "Audio could not be transcribed. Try a short WAV file or type your answer.",
      );
    }
  }

  upload.onclick = () => picker.click();
  picker.onchange = () => {
    const file = picker.files[0];
    picker.value = "";
    if (file && lastButton) convert(begin(lastButton), file);
  };

  for (const button of buttons) {
    setAction(button, "Speak");
    button.onclick = async () => {
      if (current) {
        if (current.recorder?.state === "recording") current.recorder.stop();
        else cancel();
        return;
      }
      const session = begin(button);
      hint.textContent = "Allow microphone access to record up to 30 seconds.";
      setAction(button, "Cancel");
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: true,
        });
        if (current !== session) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        session.stream = stream;
        const recorder = new MediaRecorder(stream);
        session.recorder = recorder;
        const chunks = [];
        recorder.ondataavailable = (event) => chunks.push(event.data);
        recorder.onerror = () =>
          retry(session, "Recording interrupted. Try again or upload audio.");
        recorder.onstop = () => {
          clearTimeout(session.timer);
          stream.getTracks().forEach((track) => track.stop());
          convert(session, new Blob(chunks, { type: recorder.mimeType }));
        };
        recorder.start();
        session.timer = setTimeout(() => {
          if (recorder.state === "recording") recorder.stop();
        }, seconds * 1000);
        button.dataset.recording = "true";
        setAction(button, "Stop");
        hint.textContent =
          "Listening… Tap Stop to turn your voice into editable text.";
      } catch {
        retry(
          session,
          "Microphone unavailable. Allow microphone access or open this URL in Chrome. You can also type or upload a short recording.",
        );
      }
    };
  }
  window.addEventListener("pagehide", cancel, { once: true });
  return cancel;
}
