import { test } from "node:test";
import assert from "node:assert/strict";
import {
  describeRuntimeStatus,
  probeGatewayRuntime,
  resolveTtsSelection,
  supportsStreamingTts,
} from "../../src/avara/gateway-runtime.ts";
import {
  buildStartNarration,
  cleanSpeechText,
  narrateBuildStage,
  synthesizeAndPlay,
} from "../../src/avara/speech.ts";

function fakeAudioContext(initialState = "running") {
  const started = [];
  const stopped = [];
  let state = initialState;
  return {
    started,
    stopped,
    get state() { return state; },
    setState(next) { state = next; },
    sampleRate: 24000,
    currentTime: 1,
    async resume() {
      if (state === "suspended-unlockable") state = "running";
    },
    createBuffer(channels, length, sampleRate) {
      const data = new Float32Array(length);
      return {
        numberOfChannels: channels,
        length,
        sampleRate,
        duration: length / sampleRate,
        copyToChannel(src) { data.set(src); },
        data,
      };
    },
    async decodeAudioData(raw) {
      return { duration: 0.25, length: raw.byteLength || 1200, sampleRate: 24000 };
    },
    createBufferSource() {
      const node = {
        buffer: null,
        onended: null,
        connectedTo: null,
        connect(target) { this.connectedTo = target; },
        disconnect() {},
        start(when = 0) {
          started.push({ when, buffer: this.buffer, target: this.connectedTo });
          queueMicrotask(() => this.onended?.());
        },
        stop() { stopped.push(this); },
      };
      return node;
    },
  };
}

test("probeGatewayRuntime mirrors Wall Menu Bar health, broker mode, voices and TTS models", async () => {
  const seen = [];
  const fetcher = async (url) => {
    seen.push(String(url));
    if (String(url).endsWith("/health")) {
      return new Response(JSON.stringify({
        status: "healthy",
        services: {
          "mlx-llm": { status: "healthy", model_loaded: true, current_model: "text/gpt-oss-20b-optiq-4bit" },
          "mlx-audio": { status: "healthy" },
        },
      }), { status: 200 });
    }
    if (String(url).endsWith("/v1/memory/state")) {
      return new Response(JSON.stringify({ broker_mode: "enforce", pressure_label: "normal" }), { status: 200 });
    }
    if (String(url).endsWith("/v1/audio/voices")) {
      return new Response(JSON.stringify({ voices: [{ name: "cloe" }, { name: "lullabot" }] }), { status: 200 });
    }
    if (String(url).endsWith("/v1/models")) {
      return new Response(JSON.stringify({
        data: [
          { id: "text/gpt-oss-20b-optiq-4bit", _service: "mlx-llm" },
          { id: "tts/qwen", _service: "mlx-audio", _audio_lane: "tts" },
          { id: "tts/kokoro", _service: "mlx-audio", _audio_lane: "tts" },
        ],
      }), { status: 200 });
    }
    return new Response("not found", { status: 404 });
  };

  const snapshot = await probeGatewayRuntime({
    llmBaseUrl: "/api/llm",
    audioBaseUrl: "/api/audio",
    fetcher,
  });

  assert.equal(snapshot.gatewayOnline, true);
  assert.deepEqual(snapshot.textService, { state: "ready", model: "text/gpt-oss-20b-optiq-4bit" });
  assert.equal(snapshot.brokerMode, "enforce");
  assert.equal(snapshot.audioStatus, "healthy");
  assert.deepEqual(snapshot.voices, ["cloe", "lullabot"]);
  assert.deepEqual(snapshot.ttsModels, ["tts/qwen", "tts/kokoro"]);
  assert.ok(seen.includes("/api/llm/v1/memory/state"));
  assert.ok(seen.includes("/api/audio/v1/audio/voices"));
});

test("resolveTtsSelection avoids sending 'default' when manifest voices exist and flags non-streaming models", () => {
  const snapshot = {
    gatewayOnline: true,
    textService: { state: "ready", model: "text/qwen3.5-2b-optiq-4bit" },
    brokerMode: "observe",
    pressureLabel: "normal",
    audioStatus: "healthy",
    voices: ["cloe", "lullabot", "michael"],
    ttsModels: ["tts/qwen", "tts/kokoro"],
  };

  const defaultPick = resolveTtsSelection(snapshot, { ttsVoice: "default" });
  assert.deepEqual(defaultPick, { model: "tts/qwen", voice: "lullabot", streaming: true });

  const kokoroPick = resolveTtsSelection(snapshot, { ttsModel: "tts/kokoro", ttsVoice: "michael" });
  assert.deepEqual(kokoroPick, { model: "tts/kokoro", voice: "michael", streaming: false });

  assert.equal(supportsStreamingTts("tts/qwen"), true);
  assert.equal(supportsStreamingTts("tts/kokoro"), false);
  assert.equal(supportsStreamingTts("tts/chatterbox"), false);
});

