import { describe, expect, it } from "vitest";
import { AlertBook, type AlertInputs, attachAlerts, evaluateRules, globalStatus } from "../src/alerts.js";
import { CAMP } from "../src/config.js";
import { assessHeat } from "../src/heat.js";
import { defaultTasks } from "../src/missions.js";
import { defaultDevices, Simulation } from "../src/simulation.js";
import { Store } from "../src/store.js";
import type { Vitals } from "../src/types.js";
import { fallbackWeather } from "../src/weather.js";

const now = new Date("2026-12-03T22:00:00Z"); // midnight in Namibia: cool, no UV

const vitals = (o: Partial<Vitals> = {}): Vitals => ({
  heartRate: 70, coreTemp: 37, skinTemp: 33, spo2: 98, respiration: 13, dehydration: 0.5, fatigue: 20,
  activity: "repos", steps: 0, inactiveMin: 0, lastMovementAt: now.toISOString(),
  lastInteractionAt: now.toISOString(), source: "simulation", ...o,
});

function inputs(o: Partial<AlertInputs> = {}): AlertInputs {
  const weather = fallbackWeather(now);
  const c = weather.current;
  return {
    now,
    heat: assessHeat(c.temperature, c.humidity, c.solarRadiation, c.windSpeed),
    weather,
    vitals: vitals(),
    explorer: CAMP,
    onOuting: false,
    snake: null,
    devices: defaultDevices(),
    qrx16: { id: "QrX16", battery: 80, position: CAMP, status: "standby", payloadKg: 0 },
    tasks: defaultTasks(now).map((t) => ({ ...t, lastDoneAt: now.toISOString() })),
    waterReserveL: 300,
    lastVigilance: null,
    ...o,
  };
}
const ids = (i: AlertInputs) => evaluateRules(i).map((a) => `${a.id}:${a.level}`);

describe("alert rules", () => {
  it("nothing to report on a calm night", () => {
    expect(evaluateRules(inputs())).toEqual([]);
    expect(globalStatus([]).level).toBe("ok");
  });

  it("dehydration thresholds 2 % and 4 %", () => {
    expect(ids(inputs({ vitals: vitals({ dehydration: 1.9 }) }))).toEqual([]);
    expect(ids(inputs({ vitals: vitals({ dehydration: 2.5 }) }))).toEqual(["deshydratation:attention"]);
    expect(ids(inputs({ vitals: vitals({ dehydration: 4.2 }) }))).toEqual(["deshydratation:danger"]);
  });

  it("heat stroke tells him to postpone departure when at camp", () => {
    const [a] = evaluateRules(inputs({ vitals: vitals({ coreTemp: 39.6 }) }));
    expect(a).toMatchObject({ id: "coup-de-chaleur", level: "danger" });
    expect(a.action).toMatch(/Reportez votre départ/);
  });

  it("inactivity, high HR, fatigue, low devices, low camp water", () => {
    const devices = defaultDevices();
    devices.find((d) => d.id === "tel-sat")!.battery = 12;
    const r = ids(inputs({
      vitals: vitals({ inactiveMin: 50, heartRate: 170, fatigue: 88 }),
      devices,
      waterReserveL: 15,
    }));
    expect(r).toEqual(expect.arrayContaining([
      "inactivite:danger", "frequence-cardiaque:attention", "fatigue:danger",
      "batterie-tel-sat:attention", "eau-camp:attention",
    ]));
  });

  it("overdue missions give one aggregated info alert", () => {
    const r = evaluateRules(inputs({ tasks: defaultTasks(now) }));
    const m = r.filter((a) => a.id === "missions-retard");
    expect(m).toHaveLength(1);
    expect(m[0].level).toBe("info");
  });
});

describe("alert book", () => {
  it("creates, keeps acknowledgement, re-raises on worsening, archives on resolve", () => {
    const book = new AlertBook();
    const cond = { id: "x", level: "attention" as const, category: "sante" as const, title: "T", message: "m", action: "a" };
    expect(book.update([cond], now).raised).toHaveLength(1);
    expect(book.ack("x")).toBe(true);
    expect(book.update([cond], now).raised).toHaveLength(0);
    expect(book.list()[0].acknowledged).toBe(true);
    const worse = book.update([{ ...cond, level: "danger" }], now);
    expect(worse.raised).toHaveLength(1);
    expect(book.list()[0].acknowledged).toBe(false);
    const { resolved } = book.update([], now);
    expect(resolved[0].resolvedAt).toBe(now.toISOString());
    expect(book.list()).toEqual([]);
  });

  it("drives the simulation status: serpent scenario turns it red", () => {
    const sim = new Simulation(new Store(null, now), { rand: () => 0.5, replay: null }, now);
    attachAlerts(sim);
    sim.setScenario("serpent", now);
    expect(sim.status.level).toBe("danger");
    expect(sim.alerts.some((a) => a.id === "serpent")).toBe(true);
  });
});
