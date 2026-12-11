import { AudioLines, Images, Upload, X, createElement } from "lucide";
import { requestResidentReply } from "./runtime/openresponses-client";
import { corexClient, type VoiceRecord } from "./runtime/corex-client";

const form = document.querySelector<HTMLFormElement>("#chat-form")!;
const prompt = document.querySelector<HTMLTextAreaElement>("#prompt")!;
const send = document.querySelector<HTMLButtonElement>("#send")!;
const retry = document.querySelector<HTMLButtonElement>("#retry")!;
const idleDriver = document.querySelector<HTMLVideoElement>("#idle-driver")!;
const playReply = document.querySelector<HTMLButtonElement>("#play-reply")!;
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const portrait = document.querySelector<HTMLVideoElement>("#portrait")!;
const turns = document.querySelector<HTMLDivElement>("#turns")!;
const threadEmpty = document.querySelector<HTMLParagraphElement>("#thread-empty")!;
const chatStatus = document.querySelector<HTMLParagraphElement>("#chat-status")!;
const renderStatus = document.querySelector<HTMLParagraphElement>("#render-status")!;
const playbackTiming = document.querySelector<HTMLParagraphElement>("#playback-timing")!;
const interpolate = document.querySelector<HTMLInputElement>("#interpolate")!;
const progressive = document.querySelector<HTMLInputElement>("#progressive")!;
const mime = 'video/mp4; codecs="avc1.42C01F, mp4a.40.2"';
const mseSupported = typeof MediaSource !== "undefined" && MediaSource.isTypeSupported(mime);
progressive.checked = mseSupported;
progressive.disabled = !mseSupported;

const stageEmpty = document.querySelector<HTMLDivElement>("#stage-empty")!;
const stagePortrait = document.querySelector<HTMLSpanElement>("#stage-portrait")!;
const stagePlaceholder = document.querySelector<HTMLParagraphElement>("#stage-placeholder")!;

interface Driver {
  id: string;
  label: string;
  persona: string;
  group: string;
  house?: string;
}
type Turn = { role: "user" | "assistant"; content: string };
const openGallery = document.querySelector<HTMLButtonElement>("#open-characters")!;
const activeDriverName = document.querySelector<HTMLSpanElement>("#active-driver-name")!;
const activeDriverThumb = document.querySelector<HTMLSpanElement>("#active-driver-thumb")!;
const gallery = document.querySelector<HTMLDialogElement>("#character-gallery")!;
const closeGallery = document.querySelector<HTMLButtonElement>("#close-characters")!;
const galleryGroups = Array.from(gallery.querySelectorAll<HTMLButtonElement>("#character-groups button"));
const galleryScroll = document.querySelector<HTMLDivElement>("#character-gallery-scroll")!;
const galleryCards = document.querySelector<HTMLDivElement>("#character-cards")!;
const galleryEmpty = document.querySelector<HTMLParagraphElement>("#character-gallery-empty")!;
const openCamera = document.querySelector<HTMLButtonElement>("#open-driver-camera")!;
const cameraPanel = document.querySelector<HTMLElement>("#driver-camera")!;
const preview = document.querySelector<HTMLVideoElement>("#driver-preview")!;
const record = document.querySelector<HTMLButtonElement>("#record-driver")!;
const stopRecording = document.querySelector<HTMLButtonElement>("#stop-driver")!;
const saveRecording = document.querySelector<HTMLButtonElement>("#save-driver")!;
const closeCamera = document.querySelector<HTMLButtonElement>("#close-driver-camera")!;
const recordingName = document.querySelector<HTMLInputElement>("#driver-recording-name")!;
const upload = document.querySelector<HTMLButtonElement>("#upload-driver")!;
const filePicker = document.querySelector<HTMLInputElement>("#driver-file")!;
const driverStatus = document.querySelector<HTMLParagraphElement>("#driver-status")!;
const openVoices = document.querySelector<HTMLButtonElement>("#open-voices")!;
const activeVoiceName = document.querySelector<HTMLElement>("#active-voice-name")!;
const voiceGallery = document.querySelector<HTMLDialogElement>("#voice-gallery")!;
const voiceCards = document.querySelector<HTMLDivElement>("#voice-cards")!;
const voiceCharacter = document.querySelector<HTMLParagraphElement>("#voice-gallery-character")!;
const closeVoices = document.querySelector<HTMLButtonElement>("#close-voices")!;
const voiceStatus = document.querySelector<HTMLParagraphElement>("#voice-status")!;
const character = document.querySelector<HTMLLabelElement>('label[for="prompt"]')!;
const drivers = new Map<string, Driver>();
const conversations = new Map<string, Turn[]>();
const sessionVoices = new Map<string, string>();
const reviewedGroup = "Reviewed drivers";
const matchedGroup = "Matched comparisons";
const uploadGroup = "Local uploads";
let selectedDriverId = "";
let galleryGroup = reviewedGroup;
let voiceCatalog: Map<string, VoiceRecord> | undefined;
let selectedVoice = "";
let runtimeReady = false;
let busy = false;

