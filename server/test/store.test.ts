import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { INITIAL_WATER_L, Store } from "../src/store.js";

let dir: string;
const file = () => join(dir, "nested", "state.json");

describe("store", () => {
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("starts from defaults when the file is missing, and creates the folder on save", () => {
    dir = mkdtempSync(join(tmpdir(), "namib-"));
    const s = new Store(file());
    expect(s.waterReserveL).toBe(INITIAL_WATER_L);
    expect(s.tasks.length).toBeGreaterThan(5);
    s.save();
    expect(existsSync(file())).toBe(true);
  });

  it("persists missions, logs, vigilance and water across restarts", () => {
    dir = mkdtempSync(join(tmpdir(), "namib-"));
    const now = new Date("2026-12-03T10:00:00Z");
    const a = new Store(file(), now);
    expect(a.completeTask("eolienne", "RAS", now)?.title).toBe("Contrôle de l'éolienne");
    expect(a.completeTask("inconnue")).toBeNull();
    a.logDrink(0.5, "camp", now);
    a.logDrink(0.5, "gourde", now);
    a.save();

    const b = new Store(file());
    expect(b.tasks.find((t) => t.id === "eolienne")?.lastDoneAt).toBe(now.toISOString());
    expect(b.taskLog[0]).toMatchObject({ taskId: "eolienne", note: "RAS" });
    expect(b.drinkLog).toHaveLength(2);
    expect(b.waterReserveL).toBe(INITIAL_WATER_L - 0.5); // only camp water counts
    expect(b.vigilance.length).toBe(a.vigilance.length);
  });

  it("ignores a corrupt file", () => {
    dir = mkdtempSync(join(tmpdir(), "namib-"));
    const f = join(dir, "state.json");
    writeFileSync(f, "{ not json");
    expect(new Store(f).waterReserveL).toBe(INITIAL_WATER_L);
  });

  it("debounces writes", async () => {
    dir = mkdtempSync(join(tmpdir(), "namib-"));
    const s = new Store(file());
    s.useCampWater(10);
    expect(existsSync(file())).toBe(false);
    await new Promise((r) => setTimeout(r, 1200));
    expect(JSON.parse(readFileSync(file(), "utf8")).waterReserveL).toBe(INITIAL_WATER_L - 10);
  });
});
