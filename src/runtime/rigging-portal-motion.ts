import { PropertyBinding, type Object3D } from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

const PROXY = "/api/rigging-portal";
const MOTION_EVIDENCE = "/api/motion-evidence/";

interface ManifestClip {
  id?: unknown;
  label?: unknown;
  publicUrl?: unknown;
  provenance?: { artifactSha256?: unknown };
}

export interface PortalMotion {
  id: string;
  label: string;
  url: string;
  sha256: string;
}

function localMotionUrl(value: unknown) {
  if (typeof value !== "string" || !value.startsWith("/")) return null;
  const url = new URL(value, window.location.origin);
  if (url.origin !== window.location.origin) return null;
  const path = url.pathname.startsWith(PROXY) ? url.pathname.slice(PROXY.length) : url.pathname;
  return path.startsWith(MOTION_EVIDENCE) ? PROXY + path : null;
}

export async function fetchPortalMotions(url: string, characterId: string, signal: AbortSignal) {
  const manifestUrl = localMotionUrl(url);
  if (!manifestUrl) throw new Error("Invalid Portal motion manifest URL");
  const response = await fetch(manifestUrl, { signal, redirect: "error" });
  if (!response.ok) throw new Error(`Portal motion manifest returned HTTP ${response.status}`);
  const data = await response.json() as { characterId?: string; clips?: ManifestClip[] } | null;
  if (data?.characterId !== characterId || !Array.isArray(data.clips)) {
    throw new Error("Portal motion manifest does not match the selected rig");
  }

  const motions = new Map<string, PortalMotion>();
  for (const clip of data.clips) {
    const clipUrl = localMotionUrl(clip?.publicUrl);
    const sha256 = clip?.provenance?.artifactSha256;
    if (!clipUrl || typeof clip.id !== "string" || !clip.id || motions.has(clip.id) ||
        typeof sha256 !== "string" || !/^[a-f0-9]{64}$/i.test(sha256)) continue;
    motions.set(clip.id, {
      id: clip.id,
      label: typeof clip.label === "string" && clip.label.trim() ? clip.label : clip.id,
      url: clipUrl,
      sha256: sha256.toLowerCase(),
    });
  }
  return { manifestUrl, motions };
}

export async function loadPortalMotion(motion: PortalMotion, target: Object3D, signal: AbortSignal) {
  const response = await fetch(motion.url, { signal, redirect: "error" });
  if (!response.ok) throw new Error(`Portal motion returned HTTP ${response.status}`);
  const bytes = await response.arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const sha256 = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  if (sha256 !== motion.sha256) throw new Error("Portal motion checksum mismatch");
  signal.throwIfAborted();

  const gltf = await new GLTFLoader().parseAsync(bytes, new URL(".", response.url).href);
  const [clip] = gltf.animations;
  if (!clip?.tracks.length || !Number.isFinite(clip.duration) || clip.duration <= 0) {
    throw new Error("Portal artifact contains no playable animation");
  }
  for (const track of clip.tracks) {
    const { nodeName } = PropertyBinding.parseTrackName(track.name);
    const bone = nodeName && PropertyBinding.findNode(target, nodeName);
    if (!bone || !("isBone" in bone) || bone.isBone !== true) {
      throw new Error(`Portal motion cannot bind to ${track.name}`);
    }
  }
  return clip;
}