function setBusy(value: boolean) {
  busy = value;
  send.disabled = busy || drivers.size === 0 || !voiceCatalog;
  openGallery.disabled = busy;
  openVoices.disabled = busy || drivers.size === 0 || !voiceCatalog;
  upload.disabled = openCamera.disabled = busy;
  galleryCards.querySelectorAll("button").forEach((button) => { button.disabled = busy; });
}

function friendlyName(raw: string) {
  return raw.replace(/[_-]+/g, " ").replace(/\b[A-Za-z][A-Za-z']*\b/g, (word) => {
    if (word.toLowerCase() === "kbllr") return "KBLLR";
    if (word === word.toUpperCase() || word === word.toLowerCase()) {
      return word[0].toUpperCase() + word.slice(1).toLowerCase();
    }
    return word;
  });
}

function driverTitle(driver: Driver) {
  if (driver.group !== matchedGroup) return friendlyName(driver.persona);
  const take = driver.label.endsWith(" · Control") ? "Control take" : "Test take";
  return `${friendlyName(driver.persona)} · ${take}`;
}

function fillThumbnail(element: HTMLElement, driver: Driver) {
  const image = document.createElement("img");
  image.alt = "";
  image.width = image.height = 256;
  image.decoding = "async";
  image.loading = "lazy";
  image.addEventListener("error", () => { image.hidden = true; }, { once: true });
  image.src = `/musetalk-driver-thumbnail/${encodeURIComponent(driver.id)}.jpg`;
  element.replaceChildren(friendlyName(driver.persona).slice(0, 2).toUpperCase(), image);
}

function showGalleryGroup(group: string) {
  galleryGroup = group;
  for (const button of galleryGroups) button.setAttribute("aria-pressed", String(button.dataset.group === group));
  const items = [...drivers.values()].filter((driver) => driver.group === group);
  if (group === reviewedGroup) items.sort((a, b) => friendlyName(a.persona).localeCompare(friendlyName(b.persona)));
  galleryCards.replaceChildren(...items.map((driver) => {
    const title = driverTitle(driver);
    const card = document.createElement("button");
    const thumbnail = document.createElement("span");
    const name = document.createElement("strong");
    card.type = "button";
    card.className = "musetalk-gallery__card";
    card.disabled = busy;
    card.setAttribute("aria-pressed", String(selectedDriverId === driver.id));
    card.setAttribute("aria-label", title);
    thumbnail.className = "musetalk-gallery__thumbnail";
    thumbnail.ariaHidden = "true";
    name.textContent = group === matchedGroup ? friendlyName(driver.persona) : title;
    fillThumbnail(thumbnail, driver);
    const details = document.createElement("span");
    details.className = "musetalk-gallery__card-copy";
    details.append(name);
    const subtitle = group === matchedGroup ? title.split(" · ").at(-1) : driver.house;
    if (subtitle) {
      const meta = document.createElement("small");
      meta.textContent = subtitle;
      meta.title = subtitle;
      details.append(meta);
    }
    card.append(thumbnail, details);
    card.addEventListener("click", () => {
      switchDriver(driver.id);
      gallery.close();
    });
    if (driver.group !== uploadGroup) return card;
    const item = document.createElement("div");
    item.className = "musetalk-gallery__local-card";
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "musetalk-gallery__upload";
    remove.textContent = "Delete driver";
    remove.setAttribute("aria-label", `Delete driver ${title}`);
    remove.disabled = busy;
    remove.addEventListener("click", () => void deleteDriver(driver));
    item.append(card, remove);
    return item;
  }));
  galleryEmpty.hidden = Boolean(items.length);
  galleryEmpty.textContent = group === uploadGroup
    ? "Upload a video to add a character."
    : "No character videos are available in this collection.";
  galleryScroll.scrollTop = 0;
}