test("describeRuntimeStatus preserves Gateway phrasing and surfaces Wall Menu Bar broker and audio state", () => {
  const line = describeRuntimeStatus({
    snapshot: {
      gatewayOnline: true,
      textService: { state: "ready", model: "text/qwen3.5-2b-optiq-4bit" },
      brokerMode: "observe",
      pressureLabel: "normal",
      audioStatus: "offline",
      voices: [],
      ttsModels: [],
    },
    mode: "gateway",
    residentModel: "text/qwen3.5-2b-optiq-4bit",
    selection: { model: "tts/qwen", voice: "default", streaming: true },
    voiceMuted: false,
    audioLocked: false,
  });
  assert.match(line, /Talking through the Core-X Gateway \(text\/qwen3\.5-2b-optiq-4bit\)/);
  assert.match(line, /Wall broker: observe/);
  assert.match(line, /start mlx-audio in Core-X Wall/);
});

test("build narration helpers map Blender stages cleanly", () => {
  assert.match(buildStartNarration("Luma", false), /Building Luma in Blender/);
  assert.match(buildStartNarration("Luma", true), /Rebuilding Luma in Blender/);
  assert.match(narrateBuildStage("Adapting rig and visemes"), /Mixamo rig/);
  assert.match(narrateBuildStage("Rendering preview"), /preview portrait/);
  assert.match(narrateBuildStage("Baking and exporting GLB"), /eyes, and eyelashes/);
  assert.equal(narrateBuildStage("Preparing human"), null);
  assert.equal(cleanSpeechText("Stage 1 · ready\nnow"), "Stage 1, ready now");
});

test("synthesizeAndPlay streams PCM progressively and falls back to Gateway WAV when streaming fails", async () => {
  const ctx = fakeAudioContext("running");
  const output = { label: "orb-analyser" };
  let playbackStarts = 0;

  // 1. Progressive streaming starts on first chunk.
  const streamed = await synthesizeAndPlay({
    text: "Hello from AVARA",
    audioBaseUrl: "/api/audio",
    selection: { model: "tts/qwen", voice: "lullabot", streaming: true },
    ctx,
    output,
    signal: new AbortController().signal,
    onPlaybackStart: () => { playbackStarts += 1; },
    stream: async ({ baseUrl, voice, onChunk }) => {
      assert.equal(baseUrl, "/api/audio");
      assert.equal(voice, "lullabot");
      onChunk(new Float32Array(1200));
      assert.equal(playbackStarts, 1, "should start playback on first chunk");
      onChunk(new Float32Array(1200));
      return { firstChunkMs: 10, totalMs: 25, sourceSampleRate: 24000, sourceSamples: 2400 };
    },
  });
  assert.deepEqual(streamed, { status: "played", transport: "stream" });
  assert.equal(ctx.started.length, 2);
  assert.equal(ctx.started[0].target, output);

  // 2. Automatic fallback to /v1/audio/speech WAV if streaming throws HTTP 400.
  const wavRequests = [];
  const fallback = await synthesizeAndPlay({
    text: "Fallback test",
    audioBaseUrl: "/api/audio",
    selection: { model: "tts/qwen", voice: "lullabot", streaming: true },
    ctx,
    output,
    signal: new AbortController().signal,
    stream: async () => { throw new Error("speech stream failed (HTTP 400)"); },
    fetcher: async (url, init) => {
      wavRequests.push({ url: String(url), body: JSON.parse(init.body) });
      return new Response(new Uint8Array(64), { status: 200, headers: { "Content-Type": "audio/wav" } });
    },
  });
  assert.deepEqual(fallback, { status: "played", transport: "wav" });
  assert.equal(wavRequests.length, 1);
  assert.equal(wavRequests[0].url, "/api/audio/v1/audio/speech");
  assert.equal(wavRequests[0].body.response_format, "wav");
  assert.equal(wavRequests[0].body.voice, "lullabot");
});

test("synthesizeAndPlay returns locked without hanging when browser autoplay blocks AudioContext", async () => {
  const ctx = fakeAudioContext("suspended");
  const startedAt = Date.now();
  const outcome = await synthesizeAndPlay({
    text: "Greeting before gesture",
    audioBaseUrl: "/api/audio",
    selection: { model: "tts/qwen", voice: "lullabot", streaming: true },
    ctx,
    output: {},
    signal: new AbortController().signal,
    stream: async () => { throw new Error("should not hit network while AudioContext is locked"); },
  });
  assert.deepEqual(outcome, { status: "locked" });
  assert.ok(Date.now() - startedAt < 1000);
});
