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
    if (url.origin === new URL(baseURL).origin && !url.pathname.startsWith("/api/llm/") && !url.pathname.startsWith("/api/audio/")) {
      return url.pathname.startsWith("/api/") && !url.pathname.startsWith("/api/avara/") ? route.abort() : route.continue();
    }
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    if (url.origin === GATEWAY || url.pathname.startsWith("/api/llm/") || url.pathname.startsWith("/api/audio/")) {
      url.pathname = url.pathname.replace(/^\/api\/(?:llm|audio)/, "");
      gatewayCalls.push(url.pathname);
      if (url.pathname.endsWith("/health")) return route.fulfill({ headers: cors, json: { status: "ok", services: {
        "mlx-llm": { status: "healthy", model_loaded: true, current_model: "text/mock-avara" }, "mlx-audio": { status: "healthy" } } } });
      if (url.pathname === "/v1/memory/state") return route.fulfill({ headers: cors, json: { broker_mode: "observe", pressure_label: "normal" } });
      if (url.pathname === "/v1/audio/voices") return route.fulfill({ headers: cors, json: { voices: [{ name: "lullabot" }] } });
      if (url.pathname === "/v1/models") return route.fulfill({ headers: cors, json: { data: [{ id: "tts/qwen", _service: "mlx-audio", _audio_lane: "tts" }] } });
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
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    const localStatic = url.origin === new URL(baseURL).origin && !url.pathname.startsWith("/api/llm/") && !url.pathname.startsWith("/api/audio/");
    return localStatic ? route.continue() : route.abort();
  });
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

