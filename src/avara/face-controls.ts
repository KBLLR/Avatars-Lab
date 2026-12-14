import type { TalkingHead } from "@met4citizen/talkinghead";
import { Quaternion, Vector3 } from "three";
import { previewLashes } from "./eyes";
import { morphTargets } from "./live";
import { safeRange, type Spec } from "./spec";
import type { studio } from "./studio";
import { browPreview, wardrobe } from "./wardrobe";

const features = {
  eyes: ["Eye opening", "eyeWide", "Eye width", "eye_width", "eye_tilt", "eyelid_rotation"],
  brows: ["Brow raise", "browInnerUp", "Brow height", "browridge_loc_vertical", "browridge_center_size"],
  nose: ["Nose wrinkle", "noseSneer", "Bridge width", "nose_bridge_width", "nose_tip_size", "nose_angle", "nose_nostril_flare"],
  cheeks: ["Cheek lift", "cheekSquint", "Fullness", "cheek_fullness", "cheek_zygomatic_bone"],
  mouth: ["Smile", "mouthSmile", "Lip width", "lip_width", "lip_height", "lip_cupid_bow"],
  jaw: ["Jaw opening", "jawOpen", "Jaw width", "jaw_width", "chin_height", "chin_width", "chin_dimple"],
};
const libraries = {
  hair: "hair.head.style", beard: "hair.faceHair.style", outfit: "clothing.outfit.item",
  trousers: "clothing.outfit.item", footwear: "clothing.footwear.item", patterns: "clothing.outfit.pattern",
};
const names = {
  hair: "Hairstyles", brows: "Eyebrows", eyes: "Eyes", nose: "Nose", cheeks: "Cheeks",
  mouth: "Mouth", jaw: "Jaw & chin", beard: "Facial hair", outfit: "Outfits",
  trousers: "Bottoms · outfits", patterns: "Fabric patterns", footwear: "Shoes",
};
type Feature = keyof typeof names;
const regions = Object.keys(names) as Feature[];

