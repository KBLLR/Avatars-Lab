import { expect, test } from "@playwright/test";

const wav = (vocals) => {
  const rate = 16000;
  const pcm = Buffer.alloc(44 + rate * 3 * 2);
  pcm.write("RIFF", 0);
  pcm.writeUInt32LE(pcm.length - 8, 4);
  pcm.write("WAVEfmt ", 8);
  pcm.writeUInt32LE(16, 16);
  pcm.writeUInt16LE(1, 20);
  pcm.writeUInt16LE(1, 22);
  pcm.writeUInt32LE(rate, 24);
  pcm.writeUInt32LE(rate * 2, 28);
  pcm.writeUInt16LE(2, 32);
  pcm.writeUInt16LE(16, 34);
  pcm.write("data", 36);
  pcm.writeUInt32LE(pcm.length - 44, 40);
  for (let i = 0; i < rate * 3; i++) {
    const value = vocals && i >= rate && i < rate * 2 ? 0 : 8000 * Math.sin(i / 10);
    pcm.writeInt16LE(Math.round(value), 44 + i * 2);
  }
  return [...pcm];
};

test.beforeEach(async ({ page }) => {
  await page.route("**/vocal-fixture", (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html>" }));
  await page.goto("/vocal-fixture");
});

test("Stage Director plays the mix and keeps the jaw neutral through an instrumental break", async ({ page }) => {
  const result = await page.evaluate(async ({ vocals, mix }) => {
    const { decodeVocalTrack } = await import("/src/performance/vocal-track.ts");
    const { createPerformanceController } = await import("/src/performance/performer.ts");
    const track = await decodeVocalTrack(new Blob([new Uint8Array(vocals)]), 3);
    const audio = await new OfflineAudioContext(1, 1, 16000).decodeAudioData(new Uint8Array(mix).buffer);
    const jaw = {};
    let level = -1;
    let playback;
    const head = {
      start() {}, stop() {}, audioCtx: { currentTime: 0 },
      setValue: (_key, value) => { level = value; },
      speakAudio: (payload) => { playback = payload; },
    };
    const plan = { title: "Test", sections: [], actions: [] };
    const state = { audioBuffer: audio, head, plan, planApproved: true, cameraSettings: {} };
    const noop = () => {};
    const controller = createPerformanceController({
      els: { soloOnly: { checked: false }, heroLyrics: {} },
      getState: () => state, updateState: (patch) => Object.assign(state, patch),
      getVocals: () => track,
      ensureAudioContext: () => true, ensureLipsync: noop,
      buildVisemeTimings: () => { throw new Error("Mixed-score visemes must not run"); },
      buildWordTimings: () => ({ words: [], wtimes: [], wdurations: [] }),
      encodeWords: () => [], applyLightPreset: noop, setHud: noop, updateStatus: noop, updateHero: noop,
    });
    await controller.performSong();
    for (const time of [500, 1500, 2500]) {
      head.audioCtx.currentTime = time / 1000;
      await new Promise(requestAnimationFrame);
      jaw[time] = level;
    }
    controller.stopPerformance();
    return { jaw, closed: level, originalMix: playback.audio === audio, visemes: playback.visemes };
  }, { vocals: wav(true), mix: wav(false) });
  expect(result.originalMix).toBe(true);
  expect(result.visemes).toEqual([]);
  expect(result.jaw[500]).toBeGreaterThan(0.5);
  expect(result.jaw[1500]).toBe(0);
  expect(result.jaw[2500]).toBeGreaterThan(0.5);
  expect(result.closed).toBe(0);
});

test("Performance Engine keeps music energy while closing all mouths in the break", async ({ page }) => {
  const result = await page.evaluate(async (vocals) => {
    const { decodeVocalTrack } = await import("/src/performance/vocal-track.ts");
    const { PerformanceController } = await import("/src/performance-engine/controller.ts");
    const track = await decodeVocalTrack(new Blob([new Uint8Array(vocals)]), 3);
    let mixEnergy;
    const jaw = {};
    const controller = new PerformanceController({
      setFrameHandler() {}, setMusicEnergy: (value) => { mixEnergy = value; },
      setLipSync: (id, value) => { jaw[id] = value; }, resetLipSync: (id) => { jaw[id] = 0; },
    }, {}, { tracks: [], actors: [{ id: "lead" }, { id: "listener" }], durationMs: 3000,
      audio: { analysis: { energyEnvelope: [{ timeMs: 0, value: 1 }] } } });
    const sample = (time) => {
      controller.currentTimeMs = time;
      controller.applyMusicDrivenPerformance();
      return { ...jaw, mixEnergy };
    };
    const missing = sample(500);
    controller.setVocals(track);
    return { missing, vocal: sample(500), break: sample(1500), return: sample(2500) };
  }, wav(true));
  expect(result.missing).toEqual({ lead: 0, listener: 0, mixEnergy: 1 });
  expect(result.break).toEqual(result.missing);
  expect(result.vocal.lead).toBeGreaterThan(0.5);
  expect(result.return.lead).toBeGreaterThan(0.5);
  expect(result.vocal.listener).toBe(0);
});

test("uses the Audio Lab separator job and reopens its saved vocal session", async ({ page }) => {
  const calls = [];
  await page.route("**/api/audio/v1/audio/stems/**", async (route) => {
    const path = new URL(route.request().url()).pathname.replace("/api/audio/v1/audio/stems/", "");
    calls.push(path);
    if (path === "separate") {
      expect(route.request().method()).toBe("POST");
      expect(route.request().postDataBuffer().toString("utf8")).toContain("demucs");
      return route.fulfill({ json: { job_id: "job-1", status: "queued" } });
    }
    if (path === "jobs/job-1") return route.fulfill({ json: { status: "completed", session_id: "song-1" } });
    if (path === "sessions/song-1") return route.fulfill({ json: { stems: { vocals: {} } } });
    return route.fulfill({ contentType: "audio/wav", body: Buffer.from(wav(true)) });
  });
  await page.setContent(`
    <input id="vocalInput" type="file">
    <button id="separateVocals">Separate vocals</button>
    <input id="vocalSession">
    <button id="openVocalSession">Use Audio Lab session</button>
    <output id="vocalStatus"></output>
  `);
  await page.evaluate(async (mix) => {
    const { bindVocalTrack, vocalLevelAt } = await import("/src/performance/vocal-track.ts");
    const attachScore = bindVocalTrack((track) => {
      document.body.dataset.level = String(vocalLevelAt(track, 500));
    });
    attachScore(3, new File([new Uint8Array(mix)], "score.wav", { type: "audio/wav" }));
  }, wav(false));
  await page.getByRole("button", { name: "Separate vocals" }).click();
  await expect(page.locator("#vocalStatus")).toHaveText("Audio Lab · song-1 · Vocals ready");
  await expect(page.locator("body")).not.toHaveAttribute("data-level", "0");
  await page.locator("#vocalSession").fill("song-1");
  await page.getByRole("button", { name: "Use Audio Lab session" }).click();
  await expect.poll(() => calls.filter((path) => path === "sessions/song-1").length).toBe(2);
  expect(calls.slice(0, 4)).toEqual(["separate", "jobs/job-1", "sessions/song-1", "sessions/song-1/stems/vocals"]);
});

for (const stage of [true, false]) {
  const name = stage ? "Stage Director" : "Performance Engine";
  test(`${name} opens and closes the singer during actual browser playback`, async ({ page }) => {
    await page.route("**/api/**", (route) => route.abort());
    await page.goto(stage ? "/stage.html" : "/engine-lab.html?actorSeed=0.01&renderer=webgl");
    if (stage) {
      await expect(page.locator("#status")).toContainText("Avatar ready", { timeout: 45_000 });
    } else {
      await page.waitForFunction(() => window.__performanceEngineResult?.ready === true);
    }
    await page.evaluate(async (stage) => {
      const resources = performance.getEntriesByType("resource").map((entry) => entry.name);
      const url = resources.find((url) => stage
        ? /talkinghead(?:\.mjs|[^/]*\.js)\?/.test(url)
        : new URL(url).pathname === "/src/performance-engine/room.ts");
      if (!url) throw new Error("Playback renderer module unavailable.");
      const module = await import(url);
      const prototype = stage ? module.TalkingHead.prototype : module.PerformanceRoom.prototype;
      window.vocalSamples = [];
      const record = (amount) => {
        const previous = window.vocalSamples.at(-1);
        if (!previous || (previous.amount > 0) !== (amount > 0)) {
          window.vocalSamples.push({ time: performance.now(), amount });
        }
      };
      if (stage) {
        const original = prototype.setValue;
        prototype.setValue = function (key, value, ...rest) {
          if (key === "jawOpen" && typeof value === "number") record(value);
          return original.call(this, key, value, ...rest);
        };
      } else {
        const original = prototype.setLipSync;
        prototype.setLipSync = function (id, value) {
          record(value);
          return original.call(this, id, value);
        };
        const reset = prototype.resetLipSync;
        prototype.resetLipSync = function (id) {
          record(0);
          return reset.call(this, id);
        };
      }
    }, stage);
    await page.locator(stage ? "#songInput" : "#audioInput").setInputFiles({
      name: "mix.wav", mimeType: "audio/wav", buffer: Buffer.from(wav(false)),
    });
    const input = page.getByLabel("Vocal WAV");
    await expect(input).toBeEnabled();
    await input.setInputFiles({ name: "vocals.wav", mimeType: "audio/wav", buffer: Buffer.from(wav(true)) });
    await expect(page.locator("#vocalStatus")).toContainText("Vocals ready");
    if (stage) {
      await page.getByRole("button", { name: "Create local rehearsal" }).click();
      await page.getByRole("button", { name: "Approve Plan" }).click();
    }
    await page.locator(stage ? "#stagePlayBtn" : "#playButton").click();
    await expect.poll(async () => page.evaluate(() => window.vocalSamples.map(({ amount }) => amount > 0)), {
      timeout: 10_000,
    }).toEqual([false, true, false, true, false]);
    const samples = await page.evaluate(() => window.vocalSamples);
    expect(samples[3].time - samples[2].time).toBeGreaterThan(650);
    expect(samples[3].time - samples[2].time).toBeLessThan(1400);
  });
}

test("uses Gateway transcription when Voice Snipper is offline", async ({ page }) => {
  await page.route("**/voice-snip/transcribe-file", (route) => route.fulfill({ status: 503 }));
  await page.route("**/v1/audio/transcriptions", (route) => route.fulfill({
    json: { segments: [{ start: 0, end: 0.9, text: "The first line" }] },
  }));
  const analysis = await page.evaluate(async (mix) => {
    const { analyzeSong } = await import("/src/performance-engine/music-analysis.ts");
    return analyzeSong({
      file: new File([new Uint8Array(mix)], "score.wav", { type: "audio/wav" }),
      gatewayBaseUrl: "/api/audio",
      sttModel: "whisper",
      actorIds: ["lead"],
    });
  }, wav(false));
  expect(analysis.segments[0].text).toBe("The first line");
  expect(analysis.source.transcription).toBe("whisper");
  expect(analysis.source.diarisation).toBeUndefined();
});