function voicePreferenceKey(driver: Driver) {
  const characterId = driver.group === uploadGroup ? driver.id : driver.persona.toLowerCase();
  return `avatar-labs:musetalk-chat:voice:${characterId}`;
}

function showVoice(voice: string) {
  selectedVoice = voice;
  activeVoiceName.textContent = friendlyName(voice || "lullabot");
}

function restoreVoice() {
  const driver = drivers.get(selectedDriverId);
  showVoice("");
  if (!driver) return;
  const key = voicePreferenceKey(driver);
  let saved = sessionVoices.get(key);
  if (saved === undefined) {
    try { saved = localStorage.getItem(key) ?? ""; }
    catch { /* The session still supports voice selection without storage. */ }
  }
  if (saved && voiceCatalog?.has(saved)) showVoice(saved);
  voiceStatus.textContent = !voiceCatalog ? "Loading local voices."
    : !voiceCatalog.size ? "Local voice catalog unavailable. Using the default voice."
    : saved && !selectedVoice ? "Saved voice unavailable. Using the default voice."
    : "";
}

async function loadVoiceCatalog() {
  try {
    const records = await corexClient.voices(AbortSignal.timeout(4000), "/api/audio");
    voiceCatalog = new Map(records.filter(({ name, has_sample }) =>
      name && name !== "lullabot" && has_sample !== false)
      .sort((a, b) => a.name.localeCompare(b.name)).map((record) => [record.name, record]));
  } catch {
    voiceCatalog = new Map();
  }
  restoreVoice();
  setBusy(busy);
}

function showDrivers(items: Driver[], selected = items[0]?.id ?? "") {
  drivers.clear();
  for (const item of items) drivers.set(item.id, item);
  switchDriver(selected);
}

let lastReply = "";
let objectUrl: string | undefined;
let playbackVersion = 0;

function appendFragment(buffer: SourceBuffer, chunk: Uint8Array<ArrayBuffer>) {
  return new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      buffer.removeEventListener("updateend", updated);
      buffer.removeEventListener("error", failed);
    };
    const updated = () => { cleanup(); resolve(); };
    const failed = () => { cleanup(); reject(new Error("The browser rejected a MuseTalk video fragment.")); };
    buffer.addEventListener("updateend", updated);
    buffer.addEventListener("error", failed);
    try { buffer.appendBuffer(chunk); }
    catch (error) { cleanup(); reject(error); }
  });
}

async function playWhileRendering(body: ReadableStream<Uint8Array<ArrayBuffer>>) {
  const source = new MediaSource();
  const opened = new Promise<void>((resolve) => source.addEventListener("sourceopen", () => resolve(), { once: true }));
  objectUrl = URL.createObjectURL(source);
  portrait.src = objectUrl;
  portrait.hidden = false;
  await opened;
  const buffer = source.addSourceBuffer(mime);
  const reader = body.getReader();
  try {
    let playRequested = false;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      await appendFragment(buffer, value);
      if (!playRequested && buffer.buffered.length) {
        playRequested = true;
        renderStatus.textContent = "Playing while MuseTalk renders.";
        void startReplyPlayback();
      }
    }
    if (!buffer.buffered.length) throw new Error("MuseTalk returned no playable frames.");
    source.endOfStream();
    renderStatus.textContent = "Render complete.";
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
}

function addTurn(label: string, content: string) {
  const entry = document.createElement("article");
  entry.classList.toggle("musetalk-chat__turn--user", label === "You");
  const name = document.createElement("strong");
  const text = document.createElement("p");
  name.textContent = label;
  text.textContent = content;
  entry.append(name, text);
  threadEmpty.hidden = true;
  turns.append(entry);
  turns.scrollTop = turns.scrollHeight;
}

