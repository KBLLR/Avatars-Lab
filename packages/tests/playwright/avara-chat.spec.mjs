import { expect, test } from "@playwright/test";

// AVARA Humans on Demand. The Core-X Gateway (:8090) and Warehouse (:5202) are mocked with route
// interception, so no live service is contacted. The build hits the real dev endpoint (Blender headless).
const GATEWAY = "http://127.0.0.1:8090";
const WAREHOUSE = "http://127.0.0.1:5202";
const shots = process.env.AVARA_SCREENSHOTS || "/tmp";

test.use({
  permissions: ["microphone"],
  launchOptions: { args: ["--autoplay-policy=no-user-gesture-required", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] },
});

const cors = {
  "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
  "Access-Control-Expose-Headers": "X-CoreX-Loaded-Model-Only, X-CoreX-Loaded-Model-Guard, X-Sample-Rate",
};
const turn = (body) => ({ status: "completed", model: "text/mock-avara", output_text: JSON.stringify(body) });
const pcm = () => {
  const samples = 24000 * 0.3;
  const buffer = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i += 1) buffer.writeInt16LE(Math.round(Math.sin(i / 8) * 8000), i * 2);
  return buffer;
};

test("AVARA talks a human into existence, builds it, shows it idle, and saves it", async ({ page, baseURL }) => {
  test.setTimeout(420_000);
  const saved = [];
  const gatewayCalls = [];
  const transcriptionUrls = [];
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname.endsWith("/v1/audio/transcriptions")) {
      transcriptionUrls.push(url.href);
      return route.fulfill({ headers: cors, json: { text: "add a full beard" } });
    }
    // Never let the dev proxy forward to the live Gateway; only the AVARA build endpoint is real.
    if (url.origin === new URL(baseURL).origin && !url.pathname.startsWith("/api/llm/")) return url.pathname.startsWith("/api/") && !url.pathname.startsWith("/api/avara/") ? route.abort() : route.continue();
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    if (url.origin === GATEWAY || url.pathname.startsWith("/api/llm/")) {
      url.pathname = url.pathname.replace(/^\/api\/llm/, "");
      gatewayCalls.push(url.pathname);
      if (url.pathname.endsWith("/health")) return route.fulfill({ headers: cors, json: { status: "ok", services: {
        "mlx-llm": { status: "healthy", model_loaded: true, current_model: "text/mock-avara" }, "mlx-audio": { status: "healthy" } } } });
      if (url.pathname === "/v1/audio/speech/stream") return route.fulfill({ headers: { ...cors, "Content-Type": "application/octet-stream", "X-Sample-Rate": "24000" }, body: pcm() });
      if (url.pathname === "/v1/audio/transcriptions") return route.fulfill({ headers: cors, json: { text: "add a full beard" } });
      if (url.pathname.endsWith("/v1/responses/resident")) {
        const input = request.postDataJSON().input;
        const last = input.filter(({ role }) => role === "user").at(-1)?.content ?? "";
        const headers = { ...cors, "X-CoreX-Loaded-Model-Only": "text/mock-avara", "X-CoreX-Loaded-Model-Guard": "1" };
        let body = { message: "Okay.", options: [] };
        if (/Hi AVARA/u.test(last)) body = { message: "Hi, I'm AVARA. Let's make a man in his thirties. What build?", options: [
          { label: "Athletic", vocabularyId: "athletic" }, { label: "Slim", vocabularyId: "slim" }, { label: "Stocky", vocabularyId: "stocky" }],
          specPatch: { gender: "male", age: { years: 35 } } };
        else if (/I choose: Athletic/u.test(last)) body = { message: "Athletic it is. Hair?", options: [
          { label: "Buzz cut", vocabularyId: "hair-buzzcut" }, { label: "Short curly", vocabularyId: "hair-short-curly" }], specPatch: {} };
        else if (/beard/u.test(last)) body = { message: "A full beard, noted. How tall?", options: [{ label: "Full beard", vocabularyId: "beard-full" }], specPatch: {} };
        else if (/185/u.test(last)) body = { message: "An athletic man, 35, 185 cm, buzz cut. Shall I build him?", options: [],
          specPatch: { height: { cm: 185 }, name: "AVARA test man" }, ready: true };
        return route.fulfill({ headers, json: turn(body) });
      }
      return route.abort();
    }
    if (url.origin === WAREHOUSE) {
      if (url.pathname === "/query") return route.fulfill({ headers: cors, json: { items: saved } });
      if (url.pathname.startsWith("/item/")) return route.fulfill({ status: 404, headers: cors, json: { detail: "not found" } });
      if (url.pathname === "/publish" && request.method() === "POST") {
        const body = request.postDataBuffer().toString("latin1");
        const metadata = JSON.parse(/name="metadata"\r\n\r\n([^\r]*)\r\n/u.exec(body)[1]);
        saved.push({ id: metadata.id, display_name: metadata.display_name, filename: metadata.filename, capabilities: metadata.capabilities, modified_at: new Date().toISOString() });
        return route.fulfill({ headers: cors, json: { id: metadata.id, metadata } });
      }
      return route.abort();
    }
    return route.abort();
  });

  await page.goto("/hg-harness.html", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "Human Generator" })).toBeVisible();
  await expect(page.locator("#avara-orb canvas")).toBeVisible();
  await expect(page.locator("#avara-mode")).toContainText("Core-X Gateway (text/mock-avara)");
  await expect(page.locator("#avara-message")).toContainText("Hi, I'm AVARA");
  await expect.poll(() => page.evaluate(() => document.querySelector("#avara-orb canvas")?.width ?? 0)).toBeGreaterThan(0);
  await page.screenshot({ path: shots + "/avara-hg-initial.png" });

  await page.getByRole("button", { name: "Athletic" }).click();
  await expect(page.locator("#avara-message")).toContainText("Athletic it is");
  await expect(page.locator("#avara-spec-summary")).toContainText("athletic");
  await page.getByRole("button", { name: "Buzz cut" }).click();
  await page.screenshot({ path: shots + "/avara-hg-chat.png" });

  const talk = page.getByRole("button", { name: "Talk" });
  await talk.click();
  await expect(page.locator("#avara-talk")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#avara-stage")).toHaveAttribute("data-mode", "listening");
  await page.waitForTimeout(800);
  await page.locator("#avara-talk").click();
  await expect(page.locator("#avara-talk")).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator("#avara-message")).toContainText("A full beard, noted");
  await page.getByRole("button", { name: "Full beard" }).click();

  await page.getByLabel("Message AVARA").fill("make him 185 cm");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.locator("#avara-message")).toContainText("Shall I build him?");
  await expect(page.locator("#avara-spec-summary")).toContainText("185 cm");
  const build = page.locator("#avara-build");
  await expect(build).toBeEnabled();
  await build.click();
  await expect(page.locator("#avara-stage")).toHaveAttribute("data-mode", "building");
  await expect(page.locator("#avara-progress")).toBeVisible();
  await expect(page.locator("#avara-avatar")).toHaveAttribute("data-state", "idle", { timeout: 360_000 });
  await expect(page.locator("#avara-avatar")).toHaveAttribute("data-idle", "mixamo");
  await expect(page.locator("#avara-message")).toContainText("AVARA test man");
  const card = page.locator(".avara-card").filter({ hasText: "AVARA test man" }).first();
  await expect(card).toBeVisible();
  // Same spec, already built: Build stays off until something changes.
  await expect(build).toBeDisabled();
  await page.screenshot({ path: shots + "/avara-hg-built.png" });

  await page.locator("#avara-save").click();
  await expect(page.locator("#avara-message")).toContainText("Saved AVARA test man to the Warehouse");
  expect(saved).toHaveLength(1);
  expect(saved[0].id).toMatch(/^avatar-labs-human-avara-\d{8}-\d{6}$/u);
  expect(saved[0].capabilities.human_spec.name).toBe("AVARA test man");
  await expect(page.locator('.avara-card[data-source="warehouse"]').first()).toContainText("Saved");
  expect(gatewayCalls).toContain("/v1/responses/resident");
  expect(transcriptionUrls).toEqual([new URL("/api/audio/v1/audio/transcriptions", baseURL).href]);
  await page.locator('#avara-camera [data-view="head"]').click();
  await expect(page.locator("#avara-expression")).toBeEnabled();
  await page.locator("#avara-expression").press("End");
  await expect(build).toBeDisabled();
  await page.locator('[data-feature="nose"]').click();
  await expect(page.locator('#avara-leader [data-anchor="nose"] circle')).toBeVisible();
  await page.locator("#avara-shape").press("ArrowRight");
  await expect(build).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(page.locator("#avara-feature")).toBeHidden();
});

