import type { DirectorStage } from "../directors/types";
import type { PerformanceRoom } from "./room";
import type { ActorRuntimeCapabilities, PerformanceCatalog, PerformanceProject } from "./types";

interface PlanningVoiceConfig {
  baseUrl: string;
  model?: string;
  voice?: string;
  enabled: boolean;
}

export interface PlanningRehearsalCallbacks {
  onVoiceState?: (message: string) => void;
}

const stageLabel = (stage: DirectorStage): string => stage === "postfx"
  ? "PostFX Director"
  : `${stage[0].toUpperCase()}${stage.slice(1)} Director`;

class DirectorVoiceQueue {
  private context: AudioContext | null = null;
  private source: AudioBufferSourceNode | null = null;
  private queue: Promise<void> = Promise.resolve();
  private generation = 0;
  private request: AbortController | null = null;

  constructor(private config: PlanningVoiceConfig, private callbacks: PlanningRehearsalCallbacks) {}

  unlock(): void {
    if (!this.config.enabled || !this.config.model) {
      this.callbacks.onVoiceState?.(this.config.enabled ? "No loaded local TTS model" : "Briefings muted");
      return;
    }
    const generation = ++this.generation;
    this.request = new AbortController();
    try {
      this.context = new AudioContext();
      void this.context.resume().catch(() => {
        if (generation === this.generation) this.callbacks.onVoiceState?.("Browser blocked briefing audio");
      });
    } catch {
      this.callbacks.onVoiceState?.("Could not initialize briefing audio");
    }
  }

  enqueue(stage: DirectorStage, summary: string): void {
    if (!this.config.enabled || !this.config.model || !summary.trim()) return;
    const generation = this.generation;
    this.queue = this.queue.then(async () => {
      if (generation !== this.generation || !this.context) return;
      if (this.context.state !== "running") throw new Error("Briefing audio is locked. Start a show from the browser controls.");
      this.callbacks.onVoiceState?.(`Preparing ${stageLabel(stage)} briefing`);
      const response = await fetch(`${this.config.baseUrl}/v1/audio/speech`, {
        method: "POST",
        signal: AbortSignal.any([this.request!.signal, AbortSignal.timeout(45_000)]),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: this.config.model,
          input: `${stageLabel(stage)}. ${summary}`,
          voice: this.config.voice || "default",
          response_format: "wav",
          speed: stage === "camera" ? 1.04 : stage === "stage" ? 0.96 : 1,
        }),
      });
      if (!response.ok) throw new Error(`Director voice failed (${response.status}).`);
      if (generation !== this.generation) return;
      const buffer = await this.context.decodeAudioData((await response.arrayBuffer()).slice(0));
      if (generation !== this.generation) return;
      const source = this.context.createBufferSource();
      source.buffer = buffer;
      source.connect(this.context.destination);
      this.source = source;
      this.callbacks.onVoiceState?.(`${stageLabel(stage)} speaking`);
      await new Promise<void>((resolve) => {
        source.onended = () => resolve();
        source.start();
      });
      source.disconnect();
      if (this.source === source) this.source = null;
      if (generation === this.generation) this.callbacks.onVoiceState?.(`${stageLabel(stage)} briefing played`);
    }).catch((error) => {
      if (generation === this.generation) {
        this.callbacks.onVoiceState?.(error instanceof Error ? error.message : String(error));
      }
    });
  }

  async drain(): Promise<void> {
    await this.queue;
  }

  stop(): void {
    this.generation += 1;
    this.request?.abort();
    this.request = null;
    try { this.source?.stop(); } catch { /* already ended */ }
    this.source = null;
    this.queue = Promise.resolve();
  }

  async dispose(): Promise<void> {
    this.stop();
    const context = this.context;
    this.context = null;
    await context?.close();
  }
}

export class DirectorPlanningRehearsal {
  private voice: DirectorVoiceQueue;
  private timer = 0;
  private activeStage: DirectorStage = "performance";
  private shotIndex = 0;
  private actorIndex = 0;
  private actorIds: string[] = [];

  constructor(
    private room: PerformanceRoom,
    voiceConfig: PlanningVoiceConfig,
    callbacks: PlanningRehearsalCallbacks = {},
  ) {
    this.voice = new DirectorVoiceQueue(voiceConfig, callbacks);
  }

  unlockVoice(): void { this.voice.unlock(); }

  async start(
    project: PerformanceProject,
    catalog: PerformanceCatalog,
    capabilities: Map<string, ActorRuntimeCapabilities>,
    signal: AbortSignal,
  ): Promise<void> {
    this.stopVisuals();
    this.actorIds = project.actors.map((actor) => actor.id);
    this.activeStage = "performance";
    this.shotIndex = 0;
    this.actorIndex = 0;
    signal.throwIfAborted();
    const rehearsalClips = catalog.animations.filter((animation) => animation.loop &&
      (animation.category === "idle" || animation.category === "gesture"));
    for (const actor of project.actors) {
      if (!capabilities.get(actor.id)?.animationCompatible) continue;
      const clip = rehearsalClips.find((animation) =>
        animation.body === "any" || !actor.asset.body || animation.body === actor.asset.body,
      );
      if (clip) void this.room.playAnimation(actor.id, clip.url, { loop: true, speed: 0.28 }).catch(() => undefined);
    }
    await this.room.setStageEffects({ shader: "aurora", particles: "dust", physics: "none", intensity: 0.24, palette: "frost" });
    signal.throwIfAborted();
    this.nextShot();
    this.timer = window.setInterval(() => this.nextShot(), 4_200);
  }

  focus(stage: DirectorStage): void {
    this.activeStage = stage;
    this.shotIndex += 1;
    this.nextShot();
  }

  briefing(stage: DirectorStage, summary: string): void {
    this.focus(stage);
    this.voice.enqueue(stage, summary);
  }

  async drain(): Promise<void> {
    await this.voice.drain();
  }

  private nextShot(): void {
    const actorId = this.actorIds.length ? this.actorIds[this.actorIndex % this.actorIds.length] : undefined;
    this.room.setPlanningShot(this.activeStage, actorId, this.shotIndex);
    this.actorIndex += 1;
    this.shotIndex += 1;
  }

  private stopVisuals(): void {
    window.clearInterval(this.timer);
    this.timer = 0;
  }

  stop(project?: PerformanceProject): void {
    this.stopVisuals();
    this.voice.stop();
    for (const actorId of this.actorIds) this.room.stopAnimation(actorId);
    this.room.resetStageEffects();
    this.actorIds = [];
    if (project) this.room.setCameraPreset(project.actors.length > 1 ? "two-shot" : "portrait");
  }

  async dispose(project?: PerformanceProject): Promise<void> {
    this.stop(project);
    await this.voice.dispose();
  }
}
