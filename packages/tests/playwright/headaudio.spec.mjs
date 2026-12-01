import { test, expect } from "@playwright/test";

test("HeadAudio emits viseme values", async ({ page }) => {
  await page.goto("/gemma-avatar.html", { waitUntil: "domcontentloaded" });
  await page.getByRole("link", { name: "HeadAudio diagnostics" }).click();
  await expect(page.getByRole("link", { name: "Gemma Speech" }).first()).toHaveAttribute("href", "/gemma-avatar.html");
  await expect(page.getByRole("status")).toHaveText("Ready to run");
  await page.getByRole("button", { name: "Run speech sample" }).click();

  await page.waitForFunction(() => {
    const result = window.__headaudioResult;
    return result?.ready || (result?.errors && result.errors.length > 0);
  }, undefined, { timeout: 25000 });

  const result = await page.evaluate(() => {
    const data = window.__headaudioResult || {};
    return {
      ready: data.ready,
      eventCount: data.eventCount,
      keyCount: data.keys?.size || 0,
      errors: data.errors || []
    };
  });

  expect(result.errors, `HeadAudio errors: ${result.errors.join(" | ")}`).toHaveLength(0);
  expect(result.ready).toBeTruthy();
  expect(result.eventCount).toBeGreaterThanOrEqual(6);
  expect(result.keyCount).toBeGreaterThanOrEqual(2);
  await expect(page.getByRole("status")).toHaveText("Viseme check passed");
  await expect(page.getByRole("button", { name: "Run speech sample" })).toBeEnabled();
});
