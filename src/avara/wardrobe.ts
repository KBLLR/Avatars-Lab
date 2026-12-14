import { CanvasTexture, Mesh, MeshStandardMaterial, SRGBColorSpace, Vector4 } from "three";
import type { TalkingHead } from "@met4citizen/talkinghead";

type Layer = { image: Blob; name: string; tile: boolean; size: number; height: number; offset: number; opacity: number };
type Look = Record<string, Layer>;

export function garmentKind(name: string) {
  const part = name.replace(/^Armature_/i, "");
  if (/hair|brow|lash|^skin(?:_|$)|eyes?|teeth|tongue|body|nail/i.test(part)) return;
  if (/shoe|sneaker|boot|heel|sandal|loafer|footwear|trainer/i.test(part)) return "footwear";
  if (/jeans|pants|trouser|chinos|skirt|shorts|leggings|bottom/i.test(part)) return "trousers";
  if (/shirt|sweater|dress|top|hood|jacket|blouse|coat|pullover|vest|polo|suit|jersey|cardigan|_female$|_male$/i.test(part)) return "outfit";
}

export function acceptsArtwork(file: Blob) {
  return ["image/png", "image/jpeg", "image/webp"].includes(file.type) && file.size > 0 && file.size <= 8 * 1024 * 1024;
}

// Use rest coordinates before skinning. The print deforms with the shirt and
// stays on its front as the camera or the human turns. Use triplanar
// fabric mapping because HG may rotate and scale each garment UV island.
function surface(material: MeshStandardMaterial, map: CanvasTexture) {
  const prior = material.onBeforeCompile, priorKey = material.customProgramCacheKey;
  const key = priorKey.call(material);
  const box = new Vector4(), options = new Vector4();
  material.customProgramCacheKey = () => key + ":avara-fabric-v1";
  material.onBeforeCompile = function(shader, renderer) {
    prior.call(this, shader, renderer);
    Object.assign(shader.uniforms, { avaraMap: { value: map }, avaraBox: { value: box }, avaraStyle: { value: options } });
    const varyings = "varying vec3 avaraRest; varying vec3 avaraNormal;\n";
    shader.vertexShader = varyings + shader.vertexShader.replace("#include <begin_vertex>",
      "#include <begin_vertex>\n avaraRest = position; avaraNormal = normal;");
    shader.fragmentShader = varyings + "uniform sampler2D avaraMap; uniform vec4 avaraBox, avaraStyle;\n" +
      shader.fragmentShader.replace("#include <map_fragment>", `
        #include <map_fragment>
        vec2 p = (avaraRest.xy - avaraBox.xy) / avaraBox.zw + 0.5;
        bool fabric = avaraStyle.y > 0.;
        vec4 ink;
        if (fabric) {
          vec3 weight = pow(abs(normalize(avaraNormal)), vec3(6.));
          weight /= max(dot(weight, vec3(1.)), 0.0001);
          vec2 side = (avaraRest.zy - avaraBox.xy) / avaraBox.zw + 0.5;
          vec2 top = (avaraRest.xz - avaraBox.xy) / avaraBox.zw + 0.5;
          if (avaraNormal.z < 0.) p.x = 1. - p.x;
          ink = weight.x * textureGrad(avaraMap, fract(side), dFdx(side), dFdy(side))
              + weight.y * textureGrad(avaraMap, fract(top), dFdx(top), dFdy(top))
              + weight.z * textureGrad(avaraMap, fract(p), dFdx(p), dFdy(p));
        } else {
          ink = texture2D(avaraMap, p);
        }
        if (fabric || (avaraRest.z > avaraStyle.z && all(greaterThanEqual(p,vec2(0.))) && all(lessThanEqual(p,vec2(1.)))))
          diffuseColor.rgb = mix(diffuseColor.rgb, ink.rgb, ink.a * avaraStyle.x);`);
  };
  material.needsUpdate = true;
  return {
    box, options, aspect: map.image.width / map.image.height,
    dispose() {
      material.onBeforeCompile = prior;
      material.customProgramCacheKey = priorKey;
      material.needsUpdate = true;
      map.dispose();
    },
  };
}

