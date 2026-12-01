import { TalkingHead } from "@met4citizen/talkinghead";
import type { Mesh, Object3D } from "three";
import { upgradeTalkingHeadScene } from "./scene/studio-scene-template";
import {
  loadAvatarList, resolveAvatarUrl, getAvatarLabel, type AvatarManifestEntry,
} from "./avatar/avatar-loader";
import { initGestureLibrary, type GestureLibraryManager } from "./gestures/library";
import { BUILTIN_GESTURES, GESTURE_TAGS, type GestureClip } from "./gestures/types";
import { loadPerformanceCatalog } from "./performance-engine/catalog";
import type { PerformanceCatalog } from "./performance-engine/types";

const element = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const els = {
  stage: element("avatar"), status: element("status"),
  avatar: element<HTMLSelectElement>("avatarSelect"), framing: element<HTMLSelectElement>("framingSelect"),
  name: element<HTMLInputElement>("clipName"), description: element<HTMLTextAreaElement>("clipDescription"),
  duration: element<HTMLInputElement>("clipDuration"), mood: element<HTMLSelectElement>("moodSelect"),
  gesture: element<HTMLSelectElement>("gestureSelect"), expression: element<HTMLSelectElement>("expressionSelect"),
  tags: element("tagList"), clips: element("libraryList"), morphs: element("morphGrid"),
  animation: element<HTMLSelectElement>("animationSelect"), animationStatus: element("animationStatus"),
  preview: element<HTMLButtonElement>("previewBtn"), save: element<HTMLButtonElement>("saveBtn"),
  newClip: element<HTMLButtonElement>("newClipBtn"), play: element<HTMLButtonElement>("playAnimBtn"),
  stop: element<HTMLButtonElement>("stopAnimBtn"), resetMorphs: element<HTMLButtonElement>("resetMorphsBtn"),
  export: element<HTMLButtonElement>("exportBtn"), import: element<HTMLButtonElement>("importBtn"),
  importFile: element<HTMLInputElement>("importFile"),
};

const ARKIT_BLENDSHAPES = [
  // Eyes (14)
  "eyeBlinkLeft", "eyeBlinkRight",
  "eyeLookDownLeft", "eyeLookDownRight",
  "eyeLookInLeft", "eyeLookInRight",
  "eyeLookOutLeft", "eyeLookOutRight",
  "eyeLookUpLeft", "eyeLookUpRight",
  "eyeSquintLeft", "eyeSquintRight",
  "eyeWideLeft", "eyeWideRight",
  // Jaw (4)
  "jawForward", "jawLeft", "jawRight", "jawOpen",
  // Mouth (22)
  "mouthClose", "mouthFunnel", "mouthPucker",
  "mouthLeft", "mouthRight",
  "mouthSmileLeft", "mouthSmileRight",
  "mouthFrownLeft", "mouthFrownRight",
  "mouthDimpleLeft", "mouthDimpleRight",
  "mouthStretchLeft", "mouthStretchRight",
  "mouthRollLower", "mouthRollUpper",
  "mouthShrugLower", "mouthShrugUpper",
  "mouthPressLeft", "mouthPressRight",
  "mouthLowerDownLeft", "mouthLowerDownRight",
  "mouthUpperUpLeft", "mouthUpperUpRight",
  // Brows (5)
  "browDownLeft", "browDownRight",
  "browInnerUp",
  "browOuterUpLeft", "browOuterUpRight",
  // Cheeks & Nose (5)
  "cheekPuff", "cheekSquintLeft", "cheekSquintRight",
  "noseSneerLeft", "noseSneerRight",
  // Tongue (1)
  "tongueOut"
] as const;


// Human-readable labels in the UI. The existing clip format stores TalkingHead's preset keys.
const EXPRESSIONS = [
  ["😊", "Warm smile"], ["😄", "Laugh"], ["😃", "Bright smile"], ["🙂", "Gentle smile"],
  ["😐", "Neutral"], ["😕", "Unsure"], ["😢", "Sad"], ["😭", "Crying"],
  ["😠", "Angry"], ["😡", "Furious"], ["🤔", "Thinking"], ["😳", "Embarrassed"],
  ["😮", "Surprised"], ["😯", "Amazed"], ["🤨", "Skeptical"], ["😏", "Smirk"],
  ["😴", "Asleep"], ["🥱", "Yawn"], ["😎", "Confident"], ["🤩", "Excited"],
  ["😍", "Adoring"], ["🥰", "Affectionate"], ["😇", "Innocent"], ["🤗", "Hug"],
  ["👋", "Wave"], ["👍", "Thumbs up"], ["👎", "Thumbs down"], ["👏", "Applause"],
  ["🙏", "Thanks"], ["💪", "Flex"], ["🤷", "Shrug"], ["🤦", "Facepalm"],
] as const;
const GESTURE_LABELS: Record<typeof BUILTIN_GESTURES[number], string> = {
  handup: "Raise hand", index: "Point", ok: "OK", thumbup: "Thumbs up",
  thumbdown: "Thumbs down", side: "Present", shrug: "Shrug", namaste: "Namaste",
};