test("AVARA sphere narrates build stages via Gateway TTS and stays synced with Core-X Wall Menu Bar", async ({ page, baseURL }) => {
  let residentModel = "text/gpt-oss-20b-optiq-4bit";
  let brokerMode = "observe";
  let audioOnline = false;
  let streamFails = false;
  const spoken = [];
  const wavCalls = [];
  let buildPoll = 0;

  // Minimal 0.05s silent WAV for fallback verification.
  const wavBuffer = (() => {
    const samples = 1200;
    const buf = Buffer.alloc(44 + samples * 2);
    buf.write("RIFF", 0); buf.writeUInt32LE(36 + samples * 2, 4); buf.write("WAVE", 8);
    buf.write("fmt ", 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
    buf.writeUInt32LE(24000, 24); buf.writeUInt32LE(48000, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
    buf.write("data", 36); buf.writeUInt32LE(samples * 2, 40);
    return buf;
  })();

  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });

    if (url.pathname.startsWith("/api/llm/") || url.pathname.startsWith("/api/audio/")) {
      const path = url.pathname.replace(/^\/api\/(?:llm|audio)/, "");
      if (path === "/health") {
        return route.fulfill({
          headers: cors,
          json: {
            status: "healthy",
            services: {
              "mlx-llm": { status: "healthy", model_loaded: true, current_model: residentModel },
              "mlx-audio": { status: audioOnline ? "healthy" : "offline" },
            },
          },
        });
      }
      if (path === "/v1/memory/state") {
        return route.fulfill({ headers: cors, json: { broker_mode: brokerMode, pressure_label: "normal" } });
      }
      if (path === "/v1/audio/voices") {
        return route.fulfill({ headers: cors, json: { voices: [{ name: "cloe" }, { name: "lullabot" }] } });
      }
      if (path === "/v1/models") {
        return route.fulfill({ headers: cors, json: { data: [{ id: "tts/qwen", _service: "mlx-audio", _audio_lane: "tts" }] } });
      }
      if (path === "/v1/audio/speech/stream") {
        const body = request.postDataJSON();
        if (streamFails) return route.fulfill({ status: 400, headers: cors, json: { detail: "no stream" } });
        spoken.push({ transport: "stream", voice: body.voice, input: body.input });
        return route.fulfill({ headers: { ...cors, "Content-Type": "application/octet-stream", "X-Sample-Rate": "24000" }, body: pcm() });
      }
      if (path === "/v1/audio/speech") {
        const body = request.postDataJSON();
        wavCalls.push({ voice: body.voice, input: body.input });
        spoken.push({ transport: "wav", voice: body.voice, input: body.input });
        return route.fulfill({ headers: { ...cors, "Content-Type": "audio/wav" }, body: wavBuffer });
      }
      if (path === "/v1/responses/resident") {
        const headers = { ...cors, "X-CoreX-Loaded-Model-Only": residentModel, "X-CoreX-Loaded-Model-Guard": "1" };
        const body = {
          message: "Ready to build Aria when you are.",
          options: [],
          specPatch: { gender: "female", age: { years: 30 }, height: { cm: 170 }, name: "Aria" },
          ready: true,
        };
        return route.fulfill({ headers, json: { status: "completed", model: residentModel, output_text: JSON.stringify(body) } });
      }
      return route.abort();
    }

    if (url.pathname === "/api/avara/humans") return route.fulfill({ json: { humans: [] } });
    if (url.pathname === "/api/avara/catalog") return route.fulfill({ json: { items: [], naming: null } });
    if (url.pathname === "/api/avara/build" && request.method() === "POST") {
      buildPoll = 0;
      return route.fulfill({ status: 202, json: { id: "avara-20261215-020000", state: "running", stage: "Preparing human", progress: 15, lines: [] } });
    }
    if (url.pathname === "/api/avara/build" && request.method() === "GET") {
      buildPoll += 1;
      const stages = [
        { state: "running", stage: "Adapting rig and visemes", progress: 35 },
        { state: "running", stage: "Rendering preview", progress: 45 },
        { state: "running", stage: "Baking and exporting GLB", progress: 65 },
        {
          state: "done", stage: "done", progress: 100,
          human: {
            id: "avara-20261215-020000", name: "Aria", gender: "female",
            glb: "/fixture.glb", file: "fixture.glb",
            spec: { specVersion: "1.0", name: "Aria", gender: "female", age: { years: 30 }, height: { cm: 170 } },
          },
        },
      ];
      const next = stages[Math.min(buildPoll - 1, stages.length - 1)];
      return route.fulfill({ json: { id: "avara-20261215-020000", lines: [next.stage], ...next } });
    }
    if (url.pathname === "/fixture.glb") {
      return route.fulfill({ path: "fixtures/avatars/brunette.glb", contentType: "model/gltf-binary" });
    }
    if (url.origin === new URL(baseURL).origin && !url.pathname.startsWith("/api/")) return route.continue();
    return route.abort();
  });

  await page.goto("/hg-harness.html", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#avara-mode")).toContainText("text/gpt-oss-20b-optiq-4bit");
  await expect(page.locator("#avara-mode")).toContainText("Wall broker: observe");
  await expect(page.locator("#avara-mode")).toContainText("start mlx-audio in Core-X Wall");
  await expect(page.locator("#avara-voice-toggle")).toHaveText("Voice offline");

  // Simulate switching to Light model + enforce broker + starting mlx-audio from Core-X Wall Menu Bar.
  residentModel = "text/qwen3.5-2b-optiq-4bit";
  brokerMode = "enforce";
  audioOnline = true;
  await page.locator("#avara-sync-gateway").click();
  await expect(page.locator("#avara-mode")).toContainText("text/qwen3.5-2b-optiq-4bit");
  await expect(page.locator("#avara-mode")).toContainText("Wall broker: enforce");
  await expect(page.locator("#avara-mode")).toContainText("voice ready (lullabot)");
  await expect(page.locator("#avara-voice-toggle")).toHaveText("Voice on");

  // Run a mocked build and confirm the sphere narrates start + Blender stages + completion via Gateway TTS.
  await page.locator("#avara-build").click();
  await expect(page.locator("#avara-message")).toContainText("Here's Aria", { timeout: 20_000 });
  const texts = spoken.map((entry) => entry.input).join("\n");
  expect(texts).toMatch(/Building Aria in Blender/);
  expect(texts).toMatch(/Mixamo rig/);
  expect(texts).toMatch(/preview portrait/);
  expect(texts).toMatch(/eyes, and eyelashes/);
  expect(texts).toMatch(/Here's Aria/);
  expect(spoken.every((entry) => entry.voice === "lullabot")).toBe(true);

  // Verify automatic fallback to /v1/audio/speech WAV if streaming fails.
  streamFails = true;
  await page.locator("#avara-voice-toggle").click(); // mute
  await expect(page.locator("#avara-voice-toggle")).toHaveText("Voice muted");
  await page.locator("#avara-voice-toggle").click(); // unmute -> replays latest line via WAV fallback
  await expect.poll(() => wavCalls.length).toBeGreaterThan(0);
  expect(wavCalls[0].voice).toBe("lullabot");
});

