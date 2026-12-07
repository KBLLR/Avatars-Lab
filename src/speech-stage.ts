import {
  DuoHeadManager, findAvatarEntry, getAvatarLabel, getDefaultHeadAudioConfig,
  initHeadAudio, loadAvatarList, resolveAvatarUrl,
  type AvatarId,
} from "./avatar";
import { streamSpeech } from "./runtime/audio-stream";
import { COREX_GATEWAY_URL, corexClient } from "./runtime/corex-client";
import { playPcm } from "./runtime/pcm-playback";
import { requestResidentReply } from "./runtime/openresponses-client";
import { readSpokenTurn, type SpokenTurn } from "./runtime/speech-stage-dialogue";

const SPEECH_MODEL = "tts/qwen";
const HERETIC_MODEL = "text/qwen3.5-4b-heretic-mlx-mxfp4";
const HERETIC_BASE_URL = "/api/speech-stage/heretic";
const HERETIC_OFFLINE = "Heretic is offline. Start Speech Stage Heretic (4B) in Core-X Wall, or choose Core-X resident.";
const CONVERSATION_CONTEXT_TURNS = 8;
const MIN_TURNS_BEFORE_CLOSING_CUE = 4;
const DEVELOPMENT_BEATS = [
  "Offer an action that has not been proposed yet.",
  "Raise a different issue under the same topic. Shift attention away from the last suggestion.",
  "Show what the next step would look like for a person involved.",
];
const VISIBLE_TURNS = 30;
const MAX_TURN_LENGTH = 240;
const DEFAULT_DIALOGUE_TOPIC = "Choose a short, natural exchange for these two characters.";
const stage = document.querySelector<HTMLElement>("#speech-stage")!;
const status = document.querySelector<HTMLOutputElement>("#stage-status")!;
const gatewayState = document.querySelector<HTMLElement>("#gateway-state")!;
const topic = document.querySelector<HTMLInputElement>("#dialogue-topic")!;
const ending = document.querySelector<HTMLSelectElement>("#conversation-ending")!;
const dialogueModel = document.querySelector<HTMLSelectElement>("#dialogue-model")!;
const randomizeCast = document.querySelector<HTMLButtonElement>("#randomize-cast")!;
const generate = document.querySelector<HTMLButtonElement>("#generate-dialogue")!;
const startConversation = document.querySelector<HTMLButtonElement>("#start-conversation")!;
const wrapConversation = document.querySelector<HTMLButtonElement>("#wrap-conversation")!;
const play = document.querySelector<HTMLButtonElement>("#play-dialogue")!;
const stop = document.querySelector<HTMLButtonElement>("#stop-dialogue")!;
const steerConversation = document.querySelector<HTMLFormElement>("#steer-conversation")!;
const ideaInput = document.querySelector<HTMLInputElement>("#conversation-idea")!;
const ideaStatus = document.querySelector<HTMLOutputElement>("#idea-status")!;
const sendIdea = document.querySelector<HTMLButtonElement>("#send-idea")!;
const playback = document.querySelector<HTMLSelectElement>("#speech-playback")!;
const runPlayback = document.querySelector<HTMLElement>("#run-playback")!;
const turnGap = document.querySelector<HTMLElement>("#turn-gap")!;
const evidence = document.querySelector<HTMLOListElement>("#dialogue-evidence")!;
const inputs = Array.from(document.querySelectorAll<HTMLTextAreaElement>("[data-dialogue]"));
const cast = [
  { id: "avatar_a" as const, avatar: document.querySelector<HTMLSelectElement>("#avatar-a")!,
    voice: document.querySelector<HTMLSelectElement>("#voice-a")!, label: document.querySelector<HTMLElement>("#speaker-a")!, state: document.querySelector<HTMLElement>("#state-a")! },
  { id: "avatar_b" as const, avatar: document.querySelector<HTMLSelectElement>("#avatar-b")!,
    voice: document.querySelector<HTMLSelectElement>("#voice-b")!, label: document.querySelector<HTMLElement>("#speaker-b")!, state: document.querySelector<HTMLElement>("#state-b")! },
];
const roles = ["#role-a", "#role-b"].map((selector) => document.querySelector<HTMLInputElement>(selector)!);
type ConversationControls = {
  phase: "open" | "wrap-requested" | "closing";
  autoEnd: boolean;
  idea: string;
  wake?: () => void;
};
let conversation: ConversationControls | null = null;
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
  for (const role of roles) role.disabled = Boolean(active);
  randomizeCast.disabled = cast[0].avatar.disabled ||
    !roster?.avatars.some(({ file }) => file !== roster.avatars[0].file);
  topic.disabled = Boolean(active);
  ending.disabled = Boolean(active);
  dialogueModel.disabled = Boolean(active);
  playback.disabled = Boolean(active);
  const dialogueReady = dialogueModel.value !== "heretic" || !dialogueModel.options[1].disabled;
  generate.disabled = !duo || building || Boolean(active) || !dialogueReady;
  play.disabled = !duo || building || !gatewayReady || Boolean(active);
  startConversation.disabled = play.disabled || !dialogueReady;
  stop.disabled = !active || active.signal.aborted;
  const canSteer = Boolean(conversation?.phase === "open" && !active?.signal.aborted);
  wrapConversation.disabled = !canSteer;
  ideaInput.disabled = !canSteer;
  sendIdea.disabled = !canSteer || !ideaInput.value.trim() || Boolean(conversation?.idea);
}

