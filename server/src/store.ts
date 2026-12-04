import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { defaultTasks } from "./missions.js";
import type { MissionTask, TaskLogEntry, VigilanceResult } from "./types.js";
import { seedVigilance } from "./vigilance.js";

/**
 * Persistent mission state, saved as JSON in server/data/state.json (git-ignored).
 * Only what must survive a restart lives here; the live simulation stays in memory.
 */

export interface DrinkEntry {
  at: string;
  liters: number;
  source: "camp" | "gourde";
}

export interface PersistedState {
  version: 1;
  /** Only `id -> lastDoneAt` is persisted: task definitions come from the code. */
  missions: Record<string, string>;
  taskLog: TaskLogEntry[];
  vigilance: VigilanceResult[];
  waterReserveL: number;
  drinkLog: DrinkEntry[];
}

// On Vercel the code folder is read-only: only /tmp is writable (and not kept between instances).
export const DEFAULT_STATE_FILE =
  process.env.STATE_FILE ?? (process.env.VERCEL ? "/tmp/namib-state.json" : fileURLToPath(new URL("../data/state.json", import.meta.url)));
export const INITIAL_WATER_L = 400;
const MAX_LOG = 500;
const SAVE_DELAY_MS = 1000;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isIsoDate = (v: unknown): v is string => typeof v === "string" && !Number.isNaN(Date.parse(v));

export class Store {
  tasks: MissionTask[];
  taskLog: TaskLogEntry[] = [];
  vigilance: VigilanceResult[];
  waterReserveL = INITIAL_WATER_L;
  drinkLog: DrinkEntry[] = [];

  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly file: string | null = DEFAULT_STATE_FILE,
    now = new Date(),
  ) {
    this.tasks = defaultTasks(now);
    this.vigilance = seedVigilance(now);
    if (file) this.load(file);
  }

  /** Load the file if present. A corrupt or partial file never prevents start-up. */
  private load(file: string): void {
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(file, "utf8"));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
        console.warn(`[store] Cannot read ${file}, starting from defaults: ${(err as Error).message}`);
      }
      return;
    }
    if (!isObject(raw)) return;
    if (isObject(raw.missions)) {
      for (const t of this.tasks) {
        const at = raw.missions[t.id];
        if (isIsoDate(at)) t.lastDoneAt = at;
      }
    }
    if (Array.isArray(raw.taskLog)) {
      this.taskLog = raw.taskLog.filter((e): e is TaskLogEntry => isObject(e) && typeof e.taskId === "string" && isIsoDate(e.doneAt));
    }
    if (Array.isArray(raw.vigilance)) {
      const v = raw.vigilance.filter((r): r is VigilanceResult => isObject(r) && isIsoDate(r.at) && typeof r.medianMs === "number");
      if (v.length) this.vigilance = v;
    }
    if (typeof raw.waterReserveL === "number" && Number.isFinite(raw.waterReserveL)) {
      this.waterReserveL = Math.max(0, raw.waterReserveL);
    }
    if (Array.isArray(raw.drinkLog)) {
      this.drinkLog = raw.drinkLog.filter((d): d is DrinkEntry => isObject(d) && isIsoDate(d.at) && typeof d.liters === "number");
    }
  }

  toJSON(): PersistedState {
    return {
      version: 1,
      missions: Object.fromEntries(this.tasks.map((t) => [t.id, t.lastDoneAt])),
      taskLog: this.taskLog,
      vigilance: this.vigilance,
      waterReserveL: Math.round(this.waterReserveL * 100) / 100,
      drinkLog: this.drinkLog,
    };
  }

  /** Mark a mission task done. Returns the log entry, or null if the task does not exist. */
  completeTask(taskId: string, note?: string, now = new Date()): TaskLogEntry | null {
    const task = this.tasks.find((t) => t.id === taskId);
    if (!task) return null;
    task.lastDoneAt = now.toISOString();
    const entry: TaskLogEntry = { taskId, title: task.title, doneAt: task.lastDoneAt, ...(note ? { note } : {}) };
    this.taskLog.unshift(entry);
    this.taskLog.length = Math.min(this.taskLog.length, MAX_LOG);
    this.scheduleSave();
    return entry;
  }

  addVigilance(result: VigilanceResult): void {
    this.vigilance.push(result);
    if (this.vigilance.length > MAX_LOG) this.vigilance.splice(0, this.vigilance.length - MAX_LOG);
    this.scheduleSave();
  }

  /** Log a drink. Water drunk at camp comes out of the camp reserve. */
  logDrink(liters: number, source: DrinkEntry["source"], now = new Date()): DrinkEntry {
    const entry: DrinkEntry = { at: now.toISOString(), liters, source };
    this.drinkLog.unshift(entry);
    this.drinkLog.length = Math.min(this.drinkLog.length, MAX_LOG);
    if (source === "camp") this.useCampWater(liters);
    this.scheduleSave();
    return entry;
  }

  /** Take water from the camp reserve (drinking, cooking, filling bottles). */
  useCampWater(liters: number): void {
    this.waterReserveL = Math.max(0, this.waterReserveL - liters);
    this.scheduleSave();
  }

  /** Debounced save: many changes in a short time produce a single write. */
  scheduleSave(): void {
    if (!this.file || this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.save();
    }, SAVE_DELAY_MS);
    this.timer.unref();
  }

  /** Write now (atomic: temp file + rename). Used on shutdown and in tests. */
  save(): void {
    if (!this.file) return;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      writeFileSync(tmp, JSON.stringify(this.toJSON(), null, 2));
      renameSync(tmp, this.file);
    } catch (err) {
      console.error(`[store] Save failed: ${(err as Error).message}`);
    }
  }
}
