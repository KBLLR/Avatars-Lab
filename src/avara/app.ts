import { TalkingHead } from "@met4citizen/talkinghead";
import { disposeHead, getDefaultHeadAudioConfig, initHeadAudio } from "../avatar/head-manager";
import { transcribeAudio } from "../avatar/audio-decoder";
import { encodeWav } from "../avatar/encode-wav";
import { getMlxConfig } from "../mlx-config";
import { requestResidentReply } from "../runtime/openresponses-client";
import { streamSpeech } from "../runtime/audio-stream";
import { AvaraOrb, meter, type OrbMode } from "./orb";
import {
  describeRuntimeStatus, probeGatewayRuntime, resolveTtsSelection,
  type GatewayRuntimeSnapshot, type TtsSelection,
} from "./gateway-runtime";
import { buildStartNarration, narrateBuildStage, synthesizeAndPlay } from "./speech";
import {
  clampBatchCount, describeHumanBriefly, generateBatchGroup, generateRandomHuman, parseVibeIntent,
  type BatchMember, type GroupMemberProposal, type SpecTools,
} from "./random-batch";
import {
  ENTRIES, STEPS, UNSUPPORTED, SAFE_LIMITS, applyEntry, clampSpec, deepMerge, entryById, matchText, nameFor, newSpec, nextStep,
  optionsFor, summarize, validateSpec, type Gender, type Option, type Spec,
} from "./spec";
import { AvaraWarehouse, type Human } from "./warehouse";
import { alignHumanRig, standingArms } from "./stance";
import { finishHumanEyes } from "./eyes";
import { studio } from "./studio";
import { forgetWardrobe } from "./wardrobe";
import { attachFaceControls } from "./face-controls";
import { Trash2, createElement } from "lucide";

const RESIDENT_PROXY = "/api/llm";
const AUDIO_PROXY = "/api/audio";
const VOICE_PREF_KEY = "avatarLabs.avara.voiceMuted";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const stageEl = $<HTMLElement>("avara-stage");
const orbHost = $<HTMLElement>("avara-orb");
const avatarHost = $<HTMLElement>("avara-avatar");
const messageEl = $<HTMLElement>("avara-message");
const youEl = $<HTMLElement>("avara-you");
const optionsEl = $<HTMLElement>("avara-options");
const modeEl = $<HTMLElement>("avara-mode");
const summaryEl = $<HTMLElement>("avara-spec-summary");
const errorsEl = $<HTMLElement>("avara-spec-errors");
const buildBtn = $<HTMLButtonElement>("avara-build");
const randomBtn = $<HTMLButtonElement>("avara-random");
const batchSelect = $<HTMLSelectElement>("avara-batch-count");
const batchRerollBtn = $<HTMLButtonElement>("avara-batch-reroll");
const batchRosterEl = $<HTMLOListElement>("avara-batch-roster");
const saveBtn = $<HTMLButtonElement>("avara-save");
const cloneBtn = $<HTMLButtonElement>("avara-clone");
const resetBtn = $<HTMLButtonElement>("avara-reset");
const progressEl = $<HTMLElement>("avara-progress");
const progressBar = $<HTMLProgressElement>("avara-progress-bar");
const logEl = $<HTMLElement>("avara-log");
const form = $<HTMLFormElement>("avara-input");
const textEl = $<HTMLInputElement>("avara-text");
const talkBtn = $<HTMLButtonElement>("avara-talk");
const voiceBtn = $<HTMLButtonElement>("avara-voice-toggle");
const syncBtn = $<HTMLButtonElement>("avara-sync-gateway");
const retryBtn = $<HTMLButtonElement>("avara-retry-gateway");
const galleryEl = $<HTMLElement>("avara-gallery");
const galleryNote = $<HTMLElement>("avara-gallery-note");

const IDLE_URL = "/performance-assets/animations/idle_humanoid_standing_neutral_01.fbx";
const config = getMlxConfig();
const sttModel = config.sttModel || "whisper";
const warehouse = new AvaraWarehouse(config.warehouseBaseUrl || "http://127.0.0.1:5202");
const orb = new AvaraOrb(orbHost);
const audioCtx = new AudioContext();
const analyser = audioCtx.createAnalyser();
analyser.fftSize = 1024;
analyser.connect(audioCtx.destination);
const level = meter(analyser);

const specTools: SpecTools = {
  entries: ENTRIES, safeLimits: SAFE_LIMITS, entryById, newSpec, applyEntry, clampSpec, validateSpec, deepMerge,
};
let spec: Spec = newSpec();
const chosen = new Map<string, string>();
const done = new Set<string>();
const history: Array<{ role: "user" | "assistant"; content: string }> = [];
let batchCount = 1;
let batchMode: "random" | "vibe" = "vibe";
let batchQueue: BatchMember[] = [];
let batchSelectedIndex = 0;
let batchCancelled = false;
let mode: "gateway" | "guided" = "guided";
let residentModel: string | undefined;
let speechReady = false;
let voiceMuted = (() => {
  try { return localStorage.getItem(VOICE_PREF_KEY) === "1"; } catch { return false; }
})();
let audioLocked = false;
let pendingSpeech: string | null = null;
let lastSpokenText = "";
let ttsError = "";
let modeReason = "";
let runtimeSnapshot: GatewayRuntimeSnapshot = {
  gatewayOnline: false,
  textService: { state: "offline" },
  brokerMode: null,
  pressureLabel: null,
  audioStatus: "offline",
  voices: [],
  ttsModels: [],
};
let ttsSelection: TtsSelection = resolveTtsSelection(runtimeSnapshot, config);
let syncingRuntime: Promise<GatewayRuntimeSnapshot> | null = null;
let ready = false;
let building = false;
let builtSignature = ""; // spec of the last successful build; Build stays off until the spec changes
let current: Human | null = null;
let head: TalkingHead | null = null;
let detachControls: (() => void) | undefined;
let conversation = 0;
let humans: Human[] = [];
let metering = 0;
const addLashes = $<HTMLInputElement>("avara-add-lashes");
addLashes.onchange = () => renderSpec();
const discard = $<HTMLButtonElement>("avara-discard");
const categories: Record<string, string> = {
  "clothing.outfit.item": "clothing", "clothing.footwear.item": "footwear",
  "hair.head.style": "hair-style", "hair.faceHair.style": "facial-hair",
  "skin.texture": "skin", "eyes.irisColor": "eyes",
};
const editor = studio(() => spec, (draft, key) => {
  if (building) return;
  const previousStep = nextStep(spec, done)?.id;
  spec = draft;
  const category = categories[key];
  if (category) { chosen.delete(category); done.add(category); }
  if (key === "age.years" || key === "height.cm") done.add(key.split(".")[0]);
  if (key.startsWith("hair.eyebrows.")) chosen.delete("eyebrows");
  if (key.startsWith("body.")) chosen.delete("body");
  if (key.startsWith("hair.head.") && key !== "hair.head.style") chosen.delete("hair-color");
  if (key.startsWith("clothing.outfit.colors")) chosen.delete("clothing-color");
  // Only a completed choice advances the interview. Dragging a slider must
  // never launch a stream of spoken prompts or clear a pending question.
  if (mode === "guided" && previousStep && previousStep === category && key !== "eyes.irisColor") guidedNext();
  if (key !== "name" && (done.has("gender") || mode === "gateway")) ready = true;
  if (batchCount >= 2 && batchQueue[batchSelectedIndex]) {
    batchQueue[batchSelectedIndex].spec = spec;
    batchQueue[batchSelectedIndex].chosen = new Map(chosen);
  }
  renderSpec();
}, () => humans.map(human => human.name));

