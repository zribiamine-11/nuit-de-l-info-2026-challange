import { createHash, timingSafeEqual } from "node:crypto";
import { CAMP } from "./config.js";
import { destination } from "./geo.js";
import type { LatLng } from "./types.js";

/**
 * Cyber incident: QrX16 is hijacked through the fleet API. Star Command must
 * solve the incident file (Cyber Escape Challenge) and send the recovery code.
 */

/** Real minutes before the DUNE beacon loses track of the fleeing robot. */
export const CYBER_DEADLINE_MIN = 20;

/** Where the attacker drives the robot: deep into the dunes, north-west of camp. */
export const ESCAPE_POINT: LatLng = destination(CAMP, 300, 15_000);

/**
 * SHA-256 of the recovery code (final answer of the challenge). The plain code is
 * never stored on the server: same answer hash as the challenge page itself.
 */
const RECOVERY_CODE_SHA256 = "afec6f00d55a00a6281cb7386ffa07a97ac37804439838a3f845c5f14df4a08d";

/** Brute-force protection: at most this many attempts per rolling minute. */
export const MAX_ATTEMPTS_PER_MIN = 5;

/** Same normalisation as the challenge page: trim, upper case, no spaces or dashes. */
export function normalizeCode(code: string): string {
  return code.trim().toUpperCase().replace(/[\s-]+/g, "");
}

export function isRecoveryCode(code: string): boolean {
  const got = createHash("sha256").update(normalizeCode(code)).digest();
  const want = Buffer.from(RECOVERY_CODE_SHA256, "hex");
  return timingSafeEqual(got, want); // constant time: no timing leak
}

/**
 * Sliding-window rate limiter on recovery attempts, PER CALLER (user + IP):
 * a global counter would let anyone lock Star Command out with wrong codes.
 */
export class AttemptLimiter {
  private times = new Map<string, number[]>();

  /** Records an attempt; false if over the limit (the attempt is refused, not counted). */
  allow(now: number, key = "local"): boolean {
    const list = (this.times.get(key) ?? []).filter((t) => now - t < 60_000);
    this.times.set(key, list);
    if (list.length >= MAX_ATTEMPTS_PER_MIN) return false;
    list.push(now);
    return true;
  }

  /** Seconds until a new attempt is allowed for this caller. */
  retryAfterS(now: number, key = "local"): number {
    const oldest = (this.times.get(key) ?? [])[0] ?? now;
    return Math.max(1, Math.ceil((60_000 - (now - oldest)) / 1000));
  }
}
