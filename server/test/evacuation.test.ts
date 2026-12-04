import { describe, expect, it } from "vitest";
import { attachAlerts, evacuationReasons, evaluateRules, type AlertInputs } from "../src/alerts.js";
import { CAMP, HELIPAD, HOSPITAL } from "../src/config.js";
import { ESCALATION, escalationStage, isSleepTime } from "../src/evacuation.js";
import { distanceM } from "../src/geo.js";
import { assessHeat } from "../src/heat.js";
import { defaultDevices, Simulation } from "../src/simulation.js";
import { Store } from "../src/store.js";
import type { Vitals } from "../src/types.js";
import { fallbackWeather } from "../src/weather.js";

const noon = new Date("2026-12-03T10:00:00Z"); // 12:00 in Namibia

function makeSim(t0 = noon) {
  let seed = 11;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const sim = new Simulation(new Store(null, t0), { rand, replay: null, speed: 30 }, t0);
  attachAlerts(sim);
  return sim;
}

/** Run ticks of 2 s from t0, returns the time reached. */
function run(sim: Simulation, t0: Date, ticks: number, from = 0): Date {
  let t = t0;
  for (let i = from + 1; i <= from + ticks; i++) {
    t = new Date(t0.getTime() + i * 2000);
    sim.step(t);
  }
  return t;
}

describe("mandatory vigilance watch", () => {
  it("sleep mode from 22:00 to 06:00 Namibia time", () => {
    expect(isSleepTime(new Date("2026-12-03T20:30:00Z"))).toBe(true); // 22:30
    expect(isSleepTime(new Date("2026-12-03T03:59:00Z"))).toBe(true); // 05:59
    expect(isSleepTime(new Date("2026-12-03T04:00:00Z"))).toBe(false); // 06:00
    expect(escalationStage(0)).toBe(1);
    expect(escalationStage(ESCALATION.attention)).toBe(2);
    expect(escalationStage(ESCALATION.danger)).toBe(3);
    expect(escalationStage(ESCALATION.dispatch)).toBe(4);
  });

  it("is due 3 h after the last test, escalates, and sends the helicopter after 45 min without contact", () => {
    const sim = makeSim();
    expect(sim.rescue.watch(noon)).toMatchObject({ due: true, sleeping: false, stage: 1 }); // seeded test 6 h ago
    sim.setScenario("sans_reponse", noon); // demo: escalation in simulated minutes
    let t = run(sim, noon, 20);
    expect(sim.rescue.watch(t).stage).toBe(2);
    expect(sim.alerts.find((a) => a.id === "vigilance-obligatoire")?.level).toBe("attention");
    t = run(sim, noon, 12, 20);
    expect(sim.alerts.find((a) => a.id === "vigilance-obligatoire")?.level).toBe("danger");
    t = run(sim, noon, 20, 32);
    expect(sim.rescue.evac).toMatchObject({ reason: "sans_reponse", pickupKind: "explorateur", cancelable: true });
    expect(sim.rescue.watch(t).stage).toBe(4);
  });

  it("any contact restarts the escalation; a test clears it", () => {
    const sim = makeSim();
    sim.setScenario("sans_reponse", noon);
    run(sim, noon, 40);
    sim.touch();
    expect(sim.rescue.watch(noon).overdueMin).toBe(0);
    sim.rescue.testDone();
    sim.store.addVigilance({ ...sim.store.vigilance.at(-1)!, at: noon.toISOString(), simulated: false });
    expect(sim.rescue.watch(noon)).toMatchObject({ due: false, stage: 0 });
  });

  it("no mandatory test while asleep at camp", () => {
    const night = new Date("2026-12-03T21:00:00Z"); // 23:00
    const sim = makeSim(night);
    run(sim, night, 200);
    expect(sim.rescue.watch(night)).toMatchObject({ sleeping: true, stage: 0 });
    expect(sim.rescue.evac).toBeNull();
  });
});

