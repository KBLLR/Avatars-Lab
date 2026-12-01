import { TalkingHead } from "@met4citizen/talkinghead";
import { upgradeTalkingHeadScene } from "./scene/studio-scene-template";
import { loadAvatarList, resolveAvatarUrl, getAvatarLabel, type AvatarManifestEntry } from "./avatar/avatar-loader";
import { initDanceLibrary, type DanceLibraryManager } from "./dance/library";
import { getDanceDirector } from "./dance/director";
import { createDanceStateMachine } from "./dance/state-machine";
import { DANCE_STYLES, DANCE_MOODS, type AnimationClip, type PoseClip, type Choreography, type DanceStyle, type DanceMood } from "./dance/types";

const element = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const els = {
  stage: element("avatar"), status: element("status"),
  avatar: element<HTMLSelectElement>("avatarSelect"), style: element<HTMLSelectElement>("styleSelect"),
  mood: element<HTMLSelectElement>("moodSelect"), intensity: element<HTMLSelectElement>("intensitySelect"),
  bpm: element<HTMLInputElement>("bpmSlider"), bpmValue: element<HTMLOutputElement>("bpmVal"),
  speed: element<HTMLInputElement>("speedSlider"), speedValue: element<HTMLOutputElement>("speedVal"),
  loop: element<HTMLInputElement>("loopToggle"), generate: element<HTMLButtonElement>("generateBtn"),
  animations: element("animationList"), poses: element("poseList"), steps: element("stepsList"),
  choreographies: element("choreographyList"), name: element<HTMLInputElement>("choreoName"),
  newDraft: element<HTMLButtonElement>("clearStepsBtn"), save: element<HTMLButtonElement>("saveChoreoBtn"),
  export: element<HTMLButtonElement>("exportChoreoBtn"), import: element<HTMLButtonElement>("importChoreoBtn"),
  importFile: element<HTMLInputElement>("importFile"), track: element("timelineTrack"), playhead: element("playhead"),
  play: element<HTMLButtonElement>("playBtn"), stop: element<HTMLButtonElement>("stopBtn"), time: element("timeDisplay"),
  tabs: Array.from(document.querySelectorAll<HTMLButtonElement>(".dance-tabs [role=tab]")),
};

let library: DanceLibraryManager | undefined;
let head: TalkingHead | undefined;
let avatars: AvatarManifestEntry[] = [];
let activeAvatar: AvatarManifestEntry | undefined;
let avatarBaseUrl: string | null = null;
let loadingAvatar = false;
let draft: Choreography | undefined;
let savedId: string | undefined;
let timelineFrame = 0;
const player = createDanceStateMachine();
const director = getDanceDirector();

const status = (message: string, error = false): void => {
  els.status.textContent = message;
  els.status.classList.toggle("facial-error", error);
};

const formatTime = (ms: number): string => {
  const seconds = Math.floor(ms / 1000);
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
};

const availableForAvatar = (clip: AnimationClip | PoseClip): boolean =>
  !!activeAvatar && (clip.body === "any" || clip.body === (activeAvatar.body ?? "F"));
const availableAnimations = (): AnimationClip[] => (library?.getAllAnimations() ?? []).filter(availableForAvatar);

const updateTimeline = (elapsed: number): void => {
  const duration = draft?.duration_ms ?? 0;
  const time = Math.min(elapsed, duration);
  els.playhead.style.left = `${duration ? 100 * time / duration : 0}%`;
  els.time.textContent = `${formatTime(time)} / ${formatTime(duration)}`;
};

const animateTimeline = (): void => {
  updateTimeline(player.getElapsedTime());
  if (player.getState() === "choreography") timelineFrame = requestAnimationFrame(animateTimeline);
};

const syncControls = (): void => {
  els.avatar.disabled = loadingAvatar || !avatars.length;
  els.generate.disabled = !availableAnimations().length;
  els.play.disabled = !activeAvatar || !draft?.steps.length;
  els.stop.disabled = player.getState() === "idle";
  els.save.disabled = !draft?.steps.length;
  els.export.disabled = els.import.disabled = !library;
};