function selectedDialogueModel() {
  return dialogueModel.value === "heretic"
    ? { baseUrl: HERETIC_BASE_URL, expectedModel: HERETIC_MODEL }
    : { baseUrl: "/api/llm" };
}

let hereticProbe: Promise<boolean> | undefined;

function loadHereticAvailability() {
  hereticProbe ??= probeHereticAvailability().finally(() => { hereticProbe = undefined; });
  return hereticProbe;
}

async function probeHereticAvailability() {
  const option = dialogueModel.options[1];
  const wasReady = !option.disabled;
  let ready = false;
  try {
    const response = await fetch(`${HERETIC_BASE_URL}/health`, {
      cache: "no-store",
      signal: AbortSignal.timeout(3000),
    });
    if (response.ok) {
      const { services } = await response.json();
      const lane = services?.["mlx-llm"];
      ready = lane?.status === "healthy" && lane.model_loaded === true && lane.current_model === HERETIC_MODEL;
    }
  } catch {
    // The optional worker may be stopped even while Avatar Labs is running.
  }
  option.textContent = ready ? "Qwen 3.5 4B Heretic (isolated)" : "Qwen 3.5 4B Heretic (offline)";
  option.disabled = !ready;
  updateControls();
  if (!active && dialogueModel.value === "heretic") {
    if (wasReady && !ready) setStatus(HERETIC_OFFLINE, true);
    if (ready && status.textContent === HERETIC_OFFLINE) setStatus("Heretic ready");
  }
  return ready;
}

