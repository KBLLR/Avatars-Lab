import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";

const fixture = await readFile(new URL("../../../fixtures/audio/hello.wav", import.meta.url));
// The fixture has a 44-byte PCM header. Keep two seconds for fast browser tests.
const wav = Buffer.from(fixture.subarray(0, 44 + 2 * fixture.readUInt32LE(28)));
wav.writeUInt32LE(wav.length - 8, 4);
wav.writeUInt32LE(wav.length - 44, 40);
const headers = { "Access-Control-Allow-Origin": "*" };

test("Speech Stage plays alternate voices and cancels the remaining turns", async ({ page }) => {
  const requests = [];
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("http://127.0.0.1:8090/**", (route) => {
    const endpoint = new URL(route.request().url()).pathname;
    if (endpoint === "/health") {
      return route.fulfill({ headers, json: { services: { "mlx-audio": { status: "healthy" } } } });
    }
    if (endpoint === "/v1/audio/voices") {
      return route.fulfill({ headers, json: { voices: [{ name: "lullabot" }, { name: "michael" }] } });
    }
    if (endpoint === "/v1/audio/speech") {
      requests.push(route.request().postDataJSON());
      return route.fulfill({ headers, contentType: "audio/wav", body: wav });
    }
    return route.abort();
  });

  await page.goto("/speech-stage.html");
  await expect(page.locator("#speech-stage canvas")).toBeVisible();
  await expect(page.locator("#stage-status")).toHaveText("Cast ready", { timeout: 25_000 });
  await expect(page.locator('#lab-rail [aria-current="page"]')).toHaveText("SPH");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1280);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(page.getByLabel("Voice A")).toHaveValue("lullabot");
  await expect(page.getByLabel("Voice B")).toHaveValue("michael");

  const lines = page.locator("[data-dialogue]");
  await lines.nth(2).fill("");
  await lines.nth(3).fill("");
  await page.getByRole("button", { name: "Play Dialogue" }).click();
  await expect(page.locator("#speaker-a")).toHaveAttribute("data-speaking", "");
  await expect(page.locator("#speaker-b")).toHaveAttribute("data-speaking", "");
  await expect(page.locator("#stage-status")).toHaveText("Dialogue complete");
  await expect(page.getByRole("list", { name: "Completed turns" }).locator("li")).toHaveCount(2);
  expect(requests.map(({ model, voice }) => [model, voice])).toEqual([
    ["tts/qwen", "lullabot"], ["tts/qwen", "michael"],
  ]);

  await page.getByRole("button", { name: "Play Dialogue" }).click();
  await expect(page.locator("#speaker-a")).toHaveAttribute("data-speaking", "");
  const randomize = page.getByRole("button", { name: "Randomize Avatars" });
  await expect(randomize).toBeDisabled();
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(page.locator("#stage-status")).toHaveText("Dialogue stopped");
  await expect(page.locator("[data-speaking]")).toHaveCount(0);
  expect(requests).toHaveLength(3);

  const avatarA = page.getByLabel("Avatar A");
  const avatarB = page.getByLabel("Avatar B");
  const previous = [await avatarA.inputValue(), await avatarB.inputValue()];
  await lines.first().fill("Keep this line when the cast changes.");
  await randomize.click();
  const next = [await avatarA.inputValue(), await avatarB.inputValue()];
  expect(next[0]).not.toBe(next[1]);
  expect(next).not.toEqual(previous);
  await expect(page.locator("#stage-status")).toHaveText("Cast ready", { timeout: 25_000 });
  await expect(lines.first()).toHaveValue("Keep this line when the cast changes.");
  await expect(page.getByLabel("Voice A")).toHaveValue("lullabot");
  await expect(page.getByLabel("Voice B")).toHaveValue("michael");
  expect(requests).toHaveLength(3);
  expect(errors).toEqual([]);
});

test("Speech Stage drafts editable turns through the resident model and preserves them on refusal", async ({ page }) => {
  const model = "text/qwen3.5-2b-optiq-4bit";
  const draft = [
    "The rain is coming in fast.",
    "Let's set the lights inside.",
    "I'll move the first stand.",
    "I'll clear a path for you.",
  ];
  const requests = [];
  let reply = "valid";
  await page.route("http://127.0.0.1:8090/**", (route) => {
    const endpoint = new URL(route.request().url()).pathname;
    if (endpoint === "/health") {
      return route.fulfill({ headers, json: { services: { "mlx-audio": { status: "healthy" } } } });
    }
    if (endpoint === "/v1/audio/voices") {
      return route.fulfill({ headers, json: { voices: [{ name: "lullabot" }, { name: "michael" }] } });
    }
    if (endpoint === "/v1/audio/speech") {
      requests.push({ audio: route.request().postDataJSON() });
      return route.fulfill({ headers, contentType: "audio/wav", body: wav });
    }
    return route.abort();
  });
  await page.route("**/api/llm/v1/responses**", (route) => {
    const request = route.request();
    requests.push({ path: new URL(request.url()).pathname, body: request.postDataJSON() });
    if (reply === "refused") return route.fulfill({ status: 409, json: {} });
    return route.fulfill({
      headers: { "X-CoreX-Loaded-Model-Only": model, "X-CoreX-Loaded-Model-Guard": "1" },
      json: {
        model, status: "completed", output_text: JSON.stringify(reply === "valid" ? draft : ["Too short."]),
      },
    });
  });

  await page.goto("/speech-stage.html");
  await expect(page.locator("#stage-status")).toHaveText("Cast ready", { timeout: 25_000 });
  await page.getByLabel("Dialogue topic (optional)").fill("Moving a film shoot indoors because of rain");
  const generate = page.getByRole("button", { name: "Generate Dialogue" });
  const lines = page.locator("[data-dialogue]");
  await generate.click();
  await expect(page.locator("#stage-status")).toHaveText("Dialogue ready to edit or play");
  for (const [index, line] of draft.entries()) await expect(lines.nth(index)).toHaveValue(line);
  expect(requests[0]).toMatchObject({
    path: "/api/llm/v1/responses/resident",
    body: { stream: false, input: [{ role: "user", content: expect.stringContaining("film shoot") }] },
  });
  expect(requests[0].body).not.toHaveProperty("model");
  expect(requests).toHaveLength(1);
  await page.getByRole("button", { name: "Play Dialogue" }).click();
  await expect(page.locator("#stage-status")).toHaveText("Dialogue complete", { timeout: 15_000 });
  expect(requests.filter(({ audio }) => audio).map(({ audio }) => [audio.input, audio.voice])).toEqual(
    draft.map((line, index) => [line, index % 2 === 0 ? "lullabot" : "michael"]),
  );

  const edit = "The rain is coming in from the west.";
  await lines.first().fill(edit);
  reply = "invalid";
  await generate.click();
  await expect(page.locator("#stage-status")).toHaveText("The model did not return a valid four-line dialogue.");
  await expect(lines.first()).toHaveValue(edit);
  await expect(lines.last()).toHaveValue(draft[3]);

  reply = "refused";
  await generate.click();
  await expect(page.locator("#stage-status")).toContainText("No resident model was admitted");
  await expect(lines.first()).toHaveValue(edit);
  expect(requests.flatMap(({ path }) => path ? [path] : [])).toEqual(Array(3).fill("/api/llm/v1/responses/resident"));
});

