import { HeadAudio } from "@met4citizen/headaudio/dist/headaudio.min.mjs";
import workletUrl from "@met4citizen/headaudio/dist/headworklet.min.mjs?url";
import modelUrl from "@met4citizen/headaudio/dist/model-en-mixed.bin?url";
import audioUrl from "../fixtures/audio/hello.wav?url";

const runButton = document.querySelector<HTMLButtonElement>("#runSample")!;
const status = document.querySelector<HTMLElement>("#status")!;
const eventCount = document.querySelector<HTMLElement>("#eventCount")!;
const keyCount = document.querySelector<HTMLElement>("#keyCount")!;
const duration = document.querySelector<HTMLElement>("#duration")!;

const result = {
  ready: false,
  eventCount: 0,
  keys: new Set<string>(),
  errors: [] as string[],
};
window.__headaudioResult = result;

function updateStatus(text: string, state = "pending") {
  status.textContent = text;
  status.dataset.state = state;
}

async function runSample() {
  runButton.disabled = true;
  result.ready = false;
  result.eventCount = 0;
  result.keys.clear();
  result.errors.length = 0;
  eventCount.textContent = "—";
  keyCount.textContent = "—";
  duration.textContent = "—";

  let audioCtx: AudioContext | undefined;
  let frame = 0;
  let timeout = 0;
  try {
    updateStatus("Preparing AudioWorklet");
    audioCtx = new AudioContext({ sampleRate: 16000 });
    await audioCtx.resume();
    await audioCtx.audioWorklet.addModule(workletUrl);

    const headaudio = new HeadAudio(audioCtx, {
      processorOptions: { visemeEventsEnabled: true },
    });
    await headaudio.loadModel(modelUrl);

    const response = await fetch(audioUrl);
    if (!response.ok) throw new Error("Speech sample unavailable (HTTP " + response.status + ").");
    const audioBuffer = await audioCtx.decodeAudioData(await response.arrayBuffer());
    duration.textContent = audioBuffer.duration.toFixed(2) + " s";

    const source = audioCtx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(headaudio);
    source.connect(audioCtx.destination);

    headaudio.onvalue = (key: string, value: number) => {
      if (!Number.isFinite(value) || value < 0 || value > 1) return;
      result.eventCount += 1;
      result.keys.add(key);
      eventCount.textContent = String(result.eventCount);
      keyCount.textContent = String(result.keys.size);
    };

    let lastTime = performance.now();
    const tick = (now: number) => {
      headaudio.update(now - lastTime);
      lastTime = now;
      frame = requestAnimationFrame(tick);
    };
    updateStatus("Playing speech sample");
    await new Promise<void>((resolve, reject) => {
      source.onended = () => resolve();
      timeout = window.setTimeout(
        () => reject(new Error("Speech sample timed out.")),
        Math.max(8000, Math.ceil(audioBuffer.duration * 1000 + 1000)),
      );
      frame = requestAnimationFrame(tick);
      source.start();
    });

    if (result.eventCount < 6 || result.keys.size < 2) {
      throw new Error("HeadAudio produced insufficient viseme events.");
    }
    result.ready = true;
    updateStatus("Viseme check passed", "online");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    result.errors.push(message);
    updateStatus(message, "offline");
  } finally {
    cancelAnimationFrame(frame);
    clearTimeout(timeout);
    if (audioCtx && audioCtx.state !== "closed") await audioCtx.close().catch(() => undefined);
    runButton.disabled = false;
  }
}

runButton.addEventListener("click", () => void runSample());