test("AVARA falls back to a guided flow when the Gateway is offline", async ({ page, baseURL }) => {
  await page.route("**/*", (route) => new URL(route.request().url()).origin === new URL(baseURL).origin ? route.continue() : route.abort());
  await page.goto("/hg-harness.html", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#avara-mode")).toContainText("Guided mode");
  await page.getByRole("button", { name: "Woman" }).click();
  await expect(page.locator("#avara-message")).toContainText("How old");
  await page.getByLabel("Message AVARA").fill("she is very tall with red hair");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.locator("#avara-spec-summary")).toContainText("cm");
  await expect(page.locator(".avara-chip").first()).toBeVisible();
  await expect(page.locator("#avara-build")).toBeDisabled();
});

test("repairs bad JSON once and edits a previously built spec", async ({ page, baseURL }) => {
  const turns = [];
  const original = {
    specVersion: "1.0", name: "Gallery human", gender: "male",
    age: { years: 35 }, height: { cm: 175 },
  };
  await page.route("**/*", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    if (url.pathname.endsWith("/health")) return route.fulfill({ headers: cors, json: { services: {
      "mlx-llm": { status: "healthy", model_loaded: true, current_model: "text/mock-avara" },
    } } });
    if (url.pathname.endsWith("/v1/responses/resident")) {
      turns.push(req.postDataJSON());
      const content = turns.length === 1 ? "broken JSON" :
        JSON.stringify({ message: "I can refine the current human.", options: [], specPatch: { age: { years: 40 } }, ready: true });
      return route.fulfill({ headers: { ...cors, "X-CoreX-Loaded-Model-Only": "text/mock-avara",
        "X-CoreX-Loaded-Model-Guard": "1" },
      json: { model: "text/mock-avara", status: "completed", output_text: content } });
    }
    if (url.pathname === "/api/avara/humans") return route.fulfill({ json: { humans: [{
      id: "gallery-fixture", name: "Gallery human", spec: original, glb: "/fixture.glb", file: "fixture.glb", gender: "male",
    }] } });
    if (url.pathname === "/fixture.glb") {
      return route.fulfill({ path: "fixtures/avatars/brunette.glb", contentType: "model/gltf-binary" });
    }
    if (url.origin === new URL(baseURL).origin && !url.pathname.startsWith("/api/")) return route.continue();
    return route.abort();
  });
  await page.goto("/hg-harness.html", { waitUntil: "domcontentloaded" });
  await expect.poll(async () => [turns.length, await page.locator("#avara-mode").textContent()]).toEqual([2, expect.stringContaining("Talking through")]);
  await expect(page.locator("#avara-message")).toContainText("I can refine");
  expect(turns).toHaveLength(2);
  expect(turns[1].instructions).toContain("previous answer was invalid");
  await page.locator(".avara-card").filter({ hasText: "Gallery human" }).click();
  await expect(page.locator("#avara-spec-summary")).toContainText("35");
  await page.getByLabel("Message AVARA").fill("make him older");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.locator("#avara-spec-summary")).toContainText("40");
  await expect(page.locator("#avara-build")).toBeEnabled();
  expect(turns.at(-1).instructions).toContain("Gallery human");
});

test("AVARA can retry resident discovery from guided mode", async ({ page, baseURL }) => {
  let available = false;
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/health") && (url.origin === GATEWAY || url.pathname === "/api/llm/health")) {
      return route.fulfill(available ? { headers: cors, json: { services: {
        "mlx-llm": { status: "healthy", model_loaded: true, current_model: "text/mock-avara" },
      } } } : { headers: cors, status: 503 });
    }
    if (url.origin === new URL(baseURL).origin && !url.pathname.startsWith("/api/")) return route.continue();
    return route.abort();
  });
  await page.goto("/hg-harness.html", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#avara-mode")).toContainText("Guided mode");
  available = true;
  await page.getByRole("button", { name: "Retry resident model" }).click();
  await expect(page.locator("#avara-mode")).toContainText("text/mock-avara");
  await expect(page.getByRole("button", { name: "Retry resident model" })).toBeHidden();
});
