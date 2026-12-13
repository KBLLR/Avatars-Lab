import type { TalkingHead } from "@met4citizen/talkinghead";
import { Color, Mesh, MeshStandardMaterial, Source } from "three";

// HG's baked EyesInner UVs place the pupil at the centre, with an iris radius
// of ~11% of the texture width. Feather inside that boundary, never tint whites.
export function irisWeight(radius: number) {
  return Math.max(0, Math.min(1, (radius - .044) / .009, (.109 - radius) / .012));
}

export function previewIris(head: TalkingHead) {
  const materials = new Set<MeshStandardMaterial>();
  head.armature.traverse((object: Mesh) => {
    for (const mat of [object.material].flat()) {
      if (mat instanceof MeshStandardMaterial && mat.map?.image && /EyesInner/i.test(mat.name)) materials.add(mat);
    }
  });
  const targets = [...materials].map(material => {
    const original = material.map!;
    const canvas = document.createElement("canvas");
    const image = original.image as ImageBitmap;
    const { width, height } = image;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(image, 0, 0);
    const x = Math.floor(width * .39), y = Math.floor(height * .39);
    const pixels = ctx.getImageData(x, y, width - x * 2, height - y * 2);
    const src = pixels.data.slice();
    const weights = new Float32Array(src.length / 4);
    for (let i = 0; i < weights.length; i++) {
      const u = (x + i % pixels.width + .5) / width;
      const v = (y + Math.floor(i / pixels.width) + .5) / height;
      weights[i] = irisWeight(Math.hypot(u - .5, v - .5));
    }
    const map = original.clone();
    map.source = new Source(canvas);
    return {
      update(hex: string | undefined) {
        if (!hex) { material.map = original; return; }
        const rgb = new Color(hex).convertLinearToSRGB().toArray();
        for (let i = 0; i < weights.length; i++) {
          const j = i * 4;
          const light = (.3 * src[j] + .59 * src[j + 1] + .11 * src[j + 2]) / 115;
          for (let k = 0; k < 3; k++) {
            pixels.data[j + k] = src[j + k] + weights[i] * (rgb[k] * 255 * light - src[j + k]);
          }
        }
        ctx.putImageData(pixels, x, y);
        map.needsUpdate = true;
        material.map = map;
      },
      dispose() { material.map = original; map.dispose(); },
    };
  });
  return {
    available: targets.length > 0,
    update: (hex?: string) => targets.forEach(target => target.update(hex)),
    dispose: () => targets.forEach(target => target.dispose()),
  };
}

export const liveGroups = {
  "Eyes & brows": ["eyeWide", "eyeBlink", "eyeSquint", "browInnerUp", "browOuterUp", "browDown",
    "eyeLookUp", "eyeLookDown", "eyeLookIn", "eyeLookOut"],
  "Cheeks & jaw": ["noseSneer", "cheekPuff", "cheekSquint", "jawOpen", "jawForward", "jawLeft", "jawRight"],
  "Mouth": ["mouthSmile", "mouthFrown", "mouthDimple", "mouthStretch", "mouthClose", "mouthPucker", "mouthFunnel",
    "mouthPress", "mouthRollLower", "mouthRollUpper", "mouthShrugLower", "mouthShrugUpper",
    "mouthLowerDown", "mouthUpperUp", "mouthLeft", "mouthRight"],
};

export function morphTargets(head: TalkingHead, name: string) {
  const pair = [name + "Left", name + "Right"].filter(key => head.mtAvatar[key]?.ms.length);
  return pair.length ? pair : head.mtAvatar[name]?.ms.length ? [name] : [];
}

// Per-material look development. Preserve the baked maps and restore exact values
// when leaving the preview. Cloth socket colours belong to the separate HG recipe.
export function previewMaterials(head: TalkingHead) {
  const materials = new Set<MeshStandardMaterial>();
  head.armature.traverse((object: Mesh) => {
    for (const mat of [object.material].flat()) {
      if (mat instanceof MeshStandardMaterial && mat.name && !/eye|teeth|tongue/i.test(mat.name)) materials.add(mat);
    }
  });
  return [...materials].map(material => {
    const color = material.color.clone(), roughness = material.roughness;
    const values = { tint: "#" + color.getHexString(), strength: 1, roughness };
    return {
      name: material.name.replace(/^Armature_/, "").replace(/_(Male|Female)$/i, "").replaceAll("_", " "),
      values,
      update() {
        material.color.set(values.tint).multiplyScalar(values.strength);
        material.roughness = values.roughness;
      },
      reset() {
        Object.assign(values, { tint: "#" + color.getHexString(), strength: 1, roughness });
        material.color.copy(color);
        material.roughness = roughness;
      },
    };
  });
}