export function attachFaceControls(head: TalkingHead, getSpec: () => Spec, editor: ReturnType<typeof studio>, id: string) {
  const toolbar = document.querySelector<HTMLElement>("#avara-camera")!;
  const inspect = toolbar.querySelector("#avara-inspect")!;
  const panel = document.querySelector<HTMLElement>("#avara-feature")!;
  const body = panel.querySelector<HTMLElement>(".avara-feature__body")!;
  const line = document.querySelector<SVGSVGElement>("#avara-leader")!;
  const group = line.querySelector("g")!, marker = line.querySelector("circle")!, path = line.querySelector("path")!;
  const live = panel.querySelector<HTMLInputElement>("#avara-expression")!;
  const shape = panel.querySelector<HTMLInputElement>("#avara-shape")!;
  const iris = panel.querySelector<HTMLInputElement>("#avara-iris")!;
  const region = panel.querySelector<HTMLSelectElement>("#avara-region")!;
  const tabs = panel.querySelector<HTMLElement>("#avara-regions")!;
  const canvas: HTMLCanvasElement = head.renderer.domElement;
  const { camera, controls } = head;
  const events = new AbortController();
  const options = { signal: events.signal };
  const lashPanel = panel.querySelector<HTMLElement>("#avara-lashes")!;
  const lashes = previewLashes(head.armature, events.signal);
  const opacity = lashPanel.querySelector<HTMLInputElement>("input[type=range]")!;
  const add = lashPanel.querySelector<HTMLInputElement>("#avara-add-lashes")!;
  opacity.parentElement!.hidden = !lashes.available;
  add.parentElement!.hidden = lashes.available || add.disabled;
  lashPanel.querySelector("p")!.textContent = lashes.available ? "Preview only" :
    add.disabled ? "This human has no lashes or editable recipe." :
    "Rebuild as new keeps the original and adds lashes to the copy.";
  opacity.value = opacity.defaultValue;
  const applyOpacity = () => lashes.setOpacity(opacity.valueAsNumber / 100);
  applyOpacity();
  opacity.addEventListener("input", applyOpacity, options);
  const print = wardrobe(head, id, events.signal);
  browPreview(head, events.signal);
  const browSet = panel.querySelector<HTMLElement>("#avara-brow-set")!;
  browSet.replaceChildren();
  editor.browStyles(browSet);
  const available = regions.filter(key => key !== "beard" || getSpec().gender === "male");
  region.replaceChildren(...available.map(key => new Option(names[key], key)));
  let active: Feature | null = null;
  let hover = 0;
  let pending: Feature | null = null;
  let targets: string[] = [];
  toolbar.hidden = false;

  function close() {
    pending = null;
    clearTimeout(hover);
    active = null;
    panel.hidden = true;
    line.setAttribute("hidden", "");
    inspect.setAttribute("aria-expanded", "false");
    editor.floating();
  }

  function configure(input: HTMLInputElement, key: string) {
    const range = safeRange(getSpec().gender, key);
    input.disabled = !range;
    if (!range) return;
    input.dataset.shape = key;
    input.min = String(range.safeMin);
    input.max = String(range.safeMax);
    input.valueAsNumber = (getSpec().face as Record<string, number>)?.[key] ?? 0;
    input.oninput = () => editor.edit("face." + key, input.valueAsNumber, "Face proportions · Next build");
  }

  function open(feature: Feature) {
    pending = null;
    clearTimeout(hover);
    if (!available.includes(feature)) return;
    active = feature;
    panel.hidden = false;
    inspect.setAttribute("aria-expanded", "true");
    panel.dataset.active = region.value = feature;
    // Do not display or identify the old joint as the newly selected region
    // while waiting for TalkingHead's next animation update.
    line.setAttribute("hidden", "");
    delete group.dataset.anchor;
    const field = features[feature as keyof typeof features];
    const wardrobeTabs: Feature[] = ["outfit", "patterns", "footwear"];
    const faceTabs: Feature[] = ["eyes", "brows", "nose"];
    const links: Feature[] = field ? faceTabs : ["hair", "beard"].includes(feature) ? ["hair", "beard"] : wardrobeTabs;
    tabs.replaceChildren(...links.filter(key => available.includes(key)).map(key => {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.feature = key;
      button.textContent = key === "patterns" ? "Fabric" : key === "beard" ? "Beard" : names[key];
      button.setAttribute("aria-pressed", String(key === feature));
      button.onclick = () => open(key);
      return button;
    }));
    live.parentElement!.hidden = !field;
    lashPanel.hidden = iris.parentElement!.hidden = feature !== "eyes";
    iris.value = document.querySelector<HTMLInputElement>("#studio-iris")!.value;
    panel.querySelector<HTMLElement>("#avara-brows")!.hidden = feature !== "brows";
    editor.floating(libraries[feature as keyof typeof libraries]);
    print(feature);
    if (field) {
      const [expression, morph, label, key, ...extra] = field;
      targets = morphTargets(head, morph);
      live.labels![0].querySelector("span")!.textContent = expression;
      live.disabled = !targets.length;
      live.valueAsNumber = Math.round((head.mtAvatar[targets[0]]?.fixed ?? 0) * 100);
      shape.labels![0].querySelector("span")!.textContent = label;
      configure(shape, key);
      const more = panel.querySelector("#avara-extra")!;
      more.replaceChildren();
      for (const k of extra) {
        const row = document.createElement("label"), input = document.createElement("input");
        row.textContent = k.replaceAll("_", " ").replace(/^./, c => c.toUpperCase());
        input.type = "range";
        input.step = ".05";
        configure(input, k);
        row.append(input);
        more.append(row);
      }
    }
    body.scrollTop = 0;
  }

  live.addEventListener("input", () => {
    for (const target of targets) head.setFixedValue(target, live.valueAsNumber ? live.valueAsNumber / 100 : null);
  }, options);
  iris.addEventListener("input", () => editor.edit("eyes.irisColor", iris.value, "Iris colour · Next build"), options);
  region.addEventListener("change", () => open(region.value as Feature), options);
  panel.querySelector("#avara-close")!.addEventListener("click", close, options);
  document.addEventListener("keydown", event => { if (event.key === "Escape") close(); }, options);

  // Local face offsets are fractions of the interocular distance. Body handles
  // follow the animated Mixamo joints, never a fixed rectangle on the screen.
  const local = {
    hair: [0, 1.28, .1], brows: [.5, .34, .27], eyes: [.5, 0, .22], nose: [0, -.49, .55],
    cheeks: [.72, -.51, .22], mouth: [0, -.99, .42], jaw: [0, -1.42, .29], beard: [.65, -1.1, .2],
  };
  const left = new Vector3(), right = new Vector3(), center = new Vector3();
  const orientation = new Quaternion();
  const points = new Map<Feature, Vector3[]>();
  for (const [key, [x, y, z]] of Object.entries(local)) {
    points.set(key as Feature, (x ? [x, -x] : [0]).map(() => new Vector3()));
  }
  const bones = (keys: string[]) => keys.map(k => head.armature.getObjectByName(k)).filter(Boolean);
  const bodyParts = [
    ["outfit", bones(["Spine2", "Spine1", "Spine", "LeftShoulder", "RightShoulder"])],
    ["trousers", bones(["Hips", "LeftUpLeg", "RightUpLeg", "LeftLeg", "RightLeg"])],
    ["footwear", bones(["LeftFoot", "RightFoot", "LeftToeBase", "RightToeBase"])],
  ] as const;
  for (const [key, joints] of bodyParts) points.set(key, joints.map(() => new Vector3()));
  points.set("patterns", points.get("outfit")!);
  const project = (point: Vector3) => {
    point.project(camera);
    point.x = (1 + point.x) * canvas.clientWidth / 2;
    point.y = (1 - point.y) * canvas.clientHeight / 2;
  };
  function anchors() {
    head.objectLeftEye.getWorldPosition(left);
    head.objectRightEye.getWorldPosition(right);
    center.lerpVectors(left, right, .5);
    const scale = left.distanceTo(right);
    head.objectHead.getWorldQuaternion(orientation);
    for (const [key, [x, y, z]] of Object.entries(local)) {
      points.get(key as Feature)!.forEach((point, i) => {
        point.set(i ? -x : x, y, z).applyQuaternion(orientation).multiplyScalar(scale).add(center);
        project(point);
      });
    }
    for (const [key, joints] of bodyParts) joints.forEach((joint, i) => {
      const point = points.get(key)![i];
      joint.getWorldPosition(point);
      project(point);
    });
    project(left); project(right);
  }

  // Cover long gaps between joints on the legs, including the upper thigh.
  const legSegments = ["Left", "Right"].flatMap(side => {
    const [hip, knee, ankle] = ["UpLeg", "Leg", "Foot"].map(name => head.armature.getObjectByName(side + name));
    return [[hip, knee], [knee, ankle]].filter(pair => pair.every(Boolean));
  });
  const start = new Vector3(), end = new Vector3();
  let side = 0;
  function hit(event: PointerEvent) {
    anchors();
    const scale = Math.max(6, Math.hypot(left.x - right.x, left.y - right.y));
    let closest: Feature | null = null, distance = Infinity, index = 0;
    for (const key of available) {
      if (key === "patterns") continue;
      const radius = scale * (key === "outfit" ? 2.45 : key === "trousers" ? 1.95 :
        key === "footwear" ? 1.3 : key === "hair" ? 1.15 : .56);
      points.get(key)?.forEach((p, i) => {
        const d = Math.hypot(p.x - event.offsetX, p.y - event.offsetY);
        if (d < distance && d <= radius && Math.abs(p.z) <= 1) {
          closest = key; distance = d; index = i;
        }
      });
    }
    if (!closest) for (const [from, to] of legSegments) {
      project(from.getWorldPosition(start));
      project(to.getWorldPosition(end));
      const dx = end.x - start.x, dy = end.y - start.y;
      const t = ((event.offsetX - start.x) * dx + (event.offsetY - start.y) * dy) / (dx * dx + dy * dy);
      if (t > 0 && t < 1 && Math.hypot(start.x + t * dx - event.offsetX, start.y + t * dy - event.offsetY) < scale * 1.4)
        return "trousers";
    }
    if (closest) side = index;
    return closest;
  }
  // Dwell avoids switching from nose to cheeks while moving onto the panel.
  canvas.addEventListener("pointermove", event => {
    const feature = event.buttons || event.pointerType === "touch" ? null : hit(event);
    if (feature === pending) return;
    clearTimeout(hover);
    pending = feature;
    if (feature && feature !== active) hover = window.setTimeout(() => open(feature), 110);
  }, options);
  canvas.addEventListener("pointerleave", () => { pending = null; clearTimeout(hover); }, options);
  canvas.addEventListener("pointerdown", event => {
    const feature = hit(event);
    if (feature) open(feature);
    else close();
  }, options);

  toolbar.addEventListener("click", event => {
    const button = (event.target as Element).closest("button");
    if (!button) return;
    if (button === inspect) { if (active) close(); else open("outfit"); return; }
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
    if (!live.parentElement!.hidden && document.activeElement !== live) {
      const current = Math.round((head.mtAvatar[targets[0]]?.fixed ?? 0) * 100);
      if (live.valueAsNumber !== current) live.valueAsNumber = current;
    }
    anchors();
    const width = canvas.clientWidth, height = canvas.clientHeight;
    const compact = width < 600 || height < 400;
    panel.classList.toggle("is-compact", compact);
    const anchorsForFeature = points.get(active)!;
    // Take the leader off the chest print and onto the shoulder.
    const anchor = active === "outfit" && anchorsForFeature[3] ? anchorsForFeature[3] :
      anchorsForFeature[side] ?? anchorsForFeature[0];
    const offscreen = !anchor || anchor.x < 0 || anchor.x > width || anchor.y < 0 || anchor.y > height || Math.abs(anchor.z) > 1;
    line.toggleAttribute("hidden", offscreen);
    if (offscreen) return;
    if (group.dataset.anchor !== active) group.dataset.anchor = active;
    marker.setAttribute("cx", String(anchor.x));
    marker.setAttribute("cy", String(anchor.y));
    const x = panel.offsetLeft, y = panel.offsetTop;
    path.setAttribute("d", `M${anchor.x} ${anchor.y} L${compact ? x + 24 : x - 6} ${compact ? y - 6 : y + 22}`);
  };
  return () => {
    close();
    toolbar.hidden = true;
    events.abort();
    head.opt.update = update;
  };
}
