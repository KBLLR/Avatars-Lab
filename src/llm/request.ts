/**
 * Robust LLM Request Client
 * Features: timeout, retry with exponential backoff, streaming, abort support
 */

import { extractOpenResponseText } from "../runtime/openresponses-client";

export interface LLMRequestOptions {
  baseUrl: string;
  prompt: string;
  model: string;
  residentOnly?: boolean;
  systemPrompt?: string;
  maxTokens?: number;
  temperature?: number;
  timeoutMs?: number;
  retries?: number;
  retryDelayMs?: number;
  stream?: boolean;
  onChunk?: (chunk: string, accumulated: string) => void;
  onProgress?: (message: string) => void;
  signal?: AbortSignal;
}

export interface LLMResponse {
  content: string;
  finishReason?: string;
  incompleteReason?: string;
  usage?: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
}

export class LLMRequestError extends Error {
  constructor(
    message: string,
    public readonly code: "timeout" | "network" | "server" | "parse" | "cancelled" | "resident",
    public readonly statusCode?: number,
    public readonly retryable: boolean = false
  ) {
    super(message);
    this.name = "LLMRequestError";
  }
}

const DEFAULT_SYSTEM_PROMPT =
  "Return valid JSON only. No markdown code blocks. No prose before or after the JSON.";

const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/**
 * Make a robust LLM request with timeout, retry, and optional streaming
 */
