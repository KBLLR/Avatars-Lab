import { expect, test } from "@playwright/test";

const workbenchRoutes = [
  "/engine-lab.html",
  "/mocap-lab.html",
  "/said-face.html",
  "/face-mirror.html",
  "/stage.html",
  "/dance-studio.html",
  "/gestures-lab.html",
  "/multi-modal.html",
];

const avatarRoutes = [
  { path: "/stage.html", ready: /Avatar ready/ },
  { path: "/dance-studio.html", ready: /Dance Studio ready/ },
  { path: "/gestures-lab.html", ready: /^Ready$/ },
  { path: "/multi-modal.html" },
];

test("all workbench cases expose case navigation", async ({ browser }) => {
  for (const path of workbenchRoutes) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.route("**/avatars/*.glb", (route) => route.abort());
    await page.goto(path, { waitUntil: "domcontentloaded" });
    if (await page.locator("body[data-corex-shell]").count()) {
      await expect(page.locator("#lab-rail [aria-current=page]")).toHaveAttribute("href", path);
    } else {
      await expect(page.locator(".case-workbench-bar")).toBeVisible();
      await expect(page.locator(".case-workbench-bar__picker select")).toHaveValue(path);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(1440);
    await page.close();
  }
});

test("Stage Director adopts Gateway audio defaults without Vite model variables", async ({ page }) => {
  await page.route("**/v1/models", (route) => route.fulfill({
    contentType: "application/json",
    body: JSON.stringify({
      object: "list",
      data: [
        { id: "text/test-director", _service: "mlx-llm", loaded: true },
        { id: "stt/test-whisper", _service: "mlx-audio", _audio_lane: "stt", loaded: true, is_default: true },
        { id: "tts/test-voice", _service: "mlx-audio", _audio_lane: "tts", loaded: true, is_default: true }
      ]
    })
  }));

  await page.goto("/stage.html", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#sttModelSelect")).toHaveValue("stt/test-whisper");
  await expect(page.locator("#ttsModelSelect")).toHaveValue("tts/test-voice");
  await expect(page.locator("#sttChip")).toContainText("stt/test-whisper");
});

test("Stage Director exposes one direct, stateful workflow", async ({ page }) => {
  await page.route("**/v1/models", (route) => route.fulfill({
    contentType: "application/json",
    body: JSON.stringify({
      object: "list",
      data: [
        { id: "text/test-director", _service: "mlx-llm", loaded: true, is_default: true },
        { id: "stt/test-whisper", _service: "mlx-audio", _audio_lane: "stt", loaded: true, is_default: true },
        { id: "tts/test-voice", _service: "mlx-audio", _audio_lane: "tts", loaded: true, is_default: true }
      ]
    })
  }));
  await page.route("**/query?**", (route) => route.fulfill({
    contentType: "application/json",
    body: JSON.stringify({ items: [], total: 0, limit: 100, offset: 0 })
  }));

  await page.goto("/stage.html", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#cardAudio .card-header")).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator("#cardAudio .card-body")).toBeVisible();
  await expect(page.locator("#transcribeBtn")).toBeDisabled();
  await expect(page.locator("#analyzeBtn")).toBeDisabled();
  await expect(page.locator("#stagePlayBtn")).toBeDisabled();
  await expect(page.locator("#stageLipsyncBtn")).toBeDisabled();
  await expect(page.locator("#playBtn, #lipsyncBtn, #stopBtn")).toHaveCount(0);

  await page.locator("#cardCamera .card-header").click();
  await expect(page.locator("#cardCamera .card-header")).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator("#cardCamera .card-body")).toBeVisible();
  await expect(page.locator("#cardAudio .card-body")).toBeHidden();
});

test("GPT-OSS Harmony plans parse before generic JSON repair", async ({ page }) => {
  await page.goto("/stage.html", { waitUntil: "domcontentloaded" });
  const parsed = await page.evaluate(async () => {
    const { parseDirectorResponse } = await import("/src/llm/streaming-parser.ts");
    const raw = JSON.stringify({
      thoughts_summary: "Keep valid string punctuation such as camera: close.",
      plan: {
        title: "Valid Harmony Plan",
        sections: [{
          label: "Intro",
          start_ms: 0,
          end_ms: 1000,
          role: "solo",
          notes: "camera: close"
        }]
      }
    });
    return parseDirectorResponse(raw, 1000, { modelId: "text/gpt-oss-20b-mxfp4-q8" });
  });

  expect(parsed?.plan.title).toBe("Valid Harmony Plan");
  expect(parsed?.plan.sections).toHaveLength(1);
  expect(parsed?.plan.sections[0].notes).toBe("camera: close");
});

test("performance records use Warehouse query and publish contracts", async ({ page }) => {
  const published = [];
  await page.route("**/query?**", (route) => route.fulfill({
    contentType: "application/json",
    body: JSON.stringify({
      items: [{
        id: "avatar-performance-existing",
        path: "houses/avatar-labs/performances/2026-07-18/existing.json",
        filename: "existing.json",
        display_name: "Existing Performance",
        modified_at: "2026-07-18T00:00:00Z"
      }],
      total: 1,
      limit: 100,
      offset: 0
    })
  }));
  await page.route("**/publish", async (route) => {
    published.push(JSON.parse(route.request().postData() || "{}"));
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({ id: "avatar-performance-test", kind: "performance", source: "stage-director", tier: "T0-local", operation_id: "op-test", enrichment: { status: "skipped", warnings: [], provider: "warehouse-local", model: null } })
    });
  });

  await page.goto("/stage.html", { waitUntil: "domcontentloaded" });
  const result = await page.evaluate(async () => {
    const { createPerformanceStore } = await import("/src/data-pool/store.ts");
    const store = createPerformanceStore({ baseUrl: "http://127.0.0.1:5202" });
    const items = await store.list();
    await store.save({
      id: "test",
      title: "Contract Test",
      createdAt: "2026-07-18T00:00:00Z",
      transcriptText: "Hello",
      wordTimings: null,
      plan: null,
      planSource: "none",
      directorNotes: "",
      analysisSeed: null,
      directorStyle: "cinematic",
      models: {},
      audio: null
    });
    return items;
  });

  expect(result).toEqual([expect.objectContaining({ id: "avatar-performance-existing", name: "Existing Performance" })]);
  expect(published).toHaveLength(1);
  expect(published[0]).toEqual(expect.objectContaining({
    kind: "performance",
    source: "stage-director",
    house: "avatar-labs",
    enrich: false
  }));
  expect(published[0].capabilities.stage_director_record.title).toBe("Contract Test");
});