const makeCommand = (label: string, action: () => void, accessibleLabel?: string): HTMLButtonElement => {
  const button = document.createElement("button");
  button.className = "facial-command";
  button.type = "button";
  button.textContent = label;
  if (accessibleLabel) button.setAttribute("aria-label", accessibleLabel);
  button.addEventListener("click", action);
  return button;
};

const makeEntry = (tag: "div" | "li", title: string, info: string, actions: HTMLButtonElement[] = []): HTMLElement => {
  const entry = document.createElement(tag);
  entry.className = "dance-entry";
  const name = document.createElement("strong");
  name.textContent = title;
  const meta = document.createElement("span");
  meta.className = "dance-meta";
  meta.textContent = info;
  entry.append(name, meta);
  if (actions.length) {
    const buttons = document.createElement("div");
    buttons.className = "dance-fields";
    buttons.append(...actions);
    entry.appendChild(buttons);
  }
  return entry;
};

const renderList = (container: HTMLElement, items: HTMLElement[], empty: string): void => {
  if (items.length) { container.replaceChildren(...items); return; }
  const message = document.createElement(container.tagName === "OL" ? "li" : "p");
  message.className = "facial-panel__summary";
  message.textContent = empty;
  container.replaceChildren(message);
};

const playbackOptions = () => ({ speed: els.speed.valueAsNumber, loop: els.loop.checked });

const playAnimation = (clip: AnimationClip): void => {
  cancelAnimationFrame(timelineFrame);
  updateTimeline(0);
  player.play(clip, playbackOptions());
  status(`Loading: ${clip.name}`);
};

const playPose = (pose: PoseClip): void => {
  cancelAnimationFrame(timelineFrame);
  updateTimeline(0);
  player.playPose(pose);
  status(`Holding pose: ${pose.name}`);
};

const renderMotions = (): void => {
  const empty = !library?.getAllAnimations().length ? "Local motion catalog unavailable or empty." : "No compatible motions for this avatar.";
  renderList(els.animations, availableAnimations().map((clip) => makeEntry(
    "div", clip.name, `${clip.rig === "rpm" ? "RPM" : "Mixamo"} · ${clip.type} · ${formatTime(clip.duration_ms)}`,
    [makeCommand("Preview", () => playAnimation(clip), `Preview ${clip.name}`),
      makeCommand("Add to timeline", () => addStep(clip), `Add ${clip.name} to timeline`)],
  )), empty);
  renderList(els.poses, (library?.getAllPoses() ?? []).filter(availableForAvatar).map((pose) => makeEntry(
    "div", pose.name, `${pose.rig === "rpm" ? "RPM" : "Mixamo"} · ${formatTime(pose.duration_ms)}`,
    [makeCommand("Hold pose", () => playPose(pose), `Hold ${pose.name}`)],
  )), "No compatible poses in the local catalog.");
  syncControls();
};

const renderDraft = (): void => {
  const duration = draft?.duration_ms ?? 0;
  const timelineClips: HTMLDivElement[] = [];
  const items = (draft?.steps ?? []).map((step) => {
    const animation = library?.getAnimation(step.clip_id);
    const durationMs = step.duration_ms ?? animation?.duration_ms;
    const available = !!animation && availableForAvatar(animation);
    const name = animation?.name ?? step.clip_id;
    const node = makeEntry("li", name, available
      ? `${formatTime(step.start_ms)} · ${formatTime(durationMs ?? 0)}` : "Motion unavailable for this avatar");
    node.toggleAttribute("data-missing", !available);
    if (duration > 0 && durationMs) {
      const clip = document.createElement("div");
      clip.className = "timeline-clip";
      clip.textContent = name;
      clip.style.left = `${100 * step.start_ms / duration}%`;
      clip.style.width = `${100 * durationMs / duration}%`;
      clip.toggleAttribute("data-missing", !available);
      timelineClips.push(clip);
    }
    return node;
  });
  els.track.replaceChildren(...timelineClips, els.playhead);
  renderList(els.steps, items, "Add a motion from the catalog to begin.");
  updateTimeline(0);
  syncControls();
};

const selectTab = (next: HTMLButtonElement, focus = false): void => {
  for (const tab of els.tabs) {
    const current = tab === next;
    tab.setAttribute("aria-selected", String(current));
    tab.tabIndex = current ? 0 : -1;
    element(tab.getAttribute("aria-controls")!).hidden = !current;
  }
  if (focus) next.focus();
};

