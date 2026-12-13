import type { TalkingHead } from "@met4citizen/talkinghead";
import { Quaternion, Vector3 } from "three";
import { safeRange, type Spec } from "./spec";

const features = {
  eyes: { expression: "Eye opening", morph: "eyeWide", label: "Eye width", key: "eye_width" },
  nose: { expression: "Nose wrinkle", morph: "noseSneer", label: "Bridge width", key: "nose_bridge_width" },
};
type Feature = keyof typeof features;

export function attachFaceControls(head: TalkingHead, getSpec: () => Spec, onShape: (key: string, value: number) => void) {
  const toolbar = document.querySelector<HTMLElement>("#avara-camera")!;
  const panel = document.querySelector<HTMLElement>("#avara-feature")!;
  const line = document.querySelector<SVGSVGElement>("#avara-leader")!;
  const live = panel.querySelector<HTMLInputElement>("#avara-expression")!;
  const shape = panel.querySelector<HTMLInputElement>("#avara-shape")!;
  const tabs = panel.querySelectorAll<HTMLButtonElement>("[data-feature]");
  const labels = Array.from(tabs, tab => {
    const feature = tab.dataset.feature as Feature;
    const group = line.querySelector<SVGGElement>(`[data-anchor="${feature}"]`)!;
    return { feature, tab, group, marker: group.querySelector("circle")!, path: group.querySelector("path")! };
  });
  const canvas: HTMLCanvasElement = head.renderer.domElement;
  const { camera, controls } = head;
  const events = new AbortController();
  const options = { signal: events.signal };

  let active: Feature | null = null;
  toolbar.hidden = false;

  function close() {
    active = null;
    panel.hidden = true;
    line.setAttribute("hidden", "");
  }

  function open(feature: Feature) {
    active = feature;
    panel.hidden = false;
    panel.dataset.active = feature;
    const field = features[feature];
    const spec = getSpec();
    const range = safeRange(spec.gender, field.key);
    const values = spec.face as Record<string, number> | undefined;
    for (const tab of tabs) tab.setAttribute("aria-pressed", String(tab.dataset.feature === feature));
    live.labels![0].querySelector("span")!.textContent = field.expression;
    live.valueAsNumber = Math.round((head.mtAvatar[field.morph + "Left"]?.fixed ?? 0) * 100);
    live.disabled = !["Left", "Right"].every(side => head.mtAvatar[field.morph + side]?.ms.length);
    shape.labels![0].querySelector("span")!.textContent = field.label;
    shape.disabled = !range;
    if (range) {
      shape.min = String(range.safeMin);
      shape.max = String(range.safeMax);
      shape.valueAsNumber = values?.[field.key] ?? 0;
    }
  }

  live.addEventListener("input", () => {
    if (!active) return;

    for (const side of ["Left", "Right"]) {
      head.setFixedValue(features[active].morph + side, live.valueAsNumber ? live.valueAsNumber / 100 : null);
    }
  }, options);
  shape.addEventListener("input", () => {
    if (active) onShape(features[active].key, shape.valueAsNumber);
  }, options);
  for (const tab of tabs) tab.addEventListener("click", () => open(tab.dataset.feature as Feature), options);
  panel.querySelector("#avara-close")!.addEventListener("click", close, options);
  document.addEventListener("keydown", event => { if (event.key === "Escape") close(); }, options);

  // The anchors move with the rig. Scale offsets by the avatar's eye spacing.
  const left = new Vector3(), right = new Vector3(), nose = new Vector3(), eyes = new Vector3();
  const orientation = new Quaternion();
  const project = (point: Vector3) => {
    point.project(camera);
    point.x = (1 + point.x) * canvas.clientWidth / 2;
    point.y = (1 - point.y) * canvas.clientHeight / 2;
  };
  function anchors() {
    head.objectLeftEye.getWorldPosition(left);
    head.objectRightEye.getWorldPosition(right);
    eyes.lerpVectors(left, right, .5);
    const scale = left.distanceTo(right);
    nose.set(0, -.49, .55).applyQuaternion(head.objectHead.getWorldQuaternion(orientation));
    nose.multiplyScalar(scale).add(eyes);
    for (const point of [left, right, eyes, nose]) project(point);
  }

  function hit(event: PointerEvent) {
    anchors();
    const x = event.offsetX, y = event.offsetY;
    const radius = Math.max(12, Math.hypot(left.x - right.x, left.y - right.y) * .55);
    const distance = (point: Vector3) => Math.hypot(point.x - x, point.y - y);
    const eyeDistance = Math.min(distance(left), distance(right), distance(eyes));
    if (distance(nose) < Math.min(radius, eyeDistance)) return "nose";
    if (eyeDistance <= radius) return "eyes";
    return null;
  }
  canvas.addEventListener("pointermove", event => {
    if (event.buttons || event.pointerType === "touch") return;
    const feature = hit(event);
    if (feature && feature !== active) open(feature);
  }, options);
  canvas.addEventListener("pointerdown", event => {
    const feature = hit(event);
    if (feature) open(feature);
    else close();
  }, options);

  toolbar.addEventListener("click", event => {
    const button = (event.target as Element).closest("button");
    if (!button) return;
    if (button.dataset.view) {
      const compact = canvas.clientWidth < 570;
      const offset = compact && button.dataset.view === "head" ? { cameraDistance: 1.1, cameraY: .85 } : {};
      head.setView(button.dataset.view, offset);
      if (button.dataset.view === "head") open("eyes");
      else close();
    } else {
      head.cameraClock = null;
      const distance = controls.getDistance() * Number(button.dataset.zoom);
      camera.position.sub(controls.target).setLength(Math.max(controls.minDistance, Math.min(controls.maxDistance, distance))).add(controls.target);
      controls.update();
    }
  }, options);

  const update = head.opt.update;
  head.opt.update = (dt: number) => {
    update?.(dt);
    if (!active) return;
    const field = features[active];
    if (document.activeElement !== live) live.valueAsNumber = Math.round((head.mtAvatar[field.morph + "Left"]?.fixed ?? 0) * 100);
    if (document.activeElement !== shape) shape.valueAsNumber = (getSpec().face as Record<string, number>)?.[field.key] ?? 0;
    anchors();
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    const compact = width < 570 || height < 460;
    panel.classList.toggle("is-compact", compact);
    line.removeAttribute("hidden");
    for (const { feature, tab, group, marker, path } of labels) {
      const anchor = feature === "eyes" ? left : nose;
      const offscreen = anchor.x < 0 || anchor.x > width || anchor.y < 0 || anchor.y > height || anchor.z > 1;
      group.toggleAttribute("hidden", offscreen || (compact && feature !== active));
      const x = panel.offsetLeft + tab.offsetLeft;
      const y = panel.offsetTop + tab.offsetTop;
      marker.setAttribute("cx", String(anchor.x));
      marker.setAttribute("cy", String(anchor.y));
      path.setAttribute("d", `M${anchor.x} ${anchor.y} L${compact ? x + 24 : x - 10} ${compact ? y - 10 : y + 10}`);
    }
  };
  return () => {
    close();
    toolbar.hidden = true;
    events.abort();
    head.opt.update = update;
  };
}
