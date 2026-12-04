import { useEffect, useRef } from "react";
import type { Alert } from "./types.ts";

/**
 * Sound + vibration when a new danger alert appears (or an alert becomes danger).
 * Browsers only allow audio after a user gesture: the AudioContext is unlocked
 * on the first tap anywhere in the app.
 */

let ctx: AudioContext | null = null;

function unlock() {
  if (!ctx) ctx = new AudioContext();
  if (ctx.state === "suspended") void ctx.resume();
}
if (typeof window !== "undefined") {
  window.addEventListener("pointerdown", unlock, { once: false, passive: true });
  window.addEventListener("keydown", unlock, { once: false });
}

/** Three short high beeps: distinct from any natural sound in the desert. */
export function beep(pattern: number[] = [0, 0.25, 0.5]) {
  if (!ctx || ctx.state !== "running") return;
  const t0 = ctx.currentTime;
  for (const offset of pattern) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "square";
    osc.frequency.value = 1400;
    gain.gain.setValueAtTime(0.0001, t0 + offset);
    gain.gain.exponentialRampToValueAtTime(0.25, t0 + offset + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + offset + 0.18);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t0 + offset);
    osc.stop(t0 + offset + 0.2);
  }
}

export function vibrate() {
  if ("vibrate" in navigator) navigator.vibrate([300, 120, 300, 120, 300]);
}

export function useAlarm(alerts: Alert[] | undefined) {
  // id -> level already signalled. Starts null so alerts present at load do not ring.
  const seen = useRef<Map<string, string> | null>(null);

  useEffect(() => {
    if (!alerts) return;
    const prev = seen.current;
    const next = new Map(alerts.map((a) => [a.id, a.level]));
    if (prev) {
      const fresh = alerts.some((a) => a.level === "danger" && !a.acknowledged && prev.get(a.id) !== "danger");
      if (fresh) {
        beep();
        vibrate();
      }
    }
    seen.current = next;
  }, [alerts]);
}
