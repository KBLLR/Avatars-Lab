import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { installedPreviews, localFile } from "../../scripts/avatars/avara-catalog.mjs";
import { irisWeight, morphTargets } from "../../src/avara/live.ts";
import { proposeNames } from "../../src/avara/naming.ts";
import { acceptsArtwork, garmentKind } from "../../src/avara/wardrobe.ts";
import schema from "../../docs/skills/humans-on-demand/human-spec.schema.json" with { type: "json" };

test("private gallery requires matching installed content, ignores unlisted and linked files", async () => {
  const parent = await realpath(await mkdtemp(join(tmpdir(), "avara-thumbs-")));
  const folder = join(parent, "content");
  const entries = schema.allOf.find(rule => rule.then.properties.clothing?.properties.outfit).then.properties.clothing.properties.outfit.properties.item.enum;
  const [good, linked, absent] = entries.filter(Boolean).map(file => join(folder, file));
  const jpg = path => path.replace(/\.blend$/, ".jpg");
  for (const file of [good, linked, absent]) await mkdir(dirname(file), { recursive: true });
  for (const file of [good, jpg(good), linked, jpg(absent), join(parent, "private.jpg"), join(folder, "unknown.jpg")])
    await writeFile(file, "fixture");
  await symlink(join(parent, "private.jpg"), jpg(linked));
  const { items, files } = await installedPreviews(folder, schema);
  assert.equal(items.length, 1);
  assert.equal(items[0].group, "clothing.outfit.item");
  assert.equal(files.get(items[0].id), jpg(good));
  assert.equal(await localFile(folder, "../private.jpg"), null);
  assert.equal(await localFile(folder, jpg(linked)), null);
});

test("iris tint leaves the pupil and sclera unchanged", () => {
  for (const r of [0, .04, .11, .26, .5]) assert.equal(irisWeight(r), 0);
  assert.equal(irisWeight(.08), 1);
  assert.ok(irisWeight(.1) > 0 && irisWeight(.1) < 1);
});

test("live controls expose only supported morphs and prefer independent sides", () => {
  const valid = { ms: [{}] };
  const head = { mtAvatar: { mouthSmileLeft: valid, mouthSmileRight: valid, mouthSmile: valid,
    jawOpen: valid, eyeWideLeft: { ms: [] } } };
  assert.deepEqual(morphTargets(head, "mouthSmile"), ["mouthSmileLeft", "mouthSmileRight"]);
  assert.deepEqual(morphTargets(head, "jawOpen"), ["jawOpen"]);
  assert.deepEqual(morphTargets(head, "eyeWide"), []);
});

test("AVARA draws from the skill theme and excludes protected and existing identities", () => {
  const palette = { themes: [
    { title: "Editorial", words: ["Muse", "Vale", "Noir", "Luma", "Sol", "Anja"] },
    { title: "Neon", words: ["Wire", "Byte", "Neon", "Relay", "Nova", "Anja"] },
  ], protectedNames: ["Anja"] };
  const spec = { hair: { head: { style: "Mohawk" } } };
  const result = proposeNames(palette, spec, []);
  assert.equal(result.tone, "Neon");
  assert.equal(new Set(result.names).size, 8);
  assert.ok(result.names.every(name => !name.includes("Anja")));
  const names = proposeNames(palette, spec, [result.names[0].toLowerCase().replace(" ", "-")]).names;
  assert.ok(!names.includes(result.names[0]));
  assert.equal(proposeNames(palette, spec, [], "Editorial").tone, "Editorial");
});

test("garment targeting excludes the body and shared brow/scalp materials", () => {
  for (const name of ["Skin", "Teeth", "EyesInner", "Haircap", "FaceHairCards", "Eyebrows", "Tongue"])
    assert.equal(garmentKind("Armature_" + name), undefined);
  assert.equal(garmentKind("Armature_Skinny_Jeans_Male"), "trousers");
  assert.equal(garmentKind("Armature_Suede_Dress_Shoe_Female"), "footwear");
  assert.equal(garmentKind("Armature_TSHIRT_Male"), "outfit");
  assert.equal(garmentKind("Armature_Sweater_2_Female"), "outfit");
  assert.equal(garmentKind("Armature_Garden_Boots_Male"), "footwear");
});

test("project prints accept bounded raster files only", () => {
  for (const type of ["image/png", "image/jpeg", "image/webp"])
    assert.equal(acceptsArtwork(new Blob(["data"], { type })), true);
  assert.equal(acceptsArtwork(new Blob(["data"], { type: "image/svg+xml" })), false);
  assert.equal(acceptsArtwork(new Blob([], { type: "image/png" })), false);
  assert.equal(acceptsArtwork({ type: "image/png", size: 8388609 }), false);
});