test("Speech Stage keeps alternating replies and stops a pending resident turn", async ({ page }) => {
  const model = "text/qwen3.5-2b-optiq-4bit";
  const spoken = [];
  const generated = [];
  const clip = Buffer.from(wav.subarray(0, 44 + wav.readUInt32LE(28) / 4));
  clip.writeUInt32LE(clip.length - 8, 4);
  clip.writeUInt32LE(clip.length - 44, 40);
  let releasePending;
  const pending = new Promise((resolve) => { releasePending = resolve; });

  await page.route("http://127.0.0.1:8090/**", (route) => {
    const endpoint = new URL(route.request().url()).pathname;
    if (endpoint === "/health") {
      return route.fulfill({ headers, json: { services: { "mlx-audio": { status: "healthy" } } } });
    }
    if (endpoint === "/v1/audio/voices") {
      return route.fulfill({ headers, json: { voices: [{ name: "lullabot" }, { name: "michael" }] } });
    }
    if (endpoint === "/v1/audio/speech") {
      spoken.push(route.request().postDataJSON());
      return route.fulfill({ headers, contentType: "audio/wav", body: clip });
    }
    return route.abort();
  });
  await page.route("**/api/llm/v1/responses**", async (route) => {
    const request = route.request();
    expect(new URL(request.url()).pathname).toBe("/api/llm/v1/responses/resident");
    const body = request.postDataJSON();
    expect(body).not.toHaveProperty("model");
    expect(body.stream).toBe(false);
    const turn = generated.length + 1;
    const context = JSON.parse(body.input[0].content);
    generated.push({ context, text: `Reply ${turn} about the rain.` });
    if (turn === 11) {
      await pending;
      await route.abort().catch(() => {});
      return;
    }
    await route.fulfill({
      headers: { "X-CoreX-Loaded-Model-Only": model, "X-CoreX-Loaded-Model-Guard": "1" },
      json: { model, status: "completed", output_text: generated[turn - 1].text },
    });
  });

  await page.goto("/speech-stage.html");
  await expect(page.locator("#stage-status")).toHaveText("Cast ready", { timeout: 25_000 });
  await page.getByLabel("Dialogue topic (optional)").fill("Moving a shoot indoors");
  const script = page.locator("[data-dialogue]");
  const original = await script.first().inputValue();
  const names = [await page.locator("#speaker-a").textContent(), await page.locator("#speaker-b").textContent()];
  const start = page.getByRole("button", { name: "Start Conversation" });
  const stop = page.getByRole("button", { name: "Stop", exact: true });
  const transcript = page.getByRole("list", { name: "Completed turns" }).locator("li");
  try {
    await start.click();
    await expect(start).toBeDisabled();
    await expect(page.getByRole("button", { name: "Generate Dialogue" })).toBeDisabled();
    await expect.poll(() => generated.length, { timeout: 20_000 }).toBe(11);
    await expect(transcript).toHaveCount(10);
    await expect(transcript.last()).toContainText("Reply 10 about the rain.");

    for (const [index, turn] of generated.entries()) {
      expect(turn.context).toEqual({
        topic: "Moving a shoot indoors",
        speaker: names[index % 2],
        listener: names[(index + 1) % 2],
        history: generated.slice(Math.max(0, index - 8), index).map(({ context, text }) =>
          ({ speaker: context.speaker, text })),
      });
    }
    const canceled = page.waitForEvent("requestfailed", {
      predicate: (request) => new URL(request.url()).pathname === "/api/llm/v1/responses/resident",
    });
    await stop.click();
    await canceled;
    await expect(page.locator("#stage-status")).toHaveText("Conversation stopped");
    await expect(start).toBeEnabled();
    await expect(stop).toBeDisabled();
    await expect(script.first()).toHaveValue(original);
    expect(spoken.map(({ model, voice, input }) => [model, voice, input])).toEqual(
      generated.slice(0, 10).map(({ text }, index) => ["tts/qwen", index % 2 === 0 ? "lullabot" : "michael", text]),
    );
    expect(generated).toHaveLength(11);
  } finally {
    releasePending();
  }
});
