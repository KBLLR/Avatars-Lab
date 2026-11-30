import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";

const wav = await readFile(new URL("../../../fixtures/audio/hello.wav", import.meta.url));
const pcm = Buffer.alloc(9600);
const residentModel = "text/gpt-oss-20b-optiq-4bit";
const headers = { "Access-Control-Allow-Origin": "*" };
const voices = [{ name: "lullabot" }, { name: "rosa_lia" }];

test.use({
  launchOptions: {
    args: [
      "--autoplay-policy=no-user-gesture-required",
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
    ],
  },
});

const models = [
  { id: "text/other-chat", is_default: true },
  { id: residentModel },
  { id: "stt/whisper", is_default: true },
  { id: "tts/qwen", is_default: true },
  { id: "tts/kokoro" },
  { id: "tts/chatterbox" },
];

async function mountGatewayFixture(page, { audioStatus = "healthy" } = {}) {
  const calls = [];
  await page.route("http://127.0.0.1:8090/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    const json = (body) => route.fulfill({ headers, json: body });
    const media = (body, contentType, extra = {}) =>
      route.fulfill({ headers: { ...headers, ...extra }, body, contentType });
    if (path === "/health") {
      return json({
        status: "healthy",
        services: {
          "mlx-llm": { status: "healthy", model_loaded: true, current_model: residentModel },
          "mlx-audio": { status: audioStatus },
        },
      });
    }
    if (path === "/v1/models") return json({ data: models });
    if (path === "/v1/audio/voices") return json({ voices });
    if (path === "/v1/audio/transcriptions") {
      const body = route.request().postData();
      calls.push({ path, body });
      return json({ text: "Read the stage." });
    }
    if (route.request().method() === "POST") {
      calls.push({ path, body: route.request().postDataJSON() });
      if (path === "/v1/responses") return json({ id: "resp_preview", output_text: "Ready for rehearsal." });
      if (path === "/v1/audio/speech") return media(wav, "audio/wav");
      if (path === "/v1/audio/speech/stream") {
        return media(pcm, "application/octet-stream", { "X-Sample-Rate": "24000" });
      }
    }
    return route.fulfill({ status: 404, headers });
  });
  return calls;
}

test("Gemma Speech sends Qwen stream and full-WAV requests through the same Gateway", async ({ page }) => {
  const calls = await mountGatewayFixture(page);
  await page.goto("/gemma-avatar.html");
  await expect(page.locator("#avatar canvas")).toBeVisible();
  await expect(page.locator('#lab-rail [aria-current="page"]')).toHaveText("GEM");
  await expect(page.locator("#speech-gateway")).toHaveText("Audio online");
  await expect(page.locator("#voice-options option")).toHaveCount(2);
  await page.getByRole("combobox", { name: "Voice", exact: true }).fill("rosa_lia");
  await page.getByRole("button", { name: "Stream", exact: true }).click();
  await expect(page.locator("#m-audio")).toHaveText("0.20s");
  await page.getByRole("button", { name: "Full WAV", exact: true }).click();
  await expect(page.locator("#status")).toHaveText("Playing full WAV");
  await expect(page.locator("#m-ttfa")).toHaveText(/^\d+\.\d+s$/);
  expect(calls.map(({ path, body }) => [path, body.model, body.voice])).toEqual([
    ["/v1/audio/speech/stream", "tts/qwen", "rosa_lia"],
    ["/v1/audio/speech", "tts/qwen", "rosa_lia"],
  ]);
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(page.locator("#status")).toHaveText("Stopped.");
});

test("Multimodal Chat uses the resident Gateway model and sends the selected voice", async ({ page }) => {
  const calls = await mountGatewayFixture(page);
  await page.goto("/multi-modal.html");
  await expect(page.locator("#avatar canvas")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('#lab-rail [aria-current="page"]')).toHaveText("MLT");
  await expect(page.locator("#canvasStatus")).toHaveText("Gateway · LLM and Audio online");
  await page.getByText("Models", { exact: true }).click();
  await expect(page.getByLabel("Chat model")).toHaveValue(residentModel);
  await expect(page.getByLabel("Transcription model")).toHaveValue("stt/whisper");
  await expect(page.getByLabel("Speech model")).toHaveValue("tts/qwen");
  await page.getByLabel("TTS Voice").selectOption("rosa_lia");
  await page.getByRole("button", { name: "Start Session" }).click();
  await page.getByRole("textbox", { name: "Message" }).fill("Check the stage.");
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page.getByRole("log")).toContainText("Ready for rehearsal.");
  await expect.poll(() => calls.length).toBe(2);
  expect(calls[0]).toMatchObject({
    path: "/v1/responses",
    body: { model: residentModel, input: [{ role: "user", content: "Check the stage." }] },
  });
  expect(calls[1]).toMatchObject({
    path: "/v1/audio/speech",
    body: { model: "tts/qwen", voice: "rosa_lia", input: "Ready for rehearsal." },
  });
});

test("Multimodal Chat keeps text available when the Gateway reports Audio offline", async ({ page }) => {
  await mountGatewayFixture(page, { audioStatus: "offline" });
  await page.goto("/multi-modal.html");
  await expect(page.locator("#canvasStatus")).toHaveText("Gateway · Audio offline, text available");
  await page.getByRole("button", { name: "Start Session" }).click();
  await expect(page.getByRole("button", { name: "Send message" })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Hold to talk" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Auto VAD" })).toBeDisabled();
});

test("opens the microphone in push-to-talk and sends a WAV to the selected STT route", async ({ page }) => {
  const calls = await mountGatewayFixture(page);
  await page.goto("/multi-modal.html");
  await expect(page.locator("#status")).toHaveText("Avatar ready");
  await page.getByRole("button", { name: "Start Session" }).click();
  const mic = page.getByRole("button", { name: "Hold to talk" });
  await mic.focus();
  await page.keyboard.down("Space");
  try {
    await expect(page.locator("#status")).toHaveText("Recording...");
    await page.waitForFunction(() => document.getElementById("recordBtn").classList.contains("recording"));
    await page.waitForTimeout(350);
  } finally {
    await page.keyboard.up("Space");
  }
  await expect(page.getByRole("log")).toContainText("Read the stage.");
  expect(calls[0].path).toBe("/v1/audio/transcriptions");
  expect(calls[0].body).toContain("stt/whisper");
  expect(calls[0].body).toContain("RIFF");
});
