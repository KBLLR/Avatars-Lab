import contract from "../scripts/avatars/hg-contract.json";
import { TalkingHead } from "@met4citizen/talkinghead";
import { alignHumanRig } from "./avara/stance";
import { finishHumanEyes } from "./avara/eyes";
import { disposeHead, getDefaultHeadAudioConfig, initHeadAudio } from "./avatar/head-manager";
import sampleUrl from "../fixtures/audio/hello.wav?url";

interface Check { pass: boolean; missing: string[]; zeroOrUnknown?: string[]; }
interface AvatarRow {
  id: string;
  file?: string;
  export: "pass" | "fail";
  skeleton?: Check;
  arkit?: Check;
  visemes?: Check;
  error?: string;
}
interface Batch { blender: string; humgen: string; avatars: AvatarRow[]; }

const pick = document.querySelector<HTMLInputElement>("#hg-files")!;
const run = document.querySelector<HTMLButtonElement>("#hg-run")!;
const save = document.querySelector<HTMLButtonElement>("#hg-report")!;
const stage = document.querySelector<HTMLElement>("#hg-stage")!;
const status = document.querySelector<HTMLOutputElement>("#hg-status")!;
const list = document.querySelector<HTMLOListElement>("#hg-results")!;
let batchReport: unknown;

async function inspectGlb(file: File): Promise<Pick<AvatarRow, "skeleton" | "arkit" | "visemes">> {
  const view = new DataView(await file.slice(0, 20).arrayBuffer());
  if (view.byteLength !== 20 || view.getUint32(0, true) !== 0x46546c67 ||
      view.getUint32(4, true) !== 2 || view.getUint32(16, true) !== 0x4e4f534a) {
    throw new Error("Invalid GLB header");
  }
  const length = view.getUint32(12, true);
  if (length > file.size - 20 || length > 16 * 1024 * 1024) throw new Error("Invalid GLB metadata size");
  const metadata = JSON.parse(await file.slice(20, 20 + length).text());
  if ([...(metadata.buffers ?? []), ...(metadata.images ?? [])].some(({ uri }) =>
    typeof uri === "string" && !uri.startsWith("data:"))) {
    throw new Error("Load a self-contained GLB with embedded textures.");
  }
  const joints = new Set((metadata.skins ?? []).flatMap(({ joints }) =>
    joints.map((index: number) => metadata.nodes?.[index]?.name)));
  const morphs = new Set<string>();
  const moving = new Set<string>();
  const movingOn = new Map<string, Set<string>>();
  const shapes = new Map<string, string[]>();
  const meshNames = new Map<number, string>(
    (metadata.nodes ?? []).flatMap((node: { mesh?: number; name?: string }) =>
      node.mesh === undefined ? [] : [[node.mesh, node.name ?? String(node.mesh)] as [number, string]]));
  (metadata.meshes ?? []).forEach((mesh: { extras?: { targetNames?: string[] }; primitives?: Array<{ targets?: Array<{ POSITION?: number }> }> }, meshIndex: number) => {
    const names: string[] = mesh.extras?.targetNames ?? [];
    const label = meshNames.get(meshIndex) ?? String(meshIndex);
    for (const primitive of mesh.primitives ?? []) {
      names.forEach((name, index) => {
        const accessor = metadata.accessors?.[primitive.targets?.[index]?.POSITION as number];
        if (!accessor) return;
        const bounds: number[] = [...(accessor.min ?? []), ...(accessor.max ?? [])];
        morphs.add(name);
        shapes.set(name, [...(shapes.get(name) ?? []), label + ":" + bounds.map((value) => value.toFixed(5)).join(",")]);
        if (bounds.some((value) => Math.abs(value) > 1e-8)) {
          moving.add(name);
          movingOn.set(name, (movingOn.get(name) ?? new Set<string>()).add(label));
        }
      });
    }
  });
  const skeleton = contract.bones.filter((name) => !joints.has(name));
  if (!metadata.nodes?.some(({ name }) => name === "Armature")) skeleton.push("Armature");
  const arkit = contract.arkit.filter((name) => !morphs.has(name));
  const visemes = contract.visemes.filter((name) => !morphs.has(name));
  const zeroOrUnknown = contract.visemes.filter((name) => morphs.has(name) && !moving.has(name));
  // Every Oculus viseme must differ from the others, and viseme_TH must carry tongue motion on the mesh
  // that holds tongueOut (TalkingHead drives morphs by name across meshes).
  const distinct = new Set(contract.visemes.filter((name) => shapes.has(name))
    .map((name) => [...shapes.get(name)!].sort().join("|"))).size;
  const tongueMeshes = movingOn.get("tongueOut") ?? new Set<string>();
  const thTongue = [...(movingOn.get("viseme_TH") ?? [])].some((label) => tongueMeshes.has(label));
  const problems = [...zeroOrUnknown];
  if (distinct !== contract.visemes.length) problems.push("viseme shapes are not all distinct");
  if (!thTongue) problems.push("viseme_TH has no tongue motion");
  return {
    skeleton: { pass: !skeleton.length, missing: skeleton },
    arkit: { pass: !arkit.length, missing: arkit },
    visemes: { pass: !(visemes.length || problems.length), missing: visemes, zeroOrUnknown: problems },
  };
}

