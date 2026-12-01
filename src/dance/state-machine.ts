import type { TalkingHead } from "@met4citizen/talkinghead";
import type { AnimationClip, Choreography, PoseClip } from "./types";

export type DanceState = "idle" | "playing" | "choreography";
export interface DanceStateEvent {
  type: "stateChange" | "animationStart" | "animationEnd" | "choreographyEnd" | "error";
  state: DanceState;
  animation?: AnimationClip;
  step?: number;
  error?: Error;
}

type DanceStateListener = (event: DanceStateEvent) => void;
type PlaybackOptions = { loop?: boolean; speed?: number };

export class DanceStateMachine {
  private head: TalkingHead | null = null;
  private state: DanceState = "idle";
  private listeners = new Set<DanceStateListener>();
  private revision = 0;
  private pendingLoad: Promise<unknown> = Promise.resolve();
  private endWait?: () => void;
  private elapsed = 0;
  private startedAt: number | null = null;
  private rate = 1;

  attach(head: TalkingHead): void {
    this.stop();
    this.head = head;
  }

  detach(): void {
    this.stop();
    this.head = null;
  }

  getState(): DanceState { return this.state; }

  getElapsedTime(): number {
    return this.elapsed + (this.startedAt === null ? 0 : (performance.now() - this.startedAt) * this.rate);
  }

  on(listener: DanceStateListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  stop(): void {
    this.revision += 1;
    this.endWait?.();
    this.head?.stopAnimation();
    this.elapsed = 0;
    this.startedAt = null;
    this.setState("idle");
  }

  async settleLoads(): Promise<void> {
    await this.pendingLoad;
  }

  play(animation: AnimationClip, options: PlaybackOptions = {}): void {
    const rate = options.speed ?? 1;
    this.run("playing", rate, async (revision) => {
      do {
        this.elapsed = 0;
        if (!await this.startMotion(revision, animation.url, animation.duration_ms, rate)) return;
        this.emit({ type: "animationStart", state: "playing", animation });
        if (!await this.advance(revision, animation.duration_ms)) return;
      } while (options.loop && animation.loopable);
      this.emit({ type: "animationEnd", state: "playing", animation });
    });
  }

  playPose(pose: PoseClip): void {
    this.run("playing", 1, async (revision) => {
      if (await this.startMotion(revision, pose.url, pose.duration_ms, 1, true)) {
        await this.advance(revision, pose.duration_ms);
      }
    });
  }

  playChoreography(
    choreography: Choreography,
    animations: Map<string, AnimationClip>,
    options: PlaybackOptions = {},
  ): void {
    const rate = options.speed ?? 1;
    this.run("choreography", rate, async (revision) => {
      const steps = [...choreography.steps].sort((a, b) => a.start_ms - b.start_ms).map((step) => {
        const animation = animations.get(step.clip_id);
        if (!animation) throw new Error(`Motion unavailable for this avatar: ${step.clip_id}`);
        return { step, animation, end: step.start_ms + (step.duration_ms ?? animation.duration_ms) };
      });
      if (!steps.length) throw new Error("Add an animation to the timeline before playing.");
      if (steps.some(({ step, end }, index) => !Number.isFinite(step.start_ms) || step.start_ms < (steps[index - 1]?.end ?? 0)
        || !Number.isFinite(end) || end <= step.start_ms || end > choreography.duration_ms)) {
        throw new Error("The choreography contains overlapping or invalid step times.");
      }
      do {
        this.elapsed = 0;
        for (const [index, { step, animation, end }] of steps.entries()) {
          if (!await this.advance(revision, step.start_ms)) return;
          if (!await this.startMotion(revision, animation.url, end - step.start_ms, rate * (step.speed ?? 1))) return;
          this.emit({ type: "animationStart", state: "choreography", animation, step: index });
          if (!await this.advance(revision, end)) return;
          this.head?.stopAnimation();
        }
        if (!await this.advance(revision, choreography.duration_ms)) return;
      } while (options.loop);
      this.emit({ type: "choreographyEnd", state: "choreography" });
    });
  }

  private run(state: DanceState, rate: number, work: (revision: number) => Promise<void>): void {
    this.stop();
    if (!this.head) return;
    const revision = this.revision;
    this.rate = rate;
    this.setState(state);
    void work(revision).catch((error: unknown) => {
      if (revision !== this.revision) return;
      const reason = error instanceof Error ? error : new Error(String(error));
      this.emit({ type: "error", state, error: reason });
    }).finally(() => {
      if (revision !== this.revision) return;
      this.head?.stopAnimation();
      this.startedAt = null;
      this.setState("idle");
    });
  }

  private async startMotion(revision: number, url: string, durationMs: number, speed: number, pose = false): Promise<boolean> {
    const head = this.head;
    if (!head) return false;
    // TalkingHead's loader cannot abort. Let a stale load finish and clean up before any newer one can start.
    const load = this.pendingLoad.then(async () => {
      if (revision !== this.revision) return false;
      head.start();
      if (pose) {
        await head.playPose(url, null, durationMs / 1000);
      } else {
        await head.playAnimation(url, null, durationMs * speed / this.rate / 1000);
      }
      if (revision !== this.revision) {
        head.stopAnimation();
        return false;
      }
      if (pose ? head.poseName !== url : !head.mixer) throw new Error("The file contains no usable motion.");
      if (!pose) head.mixer.timeScale = speed;
      return true;
    });
    this.pendingLoad = load.catch(() => undefined);
    return load;
  }

  private advance(revision: number, target: number): Promise<boolean> {
    if (revision !== this.revision) return Promise.resolve(false);
    const duration = target - this.elapsed;
    if (duration <= 0) return Promise.resolve(true);
    this.startedAt = performance.now();
    return new Promise((resolve) => {
      const timer = window.setTimeout(() => {
        this.endWait = undefined;
        this.startedAt = null;
        this.elapsed = target;
        resolve(true);
      }, duration / this.rate);
      this.endWait = () => {
        clearTimeout(timer);
        this.endWait = undefined;
        resolve(false);
      };
    });
  }

  private setState(state: DanceState): void {
    if (this.state === state) return;
    this.state = state;
    this.emit({ type: "stateChange", state });
  }

  private emit(event: DanceStateEvent): void {
    this.listeners.forEach((listener) => listener(event));
  }
}

export const createDanceStateMachine = (): DanceStateMachine => new DanceStateMachine();
