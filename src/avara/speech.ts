import type { SpeechStreamOptions, SpeechStreamResult } from "../runtime/audio-stream";
import type { TtsSelection } from "./gateway-runtime";

export type StreamSpeechFn = (options: SpeechStreamOptions) => Promise<SpeechStreamResult>;

export interface SynthesizeAndPlayOptions {
  text: string;
  audioBaseUrl: string;
  selection: TtsSelection;
  ctx: AudioContext;
  output: AudioNode;
  signal: AbortSignal;
  onPlaybackStart?: () => void;
  fetcher?: typeof fetch;
  stream?: StreamSpeechFn;
}

export type SpeechOutcome =
  | { status: "played"; transport: "stream" | "wav" }
  | { status: "locked" }
  | { status: "aborted" }
  | { status: "empty" };

export function cleanSpeechText(text: string): string {
  return text
    .replace(/\s*·\s*/g, ", ")
    .replace(/\s+/g, " ")
    .trim();
}

export function buildStartNarration(name: string, isRebuild: boolean): string {
  return isRebuild
    ? `Rebuilding ${name} in Blender with baked skin, eyes, and eyelashes. I'll narrate each stage as it runs.`
    : `Building ${name} in Blender with baked skin, eyes, and eyelashes. I'll narrate each stage as it runs.`;
}

const BUILD_STAGE_LINES: Record<string, string> = {
  "Adapting rig and visemes": "Adapting the Mixamo rig, facial blendshapes, and visemes.",
  "Rendering preview": "Rendering the preview portrait.",
  "Baking and exporting GLB": "Baking textures, eyes, and eyelashes into the GLB.",
  "Stopping Blender": "Stopping Blender now.",
};

export function narrateBuildStage(stage: string | undefined): string | null {
  if (!stage) return null;
  return BUILD_STAGE_LINES[stage.trim()] ?? null;
}

async function ensureRunning(ctx: AudioContext, timeoutMs = 150): Promise<boolean> {
  if (ctx.state === "running") return true;
  try {
    await Promise.race([
      ctx.resume(),
      new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
    ]);
  } catch {
    return false;
  }
  return (ctx.state as AudioContextState) === "running";
}

function playDecodedBuffer(
  ctx: AudioContext,
  output: AudioNode,
  buffer: AudioBuffer,
  signal: AbortSignal,
  onPlaybackStart?: () => void,
): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false);
  return new Promise<boolean>((resolve) => {
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(output);
    let settled = false;
    const finish = (played: boolean) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", onAbort);
      try { source.disconnect(); } catch { /* already disconnected */ }
      resolve(played);
    };
    const onAbort = () => {
      try { source.stop(); } catch { /* already stopped */ }
      finish(false);
    };
    signal.addEventListener("abort", onAbort, { once: true });
    source.onended = () => finish(!signal.aborted);
    onPlaybackStart?.();
    source.start();
  });
}

async function playStreamedPcm(options: {
  text: string;
  audioBaseUrl: string;
  selection: TtsSelection;
  ctx: AudioContext;
  output: AudioNode;
  signal: AbortSignal;
  onPlaybackStart?: () => void;
  stream: StreamSpeechFn;
}): Promise<boolean> {
  const { text, audioBaseUrl, selection, ctx, output, signal, onPlaybackStart, stream } = options;
  const active = new Set<AudioBufferSourceNode>();
  let nextStart = 0;
  let started = false;
  let totalSamples = 0;
  let lastDone: Promise<void> = Promise.resolve();

  const stopAll = () => {
    for (const source of active) {
      try { source.stop(); } catch { /* already stopped */ }
      try { source.disconnect(); } catch { /* already disconnected */ }
    }
    active.clear();
  };
  signal.addEventListener("abort", stopAll, { once: true });

  try {
    await stream({
      baseUrl: audioBaseUrl,
      input: text,
      voice: selection.voice,
      model: selection.model,
      destinationSampleRate: ctx.sampleRate,
      signal,
      onChunk: (samples) => {
        if (signal.aborted || !samples.length) return;
        totalSamples += samples.length;
        const buffer = ctx.createBuffer(1, samples.length, ctx.sampleRate);
        buffer.copyToChannel(samples as Float32Array<ArrayBuffer>, 0, 0);
        const source = ctx.createBufferSource();
        source.buffer = buffer;
        source.connect(output);
        active.add(source);
        const startAt = Math.max(ctx.currentTime + 0.015, nextStart);
        nextStart = startAt + buffer.duration;
        if (!started) {
          started = true;
          onPlaybackStart?.();
        }
        lastDone = new Promise<void>((resolve) => {
          source.onended = () => {
            active.delete(source);
            try { source.disconnect(); } catch { /* already disconnected */ }
            resolve();
          };
        });
        source.start(startAt);
      },
    });
    if (signal.aborted) return false;
    if (!totalSamples) return false;
    await Promise.race([
      lastDone,
      new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true })),
    ]);
    return !signal.aborted;
  } finally {
    signal.removeEventListener("abort", stopAll);
    if (signal.aborted) stopAll();
  }
}