const setMode = (value: OrbMode) => { orb.setMode(value); stageEl.dataset.mode = value; };
const startMeter = (source: () => number) => {
  cancelAnimationFrame(metering);
  const tick = () => { orb.setLevel(source()); metering = requestAnimationFrame(tick); };
  tick();
};
const stopMeter = () => { cancelAnimationFrame(metering); orb.setLevel(0); };

function renderBatchRoster() {
  const isBatch = batchCount >= 2 && batchQueue.length >= 2;
  batchSelect.value = String(batchCount);
  batchRerollBtn.hidden = !isBatch;
  batchRosterEl.hidden = !isBatch;
  if (!isBatch) {
    batchRosterEl.replaceChildren();
    return;
  }
  batchRosterEl.replaceChildren(...batchQueue.map((member, index) => {
    const li = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "avara-batch-item";
    button.setAttribute("aria-current", String(index === batchSelectedIndex));
    button.disabled = building;
    const s = member.spec as Record<string, any>;
    const left = document.createElement("span");
    const strong = document.createElement("strong");
    strong.textContent = `${index + 1}. ${member.spec.name}`;
    const meta = document.createElement("small");
    meta.className = "avara-batch-item__meta";
    meta.textContent = [
      member.spec.gender === "female" ? "Woman" : "Man",
      typeof s.age?.years === "number" ? `${s.age.years} y` : null,
      typeof s.height?.cm === "number" ? `${s.height.cm} cm` : null,
    ].filter(Boolean).join(" · ");
    left.append(strong, meta);
    const badge = document.createElement("span");
    badge.className = "avara-batch-item__status";
    badge.textContent = member.status;
    button.append(left, badge);
    button.onclick = () => {
      if (building) return;
      batchSelectedIndex = index;
      spec = member.spec;
      chosen.clear();
      for (const [k, v] of member.chosen) chosen.set(k, v);
      renderSpec(true);
    };
    li.append(button);
    return li;
  }));
}

function renderSpec(refresh = false) {
  editor.sync(refresh);
  for (const element of [form, optionsEl, galleryEl, cloneBtn, resetBtn, discard, randomBtn, batchSelect, batchRerollBtn, $("avara-studio"), $("avara-feature")])
    element.inert = building;
  summaryEl.replaceChildren(...summarize(spec, chosen).flatMap(([key, value]) => {
    const dt = document.createElement("dt"); dt.textContent = key;
    const dd = document.createElement("dd"); dd.textContent = value;
    return [dt, dd];
  }));
  clampSpec(spec);
  const errors = validateSpec(spec);
  errorsEl.textContent = errors.length ? errors.slice(0, 3).join("; ") : "";
  const isBatch = batchCount >= 2 && batchQueue.length >= 2;
  const unchanged = !isBatch && builtSignature !== "" && builtSignature === JSON.stringify(spec) && !addLashes.checked;
  buildBtn.textContent = isBatch ? `Build group (${batchQueue.length})` : current ? "Rebuild as new" : "Build human";
  discard.hidden = isBatch || !current || !builtSignature || unchanged;
  if (current) saveBtn.disabled = building || !unchanged || current.source !== "local" ||
    humans.some(item => item.source === "warehouse" && item.id === current!.id);
  const previewOnly = !isBatch && Boolean(current && !builtSignature);
  const batchHasQueued = isBatch && batchQueue.some((member) => member.status === "queued" || member.status === "failed");
  buildBtn.disabled = building || previewOnly || (!isBatch && !ready) || (isBatch && !batchHasQueued) || errors.length > 0 || unchanged;
  buildBtn.title = unchanged ? "Already built. Change something to build again." : "";
  stageEl.dataset.ready = String(ready || batchHasQueued);
  renderBatchRoster();
}

function setBatchGroup(options: {
  count: number;
  mode: "random" | "vibe";
  proposals?: readonly GroupMemberProposal[];
  genderLock?: Gender;
  announce?: boolean;
}) {
  const nextCount = clampBatchCount(options.count);
  batchCount = nextCount;
  batchMode = options.mode;
  batchSelectedIndex = 0;
  if (nextCount < 2) {
    batchQueue = [];
    renderSpec(true);
    return;
  }
  current = null;
  builtSignature = "";
  cloneBtn.disabled = true;
  saveBtn.disabled = true;
  const hasSeed = chosen.size > 0 || Boolean((spec as Record<string, any>).age?.years) || Boolean((spec as Record<string, any>).clothing);
  batchQueue = generateBatchGroup(specTools, {
    count: nextCount,
    mode: options.mode === "vibe" && (hasSeed || options.proposals?.length) ? "vibe" : "random",
    baseSpec: hasSeed ? spec : undefined,
    baseChosen: hasSeed ? chosen : undefined,
    proposals: options.proposals,
    genderLock: options.genderLock,
    existingNames: humans.map((item) => item.name),
  });
  spec = batchQueue[0].spec;
  chosen.clear();
  for (const [k, v] of batchQueue[0].chosen) chosen.set(k, v);
  for (const step of STEPS) done.add(step.id);
  ready = true;
  renderSpec(true);
  if (options.announce) {
    const names = batchQueue.map((member) => member.spec.name).join(", ");
    say(`Prepared a group of ${batchQueue.length}: ${names}. Click any member on the right to tweak, or build the whole group.`,
      [{ id: "action:build", label: `Build group (${batchQueue.length})` }, { id: "action:random", label: "Re-roll group" }]);
  }
}

function rollRandom(announce = true) {
  if (building) return;
  if (batchCount >= 2) {
    setBatchGroup({ count: batchCount, mode: "random", announce });
    return;
  }
  clearPreview();
  current = null;
  builtSignature = "";
  cloneBtn.disabled = true;
  saveBtn.disabled = true;
  stageEl.dataset.view = "orb";
  avatarHost.hidden = true;
  const rolled = generateRandomHuman(specTools, { existingNames: humans.map((item) => item.name) });
  spec = rolled.spec;
  chosen.clear();
  for (const [k, v] of rolled.chosen) chosen.set(k, v);
  for (const step of STEPS) done.add(step.id);
  ready = true;
  renderSpec(true);
  if (announce) {
    const brief = describeHumanBriefly(spec, chosen, entryById);
    say(`Rolled a random human: ${brief}. Want to build them or roll another?`,
      [{ id: "action:build", label: "Build human" }, { id: "action:random", label: "Roll again" }]);
  }
}

function say(message: string, options: Option[]) {
  messageEl.textContent = message;
  optionsEl.replaceChildren(...options.map((option) => {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "avara-chip";
    chip.dataset.optionId = option.id;
    chip.textContent = option.label;
    chip.addEventListener("click", () => void choose(option));
    return chip;
  }));
  history.push({ role: "assistant", content: message });
  renderSpec(true);
  void speak(message);
}

const stepFor = (category: string) => STEPS.find((step) => step.category === category);

function applyOption(option: Option): boolean {
  if (option.id.startsWith("gender:")) {
    const gender = option.id.slice(7) as Gender;
    if (spec.gender !== gender) {
      const previousName = spec.name;
      spec = newSpec(gender);
      spec.name = previousName;
      chosen.clear();
      done.clear();
    }
    done.add("gender");
    return true;
  }
  if (option.id === "skip") {
    const step = nextStep(spec, done);
    if (step) done.add(step.id);
    return true;
  }
  const entry = entryById(option.id);
  if (!entry || !entry.genders.includes(spec.gender)) return false;
  applyEntry(spec, entry);
  chosen.set(entry.category, entry.id);
  const step = stepFor(entry.category);
  if (step) done.add(step.id);
  return true;
}