function clearPreview() {
  ++playbackVersion;
  retry.hidden = playReply.hidden = true;
  playbackTiming.hidden = true;
  delete playbackTiming.dataset.firstFrameMs;
  delete playbackTiming.dataset.turnToFirstFrameMs;
  portrait.pause();
  portrait.hidden = true;
  portrait.classList.remove("musetalk-chat__reply-playing");
  portrait.removeAttribute("src");
  portrait.load();
  if (objectUrl) URL.revokeObjectURL(objectUrl);
  objectUrl = undefined;
}

function switchDriver(id: string) {
  if (id === selectedDriverId) return;
  selectedDriverId = id;
  const driver = drivers.get(id);
  const name = driver ? friendlyName(driver.persona) : "";
  character.textContent = name ? `Message ${name}` : "Message";
  activeDriverName.textContent = driver ? driverTitle(driver) : "Choose character";
  activeDriverThumb.hidden = !driver;
  stagePortrait.hidden = !driver;
  stagePlaceholder.hidden = Boolean(driver);
  if (driver) {
    fillThumbnail(activeDriverThumb, driver);
    fillThumbnail(stagePortrait, driver);
  }
  restoreVoice();
  lastReply = "";
  clearPreview();
  loadIdleDriver();
  renderStatus.textContent = "";
  turns.replaceChildren();
  threadEmpty.hidden = false;
  for (const turn of conversations.get(selectedDriverId) ?? []) {
    addTurn(turn.role === "user" ? "You" : name || "Character", turn.content);
  }
}

async function renderReply(submittedAt?: number) {
  clearPreview();
  const version = playbackVersion;
  const stream = progressive.checked && mseSupported;
  renderStatus.textContent = stream ? "Generating local speech. Waiting for the first frames."
    : "Generating local speech and rendering the video.";
  const started = performance.now();
  const measured = () => {
    if (version !== playbackVersion) return;
    portrait.classList.add("musetalk-chat__reply-playing");
    const now = performance.now();
    const ms = now - started;
    if (submittedAt !== undefined) playbackTiming.dataset.turnToFirstFrameMs = String(Math.round(now - submittedAt));
    playbackTiming.dataset.firstFrameMs = String(Math.round(ms));
    playbackTiming.textContent = `First displayed frame · ${(ms / 1000).toFixed(2)} s after the text reply`;
    playbackTiming.hidden = false;
  };
  const frameCallback = portrait.requestVideoFrameCallback?.(measured);
  if (frameCallback === undefined) {
    portrait.addEventListener("playing", measured, { once: true });
  }
  try {
    const response = await fetch("/api/musetalk-chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        text: lastReply, driver: selectedDriverId, voice: selectedVoice || undefined,
        stream, interpolate: interpolate.checked,
      }),
    });
    if (!response.ok) throw new Error((await response.json()).error);
    if (stream && response.body) {
      await playWhileRendering(response.body);
      return;
    }
    const result = await response.json();
    portrait.src = result.video;
    portrait.hidden = false;
    renderStatus.textContent = "Video ready.";
    void startReplyPlayback();
  } catch (error) {
    if (frameCallback !== undefined) portrait.cancelVideoFrameCallback(frameCallback);
    else portrait.removeEventListener("playing", measured);
    portrait.pause();
    portrait.classList.remove("musetalk-chat__reply-playing");
    playReply.hidden = true;
    renderStatus.textContent = error instanceof Error ? error.message : "Video unavailable.";
    retry.hidden = false;
  } finally {
    setBusy(false);
  }
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const submittedAt = performance.now();
  const content = prompt.value.trim();
  const driver = drivers.get(selectedDriverId);
  if (!content || send.disabled || !driver) return;
  setBusy(true);
  const history = conversations.get(driver.id) ?? [];
  conversations.set(driver.id, history);
  retry.hidden = true;
  prompt.value = "";
  addTurn("You", content);
  chatStatus.textContent = "Waiting for a local reply.";
  try {
    lastReply = await requestResidentReply({
      baseUrl: "/api/llm",
      instructions: [
        "You are the selected character in the Core-X Avatar Labs portrait harness.",
        "The selected character label is " + JSON.stringify(driver.persona) + ".",
        "Reply directly in one short sentence, at most 18 words, with plain text suitable for speech.",
      ].join(" "),
      input: [...history.slice(-6), { role: "user", content }],
      maxOutputTokens: 384,
      signal: AbortSignal.timeout(90000),
    });
    if (!lastReply) throw new Error("The local model returned no reply.");
    if (lastReply.length > 360) {
      lastReply = lastReply.slice(0, 356).replace(/\s+\S*$/, "") + "…";
    }
    history.push({ role: "user", content }, { role: "assistant", content: lastReply });
    if (history.length > 6) history.splice(0, history.length - 6);
    addTurn(friendlyName(driver.persona), lastReply);
    chatStatus.textContent = "";
    await renderReply(submittedAt);
  } catch (error) {
    chatStatus.textContent = error instanceof Error ? error.message : "Local reply unavailable.";
    prompt.value = content;
    setBusy(false);
  }
});