async function playAvatar(file: File, id: string, speech: AudioBuffer) {
  const url = URL.createObjectURL(file);
  let head: TalkingHead | undefined;
  let source: AudioBufferSourceNode | undefined;
  let timer = 0;
  try {
    head = new TalkingHead(stage, {
      cameraView: "head", cameraDistance: 1.5, lipsyncModules: [], ttsEndpoint: "N/A",
    });
    await head.showAvatar({ url, body: id.startsWith("male-") ? "M" : "F", avatarMood: "neutral" });
    alignHumanRig(head.armature);
    finishHumanEyes(head.armature);
    const target = head;
    if (target.audioCtx.state !== "running") await target.audioCtx.resume();
    const config = getDefaultHeadAudioConfig();
    const audio = await initHeadAudio(target, config, () => {});
    const moved = new Set<string>();
    const update = audio.onvalue;
    audio.onvalue = (key, value) => {
      update?.(key, value);
      if (key.startsWith("viseme_") && key !== "viseme_sil" && target.mtAvatar[key] && value > 0.05) moved.add(key);
    };
    source = target.audioCtx.createBufferSource();
    source.buffer = speech;
    source.connect(target.audioSpeechGainNode);
    const playback = source;
    await new Promise<void>((resolve, reject) => {
      playback.onended = () => resolve();
      timer = window.setTimeout(() => reject(new Error("Speech playback timed out.")), speech.duration * 1000 + 5000);
      playback.start();
    });
    const absent = contract.expectedSpeakingVisemes.filter((name) => !moved.has(name));
    if (absent.length) throw new Error("Speech sample did not drive: " + absent.join(", "));
    return [...moved].sort();
  } finally {
    clearTimeout(timer);
    try { source?.stop(); } catch { /* playback already ended */ }
    source?.disconnect();
    if (head) disposeHead(head);
    URL.revokeObjectURL(url);
    stage.replaceChildren();
  }
}

pick.addEventListener("change", () => { run.disabled = !pick.files?.length; });

run.addEventListener("click", async () => {
  run.disabled = pick.disabled = save.disabled = true;
  list.replaceChildren();
  batchReport = undefined;
  const files = Array.from(pick.files ?? []);
  const context = new AudioContext();
  try {
    await context.resume();
    const manifest = files.find((file) => file.name === "batch.json");
    if (!manifest) throw new Error("Select batch.json with its GLBs.");
    const batch: Batch = JSON.parse(await manifest.text());
    if (!Array.isArray(batch.avatars) || !batch.avatars.length) throw new Error("The batch report contains no avatars.");
    const response = await fetch(sampleUrl);
    if (!response.ok) throw new Error("Bundled speech sample is unavailable.");
    const sample = await context.decodeAudioData(await response.arrayBuffer());
    const results = [];
    for (const avatar of batch.avatars) {
      status.textContent = `Checking ${avatar.id}`;
      const row = { ...avatar, playback: "untested", speakingVisemes: [] as string[], pass: false };
      if (avatar.export === "pass") {
        try {
          const file = files.find((candidate) => candidate.name === avatar.file && candidate.name.endsWith(".glb"));
          if (!file) throw new Error("Matching GLB was not selected.");
          Object.assign(row, await inspectGlb(file));
          row.speakingVisemes = await playAvatar(file, avatar.id, sample);
          row.playback = "pass";
          row.pass = Boolean(row.skeleton?.pass && row.arkit?.pass && row.visemes?.pass);
        } catch (error) {
          row.playback = "fail";
          row.error = error instanceof Error ? error.message : String(error);
        }
      }
      results.push(row);
      const li = document.createElement("li");
      const checks = [row.skeleton, row.arkit, row.visemes].map((check, index) =>
        `${["Skeleton", "ARKit", "Visemes"][index]} ${check?.pass ? "pass" : "fail"}`);
      const missing = [row.skeleton, row.arkit, row.visemes].flatMap((check) =>
        [...(check?.missing ?? []), ...(check?.zeroOrUnknown ?? [])]);
      li.textContent = `${row.id} · ${row.pass ? "PASS" : "FAIL"} · ${checks.join(" · ")} · Playback ${row.playback}` +
        (missing.length ? ` · Missing or zero: ${missing.join(", ")}` : "") + (row.error ? ` · ${row.error}` : "");
      list.append(li);
    }
    batchReport = { ...batch, checkedAt: new Date().toISOString(), avatars: results };
    status.textContent = `${results.filter(({ pass }) => pass).length}/${results.length} avatars passed`;
    save.disabled = false;
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : String(error);
  } finally {
    if (context.state !== "closed") await context.close();
    pick.disabled = run.disabled = false;
  }
});

save.addEventListener("click", () => {
  if (!batchReport) return;
  const url = URL.createObjectURL(new Blob([JSON.stringify(batchReport, null, 2)], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `hg-harness-${new Date().toISOString().slice(0, 10)}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