function guidedNext(prefix = "") {
  const step = nextStep(spec, done);
  if (!step) {
    ready = true;
    if (!spec.name || spec.name === "AVARA human") spec.name = nameFor(spec, chosen);
    const summary = summarize(spec, chosen).map(([key, value]) => `${key.toLowerCase()} ${value}`).join(", ");
    say(`${prefix}That's everything I need: ${summary}. Shall I build them? It takes about a minute in Blender.`,
      [{ id: "action:build", label: "Build human" }, { id: "action:restart", label: "Start over" }]);
    return;
  }
  ready = false;
  const section = Object.keys(categories).find(key => categories[key] === step.category);
  if (section) editor.browse(section);
  say(prefix + step.question, optionsFor(step, spec.gender));
}

function systemPrompt(): string {
  const ids = new Map<string, string[]>();
  for (const entry of ENTRIES) {
    ids.set(entry.category, [...(ids.get(entry.category) ?? []), entry.id]);
  }
  return [
    "You are AVARA, the Avatar Labs orchestrator, running the humans-on-demand skill: have a fluent, natural creative conversation that turns vibes, moods, archetypes, stories, or specific details into realistic Human Generator 4.0.38 humans.",
    "Be fluent and creative: do NOT quiz the user step by step or force them through option lists. When the user gives even a loose vibe (like 'moody Berlin DJ', 'warm Italian grandmother', 'minimalist architect', '90s jazz trio'), immediately interpret what they mean, fill in a complete coherent character (or group of 2-10 if asked), describe who you pictured in 1-2 natural sentences, and set ready=true so they can build right away or riff further.",
    "Leave \"options\": [] by default! Only include 1-3 short optional ideas if the user asks for suggestions or seems undecided. For the opening greeting, invite a vibe, a random roll, or a group of 2-10 in one warm sentence.",
    "You can apply traits directly with \"vocabularyIds\" (real IDs from the list below) plus \"specPatch\" (gender, name, age.years, height.cm, eyes.irisColor). If the user asks for a random human or surprise, set \"randomize\": true. If the user asks for a group/batch/cast/team of 2 to 10 humans, set \"batchCount\" (2-10) and optionally include \"group\": [{\"name\", \"gender\", \"age\", \"height\", \"vocabularyIds\"}] so every member is distinct yet fits the vibe.",
    "For brows use hair.eyebrows or eyebrow vocabulary, preserving the preset unless asked. For logos or custom fabric prints, direct the user to hover clothing in the built preview and use Print studio (browser-local, never part of specPatch).",
    "For refinements, change only the requested attributes and preserve the rest of the current spec. Bodies and faces are clamped to realistic adult ranges: aged " + SAFE_LIMITS.age.safeMin + "-" + SAFE_LIMITS.age.safeMax + ", height " + SAFE_LIMITS.heightCm.safeMin + "-" + SAFE_LIMITS.heightCm.safeMax + " cm. Unsupported (note kindly and offer the closest realistic version): " + UNSUPPORTED.join("; ") + ".",
    "Reply with ONE JSON object and nothing else: {\"message\": string, \"vocabularyIds\"?: string[], \"specPatch\"?: object, \"ready\"?: boolean, \"randomize\"?: boolean, \"batchCount\"?: number, \"group\"?: [{\"name\"?: string, \"gender\"?: \"female\"|\"male\", \"age\"?: number, \"height\"?: number, \"vocabularyIds\"?: string[]}], \"options\"?: [{\"label\": string, \"vocabularyId\"?: string}]}.",
    "Vocabulary ids by category: " + [...ids].map(([category, list]) => category + ": " + [...new Set(list)].slice(0, 28).join(", ")).join(" | "),
    "Current spec (batchCount=" + batchCount + "): " + JSON.stringify(spec),
  ].join("\n");
}

interface AvaraTurn {
  message: string;
  options: Array<{ label: string; vocabularyId?: string }>;
  vocabularyIds?: string[];
  specPatch?: Record<string, unknown>;
  ready?: boolean;
  randomize?: boolean;
  batchCount?: number;
  group?: GroupMemberProposal[];
}

function parseTurn(text: string): AvaraTurn {
  const clean = text.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, "$1");
  const turn = JSON.parse(clean);
  if (!turn || typeof turn.message !== "string" || !turn.message.trim() || turn.message.length > 1500) {
    throw new Error("AVARA reply does not match the turn contract.");
  }
  const options = turn.options === undefined ? [] : turn.options;
  if (!Array.isArray(options) || options.length > 12 ||
      !options.every((option: any) => option && typeof option.label === "string" && option.label.length <= 100 &&
        (option.vocabularyId === undefined || typeof option.vocabularyId === "string")) ||
      (turn.ready !== undefined && typeof turn.ready !== "boolean") ||
      (turn.randomize !== undefined && typeof turn.randomize !== "boolean") ||
      (turn.batchCount !== undefined && (typeof turn.batchCount !== "number" || !Number.isFinite(turn.batchCount))) ||
      (turn.vocabularyIds !== undefined && (!Array.isArray(turn.vocabularyIds) || turn.vocabularyIds.length > 24 ||
        !turn.vocabularyIds.every((id: unknown) => typeof id === "string"))) ||
      (turn.group !== undefined && (!Array.isArray(turn.group) || turn.group.length > 10 ||
        !turn.group.every((member: any) => member && typeof member === "object" && !Array.isArray(member)))) ||
      (turn.specPatch !== undefined && (!turn.specPatch || typeof turn.specPatch !== "object" || Array.isArray(turn.specPatch)))) {
    throw new Error("AVARA reply does not match the turn contract.");
  }
  if (turn.specPatch) {
    const trial = deepMerge(structuredClone(spec), turn.specPatch);
    clampSpec(trial);
    if (validateSpec(trial).length) throw new Error("AVARA proposed an invalid change.");
  }
  return { ...turn, options } as AvaraTurn;
}

