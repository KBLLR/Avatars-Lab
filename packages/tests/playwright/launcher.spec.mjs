import { expect, test } from "@playwright/test";

test("launcher exposes the canonical harness roster and runtime state", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));

  await page.goto("/");
  await expect(page.locator(".wordmark")).toContainText("Avatar Labs");
  await expect(page.locator(".case-tile")).toHaveCount(14);
  await expect(page.getByRole("navigation", { name: "Avatar Labs navigation" })
    .getByRole("link", { name: "All Avatar Labs cases" })).toHaveAttribute("aria-current", "page");
  await expect(page.locator('[data-case-id="gemma-avatar"]')).toBeVisible();
  await expect(page.locator('[data-case-id="corex-head"]')).toBeVisible();
  await expect(page.locator('[data-case-id="musetalk-chat"]')).toHaveAttribute("href", "/musetalk-chat.html");
  await expect(page.locator("#case-count")).toHaveText("14 harnesses");
  await page.waitForFunction(() => window.__avatarLabsLauncherResult?.ready === true);

  const result = await page.evaluate(() => window.__avatarLabsLauncherResult);
  expect(result.cases).toBe(14);
  expect(["webgpu", "webgl-fallback"]).toContain(result.renderer);
  expect(errors).toEqual([]);
});

test("launcher remains contained at desktop and mobile widths", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 620 });
  await page.goto("/");
  expect(await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.scrollHeight])).toEqual([1440, 620]);
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to harnesses" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("main")).toBeFocused();

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator(".case-tile").first()).toBeVisible();
  expect(await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.scrollHeight])).toEqual([390, 844]);
});

test("review galleries open from their parent cases", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator('[data-case-id="talking-portrait"], [data-case-id="character-gallery"]')).toHaveCount(0);
  await page.locator('[data-case-id="musetalk"]').click();
  await page.getByRole("link", { name: "Open Talking Portrait Gallery" }).click();
  await expect(page).toHaveURL(/\/talking-portrait\.html$/);
  await expect(page.getByRole("navigation", { name: "Avatar Labs navigation" })
    .getByRole("link", { name: "MuseTalk MLX", exact: true })).toHaveAttribute("aria-current", "location");
  await expect(page.getByRole("link", { name: "Back to MuseTalk MLX" })).toBeVisible();
  await page.getByRole("link", { name: "Back to MuseTalk MLX" }).click();
  await expect(page).toHaveURL(/\/musetalk\.html$/);
  await page.goto("/mocap-lab.html");
  await page.getByRole("link", { name: "Open Rigged Character Gallery" }).click();
  await expect(page).toHaveURL(/\/gallery\.html$/);
  await expect(page.getByRole("navigation", { name: "Avatar Labs navigation" })
    .getByRole("link", { name: "Mocap Lab", exact: true })).toHaveAttribute("aria-current", "location");
  await page.getByRole("link", { name: "Back to Mocap Lab" }).click();
  await expect(page).toHaveURL(/\/mocap-lab\.html$/);
});

test("Portal previews load once when selected in the gallery or Rigging Vault", async ({ page }) => {
  const characters = ["portal-one", "portal-two"].map((id) => ({
    id,
    title: id,
    modelUrl: `/test-models/${id}.gltf`,
  }));
  const modelRequests = [];
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/avatars/runtime-manifest.json", (route) => route.fulfill({ json: { avatars: [] } }));
  await page.route("**/api/rigging-portal/ops/dashboard.json", (route) => route.fulfill({ json: { characters } }));
  await page.route("**/api/rigging-portal/api/motion-evidence/actionforge-playable/character-bindings.json",
    (route) => route.fulfill({ json: { characters: {} } }));
  await page.route("**/api/motion/v1/motion/targets", (route) => route.fulfill({ json: { targets: [] } }));
  await page.route("**/api/rigging-portal/test-models/*.gltf", (route) => {
    modelRequests.push(new URL(route.request().url()).pathname.split("/").pop());
    return route.fulfill({ json: { asset: { version: "2.0" }, scene: 0, scenes: [{}] } });
  });

  await page.goto("/gallery.html");
  await expect(page.locator("#runtimeBadge")).toHaveText("STATIC MESH", { timeout: 6000 });
  await page.getByRole("button", { name: "Rigging Portal Armatures" }).click();
  await page.locator('[data-avatar-id="portal-two"]').click();
  await expect(page.locator("#inspectorTitle")).toHaveText("portal-two");
  await expect(page.locator("#runtimeBadge")).toHaveText("STATIC MESH");

  await page.getByRole("button", { name: "Rigging Vault" }).click();
  await page.locator('[data-vault-select="portal-one"]').click();
  await expect(page.locator("#inspectorTitle")).toHaveText("portal-one");
  await expect(page.locator("#runtimeBadge")).toHaveText("STATIC MESH");
  expect(modelRequests).toEqual(["portal-one.gltf", "portal-two.gltf", "portal-one.gltf"]);
  expect(errors).toEqual([]);
});
