import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BufferAttribute,
  BufferGeometry,
  Group,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Vector3,
} from "three";
import { finishHumanEyes, previewLashes } from "../../src/avara/eyes.ts";

test("finishHumanEyes smooths recessed iris normals into a convex dome and restores eye clearcoat", () => {
  const root = new Group();
  const geometry = new BufferGeometry();
  // Left eye (-X) and right eye (+X): center pole, mid-iris ring, and outer sclera vertex.
  const positions = new Float32Array([
    -0.03, 0, 0.01,
    -0.025, 0, 0.008,
    -0.01, 0, 0,
    0.03, 0, 0.01,
    0.025, 0, 0.008,
    0.01, 0, 0,
  ]);
  // Start with inverted/inward-tilted normals on the mid-iris ring to verify convex refitting.
  const normals = new Float32Array([
    0, 0, 1,
    -0.6, 0, 0.8,
    0, 0, 1,
    0, 0, 1,
    0.6, 0, 0.8,
    0, 0, 1,
  ]);
  const uvs = new Float32Array([
    0.5, 0.5,
    0.58, 0.5,
    0.72, 0.5,
    0.5, 0.5,
    0.42, 0.5,
    0.28, 0.5,
  ]);
  geometry.setAttribute("position", new BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new BufferAttribute(normals, 3));
  geometry.setAttribute("uv", new BufferAttribute(uvs, 2));

  const eyeMaterial = new MeshPhysicalMaterial({ name: "Armature_EyesInner", clearcoat: 0, specularIntensity: 0 });
  const eyes = new Mesh(geometry, eyeMaterial);
  eyes.name = "HG_Eyes";
  const skinMaterial = new MeshPhysicalMaterial({ name: "Armature_Skin", clearcoat: 0, specularIntensity: 0.1 });
  const body = new Mesh(new BufferGeometry(), skinMaterial);
  body.name = "HG_Body";
  root.add(eyes, body);

  finishHumanEyes(root);

  assert.equal(eyeMaterial.specularIntensity, 0.32);
  assert.equal(eyeMaterial.clearcoat, 0.7);
  assert.equal(eyeMaterial.clearcoatRoughness, 0.17);
  assert.equal(skinMaterial.clearcoat, 0);

  // Left mid-iris vertex (+X relative to left pole) now points outward (+X) instead of inward (-X).
  const leftIris = new Vector3().fromBufferAttribute(geometry.attributes.normal, 1);
  assert.ok(leftIris.x > 0.4 && leftIris.z > 0.7, `expected convex left iris normal, got ${leftIris.toArray()}`);
  // Right mid-iris vertex (-X relative to right pole) now points outward (-X).
  const rightIris = new Vector3().fromBufferAttribute(geometry.attributes.normal, 4);
  assert.ok(rightIris.x < -0.4 && rightIris.z > 0.7, `expected convex right iris normal, got ${rightIris.toArray()}`);

  // Shader patch injects limbal ring & sclera darkening after #include <map_fragment>.
  const shader = { fragmentShader: "#include <map_fragment>\n" };
  eyeMaterial.onBeforeCompile(shader, null);
  assert.match(shader.fragmentShader, /rEye = length\(vMapUv - 0\.5\)/);
});

test("finishHumanEyes pivots upper eyelash tips further downward while preserving roots and lower lashes", () => {
  const root = new Group();
  const geometry = new BufferGeometry();
  geometry.morphTargetsRelative = true;
  geometry.setAttribute("position", new BufferAttribute(new Float32Array([0, 0, 0, 0, 0, 0, 0, 0, 0]), 3));
  // V = 0.1 (root), V = 0.9 (upper tip), V = 0.9 (lower lash moving upward/static)
  geometry.setAttribute("uv", new BufferAttribute(new Float32Array([0.5, 0.1, 0.5, 0.9, 0.5, 0.9]), 2));
  const blinkLeft = new BufferAttribute(new Float32Array([0, -0.01, 0, 0, -0.01, 0, 0, 0.002, 0]), 3);
  geometry.morphAttributes.position = [blinkLeft];

  const lashes = new Mesh(geometry, new MeshStandardMaterial({ name: "Armature_Haircap" }));
  lashes.name = "HG_Haircap_Eyelashes";
  lashes.morphTargetDictionary = { eyeBlinkLeft: 0 };
  root.add(lashes);

  finishHumanEyes(root);

  assert.ok(Math.abs(blinkLeft.getY(0) - (-0.01)) < 1e-6, "root travel should remain unchanged");
  assert.ok(Math.abs(blinkLeft.getY(1) - (-0.0158)) < 1e-6, "upper tip should pivot 58% further downward");
  assert.ok(Math.abs(blinkLeft.getY(2) - 0.002) < 1e-6, "non-downward lower lash travel should remain unchanged");
});

test("previewLashes isolates opacity from shared haircap material and restores on abort", () => {
  const root = new Group();
  const shared = new MeshStandardMaterial({ name: "Armature_Haircap", opacity: 1, transparent: false, depthWrite: true });
  const brows = new Mesh(new BufferGeometry(), shared);
  brows.name = "HG_Haircap_Brows";
  const lashes = new Mesh(new BufferGeometry(), shared);
  lashes.name = "HG_Haircap_Eyelashes";
  root.add(brows, lashes);

  const controller = new AbortController();
  const preview = previewLashes(root, controller.signal);

  assert.equal(preview.available, true);
  assert.notEqual(lashes.material, shared);
  assert.equal(brows.material, shared);

  preview.setOpacity(0.42);
  assert.equal(lashes.material.opacity, 0.42);
  assert.equal(shared.opacity, 1);

  preview.setOpacity(2.5);
  assert.equal(lashes.material.opacity, 1);
  preview.setOpacity(-0.3);
  assert.equal(lashes.material.opacity, 0);

  controller.abort();
  assert.equal(lashes.material, shared);
  assert.equal(shared.opacity, 1);
});
