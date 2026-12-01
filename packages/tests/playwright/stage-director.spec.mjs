import { expect, test } from "@playwright/test";

const resident = "text/qwen3.5-2b-optiq-4bit";
const guardHeaders = {
  "X-CoreX-Loaded-Model-Guard": "1",
  "X-CoreX-Loaded-Model-Only": resident,
};

const sample = () => {
  const sampleRate = 16_000;
  const frames = sampleRate * 2;
  const wav = Buffer.alloc(44 + frames * 2);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(2 * sampleRate, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(2 * frames, 40);
  for (let frame = 0; frame < frames; frame++) wav.writeInt16LE(Math.round(600 * Math.sin(frame / 8)), 44 + 2 * frame);
  return { name: "rehearsal-fixture.wav", mimeType: "audio/wav", buffer: wav };
};

const event = (type, fields = {}) => `data: ${JSON.stringify({ type, ...fields })}\n\n`;
const fixturePlan = {
  thoughts_summary: "Use a steady portrait.",
  plan: { title: "Fixture plan", sections: [
    { label: "Opening", start_ms: 0, end_ms: 2000, role: "solo", mood: "happy", camera: "head", light: "spotlight" },
  ] },
};

const prepare = async (page, baseURL) => {
  const mutations = [];
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/*", (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === "POST") mutations.push(url.pathname);
    if (url.origin !== new URL(baseURL).origin || url.pathname.startsWith("/api/")) return route.abort();
    return route.continue();
  });
  await page.route("**/api/llm/health", (route) => route.fulfill({ json: {
    services: { "mlx-llm": { status: "healthy", current_model: resident, model_loaded: true } },
  } }));
  await page.route("**/api/llm/v1/models", (route) => route.fulfill({ json: { data: [
    { id: "text/gpt-oss-20b-optiq-4bit", _service: "mlx-llm", is_default: true },
    { id: resident, _service: "mlx-llm" },
    { id: "stt/fixture-whisper", _service: "mlx-audio", _audio_lane: "stt" },
  ] } }));
  await page.goto("/stage.html", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "Stage Director", exact: true })).toBeVisible();
  await expect(page.locator("#lab-rail [aria-current=page]")).toHaveAttribute("href", "/stage.html");
  await expect(page.locator("#status")).toContainText("Avatar ready", { timeout: 45_000 });
  await page.getByLabel("Song File").setInputFiles(sample());
  await expect(page.locator("#status")).toContainText("Audio ready");
  return { mutations, errors };
};

test("Stage Director rehearses an instrumental in WebGL2 and releases controls at completion", async ({ page, baseURL }) => {
  const { mutations, errors } = await prepare(page, baseURL);
  const canvas = page.locator("#avatar canvas");
  await expect(canvas).toBeVisible();
  expect(await canvas.evaluate((el) => !!el.getContext("webgl2"))).toBe(true);
  await expect(page.getByRole("button", { name: "Analyze with resident model" })).toBeDisabled();
  await page.getByRole("button", { name: "Create local rehearsal" }).click();
  await expect(page.locator("#planSourceBadge")).toHaveText("Local rehearsal");
  const play = page.getByRole("button", { name: "Perform", exact: true });
  await expect(play).toBeDisabled();
  await page.getByRole("button", { name: "Approve Plan" }).click();
  await play.click();
  await expect(page.locator("#status")).toContainText("Performance complete", { timeout: 10_000 });
  await expect(play).toBeEnabled();
  await play.click();
  await expect(page.locator("#status")).toContainText("Performance started");
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(page.locator("#status")).toContainText("Performance stopped");
  expect(mutations).toEqual([]);
  expect(errors).toEqual([]);
});

test("Stage Director explains an empty text worker without loading a model", async ({ page, baseURL }) => {
  const { mutations } = await prepare(page, baseURL);
  await page.route("**/api/llm/health", (route) => route.fulfill({ json: {
    services: { "mlx-llm": { status: "healthy", model_loaded: false, current_model: null } },
  } }));
  await page.getByLabel("Transcript").fill("Rehearse the opening with this transcript.");
  await page.getByRole("button", { name: "Analyze with resident model" }).click();
  await expect(page.locator("#status")).toHaveText(
    "Analysis unavailable. No text model is loaded. You can create a local rehearsal plan.",
  );
  await expect(page.locator("#llmRuntimeLoaded")).toHaveText("Not loaded");
  expect(mutations).toEqual([]);
  await page.getByRole("button", { name: "Create local rehearsal" }).click();
  await expect(page.locator("#planSourceBadge")).toHaveText("Local rehearsal");
});

