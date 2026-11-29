import * as THREE from "three";
import { WebGPURenderer } from "three/webgpu";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { applyStudioMaterialRealism } from "./scene/studio-scene-template";
import { normalizeStandingBodyUpAxis } from "./scene/chat-avatar-head";
import {
  COREX_SELECT_CHARACTER_EVENT,
  fetchRiggingPortalCharacters,
  readSelectedRiggingCharacter,
  type RiggingPortalCharacter,
} from "./runtime/rigging-portal-roster";
import { fetchPortalMotions, loadPortalMotion, type PortalMotion } from "./runtime/rigging-portal-motion";

const MOTION_SERVICE_URL = (
  import.meta.env.VITE_AVATAR_LABS_MOTION_API_URL || "/api/motion"
).replace(/\/$/, "");

// DOM Elements
const preview3dEl = document.getElementById("preview3dViewport") as HTMLDivElement;
const videoElement = document.getElementById("videoElement") as HTMLVideoElement;
const videoDropOverlay = document.getElementById("videoDropOverlay") as HTMLElement | null;
const footageViewportCard = document.getElementById("footageViewportCard") as HTMLElement | null;

const playPauseBtn = document.getElementById("playPauseButton") as HTMLButtonElement;
const stopBtn = document.getElementById("stopButton") as HTMLButtonElement;
const timeScrubber = document.getElementById("timeScrubber") as HTMLInputElement;
const timecodeDisplay = document.getElementById("timecodeDisplay") as HTMLElement;
const frameDisplay = document.getElementById("frameDisplay") as HTMLElement;
const loopCheckbox = document.getElementById("loopCheckbox") as HTMLInputElement;

const videoFileInput = document.getElementById("videoFileInput") as HTMLInputElement;
const browseVideoBtn = document.getElementById("browseVideoBtn") as HTMLButtonElement;
const useSampleVideoBtn = document.getElementById("useSampleVideoBtn") as HTMLButtonElement;
const selectedVideoName = document.getElementById("selectedVideoName") as HTMLElement;

const targetRigSelect = document.getElementById("targetRigSelect") as HTMLSelectElement;
const lockFeetToggle = document.getElementById("lockFeetToggle") as HTMLInputElement;
const portalMotionSelect = document.querySelector<HTMLSelectElement>("#portalMotionSelect")!;
const portalMotionStatus = document.querySelector<HTMLElement>("#portalMotionStatus")!;
const rendererStatus = document.querySelector<HTMLElement>("#rendererStatus")!;
const rigSkins = document.querySelector<HTMLElement>("#rigSkins")!;
const rigBones = document.querySelector<HTMLElement>("#rigBones")!;

const motionServiceStatus = document.querySelector<HTMLElement>("#motionServiceStatus")!;
const pipelineStageText = document.getElementById("pipelineStageText") as HTMLElement;
const pipelineProgress = document.querySelector<HTMLProgressElement>("#pipelineProgress")!;
const stage1 = document.getElementById("stage1") as HTMLElement;
const stage2 = document.getElementById("stage2") as HTMLElement;
const stage3 = document.getElementById("stage3") as HTMLElement;
const stage4 = document.getElementById("stage4") as HTMLElement;

const extractMotionBtn = document.getElementById("extractMotionBtn") as HTMLButtonElement;
const publishRiggingPortalBtn = document.getElementById("publishRiggingPortalBtn") as HTMLButtonElement | null;
const riggingPortalSyncStatus = document.getElementById("riggingPortalSyncStatus") as HTMLElement | null;
const downloadGlbBtn = document.getElementById("downloadGlbBtn") as HTMLButtonElement;
const downloadMotionJsonBtn = document.getElementById("downloadMotionJsonBtn") as HTMLButtonElement;
const exportReviewBtn = document.getElementById("exportReviewBtn") as HTMLButtonElement;
const reviewPacketJson = document.getElementById("reviewPacketJson") as HTMLElement;

const meshLoadStatusTag = document.getElementById("meshLoadStatusTag") as HTMLElement | null;
const videoResolutionTag = document.getElementById("videoResolutionTag") as HTMLElement | null;