async function gatewayTurn(userText: string) {
  const session = conversation;
  const intent = parseVibeIntent(userText);
  setMode("thinking");
  history.push({ role: "user", content: userText });
  try {
    const request = (repair: boolean) => requestResidentReply({
      baseUrl: RESIDENT_PROXY, expectedModel: residentModel, input: history.slice(-16),
      instructions: systemPrompt() + (repair ? "\nYour previous answer was invalid. Return the required JSON object with valid fields only." : ""),
      maxOutputTokens: 900, signal: AbortSignal.timeout(30_000),
    });
    const sendWithWallSync = async (repair: boolean) => {
      try {
        return await request(repair);
      } catch (error) {
        if (session !== conversation) throw error;
        const message = error instanceof Error ? error.message : String(error);
        // If the operator switched models via Core-X Wall Menu Bar mid-session,
        // re-sync the resident model once and retry transparently.
        if (!/resident model changed|No resident model was admitted/i.test(message)) throw error;
        const fresh = await syncGatewayRuntime({ promoteToGateway: true });
        if (session !== conversation) throw error;
        if (fresh.textService.state !== "ready") throw error;
        residentModel = fresh.textService.model;
        return await request(repair);
      }
    };
    let turn: AvaraTurn;
    try { turn = parseTurn(await sendWithWallSync(false)); }
    catch (firstError) {
      if (session !== conversation) return;
      const detail = firstError instanceof Error ? firstError.message : String(firstError);
      if (/No resident model was admitted|Gateway request unavailable|Gateway did not verify/i.test(detail)) throw firstError;
      turn = parseTurn(await sendWithWallSync(true));
    }
    if (session !== conversation) return;
    history.pop(); // say() records the assistant message

    const requestedBatch = turn.group && turn.group.length >= 2
      ? clampBatchCount(turn.group.length)
      : turn.batchCount && turn.batchCount >= 2
        ? clampBatchCount(turn.batchCount)
        : intent.batchCount;

    if (turn.randomize && !requestedBatch) {
      const rolled = generateRandomHuman(specTools, {
        gender: (turn.specPatch?.gender === "female" || turn.specPatch?.gender === "male") ? turn.specPatch.gender : intent.genderLock,
        existingNames: humans.map((item) => item.name),
      });
      spec = rolled.spec;
      chosen.clear();
      for (const [k, v] of rolled.chosen) chosen.set(k, v);
      for (const step of STEPS) done.add(step.id);
    }

    let appliedSpecChange = Boolean(turn.randomize);
    if (turn.specPatch && typeof turn.specPatch === "object") {
      const prevGender = spec.gender;
      const trial = deepMerge(structuredClone(spec), turn.specPatch);
      clampSpec(trial);
      const errors = validateSpec(trial);
      if (errors.length) errorsEl.textContent = "Ignored an invalid change from AVARA: " + errors[0];
      else {
        if (trial.gender !== prevGender) { chosen.clear(); }
        spec = trial as Spec;
        appliedSpecChange = true;
      }
    }

    if (turn.vocabularyIds?.length) {
      for (const id of turn.vocabularyIds) {
        const entry = entryById(id);
        if (!entry || !entry.genders.includes(spec.gender)) continue;
        const trial = structuredClone(spec);
        applyEntry(trial, entry);
        clampSpec(trial);
        if (!validateSpec(trial).length) {
          spec = trial;
          chosen.set(entry.category, entry.id);
          const step = stepFor(entry.category);
          if (step) done.add(step.id);
          appliedSpecChange = true;
        }
      }
    }

    const options: Option[] = (turn.options ?? []).slice(0, 12).flatMap((option) => {
      const entry = option.vocabularyId ? entryById(option.vocabularyId) : undefined;
      if (entry) return [{ id: entry.id, label: option.label || entry.phrases[0] }];
      return option.label ? [{ id: "say:" + option.label, label: option.label }] : [];
    });

    if (requestedBatch && requestedBatch >= 2) {
      setBatchGroup({
        count: requestedBatch,
        mode: turn.randomize || intent.random ? "random" : "vibe",
        proposals: turn.group,
        genderLock: intent.genderLock,
        announce: false,
      });
      options.unshift({ id: "action:build", label: `Build group (${batchQueue.length})` });
    } else {
      const isInitialGreeting = history.length === 0 && /^Hi AVARA/i.test(userText);
      ready = (Boolean(current) || Boolean(turn.ready) || (!isInitialGreeting && appliedSpecChange)) && !validateSpec(spec).length;
      if (ready) {
        if (!spec.name || spec.name === "AVARA human") spec.name = nameFor(spec, chosen);
        options.unshift({ id: "action:build", label: "Build human" });
      }
    }

    setMode("idle");
    say(turn.message, options);
  } catch (error) {
    if (session !== conversation) return;
    mode = "guided";
    updateModeLabel(error instanceof Error ? error.message : String(error));
    setMode("idle");
    guidedNext("I couldn’t use the model reply. You can continue with guided options or retry the model. ");
  }
}

async function choose(option: Option) {
  if (option.id === "action:build") return build();
  if (option.id === "action:restart") return reset();
  if (option.id === "action:save") return save();
  if (option.id === "action:random") { rollRandom(true); return; }
  youEl.textContent = "You: " + option.label;
  if (option.id.startsWith("say:")) return handleText(option.label);
  const applied = applyOption(option);
  if (mode === "gateway") return gatewayTurn(`I choose: ${option.label}${applied && !option.id.startsWith("gender:") && option.id !== "skip" ? ` (vocabularyId ${option.id})` : ""}`);
  guidedNext();
}

async function handleText(text: string) {
  interruptSpeech();
  const value = text.trim();
  if (!value) return;
  youEl.textContent = "You: " + value;
  const intent = parseVibeIntent(value);
  if (mode === "gateway") {
    // Resolve supported appearance terms locally so a conversational summary
    // cannot claim a hairstyle without also updating the build spec.
    const next = structuredClone(spec);
    const { matched, gender } = matchText(value, next);
    clampSpec(next);
    if (!validateSpec(next).length) {
      if (gender && gender !== spec.gender) { chosen.clear(); done.clear(); }
      spec = next;
      if (gender) done.add("gender");
      for (const entry of matched) {
        chosen.set(entry.category, entry.id);
        const step = stepFor(entry.category);
        if (step) done.add(step.id);
      }
    }
    return gatewayTurn(value);
  }
  if (intent.batchCount && intent.batchCount >= 2) {
    matchText(value, spec);
    setBatchGroup({
      count: intent.batchCount,
      mode: intent.random ? "random" : "vibe",
      genderLock: intent.genderLock,
      announce: true,
    });
    return;
  }
  if (intent.random) {
    rollRandom(true);
    return;
  }
  if (current && /\b(older|younger)\b/i.test(value)) {
    const age = Number((spec.age as { years?: number } | undefined)?.years ?? 35);
    spec = deepMerge(spec, { age: { years: age + (/\bolder\b/i.test(value) ? 5 : -5) } });
    clampSpec(spec);
    ready = true;
    say("I adjusted the age. Review the change and rebuild when ready.", [{ id: "action:build", label: "Rebuild human" }]);
    return;
  }
  const lower = value.toLowerCase();
  if (/\b(build|go ahead|yes|create)\b/u.test(lower) && ready) return build();
  if (/\b(glasses|tattoo|scar|piercing|hat|child|kid|teen|baby|elf|alien)\b/u.test(lower)) {
    return guidedNext("That isn't something this Human Generator install supports, so let's stay with what it can do. ");
  }
  const before = spec.gender;
  const { matched, gender } = matchText(value, spec);
  if (gender) { done.add("gender"); if (gender !== before) { chosen.clear(); } }
  for (const entry of matched) {
    chosen.set(entry.category, entry.id);
    const step = stepFor(entry.category);
    if (step) done.add(step.id);
  }
  if (/\b\d{2}\s*(?:years?|yo)\b/u.test(lower)) done.add("age");
  if (/\b\d{3}\s*cm\b/u.test(lower)) done.add("height");
  const names = matched.map((entry) => entry.phrases[0]);
  guidedNext(names.length || gender ? `Got it${names.length ? ": " + names.join(", ") : ""}. ` : "I couldn't match that to Human Generator options, so pick one below. ");
}

let speechRequest: AbortController | undefined;
function interruptSpeech() {
  pendingSpeech = null;
  speechRequest?.abort();
  speechRequest = undefined;
  stopMeter();
}

