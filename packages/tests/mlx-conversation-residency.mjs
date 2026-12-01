import assert from "node:assert/strict";
import { test } from "node:test";
import { requestOpenResponsesTurn } from "../../src/runtime/openresponses-client.ts";

const mistral = "text/mistral-7b-instruct-v0.3-4bit";
const qwen = "text/qwen3.5-2b-optiq-4bit";
const callId = "abc123def";
const user = { role: "user", content: "Smile now." };
const action = {
  type: "function_call", call_id: callId, name: "set_mood", arguments: '{"mood":"happy"}',
};
const options = { baseUrl: "/api/llm", residentOnly: true, messages: [user] };

const fixture = (model, output) => Response.json({ model, status: "completed", output }, {
  headers: { "X-CoreX-Loaded-Model-Guard": "1", "X-CoreX-Loaded-Model-Only": model },
});

test("resident tool turn sends native declarations and continues with the same call ID", async (t) => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(url, "/api/llm/v1/responses/resident");
    assert.equal(init.method, "POST");
    const body = JSON.parse(init.body);
    assert.ok(!Object.hasOwn(body, "model"));
    calls.push(body);
    if (calls.length === 1) return fixture(mistral, [action]);
    return fixture(mistral, [{ type: "message", content: [{ type: "output_text", text: "I'm smiling." }] }]);
  });

  const first = await requestOpenResponsesTurn({
    ...options,
    tools: [{ type: "function", name: "set_mood", parameters: { type: "object" } }],
  });
  const assistant = first.choices[0].message;
  assert.equal(first.model, mistral);
  assert.equal(assistant.tool_calls[0].id, callId);
  assert.equal(calls[0].tools[0].name, "set_mood");

  const followUp = await requestOpenResponsesTurn({
    ...options,
    expectedModel: first.model,
    messages: [user, assistant, { role: "tool", tool_call_id: callId, content: '{"ok":true}' }],
  });
  assert.equal(followUp.choices[0].message.content, "I'm smiling.");
  assert.deepEqual(calls[1].input, [
    user, action, { type: "function_call_output", call_id: callId, output: '{"ok":true}' },
  ]);
  assert.equal(calls[1].tools, undefined);
});

test("refuses a response from a different resident during tool continuation", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => fixture(qwen, []));
  await assert.rejects(requestOpenResponsesTurn({ ...options, expectedModel: mistral }), /resident model changed/);
  assert.equal(fetch.mock.callCount(), 1);
});

test("the existing explicit-model client keeps its ordinary route", async (t) => {
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(url, "/api/llm/v1/responses");
    assert.equal(JSON.parse(init.body).model, qwen);
    return Response.json({ model: qwen, status: "completed", output_text: "Ready." });
  });
  const turn = await requestOpenResponsesTurn({ baseUrl: "/api/llm", model: qwen, messages: [user] });
  assert.equal(turn.choices[0].message.content, "Ready.");
});
