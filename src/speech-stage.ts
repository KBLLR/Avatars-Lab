import {
  DuoHeadManager, findAvatarEntry, getAvatarLabel, getDefaultHeadAudioConfig,
  initHeadAudio, loadAvatarList, resolveAvatarUrl,
  type AvatarId, type TalkingHeadInstance,
} from "./avatar";
import { COREX_GATEWAY_URL, corexClient } from "./runtime/corex-client";
import { requestResidentReply } from "./runtime/openresponses-client";

const SPEECH_MODEL = "tts/qwen";
const CONVERSATION_CONTEXT_TURNS = 8;
const VISIBLE_TURNS = 30;
const MAX_TURN_LENGTH = 240;
const DEFAULT_DIALOGUE_TOPIC = "Choose a short, natural exchange for these two characters.";
const stage = document.querySelector<HTMLElement>("#speech-stage")!;
const status = document.querySelector<HTMLOutputElement>("#stage-status")!;
const gatewayState = document.querySelector<HTMLElement>("#gateway-state")!;
const topic = document.querySelector<HTMLInputElement>("#dialogue-topic")!;
const randomizeCast = document.querySelector<HTMLButtonElement>("#randomize-cast")!;
const generate = document.querySelector<HTMLButtonElement>("#generate-dialogue")!;
const startConversation = document.querySelector<HTMLButtonElement>("#start-conversation")!;
const play = document.querySelector<HTMLButtonElement>("#play-dialogue")!;
const stop = document.querySelector<HTMLButtonElement>("#stop-dialogue")!;
const evidence = document.querySelector<HTMLOListElement>("#dialogue-evidence")!;
const inputs = Array.from(document.querySelectorAll<HTMLTextAreaElement>("[data-dialogue]"));
const cast = [
  { id: "avatar_a" as const, avatar: document.querySelector<HTMLSelectElement>("#avatar-a")!,
    voice: document.querySelector<HTMLSelectElement>("#voice-a")!, label: document.querySelector<HTMLElement>("#speaker-a")! },
  { id: "avatar_b" as const, avatar: document.querySelector<HTMLSelectElement>("#avatar-b")!,
    voice: document.querySelector<HTMLSelectElement>("#voice-b")!, label: document.querySelector<HTMLElement>("#speaker-b")! },
];
let roster: Awaited<ReturnType<typeof loadAvatarList>>;
let duo: DuoHeadManager | null = null;
let building = true;
let gatewayReady = false;
let active: AbortController | null = null;

function setStatus(text: string, error = false) {
  status.textContent = text;
  status.classList.toggle("facial-error", error);
}

function updateControls() {
  for (const member of cast) {
    member.avatar.disabled = !roster || building || Boolean(active);
    member.voice.disabled = !gatewayReady || Boolean(active);
  }
  for (const input of inputs) input.disabled = Boolean(active);
  randomizeCast.disabled = cast[0].avatar.disabled ||
    !roster?.avatars.some(({ file }) => file !== roster.avatars[0].file);
  topic.disabled = Boolean(active);
  generate.disabled = !duo || building || Boolean(active);
  play.disabled = !duo || building || !gatewayReady || Boolean(active);
  startConversation.disabled = play.disabled;
  stop.disabled = !active || active.signal.aborted;
}

async function loadStage() {
  building = true;
  updateControls();
  setStatus("Loading cast");
  duo?.dispose();
  duo = null;
  try {
    const [first, second] = cast.map(({ avatar }) => findAvatarEntry(roster.avatars, avatar.value));
    if (!first || !second) throw new Error("Choose two compatible avatars.");
    if (first.file === second.file) throw new Error("Choose two different avatars.");
    const next = new DuoHeadManager({
      container: stage,
      cameraSettings: { view: "upper", distance: 1.55, x: -0.12, y: 0.55, rotateX: 0, rotateY: 0, autoRotate: false, autoRotateSpeed: 0 },
      lightingBase: { ambient: 0.5, direct: 2, spot: 12 },
      avatarAUrl: resolveAvatarUrl(first.file, roster.baseUrl),
      avatarBUrl: resolveAvatarUrl(second.file, roster.baseUrl),
      avatarABody: first.body || "F",
      avatarBBody: second.body || "M",
      spacing: 0.47,
    });
    try {
      await next.init();
      const audio = getDefaultHeadAudioConfig();
      for (const member of cast) {
        const head = next.getHead(member.id);
        if (!head) throw new Error("The selected cast could not be initialized.");
        await initHeadAudio(head, audio, () => {});
      }
      next.start();
      next.setMutualGaze();
      [cast[0].label.textContent, cast[1].label.textContent] = [getAvatarLabel(first), getAvatarLabel(second)];
      duo = next;
      setStatus("Cast ready");
    } catch (error) {
      next.dispose();
      throw error;
    }
  } catch (error) {
    setStatus(error instanceof Error ? error.message : String(error), true);
  } finally {
    building = false;
    updateControls();
  }
}

