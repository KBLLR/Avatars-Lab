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
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(page.locator("#stage-status")).toHaveText("Dialogue stopped");
  await expect(page.locator("[data-speaking]")).toHaveCount(0);
  expect(requests).toHaveLength(3);
  expect(errors).toEqual([]);
});
