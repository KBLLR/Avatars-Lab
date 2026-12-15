export type BrokerMode = "off" | "observe" | "enforce";

export type GatewayTextService =
  | { state: "ready"; model: string }
  | { state: "idle" | "offline" | "unverified" };

export type GatewayAudioStatus = "healthy" | "offline" | "unknown";

export interface GatewayRuntimeSnapshot {
  gatewayOnline: boolean;
  textService: GatewayTextService;
  brokerMode: BrokerMode | null;
  pressureLabel: string | null;
  audioStatus: GatewayAudioStatus;
  voices: string[];
  ttsModels: string[];
}

export interface TtsSelection {
  model: string;
  voice: string;
  streaming: boolean;
}

const VALID_BROKER_MODES = new Set<BrokerMode>(["off", "observe", "enforce"]);
const PREFERRED_VOICES = ["lullabot", "cloe", "sasha", "eugenie", "michael"];

const shortModelId = (model: string): string => model.trim().split("/").pop()?.toLowerCase() ?? "";

export function supportsStreamingTts(model: string): boolean {
  const short = shortModelId(model);
  return short === "qwen" || short === "qwen3-tts";
}

function parseVoices(payload: unknown): string[] {
  const list = (payload as { voices?: unknown } | null)?.voices;
  if (!Array.isArray(list)) return [];
  const names: string[] = [];
  for (const item of list) {
    if (typeof item === "string" && item.trim()) names.push(item.trim());
    else if (item && typeof item === "object" && typeof (item as { name?: unknown }).name === "string") {
      const name = (item as { name: string }).name.trim();
      if (name) names.push(name);
    }
  }
  return [...new Set(names)];
}

function parseTtsModels(payload: unknown): string[] {
  const list = (payload as { data?: unknown } | null)?.data;
  if (!Array.isArray(list)) return [];
  const models: string[] = [];
  for (const raw of list) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as { id?: unknown; _audio_lane?: unknown };
    if (typeof item.id !== "string" || !item.id.trim()) continue;
    if (item._audio_lane === "tts" || item.id.startsWith("tts/")) models.push(item.id.trim());
  }
  return [...new Set(models)];
}