function updateVoiceButton() {
  if (!speechReady) {
    voiceBtn.textContent = "Voice offline";
    voiceBtn.setAttribute("aria-pressed", "false");
    voiceBtn.title = "Start mlx-audio in Core-X Wall to enable AVARA voice.";
    orbHost.dataset.audioLocked = "false";
    return;
  }
  if (voiceMuted) {
    voiceBtn.textContent = "Voice muted";
    voiceBtn.setAttribute("aria-pressed", "false");
    voiceBtn.title = "Unmute AVARA speech.";
    orbHost.dataset.audioLocked = "false";
    return;
  }
  if (audioLocked) {
    voiceBtn.textContent = "Enable voice";
    voiceBtn.setAttribute("aria-pressed", "false");
    voiceBtn.title = "Browser paused audio until you interact. Click to let AVARA speak.";
    orbHost.dataset.audioLocked = "true";
    return;
  }
  voiceBtn.textContent = "Voice on";
  voiceBtn.setAttribute("aria-pressed", "true");
  voiceBtn.title = `Speaking through Core-X Gateway (${ttsSelection.model} · ${ttsSelection.voice}). Click to mute.`;
  orbHost.dataset.audioLocked = "false";
}

async function speak(text: string) {
  const clean = text.trim();
  if (!clean) return;
  lastSpokenText = clean;
  if (voiceMuted || !speechReady || talkBtn.getAttribute("aria-pressed") === "true") return;
  interruptSpeech();
  const request = new AbortController();
  speechRequest = request;
  try {
    const activeHead = head;
    const ctx = activeHead?.audioCtx ?? audioCtx;
    // Connect upstream of head.audioAnalyzerNode so both HeadAudio lip-sync
    // and the AVARA orb waveform meter receive the speech signal.
    const output = activeHead ? activeHead.audioAnalyzerNode : analyser;
    const outcome = await synthesizeAndPlay({
      text: clean,
      audioBaseUrl: AUDIO_PROXY,
      selection: ttsSelection,
      ctx,
      output,
      signal: request.signal,
      stream: streamSpeech,
      onPlaybackStart: () => {
        if (request.signal.aborted) return;
        audioLocked = false;
        ttsError = "";
        delete modeEl.dataset.tts;
        startMeter(activeHead ? meter(activeHead.audioAnalyzerNode) : level);
        setMode("speaking");
        updateModeLabel(modeReason);
      },
    });
    if (outcome.status === "locked") {
      audioLocked = true;
      pendingSpeech = clean;
      updateModeLabel(modeReason);
    }
  } catch (error) {
    if (request.signal.aborted) return;
    ttsError = error instanceof Error ? error.message : String(error);
    modeEl.dataset.tts = "failed";
    console.warn("AVARA speech failed", error);
    updateModeLabel(modeReason);
    void syncGatewayRuntime({ promoteToGateway: false });
  } finally {
    if (speechRequest === request) {
      speechRequest = undefined;
      stopMeter();
      setMode(building ? "building" : "idle");
    }
  }
}

function unlockAudioFromGesture() {
  if (audioCtx.state === "suspended") void audioCtx.resume().catch(() => undefined);
  if (head?.audioCtx.state === "suspended") void head.audioCtx.resume().catch(() => undefined);
  if (audioLocked && !voiceMuted && speechReady) {
    audioLocked = false;
    const queued = pendingSpeech;
    pendingSpeech = null;
    updateModeLabel(modeReason);
    if (queued) void speak(queued);
  }
}

let recorder: MediaRecorder | null = null;
let discardRecording = false;
let openingMic = false;
let stopOnOpen = false;
async function toggleTalk() {
  if (recorder?.state === "recording") { recorder.stop(); return; }
  if (openingMic) return;
  openingMic = true;
  stopOnOpen = false;
  interruptSpeech();
  discardRecording = false;
  if (!speechReady) {
    await syncGatewayRuntime({ promoteToGateway: false });
    if (!speechReady) {
      openingMic = false;
      messageEl.textContent = "Gateway audio (mlx-audio) is offline. Start mlx-audio in Core-X Wall, or type your message.";
      return;
    }
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    if (audioCtx.state !== "running") await audioCtx.resume();
    const mic = audioCtx.createMediaStreamSource(stream);
    const micAnalyser = audioCtx.createAnalyser();
    micAnalyser.fftSize = 1024;
    mic.connect(micAnalyser);
    startMeter(meter(micAnalyser));
    const parts: Blob[] = [];
    const active = new MediaRecorder(stream);
    recorder = active;
    active.ondataavailable = (event) => { if (event.data.size) parts.push(event.data); };
    active.onstop = async () => {
      recorder = null;
      stream.getTracks().forEach((track) => track.stop());
      mic.disconnect();
      stopMeter();
      talkBtn.setAttribute("aria-pressed", "false");
      talkBtn.textContent = "Talk";
      setMode("idle");
      $<HTMLButtonElement>("avara-cancel-talk").hidden = true;
      if (discardRecording) return;
      try {
        setMode("thinking");
        // Chrome and Safari emit different containers. The Gateway STT worker expects WAV.
        const recording = new Blob(parts, { type: active.mimeType });
        if (!recording.size) throw new Error("Empty recording. Hold Talk while speaking.");
        const decoded = await audioCtx.decodeAudioData(await recording.arrayBuffer()).catch(() => {
          throw new Error("Recording too short or unreadable. Hold Talk while speaking.");
        });
        const wav = encodeWav(decoded.getChannelData(0), decoded.sampleRate);
        const file = new File([wav], "avara-talk.wav", { type: "audio/wav" });
        const { text } = await transcribeAudio(file, { audioBaseUrl: "/api/audio", sttModel }, () => {});
        setMode("idle");
        await handleText(text);
      } catch (error) {
        setMode("idle");
        const detail = error instanceof Error ? error.message : String(error);
        const status = detail.match(/STT error \((\d+)\)/)?.[1];
        messageEl.textContent = status
          ? `Gateway transcription unavailable (HTTP ${status}). Try Talk again or type your message.`
          : "I couldn't hear that. " + detail;
      }
    };
    active.start();
    $<HTMLButtonElement>("avara-cancel-talk").hidden = false;
    talkBtn.setAttribute("aria-pressed", "true");
    talkBtn.textContent = "Stop";
    setMode("listening");
    if (stopOnOpen) active.stop();
  } catch (error) {
    recorder = null;
    talkBtn.setAttribute("aria-pressed", "false");
    messageEl.textContent = "The microphone is unavailable: " + (error instanceof Error ? error.message : String(error));
  } finally { openingMic = false; }
}

