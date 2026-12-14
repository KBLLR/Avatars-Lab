import { MeshStandardMaterial, Mesh, MeshPhysicalMaterial, Object3D, Vector3 } from "three";

// HG bakes the recessed iris and the reflective surface down to one mesh.
// Fit a convex normal over each iris, leaving all positions and UVs intact.
// Use each eye's own axis and scale so mirrored UVs and gaze still work.
function smoothCorneas(mesh: Mesh) {
  const { position, normal, uv } = mesh.geometry.attributes;
  if (!position || !normal || !uv) return;
  const radius = (i: number) => Math.hypot(uv.getX(i) - .5, uv.getY(i) - .5);
  for (const side of [-1, 1]) {
    const indices: number[] = [];
    let center = -1;
    for (let i = 0; i < position.count; i++) {
      if (side * position.getX(i) <= 0 || radius(i) > .14) continue;
      indices.push(i);
      if (center < 0 || radius(i) < radius(center)) center = i;
    }
    if (center < 0 || radius(center) > .005) continue;
    const pole = new Vector3().fromBufferAttribute(position, center);
    const axis = new Vector3().fromBufferAttribute(normal, center).normalize();
    const tangent = new Vector3(), n = new Vector3();
    for (const i of indices) {
      const r = radius(i);
      tangent.fromBufferAttribute(position, i).sub(pole).projectOnPlane(axis).normalize();
      const angle = r * 6.35;
      n.copy(axis).multiplyScalar(Math.cos(angle)).addScaledVector(tangent, Math.sin(angle));
      const edge = Math.max(0, (r - .105) / .035);
      n.lerp(tangent.fromBufferAttribute(normal, i), edge).normalize();
      normal.setXYZ(i, n.x, n.y, n.z);
    }
    normal.needsUpdate = true;
  }
}

// HG translates whole cards during a blink. Pivot the upper tips down with
// the lid, leaving the roots and lower lashes in place. glTF flips HG's V
// coordinate, so the roots have the smallest V on the lash-only mesh.
function followLids(mesh: Mesh) {
  const { uv } = mesh.geometry.attributes;
  const { morphAttributes, morphTargetsRelative } = mesh.geometry;
  if (!uv || !morphTargetsRelative || !morphAttributes.position) return;
  let root = Infinity, tip = -Infinity;
  for (let i = 0; i < uv.count; i++) {
    root = Math.min(root, uv.getY(i));
    tip = Math.max(tip, uv.getY(i));
  }
  if (tip <= root) return;
  for (const key of ["eyeBlinkLeft", "eyeBlinkRight", "eyesClosed"]) {
    const index = mesh.morphTargetDictionary?.[key];
    if (index === undefined) continue;
    const delta = morphAttributes.position[index];
    for (let i = 0; i < delta.count; i++) {
      const travel = delta.getY(i);
      if (travel >= 0) continue;
      const weight = (uv.getY(i) - root) / (tip - root);
      delta.setY(i, travel * (1 + .58 * weight));
    }
    delta.needsUpdate = true;
  }
}

// TalkingHead's studio environment provides the catchlight. Tint only the
// diffuse layer under it so the reflection stays clear when the iris changes.
export function finishHumanEyes(root: Object3D) {
  root.traverse(object => {
    if (!(object instanceof Mesh)) return;
    if (/Haircap_Eyelashes/i.test(object.name)) return followLids(object);
    const material = object.material;
    if (!(material instanceof MeshPhysicalMaterial) || !/_EyesInner$/i.test(material.name)) return;
    smoothCorneas(object);
    material.specularIntensity = 0.32;
    material.clearcoat = 0.7;
    material.clearcoatRoughness = 0.17;
    material.onBeforeCompile = shader => {
      shader.fragmentShader = shader.fragmentShader.replace("#include <map_fragment>", `
        #include <map_fragment>
        #ifdef USE_MAP
          float rEye = length(vMapUv - 0.5);
          float rim = 1.0 - smoothstep(0.0, 0.016, abs(rEye - 0.099));
          diffuseColor.rgb *= 1.0 - 0.28 * rim - 0.24 * smoothstep(0.11, 0.23, rEye);
        #endif`);
    };
    material.needsUpdate = true;
  });
}

// The scalp, brows and lashes share HG's haircap atlas and material. Keep
// the maps shared but isolate opacity for the duration of this preview.
export function previewLashes(root: Object3D, signal: AbortSignal) {
  const layers: MeshStandardMaterial[] = [];
  root.traverse(mesh => {
    if (!(mesh instanceof Mesh) || !/Haircap_Eyelashes/i.test(mesh.name)) return;
    const original = mesh.material;
    if (!(original instanceof MeshStandardMaterial)) return;
    const layer = original.clone();
    layer.transparent = true;
    layer.depthWrite = false;
    mesh.material = layer;
    layers.push(layer);
    signal.addEventListener("abort", () => {
      mesh.material = original;
      layer.dispose();
    }, { once: true });
  });
  return {
    available: layers.length > 0,
    setOpacity(value: number) {
      for (const layer of layers) layer.opacity = Math.max(0, Math.min(1, value));
    },
  };
}
