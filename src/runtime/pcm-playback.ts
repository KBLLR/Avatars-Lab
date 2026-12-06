type PlaybackFrames = { first: number; end: number };

function outputTimes(context: AudioContext, { first, end }: PlaybackFrames) {
  const stamp = context.getOutputTimestamp?.();
  const valid = stamp?.contextTime !== undefined && stamp.performanceTime !== undefined && stamp.performanceTime > 0;
  const contextTime = valid ? stamp.contextTime : context.currentTime;
  const performanceTime = valid ? stamp.performanceTime : performance.now();
  const atFrame = (frame: number) => performanceTime + (frame / context.sampleRate - contextTime) * 1000;
  return { startedAt: atFrame(first), endedAt: atFrame(end) };
}

export async function playPcm(
  target: AudioNode,
  context: AudioContext,
  feed: (enqueue: (samples: Float32Array) => void) => Promise<void>,
  signal: AbortSignal,
  onStart: () => void,
) {
  signal.throwIfAborted();
  const player = new AudioWorkletNode(context, "pcm-player", {
    numberOfInputs: 0,
    numberOfOutputs: 1,
    outputChannelCount: [1],
  });
  let firstFrame: number | undefined;
  let queued = false;
  const clear = () => player.port.postMessage({ type: "clear" });
  signal.addEventListener("abort", clear, { once: true });
  player.port.onmessage = ({ data }: MessageEvent) => {
    if (data.type !== "started" || signal.aborted) return;
    firstFrame = data.frame;
    onStart();
  };
  try {
    player.connect(target);
    player.port.postMessage({ type: "begin" });
    await feed((samples) => {
      signal.throwIfAborted();
      if (!samples.length) return;
      queued = true;
      player.port.postMessage({ type: "chunk", samples }, [samples.buffer]);
    });
    signal.throwIfAborted();
    if (!queued) throw new Error("The audio provider returned no samples.");

    const frames = await new Promise<PlaybackFrames>((resolve, reject) => {
      const abort = () => reject(signal.reason);
      signal.addEventListener("abort", abort, { once: true });
      const drained = ({ data }: MessageEvent) => {
        if (data.type !== "drained") return;
        signal.removeEventListener("abort", abort);
        if (firstFrame === undefined || !Number.isFinite(data.frame)) {
          reject(new Error("The audio player did not report playback boundaries."));
          return;
        }
        resolve({ first: firstFrame, end: data.frame });
      };
      player.port.addEventListener("message", drained);
      player.port.postMessage({ type: "end" });
    });
    signal.throwIfAborted();
    return {
      ...outputTimes(context, frames),
      duration: (frames.end - frames.first) / context.sampleRate,
    };
  } finally {
    signal.removeEventListener("abort", clear);
    clear();
    player.disconnect();
    player.port.close();
  }
}