retry.addEventListener("click", () => {
  if (!lastReply || send.disabled) return;
  setBusy(true);
  void renderReply();
});

function loadIdleDriver() {
  idleDriver.pause();
  idleDriver.hidden = true;
  stageEmpty.hidden = false;
  idleDriver.removeAttribute("src");
  if (selectedDriverId && !reducedMotion.matches) {
    idleDriver.src = `/musetalk-idle-driver/${encodeURIComponent(selectedDriverId)}.mp4`;
    void idleDriver.play().catch(() => {});
  } else {
    idleDriver.load();
  }
}

async function startReplyPlayback() {
  const version = playbackVersion;
  try {
    await portrait.play();
    if (version === playbackVersion) playReply.hidden = true;
  } catch (error) {
    if (version === playbackVersion && error instanceof DOMException && error.name === "NotAllowedError") {
      playReply.hidden = false;
      renderStatus.textContent = "Play the reply to enable audio.";
    }
  }
}

reducedMotion.addEventListener("change", loadIdleDriver);
idleDriver.addEventListener("playing", () => {
  if (!idleDriver.getAttribute("src") || reducedMotion.matches) return;
  idleDriver.hidden = false;
  stageEmpty.hidden = true;
});
idleDriver.addEventListener("error", () => {
  idleDriver.hidden = true;
  stageEmpty.hidden = false;
});
playReply.addEventListener("click", () => void startReplyPlayback());
portrait.addEventListener("ended", () => {
  portrait.classList.remove("musetalk-chat__reply-playing");
});
portrait.addEventListener("error", () => {
  if (!portrait.getAttribute("src")) return;
  renderStatus.textContent = "This browser could not play the rendered MP4.";
  portrait.classList.remove("musetalk-chat__reply-playing");
  portrait.hidden = true;
  playReply.hidden = true;
  retry.hidden = false;
});

openGallery.append(createElement(Images, { width: 18, height: 18, "aria-hidden": "true" }));
closeGallery.append(createElement(X, { width: 18, height: 18, "aria-hidden": "true" }));
upload.prepend(createElement(Upload, { width: 15, height: 15, "aria-hidden": "true" }));
openGallery.addEventListener("click", () => {
  showGalleryGroup(drivers.get(selectedDriverId)?.group ?? galleryGroup);
  gallery.showModal();
});
closeGallery.addEventListener("click", () => gallery.close());
for (const button of galleryGroups) {
  button.addEventListener("click", () => showGalleryGroup(button.dataset.group ?? reviewedGroup));
}

function selectVoice(driver: Driver, voice: string) {
  showVoice(voice);
  const key = voicePreferenceKey(driver);
  sessionVoices.set(key, voice);
  try {
    if (voice) localStorage.setItem(key, voice);
    else localStorage.removeItem(key);
    voiceStatus.textContent = "";
  } catch {
    voiceStatus.textContent = "Voice saved for this page only.";
  }
}