test("Stage Director keeps the complete canvas inside desktop viewports", async ({ browser }) => {
  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 1280, height: 720 },
    { width: 1800, height: 1116 },
  ]) {
    const page = await browser.newPage({ viewport });
    await page.goto("/stage.html", { waitUntil: "domcontentloaded" });
    const stage = await page.locator("#stage").boundingBox();
    const panel = await page.locator("#panel").boundingBox();

    await expect(page.getByRole("heading", { name: "Stage Director", exact: true })).toBeVisible();
    await expect(page.locator(".stage-column h1, .stage-column h2, #panel > h1")).toHaveCount(0);
    expect(stage).not.toBeNull();
    expect(panel).not.toBeNull();
    expect(Math.round(stage.y)).toBe(60);
    expect(Math.round(stage.y + stage.height)).toBe(viewport.height);
    expect(Math.round(panel.y + panel.height)).toBe(viewport.height);
    expect(panel.x).toBeGreaterThan(stage.x);
    expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(viewport.height);
    await page.close();
  }
});

const loadDanceStudio = async (page, baseURL) => {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    return url.origin === new URL(baseURL).origin && !url.pathname.startsWith("/api/") ? route.continue() : route.abort();
  });
  await page.goto("/dance-studio.html", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "Dance Studio", exact: true })).toBeVisible();
  await expect(page.locator("#status")).toHaveText("Dance Studio ready", { timeout: 45_000 });
  return errors;
};