type Motion = PerformanceCatalog["animations"][number];
let head: TalkingHead | undefined;
let library: GestureLibraryManager | undefined;
let avatars: AvatarManifestEntry[] = [];
let avatarBaseUrl: string | null = null;
let performer: AvatarManifestEntry | undefined;
let catalog: PerformanceCatalog | undefined;
let selectedClip: GestureClip | undefined;
let tags = new Set<string>();
let playbackTimer = 0;
let loadingMotion = false;
const avatarMeshes = new Map<Mesh, boolean>();
const morphControls = new Map<string, { slider: HTMLInputElement; value: HTMLElement }>();

const status = (message: string, error = false): void => {
  els.status.textContent = message;
  els.status.classList.toggle("facial-error", error);
};

const setOptions = (select: HTMLSelectElement, items: ReadonlyArray<readonly [string, string]>): void => {
  select.replaceChildren(...items.map(([value, name]) => new Option(name, value)));
};

const setSavedValue = (select: HTMLSelectElement, value: string, fallback: string): void => {
  select.querySelector("[data-saved-preset]")?.remove();
  if (![...select.options].some((option) => option.value === value)) {
    const option = new Option(fallback, value);
    option.dataset.savedPreset = "true";
    select.add(option);
  }
  select.value = value;
};

const renderTags = (): void => {
  const known = new Set([...GESTURE_TAGS, ...tags]);
  els.tags.replaceChildren(...Array.from(known, (tag) => {
    const button = document.createElement("button");
    button.className = "facial-command";
    button.type = "button";
    button.textContent = tag;
    button.setAttribute("aria-pressed", String(tags.has(tag)));
    button.addEventListener("click", () => {
      if (tags.has(tag)) tags.delete(tag);
      else tags.add(tag);
      button.setAttribute("aria-pressed", String(tags.has(tag)));
    });
    return button;
  }));
};

const renderClips = (): void => {
  const clips = library?.getAll() ?? [];
  if (!clips.length) {
    const message = document.createElement("p");
    message.className = "facial-panel__summary";
    message.textContent = "No saved clips.";
    els.clips.replaceChildren(message);
    return;
  }
  els.clips.replaceChildren(...clips.map((clip) => {
    const button = document.createElement("button");
    button.className = "facial-command";
    button.type = "button";
    button.setAttribute("aria-pressed", String(clip.id === selectedClip?.id));
    const name = document.createElement("strong");
    name.textContent = clip.name;
    const subtitle = document.createElement("span");
    subtitle.textContent = Array.isArray(clip.tags) ? clip.tags.join(", ") : "";
    button.append(name, subtitle);
    button.addEventListener("click", () => {
      openClip(clip);
      status(`Loaded: ${clip.name}`);
    });
    return button;
  }));
};

const openClip = (clip?: GestureClip): void => {
  selectedClip = clip;
  els.name.value = clip?.name ?? "";
  els.description.value = clip?.description ?? "";
  els.duration.value = String(clip?.duration_ms ?? 2000);
  setSavedValue(els.mood, clip?.mood ?? "", "Saved mood");
  setSavedValue(els.gesture, clip?.gesture?.name ?? "", "Saved gesture");
  setSavedValue(els.expression, clip?.emoji ?? "", "Saved expression");
  tags = new Set(Array.isArray(clip?.tags) ? clip.tags : []);
  renderTags();
  renderClips();
};

const editValues = (): Omit<GestureClip, "id" | "created_at"> | undefined => {
  const duration = els.duration.valueAsNumber;
  if (!Number.isSafeInteger(duration) || duration <= 0) {
    status("Enter a positive duration in milliseconds.", true);
    return;
  }
  const gesture = els.gesture.value;
  const existingGesture = selectedClip?.gesture?.name === gesture ? selectedClip.gesture : undefined;
  const gestureDuration = duration === selectedClip?.duration_ms ? existingGesture?.duration ?? duration / 1000 : duration / 1000;
  return {
    name: els.name.value.trim(), description: els.description.value.trim() || undefined,
    duration_ms: duration, tags: [...tags],
    gesture: gesture ? { ...existingGesture, name: gesture, duration: gestureDuration } : undefined,
    emoji: els.expression.value || undefined, mood: (els.mood.value || undefined) as GestureClip["mood"],
  };
};

