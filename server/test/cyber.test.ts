import { describe, expect, it } from "vitest";
import { attachAlerts } from "../src/alerts.js";
import { CAMP } from "../src/config.js";
import { AttemptLimiter, CYBER_DEADLINE_MIN, isRecoveryCode, MAX_ATTEMPTS_PER_MIN, normalizeCode } from "../src/cyber.js";
import { distanceM } from "../src/geo.js";
import { CyberError, Simulation } from "../src/simulation.js";
import { Store } from "../src/store.js";

const t0 = new Date("2026-12-03T10:00:00Z");
const at = (i: number) => new Date(t0.getTime() + i * 2000);

function makeSim() {
  let seed = 3;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const sim = new Simulation(new Store(null, t0), { rand, replay: null, speed: 30 }, t0);
  attachAlerts(sim);
  return sim;
}
const run = (sim: Simulation, from: number, n: number) => {
  for (let i = from + 1; i <= from + n; i++) sim.step(at(i));
  return at(from + n);
};

describe("recovery code", () => {
  it("accepts the challenge answer however it is typed, nothing else", () => {
    expect(normalizeCode(" retour-47 ")).toBe("RETOUR47");
    expect(isRecoveryCode("retour 47")).toBe(true);
    expect(isRecoveryCode("RETOUR48")).toBe(false);
    expect(isRecoveryCode("KBXMQZ")).toBe(false); // the decoy
  });

  it("limits attempts per minute", () => {
    const l = new AttemptLimiter();
    for (let i = 0; i < MAX_ATTEMPTS_PER_MIN; i++) expect(l.allow(1000 + i)).toBe(true);
    expect(l.allow(2000)).toBe(false);
    expect(l.retryAfterS(2000)).toBeGreaterThan(50);
    expect(l.allow(62_000)).toBe(true);
  });
});

describe("QrX16 hijacking", () => {
  it("flees, refuses commands, raises the alert and hides its battery alert", () => {
    const sim = makeSim();
    sim.qrx16.battery = 20;
    sim.setScenario("piratage", t0);
    const t = run(sim, 0, 30);
    expect(sim.qrx16.status).toBe("pirate");
    expect(sim.cyber!.distanceFromCampM).toBeGreaterThan(200); // 15 km/h, real time: ~250 m per minute
    expect(sim.cyber!.distanceFromCampM).toBeLessThan(400);
    expect(sim.cyber!.trail.length).toBeGreaterThan(3);
    expect(() => sim.recallQrx(t)).toThrow(/piratage/);
    expect(() => sim.returnQrx(t)).toThrow(/piratage/);
    const ids = sim.alerts.map((a) => a.id);
    expect(ids).toContain("piratage-qrx16");
    expect(ids).not.toContain("batterie-qrx16");
  });

  it("the beacon loses the robot at the deadline: only the last position is known", () => {
    const sim = makeSim();
    sim.setScenario("piratage", t0);
    run(sim, 0, 10);
    const late = new Date(t0.getTime() + (CYBER_DEADLINE_MIN * 60 + 5) * 1000);
    sim.step(late);
    const frozen = sim.snapshot(late).qrx16.position;
    sim.step(new Date(late.getTime() + 60_000));
    expect(sim.cyber!.beaconLost).toBe(true);
    expect(sim.snapshot(new Date(late.getTime() + 60_000)).qrx16.position).toEqual(frozen);
  });

  it("wrong code refused, right code brings QrX16 home and closes the incident", () => {
    const sim = makeSim();
    sim.setScenario("piratage", t0);
    run(sim, 0, 20);
    expect(sim.recoverQrx("KBXMQZ", at(20))).toEqual({ ok: false });
    expect(sim.cyber!.failedAttempts).toBe(1);
    expect(sim.recoverQrx("retour47", at(21))).toEqual({ ok: true });
    expect(sim.qrx16.status).toBe("retour_base");
    expect(() => sim.recoverQrx("RETOUR47", at(22))).toThrow(CyberError);
    run(sim, 22, 400);
    expect(sim.qrx16.status).toBe("standby");
    expect(distanceM(sim.qrx16.position, CAMP)).toBeLessThan(1);
    expect(sim.alerts.some((a) => a.id.startsWith("piratage"))).toBe(false);
  });

  it("brute force is throttled with a 429", () => {
    const sim = makeSim();
    sim.setScenario("piratage", t0);
    for (let i = 0; i < MAX_ATTEMPTS_PER_MIN; i++) sim.recoverQrx("AAAA" + i, at(i));
    try {
      sim.recoverQrx("RETOUR47", at(6));
      expect.unreachable();
    } catch (err) {
      expect((err as CyberError).status).toBe(429);
    }
    expect(sim.qrx16.status).toBe("pirate");
    // Another caller is not locked out by the attacker's failures.
    expect(sim.recoverQrx("RETOUR47", at(7), "qg@10.0.0.2")).toEqual({ ok: true });
  });

  it("demo reset puts QrX16 back at camp", () => {
    const sim = makeSim();
    sim.setScenario("piratage", t0);
    run(sim, 0, 30);
    sim.setScenario("normal", at(31));
    expect(sim.cyber).toBeNull();
    expect(sim.qrx16.status).toBe("standby");
    expect(distanceM(sim.qrx16.position, CAMP)).toBeLessThan(1);
  });
});