const addStep = (clip: AnimationClip): void => {
  if (!draft) return;
  player.stop();
  const start = draft.duration_ms;
  draft.steps.push({ clip_id: clip.id, start_ms: start, duration_ms: clip.duration_ms, transition: "cut" });
  draft.duration_ms += clip.duration_ms;
  renderDraft();
  status(`Added to timeline: ${clip.name}`);
};

const playTimeline = (): void => {
  if (!draft || !activeAvatar || !draft.steps.length) return;
  const available = new Map(availableAnimations().map((clip) => [clip.id, clip]));
  status(`Preparing ${draft.name}`);
  player.playChoreography(draft, available, playbackOptions());
};

const renderSaved = (): void => renderList(els.choreographies, (library?.getAllChoreographies() ?? []).map((choreo) => makeEntry(
  "div", choreo.name, `${choreo.steps.length} steps · ${formatTime(choreo.duration_ms)}`,
  [makeCommand("Load", () => loadDraft(choreo), `Load ${choreo.name}`),
    makeCommand("Play", () => { loadDraft(choreo); playTimeline(); }, `Play ${choreo.name}`)],
)), "No saved choreographies.");

const loadDraft = (choreo: Choreography): void => {
  player.stop();
  draft = { ...choreo, steps: choreo.steps.map((step) => ({ ...step })) };
  savedId = choreo.id;
  els.name.value = choreo.name;
  els.style.value = choreo.style;
  els.mood.value = choreo.mood;
  if (choreo.bpm) {
    els.bpm.value = String(choreo.bpm);
    els.bpmValue.value = els.bpm.value;
  }
  renderDraft();
  status(`Loaded: ${choreo.name}`);
};

const newDraft = (): void => {
  player.stop();
  savedId = undefined;
  draft = {
    id: `draft_${Date.now()}`, name: "Untitled choreography", style: els.style.value as DanceStyle,
    mood: els.mood.value as DanceMood, duration_ms: 0, steps: [], created_at: new Date().toISOString(),
  };
  els.name.value = draft.name;
  renderDraft();
};

const saveDraft = (): void => {
  if (!library || !draft || !draft.steps.length) return;
  const saved = {
    ...draft, steps: draft.steps.map((step) => ({ ...step })),
    name: els.name.value.trim() || "Untitled choreography", style: els.style.value as DanceStyle,
    mood: els.mood.value as DanceMood, bpm: els.bpm.valueAsNumber,
  };
  const record = (savedId && library.updateChoreography(savedId, saved)) || library.addChoreography(saved);
  savedId = record.id;
  draft = { ...record, steps: record.steps.map((step) => ({ ...step })) };
  library.save();
  renderSaved();
  status(`Saved: ${record.name}`);
};

const generate = (): void => {
  const style = els.style.value as DanceStyle;
  const mood = els.mood.value as DanceMood;
  director.setConfig({ style, mood, bpm: els.bpm.valueAsNumber,
    intensity: els.intensity.value as "low" | "medium" | "high", allowTransitions: false });
  const compatible = availableAnimations();
  const matchingStyle = compatible.filter((clip) => clip.tags.includes(style));
  const { choreography } = director.generateChoreography(30_000, `${style} ${mood}`, matchingStyle.length ? matchingStyle : compatible);
  if (!choreography.steps.length) { status("No compatible animation could fill the timeline.", true); return; }
  loadDraft(choreography);
  savedId = undefined;
  selectTab(els.tabs[2], true);
  status(`Generated ${choreography.steps.length} steps from the local catalog.`);
};

const loadAvatar = async (entry: AvatarManifestEntry): Promise<void> => {
  if (!head || loadingAvatar) return;
  player.detach();
  loadingAvatar = true;
  activeAvatar = undefined;
  renderMotions();
  const label = getAvatarLabel(entry);
  status(`Loading ${label}...`);
  try {
    await player.settleLoads();
    await head.showAvatar({ url: resolveAvatarUrl(entry.file, avatarBaseUrl), body: entry.body ?? "F", avatarMood: entry.default_mood ?? "neutral" });
    upgradeTalkingHeadScene(head);
    head.start();
    player.attach(head);
    activeAvatar = entry;
    status("Dance Studio ready");
  } catch (error) {
    status(`Could not load ${label}. ${error instanceof Error ? error.message : String(error)}`, true);
  } finally {
    loadingAvatar = false;
    renderMotions();
    renderDraft();
  }
};