async function playWavBlob(options: {
  text: string;
  audioBaseUrl: string;
  selection: TtsSelection;
  ctx: AudioContext;
  output: AudioNode;
  signal: AbortSignal;
  onPlaybackStart?: () => void;
  fetcher: typeof fetch;
}): Promise<boolean> {
  const { text, audioBaseUrl, selection, ctx, output, signal, onPlaybackStart, fetcher } = options;
  const base = audioBaseUrl.replace(/\/$/, "");
  const response = await fetcher(`${base}/v1/audio/speech`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      input: text,
      voice: selection.voice,
      model: selection.model,
      response_format: "wav",
    }),
    signal,
  });
  if (!response.ok) {
    throw new Error(`Gateway TTS failed (HTTP ${response.status})`);
  }
  const raw = await response.arrayBuffer();
  if (signal.aborted || !raw.byteLength) return false;
  const buffer = await ctx.decodeAudioData(raw.slice(0));
  return playDecodedBuffer(ctx, output, buffer, signal, onPlaybackStart);
}

/**
 * Synthesizes speech through the Core-X Gateway (/api/audio -> :8090).
 * Streams progressively when the TTS provider supports PCM streaming (Qwen),
 * automatically falls back to WAV (/v1/audio/speech) when streaming is
 * unsupported or fails, and never hangs on a suspended AudioContext.
 */
export async function synthesizeAndPlay(options: SynthesizeAndPlayOptions): Promise<SpeechOutcome> {
  const clean = cleanSpeechText(options.text);
  if (!clean) return { status: "empty" };
  if (options.signal.aborted) return { status: "aborted" };

  const unlocked = await ensureRunning(options.ctx);
  if (options.signal.aborted) return { status: "aborted" };
  if (!unlocked) return { status: "locked" };

  const fetcher = options.fetcher ?? fetch;
  const stream = options.stream;

  if (options.selection.streaming && stream) {
    try {
      const played = await playStreamedPcm({
        text: clean,
        audioBaseUrl: options.audioBaseUrl,
        selection: options.selection,
        ctx: options.ctx,
        output: options.output,
        signal: options.signal,
        onPlaybackStart: options.onPlaybackStart,
        stream,
      });
      if (options.signal.aborted) return { status: "aborted" };
      if (played) return { status: "played", transport: "stream" };
    } catch (error) {
      if (options.signal.aborted) return { status: "aborted" };
      // Fall through to WAV blob synthesis (e.g. model lacks streaming support or proxy aborted stream).
      console.warn("AVARA streaming TTS failed; falling back to Gateway WAV endpoint", error);
    }
  }

  const played = await playWavBlob({
    text: clean,
    audioBaseUrl: options.audioBaseUrl,
    selection: options.selection,
    ctx: options.ctx,
    output: options.output,
    signal: options.signal,
    onPlaybackStart: options.onPlaybackStart,
    fetcher,
  });
  if (options.signal.aborted) return { status: "aborted" };
  return played ? { status: "played", transport: "wav" } : { status: "empty" };
}
