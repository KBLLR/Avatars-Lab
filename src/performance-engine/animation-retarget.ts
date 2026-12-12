import { AnimationClip, Quaternion, type Object3D } from "three";

const key = (name: string) => name
  .split(/[|/:]/).at(-1)!
  .replace(/^mixamorig\d*/i, "")
  .replace(/[^a-z0-9]/gi, "").toLowerCase();

export function boneBindings(root: Object3D): Map<string, { name: string; rest: Quaternion }> {
  const bindings = new Map<string, { name: string; rest: Quaternion }>();
  const ambiguous = new Set<string>();
  root.traverse((node) => {
    if (node.type !== "Bone" || !node.name) return;
    const id = key(node.name);
    if (bindings.has(id)) ambiguous.add(id);
    bindings.set(id, { name: node.name, rest: node.quaternion.clone().normalize() });
  });
  for (const id of ambiguous) bindings.delete(id);
  return bindings;
}

export function retargetInPlace(
  clip: AnimationClip,
  source: ReturnType<typeof boneBindings>,
  target: ReturnType<typeof boneBindings>,
): AnimationClip {
  const rotation = new Quaternion();
  const heading = new Quaternion();
  const tracks = clip.tracks.flatMap((track) => {
    if (!track.name.endsWith(".quaternion") || track.getValueSize() !== 4) return [];
    const id = key(track.name.slice(0, -".quaternion".length));
    const from = source.get(id);
    const to = target.get(id);
    if (!from || !to || !track.values.every(Number.isFinite)) return [];
    const result = track.clone();
    result.name = to.name + ".quaternion";
    const inverseRest = from.rest.clone().invert();
    heading.identity();
    if (id === "hips" || id === "pelvis") {
      rotation.fromArray(result.values).normalize().premultiply(inverseRest);
      // Remove the clip's initial heading while retaining turns within the clip.
      heading.set(0, rotation.y, 0, rotation.w).normalize().invert();
    }
    for (let i = 0; i < result.values.length; i += 4) {
      rotation.fromArray(result.values, i).normalize().premultiply(inverseRest)
        .premultiply(heading).premultiply(to.rest).normalize().toArray(result.values, i);
    }
    return [result];
  });
  if (tracks.length < 8) throw new Error(`Animation ${clip.name || "clip"} matched only ${tracks.length} rotation tracks.`);
  return new AnimationClip(`${clip.name || "performance"}:in-place`, clip.duration, tracks);
}