openVoices.prepend(createElement(AudioLines, { width: 21, height: 21, "aria-hidden": "true" }));
closeVoices.append(createElement(X, { width: 18, height: 18, "aria-hidden": "true" }));
closeVoices.addEventListener("click", () => voiceGallery.close());
openVoices.addEventListener("click", () => {
  const driver = drivers.get(selectedDriverId);
  if (!driver || !voiceCatalog) return;
  voiceCharacter.textContent = `Voice for ${friendlyName(driver.persona)}`;
  voiceCards.replaceChildren(...["", ...voiceCatalog.keys()].map((voice) => {
    const name = document.createElement("strong");
    name.textContent = friendlyName(voice || "lullabot");
    const details = document.createElement("span");
    details.className = "musetalk-gallery__card-copy";
    details.append(name);
    const description = voiceCatalog.get(voice)?.description;
    if (!voice || (description && !/^voice sample for /i.test(description))) {
      const meta = document.createElement("small");
      meta.textContent = voice ? description! : "Default voice";
      details.append(meta);
    }
    const card = document.createElement("button");
    card.type = "button";
    card.className = "musetalk-gallery__card musetalk-gallery__voice-card";
    card.setAttribute("aria-pressed", String(voice === selectedVoice));
    card.append(createElement(AudioLines, { width: 20, height: 20, "aria-hidden": "true" }), details);
    card.addEventListener("click", () => {
      selectVoice(driver, voice);
      voiceGallery.close();
    });
    return card;
  }));
  voiceGallery.showModal();
});
async function deleteDriver(driver: Driver) {
  if (busy || !window.confirm(`Delete ${driverTitle(driver)} from this Mac?`)) return;
  setBusy(true);
  try {
    const response = await fetch(`/api/musetalk-chat-driver/${encodeURIComponent(driver.id)}`, { method: "DELETE" });
    if (!response.ok) throw Error(response.status === 409
      ? "Wait for the current portrait to finish." : "Could not delete the local driver.");
    drivers.delete(driver.id);
    conversations.delete(driver.id);
    if (selectedDriverId === driver.id) switchDriver(drivers.keys().next().value ?? "");
    showGalleryGroup(uploadGroup);
    driverStatus.textContent = "Local driver deleted.";
  } catch (error) {
    driverStatus.textContent = error instanceof Error ? error.message : "Could not delete the local driver.";
  } finally {
    setBusy(false);
  }
}

async function saveDriver(file: Blob, name: string) {
  setBusy(true);
  driverStatus.textContent = "Preparing a square 25 FPS driver…";
  try {
    const response = await fetch("/api/musetalk-chat-driver", {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream", "X-Driver-Name": encodeURIComponent(name) },
      body: file,
    });
    const result = await response.json();
    if (!response.ok) throw Error(result.error);
    showDrivers([...drivers.values(), result], result.id);
    showGalleryGroup(uploadGroup);
    driverStatus.textContent = `${friendlyName(result.persona)} added and selected.`;
    if (runtimeReady) chatStatus.textContent = "";
    return true;
  } catch (error) {
    driverStatus.textContent = error instanceof Error ? error.message : "Could not save the driver.";
    return false;
  } finally {
    setBusy(false);
  }
}

let cameraRevision = 0;
let stream: MediaStream | undefined;
let recorder: MediaRecorder | undefined;
let recording: Blob | undefined;
let previewUrl: string | undefined;
let recordingTimer: number | undefined;

function releaseCamera() {
  stream?.getTracks().forEach(track => track.stop());
  stream = undefined;
  preview.srcObject = null;
}

function resetCamera() {
  cameraRevision++;
  window.clearTimeout(recordingTimer);
  if (recorder?.state === "recording") recorder.stop();
  recorder = undefined;
  releaseCamera();
  recording = undefined;
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = undefined;
  preview.removeAttribute("src");
  preview.loop = false;
  record.disabled = stopRecording.disabled = saveRecording.disabled = true;
  cameraPanel.hidden = true;
}

