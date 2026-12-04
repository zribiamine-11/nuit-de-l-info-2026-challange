import { describe, expect, it } from "vitest";
import { assessHeat, heatIndexC, safeWindows, wbgtC, wbgtLevel } from "../src/heat.js";
import { compliance, defaultTasks, viewTask, viewTasks } from "../src/missions.js";
import type { HourlyWeather, MissionTask, VigilanceResult } from "../src/types.js";
import { baselineFrom, DEFAULT_BASELINE_MS, scoreVigilance, seedVigilance } from "../src/vigilance.js";

describe("heat", () => {
  it("heat index matches NWS reference values", () => {
    // NWS table: 90 °F / 70 % RH → 106 °F (41.1 °C); 80 °F / 40 % → 80 °F (26.7 °C)
    expect(heatIndexC(32.2, 70)).toBeCloseTo(41.1, 0);
    expect(heatIndexC(26.7, 40)).toBeCloseTo(26.7, 0);
  });

  it("dry desert air lowers the heat index below the temperature", () => {
    expect(heatIndexC(40, 8)).toBeLessThan(40);
  });

  it("WBGT: shade formula, sun load, wind reduces sun load", () => {
    const shade = wbgtC(35, 20, 0, 0);
    expect(shade).toBeCloseTo(0.567 * 35 + 0.393 * (0.2 * 6.105 * Math.exp((17.27 * 35) / 272.7)) + 3.94, 1);
    expect(wbgtC(35, 20, 1000, 0) - shade).toBeCloseTo(3, 1);
    expect(wbgtC(35, 20, 1000, 40)).toBeLessThan(wbgtC(35, 20, 1000, 0));
  });

  it("levels at thresholds 25 / 28 / 31 / 33", () => {
    expect([24.9, 25, 28, 31, 33].map(wbgtLevel)).toEqual([0, 1, 2, 3, 4]);
    expect(assessHeat(46, 18, 1000, 5).level).toBe(4);
  });

  it("safe windows: only ≥ 2 h stretches of level ≤ 1, no storm, gusts < 50", () => {
    const h = (hour: number, temperature: number, extra: Partial<HourlyWeather> = {}): HourlyWeather => ({
      time: `2026-12-03T${String(hour).padStart(2, "0")}:00`, temperature, humidity: 15, windSpeed: 10,
      windGusts: 20, uvIndex: 0, precipitationProbability: 0, weatherCode: 0, solarRadiation: 0, ...extra,
    });
    const hours = [h(0, 20), h(1, 20), h(2, 20), h(3, 45), h(4, 20), h(5, 45), h(6, 20, { windGusts: 70 }), h(7, 20), h(8, 20)];
    expect(safeWindows(hours)).toEqual([
      { start: "2026-12-03T00:00", end: "2026-12-03T03:00" },
      { start: "2026-12-03T07:00", end: "2026-12-03T09:00" },
    ]);
  });
});

describe("missions", () => {
  const now = new Date("2026-12-03T12:00:00Z");
  const task = (hoursAgo: number, intervalHours = 10): MissionTask => ({
    id: "t", title: "T", category: "camp", intervalHours, durationMin: 5, protocol: [],
    lastDoneAt: new Date(now.getTime() - hoursAgo * 3600_000).toISOString(),
  });

  it("status ok / bientot (last 15 %) / en_retard", () => {
    expect(viewTask(task(5), now).status).toBe("ok");
    expect(viewTask(task(9), now).status).toBe("bientot");
    expect(viewTask(task(11), now).status).toBe("en_retard");
  });

  it("sorted by urgency, compliance in %", () => {
    const tasks = [task(1), { ...task(11), id: "late" }, { ...task(9), id: "soon" }];
    expect(viewTasks(tasks, now).map((t) => t.id)).toEqual(["late", "soon", "t"]);
    expect(compliance(tasks, now)).toBe(67);
    expect(compliance([], now)).toBe(100);
  });

  it("default seed has some overdue tasks for the demo", () => {
    expect(compliance(defaultTasks(now), now)).toBeLessThan(100);
  });
});

describe("vigilance (PVT)", () => {
  const now = new Date("2026-12-03T12:00:00Z");
  const good = [280, 290, 300, 285, 295, 310, 270];

  it("normal reactions are not degraded", () => {
    const r = scoreVigilance(good, 0, [], now);
    expect(r).toMatchObject({ count: 7, medianMs: 290, lapses: 0, degraded: false, baselineMs: DEFAULT_BASELINE_MS });
  });

  it("degraded on 2 lapses, slow median, or 3 false starts", () => {
    expect(scoreVigilance([...good, 600, 700], 0, [], now).degraded).toBe(true);
    expect(scoreVigilance(good.map((x) => x + 80), 0, [], now).degraded).toBe(true);
    expect(scoreVigilance(good, 3, [], now).degraded).toBe(true);
  });

  it("ignores impossible values and needs 5 valid answers", () => {
    expect(() => scoreVigilance([50, 20, 300, 9000], 0, [], now)).toThrow(/minimum 5/);
    expect(scoreVigilance([...good, 50, 9000], 0, [], now).count).toBe(7);
  });

  it("baseline = median of first 3 non-degraded tests", () => {
    const h = seedVigilance(now);
    expect(baselineFrom(h)).toBe(291);
    const degradedOnly: VigilanceResult[] = [{ ...h[0], degraded: true }];
    expect(baselineFrom(degradedOnly)).toBe(DEFAULT_BASELINE_MS);
  });
});
