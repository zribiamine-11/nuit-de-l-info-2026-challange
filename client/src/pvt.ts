/**
 * Reaction-time test engine, based on the Psychomotor Vigilance Test (PVT):
 * a stimulus after a random 2-6 s delay, react as fast as possible, for 1 minute.
 * Pressing before the stimulus is a false start; no response within 5 s is a lapse.
 * Plain class, outside React, so that timing never waits for a render.
 */

export const TEST_MS = 60_000;
export const LAPSE_MS = 500;
const MIN_DELAY_MS = 2000;
const MAX_DELAY_MS = 6000;
const NO_RESPONSE_MS = 5000;
const FEEDBACK_MS = 700;
const FALSE_START_MS = 900;

export type PvtPhase = "wait" | "go" | "feedback" | "done";

export interface PvtView {
  phase: PvtPhase;
  counter: number; // ms since the stimulus, shown as in the real PVT
  feedback: { text: string; kind: "ok" | "slow" | "early" } | null;
  remainingMs: number;
  count: number;
  falseStarts: number;
}

export class PvtEngine {
  private view: PvtView = { phase: "wait", counter: 0, feedback: null, remainingMs: TEST_MS, count: 0, falseStarts: 0 };
  private rts: number[] = [];
  private startedAt = 0;
  private goAt = 0;
  private timer = 0;
  private raf = 0;

  private readonly onChange: (v: PvtView) => void;
  private readonly onDone: (reactionTimes: number[], falseStarts: number) => void;
  private readonly rand: () => number;

  constructor(
    onChange: (v: PvtView) => void,
    onDone: (reactionTimes: number[], falseStarts: number) => void,
    rand: () => number = Math.random,
  ) {
    this.onChange = onChange;
    this.onDone = onDone;
    this.rand = rand;
  }

  start(): void {
    this.startedAt = performance.now();
    this.loop();
    this.nextTrial();
  }

  /** Touch, click or key press. */
  press(): void {
    if (this.view.phase === "go") {
      this.record(Math.round(performance.now() - this.goAt));
    } else if (this.view.phase === "wait") {
      window.clearTimeout(this.timer);
      this.set({ phase: "feedback", feedback: { text: "Trop tôt !", kind: "early" }, falseStarts: this.view.falseStarts + 1 });
      this.timer = window.setTimeout(() => this.nextTrial(), FALSE_START_MS);
    }
  }

  stop(): void {
    window.clearTimeout(this.timer);
    cancelAnimationFrame(this.raf);
  }

  private set(patch: Partial<PvtView>): void {
    this.view = { ...this.view, ...patch };
    this.onChange(this.view);
  }

  /** One animation loop drives the stimulus counter and the remaining time. */
  private loop = (): void => {
    const now = performance.now();
    const remainingMs = Math.max(0, TEST_MS - (now - this.startedAt));
    const counter = this.view.phase === "go" ? Math.round(now - this.goAt) : this.view.counter;
    if (counter !== this.view.counter || Math.ceil(remainingMs / 1000) !== Math.ceil(this.view.remainingMs / 1000)) {
      this.set({ counter, remainingMs });
    }
    this.raf = requestAnimationFrame(this.loop);
  };

  private nextTrial(): void {
    if (performance.now() - this.startedAt >= TEST_MS) {
      this.stop();
      this.set({ phase: "done", remainingMs: 0 });
      this.onDone(this.rts, this.view.falseStarts);
      return;
    }
    this.set({ phase: "wait", feedback: null, counter: 0 });
    const delay = MIN_DELAY_MS + this.rand() * (MAX_DELAY_MS - MIN_DELAY_MS);
    this.timer = window.setTimeout(() => {
      this.goAt = performance.now();
      this.set({ phase: "go", counter: 0 });
      this.timer = window.setTimeout(() => this.record(NO_RESPONSE_MS), NO_RESPONSE_MS);
    }, delay);
  }

  private record(rt: number): void {
    window.clearTimeout(this.timer);
    this.rts.push(rt);
    this.set({
      phase: "feedback",
      count: this.view.count + 1,
      feedback: { text: rt >= NO_RESPONSE_MS ? "Pas de réponse" : `${rt} ms`, kind: rt > LAPSE_MS ? "slow" : "ok" },
    });
    this.timer = window.setTimeout(() => this.nextTrial(), FEEDBACK_MS);
  }
}
