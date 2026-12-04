import { describe, expect, it } from "vitest";
import { CAMP } from "../src/config.js";
import { foodNeedKcal, type PlanContext, PlanRegistry, planOuting, sweatRateLh, waterNeedL } from "../src/outing.js";
import { defaultDevices } from "../src/simulation.js";
import type { Vitals } from "../src/types.js";
import { applyScenario, fallbackWeather } from "../src/weather.js";

// 04:00 UTC = 06:00 in Namibia: a cool morning in the offline model.
const now = new Date("2026-12-03T04:00:00Z");

const vitals = (o: Partial<Vitals> = {}): Vitals => ({
  heartRate: 70, coreTemp: 37, skinTemp: 33, spo2: 98, respiration: 13, dehydration: 0.5, fatigue: 20,
  activity: "repos", steps: 0, inactiveMin: 0, lastMovementAt: now.toISOString(),
  lastInteractionAt: now.toISOString(), source: "simulation", ...o,
});

const ctx = (o: Partial<PlanContext> = {}): PlanContext => ({
  now,
  weather: fallbackWeather(now),
  vitals: vitals(),
  devices: defaultDevices().map((d) => ({ ...d, battery: 100 })),
  qrx16: { id: "QrX16", battery: 90, position: CAMP, status: "standby", payloadKg: 0 },
  lastVigilance: null,
  ...o,
});

const req = (o = {}) => ({ durationHours: 2, distanceKm: 4, mode: "pied" as const, departure: now.toISOString(), ...o });

describe("outing water and food", () => {
  it("sweat rate grows with WBGT", () => {
    expect(sweatRateLh(20)).toBeCloseTo(0.45);
    expect(sweatRateLh(30)).toBeCloseTo(0.95);
  });

  it("water = sweat × 1.2 + 1 L, rounded up to 0.5 L", () => {
    // 2 h at WBGT 30: 2 × 0.95 = 1.9 → ×1.2 = 2.28 → +1 = 3.28 → 3.5
    expect(waterNeedL([30, 30], 2)).toBe(3.5);
    // half hour counts half
    expect(waterNeedL([20], 0.5)).toBe(1.5);
    expect(foodNeedKcal(4)).toBe(1000);
  });
});

describe("outing decision", () => {
  it("a short early-morning walk is GO", () => {
    const p = planOuting(req(), ctx());
    expect(p.decision).toBe("GO");
    expect(p.items.map((i) => i.id)).toEqual(expect.arrayContaining(["eau", "radio-vhf", "tel-sat", "balise-plb", "gps", "trousse"]));
    expect(p.suggestedDeparture).toBeNull();
  });

  it("heatwave midday is NO_GO with a suggested departure", () => {
    const noon = new Date("2026-12-03T10:00:00Z");
    const p = planOuting(req({ departure: noon.toISOString() }), ctx({ now: noon, weather: applyScenario(fallbackWeather(noon), "canicule", noon) }));
    expect(p.decision).toBe("NO_GO");
    expect(p.reasons[0]).toMatch(/Chaleur extrême/);
  });

  it("storm is NO_GO", () => {
    const p = planOuting(req(), ctx({ weather: applyScenario(fallbackWeather(now), "tempete", now) }));
    expect(p.decision).toBe("NO_GO");
    expect(p.conditions.stormRisk).toBe(true);
  });

  it("a device that will be under 20 % at return gives GO_RESERVES", () => {
    const devices = defaultDevices().map((d) => ({ ...d, battery: d.id === "tel-sat" ? 30 : 100 }));
    const p = planOuting(req(), ctx({ devices }));
    expect(p.decision).toBe("GO_RESERVES");
    expect(p.items.find((i) => i.id === "tel-sat")).toMatchObject({ batteryAtEnd: 14, needsCharge: true });
  });

  it("long outing returning after sunset adds headlamp, power bank, bivouac", () => {
    const p = planOuting(req({ durationHours: 20, distanceKm: 30 }), ctx());
    const idsList = p.items.map((i) => i.id);
    expect(idsList).toEqual(expect.arrayContaining(["lampe-frontale", "batterie-ext", "bivouac"]));
    expect(p.conditions.afterSunset).toBe(true);
  });

  it("exhausted explorer is NO_GO", () => {
    expect(planOuting(req(), ctx({ vitals: vitals({ fatigue: 90 }) })).decision).toBe("NO_GO");
  });

  it("start requires a non NO_GO plan and every item packed", () => {
    const reg = new PlanRegistry();
    const p = planOuting(req(), ctx());
    reg.add(p);
    expect(reg.get(p.id)).toBe(p);
    expect(reg.checkStart(p, ["eau"])).toMatch(/Paquetage incomplet/);
    expect(reg.checkStart(p, p.items.map((i) => i.id))).toBeNull();
    expect(reg.checkStart({ ...p, decision: "NO_GO" }, p.items.map((i) => i.id))).toMatch(/déconseillée/);
  });
});
