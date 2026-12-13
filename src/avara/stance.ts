import { Bone, Matrix4, Object3D, Quaternion, Skeleton, SkinnedMesh, Vector3 } from "three";
import reference from "../../scripts/avatars/mixamo-rest-frames.json" with { type: "json" };

const { frames } = reference;

// TalkingHead writes absolute Mixamo rotations, including on the first frame.
// Read the original frames from the skin, since showAvatar already posed the bones.
export function alignHumanRig(root: Object3D) {
  const skins = new Set<Skeleton>();
  root.traverse((object) => {
    if ((object as SkinnedMesh).isSkinnedMesh) skins.add((object as SkinnedMesh).skeleton);
  });
  const basis = new Map<Bone, Quaternion>();
  for (const skin of skins) {
    skin.bones.forEach((bone, index) => {
      const frame = frames[bone.name as keyof typeof frames];
      if (!Array.isArray(frame) || basis.has(bone) || bone.name.endsWith("Eye")) return;
      const bind = new Quaternion().setFromRotationMatrix(
        new Matrix4().extractRotation(skin.boneInverses[index].clone().invert())
      );
      basis.set(bone, new Quaternion().fromArray(frame).normalize().invert().multiply(bind));
    });
  }

  // Express joint offsets in their parent's new axes. Cancel the change in each
  // inverse bind matrix so every skinned mesh keeps the same rest silhouette.
  for (const [bone, rotation] of basis) {
    for (const child of bone.children) {
      child.position.applyQuaternion(rotation);
      if (!basis.has(child as Bone)) child.quaternion.premultiply(rotation);
    }
  }
  const corrected = new Set<Matrix4>();
  for (const skin of skins) {
    skin.bones.forEach((bone, index) => {
      const rotation = basis.get(bone);
      const inverse = skin.boneInverses[index];
      if (!rotation || corrected.has(inverse)) return;
      inverse.premultiply(new Matrix4().makeRotationFromQuaternion(rotation));
      corrected.add(inverse);
    });
  }
  root.updateMatrixWorld(true);
}

// The standing clip raises the clavicles on HG's longer shoulder bones.
// Retain the breathing motion while relaxing the elbows towards the sides.
export function standingArms(root: Object3D) {
  const chest = new Quaternion().fromArray(frames.Spine2).invert();
  const sides = (["Left", "Right"] as const).map(side => {
    const shoulder = root.getObjectByName(`${side}Shoulder`)!;
    const arm = root.getObjectByName(`${side}Arm`)!;
    const elbow = root.getObjectByName(`${side}ForeArm`)!;
    const rest = chest.clone().multiply(new Quaternion().fromArray(frames[`${side}Shoulder`]));
    const aim = new Vector3(side === "Left" ? .16 : -.16, -1, -.06).normalize();
    const direction = elbow.position.clone().normalize();
    return { shoulder, arm, rest, aim, direction };
  });
  const axis = new Vector3();
  const local = new Vector3();
  const rotation = new Quaternion();
  return () => {
    for (const { shoulder, arm, rest, aim, direction } of sides) {
      shoulder.quaternion.slerp(rest, .8);
      shoulder.getWorldQuaternion(rotation).invert();
      local.copy(aim).applyQuaternion(rotation);
      axis.copy(direction).applyQuaternion(arm.quaternion);
      rotation.setFromUnitVectors(axis, local);
      arm.quaternion.premultiply(rotation);
    }
  };
}
