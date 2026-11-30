import { RotateCcw, Video, VideoOff, createIcons } from "lucide";
import { FacialPortraitRuntime } from "./facial/portrait-runtime";

interface Landmark { x: number; y: number; z?: number }
interface BlendshapeCategory { categoryName: string; score: number }
interface FaceLandmarkerResult {
  faceLandmarks?: Landmark[][];
  faceBlendshapes?: Array<{ categories: BlendshapeCategory[] }>;
}
interface FaceLandmarkerRuntime {
  detectForVideo(video: HTMLVideoElement, timestampMs: number): FaceLandmarkerResult;
  close(): void;
}

const element = <T extends HTMLElement>(id: string): T => {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing Face Mirror element: ${id}`);
  return node as T;
};

const els = {
  stage: element<HTMLElement>("portraitStage"),
  stageStatus: element<HTMLOutputElement>("stageStatus"),
  video: element<HTMLVideoElement>("webcam"),
  headSelect: element<HTMLSelectElement>("headSelect"),
  influence: element<HTMLInputElement>("influence"),
  influenceValue: element<HTMLElement>("influenceValue"),
  start: element<HTMLButtonElement>("startButton"),
  stop: element<HTMLButtonElement>("stopButton"),
  reset: element<HTMLButtonElement>("resetButton"),
  renderer: element<HTMLElement>("rendererMetric"),
  pedestal: element<HTMLElement>("pedestalMetric"),
  model: element<HTMLElement>("modelMetric"),
  capture: element<HTMLElement>("captureMetric"),
  faces: element<HTMLElement>("facesMetric"),
  fps: element<HTMLElement>("fpsMetric"),
  expressions: element<HTMLOListElement>("expressionList"),
};

createIcons({ icons: { RotateCcw, Video, VideoOff }, attrs: { "stroke-width": 1.5 } });

const result = {
  ready: false,
  model: "loading",
  capture: "off",
  faces: 0,
  fps: 0,
  errors: [] as string[],
};
(window as Window & { __faceMirrorResult?: typeof result }).__faceMirrorResult = result;

let runtime: FacialPortraitRuntime | null = null;
let landmarker: FaceLandmarkerRuntime | null = null;
let stream: MediaStream | null = null;
let captureAttempt: AbortController | null = null;
let loadingHead = false;
let animationFrame = 0;
let lastVideoTime = -1;
let lastInferenceAt = 0;
let frameCount = 0;
let fpsWindowAt = 0;
let lastFaceAt = 0;

const setStatus = (message: string, error = false): void => {
  els.stageStatus.textContent = message;
  els.stageStatus.classList.toggle("facial-error", error);
};

const populateHeads = (): void => {
  if (!runtime) return;
  els.headSelect.replaceChildren(...runtime.headOptions().map((head) => {
    const option = document.createElement("option");
    option.value = head.id;
    option.textContent = head.label.replace(/ \/ Head$/, "");
    return option;
  }));
  els.headSelect.value = runtime.snapshot().headId;
};

const updateRuntimeMetrics = (): void => {
  if (!runtime) return;
  const snapshot = runtime.snapshot();
  els.renderer.textContent = snapshot.renderer;
  els.pedestal.textContent = snapshot.capabilities.pedestal.replaceAll("-", " ");
};

const renderExpressions = (categories: BlendshapeCategory[]): void => {
  const dominant = categories
    .filter((category) => category.categoryName !== "_neutral")
    .sort((a, b) => b.score - a.score)
    .slice(0, 7);
  els.expressions.replaceChildren(...dominant.map((category) => {
    const item = document.createElement("li");
    const label = document.createElement("span");
    label.textContent = category.categoryName;
    const value = document.createElement("span");
    value.textContent = category.score.toFixed(3);
    item.append(label, value);
    return item;
  }));
};

const applyFace = (faceResult: FaceLandmarkerResult): void => {
  if (!runtime) return;
  const categories = faceResult.faceBlendshapes?.[0]?.categories || [];
  const influence = Number(els.influence.value);
  runtime.setExpression(Object.fromEntries(categories.map((category) => [
    category.categoryName,
    Math.max(0, Math.min(1, category.score * influence)),
  ])));
  const landmarks = faceResult.faceLandmarks?.[0];
  if (landmarks && landmarks.length > 263) {
    const leftEye = landmarks[33];
    const rightEye = landmarks[263];
    const nose = landmarks[1] || landmarks[4];
    const roll = Math.atan2(rightEye.y - leftEye.y, Math.max(0.001, rightEye.x - leftEye.x));
    runtime.setHeadPose({
      yaw: -(nose.x - 0.5) * 1.35,
      pitch: -(nose.y - 0.5) * 1.05,
      roll: -roll * 0.65,
    });
  }
  renderExpressions(categories);
};

const updateFps = (now: number): void => {
  frameCount += 1;
  if (now - fpsWindowAt < 1_000) return;
  result.fps = Math.round(frameCount * 1_000 / (now - fpsWindowAt));
  els.fps.textContent = `${result.fps} fps`;
  frameCount = 0;
  fpsWindowAt = now;
};

const predict = (now: number): void => {
  if (!stream || !landmarker) return;
  if (els.video.readyState >= 2 && els.video.currentTime !== lastVideoTime && now - lastInferenceAt >= 30) {
    lastVideoTime = els.video.currentTime;
    lastInferenceAt = now;
    let faceResult: FaceLandmarkerResult;
    try {
      faceResult = landmarker.detectForVideo(els.video, now);
    } catch (error) {
      stopCapture();
      reportError(error, "Face tracking stopped");
      return;
    }
    const faces = faceResult.faceLandmarks?.length || 0;
    result.faces = faces;
    els.faces.textContent = String(faces);
    if (faces > 0) {
      lastFaceAt = now;
      applyFace(faceResult);
    } else if (lastFaceAt && now - lastFaceAt > 600) {
      resetFace();
    }
    updateFps(now);
  }
  animationFrame = requestAnimationFrame(predict);
};

const reportError = (error: unknown, context: string): void => {
  const detail = error instanceof Error ? error.message : String(error);
  const message = `${context}. ${detail}`;
  result.errors.push(message);
  setStatus(message, true);
};

const updateCaptureControls = (): void => {
  els.start.disabled = !runtime || !landmarker || loadingHead || captureAttempt !== null;
  els.stop.disabled = captureAttempt === null;
};

const resetFace = (): void => {
  lastFaceAt = 0;
  runtime?.resetExpression();
  runtime?.resetHeadPose();
  els.expressions.replaceChildren();
};

const startCapture = async (): Promise<void> => {
  if (els.start.disabled) return;
  const attempt = new AbortController();
  captureAttempt = attempt;
  updateCaptureControls();
  result.capture = "requesting";
  els.capture.textContent = "requesting";
  setStatus("Requesting camera permission");
  try {
    const camera = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 960 }, height: { ideal: 720 }, facingMode: "user" },
      audio: false,
    });
    if (attempt.signal.aborted) {
      camera.getTracks().forEach((track) => track.stop());
      return;
    }
    stream = camera;
    for (const track of camera.getVideoTracks()) {
      track.addEventListener("ended", () => {
        if (stream !== camera) return;
        stopCapture();
        setStatus("Camera disconnected", true);
      }, { once: true });
    }
    els.video.srcObject = camera;
    await els.video.play();
    if (attempt.signal.aborted) return;
    els.video.hidden = false;
    result.capture = "live";
    els.capture.textContent = "live / transient";
    setStatus("Face Mirror live");
    lastVideoTime = -1;
    lastInferenceAt = 0;
    frameCount = 0;
    fpsWindowAt = performance.now();
    animationFrame = requestAnimationFrame(predict);
  } catch (error) {
    if (attempt.signal.aborted) return;
    stopCapture();
    reportError(error, "Could not start camera");
  }
};

const stopCapture = (): void => {
  captureAttempt?.abort();
  captureAttempt = null;
  cancelAnimationFrame(animationFrame);
  animationFrame = 0;
  const camera = stream;
  stream = null;
  camera?.getTracks().forEach((track) => track.stop());
  els.video.pause();
  els.video.srcObject = null;
  els.video.hidden = true;
  updateCaptureControls();
  result.capture = "off";
  result.faces = 0;
  result.fps = 0;
  els.capture.textContent = "off";
  els.faces.textContent = "0";
  els.fps.textContent = "0 fps";
  resetFace();
  setStatus(runtime ? `${runtime.snapshot().headLabel} ready / camera off` : "Camera off");
};

const init = async (): Promise<void> => {
  runtime = await FacialPortraitRuntime.create(els.stage);
  populateHeads();
  updateRuntimeMetrics();
  setStatus("Loading local MediaPipe Face Landmarker");
  const { FaceLandmarker, FilesetResolver } = await import("@mediapipe/tasks-vision");
  const fileset = await FilesetResolver.forVisionTasks("/facial-assets/mediapipe/wasm");
  landmarker = await FaceLandmarker.createFromOptions(fileset, {
    baseOptions: {
      modelAssetPath: "/facial-assets/mediapipe/face_landmarker.task",
      delegate: "GPU",
    },
    runningMode: "VIDEO",
    numFaces: 1,
    outputFaceBlendshapes: true,
    outputFacialTransformationMatrixes: false,
  }) as unknown as FaceLandmarkerRuntime;
  result.model = "local / GPU";
  els.model.textContent = result.model;
  result.ready = true;
  updateCaptureControls();
  setStatus(`${runtime.snapshot().headLabel} ready / camera off`);
};

els.start.addEventListener("click", () => void startCapture());
els.stop.addEventListener("click", stopCapture);
els.reset.addEventListener("click", resetFace);
els.influence.addEventListener("input", () => {
  els.influenceValue.textContent = `${Math.round(Number(els.influence.value) * 100)}%`;
});
els.headSelect.addEventListener("change", async () => {
  if (!runtime) return;
  loadingHead = true;
  if (captureAttempt) stopCapture();
  updateCaptureControls();
  els.headSelect.disabled = true;
  try {
    setStatus("Loading head performer");
    await runtime.loadHead(els.headSelect.value);
    updateRuntimeMetrics();
    setStatus(`${runtime.snapshot().headLabel} ready / camera off`);
  } catch (error) {
    els.headSelect.value = runtime.snapshot().headId;
    reportError(error, "Could not load performer");
  } finally {
    loadingHead = false;
    els.headSelect.disabled = false;
    updateCaptureControls();
  }
});

window.addEventListener("beforeunload", () => {
  stopCapture();
  landmarker?.close();
  runtime?.dispose();
});

init().catch((error) => {
  result.model = "unavailable";
  els.model.textContent = result.model;
  reportError(error, runtime ? "Local MediaPipe unavailable" : "Portrait stage unavailable");
});