player.on((event) => {
  if (event.type === "stateChange") {
    syncControls();
    cancelAnimationFrame(timelineFrame);
    if (event.state === "choreography") animateTimeline();
  } else if (event.type === "animationStart" && event.animation) {
    status(event.step === undefined ? `Playing: ${event.animation.name}` : `Step ${event.step + 1} · ${event.animation.name}`);
  } else if (event.type === "choreographyEnd") {
    updateTimeline(draft?.duration_ms ?? 0);
    status("Choreography complete");
  } else if (event.type === "animationEnd") {
    status("Preview complete");
  } else if (event.type === "error") {
    status(event.error?.message ?? "Motion playback failed.", true);
  }
});

els.tabs.forEach((tab, index) => {
  tab.addEventListener("click", () => selectTab(tab));
  tab.addEventListener("keydown", (event) => {
    const count = els.tabs.length;
    const next = event.key === "ArrowRight" ? (index + 1) % count : event.key === "ArrowLeft" ? (index + count - 1) % count
      : event.key === "Home" ? 0 : event.key === "End" ? count - 1 : -1;
    if (next < 0) return;
    event.preventDefault();
    selectTab(els.tabs[next], true);
  });
});
els.bpm.addEventListener("input", () => { els.bpmValue.value = els.bpm.value; });
els.speed.addEventListener("input", () => { els.speedValue.value = `${els.speed.valueAsNumber.toFixed(1)}×`; });
els.play.addEventListener("click", playTimeline);
els.stop.addEventListener("click", () => { player.stop(); updateTimeline(0); status("Stopped"); });
els.generate.addEventListener("click", generate);
els.newDraft.addEventListener("click", () => { newDraft(); status("New choreography draft."); });
els.save.addEventListener("click", saveDraft);
els.avatar.addEventListener("change", () => {
  const entry = avatars.find((avatar) => avatar.file === els.avatar.value);
  if (entry) void loadAvatar(entry);
});
els.export.addEventListener("click", () => {
  if (!library) return;
  const url = URL.createObjectURL(new Blob([library.export()], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "dance-library.json";
  link.click();
  URL.revokeObjectURL(url);
});
els.import.addEventListener("click", () => els.importFile.click());
els.importFile.addEventListener("change", async () => {
  const file = els.importFile.files?.[0];
  if (!file || !library) return;
  try {
    if (!library.importChoreographies(await file.text())) throw new Error("Invalid choreography JSON.");
    library.save();
    renderSaved();
    status("Choreographies imported.");
  } catch (error) {
    status(error instanceof Error ? error.message : String(error), true);
  } finally {
    els.importFile.value = "";
  }
});

const init = async (): Promise<void> => {
  els.style.replaceChildren(...DANCE_STYLES.map((style) => new Option(style, style)));
  els.mood.replaceChildren(...DANCE_MOODS.map((mood) => new Option(mood, mood)));
  els.style.value = "freestyle";
  els.mood.value = "energetic";
  newDraft();
  library = await initDanceLibrary({ studioOnly: true });
  renderSaved();
  renderMotions();
  const local = await loadAvatarList(els.avatar);
  avatars = local.avatars.filter((entry) => entry.talkinghead_compatible !== false);
  avatarBaseUrl = local.baseUrl;
  if (!avatars.length) throw new Error("No TalkingHead-compatible avatars are available.");
  els.avatar.replaceChildren(...avatars.map((avatar) => new Option(getAvatarLabel(avatar), avatar.file)));
  head = new TalkingHead(els.stage, {
    ttsEndpoint: "N/A", lipsyncLang: "", cameraView: "full", cameraDistance: 1.2, cameraX: 0, cameraY: -0.1,
    cameraRotateEnable: true, lightAmbientIntensity: 0.2, lightDirectIntensity: 1, lightSpotIntensity: 20,
  });
  await loadAvatar(avatars[0]);
};

void init().catch((error) => status(error instanceof Error ? error.message : String(error), true));