async function requestStageReply(options: Parameters<typeof requestResidentReply>[0]) {
  try {
    return await requestResidentReply(options);
  } catch (error) {
    if (options.expectedModel === HERETIC_MODEL && !options.signal?.aborted && !(await loadHereticAvailability())) {
      throw new Error(HERETIC_OFFLINE);
    }
    throw error;
  }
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
      const contexts = new Set<AudioContext>(cast.map(({ id }) => next.getHead(id)!.audioCtx));
      await Promise.all([...contexts].map((context) => context.audioWorklet.addModule("/worklets/pcm-player.js")));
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

async function generateDialogue() {
  if (!duo || building || active) return;
  const run = new AbortController();
  active = run;
  updateControls();
  setStatus("Generating dialogue");
  try {
    const reply = await requestStageReply({
      ...selectedDialogueModel(),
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
type PlaybackMode = "streaming" | "buffered";

async function speakTurn(
  currentStage: DuoHeadManager,
  line: DialogueLine,
  mode: PlaybackMode,
  signal: AbortSignal,
  previousEnd: number | undefined,
) {
  signal.throwIfAborted();
  const [member, listener] = line.avatar === "avatar_a" ? cast : [cast[1], cast[0]];
  const head = currentStage.getHead(member.id)!;
  const listeningHead = currentStage.getHead(listener.id)!;
  const voice = member.voice.value;
  const name = member.label.textContent;
  const timeout = AbortSignal.any([signal, AbortSignal.timeout(60000)]);
  const started = performance.now();
  setStatus(`Turn ${line.index + 1} · Synthesizing ${name}`);

  let cleanupReaction: (() => void) | undefined;
  const playbackTiming = await playPcm(head.audioAnalyzerNode, head.audioCtx, async (enqueue) => {
    if (mode === "streaming") {
      await streamSpeech({
        model: SPEECH_MODEL, voice, input: line.text,
        destinationSampleRate: head.audioCtx.sampleRate,
        signal: timeout, onChunk: enqueue,
      });
    } else {
      const response = await fetch(`${COREX_GATEWAY_URL}/v1/audio/speech`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: SPEECH_MODEL, voice, input: line.text, response_format: "wav" }),
        signal: timeout,
      });
      if (!response.ok) throw new Error(`Turn ${line.index + 1} failed · Gateway HTTP ${response.status}`);
      const audio = await head.audioCtx.decodeAudioData(await response.arrayBuffer());
      enqueue(audio.getChannelData(0).slice());
    }
  }, timeout, () => {
    member.label.dataset.speaking = "";
    listener.label.dataset.listening = "";
    member.state.textContent = "Speaking";
    listener.state.textContent = "Listening";
    setStatus(`Turn ${line.index + 1} · ${name} speaking`);

    const question = /[?？]$/.test(line.text);
    if ((!question && line.index % 3 !== 1) || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const reaction = listeningHead.animFactory({
      delay: 120,
      dt: [160, 120, 280],
      vs: question ? { browInnerUp: [0.20, 0.15, 0] } : { headRotateX: [0.07, 0.035, 0] },
    });
    listeningHead.animQueue.push(reaction);
    cleanupReaction = () => {
      const index = listeningHead.animQueue.indexOf(reaction);
      if (index >= 0) listeningHead.animQueue.splice(index, 1);
    };
  }).finally(() => {
    cleanupReaction?.();
    delete member.label.dataset.speaking;
    delete listener.label.dataset.listening;
    member.state.textContent = "Ready";
    listener.state.textContent = "Ready";
  });

  signal.throwIfAborted();
  const firstAudioMs = playbackTiming.startedAt - started;
  const gap = previousEnd === undefined ? undefined : playbackTiming.startedAt - previousEnd;
  const record = document.createElement("li");
  const speaker = document.createElement("strong");
  speaker.textContent = `Turn ${line.index + 1} · ${name}`;
  const utterance = document.createElement("p");
  utterance.textContent = line.text;
  const metrics = document.createElement("span");
  const gapText = gap === undefined ? "" : ` · ${Math.round(gap)} ms turn gap`;
  if (gap !== undefined) record.dataset.turnGapMs = gap.toFixed(1);
  metrics.textContent = `${voice} · ${playbackTiming.duration.toFixed(2)} s playback · ${Math.round(firstAudioMs)} ms to first audio${gapText}`;
  record.append(speaker, utterance, metrics);
  evidence.append(record);
  if (evidence.children.length > VISIBLE_TURNS) evidence.firstElementChild?.remove();
  const gaps = [...evidence.querySelectorAll<HTMLElement>("[data-turn-gap-ms]")]
    .map((row) => Number(row.dataset.turnGapMs)).sort((a, b) => a - b);
  if (gaps.length) {
    const middle = Math.floor(gaps.length / 2);
    const median = gaps.length % 2 ? gaps[middle] : (gaps[middle - 1] + gaps[middle]) / 2;
    turnGap.textContent = `${Math.round(median)} ms`;
  }
  return playbackTiming.endedAt;
}

function waitForDirection(controls: ConversationControls, signal: AbortSignal) {
  if (controls.idea || controls.phase !== "open" || signal.aborted) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const wake = () => {
      signal.removeEventListener("abort", wake);
      controls.wake = undefined;
      resolve();
    };
    controls.wake = wake;
    signal.addEventListener("abort", wake, { once: true });
  });
}

async function converse(
  playLine: (line: DialogueLine) => Promise<void>,
  signal: AbortSignal,
  controls: ConversationControls,
) {
  const subject = topic.value.trim() || DEFAULT_DIALOGUE_TOPIC;
  const target = selectedDialogueModel();
  const history: SpokenTurn[] = [];
  const characterRoles = roles.map(({ value }, index) => value.trim() || (
    index === 0 ? "Practical and curious. Give a specific observation or ask a focused question."
      : "Consider a different angle. Offer a specific example or challenge an assumption thoughtfully."
  ));
  for (let index = 0; ;) {
    signal.throwIfAborted();
    const position = index % 2;
    const [speaker, listener] = [cast[position], cast[1 - position]];
    const speakerName = speaker.label.textContent ?? "";
    setStatus(`Turn ${index + 1} · ${speakerName} preparing a reply`);
    const finalTurn = controls.phase === "wrap-requested";
    if (finalTurn) controls.phase = "closing";
    const idea = controls.idea;
    controls.idea = "";
    if (idea) ideaStatus.textContent = `Idea sent to ${speakerName}`;
    updateControls();

    const context = {
      topic: subject,
      speaker: speakerName,
      speakerRole: characterRoles[position],
      listener: listener.label.textContent,
      listenerRole: characterRoles[1 - position],
      history,
      ...(idea && { directorIdea: idea }),
    };
    const instructions = [
      `Act as ${speakerName} using speakerRole. Speak to the listener in first person and in the topic's language.`,
      finalTurn ? "This is the last reply. State one commitment or decision in fresh words. Skip questions and farewells."
        : index === 0 ? "Open with a specific observation or question about the topic."
          : idea ? "Answer the last line. Add one practical detail from directorIdea."
            : `${DEVELOPMENT_BEATS[(index - 1) % DEVELOPMENT_BEATS.length]} Do not restate an earlier point or quote a line from history.`,
      idea ? "Work directorIdea into this reply in your own words." : "",
      "Output one spoken sentence under 18 words. Omit names and labels.",
      !finalTurn && controls.autoEnd && index >= MIN_TURNS_BEFORE_CLOSING_CUE
        ? 'If the issue is resolved, start the closing sentence with "END:".' : "",
      !finalTurn && !controls.autoEnd ? "Keep the conversation open. Skip endings and goodbyes." : "",
    ].filter(Boolean).join(" ");
    const request = (revision?: string, recentHistory = history) => requestStageReply({
      ...target,
      input: [{ role: "user", content: JSON.stringify({ ...context, history: recentHistory }) }],
      instructions: revision ? `${instructions} Try a shorter, different line. ${revision}` : instructions,
      maxOutputTokens: 512,
      signal: AbortSignal.any([signal, AbortSignal.timeout(60000)]),
    });
    const assess = (line: string) => readSpokenTurn(line, context, {
      finalTurn, allowEnding: controls.autoEnd || finalTurn,
    });
    let reply = assess(await request());
    if (reply.issue) reply = assess(await request(reply.issue));
    if (reply.issue && !controls.autoEnd && !finalTurn && controls.phase === "open" && !controls.idea) {
      setStatus(`Turn ${index + 1} · Trying a new angle`);
      reply = assess(await request("Shift to a new aspect of the topic and ask one specific question.", history.slice(-1)));
    }
    signal.throwIfAborted();
    if (reply.issue) {
      if (!finalTurn && (controls.phase === "wrap-requested" || (controls.autoEnd && "repeated" in reply))) {
        controls.phase = "wrap-requested";
        continue;
      }
      if (!finalTurn && !controls.autoEnd) {
        setStatus("Conversation paused · Send an idea to continue");
        await waitForDirection(controls, signal);
        continue;
      }
      return "Conversation ended · No new line in character";
    }
    // An idea queued while an automatic ending was being drafted gets the next reply.
    if (reply.end && controls.phase === "open" && controls.idea) continue;
    if (reply.end || finalTurn) {
      controls.phase = "closing";
      updateControls();
    }
    await playLine({ text: reply.text, avatar: speaker.id, index });
    if (controls.phase === "closing") return "Conversation complete";
    history.push({ speaker: speakerName, text: reply.text });
    if (history.length > CONVERSATION_CONTEXT_TURNS) history.shift();
    index++;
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
  const controls: ConversationControls | null = mode === "continuous"
    ? { phase: "open", autoEnd: ending.value === "auto", idea: "" } : null;
  conversation = controls;
  ideaStatus.hidden = true;
  evidence.replaceChildren();
  updateControls();
  const speechMode: PlaybackMode = playback.value === "buffered" ? "buffered" : "streaming";
  runPlayback.textContent = speechMode === "buffered" ? "Buffered WAV" : "Streaming";
  turnGap.textContent = "—";
  let previousEnd: number | undefined;
  const playLine = async (line: DialogueLine) => {
    previousEnd = await speakTurn(currentStage, line, speechMode, run.signal, previousEnd);
  };
  try {
    await Promise.all(cast.map(({ id }) => currentStage.getHead(id)!.audioCtx.resume()));
    if (controls) {
      setStatus(await converse(playLine, run.signal, controls));
    } else {
      for (const line of lines) await playLine(line);
      setStatus("Dialogue complete");
    }
  } catch (error) {
    const stopped = mode === "continuous" ? "Conversation stopped" : "Dialogue stopped";
    setStatus(run.signal.aborted ? stopped : error instanceof Error ? error.message : String(error), !run.signal.aborted);
  } finally {
    conversation = null;
    active = null;
    if (controls?.idea) ideaStatus.textContent = "Conversation ended before this idea was sent";
    else if (controls?.phase === "closing") ideaStatus.hidden = true;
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
wrapConversation.addEventListener("click", () => {
  if (!conversation || conversation.phase !== "open" || active?.signal.aborted) return;
  conversation.phase = "wrap-requested";
  ideaStatus.hidden = false;
  ideaStatus.textContent = "Wrapping up after the current turn";
  updateControls();
  conversation.wake?.();
});
ideaInput.addEventListener("input", updateControls);
steerConversation.addEventListener("submit", (event) => {
  event.preventDefault();
  if (!conversation || sendIdea.disabled) return;
  conversation.idea = ideaInput.value.trim();
  ideaInput.value = "";
  ideaStatus.hidden = false;
  ideaStatus.textContent = "Idea queued for the next reply";
  updateControls();
  conversation.wake?.();
});
stop.addEventListener("click", () => {
  active?.abort();
  updateControls();
});
for (const { avatar } of cast) avatar.addEventListener("change", () => void loadStage());

void loadGateway();
void loadHereticAvailability();
window.addEventListener("focus", () => void loadHereticAvailability());
window.setInterval(() => {
  if (!document.hidden && !active && dialogueModel.value === "heretic") void loadHereticAvailability();
}, 10_000);
dialogueModel.addEventListener("change", () => {
  if (dialogueModel.value !== "heretic" && status.textContent === HERETIC_OFFLINE) setStatus("Core-X resident selected");
  updateControls();
});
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