const saveClip = (): void => {
  if (!library) return;
  const values = editValues();
  if (!values) return;
  if (!values.name) { status("Enter a clip name.", true); return; }
  selectedClip = selectedClip ? library.update(selectedClip.id, values) : library.add(values);
  library.save();
  renderClips();
  status(`Saved: ${values.name}`);
};

const updatePlaybackControls = (): void => {
  els.framing.disabled = !performer || loadingMotion;
  els.preview.disabled = !performer || loadingMotion;
  els.play.disabled = !performer || loadingMotion || !els.animation.value;
  els.stop.disabled = loadingMotion || !head?.mixer;
};

const setFraming = (view: "head" | "full"): void => {
  els.framing.value = view;
  for (const [mesh, visible] of avatarMeshes) {
    mesh.visible = visible && (view === "full" || /head|eye|cornea|teeth|tongue|hair|glasses|hat|earring|necklace|wolf3d_avatar/i.test(mesh.name));
  }
  head?.setView(view, { cameraDistance: view === "head" ? 0.85 : 0.25 });
};

const availableMotions = (): Motion[] => (catalog?.animations ?? []).filter((motion) =>
  (motion.rig === "rpm" || motion.rig === "mixamo")
  && (motion.body === "any" || motion.body === (performer?.body ?? "F"))
  && /^\/performance-assets\/(?:rpm|animations)\/.+\.fbx$/i.test(motion.url),
);

const renderMotions = (): void => {
  const motions = performer ? availableMotions() : [];
  setOptions(els.animation, [["", "Choose an animation"], ...motions.map((motion) =>
    [motion.id, `${motion.label} / ${motion.rig === "rpm" ? "RPM" : "Mixamo"}`] as const,
  )]);
  els.animation.disabled = motions.length === 0;
  els.animationStatus.textContent = !catalog?.animations.length
    ? "Local motion catalog unavailable or empty."
    : !motions.length ? "No compatible motions for this avatar." : `${motions.length} compatible local animations`;
  updatePlaybackControls();
};

const resetPose = (): void => {
  window.clearTimeout(playbackTimer);
  head?.stopAnimation();
  head?.stopGesture();
  head?.setMood("static");
  head?.makeEyeContact(Infinity);
  updatePlaybackControls();
};

const playAnimation = async (): Promise<void> => {
  const motion = availableMotions().find((entry) => entry.id === els.animation.value);
  if (!motion || !head || !performer || loadingMotion) return;
  resetPose();
  loadingMotion = true;
  els.avatar.disabled = true;
  updatePlaybackControls();
  setFraming("full");
  status(`Loading animation: ${motion.label}`);
  try {
    await head.playAnimation(motion.url, null, (motion.durationMs || 3500) / 1000, 0, 0.01);
    if (!head.mixer) throw new Error("The file contains no playable animation.");
    status(`Playing: ${motion.label}`);
    head.mixer.addEventListener("finished", () => {
      updatePlaybackControls();
      status(`Completed: ${motion.label}`);
    });
  } catch (error) {
    status(`Could not play ${motion.label}. ${error instanceof Error ? error.message : String(error)}`, true);
  } finally {
    loadingMotion = false;
    els.avatar.disabled = false;
    updatePlaybackControls();
  }
};

const previewClip = async (): Promise<void> => {
  if (!head || !performer || loadingMotion) return;
  const clip = editValues();
  if (!clip) return;
  resetPose();
  status("Previewing clip");
  try {
    if (clip.mood) head.setMood(clip.mood);
    if (clip.emoji) await head.speakEmoji(clip.emoji);
    if (clip.gesture) head.playGesture(clip.gesture.name, clip.gesture.duration, clip.gesture.mirror);
    playbackTimer = window.setTimeout(() => { resetPose(); status("Preview complete"); }, clip.duration_ms);
  } catch (error) {
    resetPose();
    status(`Could not preview clip. ${error instanceof Error ? error.message : String(error)}`, true);
  }
};

const buildMorphs = (): void => {
  for (const shape of ARKIT_BLENDSHAPES) {
    const row = document.createElement("label");
    row.className = "facial-field";
    const label = document.createElement("span");
    const name = document.createElement("b");
    name.textContent = shape;
    const value = document.createElement("output");
    value.value = "0.00";
    value.setAttribute("aria-hidden", "true");
    label.append(name, value);
    const slider = document.createElement("input");
    slider.type = "range";
    slider.min = "0";
    slider.max = "1";
    slider.step = "0.01";
    slider.value = "0";
    slider.setAttribute("aria-label", shape);
    slider.addEventListener("input", () => {
      value.value = slider.valueAsNumber.toFixed(2);
      if (performer) head?.setValue(shape, slider.valueAsNumber);
    });
    row.append(label, slider);
    els.morphs.appendChild(row);
    morphControls.set(shape, { slider, value });
  }
};

