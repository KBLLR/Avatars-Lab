import { expect, test } from "@playwright/test";
import { copyFile, readFile, readdir } from "node:fs/promises";
import { join } from "node:path";

test.beforeEach(async ({ page, baseURL }) => {
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    return url.origin === new URL(baseURL).origin && !url.pathname.startsWith("/api/")
      ? route.continue()
      : route.abort();
  });
});

test("Human Generator opens from the catalog and reports a failed export", async ({ page }) => {
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator('.case-tile[data-case-id="hg-harness"]')).toHaveAttribute("href", "/hg-harness.html");
  await page.goto("/hg-harness.html", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "Human Generator" })).toBeVisible();
  await page.locator("#hg-drawer > summary").click();
  const run = page.getByRole("button", { name: "Validate and play batch" });
  await expect(run).toBeDisabled();
  await page.getByLabel("Private HG batch files").setInputFiles({
    name: "batch.json", mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ blender: "test", humgen: "test", avatars: [
      { id: "fixture", export: "fail", error: "Fixture export failure" },
    ] })),
  });
  await run.click();
  await expect(page.locator("#hg-status")).toHaveText("0/1 avatars passed");
  await expect(page.getByRole("listitem").filter({ hasText: "fixture" })).toContainText("Fixture export failure");
  await expect(page.getByRole("button", { name: "Save report" })).toBeEnabled();
});

test("private HG export reaches TalkingHead with the offline speech fixture", async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  const folder = process.env.HG_TEST_BATCH;
  if (!folder) {
    // Fail loudly: a green run must never mean the generated-avatar check was silently skipped.
    // Set HG_TEST_ALLOW_SKIP=1 to skip on purpose (for example in CI without Blender output).
    test.skip(process.env.HG_TEST_ALLOW_SKIP === "1", "Skipped on purpose: HG_TEST_ALLOW_SKIP=1 and no HG_TEST_BATCH.");
    throw new Error("HG_TEST_BATCH is not set. Point it at a generated var/hg-out/batch-* folder.");
  }
  const contract = JSON.parse(await readFile(new URL("../../../scripts/avatars/hg-contract.json", import.meta.url), "utf8"));
  const report = JSON.parse(await readFile(join(folder, "batch.json"), "utf8"));
  const files = (await readdir(folder)).filter((name) => name === "batch.json" || name.endsWith(".glb"));
  await page.goto("/hg-harness.html", { waitUntil: "domcontentloaded" });
  await page.locator("#hg-drawer > summary").click();
  await page.getByLabel("Private HG batch files").setInputFiles(files.map((file) => join(folder, file)));
  await page.getByRole("button", { name: "Validate and play batch" }).click();
  await expect(page.getByRole("button", { name: "Save report" })).toBeEnabled({ timeout: 150_000 });
  await expect(page.getByRole("list").getByRole("listitem")).toHaveCount(report.avatars.length);
  expect(report.avatars.some(({ export: value }) => value === "pass")).toBe(true);
  for (const row of report.avatars.filter(({ export: value }) => value === "pass")) {
    const item = page.getByRole("listitem").filter({ hasText: row.id });
    await expect(item).toContainText("PASS");
    await expect(item).toContainText("Skeleton pass · ARKit pass · Visemes pass · Playback pass");
  }
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save report" }).click();
  const saved = testInfo.outputPath("hg-harness-report.json");
  await (await download).saveAs(saved);
  const result = JSON.parse(await readFile(saved, "utf8"));
  expect(result.avatars).toHaveLength(report.avatars.length);
  for (const row of result.avatars.filter(({ export: value }) => value === "pass")) {
    expect(row.pass, row.id).toBe(true);
    expect(row.arkit.missing, row.id).toEqual([]);
    expect(row.speakingVisemes, row.id).toEqual(expect.arrayContaining(contract.expectedSpeakingVisemes));
  }
  if (process.env.HG_TEST_REPORT) await copyFile(saved, process.env.HG_TEST_REPORT);
});
