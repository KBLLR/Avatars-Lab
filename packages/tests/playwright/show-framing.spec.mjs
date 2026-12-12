import { expect, test } from "@playwright/test";

test("director framing protects crown and cast edges at a tight lens and narrow aspect", async ({ page }) => {
  await page.route("**/framing-fixture", (route) =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html>" }));
  await page.goto("/framing-fixture");
  const results = await page.evaluate(async () => {
    const source = await (await fetch("/src/camera/framing.ts")).text();
    const moduleUrl = source.match(/from ["']([^"']*three[^"']*)["']/)?.[1];
    const { PerspectiveCamera, Vector3 } = await import(moduleUrl);
    const { fitCameraToPoints } = await import("/src/camera/framing.ts");
    const cast = [-1.6, 1.3].flatMap((x) =>
      [0, 3.2].flatMap((y) => [-0.3, 0.3].map((z) => new Vector3(x, y, z))));
    return [1.8, 0.55].flatMap((aspect) => [-2, 0, 2].map((x) => {
      const camera = new PerspectiveCamera(22, aspect, 0.1, 200);
      camera.position.set(x, 1.45, 2.2);
      camera.lookAt(0, 1.4, 0);
      camera.rotateZ(0.075);
      fitCameraToPoints(camera, cast);
      return Math.max(...cast.map((point) => {
        const projected = point.clone().project(camera);
        return Math.max(Math.abs(projected.x), Math.abs(projected.y));
      }));
    }));
  });
  for (const edge of results) expect(edge).toBeLessThan(0.881);
});

test("AVARA drafts an editable brief without creating a show", async ({ page }) => {
  const calls = [];
  await page.route("**/api/**", (route) => route.abort());
  await page.route("**/api/llm/v1/responses/resident", (route) => {
    calls.push(route.request().postDataJSON());
    const model = "text/qwen3.5-2b-optiq-4bit";
    return route.fulfill({
      headers: { "X-CoreX-Loaded-Model-Guard": "1", "X-CoreX-Loaded-Model-Only": model },
      json: { model, status: "completed", output_text: "Start wide, then push in for the final verse." },
    });
  });
  await page.goto("/engine-lab.html?actorSeed=0.01&renderer=webgl");
  await page.waitForFunction(() => window.__performanceEngineResult?.ready === true);
  await page.locator("#directorBrief").fill("An intimate late-night performance.");
  await page.getByRole("button", { name: "Draft with AVARA" }).click();
  await expect(page.locator("#directorBrief")).toHaveValue("Start wide, then push in for the final verse.");
  await expect(page.locator("#directorBrief")).toBeEditable();
  expect(calls).toHaveLength(1);
  expect(JSON.parse(calls[0].input[0].content).operatorNotes).toBe("An intimate late-night performance.");
});

test("motion retargeting removes initial hip heading and preserves target rest pose", async ({ page }) => {
  await page.route("**/motion-fixture", (route) =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html>" }));
  await page.goto("/motion-fixture");
  const errors = await page.evaluate(async () => {
    const source = await (await fetch("/src/performance-engine/animation-retarget.ts")).text();
    const moduleUrl = source.match(/from ["']([^"']*three[^"']*)["']/)?.[1];
    const { AnimationClip, Bone, Group, Quaternion, QuaternionKeyframeTrack, Vector3 } = await import(moduleUrl);
    const { boneBindings, retargetInPlace } = await import("/src/performance-engine/animation-retarget.ts");
    const from = new Group();
    const to = new Group();
    const axis = new Vector3(0, 1, 0);
    const yaw = (radians) => new Quaternion().setFromAxisAngle(axis, radians);
    const tracks = [];
    for (const name of ["Hips", "Spine", "LeftArm", "LeftForeArm", "RightArm", "RightForeArm", "LeftLeg", "RightLeg"]) {
      const sourceBone = new Bone();
      sourceBone.name = "mixamorig:" + name;
      sourceBone.quaternion.copy(yaw(0.3));
      from.add(sourceBone);
      const targetBone = new Bone();
      targetBone.name = name;
      targetBone.quaternion.copy(yaw(-0.2));
      to.add(targetBone);
      const start = name === "Hips" ? 1.6 : 0.3;
      tracks.push(new QuaternionKeyframeTrack(sourceBone.name + ".quaternion", [0, 1], [
        ...yaw(start).toArray(), ...yaw(start + 0.25).toArray(),
      ]));
    }
    const clip = retargetInPlace(new AnimationClip("Rig fixture", 1, tracks), boneBindings(from), boneBindings(to));
    return clip.tracks.map((track) => ({
      start: new Quaternion().fromArray(track.values).angleTo(yaw(-0.2)),
      end: new Quaternion().fromArray(track.values, 4).angleTo(yaw(0.05)),
    }));
  });
  expect(errors).toHaveLength(8);
  for (const error of errors) {
    expect(error.start).toBeLessThan(0.001);
    expect(error.end).toBeLessThan(0.001);
  }
});