openCamera.addEventListener("click", async () => {
  resetCamera();
  cameraPanel.hidden = false;
  const revision = cameraRevision;
  driverStatus.textContent = "Opening the camera…";
  try {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      throw Error("Camera recording is unavailable here. You can upload a video instead.");
    }
    const input = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: "user", width: { ideal: 720 }, height: { ideal: 720 }, frameRate: { ideal: 25, max: 30 } },
    });
    if (revision !== cameraRevision) {
      input.getTracks().forEach(track => track.stop());
      return;
    }
    stream = input;
    preview.srcObject = stream;
    record.disabled = false;
    driverStatus.textContent = "Line up your face, then record.";
  } catch (error) {
    if (revision === cameraRevision) {
      resetCamera();
      driverStatus.textContent = error instanceof DOMException
        ? "Camera unavailable. Check your camera permission or upload a video."
        : (error as Error).message;
    }
  }
});

record.addEventListener("click", () => {
  if (!stream || busy) return;
  const revision = cameraRevision;
  const chunks: Blob[] = [];
  try {
    const mimeType = ["video/webm;codecs=vp8", "video/mp4"].find(type => MediaRecorder.isTypeSupported(type));
    const capture = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    recorder = capture;
    capture.addEventListener("dataavailable", event => { if (event.data.size) chunks.push(event.data); });
    capture.addEventListener("error", () => {
      if (revision !== cameraRevision) return;
      resetCamera();
      driverStatus.textContent = "Recording failed. Try opening the camera again.";
    });
    capture.addEventListener("stop", () => {
      if (revision !== cameraRevision) return;
      window.clearTimeout(recordingTimer);
      releaseCamera();
      stopRecording.disabled = true;
      recording = new Blob(chunks, { type: capture.mimeType });
      if (!recording.size) {
        driverStatus.textContent = "The camera returned no video. Record another take.";
        return;
      }
      previewUrl = URL.createObjectURL(recording);
      preview.src = previewUrl;
      preview.loop = true;
      void preview.play().catch(() => {});
      saveRecording.disabled = false;
      driverStatus.textContent = "Review the take and save it to your roster.";
    });
    capture.start();
    record.disabled = true;
    stopRecording.disabled = false;
    driverStatus.textContent = "Recording for up to 5 seconds…";
    recordingTimer = window.setTimeout(() => {
      if (capture.state === "recording") capture.stop();
    }, 5000);
  } catch {
    resetCamera();
    driverStatus.textContent = "Could not start recording. You can upload a video instead.";
  }
});
stopRecording.addEventListener("click", () => {
  if (recorder?.state === "recording") recorder.stop();
});
saveRecording.addEventListener("click", async () => {
  if (!recording || busy) return;
  const revision = cameraRevision;
  const extension = recording.type.startsWith("video/mp4") ? "mp4" : "webm";
  saveRecording.disabled = true;
  const saved = await saveDriver(recording, `${recordingName.value.trim() || "My driver"}.${extension}`);
  if (revision !== cameraRevision) return;
  if (saved) resetCamera();
  else saveRecording.disabled = false;
});
closeCamera.addEventListener("click", () => {
  resetCamera();
  driverStatus.textContent = "";
  openCamera.focus();
});
gallery.addEventListener("close", resetCamera);
window.addEventListener("pagehide", resetCamera);
upload.addEventListener("click", () => {
  resetCamera();
  filePicker.click();
});
filePicker.addEventListener("change", async () => {
  const file = filePicker.files?.[0];
  filePicker.value = "";
  if (!file || busy) return;
  if (!/\.(mp4|mov)$/i.test(file.name) || file.size > 64 * 1024 * 1024) {
    driverStatus.textContent = "Choose an MP4 or MOV of 64 MiB or less.";
    return;
  }
  await saveDriver(file, file.name);
});

void fetch("/api/musetalk-chat").then(async (response) => {
  if (!response.ok) throw Error();
  const status = await response.json();
  runtimeReady = status.ready;
  showDrivers(status.drivers ?? []);
  chatStatus.textContent = !runtimeReady ? "Local render assets are unavailable. Text replies are still available."
    : drivers.size ? "" : "Upload a driver video to start.";
  setBusy(false);
  void loadVoiceCatalog();
}).catch(() => { chatStatus.textContent = "Open this harness from a local Avatar Labs dev or preview server."; });