// Playback and extraction are independent when reviewing a pre-retargeted Portal rig.
// State
let isPlaying = false;
let totalFrames = 0;
const fps = 30;
let clipDuration = 0;
let activeGlbUrl = "/motion-proof/drive_char_1319-neural-extracted.retarget.glb";
let activeMotionJsonUrl: string | null = null;
let activePortalCharacter: RiggingPortalCharacter | undefined;
let portalMotions = new Map<string, PortalMotion>();
let manifestRequest: AbortController | undefined;
let motionRequest: AbortController | undefined;
let currentVideoFile: File | null = null;
let currentVideoUrl = "";

// Three.js State
let scene: THREE.Scene;
let camera: THREE.PerspectiveCamera;
let renderer: THREE.WebGLRenderer | WebGPURenderer;
let controls: OrbitControls;
let characterRoot: THREE.Group;
let characterModel: THREE.Group | null = null;
let characterLoadToken = 0;
let mixer: THREE.AnimationMixer | null = null;
let primaryAction: THREE.AnimationAction | null = null;
const timer = new THREE.Timer();

function formatTime(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  const ms = Math.floor((seconds % 1) * 100);
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}:${String(ms).padStart(2, "0")}`;
}

// 1. Initialize 3D Viewport
async function init3D() {
  if (!preview3dEl) return;
  const width = preview3dEl.clientWidth || 400;
  const height = preview3dEl.clientHeight || 300;

  scene = new THREE.Scene();
  scene.background = new THREE.Color(getComputedStyle(preview3dEl).getPropertyValue("--bg").trim());

  camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 100);
  camera.position.set(0, 1.3, 3.2);

  if ("gpu" in navigator && new URLSearchParams(location.search).get("renderer") !== "webgl") {
    const webgpu = new WebGPURenderer({ antialias: true });
    try {
      await webgpu.init();
      if ("isWebGPUBackend" in webgpu.backend && webgpu.backend.isWebGPUBackend === true) {
        renderer = webgpu;
      } else {
        webgpu.dispose();
      }
    } catch (error) {
      console.warn("MoCap Lab WebGPU initialization failed:", error);
    }
  }
  renderer ??= new THREE.WebGLRenderer({ antialias: true });
  rendererStatus.textContent = renderer instanceof WebGPURenderer ? "WebGPU" : "WebGL2";
  renderer.setSize(width, height);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.domElement.setAttribute("aria-label", "Retargeted rig preview");
  preview3dEl.appendChild(renderer.domElement);

  controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.05;
  controls.target.set(0, 0.95, 0);

  // Calibrated Studio Lights
  const ambLight = new THREE.AmbientLight(0xffffff, 0.35);
  scene.add(ambLight);

  const dirLight = new THREE.DirectionalLight(0xfff8ef, 1.45);
  dirLight.position.set(2.4, 6, 3.5);
  dirLight.castShadow = true;
  dirLight.shadow.mapSize.width = 2048;
  dirLight.shadow.mapSize.height = 2048;
  dirLight.shadow.bias = -0.0008;
  dirLight.shadow.normalBias = 0.02;
  dirLight.shadow.radius = 2;
  scene.add(dirLight);

  const fillLight = new THREE.DirectionalLight(0x9cc8ff, 0.45);
  fillLight.position.set(-3, 2, 2);
  scene.add(fillLight);

  const rimLight = new THREE.PointLight(0xffe4cc, 1.15, 8);
  rimLight.position.set(0, 3, -3);
  scene.add(rimLight);

  // Ground grid
  const grid = new THREE.GridHelper(8, 16, 0x3d6e96, 0x222226);
  grid.position.y = 0;
  scene.add(grid);

  const floorGeo = new THREE.PlaneGeometry(10, 10);
  const floorMat = new THREE.ShadowMaterial({ opacity: 0.3 });
  const floor = new THREE.Mesh(floorGeo, floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  characterRoot = new THREE.Group();
  characterRoot.name = "MocapCharacterRoot";
  scene.add(characterRoot);

  const ro = new ResizeObserver(() => {
    if (!preview3dEl || !renderer || !camera) return;
    const w = preview3dEl.clientWidth;
    const h = preview3dEl.clientHeight;
    if (!w || !h) return;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
  });
  ro.observe(preview3dEl);

  timer.connect(document);

  // Render Loop
  function animate(timestamp?: number) {
    requestAnimationFrame(animate);
    timer.update(timestamp);
    const delta = timer.getDelta();
    controls.update();

    if (isPlaying && mixer) {
      mixer.update(delta);
      if (primaryAction) {
        const time = primaryAction.time;
        updateTransportUI(time);

        // Keep video synced with avatar if playing
        if (!activePortalCharacter && !videoElement.paused) {
          if (Math.abs(videoElement.currentTime - time) > 0.08) {
            videoElement.currentTime = time;
          }
        }
      }
    }
    renderer.render(scene, camera);
  }
  animate();
}

function clearActiveClip() {
  pause();
  videoElement.controls = true;
  if (mixer && characterModel) {
    mixer.stopAllAction();
    mixer.uncacheRoot(characterModel);
  }
  mixer = null;
  primaryAction = null;
  clipDuration = 0;
  totalFrames = 0;
  timeScrubber.max = "0";
  playPauseBtn.disabled = stopBtn.disabled = timeScrubber.disabled = true;
  updateTransportUI(0);
}

function setActiveClip(clip: THREE.AnimationClip, model: THREE.Group) {
  videoElement.controls = Boolean(activePortalCharacter);
  mixer = new THREE.AnimationMixer(model);
  clipDuration = clip.duration;
  totalFrames = Math.round(clipDuration * fps);
  timeScrubber.max = String(clipDuration);
  primaryAction = mixer.clipAction(clip);
  updateLoop();
  primaryAction.clampWhenFinished = true;
  primaryAction.play();
  primaryAction.paused = !isPlaying;
  mixer.addEventListener("finished", pause);
  playPauseBtn.disabled = stopBtn.disabled = timeScrubber.disabled = false;
  updateTransportUI(0);
}

function updateLoop() {
  primaryAction?.setLoop(loopCheckbox.checked ? THREE.LoopRepeat : THREE.LoopOnce, loopCheckbox.checked ? Infinity : 1);
}

function clearActiveCharacterFromStage() {
  clearActiveClip();
  if (characterRoot) {
    while (characterRoot.children.length > 0) {
      const child = characterRoot.children[0];
      characterRoot.remove(child);
      disposeRig(child);
    }
  }
  if (characterModel && scene) {
    scene.remove(characterModel);
  }
  characterModel = null;
}

function disposeRig(root: THREE.Object3D) {
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  root.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return;
    node.geometry.dispose();
    for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
      materials.add(material);
      for (const value of Object.values(material)) {
        if (value instanceof THREE.Texture) textures.add(value);
      }
    }
    if (node instanceof THREE.SkinnedMesh) node.skeleton.dispose();
  });
  for (const material of materials) material.dispose();
  for (const texture of textures) texture.dispose();
}

function resetPortalMotions(character?: RiggingPortalCharacter) {
  manifestRequest?.abort();
  motionRequest?.abort();
  portalMotions.clear();
  portalMotionSelect.replaceChildren(new Option(character ? "Choose a motion" : "Choose a Portal rig", ""));
  portalMotionSelect.disabled = true;
  portalMotionStatus.textContent = character
    ? "Loading selected rig"
    : "Select a Portal rig to browse its retargeted clips.";
  setMotionDataUrl(null);
  setReviewPacket(null);
}

async function fillPortalMotions(character: RiggingPortalCharacter) {
  if (!character.motionManifestUrl) {
    portalMotionStatus.textContent = "This rig has no directly bound Portal motion library.";
    return;
  }
  const request = new AbortController();
  manifestRequest = request;
  portalMotionStatus.textContent = "Loading Portal motions";
  try {
    const { manifestUrl, motions } = await fetchPortalMotions(character.motionManifestUrl, character.id, request.signal);
    if (request.signal.aborted) return;
    portalMotions = motions;
    if (motions.size === 0) {
      portalMotionStatus.textContent = "This rig has no Portal motions with an artifact checksum.";
      return;
    }
    for (const motion of motions.values()) portalMotionSelect.add(new Option(motion.label, motion.id));
    portalMotionSelect.disabled = false;
    portalMotionStatus.textContent = `${motions.size} retargeted clips available`;
    setMotionDataUrl(manifestUrl);
  } catch (error) {
    if (!request.signal.aborted) portalMotionStatus.textContent = error instanceof Error ? error.message : String(error);
  }
}

portalMotionSelect.addEventListener("change", async () => {
  motionRequest?.abort();
  clearActiveClip();
  setReviewPacket(null);
  const character = activePortalCharacter;
  const motion = portalMotions.get(portalMotionSelect.value);
  const model = characterModel;
  if (!motion || !model || !character) {
    portalMotionStatus.textContent = "Choose a retargeted clip.";
    return;
  }
  const request = new AbortController();
  motionRequest = request;
  portalMotionStatus.textContent = `Loading ${motion.label}`;
  try {
    const clip = await loadPortalMotion(motion, model, request.signal);
    if (request.signal.aborted) return;
    setActiveClip(clip, model);
    portalMotionStatus.textContent = `${motion.label} · ${clip.duration.toFixed(2)} s · Ready`;
    setReviewPacket({
      source: "Rigging Portal retargeted clip",
      characterId: character.id,
      motionId: motion.id,
      durationSeconds: clip.duration,
      animationTrackCount: clip.tracks.length,
      artifactSha256: motion.sha256,
    });
  } catch (error) {
    if (!request.signal.aborted) portalMotionStatus.textContent = error instanceof Error ? error.message : String(error);
  }
});

function setMotionDataUrl(url: string | null) {
  activeMotionJsonUrl = url;
  downloadMotionJsonBtn.disabled = !url;
}

function setReviewPacket(data: unknown) {
  reviewPacketJson.textContent = data ? JSON.stringify(data, null, 2) : "No motion selected.";
  exportReviewBtn.disabled = !data;
}

// 2. Load Retargeted Character GLB
function loadCharacterGLB(
  glbUrl: string,
  options: { portalCharacter?: RiggingPortalCharacter; autoPlay?: boolean } = {},
  retryCount = 0,
  existingToken?: number,
) {
  const { portalCharacter, autoPlay } = options;
  const loadToken = existingToken ?? ++characterLoadToken;
  clearActiveCharacterFromStage();

  activeGlbUrl = glbUrl;
  activePortalCharacter = portalCharacter;
  resetPortalMotions(portalCharacter);
  rigSkins.textContent = rigBones.textContent = "—";
  downloadGlbBtn.disabled = true;
  if (meshLoadStatusTag) meshLoadStatusTag.textContent = "GLB: Loading...";

  const targetUrl = glbUrl.includes("?") ? glbUrl : `${glbUrl}?t=${Date.now()}`;
  const loader = new GLTFLoader();
  loader.load(
    targetUrl,
    (gltf) => {
      if (loadToken !== characterLoadToken) {
        disposeRig(gltf.scene);
        return;
      }
      clearActiveCharacterFromStage();

      characterModel = gltf.scene;
      normalizeStandingBodyUpAxis(characterModel);
      characterModel.traverse((child) => {
        if ((child as THREE.Mesh).isMesh) {
          child.castShadow = true;
          child.receiveShadow = true;
        }
      });
      applyStudioMaterialRealism(characterModel, renderer instanceof WebGPURenderer);
      if (characterRoot) {
        characterRoot.add(characterModel);
      } else {
        scene.add(characterModel);
      }

      const bones = new Set<THREE.Bone>();
      let skins = 0;
      characterModel.traverse((node) => {
        if (!(node instanceof THREE.SkinnedMesh)) return;
        skins++;
        for (const bone of node.skeleton.bones) bones.add(bone);
      });
      rigSkins.textContent = String(skins);
      rigBones.textContent = String(bones.size);
      downloadGlbBtn.disabled = false;
      if (portalCharacter && skins > 0) {
        void fillPortalMotions(portalCharacter);
        const bounds = new THREE.Box3().setFromObject(characterModel);
        if (!bounds.isEmpty()) {
          const center = bounds.getCenter(new THREE.Vector3());
          const span = bounds.getSize(new THREE.Vector3());
          const distance = Math.max(span.y, span.x / camera.aspect, span.z) * 1.72;
          controls.target.copy(center);
          camera.position.set(center.x + distance * .2, center.y + distance * .12, center.z + distance);
          controls.update();
        }
      } else if (portalCharacter) {
        portalMotionStatus.textContent = "The loaded asset has no skinned mesh.";
      }
      if (gltf.animations[0]) {
        setActiveClip(gltf.animations[0], characterModel);
        if (autoPlay) play();
      }
      if (meshLoadStatusTag) meshLoadStatusTag.textContent = portalCharacter
        ? `${portalCharacter.displayName} · Portal rig`
        : gltf.animations[0] ? "Retargeted GLB ready" : "Rig ready";
      updateTransportUI(0);
    },
    (xhr) => {
      if (loadToken !== characterLoadToken) return;
      if (xhr.lengthComputable && meshLoadStatusTag) {
        const pct = Math.round((xhr.loaded / xhr.total) * 100);
        meshLoadStatusTag.textContent = `GLB: ${pct}%`;
      }
    },
    (err) => {
      if (loadToken !== characterLoadToken) return;
      console.error("Retargeted GLB load error:", err);
      if (retryCount < 2) {
        setTimeout(() => {
          if (loadToken !== characterLoadToken) return;
          loadCharacterGLB(glbUrl, options, retryCount + 1, loadToken);
        }, 600);
      } else {
        if (meshLoadStatusTag) meshLoadStatusTag.textContent = "Unable to load rig";
        if (portalCharacter) portalMotionStatus.textContent = "The Portal rig could not be loaded.";
      }
    }
  );
}

// 3. Transport UI Synchronization
function updateTransportUI(time: number) {
  if (timecodeDisplay) timecodeDisplay.textContent = `${formatTime(time)} / ${formatTime(clipDuration)}`;
  if (timeScrubber) timeScrubber.value = String(time);
  const frame = Math.min(totalFrames, Math.round(time * fps));
  if (frameDisplay) frameDisplay.textContent = `F ${frame} / ${totalFrames}`;
}

function play() {
  if (!primaryAction) return;
  if (primaryAction.time >= clipDuration) seekToTime(0);
  isPlaying = true;
  if (playPauseBtn) playPauseBtn.textContent = "Pause";
  if (primaryAction) primaryAction.paused = false;
  if (!activePortalCharacter && videoElement.src) {
    videoElement.play().catch(() => {});
  }
}

function pause() {
  isPlaying = false;
  if (playPauseBtn) playPauseBtn.textContent = "Play";
  if (primaryAction) primaryAction.paused = true;
  if (videoElement) videoElement.pause();
}

function stop() {
  pause();
  seekToTime(0);
}

function seekToTime(time: number) {
  if (primaryAction) {
    primaryAction.time = time;
    mixer?.update(0);
  }
  if (!activePortalCharacter && videoElement.readyState >= HTMLMediaElement.HAVE_METADATA) {
    videoElement.currentTime = time;
  }
  updateTransportUI(time);
}

// 4. Video Ingest Handling
const SAMPLE_VIDEO_URL = "/var/motion-proof/sample_dance_30fps.mp4";

function updateVideoMetadata() {
  if (videoResolutionTag) {
    videoResolutionTag.textContent = `${videoElement.videoWidth} × ${videoElement.videoHeight} · ${videoElement.duration.toFixed(2)} s`;
  }
}

function setSourceVideo(url: string, label: string) {
  videoElement.onloadedmetadata = updateVideoMetadata;
  videoElement.onerror = () => {
    if (videoResolutionTag) videoResolutionTag.textContent = "Video unavailable";
  };
  if (videoResolutionTag) videoResolutionTag.textContent = "Loading video";
  videoElement.src = url;
  videoElement.load();
  selectedVideoName.textContent = label;
}

function handleVideoFile(file: File) {
  currentVideoFile = file;
  if (currentVideoUrl) URL.revokeObjectURL(currentVideoUrl);
  currentVideoUrl = URL.createObjectURL(file);
  setSourceVideo(currentVideoUrl, `${file.name} (${(file.size / (1024 * 1024)).toFixed(2)} MB)`);
}

function loadSampleDanceVideo() {
  currentVideoFile = null;
  if (currentVideoUrl) URL.revokeObjectURL(currentVideoUrl);
  currentVideoUrl = "";
  setSourceVideo(SAMPLE_VIDEO_URL, "sample_dance_30fps.mp4");
}

// 5. Setup Drag & Drop Video Viewport
function setupVideoDragAndDrop() {
  if (!footageViewportCard) return;

  footageViewportCard.addEventListener("dragover", (e) => {
    e.preventDefault();
    if (videoDropOverlay) videoDropOverlay.hidden = false;
  });

  footageViewportCard.addEventListener("dragleave", (e) => {
    e.preventDefault();
    if (videoDropOverlay) videoDropOverlay.hidden = true;
  });

  footageViewportCard.addEventListener("drop", (e) => {
    e.preventDefault();
    if (videoDropOverlay) videoDropOverlay.hidden = true;
    const file = e.dataTransfer?.files[0];
    if (file && file.type.startsWith("video/")) {
      handleVideoFile(file);
    }
  });

  browseVideoBtn?.addEventListener("click", () => videoFileInput?.click());
  useSampleVideoBtn?.addEventListener("click", loadSampleDanceVideo);

  videoFileInput?.addEventListener("change", () => {
    const file = videoFileInput.files?.[0];
    if (file) handleVideoFile(file);
  });
}

// 6. Genuine Extraction & Pipeline Execution
function resetPipelineStages() {
  [stage1, stage2, stage3, stage4].forEach((s) => {
    s?.classList.remove("active", "done");
  });
}

function setupExtractionPipeline() {
  extractMotionBtn?.addEventListener("click", async () => {
    extractMotionBtn.disabled = true;
    pipelineStageText.textContent = "Stage: Checking Motion2MixamoRig service (:8104)...";
    pipelineProgress.value = 5;
    setStageActive(stage1);

    const online = await checkServiceHealth();
    if (!online) {
      resetPipelineStages();
      pipelineProgress.value = 0;
      pipelineStageText.textContent =
        "Motion service offline (:8104) — start core-x/scripts/motion_service.py to extract motion.";
      extractMotionBtn.disabled = false;
      return;
    }

    try {
      const formData = new FormData();
      if (currentVideoFile) {
        formData.append("video", currentVideoFile, currentVideoFile.name);
      } else {
        const sample = await fetch(SAMPLE_VIDEO_URL);
        if (!sample.ok || !sample.headers.get("content-type")?.startsWith("video/")) {
          throw new Error("Dance sample video unavailable");
        }
        formData.append("video", await sample.blob(), "sample_dance_30fps.mp4");
      }
      formData.append("target_avatar", targetRigSelect.value || "brunette");
      formData.append("lock_feet", String(lockFeetToggle.checked));
      pipelineStageText.textContent = "Stage: 1. Ingesting Video & Checking Hardware...";
      pipelineProgress.value = 15;
      setStageActive(stage2);

      const res = await fetch(`${MOTION_SERVICE_URL}/v1/motion/extract`, {
        method: "POST",
        body: formData,
      });

      if (!res.ok) {
        let detail = "";
        try {
          const errJson = await res.json();
          detail = errJson?.detail || errJson?.error || "";
        } catch {
          detail = await res.text();
        }
        throw new Error(detail || `HTTP error ${res.status}`);
      }

      const initialData = await res.json();
      const jobId = initialData.job_id;

      // Poll real job status
      const pollInterval = setInterval(async () => {
        try {
          const pollRes = await fetch(`${MOTION_SERVICE_URL}/v1/motion/jobs/${jobId}`);
          if (!pollRes.ok) return;
          const job = await pollRes.json();

          const progressPct = Math.round((job.progress || 0.1) * 100);
          pipelineProgress.value = progressPct;
          pipelineStageText.textContent = `Stage: ${job.status_message || job.current_stage}`;

          if (job.progress > 0.25) setStageActive(stage2);
          if (job.progress > 0.55) setStageActive(stage3);
          if (job.progress > 0.8) setStageActive(stage4);

          if (job.status === "completed") {
            clearInterval(pollInterval);
            setAllStagesDone();
            pipelineStageText.textContent = "Stage: Complete · Extraction & Retargeting Ready";
            pipelineProgress.value = 100;
            extractMotionBtn.disabled = false;

            if (job.glb_url) {
              loadCharacterGLB(job.glb_url, { autoPlay: true });
            }
            setMotionDataUrl(job.motion_json_url || null);
            setReviewPacket(job);
            if (job.rigging_portal_library?.ok && riggingPortalSyncStatus) {
              riggingPortalSyncStatus.hidden = false;
              riggingPortalSyncStatus.textContent = `Registered in Rigging Portal: ${job.rigging_portal_library.motion_id} (${job.rigging_portal_library.pack_id})`;
            }
          } else if (job.status === "failed") {
            clearInterval(pollInterval);
            extractMotionBtn.disabled = false;
            pipelineStageText.textContent = `Failed: ${job.error || "Execution error"}`;
          }
        } catch (pollErr) {
          console.warn("Poll status notice:", pollErr);
        }
      }, 600);

    } catch (err: any) {
      resetPipelineStages();
      pipelineProgress.value = 0;
      extractMotionBtn.disabled = false;
      void checkServiceHealth();
      const message = err instanceof Error ? err.message : String(err);
      pipelineStageText.textContent = `Service error: ${message}`;
      console.warn("Extraction start unavailable:", message);
    }
  });
}

function setStageActive(activeEl: HTMLElement | null) {
  [stage1, stage2, stage3, stage4].forEach((s) => {
    s?.classList.remove("active");
  });
  activeEl?.classList.add("active");
}

function setAllStagesDone() {
  [stage1, stage2, stage3, stage4].forEach((s) => {
    s?.classList.remove("active");
    s?.classList.add("done");
  });
}

const portalCharacterMap = new Map<string, RiggingPortalCharacter>();

function selectPortalTarget(char: RiggingPortalCharacter) {
  portalCharacterMap.set(char.id, char);
  if (targetRigSelect) {
    let opt = Array.from(targetRigSelect.options).find((o) => o.value === char.id);
    if (!opt) {
      opt = document.createElement("option");
      opt.value = char.id;
      opt.textContent = `${char.displayName} (Rigging Portal · ${char.motionsCount}m)`;
      targetRigSelect.appendChild(opt);
    }
    targetRigSelect.value = char.id;
  }
  loadCharacterGLB(char.viewerUrl, { portalCharacter: char });
}

// 7. Rig Selection Change Handler + Rigging Portal Character Hydration
function setupRigSelection() {
  targetRigSelect?.addEventListener("change", () => {
    const selected = targetRigSelect.value;
    const portalChar = portalCharacterMap.get(selected);
    if (portalChar) {
      loadCharacterGLB(portalChar.viewerUrl, { portalCharacter: portalChar });
    } else if (selected === "drive_char_1319") {
      loadCharacterGLB("/motion-proof/drive_char_1319-neural-extracted.retarget.glb");
    } else if (selected === "brunette") {
      loadCharacterGLB("/motion-proof/brunette-neural-extracted.retarget.glb");
    } else {
      loadCharacterGLB("/motion-proof/m2mr-neural-extracted.retarget.glb");
    }
  });

  window.addEventListener(COREX_SELECT_CHARACTER_EVENT, (ev) => {
    const detail = (ev as CustomEvent<RiggingPortalCharacter>).detail;
    if (detail?.id) selectPortalTarget(detail);
  });

  void fetchRiggingPortalCharacters().then(({ characters }) => {
    const requestedId = new URLSearchParams(window.location.search).get("avatar");
    if (!targetRigSelect) return;
    if (characters.length > 0) {
      const group = document.createElement("optgroup");
      group.label = "Rigging Portal · Verified Armatures (MIA / ActionForge)";
      for (const c of characters) {
        portalCharacterMap.set(c.id, c);
        if (c.id === "drive_char_1319") continue;
        const opt = document.createElement("option");
        opt.value = c.id;
        opt.textContent = `${c.displayName} (${c.id} · ${c.motionsCount}m${c.retargetTargetId ? " · M2MR" : ""})`;
        group.appendChild(opt);
      }
      if (group.children.length > 0) targetRigSelect.appendChild(group);
    }

    if (characterLoadToken !== 0) return;
    const saved = readSelectedRiggingCharacter();
    const preferredId = requestedId || saved?.id;
    const preferred = preferredId && (portalCharacterMap.get(preferredId) || (saved?.id === preferredId ? saved : undefined));
    if (preferred) {
      selectPortalTarget(preferred);
    } else if (requestedId) {
      if (meshLoadStatusTag) meshLoadStatusTag.textContent = "Requested Portal rig unavailable";
      portalMotionStatus.textContent = "Choose another rig or open the Rigging Portal gallery.";
    } else {
      loadCharacterGLB(activeGlbUrl);
    }
  });
}

// 8. Transport Controls Setup
function setupTransportControls() {
  playPauseBtn?.addEventListener("click", () => {
    if (isPlaying) pause();
    else play();
  });

  stopBtn?.addEventListener("click", stop);

  timeScrubber?.addEventListener("input", () => {
    const val = parseFloat(timeScrubber.value);
    seekToTime(val);
  });

  loopCheckbox?.addEventListener("change", () => {
    updateLoop();
    if (videoElement) videoElement.loop = loopCheckbox.checked;
  });
}

// 9. Export Buttons Setup
function setupExportButtons() {
  downloadGlbBtn?.addEventListener("click", () => {
    const a = document.createElement("a");
    a.href = activeGlbUrl;
    a.download = activeGlbUrl.split("/").pop() || "character.retarget.glb";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  });

  downloadMotionJsonBtn?.addEventListener("click", () => {
    if (!activeMotionJsonUrl) return;
    const a = document.createElement("a");
    a.href = activeMotionJsonUrl;
    a.download = activeMotionJsonUrl.split("/").pop() || "motion.json";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  });

  exportReviewBtn?.addEventListener("click", () => {
    const blob = new Blob([reviewPacketJson.textContent || "{}"], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "mocap_review_packet.json";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  });

  publishRiggingPortalBtn?.addEventListener("click", async () => {
    publishRiggingPortalBtn.disabled = true;
    const origText = publishRiggingPortalBtn.textContent;
    publishRiggingPortalBtn.textContent = "Syncing to Rigging Portal Library...";
    try {
      const online = await checkServiceHealth();
      if (!online) {
        if (riggingPortalSyncStatus) {
          riggingPortalSyncStatus.hidden = false;
          riggingPortalSyncStatus.textContent =
            "Motion service offline (:8104) — start core-x/scripts/motion_service.py before syncing.";
        }
        return;
      }

      const formData = new FormData();
      const customStem = currentVideoFile
        ? currentVideoFile.name.replace(/\.[^.]+$/, "").toLowerCase().replace(/[^a-z0-9]+/g, "-")
        : "sample-dance";
      formData.append("motion_id", `m2mr-${customStem}`);
      formData.append(
        "label",
        currentVideoFile ? `${currentVideoFile.name} (M2MR)` : "Street Dance (M2MR Capture)",
      );
      const res = await fetch(`${MOTION_SERVICE_URL}/v1/motion/publish-rigging-portal`, {
        method: "POST",
        body: formData,
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.detail || data.error || `HTTP ${res.status}`);
      }
      if (riggingPortalSyncStatus) {
        riggingPortalSyncStatus.hidden = false;
        riggingPortalSyncStatus.textContent = `Registered in Rigging Portal: ${data.motion_id} at ${data.entry?.publicUrl || "/animation-library/fbx/"} (${data.pack_id})`;
      }
      setReviewPacket(data);
    } catch (err: any) {
      if (riggingPortalSyncStatus) {
        riggingPortalSyncStatus.hidden = false;
        riggingPortalSyncStatus.textContent = `Sync error: ${err.message}`;
      }
    } finally {
      publishRiggingPortalBtn.disabled = false;
      publishRiggingPortalBtn.textContent = origText;
    }
  });
}

function setMotionServiceBanner(online: boolean, deviceLabel = "MPS") {
  motionServiceStatus.textContent = online
    ? `Motion2MixamoRig online · ${deviceLabel}`
    : "Motion2MixamoRig offline · Portal playback available";
  motionServiceStatus.dataset.state = online ? "ready" : "warn";
}

// 10. Check Motion Service Health
async function checkServiceHealth(): Promise<boolean> {
  try {
    const res = await fetch(`${MOTION_SERVICE_URL}/health`, { cache: "no-store" });
    if (res.ok) {
      const data = await res.json();
      if (data?.status === "healthy" || data?.ok === true) {
        setMotionServiceBanner(true, String(data.device || "mps").toUpperCase());
        return true;
      }
    }
  } catch {
    // Handled via offline banner state below
  }
  setMotionServiceBanner(false);
  return false;
}

// Initialize Mocap Lab Workbench
void init3D().then(setupRigSelection).catch((error: unknown) => {
  rendererStatus.textContent = "Renderer unavailable";
  if (meshLoadStatusTag) meshLoadStatusTag.textContent = error instanceof Error ? error.message : String(error);
});
setupVideoDragAndDrop();
setupExtractionPipeline();
setupTransportControls();
setupExportButtons();
loadSampleDanceVideo();
checkServiceHealth();
