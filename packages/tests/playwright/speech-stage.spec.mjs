import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { readSpokenTurn, settlesProposal } from "../../../src/runtime/speech-stage-dialogue";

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
  await page.getByLabel("Speech playback").selectOption("buffered");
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
  await page.getByLabel("Speech playback").selectOption("buffered");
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

async function mockStreamingSpeech(page, spoken) {
  const pcm = wav.subarray(44, 44 + wav.readUInt32LE(28) / 4);
  await page.route("http://127.0.0.1:8090/**", (route) => {
    const endpoint = new URL(route.request().url()).pathname;
    if (endpoint === "/health") {
      return route.fulfill({ headers, json: { services: { "mlx-audio": { status: "healthy" } } } });
    }
    if (endpoint === "/v1/audio/voices") {
      return route.fulfill({ headers, json: { voices: [{ name: "lullabot" }, { name: "michael" }] } });
    }
    if (endpoint === "/v1/audio/speech/stream") {
      spoken.push(route.request().postDataJSON());
      return route.fulfill({
        headers: { ...headers, "X-Sample-Rate": String(wav.readUInt32LE(24)) },
        contentType: "application/octet-stream",
        body: pcm,
      });
    }
    return route.abort();
  });
}

test("Speech Stage records only a concrete commitment to the same plan", () => {
  const exchanges = [
    ["What if we use a laptop instead to show a slideshow?", "Let's grab the laptop and set up the slideshow now.", true],
    ["Let's move to the empty hall.", "I'll unlock the empty hall entrance before the crew arrives.", true],
    ["We could test the spare projector.", "That works. I'll check the spare projector now.", true],
    ["Let's use the laptop now to start the slideshow while neighbors help dim the lights.", "Let's use the phones, dim the lights, and tell neighbors we'll test their projector next.", false],
    ["Let's ask neighbors to bring their phones for a backup slideshow.", "Let's use the old projector bulb we have to project a flashlight slideshow.", false],
    ["Let's use the laptop to show the slideshow.", "I agree. Let's use the phones to show the slideshow.", false],
    ["Let's move to the empty hall.", "I agree.", false],
    ["We could book the hall at seven.", "I'll book the hall at eight.", false],
    ["Let's use the laptop to show the slideshow.", "Let's use the laptop to show the photos.", false],
    ["Let's use the laptop to run the demo.", "Let's use the laptop to show the demo.", false],
    ["Let's use the laptop to show the slideshow.", "Let's use the laptop to show the slideshow and start the phone screening.", false],
    ["Let's book the hall if it rains.", "I'll book the hall.", false],
    ["We could test the spare projector.", "Should we check the spare projector now?", false],
  ];
  for (const [proposal, reply, settled] of exchanges) {
    expect(settlesProposal({ speaker: "Rick", text: proposal }, { speaker: "Dan", text: reply }), reply).toBe(settled);
  }
});