function playBuffer(head: TalkingHeadInstance, audio: AudioBuffer, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  const source = head.audioCtx.createBufferSource();
  source.buffer = audio;
  source.connect(head.audioAnalyzerNode);
  return new Promise((resolve, reject) => {
    const interrupt = () => source.stop();
    source.onended = () => {
      signal.removeEventListener("abort", interrupt);
      source.disconnect();
      if (signal.aborted) reject(signal.reason);
      else resolve();
    };
    signal.addEventListener("abort", interrupt, { once: true });
    source.start();
  });
}

async function generateDialogue() {
  if (!duo || building || active) return;
  const run = new AbortController();
  active = run;
  updateControls();
  setStatus("Generating dialogue");
  try {
    const reply = await requestResidentReply({
      baseUrl: "/api/llm",
      input: [{
        role: "user",
        content: JSON.stringify({
          topic: topic.value.trim() || DEFAULT_DIALOGUE_TOPIC,
          speakers: cast.map(({ label }) => label.textContent),
        }),
      }],
      instructions: [
        "Write a natural conversation for the given topic and two speakers, in the topic's language.",
        "Return a JSON array with exactly four strings in speaker order A, B, A, B.",
        "Use one short spoken sentence per string. Omit speaker names, stage directions, and commentary.",
      ].join(" "),
      maxOutputTokens: 512,
      signal: AbortSignal.any([run.signal, AbortSignal.timeout(60000)]),
    });
    run.signal.throwIfAborted();

    let lines: unknown;
    try {
      const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(reply);
      lines = JSON.parse(fenced?.[1] ?? reply);
    } catch {
      throw new Error("The model did not return a valid four-line dialogue.");
    }
    if (!Array.isArray(lines) || lines.length !== inputs.length || !lines.every((line, index) =>
      typeof line === "string" && line.trim().length > 0 && line.trim().length <= inputs[index].maxLength &&
      !/[\r\n]/.test(line.trim())
    )) {
      throw new Error("The model did not return a valid four-line dialogue.");
    }
    inputs.forEach((input, index) => {
      input.value = lines[index].trim();
    });
    setStatus("Dialogue ready to edit or play");
  } catch (error) {
    setStatus(run.signal.aborted ? "Dialogue generation stopped" : error instanceof Error ? error.message : String(error), !run.signal.aborted);
  } finally {
    active = null;
    updateControls();
  }
}

type DialogueLine = { text: string; avatar: AvatarId; index: number };

async function speakTurn(currentStage: DuoHeadManager, line: DialogueLine, signal: AbortSignal) {
  signal.throwIfAborted();
  const member = cast.find(({ id }) => id === line.avatar)!;
  const head = currentStage.getHead(member.id)!;
  const voice = member.voice.value;
  const name = member.label.textContent;
  setStatus(`Turn ${line.index + 1} · Synthesizing ${name}`);
  const started = performance.now();
  const response = await fetch(`${COREX_GATEWAY_URL}/v1/audio/speech`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model: SPEECH_MODEL, voice, input: line.text, response_format: "wav" }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(60000)]),
  });
  if (!response.ok) throw new Error(`Turn ${line.index + 1} failed · Gateway HTTP ${response.status}`);
  const audio = await head.audioCtx.decodeAudioData(await response.arrayBuffer());
  signal.throwIfAborted();
  const timeToAudio = (performance.now() - started) / 1000;
  member.label.dataset.speaking = "";
  setStatus(`Turn ${line.index + 1} · ${name} speaking`);
  try {
    await playBuffer(head, audio, signal);
  } finally {
    delete member.label.dataset.speaking;
  }
  signal.throwIfAborted();
  const record = document.createElement("li");
  record.textContent = `${line.index + 1}. ${name} · ${line.text} · ${voice} · ${audio.duration.toFixed(2)} s audio · ${timeToAudio.toFixed(2)} s to decode`;
  evidence.append(record);
  if (evidence.children.length > VISIBLE_TURNS) evidence.firstElementChild?.remove();
}

