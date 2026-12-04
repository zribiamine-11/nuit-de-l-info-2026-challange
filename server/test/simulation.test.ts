import { describe, expect, it } from "vitest";
import { CAMP, INACTIVITY_LIMIT_MIN } from "../src/config.js";
import { distanceM } from "../src/geo.js";
import { Simulation } from "../src/simulation.js";
import { Store } from "../src/store.js";
import type { OutingPlan } from "../src/types.js";

const t0 = new Date("2026-12-03T10:00:00Z"); // 12:00 in Namibia
const at = (ticks: number) => new Date(t0.getTime() + ticks * 2000);

function makeSim() {
  let seed = 42;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  return new Simulation(new Store(null, t0), { rand, replay: null, speed: 30 }, t0);
}

function plan(overrides: Partial<OutingPlan["request"]> = {}): OutingPlan {
  return {
    id: "p1",
    request: { durationHours: 2, distanceKm: 4, mode: "pied", departure: t0.toISOString(), ...overrides },
    returnAt: t0.toISOString(),
    conditions: { maxWbgt: 25, maxTemp: 30, maxGusts: 20, stormRisk: false, afterSunset: false },
    waterLiters: 3,
    foodKcal: 500,
    items: [],
    totalWeightKg: 8,
    decision: "GO",
    reasons: [],
    suggestedDeparture: null,
  };
}

describe("simulation", () => {
  it("dehydrates over time and a drink reduces the deficit", () => {
    const sim = makeSim();
    for (let i = 1; i <= 60; i++) sim.step(at(i));
    const before = sim.vitals.dehydration;
    expect(before).toBeGreaterThan(0.4);
    sim.drink(0.5, at(61));
    expect(sim.vitals.dehydration).toBeLessThan(before);
    expect(sim.store.drinkLog[0].source).toBe("camp");
  });

  it("walks out and back, then finishes the outing", () => {
    const sim = makeSim();
    sim.startOuting(plan(), t0);
    let i = 0;
    let maxDist = 0;
    while (sim.outing && i < 500) {
      sim.step(at(++i));
      maxDist = Math.max(maxDist, distanceM(sim.position, CAMP));
    }
    expect(sim.outing).toBeNull();
    expect(maxDist).toBeGreaterThan(1900);
    expect(sim.vitals.steps).toBeGreaterThan(1000);
    // 2 h at 30x = 4 real minutes = 120 ticks
    expect(i).toBeGreaterThan(100);
    expect(i).toBeLessThan(140);
  });

  it("QrX16 return picks up the explorer and brings him to camp", () => {
    const sim = makeSim();
    sim.startOuting(plan({ mode: "qrx16" }), t0);
    for (let i = 1; i <= 30; i++) sim.step(at(i));
    expect(distanceM(sim.position, CAMP)).toBeGreaterThan(500);
    sim.returnQrx(at(31));
    let i = 31;
    while (sim.outing && i < 200) sim.step(at(++i));
    expect(sim.outing).toBeNull();
    expect(sim.qrx16.status).toBe("standby");
    expect(distanceM(sim.position, CAMP)).toBeLessThan(1);
  });

  it("serpent scenario forces a dangerous snake close to camp", () => {
    const sim = makeSim();
    sim.setScenario("serpent", t0);
    const d = sim.ch2019.lastDetection!;
    expect(d.species.danger).toBe("eleve");
    expect(d.distanceFromCampM).toBeLessThan(50);
    expect(sim.snakeActive).toBe(true);
    expect(sim.ch2019.status).toBe("alerte");
  });

  it("immobile scenario accumulates inactivity, check-in resets it", () => {
    const sim = makeSim();
    sim.setScenario("immobile", t0);
    for (let i = 1; i <= 10; i++) sim.step(at(i));
    expect(sim.vitals.inactiveMin).toBeGreaterThanOrEqual(INACTIVITY_LIMIT_MIN);
    sim.checkin(at(11));
    expect(sim.vitals.inactiveMin).toBe(0);
  });

  it("epuisement scenario raises fatigue and injects a degraded vigilance test", () => {
    const sim = makeSim();
    sim.setScenario("epuisement", t0);
    for (let i = 1; i <= 20; i++) sim.step(at(i));
    expect(sim.vitals.fatigue).toBeGreaterThanOrEqual(80);
    expect(sim.snapshot(at(20)).lastVigilance).toMatchObject({ degraded: true, simulated: true });
  });
});