let activeBuildId: string | undefined;
const cancelBuild = $<HTMLButtonElement>("avara-cancel-build");
const buildStage = $<HTMLOutputElement>("avara-build-stage");
cancelBuild.onclick = async () => {
  batchCancelled = true;
  if (!activeBuildId) return;
  cancelBuild.disabled = true;
  try {
    const response = await fetch("/api/avara/build/cancel", { method: "POST",
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: activeBuildId }) });
    if (!response.ok) throw new Error("The build could not be cancelled.");
    buildStage.textContent = "Stopping Blender…";
  } catch (error) { buildStage.textContent = String(error); cancelBuild.disabled = false; }
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function runBlenderBuild(
  targetSpec: Spec,
  options: { parentId?: string; isRebuild?: boolean; batchIndex?: number; batchTotal?: number },
): Promise<{ state: "done"; human: Human } | { state: "cancelled" } | { state: "failed"; error: string }> {
  const response = await fetch("/api/avara/build", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ spec: targetSpec, parentId: options.parentId }),
  });
  const started = await response.json();
  if (!response.ok) {
    return { state: "failed", error: [started.error, ...(started.errors ?? [])].filter(Boolean).join(" ") || `HTTP ${response.status}` };
  }
  const prefix = options.batchTotal ? `[${options.batchIndex! + 1}/${options.batchTotal}] ${targetSpec.name} · ` : "";
  if (options.batchTotal) {
    const startLine = `Building ${options.batchIndex! + 1} of ${options.batchTotal}: ${targetSpec.name}.`;
    messageEl.textContent = startLine;
    void speak(startLine);
  } else {
    say(buildStartNarration(targetSpec.name, Boolean(options.isRebuild)), []);
  }
  let job = started;
  let lastNarratedStage = "";
  activeBuildId = started.id;
  cancelBuild.hidden = false;
  cancelBuild.disabled = false;
  while (["running", "validating", "cancelling"].includes(job.state)) {
    buildStage.textContent = prefix + (job.stage || job.state) + (job.etaSeconds == null ? "" : ` · about ${job.etaSeconds}s remaining`);
    if (Number.isFinite(job.progress)) {
      progressBar.value = options.batchTotal
        ? ((options.batchIndex! + job.progress / 100) / options.batchTotal) * 100
        : job.progress;
    }
    if (job.stage && job.stage !== lastNarratedStage) {
      const update = narrateBuildStage(job.stage);
      if (update) {
        lastNarratedStage = job.stage;
        messageEl.textContent = options.batchTotal ? `${targetSpec.name}: ${update}` : update;
        void speak(options.batchTotal ? `${targetSpec.name}: ${update}` : update);
      }
    }
    await sleep(1500);
    job = await (await fetch("/api/avara/build", { cache: "no-store" })).json();
    const lines: string[] = job.lines ?? [];
    logEl.textContent = lines.slice(-8).join("\n");
    if (job.id !== activeBuildId) return { state: "failed", error: "The active build changed." };
  }
  buildStage.textContent = prefix + (job.stage || job.state);
  if (job.state === "cancelled") return { state: "cancelled" };
  if (job.state !== "done" || !job.human) {
    return { state: "failed", error: "The build failed: " + ((job.errors ?? []).join(" ") || (job.lines ?? []).slice(-3).join(" ")) };
  }
  return { state: "done", human: { ...job.human, source: "local" } };
}

async function buildBatch() {
  if (building || batchQueue.length < 2) return;
  conversation++;
  building = true;
  batchCancelled = false;
  renderSpec();
  setMode("building");
  progressEl.hidden = false;
  progressBar.value = 1;
  logEl.textContent = "";
  const total = batchQueue.length;
  let completed = 0;
  let lastBuilt: Human | null = null;
  try {
    for (let index = 0; index < total; index += 1) {
      const member = batchQueue[index];
      if (member.status === "done") { completed += 1; continue; }
      if (batchCancelled) {
        member.status = "cancelled";
        renderBatchRoster();
        continue;
      }
      batchSelectedIndex = index;
      spec = member.spec;
      chosen.clear();
      for (const [k, v] of member.chosen) chosen.set(k, v);
      member.status = "building";
      renderSpec(true);

      const outcome = await runBlenderBuild(member.spec, { batchIndex: index, batchTotal: total });
      if (outcome.state === "done") {
        member.status = "done";
        member.builtId = outcome.human.id;
        completed += 1;
        lastBuilt = outcome.human;
        progressBar.value = (completed / total) * 100;
        await refreshGallery();
        renderBatchRoster();
      } else if (outcome.state === "cancelled") {
        member.status = "cancelled";
        batchCancelled = true;
        renderBatchRoster();
      } else {
        member.status = "failed";
        member.error = outcome.error;
        renderBatchRoster();
        messageEl.textContent = `${member.spec.name} failed: ${outcome.error}`;
      }
    }
    if (lastBuilt) {
      current = lastBuilt;
      builtSignature = JSON.stringify(lastBuilt.spec ?? spec);
      await showHuman(lastBuilt, { announce: false });
    }
    if (batchCancelled) {
      say(`Batch cancelled after ${completed} of ${total} humans. Completed builds are in the gallery.`,
        [{ id: "action:random", label: "New random group" }, { id: "action:restart", label: "Start over" }]);
    } else if (completed === total) {
      progressBar.value = 100;
      say(`Finished all ${total} humans in the group. Open any of them in the gallery to inspect or save to Warehouse.`,
        [{ id: "action:random", label: "Roll another group" }, { id: "action:restart", label: "Start over" }]);
    } else {
      say(`Finished ${completed} of ${total} humans in the group. Check the queue for details or retry failed builds.`,
        [{ id: "action:build", label: "Retry remaining" }, { id: "action:restart", label: "Start over" }]);
    }
  } finally {
    activeBuildId = undefined;
    cancelBuild.hidden = true;
    building = false;
    if (stageEl.dataset.view !== "avatar") setMode("idle");
    renderSpec();
  }
}

async function build() {
  if (batchCount >= 2 && batchQueue.length >= 2) return buildBatch();
  const errors = validateSpec(spec);
  if (building || (current && !builtSignature) || !ready || (!addLashes.checked && JSON.stringify(spec) === builtSignature) || errors.length) { errorsEl.textContent = errors.join("; "); return; }
  if (!spec.name || spec.name === "AVARA human") spec.name = nameFor(spec, chosen);
  const sourceId = current?.metadata?.id ?? current?.id;
  const parentId = typeof sourceId === "string" && /^avara-\d{8}-\d{6}$/.test(sourceId) ? sourceId : undefined;
  conversation++;
  building = true; batchCancelled = false; renderSpec(); setMode("building");
  progressEl.hidden = false; progressBar.value = 2; logEl.textContent = "";
  try {
    const outcome = await runBlenderBuild(spec, { parentId, isRebuild: Boolean(current) });
    if (outcome.state === "cancelled") {
      say("Build cancelled. You can revise the spec or rebuild.", []);
      return;
    }
    if (outcome.state === "failed") throw new Error(outcome.error);
    progressBar.value = 100;
    builtSignature = JSON.stringify(spec);
    current = outcome.human;
    await refreshGallery();
    await showHuman(current!, { announce: false });
    say(`Here's ${current!.name}. Want to keep them in the Warehouse so the whole lab can use them?`,
      [{ id: "action:save", label: "Save to Warehouse" }, { id: "action:restart", label: "Create another" }]);
  } catch (error) {
    say(error instanceof Error ? error.message : String(error), [{ id: "action:build", label: "Try again" }, { id: "action:restart", label: "Start over" }]);
  } finally {
    activeBuildId = undefined;
    cancelBuild.hidden = true;
    building = false;
    if (stageEl.dataset.view !== "avatar") setMode("idle");
    renderSpec();
  }
}

function clearPreview() {
  addLashes.checked = false;
  conversation++;
  interruptSpeech();
  editor.attach();
  detachControls?.();
  detachControls = undefined;
  if (head) disposeHead(head);
  head = null;
  avatarHost.replaceChildren();
  delete avatarHost.dataset.humanId;
  delete avatarHost.dataset.idle;
  delete avatarHost.dataset.state;
  optionsEl.replaceChildren();
  setMode("idle");
}

