import { describe, expect, it } from "vitest";
import { CHARGE_SOON, CHARGE_URGENT, chargeTasks } from "../src/missions.js";
import { defaultDevices, Simulation } from "../src/simulation.js";
import { Store } from "../src/store.js";
import type { Device, OutingPlan } from "../src/types.js";

const t0 = new Date("2026-12-03T10:00:00Z"); // 12:00 in Namibia, sunny
const at = (ticks: number) => new Date(t0.getTime() + ticks * 2000);

function makeSim() {
  let seed = 7;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  return new Simulation(new Store(null, t0), { rand, replay: null, speed: 30 }, t0);
}

const dev = (id: string, battery: number, extra: Partial<Device> = {}): Device => ({
  ...defaultDevices().find((d) => d.id === id)!,
  battery,
  ...extra,
});

describe("charge tasks", () => {
  it("lists only low or charging devices, urgent and vital first", () => {
    const tasks = chargeTasks(
      [dev("gps", 90), dev("lampe-frontale", 15), dev("tel-sat", 40), dev("radio-vhf", 60, { charging: true }), dev("batterie-ext", 45)],
      30,
    );
    expect(tasks.map((t) => [t.deviceId, t.status])).toEqual([
      ["lampe-frontale", "en_retard"],
      ["tel-sat", "bientot"],
      ["batterie-ext", "bientot"],
      ["radio-vhf", "en_charge"],
    ]);
    expect(tasks.find((t) => t.deviceId === "radio-vhf")!.etaMin).toBe(80); // 40 % at 30 %/h
    expect(CHARGE_URGENT).toBeLessThan(CHARGE_SOON);
  });
});

describe("device charging", () => {
  it("devices no longer charge by themselves at camp", () => {
    const sim = makeSim();
    const lamp = sim.devices.find((d) => d.id === "lampe-frontale")!;
    const before = lamp.battery;
    for (let i = 1; i <= 60; i++) sim.step(at(i));
    expect(lamp.battery).toBeLessThan(before);
    expect(sim.snapshot(at(60)).charge.some((c) => c.deviceId === "lampe-frontale")).toBe(true);
  });

  it("charges a plugged-in device to 100 % then unplugs it and clears the task", () => {
    const sim = makeSim();
    const plugged = sim.chargeDevices(["lampe-frontale"], t0);
    expect(plugged).toHaveLength(1);
    expect(sim.snapshot(t0).missions.toCharge).toBe(0);
    for (let i = 1; i <= 300; i++) sim.step(at(i)); // 5 simulated hours
    const lamp = sim.devices.find((d) => d.id === "lampe-frontale")!;
    expect(lamp.battery).toBeGreaterThan(95); // full, then slow standby drain
    expect(lamp.charging).toBe(false);
    expect(sim.snapshot(at(300)).charge.some((c) => c.deviceId === "lampe-frontale")).toBe(false);
    expect(sim.events.some((e) => e.message.includes("Charge terminée : Lampe frontale"))).toBe(true);
  });

  it("charge-all plugs in every low device; refused during an outing", () => {
    const sim = makeSim();
    sim.devices.find((d) => d.id === "tel-sat")!.battery = 30;
    expect(sim.chargeDevices("all", t0).map((d) => d.id).sort()).toEqual(["lampe-frontale", "tel-sat"]);

    const sim2 = makeSim();
    sim2.chargeDevices(["gps"], t0);
    sim2.startOuting({ request: { durationHours: 2, distanceKm: 4, mode: "pied" }, waterLiters: 3, totalWeightKg: 8 } as OutingPlan, t0);
    expect(sim2.devices.every((d) => !d.charging)).toBe(true);
    expect(() => sim2.chargeDevices(["gps"], t0)).toThrow(/sortie/);
  });
});