export async function requestLLM(options: LLMRequestOptions): Promise<LLMResponse> {
  const {
    baseUrl,
    prompt,
    model,
    residentOnly = false,
    systemPrompt = DEFAULT_SYSTEM_PROMPT,
    maxTokens = 1500,
    temperature = 0.4,
    timeoutMs = 45000,
    retries = 2,
    retryDelayMs = 1000,
    stream = false,
    onChunk,
    onProgress,
    signal: externalSignal
  } = options;

  let lastError: Error | null = null;

  for (let attempt = 0; attempt <= retries; attempt++) {
    // Create abort controller for this attempt
    const controller = new AbortController();
    let timeoutId: ReturnType<typeof setTimeout> | null = null;

    // Combine external signal with our timeout signal
    const handleExternalAbort = () => {
      controller.abort();
    };

    if (externalSignal) {
      if (externalSignal.aborted) {
        throw new LLMRequestError("Request cancelled", "cancelled", undefined, false);
      }
      externalSignal.addEventListener("abort", handleExternalAbort);
    }

    try {
      // Set timeout
      timeoutId = setTimeout(() => {
        controller.abort();
      }, timeoutMs);

      if (attempt > 0) {
        const waitMs = retryDelayMs * Math.pow(2, attempt - 1);
        onProgress?.(`Retry ${attempt}/${retries} in ${waitMs}ms...`);
        await delay(waitMs);
      }

      onProgress?.(`Requesting LLM (attempt ${attempt + 1}/${retries + 1})...`);

      const route = residentOnly ? "/v1/responses/resident" : "/v1/responses";
      const response = await fetch(`${baseUrl.replace(/\/$/, "")}${route}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Accept": stream ? "text/event-stream" : "application/json"
        },
        signal: controller.signal,
        body: JSON.stringify({
          model: residentOnly ? undefined : model,
          temperature,
          max_output_tokens: maxTokens,
          stream,
          instructions: systemPrompt,
          input: prompt,
        })
      });

      if (residentOnly) {
        const guarded = response.headers.get("X-CoreX-Loaded-Model-Guard") === "1";
        const admittedModel = response.headers.get("X-CoreX-Loaded-Model-Only");
        if (!response.ok || !guarded || admittedModel !== model) {
          await response.body?.cancel();
          const detail = response.status === 404 || !guarded
            ? "The resident-only Gateway route is unavailable."
            : !response.ok
              ? `The resident-only Gateway refused analysis (HTTP ${response.status}).`
              : "The resident model changed. Refresh diagnostics before retrying.";
          throw new LLMRequestError(detail, "resident", response.status);
        }
      }

      if (!response.ok) {
        const errorText = await response.text().catch(() => "Unknown error");
        const isRetryable = response.status >= 500 || response.status === 429;
        throw new LLMRequestError(
          `LLM server error: ${response.status} - ${errorText}`,
          "server",
          response.status,
          isRetryable
        );
      }

      // Handle streaming response
      if (stream && response.body && onChunk) {
        const content = await parseStreamingResponse(response.body, onChunk, controller.signal, residentOnly);
        return { content, finishReason: "stop" };
      }

      // Handle regular JSON response
      const data = await response.json();
      if (residentOnly && data?.status !== "completed") {
        throw new LLMRequestError("The resident model did not complete its response.", "server");
      }
      const content = extractOpenResponseText(data);
      const finishReason = data?.status;
      const incompleteReason = typeof data?.incomplete_details?.reason === "string"
        ? data.incomplete_details.reason
        : undefined;
      const usage = data?.usage ? {
        promptTokens: data.usage.input_tokens || 0,
        completionTokens: data.usage.output_tokens || 0,
        totalTokens: data.usage.total_tokens || 0
      } : undefined;

      return { content, finishReason, incompleteReason, usage };

    } catch (err) {
      // Clear timeout
      if (timeoutId) {
        clearTimeout(timeoutId);
      }

      // Check if it's an external abort
      if (externalSignal?.aborted) {
        throw new LLMRequestError("Request cancelled by user", "cancelled", undefined, false);
      }

      // Handle abort (timeout)
      if (err instanceof Error && err.name === "AbortError") {
        lastError = new LLMRequestError(
          `Request timed out after ${timeoutMs}ms`,
          "timeout",
          undefined,
          true
        );
      } else if (err instanceof LLMRequestError) {
        lastError = err;
        if (!err.retryable) {
          throw err;
        }
      } else if (err instanceof TypeError) {
        // Network error
        lastError = new LLMRequestError(
          `Network error: ${err.message}`,
          "network",
          undefined,
          true
        );
      } else {
        lastError = err instanceof Error ? err : new Error(String(err));
      }

      // Don't retry if we've exhausted attempts
      if (attempt === retries) {
        throw lastError;
      }

      onProgress?.(`Request failed: ${lastError.message}. Retrying...`);

    } finally {
      if (timeoutId !== null) clearTimeout(timeoutId);
      if (externalSignal) {
        externalSignal.removeEventListener("abort", handleExternalAbort);
      }
    }
  }

  throw lastError || new Error("Request failed after retries");
}

/**
 * Parse SSE streaming response from the LLM
 */
async function parseStreamingResponse(
  body: ReadableStream<Uint8Array>,
  onChunk: (chunk: string, accumulated: string) => void,
  signal?: AbortSignal,
  requireCompletion = false,
): Promise<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let accumulated = "";
  let completed = false;

  const consumeLine = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith("data: ") || trimmed === "data: [DONE]") return;
    let payload;
    try { payload = JSON.parse(trimmed.slice(6)); } catch { return; }
    if (payload?.type === "response.completed") completed = true;
    if (requireCompletion && ["response.failed", "response.incomplete", "error"].includes(payload?.type)) {
      throw new LLMRequestError("The resident model did not complete its response.", "server");
    }
    const delta = payload?.type === "response.output_text.delta" ? payload.delta || payload.data?.delta : "";
    if (typeof delta === "string" && delta) {
      accumulated += delta;
      onChunk(delta, accumulated);
    }
  };

  try {
    while (true) {
      if (signal?.aborted) throw new DOMException("Streaming cancelled", "AbortError");
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";
      lines.forEach(consumeLine);
    }
    consumeLine(buffer + decoder.decode());
    if (requireCompletion && !completed) throw new LLMRequestError("The resident response stream ended early.", "server");
    return accumulated;
  } catch (error) {
    void reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }
}

/**
 * Quick non-streaming request helper
 */
export async function quickRequest(
  baseUrl: string,
  model: string,
  prompt: string,
  options?: Partial<LLMRequestOptions>
): Promise<string> {
  const response = await requestLLM({
    baseUrl,
    model,
    prompt,
    ...options
  });
  return response.content;
}
