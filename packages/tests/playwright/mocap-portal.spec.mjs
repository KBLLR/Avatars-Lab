import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

const rigPath = fileURLToPath(new URL("../../../fixtures/avatars/brunette.glb", import.meta.url));
const portal = "/api/rigging-portal";
const evidence = "/api/motion-evidence/test";

function hipsRotationClip() {
  const values = [0, 1, 0, 0, 0, 1, 0, 0, Math.SQRT1_2, Math.SQRT1_2];
  const buffer = Buffer.alloc(values.length * 4);
  values.forEach((value, index) => buffer.writeFloatLE(value, index * 4));
  return Buffer.from(JSON.stringify({
    asset: { version: "2.0" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name: "Hips" }],
    buffers: [{ byteLength: buffer.length, uri: `data:application/octet-stream;base64,${buffer.toString("base64")}` }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: 8 },
      { buffer: 0, byteOffset: 8, byteLength: 32 },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 2, type: "SCALAR", min: [0], max: [1] },
      { bufferView: 1, componentType: 5126, count: 2, type: "VEC4" },
    ],
    animations: [{
      channels: [{ sampler: 0, target: { node: 0, path: "rotation" } }],
      samplers: [{ input: 0, output: 1, interpolation: "LINEAR" }],
    }],
  }));
}

test("MoCap Lab plays a Portal clip only when it matches the rig manifest", async ({ page }) => {
  const characterId = "test-portal-rig";
  const clip = hipsRotationClip();
  const sha256 = createHash("sha256").update(clip).digest("hex");
  await page.route("**/api/motion/health", (route) => route.fulfill({ status: 503, json: {} }));
  await page.route("**/api/motion/v1/motion/targets", (route) => route.fulfill({ json: { targets: [] } }));
  await page.route(`**${portal}/ops/dashboard.json`, (route) => route.fulfill({
    json: { characters: [{ id: characterId, title: "Fixture rig", modelUrl: `${evidence}/rig.glb` }] },
  }));
  await page.route(`**${portal}/api/motion-evidence/actionforge-playable/character-bindings.json`, (route) => route.fulfill({
    json: { characters: { [characterId]: {
      viewerRuntimeUrl: `${evidence}/rig.glb`,
      runtimeMotionManifestUrl: `${evidence}/manifest.json`,
    } } },
  }));
  await page.route(`**${portal}${evidence}/rig.glb?*`, (route) => route.fulfill({ path: rigPath }));
  await page.route(`**${portal}${evidence}/manifest.json`, (route) => route.fulfill({
    json: { characterId, clips: [
      { id: "bad", label: "Bad digest", publicUrl: `${evidence}/clip.glb`, provenance: { artifactSha256: "0".repeat(64) } },
      { id: "good", label: "Verified clip", publicUrl: `${evidence}/clip.glb`, provenance: { artifactSha256: sha256 } },
    ] },
  }));
  await page.route(`**${portal}${evidence}/clip.glb`, (route) => route.fulfill({ body: clip }));

  await page.goto(`/mocap-lab.html?avatar=${characterId}&renderer=webgl`);
  await expect(page.locator("#rendererStatus")).toHaveText("WebGL2");
  await expect(page.getByRole("combobox", { name: "Target rig" })).toHaveValue(characterId);
  const motions = page.getByRole("combobox", { name: "Portal motion" });
  const play = page.getByRole("button", { name: "Play", exact: true });
  await motions.selectOption("bad");
  await expect(page.locator("#portalMotionStatus")).toHaveText("Portal motion checksum mismatch");
  await expect(play).toBeDisabled();

  await motions.selectOption("good");
  await expect(page.locator("#portalMotionStatus")).toHaveText("Verified clip · 1.00 s · Ready");
  await play.click();
  const scrubber = page.getByRole("slider", { name: "Playback position" });
  await expect.poll(async () => Number(await scrubber.inputValue())).toBeGreaterThan(0);
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(scrubber).toHaveValue("0");
});
