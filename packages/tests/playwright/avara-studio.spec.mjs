import { test, expect } from "@playwright/test";

// Opt-in coverage of the actual installed HG library. Do not copy private media
// into the test tree, contact live services or send a build to Blender.
test.beforeEach(async ({ page, baseURL }) => {
  test.skip(process.env.AVARA_PRIVATE_QA !== "1", "Requires an isolated preview with one local HG build.");
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.protocol === "data:" || url.protocol === "blob:") return route.continue();
    if (url.origin !== new URL(baseURL).origin ||
        (url.pathname.startsWith("/api/") && !url.pathname.startsWith("/api/avara/"))) return route.abort();
    if (route.request().method() !== "GET") return route.abort();
    return route.continue();
  });
});

test("edit a private human, review the version request and discard without changing the source", async ({ page }) => {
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

test("hover to style the human, save a print locally and restore the original", async ({ page }) => {
  test.setTimeout(100_000);
  await page.setViewportSize({ width: 1376, height: 926 });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", m => { if (/shader error|VALIDATE_STATUS false/i.test(m.text())) errors.push(m.text()); });
  const open = async () => {
    await page.goto("/hg-harness.html", { waitUntil: "domcontentloaded" });
    await page.locator(".avara-card[data-source=local]").first().click();
    await expect(page.locator("#avara-avatar")).toHaveAttribute("data-state", "idle", { timeout: 30000 });
  };
  await open();
  const panel = page.locator("#avara-feature"), print = panel.locator("#avara-print");
  const stage = page.locator("#avara-avatar canvas");
  const bounds = await stage.boundingBox();
  const hover = async (key, x, y) => {
    await page.mouse.move(x, y);
    await expect(panel).toBeVisible();
    await expect(panel).toHaveAttribute("data-active", key);
    await expect(panel.locator("#studio-floating button[data-item] img").first()).toBeVisible();
    await expect.poll(() => panel.locator("#studio-floating img").first().evaluate(img => img.naturalWidth)).toBeGreaterThan(0);
  };
  // Check the gap between the hip and knee independently of the markers.
  await hover("trousers", bounds.x + bounds.width * .45, bounds.y + bounds.height * .64);
  const hoverMarker = async key => {
    // Capture the projected landmark after the next animation frame. A fixed
    // scalp coordinate can land on the brow of a taller or moving human.
    await panel.locator("#avara-region").selectOption(key);
    const marker = page.locator(`#avara-leader [data-anchor="${key}"] circle`);
    await expect(marker).toBeVisible();
    const rect = await marker.boundingBox();
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await hover(key, rect.x + rect.width / 2, rect.y + rect.height / 2);
  };
  await hoverMarker("footwear");
  await hoverMarker("outfit");
  const card = panel.locator("#studio-floating button[data-item][aria-pressed=false]").first();
  const value = await card.getAttribute("data-item");
  await card.click();
  await expect(page.locator("#studio-list [data-item][aria-pressed=true]")).toHaveAttribute("data-item", value);
  await expect(page.locator("#avara-build")).toBeEnabled();
  const image = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 32;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#00ff44";
    ctx.fillRect(4, 4, 24, 24);
    return canvas.toDataURL().split(",")[1];
  });
  await print.locator("input[type=file]").setInputFiles({ name: "test.png", mimeType: "image/png", buffer: Buffer.from(image, "base64") });
  await expect(print.locator("output")).toContainText("test.png");
  await print.getByLabel("Tile fabric").check();
  await print.getByLabel("Across").fill("3");
  await print.getByLabel("Scale").fill("28");
  await print.getByLabel("Opacity").fill("76");
  await print.locator("[data-print=save]").click();
  await expect(print.locator("output")).toContainText("Saved");
  await hoverMarker("hair");
  await expect(print).toBeHidden();
  await page.locator('#avara-camera [data-view="head"]').click();
  await panel.locator('[data-feature="brows"]').click();
  await panel.getByLabel("Density").fill("81");
  await panel.getByLabel("Arch").fill("38");
  await panel.locator("[data-brow-set]").selectOption("Eyebrows_001");
  await panel.getByText("Restore original brows").click();
  await expect(panel.getByLabel("Density")).toHaveValue("0");
  for (const key of ["eyes", "nose", "cheeks", "mouth", "jaw"]) {
    await panel.locator("#avara-region").selectOption(key);
    await expect(page.locator("#avara-leader [data-anchor=" + key + "] circle")).toBeVisible();
    await expect(page.locator("#avara-shape")).toBeEnabled();
  }
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await open();
  await page.click("#avara-inspect");
  await expect(print.locator("output")).toContainText("test.png");
  await expect(print.getByLabel("Tile fabric")).toBeChecked();
  await expect(print.getByLabel("Opacity")).toHaveValue("76");
  await print.locator("[data-print=clear]").click();
  await print.locator("[data-print=save]").click();
  await expect(print.locator("output")).toContainText("Saved");
  await expect(print.locator("[data-adjust]")).toBeHidden();
  await expect(page.locator("#avara-build")).toBeDisabled();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});

test("eye controls distinguish skinned lashes from a legacy recipe upgrade", async ({ page }) => {
  const { humans } = await (await page.request.get("/api/avara/humans")).json();
  const fresh = humans.find(h => h.metadata?.report?.eyelashes?.blinkBound);
  const legacy = humans.find(h => h.spec && !h.metadata?.report?.eyelashes);
  test.skip(!fresh || !legacy, "Needs a private lash build and a pre-lash recipe");
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", m => { if (/shader error|VALIDATE_STATUS false/i.test(m.text())) errors.push(m.text()); });
  await page.goto("/hg-harness.html", { waitUntil: "domcontentloaded" });
  const open = async human => {
    await page.locator(`.avara-card[data-human-id="${human.id}"]`).click();
    await expect(page.locator("#avara-avatar")).toHaveAttribute("data-human-id", human.id);
    await expect(page.locator("#avara-avatar")).toHaveAttribute("data-state", "idle", { timeout: 30000 });
    await page.click('#avara-camera [data-view="head"]');
  };
  const strength = page.locator('#avara-lashes input[type="range"]');
  const upgrade = page.locator("#avara-add-lashes");
  await open(fresh);
  await expect(upgrade).toBeHidden();
  await strength.fill("42");
  await expect(strength).toHaveValue("42");
  await expect(page.locator("#avara-build")).toBeDisabled();
  await page.keyboard.press("Escape");
  await page.click("[data-studio=live]");
  const blink = page.locator('[data-morph="eyeBlink"]');
  await blink.fill("100");
  await blink.fill("0");
  await open(legacy);
  await expect(strength).toBeHidden();
  await expect(upgrade).toBeVisible();
  await upgrade.check();
  await expect(page.locator("#avara-build")).toBeEnabled();
  const request = page.waitForRequest(r => r.method() === "POST" && r.url().endsWith("/api/avara/build"));
  await page.click("#avara-build");
  // The suite blocks POSTs. Validate custody without running another bake.
  expect((await request).postDataJSON()).toEqual({ parentId: legacy.id, spec: legacy.spec });
  expect(errors).toEqual([]);
});