async function showHuman(human: Human, options: { announce?: boolean } = {}) {
  clearPreview();
  current = human;
  builtSignature = "";
  done.clear();
  chosen.clear();
  ready = false;
  cloneBtn.disabled = !human.spec || validateSpec(human.spec).length > 0;
  if (human.spec && !validateSpec(human.spec).length) {
    spec = structuredClone(human.spec) as Spec;
    builtSignature = JSON.stringify(spec);
    ready = true;
    for (const step of STEPS) done.add(step.id);
    history.length = 0;
    renderSpec(true);
    messageEl.textContent = "Describe what to change, then rebuild. This version stays in the gallery.";
  } else {
    spec = newSpec(human.gender === "male" ? "male" : "female");
    renderSpec(true);
    messageEl.textContent = "Preview only. No compatible recipe saved for this human.";
  }
  stageEl.dataset.view = "avatar";
  avatarHost.hidden = false;
  avatarHost.dataset.state = "loading";
  avatarHost.dataset.humanId = human.id;
  const preview = new TalkingHead(avatarHost, {
    cameraView: "full", cameraZoomEnable: true, cameraPanEnable: true, lipsyncModules: [], ttsEndpoint: "N/A",
    lightAmbientIntensity: 0.85, lightDirectIntensity: 3.5,
  });
  head = preview;
  preview.renderer.toneMappingExposure = 0.9;
  await preview.showAvatar({ url: human.glb, body: human.gender === "male" ? "M" : "F", avatarMood: "neutral" });
  if (head !== preview) { disposeHead(preview); return; }
  alignHumanRig(head.armature);
  finishHumanEyes(head.armature);
  head.controls.minDistance = 1.15;
  head.controls.maxDistance = 16;
  head.controls.zoomToCursor = true;
  let idle = "mood";
  try {
    await Promise.race([head.playAnimation(IDLE_URL, null, 3600, 0, 0.01), sleep(8000).then(() => { throw new Error("idle timeout"); })]);
    if (head !== preview) return;
    idle = "mixamo";
    head.opt.update = standingArms(head.armature);
  } catch { /* TalkingHead's neutral mood keeps breathing, blinking and head motion */ }
  if (head !== preview) return;
  try { await initHeadAudio(head, getDefaultHeadAudioConfig(), () => {}); } catch { /* lip sync needs HeadAudio; speech still plays */ }
  if (head !== preview) return;
  editor.attach(head);
  addLashes.disabled = !builtSignature;
  detachControls = attachFaceControls(head, () => spec, editor, human.id);
  avatarHost.dataset.state = "idle";
  avatarHost.dataset.idle = idle;
  setMode("idle");
  renderSpec();
  for (const card of galleryEl.querySelectorAll<HTMLElement>(".avara-card")) card.setAttribute("aria-current", String(card.dataset.humanId === human.id));
  if (options.announce !== false) {
    void speak(builtSignature
      ? `Loaded ${human.name}. Describe what to change, or hover the character to edit.`
      : `Loaded ${human.name} for preview.`);
  }
}

async function save() {
  if (!current || current.source !== "local") return;
  saveBtn.disabled = true;
  try {
    const id = await warehouse.save(current);
    say(`Saved ${current.name} to the Warehouse as ${id}.`, [{ id: "action:restart", label: "Create another" }]);
    await refreshGallery();
  } catch (error) {
    saveBtn.disabled = false;
    say("I couldn't save to the Warehouse: " + (error instanceof Error ? error.message : String(error)), [{ id: "action:save", label: "Try again" }]);
  }
}

const describe = (human: Human) => {
  const s = human.spec ?? {};
  return [s.gender === "male" ? "Man" : s.gender === "female" ? "Woman" : null, s.age?.years ? `${s.age.years} y` : null, s.height?.cm ? `${s.height.cm} cm` : null]
    .filter(Boolean).join(" · ");
};

async function deleteHuman(human: Human) {
  if (building || human.source !== "local") return;
  if (!confirm(`Delete “${human.name}” from this gallery? Its files will move to the private deleted builds folder.`)) return;
  try {
    const response = await fetch(`/api/avara/humans/${encodeURIComponent(human.id)}`, { method: "DELETE" });
    if (!response.ok) throw new Error(`Could not delete the local build (HTTP ${response.status}).`);
    await forgetWardrobe(human.id).catch(() => { galleryNote.textContent = "Could not clear local prints."; });
    if (avatarHost.dataset.humanId === human.id) {
      clearPreview();
      current = null;
      avatarHost.hidden = true;
      stageEl.dataset.view = "orb";
      saveBtn.disabled = cloneBtn.disabled = true;
      builtSignature = "";
      renderSpec();
      messageEl.textContent = "Local build deleted. The current settings are available for a new build.";
    }
    await refreshGallery();
  } catch (error) {
    galleryNote.textContent = error instanceof Error ? error.message : "Could not delete this local build.";
  }
}