const loadAvatar = async (entry: AvatarManifestEntry): Promise<void> => {
  if (!head) return;
  if (performer) resetPose();
  performer = undefined;
  els.avatar.disabled = true;
  updatePlaybackControls();
  const label = getAvatarLabel(entry);
  status(`Loading ${label}...`);
  try {
    await head.showAvatar({ url: resolveAvatarUrl(entry.file, avatarBaseUrl), body: entry.body ?? "F", avatarMood: "neutral" });
    avatarMeshes.clear();
    (head.armature as Object3D).traverse((object) => {
      const mesh = object as Mesh;
      if (mesh.isMesh) avatarMeshes.set(mesh, mesh.visible);
    });
    head.animMoods.static = { baseline: {}, speech: { deltaRate: 0, deltaPitch: 0, deltaVolume: 0 }, anims: [] };
    head.start();
    performer = entry;
    resetPose();
    upgradeTalkingHeadScene(head, { showPlinth: true });
    setFraming(els.framing.value === "full" ? "full" : "head");
    for (const [shape, { slider }] of morphControls) head.setValue(shape, slider.valueAsNumber);
    status("Ready");
  } catch (error) {
    status(`Could not load ${label}. ${error instanceof Error ? error.message : String(error)}`, true);
  } finally {
    els.avatar.disabled = false;
    renderMotions();
  }
};

const init = async (): Promise<void> => {
  setOptions(els.gesture, [["", "None"], ...BUILTIN_GESTURES.map((key) => [key, GESTURE_LABELS[key]] as const)]);
  setOptions(els.expression, [["", "None"], ...EXPRESSIONS]);
  buildMorphs();
  const libraryTask = initGestureLibrary().then((value) => {
    library = value;
    openClip();
    els.save.disabled = els.newClip.disabled = els.export.disabled = els.import.disabled = false;
  });
  const catalogTask = loadPerformanceCatalog().then((value) => { catalog = value; renderMotions(); });
  await Promise.all([libraryTask, catalogTask]);
  const local = await loadAvatarList(els.avatar);
  avatars = local.avatars.filter((entry) => entry.talkinghead_compatible !== false);
  avatarBaseUrl = local.baseUrl;
  if (!avatars.length) throw new Error("No TalkingHead-compatible avatars are available.");
  setOptions(els.avatar, avatars.map((entry) => [entry.file, getAvatarLabel(entry)]));
  head = new TalkingHead(els.stage, {
    ttsEndpoint: "N/A", lipsyncLang: "", cameraView: "head", cameraDistance: 0.25, cameraX: 0,
    cameraY: 0.08, cameraRotateEnable: true, cameraPanEnable: true, lightAmbientIntensity: 0.5,
    lightDirectIntensity: 0.6, lightSpotIntensity: 12,
  });
  await loadAvatar(avatars[0]);
};

els.avatar.addEventListener("change", () => {
  const entry = avatars.find((item) => item.file === els.avatar.value);
  if (entry) void loadAvatar(entry);
});
els.framing.addEventListener("change", () => setFraming(els.framing.value === "full" ? "full" : "head"));
els.animation.addEventListener("change", updatePlaybackControls);
els.preview.addEventListener("click", () => void previewClip());
els.play.addEventListener("click", () => void playAnimation());
els.stop.addEventListener("click", () => { resetPose(); status("Animation stopped"); });
els.save.addEventListener("click", saveClip);
els.newClip.addEventListener("click", () => { openClip(); status("New clip"); });
els.resetMorphs.addEventListener("click", () => {
  for (const { slider } of morphControls.values()) {
    slider.value = "0";
    slider.dispatchEvent(new Event("input"));
  }
  status("Morphs reset");
});
els.export.addEventListener("click", () => {
  if (!library) return;
  const url = URL.createObjectURL(new Blob([library.export()], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "gesture-library.json";
  link.click();
  URL.revokeObjectURL(url);
});
els.import.addEventListener("click", () => els.importFile.click());
els.importFile.addEventListener("change", async () => {
  const file = els.importFile.files?.[0];
  if (!file || !library) return;
  try {
    if (!library.import(await file.text())) throw new Error("Invalid gesture library.");
    library.save();
    openClip();
    status("Library imported");
  } catch (error) {
    status(error instanceof Error ? error.message : String(error), true);
  } finally {
    els.importFile.value = "";
  }
});

void init().catch((error) => status(error instanceof Error ? error.message : String(error), true));