async function storage(id: string, value?: Look): Promise<Look> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open("avara-wardrobe", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("looks");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  try {
    return await new Promise<Look>((resolve, reject) => {
      const tx = db.transaction("looks", value ? "readwrite" : "readonly");
      const store = tx.objectStore("looks");
      const req = value ? Object.keys(value).length ? store.put(value, id) : store.delete(id) : store.get(id);
      tx.oncomplete = () => resolve(value ?? req.result ?? {});
      tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}

async function texture(blob: Blob) {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 2048 / Math.max(img.width, img.height));
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
    const map = new CanvasTexture(canvas);
    map.colorSpace = SRGBColorSpace;
    return map;
  } finally { URL.revokeObjectURL(url); }
}

export function wardrobe(head: TalkingHead, id: string, events: AbortSignal) {
  const panel = document.querySelector<HTMLElement>("#avara-print")!;
  const select = panel.querySelector("select")!, note = panel.querySelector("output")!;
  const upload = panel.querySelector<HTMLInputElement>("[type=file]")!;
  const adjust = panel.querySelector<HTMLElement>("[data-adjust]")!;
  const inputs = Array.from(adjust.querySelectorAll("input"));
  const parts = new Map<string, { material: MeshStandardMaterial; y: number; length: number; depth: number }>();
  const layers: Look = Object.create(null);
  const unsaved = new Set<string>();
  const paints = new Map<string, ReturnType<typeof surface>>();
  const versions = new Map<string, number>();
  head.armature.traverse((mesh: Mesh) => {
    for (const mat of [mesh.material].flat()) {
      if (!(mat instanceof MeshStandardMaterial) || !garmentKind(mat.name) || !mesh.geometry.attributes.normal) continue;
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      const { min, max } = mesh.geometry.boundingBox!;
      parts.set(mat.name, { material: mat, y: min.y, length: max.y - min.y, depth: (max.z + min.z) / 2 });
    }
  });
  select.replaceChildren(...Array.from(parts.keys(), k => new Option(k.replace(/^Armature_|_(Fe)?Male$/gi, "").replaceAll("_", " "), k)));
  function update(key: string) {
    const paint = paints.get(key), layer = layers[key], part = parts.get(key);
    if (!paint || !layer || !part) return;
    paint.box.set(layer.offset / 100, part.y + part.length * layer.height / 100, layer.size / 100, layer.size / 100 / paint.aspect);
    paint.options.set(layer.opacity / 100, Number(layer.tile), part.depth, 0);
  }
  function draw() {
    const layer = layers[select.value];
    adjust.hidden = !layer;
    note.textContent = layer ? layer.name + (unsaved.has(select.value) ? " · Unsaved" : "") : "PNG, JPEG or WebP · Up to 8 MB";
    if (!layer) return;
    for (const input of inputs) {
      if (input.name === "tile") input.checked = layer.tile;
      else input.value = String(layer[input.name]);
    }
  }
  async function apply(key: string, layer: Layer) {
    const part = parts.get(key);
    if (!part || events.aborted) return;
    const version = (versions.get(key) ?? 0) + 1;
    versions.set(key, version);
    try {
      const map = await texture(layer.image);
      if (events.aborted || version !== versions.get(key)) { map.dispose(); return; }
      paints.get(key)?.dispose();
      const paint = surface(part.material, map);
      paints.set(key, paint);
      layers[key] = layer;
      update(key);
      if (key === select.value) draw();
    } catch { if (!events.aborted) note.textContent = "Could not read the image."; }
  }
  const opts = { signal: events };
  const button = (action: string) => panel.querySelector<HTMLButtonElement>('[data-print="' + action + '"]')!;
  const add = (key: string, image: Blob, name: string) => {
    unsaved.add(key);
    return apply(key, { image, name, size: 23, height: 74, offset: 0, opacity: 100, tile: garmentKind(key) !== "outfit" });
  };
  select.addEventListener("change", draw, opts);
  button("oink").addEventListener("click", async () => {
    const key = select.value;
    try {
      const response = await fetch("/api/avara/graphics/oink.svg", opts);
      if (!response.ok) throw new Error();
      await add(key, await response.blob(), "OINK");
    } catch { if (!events.aborted) note.textContent = "OINK unavailable locally. Choose an image."; }
  }, opts);
  button("upload").addEventListener("click", () => upload.click(), opts);
  upload.addEventListener("change", () => {
    const file = upload.files?.[0];
    upload.value = "";
    if (!file) return;
    if (!acceptsArtwork(file)) { note.textContent = "Use PNG, JPEG or WebP up to 8 MB."; return; }
    void add(select.value, file, file.name);
  }, opts);
  for (const input of inputs) input.addEventListener("input", () => {
    const layer = layers[select.value];
    if (!layer) return;
    unsaved.add(select.value);
    if (input.name === "tile") { layer.tile = input.checked; draw(); }
    else layer[input.name] = input.valueAsNumber;
    update(select.value);
    note.textContent = layer.name + " · Unsaved";
  }, opts);
  button("clear").addEventListener("click", () => {
    const key = select.value;
    versions.set(key, (versions.get(key) ?? 0) + 1);
    paints.get(key)?.dispose();
    paints.delete(key);
    delete layers[key];
    draw();
    note.textContent = "Removed · Save to keep this change.";
  }, opts);
  button("save").addEventListener("click", async () => {
    try {
      await storage(id, layers);
      unsaved.clear();
      if (!events.aborted) note.textContent = "Saved for this human in this browser.";
    } catch { if (!events.aborted) note.textContent = "Storage unavailable. Preview only."; }
  }, opts);
  events.addEventListener("abort", () => paints.forEach(p => p.dispose()), { once: true });
  void storage(id).then(look => {
    for (const [key, layer] of Object.entries(look)) if (!versions.has(key)) void apply(key, layer);
  }).catch(() => { if (!events.aborted) note.textContent = "Local storage unavailable."; });
  return (key: string) => {
    panel.hidden = !parts.size || !["outfit", "trousers", "footwear"].includes(key);
    if (panel.hidden) return;
    select.value = Array.from(parts.keys()).find(k => garmentKind(k) === key) ?? select.options[0].value;
    draw();
  };
}

export const forgetWardrobe = (id: string) => storage(id, {});

// Older GLBs have no brow geometry. Project a strand preview in bind space,
// anchored to EyesInner rather than the camera. The skin's morphs move it.
export function browPreview(head: TalkingHead, events: AbortSignal) {
  let skin: MeshStandardMaterial | undefined, eyes: Mesh | undefined;
  const caps: Mesh[] = [];
  head.armature.traverse((mesh: Mesh) => {
    if (!mesh.isMesh) return;
    if (/Haircap_Brows/i.test(mesh.name)) caps.push(mesh);
    for (const mat of [mesh.material].flat()) {
      if (!(mat instanceof MeshStandardMaterial)) continue;
      if (/_Skin$/i.test(mat.name)) skin = mat;
      if (/EyesInner/i.test(mat.name)) eyes = mesh;
    }
  });
  const panel = document.querySelector<HTMLElement>("#avara-brows")!;
  const live = panel.querySelector<HTMLElement>("[data-brow-preview]")!;
  live.hidden = !skin || !eyes;
  if (!skin || !eyes) return;
  if (!eyes.geometry.boundingBox) eyes.geometry.computeBoundingBox();
  const { min, max } = eyes.geometry.boundingBox!;
  const span = max.x - min.x;
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 256;
  const ctx = canvas.getContext("2d")!;
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  const paint = surface(skin, map);
  const fields = live.querySelectorAll("input");
  const original = caps.map(o => o.visible);
  const restore = () => caps.forEach((cap, i) => { cap.visible = original[i]; });
  function draw() {
    const [color, thickness, arch, lift, density] = fields;
    const weight = density.valueAsNumber / 100;
    if (weight) caps.forEach(o => { o.visible = false; });
    else restore();
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = color.value;
    ctx.lineCap = "round";
    for (const side of [-1, 1]) {
      for (let i = 0; i < 520; i++) {
        const t = i / 520, length = 1 - t * t;
        const spread = thickness.valueAsNumber * length;
        const x = 512 + side * (99 + 336 * t + 9 * Math.sin(i * i));
        const y = 160 - arch.valueAsNumber * Math.sin(t * t * 3.14) + 32 * t ** 5;
        const strand = spread * (.5 + .48 * Math.sin(i * 42.7 + i * i * .29));
        ctx.lineWidth = 1.7 + length;
        ctx.globalAlpha = .23 + .28 * length;
        ctx.beginPath();
        ctx.moveTo(x, y + strand);
        ctx.quadraticCurveTo(x + side * 16, y + strand - 32 * length,
          x + side * (21 + 35 * t), y + strand - spread + (t > .72 ? 14 : 0));
        ctx.stroke();
      }
    }
    map.needsUpdate = true;
    paint.box.set((min.x + max.x) / 2, (min.y + max.y) / 2 + lift.valueAsNumber / 1000, span * 1.34, span * .335);
    paint.options.set(weight, 0, min.z, 1);
  }
  for (const field of fields) {
    field.value = field.defaultValue;
    field.addEventListener("input", () => {
      const density = fields[fields.length - 1];
      if (field !== density && !density.valueAsNumber) density.value = "85";
      draw();
    }, { signal: events });
  }
  live.querySelector("button")!.addEventListener("click", () => {
    for (const field of fields) field.value = field.defaultValue;
    draw();
  }, { signal: events });
  draw();
  events.addEventListener("abort", () => { restore(); paint.dispose(); }, { once: true });
}
