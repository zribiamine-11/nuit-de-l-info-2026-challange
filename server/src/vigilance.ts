import type { VigilanceResult } from "./types.js";

/**
 * Scoring of the reaction-time test, based on the Psychomotor Vigilance Test (PVT),
 * the reference test for fatigue and loss of alertness.
 * - Lapse: reaction slower than 500 ms.
 * - Degraded: median 20 % slower than the explorer's own baseline, or 2+ lapses,
 *   or 3+ false starts (pressing before the signal).
 */

export const LAPSE_MS = 500;
export const DEFAULT_BASELINE_MS = 290;

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** Baseline = median of the explorer's first 3 non-degraded tests. */
export function baselineFrom(history: VigilanceResult[]): number {
  const firsts = history.filter((r) => !r.degraded).slice(0, 3);
  if (!firsts.length) return DEFAULT_BASELINE_MS;
  return Math.round(median(firsts.map((r) => r.medianMs)));
}

export function scoreVigilance(
  reactionTimes: number[],
  falseStarts: number,
  history: VigilanceResult[],
  now = new Date(),
): VigilanceResult {
  const valid = reactionTimes.filter((rt) => Number.isFinite(rt) && rt >= 100 && rt <= 5000);
  if (valid.length < 5) throw new Error("Pas assez de réponses valides (minimum 5).");
  const baselineMs = baselineFrom(history);
  const medianMs = Math.round(median(valid));
  const meanMs = Math.round(valid.reduce((a, b) => a + b, 0) / valid.length);
  const lapses = valid.filter((rt) => rt > LAPSE_MS).length;
  const degraded = medianMs > baselineMs * 1.2 || lapses >= 2 || falseStarts >= 3;
  return { at: now.toISOString(), count: valid.length, medianMs, meanMs, lapses, falseStarts, baselineMs, degraded };
}

/** A few past results so the HQ chart is not empty on first launch. */
export function seedVigilance(now = new Date()): VigilanceResult[] {
  const at = (h: number) => new Date(now.getTime() - h * 3600_000).toISOString();
  const r = (h: number, medianMs: number, lapses: number): VigilanceResult => ({
    at: at(h),
    count: 18,
    medianMs,
    meanMs: medianMs + 15,
    lapses,
    falseStarts: 0,
    baselineMs: DEFAULT_BASELINE_MS,
    degraded: medianMs > DEFAULT_BASELINE_MS * 1.2 || lapses >= 2,
  });
  return [r(54, 284, 0), r(46, 291, 0), r(38, 296, 0), r(30, 302, 0), r(22, 288, 0), r(14, 311, 1), r(6, 318, 1)];
}