test("Stage Director verifies resident attestation and preserves its last approved plan after failure", async ({ page, baseURL }) => {
  const { mutations, errors } = await prepare(page, baseURL);
  const requests = [];
  let response = "success";
  await page.route("**/api/llm/v1/responses/resident", (route) => {
    requests.push(route.request().postDataJSON());
    if (response === "unavailable") return route.fulfill({ status: 404, json: { error: "missing route" } });
    const headers = response === "changed" ? { ...guardHeaders, "X-CoreX-Loaded-Model-Only": "text/other" } : guardHeaders;
    return route.fulfill({ contentType: "text/event-stream", headers,
      body: event("response.output_text.delta", { delta: JSON.stringify(fixturePlan) })
        + (response === "truncated" ? "" : event("response.completed")),
    });
  });
  await page.getByRole("button", { name: /Director Setup/ }).click();
  for (const id of ["directorEnableStage", "directorEnableCamera", "directorEnablePostFx"]) await page.locator(`#${id}`).uncheck();
  await page.getByRole("button", { name: /Model Routing/ }).click();
  const model = page.getByLabel("Resident director model");
  await expect(model).toHaveValue(resident);
  await expect(model).toBeDisabled();
  const openAudio = () => page.getByRole("button", { name: /Audio & Transcript/ }).click();
  const analyze = page.getByRole("button", { name: "Analyze with resident model" });
  await openAudio();
  await page.getByLabel("Transcript").fill("This is a local rehearsal transcript for testing.");
  await analyze.click();
  await expect(page.locator("#status")).toHaveText(`Plan ready for review · ${resident}`);
  await expect(page.locator("#planList")).toContainText("Opening");
  await page.getByRole("button", { name: "Approve Plan" }).click();

  await openAudio();
  for (const [mode, message] of [["unavailable", "route is unavailable"], ["changed", "resident model changed"], ["truncated", "stream ended early"]]) {
    response = mode;
    await analyze.click();
    await expect(page.locator("#status")).toContainText(message);
    await expect(page.getByRole("button", { name: "Perform", exact: true })).toBeEnabled();
  }
  await page.getByRole("button", { name: /Performance Plan/ }).click();
  await expect(page.locator("#planStatus")).toHaveText("Approved");
  await expect(page.locator("#planList")).toContainText("Opening");
  expect(requests).toHaveLength(4);
  for (const request of requests) expect(request).not.toHaveProperty("model");
  expect(mutations).toEqual([]);
  expect(errors).toEqual([]);
});

test("Stage Director cancels in-flight resident analysis and keeps transcripts editable", async ({ page, baseURL }) => {
  const { mutations } = await prepare(page, baseURL);
  let release;
  const fixture = new Promise((resolve) => { release = resolve; });
  let requests = 0;
  await page.route("**/api/llm/v1/responses/resident", async (route) => {
    requests += 1;
    await fixture;
    await route.abort().catch(() => undefined);
  });
  const transcript = page.getByLabel("Transcript");
  await transcript.fill("A transcript to keep after cancellation.");
  await page.getByRole("button", { name: "Analyze with resident model" }).click();
  await expect.poll(() => requests).toBe(1);
  await expect(transcript).toBeDisabled();
  try {
    await page.getByRole("button", { name: "Cancel analysis" }).click();
    await expect(page.locator("#status")).toHaveText("Analysis cancelled.");
  } finally {
    release();
  }
  await expect(transcript).toBeEnabled();
  await expect(transcript).toHaveValue("A transcript to keep after cancellation.");
  await expect(page.getByRole("button", { name: "Perform", exact: true })).toBeDisabled();
  expect(mutations).toEqual([]);
});

test("Stage Director rejects a partial director plan when a specialist fails", async ({ page, baseURL }) => {
  const { mutations } = await prepare(page, baseURL);
  let requests = 0;
  await page.route("**/api/llm/v1/responses/resident", (route) => {
    requests += 1;
    if (requests > 1) return route.fulfill({ status: 409, headers: guardHeaders, json: { error: "model busy" } });
    return route.fulfill({ contentType: "text/event-stream", headers: guardHeaders,
      body: event("response.output_text.delta", { delta: JSON.stringify(fixturePlan) }) + event("response.completed"),
    });
  });
  await page.getByLabel("Transcript").fill("Keep the entire director plan together.");
  await page.getByRole("button", { name: "Analyze with resident model" }).click();
  await expect(page.locator("#status")).toContainText("Gateway refused analysis (HTTP 409)");
  expect(requests).toBe(2);
  await expect(page.getByRole("button", { name: "Perform", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: /Performance Plan/ }).click();
  await expect(page.locator("#planSourceBadge")).toHaveText("No plan yet");
  expect(mutations).toEqual([]);
});