async function fetchJson(
  fetcher: typeof fetch,
  url: string,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<any | null> {
  const timeout = AbortSignal.timeout(timeoutMs);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  try {
    const response = await fetcher(url, { cache: "no-store", signal: combined });
    if (!response.ok) return null;
    return await response.json();
  } catch {
    signal?.throwIfAborted();
    return null;
  }
}

/**
 * Reads the browser-safe Core-X Gateway runtime endpoints that mirror Core-X Wall Menu Bar:
 * - GET /health (gateway, mlx-llm resident model, mlx-audio readiness)
 * - GET /v1/memory/state (read-only Memory Broker mode & Unified Memory pressure)
 * - GET /v1/audio/voices & GET /v1/models when mlx-audio is healthy
 */
export async function probeGatewayRuntime(options: {
  llmBaseUrl: string;
  audioBaseUrl: string;
  signal?: AbortSignal;
  fetcher?: typeof fetch;
}): Promise<GatewayRuntimeSnapshot> {
  const fetcher = options.fetcher ?? fetch;
  const llmBase = options.llmBaseUrl.replace(/\/$/, "");
  const audioBase = options.audioBaseUrl.replace(/\/$/, "");

  const [health, memoryState] = await Promise.all([
    fetchJson(fetcher, `${llmBase}/health`, 4_000, options.signal),
    fetchJson(fetcher, `${llmBase}/v1/memory/state`, 3_000, options.signal),
  ]);

  const gatewayOnline = Boolean(health && (typeof health.status === "string" || typeof health.services === "object"));
  const llm = health?.services?.["mlx-llm"];
  let textService: GatewayTextService = { state: "offline" };
  if (gatewayOnline && llm?.status === "healthy") {
    if (llm.model_loaded === false && llm.current_model == null) {
      textService = { state: "idle" };
    } else if (
      llm.model_loaded === true &&
      typeof llm.current_model === "string" &&
      /^text\/[!-~]+$/.test(llm.current_model)
    ) {
      textService = { state: "ready", model: llm.current_model };
    } else {
      textService = { state: "unverified" };
    }
  }

  const rawBroker =
    typeof memoryState?.broker_mode === "string"
      ? (memoryState.broker_mode as BrokerMode)
      : typeof memoryState?.mode === "string"
        ? (memoryState.mode as BrokerMode)
        : null;
  const brokerMode = rawBroker && VALID_BROKER_MODES.has(rawBroker) ? rawBroker : null;
  const pressureLabel = typeof memoryState?.pressure_label === "string" ? memoryState.pressure_label : null;

  const audio = health?.services?.["mlx-audio"];
  const audioStatus: GatewayAudioStatus =
    !gatewayOnline
      ? "offline"
      : audio?.status === "healthy"
        ? "healthy"
        : audio?.status
          ? "offline"
          : "unknown";

  if (audioStatus !== "healthy") {
    return { gatewayOnline, textService, brokerMode, pressureLabel, audioStatus, voices: [], ttsModels: [] };
  }

  const [voicesPayload, modelsPayload] = await Promise.all([
    fetchJson(fetcher, `${audioBase}/v1/audio/voices`, 3_000, options.signal),
    fetchJson(fetcher, `${llmBase}/v1/models`, 3_000, options.signal),
  ]);

  return {
    gatewayOnline,
    textService,
    brokerMode,
    pressureLabel,
    audioStatus,
    voices: parseVoices(voicesPayload),
    ttsModels: parseTtsModels(modelsPayload),
  };
}

export function resolveTtsSelection(
  snapshot: GatewayRuntimeSnapshot,
  preferences: { ttsModel?: string; ttsVoice?: string },
): TtsSelection {
  const configuredModel = preferences.ttsModel?.trim() || "";
  const availableModels = snapshot.ttsModels;
  let model = "tts/qwen";
  if (configuredModel) {
    if (!availableModels.length) {
      model = configuredModel;
    } else {
      const exact = availableModels.find((item) => item === configuredModel);
      const byShort = availableModels.find((item) => shortModelId(item) === shortModelId(configuredModel));
      model = exact || byShort || availableModels.find((item) => supportsStreamingTts(item)) || availableModels[0];
    }
  } else if (availableModels.length) {
    model = availableModels.find((item) => supportsStreamingTts(item)) || availableModels[0];
  }

  const configuredVoice = preferences.ttsVoice?.trim() || "";
  const availableVoices = snapshot.voices;
  let voice = configuredVoice || "default";
  if (availableVoices.length) {
    if (configuredVoice && configuredVoice !== "default" && availableVoices.includes(configuredVoice)) {
      voice = configuredVoice;
    } else {
      voice = PREFERRED_VOICES.find((name) => availableVoices.includes(name)) || availableVoices[0];
    }
  }

  return { model, voice, streaming: supportsStreamingTts(model) };
}

export function describeRuntimeStatus(options: {
  snapshot: GatewayRuntimeSnapshot;
  mode: "gateway" | "guided";
  residentModel?: string;
  selection: TtsSelection;
  voiceMuted: boolean;
  audioLocked: boolean;
  ttsError?: string;
  reason?: string;
}): string {
  const { snapshot, mode, residentModel, selection, voiceMuted, audioLocked, ttsError, reason } = options;
  const parts: string[] = [];

  if (mode === "gateway" && residentModel) {
    parts.push(`Talking through the Core-X Gateway (${residentModel})`);
  } else {
    const why =
      reason ||
      (!snapshot.gatewayOnline
        ? "Gateway offline"
        : snapshot.textService.state === "idle"
          ? "no resident text model (select in Core-X Wall)"
          : snapshot.textService.state === "offline"
            ? "text service offline (check Core-X Wall)"
            : "");
    parts.push(`Guided mode${why ? ` · ${why}` : ""}`);
  }

  if (snapshot.brokerMode) {
    const pressure = snapshot.pressureLabel && snapshot.pressureLabel !== "normal" ? ` · ${snapshot.pressureLabel} pressure` : "";
    parts.push(`Wall broker: ${snapshot.brokerMode}${pressure}`);
  }

  if (snapshot.audioStatus === "healthy") {
    if (voiceMuted) parts.push("voice muted");
    else if (audioLocked) parts.push("tap or click to enable voice");
    else if (ttsError) parts.push(`voice error (${ttsError})`);
    else parts.push(`voice ready (${selection.voice})`);
  } else if (snapshot.gatewayOnline) {
    parts.push("voice offline (start mlx-audio in Core-X Wall)");
  } else {
    parts.push("voice offline");
  }

  return parts.join(" · ") + ".";
}
