import assert from "node:assert/strict";
import { test } from "node:test";
import { readResidentTextModel, readResidentTextStatus } from "../../src/runtime/model-registry.ts";

const baseUrl = "/api/llm";
const model = "text/qwen3.5-2b-optiq-4bit";
const healthy = { status: "healthy", model_loaded: true, current_model: model };

for (const [label, lane, expected] of [
  ["ready", healthy, { state: "ready", model }],
  ["empty", { ...healthy, model_loaded: false, current_model: null }, { state: "empty" }],
  ["offline", { status: "offline" }, { state: "unavailable" }],
  ["missing identity", { ...healthy, current_model: null }, { state: "unverified" }],
  ["non-concrete identity", { ...healthy, current_model: "text/" }, { state: "unverified" }],
]) {
  test("handles text worker status " + label, async (t) => {
    const fetch = t.mock.method(globalThis, "fetch", async (url, options) => {
      assert.equal(url, baseUrl + "/health");
      assert.equal(options.method, undefined);
      return Response.json({ services: { "mlx-llm": lane } });
    });
    assert.deepEqual(await readResidentTextStatus(baseUrl), expected);
    assert.equal(await readResidentTextModel(baseUrl), expected.model);
    assert.equal(fetch.mock.callCount(), 2);
  });
}

test("reports a failed Gateway probe without trying an inference route", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 503 }));
  assert.deepEqual(await readResidentTextStatus(baseUrl), { state: "unavailable" });
  assert.equal(fetch.mock.callCount(), 1);
});
