type LegacyMessage = Record<string, any>;
type LegacyTool = Record<string, any>;

export function extractOpenResponseText(payload: any): string {
  if (typeof payload?.output_text === "string") return payload.output_text;
  const parts: string[] = [];
  for (const item of payload?.output || []) {
    if (item?.type !== "message") continue;
    for (const content of item.content || []) {
      if (["output_text", "text"].includes(content?.type) && typeof content.text === "string") {
        parts.push(content.text);
      }
    }
  }
  return parts.join("");
}

async function fetchResidentPayload(
  baseUrl: string, body: Record<string, unknown>, signal?: AbortSignal, expectedModel?: string,
) {
  const response = await fetch(baseUrl.replace(/\/$/, "") + "/v1/responses/resident", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ ...body, stream: false }),
    signal,
  });

  if (!response.ok) {
    await response.body?.cancel();
    if (response.status === 409) {
      throw new Error("No resident model was admitted. Check the Core-X Memory panel before retrying.");
    }
    throw new Error("Resident-only Gateway request unavailable (HTTP " + response.status + ").");
  }

  const model = response.headers.get("X-CoreX-Loaded-Model-Only");
  if (response.headers.get("X-CoreX-Loaded-Model-Guard") !== "1" || !model || model === "auto") {
    await response.body?.cancel();
    throw new Error("The Gateway did not verify resident-model admission.");
  }
  if (expectedModel && model !== expectedModel) {
    await response.body?.cancel();
    throw new Error("The resident model changed before the tool result was completed.");
  }
  const payload = await response.json();
  const hasCompletedOutput =
    Array.isArray(payload?.output) &&
    payload.output.some((item: any) => item?.status === "completed");
  const isCompleted =
    payload?.status === "completed" ||
    (payload?.status == null && payload?.finish_reason === "stop" && hasCompletedOutput);
  if (!isCompleted || payload.model !== model) {
    throw new Error("The admitted model did not return a verified, complete reply.");
  }
  return payload;
}

export async function requestResidentReply(options: {
  baseUrl: string;
  expectedModel?: string;
  input: readonly { role: "user" | "assistant"; content: string }[];
  instructions: string;
  maxOutputTokens: number;
  signal?: AbortSignal;
}): Promise<string> {
  const payload = await fetchResidentPayload(options.baseUrl, {
    input: options.input,
    instructions: options.instructions,
    max_output_tokens: options.maxOutputTokens,
  }, options.signal, options.expectedModel);
  return extractOpenResponseText(payload).trim();
}

function normalizeTools(tools: LegacyTool[]) {
  return tools.map((tool) => {
    const fn = tool.function || tool;
    return {
      type: "function",
      name: fn.name,
      description: fn.description,
      parameters: fn.parameters || { type: "object", properties: {} },
    };
  });
}

function normalizeInput(messages: LegacyMessage[]) {
  const input: LegacyMessage[] = [];
  for (const message of messages) {
    if (message.role === "system") continue;
    if (message.role === "tool") {
      input.push({
        type: "function_call_output",
        call_id: message.tool_call_id,
        output: typeof message.content === "string" ? message.content : JSON.stringify(message.content),
      });
      continue;
    }
    if (message.role === "assistant" && Array.isArray(message.tool_calls)) {
      if (message.content) input.push({ role: "assistant", content: message.content });
      for (const call of message.tool_calls) {
        input.push({
          type: "function_call",
          call_id: call.id,
          name: call.function?.name,
          arguments: call.function?.arguments || "{}",
        });
      }
      continue;
    }
    input.push({ role: message.role, content: message.content });
  }
  return input;
}

function toLegacyAssistant(payload: any) {
  const toolCalls = (payload?.output || [])
    .filter((item: any) => item?.type === "function_call")
    .map((item: any) => ({
      id: item.call_id || item.id,
      type: "function",
      function: {
        name: item.name,
        arguments: item.arguments || "{}",
      },
    }));
  return {
    role: "assistant",
    content: extractOpenResponseText(payload) || null,
    ...(toolCalls.length ? { tool_calls: toolCalls } : {}),
  };
}

export async function requestOpenResponsesTurn(options: {
  baseUrl: string;
  messages: LegacyMessage[];
  tools?: LegacyTool[];
  signal?: AbortSignal;
} & ({ model: string; residentOnly?: false } | { residentOnly: true; expectedModel?: string })) {
  const instructions = options.messages
    .filter((message) => message.role === "system")
    .map((message) => String(message.content || ""))
    .filter(Boolean)
    .join("\n\n");
  const body = {
    input: normalizeInput(options.messages),
    ...(instructions ? { instructions } : {}),
    ...(options.tools?.length ? { tools: normalizeTools(options.tools), tool_choice: "auto" } : {}),
  };

  let payload;
  if (options.residentOnly === true) {
    payload = await fetchResidentPayload(
      options.baseUrl, { ...body, max_output_tokens: 512 }, options.signal, options.expectedModel,
    );
  } else {
    const response = await fetch(options.baseUrl.replace(/\/$/, "") + "/v1/responses", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ ...body, model: options.model, stream: false }),
      signal: options.signal,
    });
    if (!response.ok) {
      const detail = await response.text();
      throw new Error("OpenResponses error (" + response.status + "): " + detail);
    }
    payload = await response.json();
  }
  return {
    id: payload.id,
    model: payload.model as string | undefined,
    choices: [{ message: toLegacyAssistant(payload), finish_reason: payload.status }],
    usage: payload.usage,
  };
}
