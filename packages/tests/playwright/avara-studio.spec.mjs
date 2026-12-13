import { test, expect } from "@playwright/test";

// Opt-in coverage of the actual installed HG library. Do not copy private media
// into the test tree, contact live services or send a build to Blender.
test("edit a private human, review the version request and discard without changing the source", async ({ page, baseURL }) => {
  test.skip(process.env.AVARA_PRIVATE_QA !== "1", "Requires an isolated preview with one local HG build.");
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.protocol === "data:" || url.protocol === "blob:") return route.continue();
    if (url.origin !== new URL(baseURL).origin ||
        (url.pathname.startsWith("/api/") && !url.pathname.startsWith("/api/avara/"))) return route.abort();
    if (route.request().method() !== "GET") return route.abort();
    return route.continue();
  });
  const read = async () => (await (await page.request.get("/api/avara/humans")).json()).humans;
  const [original] = await read();
  expect(original?.spec).toBeTruthy();
  await page.goto("/hg-harness.html", { waitUntil: "domcontentloaded" });
  await page.locator(".avara-card[data-source=local]").first().click();
  await expect(page.locator("#avara-avatar")).toHaveAttribute("data-state", "idle", { timeout: 25000 });
  const card = page.locator('#studio-list button[data-item][aria-pressed=false]').first();
  await expect.poll(() => card.locator("img").evaluate(img => img.naturalWidth)).toBeGreaterThan(0);
  expect(await card.evaluate(node => node.scrollHeight <= node.clientHeight + 1)).toBe(true);
  const selected = await card.getAttribute("data-item");
  await card.click();
  await page.click("[data-studio=live]");
  await page.getByText("Separate sides", { exact: true }).click();
  await page.locator('[data-morph="eyeWideLeft"]').fill("32");
  await expect(page.locator('[data-morph="eyeWideRight"]')).toHaveValue("0");
  await page.locator("#studio-iris").fill("#257f8c");
  await expect(page.locator("#studio-change")).toContainText("Iris preview");
  await page.click("#studio-namer");
  const suggestion = page.locator("#studio-proposals button").first();
  const proposed = await suggestion.innerText();
  await suggestion.click();
  await page.click("[data-studio=recipe]");
  await page.selectOption("#studio-section", "face");
  await page.locator('#studio-list input[aria-label="Nose bridge width"]').press("ArrowRight");
  await expect(page.locator("#avara-save")).toBeDisabled();
  const post = page.waitForRequest(req => req.method() === "POST" && req.url().endsWith("/api/avara/build"));
  await page.click("#avara-build");
  const body = (await post).postDataJSON();
  expect(body.parentId).toBe(original.id);
  expect(body.spec.name).toBe(proposed);
  expect(body.spec.clothing.outfit.item).toBe(selected);
  expect(body.spec.eyes.irisColor).toBe("#257f8c");
  expect(body.spec.face.nose_bridge_width).not.toBe(original.spec.face?.nose_bridge_width);
  await page.click("#avara-discard");
  await expect(page.locator("#studio-name")).toHaveValue(original.spec.name);
  await expect(page.locator("#avara-build")).toBeDisabled();
  expect((await read())[0]).toEqual(original);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