test("AVARA interprets vibes without option quizzes, rolls random humans, and serially builds a 2-10 batch", async ({ page, baseURL }) => {
  const builtSpecs = [];
  let activeJob = null;
  let pollCount = 0;

  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });

    if (url.pathname.startsWith("/api/llm/") || url.pathname.startsWith("/api/audio/")) {
      const path = url.pathname.replace(/^\/api\/(?:llm|audio)/, "");
      if (path === "/health") {
        return route.fulfill({
          headers: cors,
          json: {
            status: "healthy",
            services: {
              "mlx-llm": { status: "healthy", model_loaded: true, current_model: "text/mock-avara" },
              "mlx-audio": { status: "offline" },
            },
          },
        });
      }
      if (path === "/v1/memory/state") {
        return route.fulfill({ headers: cors, json: { broker_mode: "observe", pressure_label: "normal" } });
      }
      if (path === "/v1/responses/resident") {
        const input = request.postDataJSON().input;
        const last = input.filter(({ role }) => role === "user").at(-1)?.content ?? "";
        const headers = { ...cors, "X-CoreX-Loaded-Model-Only": "text/mock-avara", "X-CoreX-Loaded-Model-Guard": "1" };
        let body = { message: "Tell me the vibe you're imagining — or roll a random human or group of 2 to 10." };
        if (/berlin/i.test(last)) {
          body = {
            message: "I'm picturing Freya — late twenties, minimalist Berlin gallery energy with a sharp bob and dark smart-casual layers.",
            specPatch: { gender: "female", name: "Freya Lind", age: { years: 28 }, height: { cm: 173 } },
            vocabularyIds: ["slim", "hair-bob", "outfit-smart-casual"],
            ready: true,
          };
        } else if (/trio|group of 3/i.test(last)) {
          body = {
            message: "Casting a 3-person Tokyo jazz trio: Sora, Kenji, and Mina. Ready whenever you want to build the group.",
            batchCount: 3,
            group: [
              { name: "Sora Sato", gender: "female", age: 29, height: 167, vocabularyIds: ["slim", "hair-bob"] },
              { name: "Kenji Park", gender: "male", age: 35, height: 179, vocabularyIds: ["athletic", "hair-short-curly"] },
              { name: "Mina Vega", gender: "female", age: 31, height: 170, vocabularyIds: ["hair-bun"] },
            ],
            ready: true,
          };
        }
        return route.fulfill({ headers, json: { status: "completed", model: "text/mock-avara", output_text: JSON.stringify(body) } });
      }
      return route.abort();
    }

    if (url.pathname === "/api/avara/humans") return route.fulfill({ json: { humans: [] } });
    if (url.pathname === "/api/avara/catalog") return route.fulfill({ json: { items: [], naming: null } });
    if (url.pathname === "/api/avara/build" && request.method() === "POST") {
      const { spec } = request.postDataJSON();
      builtSpecs.push(spec);
      pollCount = 0;
      activeJob = {
        id: `avara-20261215-03000${builtSpecs.length}`,
        name: spec.name,
        spec,
      };
      return route.fulfill({ status: 202, json: { id: activeJob.id, state: "running", stage: "Preparing human", progress: 20, lines: [] } });
    }
    if (url.pathname === "/api/avara/build" && request.method() === "GET") {
      pollCount += 1;
      if (pollCount === 1) {
        return route.fulfill({ json: { id: activeJob.id, state: "running", stage: "Baking and exporting GLB", progress: 70, lines: [] } });
      }
      return route.fulfill({
        json: {
          id: activeJob.id,
          state: "done",
          stage: "done",
          progress: 100,
          lines: [],
          human: {
            id: activeJob.id,
            name: activeJob.name,
            gender: activeJob.spec.gender,
            glb: "/fixture.glb",
            file: "fixture.glb",
            spec: activeJob.spec,
          },
        },
      });
    }
    if (url.pathname === "/fixture.glb") {
      return route.fulfill({ path: "fixtures/avatars/brunette.glb", contentType: "model/gltf-binary" });
    }
    if (url.origin === new URL(baseURL).origin && !url.pathname.startsWith("/api/")) return route.continue();
    return route.abort();
  });

  await page.goto("/hg-harness.html", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#avara-message")).toContainText("vibe");

  // 1. Vibe-only prompt without options: model infers traits directly via vocabularyIds + specPatch.
  await page.getByLabel("Message AVARA").fill("moody Berlin gallery curator vibe");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.locator("#avara-message")).toContainText("Freya");
  await expect(page.locator("#studio-name")).toHaveValue("Freya Lind");
  await expect(page.locator("#avara-build")).toBeEnabled();

  // 2. Random button rolls a fresh valid human immediately.
  await page.locator("#avara-random").click();
  await expect(page.locator("#avara-message")).toContainText("Rolled a random human");
  await expect(page.locator("#studio-name")).not.toHaveValue("Freya Lind");
  await expect(page.locator("#avara-build")).toBeEnabled();

  // 3. Batch group of 3 via fluent chat, then build all 3 serially.
  await page.getByLabel("Message AVARA").fill("make a 90s Tokyo jazz trio");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.locator("#avara-batch-count")).toHaveValue("3");
  await expect(page.locator("#avara-batch-roster li")).toHaveCount(3);
  await expect(page.locator("#avara-build")).toHaveText("Build group (3)");

  await page.locator("#avara-build").click();
  await expect(page.locator("#avara-message")).toContainText("Finished all 3 humans in the group", { timeout: 25_000 });
  expect(builtSpecs.map((item) => item.name)).toEqual(["Sora Sato", "Kenji Park", "Mina Vega"]);
});
