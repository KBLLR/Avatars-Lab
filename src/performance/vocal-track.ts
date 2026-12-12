const frameMs = 40;

export interface VocalTrack {
  levels: Float32Array;
}

export const vocalLevelAt = (track: VocalTrack | null, timeMs: number): number =>
  track?.levels[Math.floor(timeMs / frameMs)] ?? 0;

export async function decodeVocalTrack(file: Blob, scoreDuration: number): Promise<VocalTrack> {
  const audio = await new OfflineAudioContext(1, 1, 16000).decodeAudioData(await file.arrayBuffer());
  if (!Number.isFinite(scoreDuration) || Math.abs(audio.duration - scoreDuration) > 0.1) {
    throw new Error("Vocals must match the score duration. Include silence at the start and end.");
  }
  const channels = Array.from({ length: audio.numberOfChannels }, (_, i) => audio.getChannelData(i));
  const size = audio.sampleRate * frameMs / 1000;
  const levels = new Float32Array(Math.ceil(audio.length / size));
  for (let frame = 0; frame < levels.length; frame++) {
    const start = frame * size;
    const end = Math.min(start + size, audio.length);
    let sum = 0;
    for (const channel of channels) {
      for (let i = start; i < end; i++) sum += channel[i] ** 2;
    }
    const rms = Math.sqrt(sum / ((end - start) * channels.length));
    levels[frame] = Math.min(0.82, Math.max(0, (rms - 0.012) * 5));
  }
  return { levels };
}

export function vocalMarkers(track: VocalTrack | null, setLevel: (level: number) => void) {
  const markers: Array<() => void> = [];
  const mtimes: number[] = [];
  let previous = 0;
  track?.levels.forEach((level, index) => {
    if (level === previous) return;
    previous = level;
    mtimes.push(index * frameMs);
    markers.push(() => setLevel(level));
  });
  return { markers, mtimes };
}

interface StemJob {
  job_id: string;
  status: string;
  progress?: number;
  session_id?: string;
  error?: string;
}

async function requestStem(url: string, init?: RequestInit): Promise<Response> {
  const response = await fetch("/api/audio/v1/audio/stems" + url, init);
  if (!response.ok) throw new Error(`Stem separator request failed (HTTP ${response.status}).`);
  return response;
}

async function loadVocals(sessionId: string, signal: AbortSignal): Promise<Blob> {
  const path = "/sessions/" + encodeURIComponent(sessionId);
  const manifest = await (await requestStem(path, { signal })).json();
  if (!manifest.stems?.vocals) throw new Error("This Audio Lab session has no vocals.");
  return (await requestStem(path + "/stems/vocals", { signal })).blob();
}

async function separateVocals(file: File, signal: AbortSignal, showProgress: (message: string) => void) {
  const form = new FormData();
  form.set("file", file);
  form.set("engine", "demucs");
  let job: StemJob = await (await requestStem("/separate", { method: "POST", body: form, signal })).json();
  if (!job.job_id) throw new Error("The separator did not return a job ID.");
  const path = "/jobs/" + encodeURIComponent(job.job_id);
  const expires = performance.now() + 15 * 60_000;
  while (job.status !== "completed") {
    if (job.status === "failed") throw new Error(job.error || "Stem separation failed.");
    if (performance.now() >= expires) throw new Error("Stopped waiting for separation. The Audio Lab job may still be running.");
    const percent = typeof job.progress === "number" ? ` · ${Math.round(job.progress * 100)}%` : "";
    showProgress("Separating vocals" + percent + "…");
    await new Promise((resolve) => setTimeout(resolve, 1000));
    signal.throwIfAborted();
    job = await (await requestStem(path, { signal })).json();
  }
  if (!job.session_id) throw new Error("Separation finished without an Audio Lab session.");
  return { blob: await loadVocals(job.session_id, signal), label: "Audio Lab · " + job.session_id };
}

export function bindVocalTrack(setTrack: (track: VocalTrack | null) => void) {
  const input = document.querySelector<HTMLInputElement>("#vocalInput")!;
  const separate = document.querySelector<HTMLButtonElement>("#separateVocals")!;
  const session = document.querySelector<HTMLInputElement>("#vocalSession")!;
  const openSession = document.querySelector<HTMLButtonElement>("#openVocalSession")!;
  const status = document.querySelector<HTMLOutputElement>("#vocalStatus")!;
  let duration = 0;
  let score: File | null = null;
  let pending: AbortController | null = null;

  const syncControls = () => {
    input.disabled = !duration || !!pending;
    separate.disabled = !score || !duration || !!pending;
    session.disabled = !duration || !!pending;
    openSession.disabled = session.disabled || !session.value.trim();
  };

  const prepare = async (read: (signal: AbortSignal) => Promise<{ blob: Blob; label: string }>) => {
    if (!duration || pending) return;
    const request = new AbortController();
    const expectedDuration = duration;
    pending = request;
    syncControls();
    status.textContent = "Reading vocals…";
    try {
      const { blob, label } = await read(request.signal);
      const track = await decodeVocalTrack(blob, expectedDuration);
      if (request.signal.aborted) return;
      setTrack(track);
      status.textContent = label + " · Vocals ready";
    } catch (error) {
      if (!request.signal.aborted) status.textContent = error instanceof Error ? error.message : String(error);
    } finally {
      if (pending === request) {
        pending = null;
        syncControls();
      }
    }
  };

  input.addEventListener("change", () => {
    const file = input.files?.[0];
    input.value = "";
    if (file) void prepare(async () => ({ blob: file, label: file.name }));
  });
  separate.addEventListener("click", () => {
    const file = score;
    if (file) void prepare((signal) => separateVocals(file, signal, (message) => { status.textContent = message; }));
  });
  session.addEventListener("input", syncControls);
  openSession.addEventListener("click", () => {
    const id = session.value.trim();
    if (id) void prepare(async (signal) => ({ blob: await loadVocals(id, signal), label: "Audio Lab · " + id }));
  });
  window.addEventListener("pagehide", () => pending?.abort());

  return (scoreDuration = 0, file: File | null = null) => {
    pending?.abort();
    pending = null;
    duration = scoreDuration;
    score = file;
    syncControls();
    setTrack(null);
    status.textContent = duration ? "Attach aligned vocals to animate the mouth." : "Attach a score first.";
  };
}