test("Speech Stage keeps an implicit decision beyond recent turns and stops a pending resident turn", async ({ page }) => {
  const model = "text/qwen3.5-2b-optiq-4bit";
  const spoken = [];
  const generated = [];
  const topic = "The shoot moves indoors. Choose a location, set up the room, and notify the crew.";
  const linesForTurns = [
    "The storm reached the studio early.", "Let's move to the empty hall.",
    "I'll unlock the empty hall entrance before the crew arrives.", "We can use the courtyard instead of the empty hall.",
    "How about we ask the neighbors to bring their own projectors?",
    "Let's stick to the handheld reels and ask neighbors if they want to help set them up.",
    "A low tripod would open the frame.", "Reserve a spare battery for the monitor.",
    "I'll update the call sheet.", "Tell wardrobe to bring dry shoes.",
  ];
  let releasePending;
  const pending = new Promise((resolve) => { releasePending = resolve; });
  await mockStreamingSpeech(page, spoken);
  await page.route("**/api/llm/v1/responses**", async (route) => {
    const request = route.request();
    expect(new URL(request.url()).pathname).toBe("/api/llm/v1/responses/resident");
    const body = request.postDataJSON();
    expect(body).not.toHaveProperty("model");
    expect(body.stream).toBe(false);
    const turn = generated.length + 1;
    const context = JSON.parse(body.input[0].content);
    generated.push({ context, text: linesForTurns[turn - 1] });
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
  await page.getByLabel("Dialogue topic (optional)").fill(topic);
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
    await expect(transcript.last()).toContainText(linesForTurns[9]);

    for (const [index, turn] of generated.entries()) {
      expect(turn.context).toMatchObject({
        topic,
        speaker: names[index % 2],
        listener: names[(index + 1) % 2],
        history: generated.slice(Math.max(0, index - 8), index).map(({ context, text }) =>
          ({ speaker: context.speaker, text })),
      });
    }
    expect(generated[10].context.decisions).toEqual([{
      proposal: { speaker: names[1], text: linesForTurns[1] },
      followThrough: { speaker: names[0], text: linesForTurns[2] },
    }]);
    expect(generated[10].context.history.map(({ text }) => text)).not.toContain(linesForTurns[1]);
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

test("Speech Stage steers the next reply, repairs character errors, and plays one closing line", async ({ page }) => {
  const model = "text/qwen3.5-2b-optiq-4bit";
  const spoken = [];
  const generated = [];
  await mockStreamingSpeech(page, spoken);
  let releaseFirst;
  const firstPending = new Promise((resolve) => { releaseFirst = resolve; });
  let first = true;
  await page.route("**/api/llm/v1/responses/resident", async (route) => {
    const body = route.request().postDataJSON();
    const context = JSON.parse(body.input[0].content);
    generated.push({ context, instructions: body.instructions });
    const replies = [
      "Where can we put the chairs?",
      `Thanks, ${context.speaker}, my idea is to move the chairs.`,
      "I can ask the library to lend folding seats.",
      "As noted, I can ask the library to lend folding seats, and also borrow tables.",
      "I'll reserve the library chairs this afternoon. END",
    ];
    if (first) {
      first = false;
      await firstPending;
    }
    return route.fulfill({
      headers: { "X-CoreX-Loaded-Model-Only": model, "X-CoreX-Loaded-Model-Guard": "1" },
      json: { model, status: "completed", output_text: replies[generated.length - 1] },
    });
  });
  await page.goto("/speech-stage.html");
  await expect(page.locator("#stage-status")).toHaveText("Cast ready", { timeout: 25_000 });
  const editor = page.getByLabel("Idea for the next reply");
  const topic = page.getByLabel("Dialogue topic (optional)");
  await page.getByLabel("Conversation ending").selectOption("auto");
  await topic.fill("Set up seating for a screening");
  await page.getByLabel("Role A (optional)").fill("Organizes local screenings.");
  await page.getByLabel("Role B (optional)").fill("Coordinates the library.");
  await expect(editor).toBeDisabled();
  await page.getByRole("button", { name: "Start Conversation" }).click();
  try {
    await expect.poll(() => generated.length).toBe(1);
    await editor.fill("Ask about borrowing chairs from the library.");
    await editor.press("Enter");
    await expect(page.locator("#idea-status")).toContainText("Idea queued");
  } finally {
    releaseFirst();
  }
  await expect(page.locator("#stage-status")).toHaveText("Conversation complete");
  const names = await page.locator("#speaker-a, #speaker-b").allTextContents();
  const delivered = generated[1].context;
  expect(delivered).toMatchObject({
    speaker: names[1], speakerRole: "Coordinates the library.",
    listener: names[0], listenerRole: "Organizes local screenings.",
    directorIdea: "Ask about borrowing chairs from the library.",
  });
  expect(generated[2].context).toEqual(delivered);
  expect(generated[2].instructions).toContain("without saying your name");
  expect(generated[3].context).not.toHaveProperty("directorIdea");
  expect(generated[4].instructions).toContain("repeats a recent line");
  expect(spoken.map(({ input, voice }) => [input, voice])).toEqual([
    ["Where can we put the chairs?", "lullabot"],
    ["I can ask the library to lend folding seats.", "michael"],
    ["I'll reserve the library chairs this afternoon.", "lullabot"],
  ]);
  expect(generated).toHaveLength(5);
  await expect(page.getByRole("button", { name: "Stop", exact: true })).toBeDisabled();
  await expect(page.locator("#state-a, #state-b")).toHaveText(["Ready", "Ready"]);
});

test("Speech Stage Keep going ignores goodbyes and resumes the same exchange from an idea", async ({ page }) => {
  const model = "text/qwen3.5-2b-optiq-4bit";
  const spoken = [];
  const contexts = [];
  await mockStreamingSpeech(page, spoken);
  let release;
  const pending = new Promise((resolve) => { release = resolve; });
  const scripted = [
    "I can put the screen next to the west wall.",
    "END: I'll let you decide. Goodbye.",
    "That concludes our conversation.",
    "I can put the screen next to the west wall.",
    "Let's test the induction loop before the audience arrives.",
  ];
  await page.route("**/api/llm/v1/responses/resident", async (route) => {
    contexts.push(JSON.parse(route.request().postDataJSON().input[0].content));
    const reply = scripted[contexts.length - 1];
    if (!reply) {
      await pending;
      await route.abort().catch(() => {});
      return;
    }
    return route.fulfill({
      headers: { "X-CoreX-Loaded-Model-Only": model, "X-CoreX-Loaded-Model-Guard": "1" },
      json: { model, status: "completed", output_text: reply },
    });
  });
  try {
    await page.goto("/speech-stage.html");
    const status = page.locator("#stage-status");
    await expect(status).toHaveText("Cast ready", { timeout: 25_000 });
    await expect(page.getByLabel("Conversation ending")).toHaveValue("keep-going");
    const start = page.getByRole("button", { name: "Start Conversation" });
    const stop = page.getByRole("button", { name: "Stop", exact: true });
    const transcript = page.getByRole("list", { name: "Completed turns" }).locator("li");
    await start.click();
    await expect(status).toHaveText("Conversation paused · Send an idea to continue");
    await expect(start).toBeDisabled();
    await expect(stop).toBeEnabled();
    await expect(transcript).toHaveCount(1);
    expect(contexts).toHaveLength(4);
    const idea = "Ask about the induction loop.";
    await page.getByLabel("Idea for the next reply").fill(idea);
    await page.getByRole("button", { name: "Send idea" }).click();
    await expect(transcript).toHaveCount(2);
    await expect(transcript.last()).toContainText(scripted[4]);
    expect(contexts[4]).toMatchObject({
      directorIdea: idea, speaker: contexts[1].speaker, history: [{ text: scripted[0] }],
    });
    expect(spoken.map((request) => request.input)).toEqual([scripted[0], scripted[4]]);
    await stop.click();
    await expect(status).toHaveText("Conversation stopped");
    await expect(start).toBeEnabled();
  } finally {
    release();
  }
});

test("Speech Stage Wrap up takes effect after the current turn", async ({ page }) => {
  const model = "text/qwen3.5-2b-optiq-4bit";
  const spoken = [];
  const instructions = [];
  await mockStreamingSpeech(page, spoken);
  let release;
  const firstPending = new Promise((resolve) => { release = resolve; });
  await page.route("**/api/llm/v1/responses/resident", async (route) => {
    instructions.push(route.request().postDataJSON().instructions);
    const first = instructions.length === 1;
    if (first) await firstPending;
    return route.fulfill({
      headers: { "X-CoreX-Loaded-Model-Only": model, "X-CoreX-Loaded-Model-Guard": "1" },
      json: { model, status: "completed", output_text: first ? "Where should we stage the lights?" : "END: I'll set them near the door before the rehearsal." },
    });
  });
  await page.goto("/speech-stage.html");
  await expect(page.locator("#stage-status")).toHaveText("Cast ready", { timeout: 25_000 });
  await page.getByRole("button", { name: "Start Conversation" }).click();
  try {
    await expect.poll(() => instructions.length).toBe(1);
    await page.getByRole("button", { name: "Wrap up", exact: true }).click();
    await expect(page.getByLabel("Idea for the next reply")).toBeDisabled();
  } finally {
    release();
  }
  await expect(page.locator("#stage-status")).toHaveText("Conversation complete");
  expect(instructions).toHaveLength(2);
  expect(instructions[1]).toContain("This is the last reply");
  expect(spoken).toHaveLength(2);
  expect(spoken[1].input).toBe("I'll set them near the door before the rehearsal.");
});

test("Speech Stage admits the optional Heretic lane without falling back to the resident lane", async ({ page }) => {
  const heretic = "text/qwen3.5-4b-heretic-mlx-mxfp4";
  const resident = "text/qwen3.5-2b-optiq-4bit";
  const base = "**/api/speech-stage/heretic";
  const seen = [];
  const spoken = [];
  let liveModel = resident;
  await mockStreamingSpeech(page, spoken);
  await page.route(base + "/health", (route) => liveModel
    ? route.fulfill({ json: { services: { "mlx-llm": { status: "healthy", model_loaded: true, current_model: liveModel } } } })
    : route.fulfill({ status: 502 }));
  await page.route("**/api/llm/v1/responses/resident", (route) => {
    seen.push("resident");
    return route.abort();
  });
  await page.route(base + "/v1/responses/resident", (route) => {
    seen.push("heretic");
    if (!liveModel) return route.fulfill({ status: 502 });
    const model = seen.length === 1 ? resident : heretic;
    return route.fulfill({
      headers: { "X-CoreX-Loaded-Model-Only": model, "X-CoreX-Loaded-Model-Guard": "1" },
      json: { model, status: "completed", output_text: JSON.stringify(["One.", "Two.", "Three.", "Four."]) },
    });
  });
  const picker = page.getByLabel("Dialogue model");
  await page.goto("/speech-stage.html");
  await expect(page.locator("#stage-status")).toHaveText("Cast ready", { timeout: 25_000 });
  await expect(picker).toHaveValue("resident");
  await expect(picker.locator('option[value="heretic"]')).toHaveJSProperty("disabled", true);
  liveModel = heretic;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(picker.locator('option[value="heretic"]')).toHaveJSProperty("disabled", false);
  await picker.selectOption("heretic");
  await page.getByRole("button", { name: "Start Conversation" }).click();
  await expect(page.locator("#stage-status")).toContainText("resident model changed");
  expect(spoken).toHaveLength(0);
  await page.getByRole("button", { name: "Generate Dialogue" }).click();
  await expect(page.locator("#stage-status")).toHaveText("Dialogue ready to edit or play");
  await expect(page.locator("[data-dialogue]").first()).toHaveValue("One.");
  liveModel = null;
  await page.getByRole("button", { name: "Start Conversation" }).click();
  await expect(page.locator("#stage-status")).toContainText("Heretic is offline. Start Speech Stage Heretic (4B) in Core-X Wall");
  await expect(picker.locator('option[value="heretic"]')).toHaveJSProperty("disabled", true);
  await expect(picker).toHaveValue("heretic");
  await expect(page.getByRole("button", { name: "Start Conversation" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Generate Dialogue" })).toBeDisabled();
  expect(spoken).toHaveLength(0);
  liveModel = heretic;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.locator("#stage-status")).toHaveText("Heretic ready");
  await expect(page.getByRole("button", { name: "Start Conversation" })).toBeEnabled();
  await picker.selectOption("resident");
  expect(seen).toEqual(["heretic", "heretic", "heretic"]);
});

test("Speech Stage plays freeform Heretic replies and continues until Stop", async ({ page }) => {
  const model = "text/qwen3.5-4b-heretic-mlx-mxfp4";
  const base = "**/api/speech-stage/heretic";
  const longReply = "Fair, talking can feel awkward.\nWhat if we just ask whether they want to talk?";
  const normalized = longReply.replace(/^Fair, /u, "").replace("\n", " ");
  const spoken = [];
  const requests = [];
  let firstTurnStillPlaying = false;
  let releasePending;
  const pending = new Promise((resolve) => { releasePending = resolve; });
  await mockStreamingSpeech(page, spoken);
  await page.route(base + "/health", (route) => route.fulfill({
    json: { services: { "mlx-llm": { status: "healthy", model_loaded: true, current_model: model } } },
  }));
  await page.route(base + "/v1/responses/resident", async (route) => {
    requests.push(route.request().postDataJSON().instructions);
    if (requests.length === 2) {
      firstTurnStillPlaying = await page.getByRole("list", { name: "Completed turns" }).locator("li").count() === 0;
    }
    if (requests.length > 2) {
      await pending;
      await route.abort().catch(() => {});
      return;
    }
    await route.fulfill({
      headers: { "X-CoreX-Loaded-Model-Only": model, "X-CoreX-Loaded-Model-Guard": "1" },
      json: { model, status: "completed", output_text: requests.length === 2 ? "END: " + longReply : longReply },
    });
  });

  await page.goto("/speech-stage.html");
  await expect(page.locator("#stage-status")).toHaveText("Cast ready", { timeout: 25_000 });
  await page.getByLabel("Dialogue model").selectOption("heretic");
  await page.getByLabel("Dialogue topic (optional)").fill("Why families avoid discussing grief");
  const tone = page.getByRole("slider", { name: /Conversation tone/u });
  await tone.focus();
  await tone.press("End");
  await expect(tone).toHaveAttribute("aria-valuetext", "Casual");
  await page.locator("#conversation-ending").selectOption("keep-going");
  await page.getByRole("button", { name: "Start Conversation" }).click();
  try {
    await expect.poll(() => requests.length, { timeout: 15_000 }).toBe(3);
    await expect(page.getByRole("list", { name: "Completed turns" }).locator("li p")).toHaveText([normalized, normalized]);
    expect(spoken.map(({ input, model, voice }) => [input, model, voice])).toEqual([
      [normalized, "tts/qwen", "lullabot"], [normalized, "tts/qwen", "michael"],
    ]);
    expect(firstTurnStillPlaying).toBe(true);
    expect(requests.every(instructions => instructions.includes("Sound like two people chatting"))).toBe(true);
    expect(requests[0]).toContain("Open with one concrete thought");
    expect(requests[1]).toContain("one quick reaction plus one concrete point");
    const canceled = page.waitForEvent("requestfailed", {
      predicate: (request) => new URL(request.url()).pathname === "/api/speech-stage/heretic/v1/responses/resident",
    });
    await page.getByRole("button", { name: "Stop", exact: true }).click();
    await canceled;
    await expect(page.locator("#stage-status")).toHaveText("Conversation stopped");
  } finally {
    releasePending();
  }
});

test("Speech Stage cues both actors and cycles photo and panorama backdrops on speech onset", async ({ page }) => {
  const spoken = [];
  await mockStreamingSpeech(page, spoken);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/speech-stage.html");
  await expect(page.locator("#stage-status")).toHaveText("Cast ready", { timeout: 25_000 });
  const smallImage = async (width, height, color) => Buffer.from(await page.evaluate(({ width, height, color }) => {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    context.fillStyle = color;
    context.fillRect(0, 0, width, height);
    return canvas.toDataURL("image/png").split(",")[1];
  }, { width, height, color }), "base64");
  const photo = await smallImage(32, 24, "#183a61");
  const panorama = await smallImage(64, 32, "#674226");
  const remote = "https://stage-assets.example/topic-study.png";
  await page.route(remote, (route) => route.fulfill({
    headers: { "Access-Control-Allow-Origin": "*" }, contentType: "image/png", body: photo,
  }));
  await page.evaluate(async () => {
    const { SpeechStageScene } = await import("/src/runtime/speech-stage-scene.ts");
    const original = SpeechStageScene.prototype.update;
    window.sceneEvidence = {};
    SpeechStageScene.prototype.update = function (dt) {
      original.call(this, dt);
      if (!this.speaking || !this.studio || !this.speaker) return;
      const { head, position, keyPosition, scene } = this.studio;
      const peer = this.duo.getHead("avatar_b");
      window.sceneEvidence[this.speaker] = {
        mutualGaze: head.speakTo === peer && peer.speakTo === head &&
          head.animQueue.some(({ template }) => template?.name === "lookat") &&
          peer.animQueue.some(({ template }) => template?.name === "lookat"),
        camera: head.camera.position.x - position.x,
        key: head.lightDirect.position.x - keyPosition.x,
        image: Boolean(scene.background?.isTexture),
        backdropLightsScene: scene.environment === scene.background,
      };
    };
  });
  await page.getByText("Scene", { exact: true }).click();
  await page.getByLabel("Follow the speaker with the camera").check();
  await page.getByLabel("Shift the key light with each speaker").check();
  await page.getByLabel("Direct image URL").fill(remote);
  await page.getByRole("button", { name: "Download image" }).click();
  await expect(page.locator("#speech-backdrop-status")).toHaveText("Photo backdrop ready.");
  await page.getByLabel("Import as a 360° panorama (2:1)").check();
  await page.getByLabel("Backdrop file").setInputFiles({ name: "studio-panorama.png", mimeType: "image/png", buffer: panorama });
  await expect(page.locator("#speech-backdrop-status")).toHaveText("360° environment ready.");
  await page.getByLabel("Cycle backdrops with dialogue").check();
  await page.getByRole("button", { name: "Play Dialogue" }).click();
  await expect(page.locator("#stage-status")).toHaveText("Dialogue complete", { timeout: 20_000 });
  expect(spoken).toHaveLength(4);
  const staged = await page.evaluate(() => window.sceneEvidence);
  expect(staged.avatar_a).toMatchObject({ mutualGaze: true, image: true, backdropLightsScene: false });
  expect(staged.avatar_b).toMatchObject({ mutualGaze: true, image: true, backdropLightsScene: true });
  expect(staged.avatar_a.camera).toBeLessThan(-0.02);
  expect(staged.avatar_b.camera).toBeGreaterThan(0.02);
  expect(staged.avatar_a.key).toBeLessThan(-0.05);
  expect(staged.avatar_b.key).toBeGreaterThan(0.05);
  await page.getByRole("button", { name: "Clear backdrops" }).click();
  await expect(page.getByRole("combobox", { name: "Backdrop", exact: true })).toHaveValue("");
  expect(errors).toEqual([]);
});

test("Speech Stage finds topic backdrops, queues selections, and cycles them in Heretic dialogue", async ({ page }) => {
  const heretic = "text/qwen3.5-4b-heretic-mlx-mxfp4";
  const images = [
    { id: "abcdef01-0000-0000-0000-000000000001", title: "Forest trail", creator: "Example photographer" },
    { id: "abcdef01-0000-0000-0000-000000000002", title: "Art studio", creator: "Example artist" },
  ];
  const searches = [];
  const spoken = [];
  const queued = [];
  await mockStreamingSpeech(page, spoken);
  await page.route("**/api/speech-stage/heretic/health", (route) => route.fulfill({
    json: { services: { "mlx-llm": { status: "healthy", model_loaded: true, current_model: heretic } } },
  }));
  await page.route(/^https:\/\/api\.openverse\.org\/v1\/images\/\?/u, (route) => {
    searches.push(new URL(route.request().url()).searchParams.get("q"));
    return route.fulfill({
      headers,
      json: { results: [...images, images[0]].map((image) => ({
        ...image, foreign_landing_url: `https://example.com/${image.id}`,
        license: "by", license_version: "4.0", license_url: "https://creativecommons.org/licenses/by/4.0/",
      })) },
    });
  });
  await page.goto("/speech-stage.html");
  await expect(page.locator("#stage-status")).toHaveText("Cast ready", { timeout: 25_000 });
  const image = Buffer.from(await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 32;
    canvas.height = 18;
    return canvas.toDataURL("image/png").split(",")[1];
  }), "base64");
  for (const { id } of images) {
    await page.route(`**/api/speech-stage/backdrop-thumbnail/${id}`, (route) => route.fulfill({ headers, contentType: "image/png", body: image }));
  }
  await page.route("**/api/speech-stage/heretic/v1/responses/resident", (route) => {
    const { speaker } = JSON.parse(route.request().postDataJSON().input[0].content);
    return route.fulfill({
      headers: { "X-CoreX-Loaded-Model-Only": heretic, "X-CoreX-Loaded-Model-Guard": "1" },
      json: { model: heretic, status: "completed", output_text: speaker === "Rick"
        ? "The forest trail would give the workshop a natural backdrop."
        : "Inside the art studio, the cast has room to rehearse." },
    });
  });
  await page.exposeFunction("recordBackdrop", (name) => queued.push(name));
  await page.evaluate(async () => {
    const { SpeechStageScene } = await import("/src/runtime/speech-stage-scene.ts");
    const original = SpeechStageScene.prototype.beginTurn;
    SpeechStageScene.prototype.beginTurn = function (...args) {
      original.apply(this, args);
      return window.recordBackdrop(document.querySelector("#speech-backdrop").selectedOptions[0].textContent);
    };
  });
  await page.getByLabel("Dialogue model").selectOption("heretic");
  await page.locator("#avatar-a").selectOption("rick.glb");
  await expect(page.locator("#stage-status")).toHaveText("Cast ready");
  await page.locator("#avatar-b").selectOption("dan.glb");
  await expect(page.locator("#stage-status")).toHaveText("Cast ready");
  await page.getByText("Scene", { exact: true }).click();
  const find = page.getByRole("button", { name: "Find backdrops" });
  await find.click();
  await expect(page.locator("#speech-backdrop-search-status")).toContainText("Enter a dialogue topic");
  expect(searches).toEqual([]);
  await page.getByLabel("Dialogue topic (optional)").fill("Forest workshop");
  await find.click();
  const results = page.getByRole("list", { name: "Backdrop search results" });
  await expect(results.locator("li")).toHaveCount(2);
  await expect(results.getByRole("link", { name: "CC BY 4.0" }).first()).toHaveAttribute("href", "https://creativecommons.org/licenses/by/4.0/");
  for (const { title } of images) {
    await page.getByRole("button", { name: `Add backdrop ${title}` }).click();
    await expect(page.getByRole("button", { name: `Added ${title}` })).toBeDisabled();
  }
  await expect(page.getByLabel("Cycle backdrops with dialogue")).toBeChecked();
  await expect(page.locator("#speech-backdrop-credit")).toContainText("Example artist");
  await page.getByRole("button", { name: "Start Conversation" }).click();
  await expect.poll(() => queued.length).toBeGreaterThanOrEqual(2);
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(page.locator("#stage-status")).toHaveText("Conversation stopped");
  expect(spoken.slice(0, 2).map(({ model }) => model)).toEqual(["tts/qwen", "tts/qwen"]);
  expect(queued.slice(0, 2)).toEqual(["Forest trail", "Art studio"]);
  expect(searches).toEqual(["Forest workshop"]);
  await page.getByRole("button", { name: "Clear backdrops" }).click();
  await expect(page.locator("#speech-backdrop-credit")).toBeHidden();
  await expect(page.getByRole("button", { name: "Add backdrop Forest trail" })).toBeEnabled();
});

test("Speech Stage can search, use distinct modes, show subtitles, and export the completed dialogue", async ({ page }) => {
  const model = "text/qwen3.5-2b-optiq-4bit";
  const spoken = [];
  const generated = [];
  const queries = [];
  const opening = "The library should reserve a monitored room for group work.";
  await mockStreamingSpeech(page, spoken);
  await page.route("**/api/speech-stage/sources/web", async (route) => {
    queries.push(route.request().postDataJSON());
    await route.fulfill({ json: { results: [
      { title: "Library room trial", provider: "brave", url: "https://example.org/library", snippet: "Compare quiet and group rooms." },
      { title: "Invalid link", provider: "brave", url: "javascript:alert(1)" },
    ] } });
  });
  await page.route("**/api/speech-stage/sources/papers?*", (route) => route.fulfill({ json: { cards: [
    { title: "Library acoustics", source: "arxiv", url: "https://example.org/paper", summary: "Sound levels in shared study rooms.", published_at: "2026-12-01" },
    { title: "Unrelated paper", source: "arxiv", url: "https://example.org/other", summary: "Patterns in orbital dynamics." },
  ] } }));
  let release;
  const unfinished = new Promise((resolve) => { release = resolve; });
  await page.route("**/api/llm/v1/responses/resident", async (route) => {
    const body = route.request().postDataJSON();
    const context = JSON.parse(body.input[0].content);
    generated.push({ context, instructions: body.instructions });
    if (context.speakerPosition === "B") {
      await unfinished;
      await route.abort().catch(() => {});
      return;
    }
    return route.fulfill({
      headers: { "X-CoreX-Loaded-Model-Only": model, "X-CoreX-Loaded-Model-Guard": "1" },
      json: { model, status: "completed", output_text: context.speakers ? JSON.stringify([
        "Let us define the question.", "Which study groups need space?", "We can compare room usage.", "We should review the data next week.",
      ]) : opening },
    });
  });

  await page.goto("/speech-stage.html");
  await expect(page.locator("#stage-status")).toHaveText("Cast ready", { timeout: 25_000 });
  await expect(page.locator("#gateway-state")).toHaveText("Audio online");
  await page.getByText("Sources", { exact: true }).click();
  await page.getByLabel("Source query").fill("library");
  expect(queries).toEqual([]);
  await page.getByRole("button", { name: "Find sources" }).click();
  await expect(page.getByRole("link", { name: "Library room trial" })).toHaveAttribute("href", "https://example.org/library");
  await expect(page.getByText("Invalid link")).toHaveCount(0);
  expect(queries).toEqual([{ query: "library", max_results: 6 }]);

  await page.getByLabel("Search type").selectOption("papers");
  await expect(page.getByRole("link", { name: "Library room trial" })).toHaveCount(0);
  await page.getByRole("button", { name: "Find sources" }).click();
  await expect(page.getByRole("link", { name: "Library acoustics" })).toBeVisible();
  await expect(page.getByText("Unrelated paper")).toHaveCount(0);

  const modes = new Map([
    ["academic", "Speaker A teaches"],
    ["debate", "Speaker A makes the case"],
    ["critique", "Speaker A describes the work"],
    ["informational", "Speaker A briefs"],
  ]);
  for (const [mode, direction] of modes) {
    await page.getByLabel("Conversation mode").selectOption(mode);
    await page.getByRole("button", { name: "Generate Dialogue" }).click();
    await expect(page.locator("#stage-status")).toHaveText("Dialogue ready to edit or play");
    expect(generated.at(-1).instructions).toContain(direction);
    expect(generated.at(-1).context.sourceNotes).toEqual([{
      title: "Library acoustics", snippet: "Sound levels in shared study rooms.", provider: "arxiv", date: "2026-12-01",
    }]);
  }
  await page.getByLabel("Conversation mode").selectOption("debate");
  await page.getByLabel("Dialogue topic (optional)").fill("Should libraries separate quiet and group areas?");
  const observedCaptions = [];
  await page.exposeFunction("recordCaption", (value) => observedCaptions.push(value));
  await page.evaluate(() => {
    const overlay = document.querySelector("#speech-subtitles");
    new MutationObserver(() => {
      if (!overlay.hidden) void window.recordCaption(overlay.textContent.trim());
    }).observe(overlay, { subtree: true, childList: true, attributes: true });
  });
  try {
    await page.getByRole("button", { name: "Start Conversation" }).click();
    await expect(page.getByLabel("Conversation mode")).toBeDisabled();
    await expect(page.getByRole("list", { name: "Completed turns" }).locator("li")).toHaveCount(1);
    expect(observedCaptions.some((caption) => caption.includes(opening))).toBe(true);
    expect(spoken.map((req) => req.input)).toEqual([opening]);
    expect(generated[4].instructions).toContain("Speaker A makes the case");
    expect(generated[4].instructions).toContain("State the proposition you support");
    expect(generated[4].context.speakerPosition).toBe("A");
    await expect.poll(() => generated[5]?.context.speakerPosition).toBe("B");
    expect(generated[5].instructions).toContain("Answer the last claim with a reason, counterexample, or concession");
    await page.getByRole("button", { name: "Stop", exact: true }).click();
    await expect(page.getByRole("region", { name: "Subtitles" })).toBeHidden();
  } finally { release(); }
  const getFile = async (label) => {
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: label }).click();
    return readFile(await (await download).path(), "utf8");
  };
  const transcript = await getFile("Markdown transcript");
  expect(transcript).toContain("# Debate transcript");
  expect(transcript).toContain("## Case for the proposition");
  expect(transcript).toContain("[Library acoustics](<https://example.org/paper>)");
  expect(transcript).toContain(opening);
  const vtt = await getFile("WebVTT subtitles");
  expect(vtt).toMatch(/^WEBVTT\n\n1\n00:00:00\.000 --> 00:00:00\.\d{3}/);
  expect(vtt).toContain(opening);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.locator("body").evaluate((body) => body.scrollWidth)).toBeLessThanOrEqual(390);
});

test("Speech Stage verifies streamed and buffered gaps with a matched cast and pinned Stop", async ({ page }) => {
  const sampleRate = wav.readUInt32LE(24);
  const bytesPerSecond = wav.readUInt32LE(28);
  const clip = Buffer.from(wav.subarray(0, 44 + bytesPerSecond * 4 / 5));
  clip.writeUInt32LE(clip.length - 8, 4);
  clip.writeUInt32LE(clip.length - 44, 40);
  await page.addInitScript(({ pcm, buffered, sampleRate }) => {
    window.fixtureSpeech = [];
    const originalFetch = window.fetch.bind(window);
    window.fetch = async (input, options) => {
      const url = new URL(String(input), window.location.href);
      const mode = url.pathname.endsWith("/stream") ? "streaming" : "buffered";
      if (!["/v1/audio/speech", "/v1/audio/speech/stream"].includes(url.pathname)) {
        return originalFetch(input, options);
      }
      window.fixtureSpeech.push({ mode, ...JSON.parse(options.body) });
      const signal = options.signal;
      if (mode === "buffered") {
        await new Promise((resolve) => setTimeout(resolve, 420));
        signal.throwIfAborted();
        return new Response(Uint8Array.from(buffered), { headers: { "Content-Type": "audio/wav" } });
      }
      const samples = Uint8Array.from(pcm);
      const middle = Math.floor(samples.length / 4) * 2;
      const body = new ReadableStream({
        start(controller) {
          const first = setTimeout(() => controller.enqueue(samples.slice(0, middle)), 105);
          const last = setTimeout(() => {
            controller.enqueue(samples.slice(middle));
            controller.close();
            signal.removeEventListener("abort", cancel);
          }, 420);
          const cancel = () => {
            clearTimeout(first);
            clearTimeout(last);
            controller.error(signal.reason);
          };
          signal.addEventListener("abort", cancel, { once: true });
        },
      });
      return new Response(body, { headers: { "Content-Type": "application/octet-stream", "X-Sample-Rate": String(sampleRate) } });
    };
  }, { pcm: [...clip.subarray(44)], buffered: [...clip], sampleRate });
  await page.route("http://127.0.0.1:8090/**", (route) => {
    const endpoint = new URL(route.request().url()).pathname;
    if (endpoint === "/health") {
      return route.fulfill({ headers, json: { services: { "mlx-audio": { status: "healthy" } } } });
    }
    if (endpoint === "/v1/audio/voices") {
      return route.fulfill({ headers, json: { voices: [{ name: "lullabot" }, { name: "michael" }] } });
    }
    return route.abort();
  });

  await page.goto("/speech-stage.html");
  await expect(page.locator("#stage-status")).toHaveText("Cast ready", { timeout: 25_000 });
  await page.locator("[data-dialogue]").first().fill("Can we move the shoot inside?");
  const playback = page.getByLabel("Speech playback");
  const play = page.getByRole("button", { name: "Play Dialogue" });
  const stop = page.getByRole("button", { name: "Stop", exact: true });
  const inspector = page.getByRole("region", { name: "Cast, script, and run evidence" });
  const gapElements = page.locator("[data-turn-gap-ms]");
  const cast = await page.locator("#avatar-a, #avatar-b").evaluateAll((avatars) => avatars.map((avatar) => avatar.value));
  const gaps = {};
  await expect(playback).toHaveValue("streaming");
  for (const mode of ["buffered", "streaming"]) {
    await playback.selectOption(mode);
    await play.click();
    await expect(playback).toBeDisabled();
    await expect(page.locator("#state-a")).toHaveText("Speaking");
    await expect(page.locator("#state-b")).toHaveText("Listening");
    await expect(page.locator("#stage-status")).toHaveText("Dialogue complete", { timeout: 20_000 });
    await expect(page.locator("#state-b")).toHaveText("Ready");
    await expect(gapElements).toHaveCount(3);
    await expect(page.locator("#turn-gap")).toHaveText(/\d+ ms/);
    await expect(page.locator("#run-playback")).toHaveText(mode === "streaming" ? "Streaming" : "Buffered WAV");
    gaps[mode] = await gapElements.evaluateAll((rows) => rows.map((row) => Number(row.dataset.turnGapMs)));
  }
  expect(await page.locator("#avatar-a, #avatar-b").evaluateAll((avatars) => avatars.map((avatar) => avatar.value))).toEqual(cast);
  const requests = await page.evaluate(() => window.fixtureSpeech);
  expect(requests.map(({ mode }) => mode)).toEqual([
    "buffered", "buffered", "buffered", "buffered", "streaming", "streaming", "streaming", "streaming",
  ]);
  const identity = ({ input, model, voice }) => ({ input, model, voice });
  expect(requests.slice(0, 4).map(identity)).toEqual(requests.slice(4).map(identity));
  const median = (series) => [...series].sort((a, b) => a - b)[1];
  console.log("Matched fixture turn gaps (ms)", JSON.stringify({
    cast, voices: ["lullabot", "michael"], gaps,
    bufferedMedian: median(gaps.buffered), streamingMedian: median(gaps.streaming),
  }));
  expect(Math.min(...gaps.streaming)).toBeGreaterThanOrEqual(0);
  expect(median(gaps.buffered) - median(gaps.streaming)).toBeGreaterThan(140);

  await page.setViewportSize({ width: 390, height: 844 });
  const stopBeforeScroll = await stop.boundingBox();
  await inspector.evaluate((element) => { element.scrollTop = element.scrollHeight; });
  expect(await stop.boundingBox()).toEqual(stopBeforeScroll);
  await expect(stop).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await play.click();
  await expect(page.locator("#speaker-a")).toHaveAttribute("data-speaking", "");
  await stop.focus();
  await stop.press("Enter");
  await expect(page.locator("#stage-status")).toHaveText("Dialogue stopped");
  await expect(page.locator("[data-speaking], [data-listening]")).toHaveCount(0);
  await expect(page.getByRole("list", { name: "Completed turns" }).locator("li")).toHaveCount(0);
  expect(await page.evaluate(() => window.fixtureSpeech.length)).toBe(9);
});

test("Constructive discussion assigns opposing positions and keeps Stop available", async ({ page }) => {
  const spoken = [];
  const turns = [];
  const model = "text/qwen3.5-2b-optiq-4bit";
  await mockStreamingSpeech(page, spoken);
  await page.route("**/api/llm/v1/responses/resident", route => {
    const body = route.request().postDataJSON();
    turns.push(JSON.parse(body.input[0].content));
    return route.fulfill({
      headers: { "X-CoreX-Loaded-Model-Only": model, "X-CoreX-Loaded-Model-Guard": "1" },
      json: { model, status: "completed", output_text: turns.length === 1
        ? "A quiet room gives everyone a place to focus."
        : "I hear that, and a shared room helps new members participate." },
    });
  });
  await page.goto("/speech-stage.html");
  await expect(page.locator("#stage-status")).toHaveText("Cast ready", { timeout: 25_000 });
  await page.getByLabel("Conversation mode").selectOption("discussion");
  await expect(page.locator("#stage-mode")).toHaveText("Constructive discussion");
  const start = page.getByRole("button", { name: "Start Conversation" });
  await expect(start).toBeDisabled();
  await page.locator("#position-a").fill("Reserve a quiet room");
  await page.locator("#position-b").fill("Keep a shared room");
  await page.getByLabel("Subtitle style").selectOption("contrast");
  await expect(page.locator("#speech-subtitles")).toHaveAttribute("data-style", "contrast");
  await start.click();
  await page.locator("#conversation-title").click();
  const stop = page.getByRole("button", { name: "Stop", exact: true });
  await expect(stop).toBeVisible();
  await expect.poll(() => turns.length).toBeGreaterThanOrEqual(2);
  await stop.click();
  expect(turns.slice(0, 2).map(turn => [turn.speakerPositionStatement, turn.listenerPositionStatement])).toEqual([
    ["Reserve a quiet room", "Keep a shared room"],
    ["Keep a shared room", "Reserve a quiet room"],
  ]);
});

test("Constructive discussion retries an echo but accepts acknowledgement with a defense", () => {
  const context = {
    speaker: "Dan", listener: "Rick",
    history: [{ speaker: "Rick", text: "Let's reserve the first hour for quiet, low-risk repairs so beginners feel comfortable." }],
  };
  const options = { finalTurn: false, allowEnding: false, freeform: true, protectPosition: true };
  expect(readSpokenTurn("Let's start with quiet, low-risk repairs so beginners feel comfortable.", context, options))
    .toHaveProperty("issue", expect.stringContaining("echoes"));
  expect(readSpokenTurn("I hear your concern about beginners. Open all stations, with a guide at the entrance.", context, options))
    .toHaveProperty("text");
});

test("Speech Stage briefly shows Cast ready and dismisses it", async ({ page }) => {
  await mockStreamingSpeech(page, []);
  await page.goto("/speech-stage.html");
  const status = page.locator("#stage-status");
  await expect(status).toHaveText("Cast ready", { timeout: 25_000 });
  await expect(status).toBeVisible();
  await expect(status).toBeHidden();
  await page.locator("#avatar-a").selectOption("rick.glb");
  await expect(status).toBeVisible();
  await expect(status).toHaveText("Cast ready");
  await expect(status).toBeHidden();
});

test("Speech Stage lays out each mode and shows assigned positions on stage", async ({ page }, testInfo) => {
  await mockStreamingSpeech(page, []);
  await page.goto("/speech-stage.html");
  await expect(page.locator("#stage-status")).toHaveText("Cast ready", { timeout: 25_000 });
  await expect(page.locator("#stage-status")).toBeHidden();
  await page.locator("#dialogue-topic").fill("Planning a neighborhood repair café");
  const mode = page.getByLabel("Conversation mode");
  const stage = page.getByRole("region", { name: "Two-avatar stage" });
  const cards = stage.locator(".speech-stage__role");
  const positions = stage.locator("[data-stage-position]");
  const layouts = {
    conversation: ["", ""],
    academic: ["Instructor", "Learner"],
    debate: ["For the proposition", "Challenge"],
    discussion: ["Position", "Position"],
    critique: ["Presenter", "Reviewer"],
    informational: ["Briefing", "Questions"],
  };
  for (const [value, labels] of Object.entries(layouts)) {
    await mode.selectOption(value);
    await expect(stage).toHaveAttribute("data-speech-mode", value);
    await expect(stage.locator("[data-stage-role]")).toHaveText(labels);
    if (value === "discussion") {
      await page.locator("#position-a").fill("Set aside the first hour for quiet repairs.");
      await page.locator("#position-b").fill("Open all stations together so visitors can choose.");
      await expect(cards.nth(0).locator("[data-stage-position]")).toHaveText("Set aside the first hour for quiet repairs.");
      await expect(cards.nth(1).locator("[data-stage-position]")).toHaveText("Open all stations together so visitors can choose.");
      await expect(positions.first()).toBeVisible();
      await expect(positions.last()).toBeVisible();
    } else {
      await expect(positions.first()).toBeHidden();
      await expect(positions.last()).toBeHidden();
    }
    await stage.screenshot({ path: testInfo.outputPath(value + ".png") });
  }
  await mode.selectOption("discussion");
  await expect(positions.first()).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  const boxes = await cards.evaluateAll(elements => elements.map(element => {
    const { left, right } = element.getBoundingClientRect();
    return { left, right };
  }));
  expect(boxes[0].right).toBeLessThan(boxes[1].left);
  expect(boxes[1].right).toBeLessThanOrEqual(390);
  await stage.screenshot({ path: testInfo.outputPath("discussion-mobile.png") });
});

test("Speech Stage asks for a shorter rewrite of an overlong Heretic turn", () => {
  const context = { speaker: "Rick", listener: "Dan", history: [] };
  const options = { finalTurn: false, allowEnding: false, freeform: true };
  expect(readSpokenTurn("We should host a repair café. ".repeat(20), context, options))
    .toHaveProperty("issue", expect.stringContaining("too long"));
  expect(readSpokenTurn("We should host a repair café. ".repeat(5), context, { ...options, casual: true }))
    .toHaveProperty("issue", expect.stringContaining("20 words"));
  expect(readSpokenTurn("Good point. Let's try one afternoon first.", context, options))
    .toHaveProperty("text", "Good point. Let's try one afternoon first.");
});

test("Casual Constructive Discussion opens without steering when Heretic exceeds the length limit", async ({ page }) => {
  const model = "text/qwen3.5-4b-heretic-mlx-mxfp4";
  const spoken = [];
  const opening = "Keep the first hour for quiet repairs.";
  await mockStreamingSpeech(page, spoken);
  await page.route("**/api/speech-stage/heretic/health", route => route.fulfill({
    json: { services: { "mlx-llm": { status: "healthy", model_loaded: true, current_model: model } } },
  }));
  await page.route("**/api/speech-stage/heretic/v1/responses/resident", route => route.fulfill({
    headers: { "X-CoreX-Loaded-Model-Only": model, "X-CoreX-Loaded-Model-Guard": "1" },
    json: { model, status: "completed", output_text: "Explain the workshop plan in detail. ".repeat(20) },
  }));
  await page.goto("/speech-stage.html");
  await expect(page.locator("#stage-status")).toHaveText("Cast ready", { timeout: 25_000 });
  await page.getByLabel("Dialogue model").selectOption("heretic");
  await page.getByLabel("Conversation mode").selectOption("discussion");
  await page.locator("#position-a").fill(opening);
  await page.locator("#position-b").fill("Open all stations together.");
  await page.locator("#speech-tone").focus();
  await page.locator("#speech-tone").press("End");
  await page.getByRole("button", { name: "Start Conversation" }).click();
  await expect(page.locator("#dialogue-evidence li").first()).toContainText(opening);
  expect(spoken[0].input).toBe(opening);
  await page.getByRole("button", { name: "Stop", exact: true }).click();
});