test("Dance Studio plays and saves a two-source local choreography in WebGL2", async ({ page, baseURL }) => {
  const errors = await loadDanceStudio(page, baseURL);
  expect(await page.locator("#avatar canvas").evaluate((el) => !!el.getContext("webgl2"))).toBe(true);
  await page.getByRole("button", { name: "Add Dance to timeline", exact: true }).click();
  await page.getByRole("button", { name: "Add Salsa Dancing to timeline", exact: true }).click();
  await page.getByRole("tab", { name: "Animations" }).press("End");
  await expect(page.getByRole("tab", { name: "Choreography" })).toHaveAttribute("aria-selected", "true");
  await expect(page.locator(".timeline-clip")).toHaveCount(2);
  await expect(page.locator("#playhead")).toHaveCount(1);
  await page.getByLabel("Choreography name").fill("Local two-source rehearsal");
  await page.getByRole("button", { name: "Save choreography" }).click();
  await expect(page.locator("#status")).toHaveText("Saved: Local two-source rehearsal");

  await page.getByRole("slider", { name: "Playback speed" }).press("End");
  await expect(page.locator("#speedVal")).toHaveText("2.0×");
  const first = page.waitForResponse((response) => response.url().endsWith("dance_mixamo_northern_soul_01.fbx"));
  const second = page.waitForResponse((response) => response.url().endsWith("/rpm/masculine/fbx/Salsa%20Dancing.fbx"));
  await page.getByRole("button", { name: "Play timeline" }).click();
  expect((await first).status()).toBe(200);
  await expect(page.locator("#status")).toHaveText("Step 1 · Dance");
  await expect.poll(() => page.locator("#playhead").evaluate((node) => parseFloat(node.style.left))).toBeGreaterThan(0);
  expect((await second).status()).toBe(200);
  await expect(page.locator("#status")).toHaveText("Step 2 · Salsa Dancing");
  await expect(page.locator("#status")).toHaveText("Choreography complete", { timeout: 15_000 });
  await expect(page.locator("#timeDisplay")).toHaveText("00:16 / 00:16");
  await expect(page.getByRole("button", { name: "Stop", exact: true })).toBeDisabled();

  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator("#status")).toHaveText("Dance Studio ready");
  await page.getByRole("tab", { name: "Choreography" }).click();
  await page.getByRole("button", { name: "Load Local two-source rehearsal" }).click();
  await expect(page.locator(".timeline-clip")).toHaveCount(2);
  await expect(page.getByLabel("Choreography name")).toHaveValue("Local two-source rehearsal");
  expect(errors).toEqual([]);
});

