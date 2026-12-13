import { test } from "node:test";
import assert from "node:assert/strict";
import { Bone, Group, Matrix4, Quaternion, Skeleton, SkinnedMesh, Vector3 } from "three";
import reference from "../../scripts/avatars/mixamo-rest-frames.json" with { type: "json" };
import { alignHumanRig } from "../../src/avara/stance.ts";

const { frames } = reference;

test("Mixamo neutral rotations preserve HG shoulder and shoe bind points across shared skins", () => {
  const root = new Group();
  const bones = [];
  for (const [chain, offset] of [
    [["Spine2", "LeftShoulder", "LeftArm"], [.15, -.03, -.09]],
    [["LeftLeg", "LeftFoot", "LeftToeBase"], [.05, -.04, .11]],
  ]) {
    let parent = root;
    for (const name of chain) {
      const bone = new Bone();
      bone.name = name;
      bone.position.fromArray(offset);
      bone.rotation.set(.3, -.25, .6);
      parent.add(bone);
      parent = bone;
      bones.push(bone);
    }
  }
  root.updateMatrixWorld(true);
  const skin = new Skeleton(bones);
  for (const name of ["body", "clothes"]) {
    const mesh = new SkinnedMesh();
    mesh.name = name;
    mesh.bind(skin, new Matrix4());
    root.add(mesh);
  }
  const positions = bones.map(bone => bone.getWorldPosition(new Vector3()));
  // Mirror TalkingHead's startup order. The current orientations already come from a clip.
  for (const bone of bones) {
    const parent = frames[bone.parent.name];
    const local = parent ? new Quaternion().fromArray(parent).normalize().invert() : new Quaternion();
    bone.quaternion.copy(local.multiply(new Quaternion().fromArray(frames[bone.name]).normalize()));
  }
  alignHumanRig(root);
  bones.forEach((bone, index) => {
    assert.ok(bone.getWorldPosition(new Vector3()).distanceTo(positions[index]) < 1e-6, bone.name);
    const deformation = bone.matrixWorld.clone().multiply(skin.boneInverses[index]);
    const point = new Vector3(.3, .15, -.4);
    assert.ok(point.clone().applyMatrix4(deformation).distanceTo(point) < 1e-6, bone.name);
  });
});
