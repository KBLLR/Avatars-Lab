import assert from "node:assert/strict";
import { test } from "node:test";
import { requestResidentReply } from "../../src/runtime/openresponses-client.ts";

const qwen = "text/qwen3.5-2b-optiq-4bit";
const mistral = "text/mistral-7b-instruct-v0.3-4bit";
const options = {
  baseUrl: "/api/llm/",
  instructions: "Answer in one sentence.",
  input: [
    { role: "user", content: "Remember the name Chroma." },
    { role: "assistant", content: "I will." },
    { role: "user", content: "What is my name?" },
  ],
  maxOutputTokens: 384,
};

function reply(model, { admitted = model, guard = "1", status = "completed" } = {}) {
  return Response.json({ model, status, output_text: "  Chroma.  " }, {
    headers: { "X-CoreX-Loaded-Model-Guard": guard, "X-CoreX-Loaded-Model-Only": admitted },
  });
}

function installGateway(t, response) {
  const calls = t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(url, "/api/llm/v1/responses/resident");
    assert.equal(init.method, "POST");
    assert.deepEqual(JSON.parse(init.body), {
      input: options.input, instructions: options.instructions, max_output_tokens: 384, stream: false,
    });
    return response;
  });
  return () => assert.equal(calls.mock.callCount(), 1);
}

for (const model of [qwen, mistral]) {
  test("accepts a completed reply from admitted " + model, async (t) => {
    const verify = installGateway(t, reply(model));
    assert.equal(await requestResidentReply(options), "Chroma.");
    verify();
  });
}

for (const [description, response, error] of [
  ["missing route", new Response(null, { status: 404 }), /unavailable.*404/],
  ["no admitted model", new Response(null, { status: 409 }), /No resident model was admitted/],
  ["unattested reply", Response.json({ status: "completed", model: qwen, output_text: "Chroma." }), /verify resident-model admission/],
  ["mismatched model", reply(mistral, { admitted: qwen }), /verified, complete reply/],
  ["incomplete reply", reply(qwen, { status: "incomplete" }), /verified, complete reply/],
]) {
  test("refuses " + description + " without falling back", async (t) => {
    const verify = installGateway(t, response);
    await assert.rejects(requestResidentReply(options), error);
    verify();
  });
}