test("Dance Studio keeps saved references when the local motion catalog is unavailable", async ({ page, baseURL }) => {
  await page.addInitScript(() => {
    localStorage.setItem("avatarLabs.danceLibrary.v2", JSON.stringify({ choreographies: [{
      id: "old", name: "Saved local draft", style: "freestyle", mood: "energetic", duration_ms: 1000,
      steps: [{ clip_id: "missing-motion", start_ms: 0, duration_ms: 1000 }],
    }] }));
  });
  await page.route("**/performance-assets/catalog.json", (route) => route.fulfill({ status: 503 }));
  // Register this receipt after the general local-only route.
  await page.route("**/*", (route) => {
    if (route.request().url().endsWith("/performance-assets/catalog.json")) return route.fallback();
    const url = new URL(route.request().url());
    return url.origin === new URL(baseURL).origin && !url.pathname.startsWith("/api/") ? route.continue() : route.abort();
  });
  const motions = [];
  page.on("request", (request) => { if (request.url().endsWith(".fbx")) motions.push(request.url()); });
  await page.goto("/dance-studio.html", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#status")).toHaveText("Dance Studio ready", { timeout: 45_000 });
  await expect(page.locator("#animationList")).toHaveText("Local motion catalog unavailable or empty.");
  await expect(page.getByRole("button", { name: "Generate choreography" })).toBeDisabled();
  await page.getByRole("tab", { name: "Choreography" }).click();
  await page.getByRole("button", { name: "Load Saved local draft" }).click();
  await expect(page.locator("#stepsList")).toContainText("Motion unavailable for this avatar");
  await page.getByRole("button", { name: "Play timeline" }).click();
  await expect(page.locator("#status")).toContainText("missing-motion");
  expect(motions).toEqual([]);
});

test("Dance Studio stops a pending FBX preview and can play again", async ({ page, baseURL }) => {
  const errors = await loadDanceStudio(page, baseURL);
  let release;
  const wait = new Promise((resolve) => { release = resolve; });
  let requested = false;
  await page.route("**/dance_mixamo_northern_soul_01.fbx", async (route) => {
    requested = true;
    await wait;
    await route.continue();
  });
  const preview = page.getByRole("button", { name: "Preview Dance", exact: true });
  await preview.click();
  await expect.poll(() => requested).toBe(true);
  try {
    await page.getByRole("button", { name: "Stop", exact: true }).click();
    await expect(page.locator("#status")).toHaveText("Stopped");
  } finally {
    release();
  }
  await preview.click();
  await expect(page.locator("#status")).toHaveText("Playing: Dance", { timeout: 15_000 });
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(page.locator("#status")).toHaveText("Stopped");
  expect(errors).toEqual([]);
});

test("Dance Studio loops an authored timeline at the selected playback speed", async ({ page, baseURL }) => {
  const origin = new URL(baseURL).origin;
  await page.route("**/performance-assets/catalog.json", async (route) => {
    const response = await route.fetch();
    const payload = await response.json();
    const clip = payload.animations.find((entry) => entry.url.endsWith("dance_mixamo_northern_soul_01.fbx"));
    await route.fulfill({ json: { ...payload, animations: [{ ...clip, durationMs: 1800 }] } });
  });
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/performance-assets/catalog.json") return route.fallback();
    return url.origin === origin && !url.pathname.startsWith("/api/") ? route.continue() : route.abort();
  });
  await page.goto("/dance-studio.html", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#status")).toHaveText("Dance Studio ready", { timeout: 45_000 });
  await page.getByRole("slider", { name: "Target BPM" }).press("End");
  await expect(page.locator("#bpmVal")).toHaveText("180");
  await page.getByRole("button", { name: "Generate choreography" }).click();
  await page.getByRole("button", { name: "Save choreography" }).click();
  const generated = await page.evaluate(() => JSON.parse(localStorage.getItem("avatarLabs.danceLibrary.v2")).choreographies[0]);
  expect(generated.bpm).toBe(180);
  expect(generated.steps.length).toBeGreaterThan(1);
  expect(generated.steps.every((step) => step.speed === 1.5)).toBe(true);
  await page.getByRole("button", { name: "New draft" }).click();
  await page.getByRole("tab", { name: "Animations" }).click();
  await page.getByRole("button", { name: "Add Dance to timeline", exact: true }).click();
  await page.getByRole("slider", { name: "Playback speed" }).press("End");
  await page.getByText("Loop playback", { exact: true }).click();
  await page.getByRole("button", { name: "Play timeline" }).click();
  await expect(page.locator("#status")).toHaveText("Step 1 · Dance");
  const progress = () => page.locator("#playhead").evaluate((node) => parseFloat(node.style.left));
  await expect.poll(progress, { intervals: [20] }).toBeGreaterThan(60);
  await expect.poll(progress, { intervals: [20] }).toBeLessThan(30);
  await expect(page.locator("#status")).toHaveText("Step 1 · Dance");
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(page.locator("#playhead")).toHaveCSS("left", "0px");
});

for (const route of avatarRoutes) {
  test(`${route.path} loads a real full-body avatar`, async ({ page }) => {
    const errors = [];
    const failedModels = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("requestfailed", (request) => {
      if (request.url().endsWith(".glb")) failedModels.push(request.url());
    });

    await page.goto(route.path, { waitUntil: "domcontentloaded" });
    await expect.poll(() => page.locator("#avatarSelect option").count(), {
      timeout: 45_000,
    }).toBeGreaterThan(0);
    if (route.ready) {
      await expect(page.locator("#status")).toHaveText(route.ready, { timeout: 45_000 });
    }
    await expect(page.locator("#avatar canvas")).toBeVisible();

    const canvas = page.locator("#avatar canvas");
    const box = await canvas.boundingBox();
    expect(box?.width).toBeGreaterThan(120);
    expect(box?.height).toBeGreaterThan(120);
    expect(failedModels).toEqual([]);
    expect(errors).toEqual([]);
  });
}