async function converse(currentStage: DuoHeadManager, signal: AbortSignal) {
  const subject = topic.value.trim() || DEFAULT_DIALOGUE_TOPIC;
  const history: { speaker: string; text: string }[] = [];
  for (let index = 0; ; index++) {
    signal.throwIfAborted();
    const [speaker, listener] = index % 2 === 0 ? cast : [cast[1], cast[0]];
    const speakerName = speaker.label.textContent ?? "";
    setStatus(`Turn ${index + 1} · ${speakerName} preparing a reply`);
    const reply = await requestResidentReply({
      baseUrl: "/api/llm",
      input: [{
        role: "user",
        content: JSON.stringify({
          topic: subject,
          speaker: speakerName,
          listener: listener.label.textContent,
          history,
        }),
      }],
      instructions: [
        "Speak as the given speaker in a natural dialogue about the topic, in the topic's language.",
        "If the history is empty, open the conversation. Otherwise respond directly to the other speaker's last line and move the conversation forward.",
        "Return one short spoken sentence in plain text, at most 18 words. Omit speaker names, stage directions, and commentary.",
      ].join(" "),
      maxOutputTokens: 512,
      signal: AbortSignal.any([signal, AbortSignal.timeout(60000)]),
    });
    signal.throwIfAborted();
    if (!reply || reply.length > MAX_TURN_LENGTH || /[\r\n]/.test(reply)) {
      throw new Error(`Turn ${index + 1} did not return a valid spoken line.`);
    }
    await speakTurn(currentStage, { text: reply, avatar: speaker.id, index }, signal);
    history.push({ speaker: speakerName, text: reply });
    if (history.length > CONVERSATION_CONTEXT_TURNS) history.shift();
  }
}

async function runDialogue(mode: "scripted" | "continuous") {
  const currentStage = duo;
  if (!currentStage || !gatewayReady || active) return;
  const lines = inputs.map((input, index) => ({
    text: input.value.trim(), avatar: input.dataset.dialogue as AvatarId, index,
  })).filter(({ text }) => text);
  if (mode === "scripted" && !lines.length) {
    setStatus("Enter at least one line of dialogue.", true);
    return;
  }
  const run = new AbortController();
  active = run;
  evidence.replaceChildren();
  updateControls();
  try {
    await Promise.all(cast.map(({ id }) => currentStage.getHead(id)!.audioCtx.resume()));
    if (mode === "continuous") {
      await converse(currentStage, run.signal);
    } else {
      for (const line of lines) await speakTurn(currentStage, line, run.signal);
      setStatus("Dialogue complete");
    }
  } catch (error) {
    const stopped = mode === "continuous" ? "Conversation stopped" : "Dialogue stopped";
    setStatus(run.signal.aborted ? stopped : error instanceof Error ? error.message : String(error), !run.signal.aborted);
  } finally {
    active = null;
    updateControls();
  }
}

async function loadGateway() {
  try {
    const [health, voices] = await Promise.all([
      corexClient.health(AbortSignal.timeout(5000)),
      corexClient.voices(AbortSignal.timeout(5000)),
    ]);
    if (health.services?.["mlx-audio"]?.status !== "healthy" || !voices.length) {
      throw new Error("Audio unavailable");
    }
    cast.forEach(({ voice }, index) => {
      voice.replaceChildren(...voices.map(({ name }) => new Option(name, name)));
      const preferred = index === 0 ? "lullabot" : "michael";
      voice.value = voices.find(({ name }) => name === preferred)?.name || voices[index]?.name || voices[0].name;
    });
    gatewayReady = true;
    gatewayState.textContent = "Audio online";
  } catch {
    gatewayState.textContent = "Audio unavailable";
  } finally {
    updateControls();
  }
}

randomizeCast.addEventListener("click", () => {
  if (randomizeCast.disabled) return;
  const [first, second] = cast.map(({ avatar }) => avatar.value);
  const files = [...new Set(roster.avatars.map(({ file }) => file))];
  const newcomers = files.filter((file) => file !== first && file !== second);
  if (!newcomers.length) {
    // When only two avatars are available, swap their positions.
    [cast[0].avatar.value, cast[1].avatar.value] = [second, first];
  } else {
    const nextFirst = newcomers[Math.floor(Math.random() * newcomers.length)];
    const remaining = files.filter((file) => file !== nextFirst);
    const nextSecond = remaining[Math.floor(Math.random() * remaining.length)];
    [cast[0].avatar.value, cast[1].avatar.value] = [nextFirst, nextSecond];
  }
  void loadStage();
});
generate.addEventListener("click", () => void generateDialogue());
play.addEventListener("click", () => void runDialogue("scripted"));
startConversation.addEventListener("click", () => void runDialogue("continuous"));
stop.addEventListener("click", () => {
  active?.abort();
  updateControls();
});
for (const { avatar } of cast) avatar.addEventListener("change", () => void loadStage());

void loadGateway();
void (async () => {
  try {
    roster = await loadAvatarList(cast[0].avatar);
    for (const option of Array.from(cast[0].avatar.options)) cast[1].avatar.add(new Option(option.text, option.value));
    const first = roster.avatars.find(({ file }) => file === "brunette.glb") || roster.avatars[0];
    const second = roster.avatars.find(({ file }) => file === "julien.glb" && file !== first.file) || roster.avatars.find(({ file }) => file !== first.file);
    cast[0].avatar.value = first.file;
    if (second) cast[1].avatar.value = second.file;
    await loadStage();
  } catch (error) {
    building = false;
    setStatus(error instanceof Error ? error.message : String(error), true);
    updateControls();
  }
})();