describe("helicopter evacuation", () => {
  it("SOS can be cancelled within 60 s, not afterwards", () => {
    const sim = makeSim();
    sim.rescue.request("sos", sim.context(noon));
    expect(sim.rescue.evac?.phase).toBe("annulable");
    sim.rescue.cancel(noon);
    expect(sim.rescue.evac).toBeNull();

    sim.rescue.request("sos", sim.context(noon));
    run(sim, noon, 31); // 62 s
    expect(sim.rescue.evac?.phase).toBe("preparation");
    expect(() => sim.rescue.cancel(noon)).toThrow(/annulation impossible/);
  });

  it("full flight: QrX16 drives the explorer to the helipad, pickup, hospital", () => {
    const sim = makeSim();
    sim.rescue.request("morsure", sim.context(noon));
    let t = run(sim, noon, 31);
    expect(sim.qrx16.status).toBe("vers_helisurface");
    const phases = new Set<string>();
    for (let i = 32; i < 600 && sim.rescue.evac?.phase !== "terminee"; i++) {
      t = run(sim, noon, 1, i - 1);
      phases.add(sim.rescue.evac!.phase);
    }
    expect([...phases]).toEqual(["preparation", "en_vol", "sur_place", "retour_ville", "terminee"]);
    expect(distanceM(sim.position, HOSPITAL.position)).toBeLessThan(50);
    expect(sim.events.some((e) => e.message.includes("hélisurface"))).toBe(true);
    expect(sim.alerts.find((a) => a.id === "evacuation")?.level).toBe("info");

    sim.setScenario("normal", t); // demo reset
    expect(sim.rescue.evac).toBeNull();
    expect(distanceM(sim.position, CAMP)).toBeLessThan(1);
    expect(distanceM(HELIPAD, CAMP)).toBeGreaterThan(100);
  });

  it("grounded by a storm, flies again when it clears", () => {
    const sim = makeSim();
    sim.setScenario("tempete", noon);
    sim.rescue.request("sos", sim.context(noon));
    run(sim, noon, 32);
    expect(sim.rescue.evac).toMatchObject({ phase: "attente_meteo", etaMin: null });
    expect(sim.alerts[0].title).toBe("Hélicoptère cloué au sol");
    sim.scenario = "normal";
    run(sim, noon, 2, 32);
    expect(["preparation", "en_vol"]).toContain(sim.rescue.evac?.phase);
  });
});

describe("evacuation recommended (explorer decides)", () => {
  const now = new Date("2026-12-03T22:00:00Z");
  const weather = fallbackWeather(now);
  const c = weather.current;
  const vitals = (o: Partial<Vitals> = {}): Vitals => ({
    heartRate: 70, coreTemp: 37, skinTemp: 33, spo2: 98, respiration: 13, dehydration: 0.5, fatigue: 20,
    activity: "repos", steps: 0, inactiveMin: 0, lastMovementAt: now.toISOString(),
    lastInteractionAt: now.toISOString(), source: "simulation", ...o,
  });
  const inputs = (o: Partial<AlertInputs> = {}): AlertInputs => ({
    now, heat: assessHeat(c.temperature, c.humidity, c.solarRadiation, c.windSpeed), weather, vitals: vitals(),
    explorer: CAMP, onOuting: false, snake: null, devices: defaultDevices(),
    qrx16: { id: "QrX16", battery: 80, position: CAMP, status: "standby", payloadKg: 0 },
    tasks: [], waterReserveL: 300, lastVigilance: null, ...o,
  });

  it("recommends the SOS but never sends the helicopter by itself", () => {
    expect(evacuationReasons(inputs())).toEqual([]);
    expect(evacuationReasons(inputs({ vitals: vitals({ coreTemp: 40.2 }) }))[0]).toMatch(/coup de chaleur/);
    expect(evacuationReasons(inputs({ vitals: vitals({ dehydration: 6.5 }) }))[0]).toMatch(/déshydratation/);
    expect(evacuationReasons(inputs({ vitals: vitals({ heartRate: 35 }) }))[0]).toMatch(/cardiaque/);
    expect(evacuationReasons(inputs({ waterReserveL: 0 }))).toEqual(["plus d'eau au camp"]);
    const a = evaluateRules(inputs({ vitals: vitals({ coreTemp: 40.2 }) })).find((x) => x.id === "evacuation-recommandee");
    expect(a).toMatchObject({ level: "danger", action: expect.stringMatching(/SOS/) });

    const sim = makeSim();
    sim.setScenario("canicule", noon);
    run(sim, noon, 100);
    expect(sim.rescue.evac).toBeNull();
  });
});