test("workbench cases remain contained on mobile", async ({ browser }) => {
  for (const path of workbenchRoutes) {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await page.route("**/avatars/*.glb", (route) => route.abort());
    await page.goto(path, { waitUntil: "domcontentloaded" });
    await expect(page.locator(".case-workbench-bar, .lab-header")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(844);
    await page.close();
  }
});

test("Gesture Library previews canonical motions and restores a saved clip", async ({ page, baseURL }) => {
  const motions = [];
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.on("response", (response) => {
    if (response.url().endsWith(".fbx")) motions.push({ url: new URL(response.url()).pathname, status: response.status() });
  });
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    return url.origin === new URL(baseURL).origin && !url.pathname.startsWith("/api/") ? route.continue() : route.abort();
  });
  await page.goto("/gestures-lab.html", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#status")).toHaveText("Ready", { timeout: 45_000 });
  const canvas = page.locator("#avatar canvas");
  await expect(canvas).toBeVisible();
  expect(await canvas.evaluate((el) => !!el.getContext("webgl2"))).toBe(true);

  await page.getByText("Motion catalog", { exact: true }).click();
  const animation = page.getByRole("combobox", { name: "Animation", exact: true });
  const choice = animation.locator("option").filter({ hasText: "Idle Standing Arguing / Mixamo" });
  const id = await choice.getAttribute("value");
  await animation.selectOption(id);
  await page.getByRole("button", { name: "Play animation" }).click();
  await expect(page.locator("#status")).toHaveText("Playing: Idle Standing Arguing");
  await expect(page.getByRole("combobox", { name: "Framing" })).toHaveValue("full");
  expect(motions).toContainEqual({ url: "/performance-assets/animations/idle_mixamo_standing_arguing_01.fbx", status: 200 });
  await page.getByRole("button", { name: "Stop animation" }).click();
  await expect(page.locator("#status")).toHaveText("Animation stopped");

  await page.getByLabel("Clip name").fill("QA gesture");
  await page.getByLabel("Duration (ms)").fill("450");
  await page.getByLabel("Gesture preset").selectOption("thumbup");
  await page.getByLabel("Expression preset").selectOption({ label: "Warm smile" });
  await page.getByRole("button", { name: "greeting", exact: true }).click();
  await page.getByRole("button", { name: "Preview clip" }).click();
  await expect(page.locator("#status")).toHaveText("Preview complete");
  await page.getByRole("button", { name: "Save clip" }).click();
  await expect(page.locator("#status")).toHaveText("Saved: QA gesture");

  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByText("Saved clips", { exact: true }).click();
  await page.getByRole("button", { name: /QA gesture/ }).click();
  await expect(page.getByLabel("Clip name")).toHaveValue("QA gesture");
  await expect(page.getByLabel("Expression preset")).toHaveValue("😊");
  await expect(page.getByRole("button", { name: "greeting", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.getByText("ARKit morph controls", { exact: true }).click();
  const jaw = page.getByRole("slider", { name: "jawOpen", exact: true });
  await jaw.press("End");
  await expect(jaw).toHaveValue("1");
  await page.getByRole("button", { name: "Reset morphs" }).click();
  await expect(jaw).toHaveValue("0");
  await page.locator("#importFile").setInputFiles({
    name: "invalid.json", mimeType: "application/json", buffer: Buffer.from('{"version":"1.0","clips":[null]}'),
  });
  await expect(page.locator("#status")).toHaveText("Invalid gesture library.");
  await expect(page.getByRole("button", { name: /QA gesture/ })).toBeVisible();
  expect(pageErrors).toEqual([]);
});

test("Gesture Library reports a missing motion catalog and leaves clip authoring available", async ({ page }) => {
  await page.route("**/performance-assets/catalog.json", (route) => route.fulfill({ status: 503, body: "offline" }));
  await page.goto("/gestures-lab.html", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#status")).toHaveText("Ready", { timeout: 45_000 });
  await page.getByText("Motion catalog", { exact: true }).click();
  await expect(page.locator("#animationStatus")).toHaveText("Local motion catalog unavailable or empty.");
  await expect(page.getByRole("button", { name: "Play animation" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Preview clip" })).toBeEnabled();
});