async function refreshGallery() {
  let local: Human[] = [];
  let saved: Human[] = [];
  const notes: string[] = [];
  try {
    const response = await fetch("/api/avara/humans", { cache: "no-store" });
    if (!response.ok) throw new Error(String(response.status));
    local = ((await response.json()).humans as Human[]).map((human) => ({ ...human, source: "local" as const }));
  } catch { notes.push("Local builds unavailable."); }
  try { saved = await warehouse.list(); } catch { notes.push("Warehouse offline."); }
  const savedIds = new Set(saved.map((item) => item.id));
  humans = [
    ...saved.map((item) => {
      const match = local.find(({ id }) => id === item.id);
      return match ? { ...item, thumbnail: match.thumbnail, spec: item.spec ?? match.spec } : item;
    }),
    ...local.filter((item) => !savedIds.has(item.id)),
  ];
  galleryNote.textContent = notes.join(" ");
  galleryEl.replaceChildren(...humans.map((human) => {
    const card = document.createElement("button");
    if (avatarHost.dataset.humanId === human.id) card.setAttribute("aria-current", "true");
    card.type = "button";
    card.className = "avara-card";
    card.dataset.humanId = human.id;
    card.dataset.source = human.source;
    const thumb = document.createElement(human.thumbnail ? "img" : "span");
    thumb.className = "avara-card__thumb";
    if (human.thumbnail) Object.assign(thumb, { src: human.thumbnail, alt: "", loading: "lazy" });
    else thumb.textContent = human.name.slice(0, 2).toUpperCase();
    const text = document.createElement("span");
    text.className = "avara-card__text";
    const date = human.createdAt ? new Date(human.createdAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "";
    text.innerHTML = "<strong></strong><small></small><small></small>";
    const [name, when, summary] = text.children;
    name.textContent = human.name;
    const parent = (human.metadata?.report as { parentId?: string })?.parentId;
    when.textContent = parent ? "Revision · " + date : date;
    if (parent) when.setAttribute("title", "Derived from " + (humans.find(item => item.id === parent)?.name ?? parent));
    summary.textContent = describe(human);
    const badge = document.createElement("span");
    badge.className = "lab-badge avara-card__badge";
    badge.textContent = human.source === "warehouse" ? "Saved" : "Local";
    card.append(thumb, text, badge);
    card.addEventListener("click", () => {
      batchCount = 1;
      batchQueue = [];
      batchSelectedIndex = 0;
      void showHuman(human);
    });
    if (human.source !== "local") return card;
    const row = document.createElement("div");
    row.className = "avara-local-row";
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "avara-delete";
    remove.title = `Delete ${human.name} · ${date}`;
    remove.setAttribute("aria-label", remove.title);
    remove.append(createElement(Trash2, { width: 16, height: 16, "aria-hidden": "true" }));
    remove.onclick = () => void deleteHuman(human);
    row.append(card, remove);
    return row;
  }));
  if (!humans.length) galleryEl.textContent = "No humans yet. Talk to AVARA to create one.";
}

function reset() {
  clearPreview();
  builtSignature = "";
  current = null;
  batchCount = 1;
  batchQueue = [];
  batchSelectedIndex = 0;
  cloneBtn.disabled = true;
  spec = newSpec(); chosen.clear(); done.clear(); ready = false; history.length = 0;
  youEl.textContent = ""; errorsEl.textContent = ""; progressEl.hidden = true;
  stageEl.dataset.view = "orb"; avatarHost.hidden = true;
  renderSpec(true);
  saveBtn.disabled = true;
  if (mode === "gateway") void gatewayTurn("Hi AVARA, I'd like to create a new human.");
  else guidedNext();
}

function updateModeLabel(reason = "") {
  modeReason = reason;
  modeEl.textContent = describeRuntimeStatus({
    snapshot: runtimeSnapshot,
    mode,
    residentModel,
    selection: ttsSelection,
    voiceMuted,
    audioLocked,
    ttsError: ttsError || undefined,
    reason,
  });
  modeEl.dataset.mode = mode;
  modeEl.dataset.gateway = runtimeSnapshot.gatewayOnline ? "online" : "offline";
  modeEl.dataset.broker = runtimeSnapshot.brokerMode ?? "unknown";
  modeEl.dataset.audio = runtimeSnapshot.audioStatus;
  if (residentModel) modeEl.dataset.model = residentModel;
  else delete modeEl.dataset.model;
  retryBtn.hidden = mode === "gateway";
  updateVoiceButton();
}

async function syncGatewayRuntime(options: { promoteToGateway?: boolean; announceChange?: boolean } = {}) {
  if (syncingRuntime) return syncingRuntime;
  syncingRuntime = (async () => {
    const previousModel = residentModel;
    const previousAudio = speechReady;
    const snapshot = await probeGatewayRuntime({ llmBaseUrl: RESIDENT_PROXY, audioBaseUrl: AUDIO_PROXY });
    runtimeSnapshot = snapshot;
    speechReady = snapshot.audioStatus === "healthy";
    ttsSelection = resolveTtsSelection(snapshot, config);
    if (speechReady && !previousAudio) {
      ttsError = "";
      delete modeEl.dataset.tts;
    }

    let nextReason = modeReason;
    if (snapshot.textService.state === "ready") {
      residentModel = snapshot.textService.model;
      if (options.promoteToGateway || mode === "gateway") {
        mode = "gateway";
        nextReason = "";
      }
    } else {
      residentModel = undefined;
      if (mode === "gateway") {
        mode = "guided";
        nextReason = "";
      } else if (!modeReason || /offline|unavailable|empty|unverified/i.test(modeReason)) {
        nextReason = "";
      }
    }

    updateModeLabel(nextReason);

    if (options.announceChange) {
      if (residentModel && previousModel && residentModel !== previousModel) {
        const line = `Switched to ${residentModel} from Core-X Wall.`;
        messageEl.textContent = line;
        void speak(line);
      } else if (speechReady && !previousAudio && lastSpokenText) {
        void speak("Voice is online through the Core-X Gateway.");
      }
    }
    return snapshot;
  })();
  try {
    return await syncingRuntime;
  } finally {
    syncingRuntime = null;
  }
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  const value = textEl.value;
  textEl.value = "";
  void handleText(value);
});
let pressedAt = 0;
let suppressTalkClick = false;
talkBtn.addEventListener("pointerdown", (event) => {
  if (event.button !== 0 || recorder || openingMic) return;
  pressedAt = performance.now();
  talkBtn.setPointerCapture(event.pointerId);
  suppressTalkClick = true;
  void toggleTalk();
});
const releaseTalk = (cancel = false) => {
  if (!pressedAt) return;
  const held = performance.now() - pressedAt >= 220;
  pressedAt = 0;
  if (!held && !cancel) return; // A tap keeps the accessible start/stop behavior.
  discardRecording = cancel;
  if (recorder?.state === "recording") recorder.stop();
  else if (openingMic) stopOnOpen = true;
};
talkBtn.addEventListener("pointerup", () => releaseTalk());
talkBtn.addEventListener("pointercancel", () => { releaseTalk(true); suppressTalkClick = false; });
talkBtn.addEventListener("click", () => {
  if (suppressTalkClick) { suppressTalkClick = false; return; }
  void toggleTalk();
});
$<HTMLButtonElement>("avara-cancel-talk").onclick = () => {
  discardRecording = true;
  if (recorder?.state === "recording") recorder.stop();
};
buildBtn.addEventListener("click", () => void build());
randomBtn.addEventListener("click", () => rollRandom(true));
batchSelect.addEventListener("change", () => {
  if (building) return;
  const next = clampBatchCount(Number(batchSelect.value));
  setBatchGroup({ count: next, mode: batchMode, announce: next >= 2 });
});
batchRerollBtn.addEventListener("click", () => {
  if (building || batchCount < 2) return;
  setBatchGroup({ count: batchCount, mode: "random", announce: true });
});
saveBtn.addEventListener("click", () => void save());
resetBtn.addEventListener("click", reset);
discard.onclick = () => { if (!building && current) void showHuman(current); };
cloneBtn.addEventListener("click", () => {
  if (!current?.spec || validateSpec(current.spec).length || building) return;
  addLashes.checked = false;
  spec = structuredClone(spec);
  current = null;
  builtSignature = "";
  cloneBtn.disabled = true;
  saveBtn.disabled = true;
  ready = true;
  say("I copied this spec into a new draft. Tell me what to change or build a new version.", []);
});
document.addEventListener("pointerdown", unlockAudioFromGesture);
document.addEventListener("keydown", unlockAudioFromGesture);

orbHost.addEventListener("click", () => {
  if (!speechReady || voiceMuted) return;
  unlockAudioFromGesture();
  if (!speechRequest && lastSpokenText) void speak(lastSpokenText);
});

voiceBtn.onclick = () => {
  if (!speechReady) {
    void syncGatewayRuntime({ promoteToGateway: true, announceChange: true });
    return;
  }
  if (audioLocked && !voiceMuted) {
    unlockAudioFromGesture();
    return;
  }
  voiceMuted = !voiceMuted;
  try { localStorage.setItem(VOICE_PREF_KEY, voiceMuted ? "1" : "0"); } catch { /* session only */ }
  if (voiceMuted) {
    interruptSpeech();
    setMode(building ? "building" : "idle");
  } else {
    unlockAudioFromGesture();
    if (lastSpokenText) void speak(lastSpokenText);
  }
  updateModeLabel(modeReason);
};

syncBtn.onclick = async () => {
  syncBtn.disabled = true;
  try {
    await syncGatewayRuntime({ promoteToGateway: true, announceChange: true });
  } finally {
    syncBtn.disabled = false;
  }
};

retryBtn.onclick = async () => {
  retryBtn.disabled = true;
  try {
    const snapshot = await syncGatewayRuntime({ promoteToGateway: true });
    if (snapshot.textService.state === "ready") {
      const line = `The resident model ${snapshot.textService.model} is ready. Send your next message to continue with this spec.`;
      messageEl.textContent = line;
      void speak(line);
    }
  } finally { retryBtn.disabled = false; }
};

window.addEventListener("focus", () => {
  if (!building && !recorder) void syncGatewayRuntime({ promoteToGateway: true, announceChange: true });
});
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && !building && !recorder) {
    void syncGatewayRuntime({ promoteToGateway: true, announceChange: true });
  }
});
window.setInterval(() => {
  if (document.visibilityState === "visible" && !building && !recorder) {
    void syncGatewayRuntime({ promoteToGateway: true });
  }
}, 12_000);

async function start() {
  setMode("thinking");
  await syncGatewayRuntime({ promoteToGateway: true });
  setMode("idle");
  void refreshGallery();
  document.body.dataset.avaraReady = "true";
  reset();
}
void start();
