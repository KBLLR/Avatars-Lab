import type { SpeechArticulation } from "../performance-engine/room";

export const CLAIRE_RIG = "head:rosalia";

interface ClaireRecord {
  time_s: number;
  weights: Record<string, number>;
  articulation?: SpeechArticulation;
}

interface ClaireResponse {
  backend: string;
  rig: string;
  duration_s: number;
  channels: string[];
  frames: ClaireRecord[];
  timings_ms: { cli: number; retarget: number };
}

export async function fetchClaireMotion(wav: Blob, signal: AbortSignal) {
  const response = await fetch("/api/audio/v1/audio/audio2face/rosalia", {
    method: "POST",
    headers: { "Content-Type": "audio/wav" },
    body: wav,
    signal,
  });
  const payload = await response.json().catch(() => null) as ClaireResponse | { detail?: string } | null;
  if (!response.ok) {
    const detail = payload && "detail" in payload && typeof payload.detail === "string" ? payload.detail : "";
    throw new Error(detail || `Claire MLX is unavailable (Gateway HTTP ${response.status}).`);
  }
  if (!payload || !("rig" in payload) || payload.rig !== CLAIRE_RIG || payload.backend !== "mlx"
      || !Number.isFinite(payload.duration_s) || payload.duration_s <= 0
      || !Array.isArray(payload.frames) || payload.frames.length < 2
      || !Array.isArray(payload.channels) || !payload.channels.includes("jawOpen")
      || !Number.isFinite(payload.timings_ms?.cli) || !Number.isFinite(payload.timings_ms?.retarget)) {
    throw new Error("Gateway returned invalid Claire motion for Rosalia.");
  }

  const timestamps = payload.frames.map((frame) => frame.time_s);
  if (timestamps.some((time, index) => !Number.isFinite(time) || time < 0
      || time > payload.duration_s + 0.01 || (index > 0 && time <= timestamps[index - 1]))) {
    throw new Error("Gateway returned invalid Claire motion timestamps.");
  }
  if (payload.frames.some(({ weights }) => !weights || payload.channels.some((name) => {
    const value = weights[name];
    return !Number.isFinite(value) || value < 0 || value > 1;
  }))) {
    throw new Error("Gateway returned invalid Rosalia blendshape weights.");
  }
  const articulation = payload.frames.map((frame) => frame.articulation);
  if (articulation.some((pose) => pose !== undefined) && articulation.some((pose) =>
    !pose || !Array.isArray(pose.tongue) || pose.tongue.length !== 10
    || pose.tongue.some((value) => !Number.isFinite(value) || Math.abs(value) > 1)
    || (["left", "right"] as const).some((side) =>
      !Number.isFinite(pose.eyes?.[side]?.pitch) || !Number.isFinite(pose.eyes?.[side]?.yaw)))) {
    throw new Error("Gateway returned invalid Claire tongue or eye motion.");
  }

  return {
    timestamps,
    durationSeconds: payload.duration_s,
    fps: (timestamps.length - 1) / (timestamps[timestamps.length - 1] - timestamps[0]),
    frames: payload.frames.map(({ weights }) => weights),
    articulation: articulation.every((pose) => pose !== undefined) ? articulation : undefined,
    channelCount: payload.channels.length,
    timings: payload.timings_ms,
  };
}

export function sampleClaireMotion(
  frames: Record<string, number>[],
  timestamps: number[],
  time: number,
  articulation?: SpeechArticulation[],
): { weights: Record<string, number>; pose: SpeechArticulation | null } {
  let left = 0;
  let right = timestamps.length - 1;
  if (time <= timestamps[left]) return { weights: frames[left], pose: articulation?.[left] ?? null };
  if (time >= timestamps[right]) return { weights: frames[right], pose: articulation?.[right] ?? null };

  while (right - left > 1) {
    const mid = Math.floor((left + right) / 2);
    if (timestamps[mid] <= time) left = mid;
    else right = mid;
  }
  const weight = (time - timestamps[left]) / (timestamps[right] - timestamps[left]);
  const lerp = (first: number, last: number) => first + (last - first) * weight;
  const from = articulation?.[left], to = articulation?.[right];
  const eye = (first: SpeechArticulation["eyes"]["left"], last: SpeechArticulation["eyes"]["left"]) => ({
    pitch: lerp(first.pitch, last.pitch),
    yaw: lerp(first.yaw, last.yaw),
  });
  return {
    weights: Object.fromEntries(Object.entries(frames[left]).map(([name, value]) => [
      name, lerp(value, frames[right][name]),
    ])),
    pose: from && to ? {
      tongue: from.tongue.map((value, index) => lerp(value, to.tongue[index])),
      eyes: { left: eye(from.eyes.left, to.eyes.left), right: eye(from.eyes.right, to.eyes.right) },
    } : null,
  };
}
