import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { BODY_MASS_KG, CAMP, DEMO_SPEED, HELIPAD, INACTIVITY_LIMIT_MIN, TICK_MS } from "./config.js";
import { bearingDeg, compass, destination, distanceM, moveTowards } from "./geo.js";
import { AttemptLimiter, CYBER_DEADLINE_MIN, ESCAPE_POINT, isRecoveryCode } from "./cyber.js";
import { Rescue } from "./evacuation.js";
import { assessHeat, safeWindows } from "./heat.js";
import { CHARGE_SOON, chargeTasks, compliance, viewTask } from "./missions.js";
import { NAMIB_SNAKES, randomSnake } from "./snakes.js";
import type { Store } from "./store.js";
import type {
  ActiveOuting,
  Activity,
  Alert,
  CH2019,
  Device,
  EventLogEntry,
  HeatAssessment,
  CyberIncident,
  LatLng,
  OutingPlan,
  QrX16,
  ScenarioName,
  Snapshot,
  SnakeDetection,
  SnakeSpecies,
  TimeWindow,
  VigilanceResult,
  Vitals,
  VitalsSample,
  Weather,
} from "./types.js";
import { DEFAULT_BASELINE_MS } from "./vigilance.js";
import { applyScenario, fallbackWeather, getWeather, upcomingHours } from "./weather.js";

/**
 * Live simulation of the explorer, the robots, the devices and the camp.
 * Physiology, movement and batteries run DEMO_SPEED times faster than real time
 * so that a jury sees changes within minutes.
 */

export const REPLAY_FILE = fileURLToPath(new URL("./data/vitals-replay.json", import.meta.url));

const SAMPLE_EVERY_MS = 10_000;
const MAX_SAMPLES = 720; // 2 h of real time at one sample / 10 s
const MAX_EVENTS = 200;
const MAX_ALERT_HISTORY = 200;

const PATROL_RADIUS_M = 150;
const CH2019_SPEED_KMH = 1.5;
const QRX_SPEED_KMH = 15;
/** Probability of a random snake detection per tick (≈ one every 15 real minutes). */
const SNAKE_PROB_PER_TICK = 1 / 450;
/** A detection stays "active" (snake nearby) for this many simulated minutes. */
export const SNAKE_ACTIVE_MIN = 45;

interface ActivityModel {
  hr: number; // bpm added to resting HR
  core: number; // °C added to core temperature
  sweat: number; // L/h base sweat rate
  heatFactor: number; // multiplier of the heat-driven sweat
  fatigue: number; // fatigue points per simulated hour (negative = recovery)
  stepsPerMin: number;
}

const ACTIVITY: Record<Activity, ActivityModel> = {
  repos: { hr: 0, core: 0, sweat: 0.12, heatFactor: 0.5, fatigue: -8, stepsPerMin: 0 },
  immobile: { hr: -4, core: 0, sweat: 0.1, heatFactor: 0.5, fatigue: -4, stepsPerMin: 0 },
  marche: { hr: 35, core: 0.5, sweat: 0.45, heatFactor: 1, fatigue: 6, stepsPerMin: 105 },
  effort: { hr: 70, core: 1.0, sweat: 0.85, heatFactor: 1.3, fatigue: 15, stepsPerMin: 120 },
};

export interface ReplaySample {
  heartRate: number;
  skinTemp: number;
}

/** Load the optional PhysioNet replay. Invalid entries are dropped; invalid files are ignored. */
export function loadReplay(file = REPLAY_FILE): ReplaySample[] | null {
  if (!existsSync(file)) return null;
  try {
    const data: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (!Array.isArray(data)) throw new Error("not an array");
    const ok = data.filter(
      (s): s is ReplaySample =>
        typeof s === "object" && s !== null &&
        Number.isFinite((s as ReplaySample).heartRate) && Number.isFinite((s as ReplaySample).skinTemp),
    );
    if (!ok.length) throw new Error("no valid sample");
    console.log(`[simulation] Replaying ${ok.length} vital samples from ${file}`);
    return ok;
  } catch (err) {
    console.warn(`[simulation] Ignoring ${file}: ${(err as Error).message}`);
    return null;
  }
}

export function defaultDevices(): Device[] {
  return [
    { id: "radio-vhf", name: "Radio VHF", battery: 86, drainPerHour: 6, critical: true, weightKg: 0.35, charging: false },
    { id: "tel-sat", name: "Téléphone satellite", battery: 72, drainPerHour: 8, critical: true, weightKg: 0.25, charging: false },
    { id: "gps", name: "GPS", battery: 91, drainPerHour: 7, critical: true, weightKg: 0.2, charging: false },
    { id: "balise-plb", name: "Balise PLB (détresse)", battery: 100, drainPerHour: 0.5, critical: true, weightKg: 0.15, charging: false },
    { id: "lampe-frontale", name: "Lampe frontale", battery: 34, drainPerHour: 12, critical: false, weightKg: 0.1, charging: false },
    { id: "batterie-ext", name: "Batterie externe", battery: 80, drainPerHour: 3, critical: false, weightKg: 0.4, charging: false },
    { id: "montre", name: "Montre biométrique", battery: 77, drainPerHour: 3, critical: true, weightKg: 0.05, charging: false },
  ];
}

/** Device charge rates, % per simulated hour. */
export const CHARGE_RATE_SUN = 30;
export const CHARGE_RATE_NIGHT = 12;

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const round1 = (x: number) => Math.round(x * 10) / 10;

export interface SimOptions {
  rand?: () => number;
  replay?: ReplaySample[] | null;
  speed?: number;
}

export interface TickContext {
  now: Date;
  weather: Weather;
  heat: HeatAssessment;
}

export class Simulation {
  scenario: ScenarioName = "normal";
  weatherRaw: Weather;

  // Explorer
  position: LatLng = { ...CAMP };
  private hr = 66;
  private core = 37.0;
  private skin = 33.5;
  private deficitL = 0.3;
  private fatigue = 18;
  private steps = 0;
  private activity: Activity = "repos";
  private choreTicks = 0;
  private inactiveMin = 0;
  private hrExtra = 0;
  private lastMovementAt: string;
  private lastInteractionAt: string;

  outing: ActiveOuting | null = null;

  qrx16: QrX16 = { id: "QrX16", battery: 88, position: { ...CAMP }, status: "standby", payloadKg: 0 };
  private qrxCarrying = false;
  /** Where QrX16 drives the explorer: the camp, or the helipad for an evacuation. */
  private qrxDest: LatLng = CAMP;

  /** Cyber incident: QrX16 hijacked (null when none). */
  cyber: CyberIncident | null = null;
  private readonly recoveryLimiter = new AttemptLimiter();
  private trailTick = 0;

  /** Mandatory vigilance watch + helicopter evacuation. */
  readonly rescue: Rescue = new Rescue(this);

  ch2019: CH2019 = {
    id: "CH2019",
    battery: 74,
    position: destination(CAMP, 0, PATROL_RADIUS_M),
    status: "patrouille",
    patrolRadiusM: PATROL_RADIUS_M,
    lastDetection: null,
  };
  private patrolAngle = 0;
  private snakeAgeMin = Infinity;

  devices: Device[] = defaultDevices();

  alerts: Alert[] = [];
  alertHistory: Alert[] = [];
  vitalsHistory: VitalsSample[] = [];
  events: EventLogEntry[] = [];
  status: Snapshot["status"] = { level: "ok", headline: "Tout va bien", action: "Continuez votre mission." };

  /** Hooks run at the end of every tick (alerts engine, SSE broadcast...). */
  readonly afterTick: ((ctx: TickContext) => void)[] = [];

  private readonly rand: () => number;
  private readonly speed: number;
  private readonly replay: ReplaySample[] | null;
  private replayIndex = 0;
  private lastSampleAt = 0;
  private timer: NodeJS.Timeout | null = null;
  private ctx: TickContext;

  constructor(
    readonly store: Store,
    opts: SimOptions = {},
    now = new Date(),
  ) {
    this.rand = opts.rand ?? Math.random;
    this.speed = opts.speed ?? DEMO_SPEED;
    this.replay = opts.replay === undefined ? loadReplay() : opts.replay;
    this.weatherRaw = fallbackWeather(now);
    this.lastMovementAt = now.toISOString();
    this.lastInteractionAt = now.toISOString();
    this.ctx = this.context(now);
    this.log("Démarrage du cockpit", now);
  }

  // ---------------------------------------------------------------- lifecycle

  /** Start the real-time loop (fetches real weather, then ticks every TICK_MS). */
  async start(): Promise<void> {
    this.weatherRaw = await getWeather();
    this.step(new Date());
    let busy = false;
    this.timer = setInterval(async () => {
      if (busy) return;
      busy = true;
      try {
        this.weatherRaw = await getWeather();
        this.step(new Date());
      } catch (err) {
        console.error("[simulation] tick failed:", err);
      } finally {
        busy = false;
      }
    }, TICK_MS);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Simulated hours elapsed during one tick. */
  get dtSimH(): number {
    return (TICK_MS / 3_600_000) * this.speed;
  }

  context(now: Date): TickContext {
    const weather = applyScenario(this.weatherRaw, this.scenario, now);
    const c = weather.current;
    return { now, weather, heat: assessHeat(c.temperature, c.humidity, c.solarRadiation, c.windSpeed) };
  }

  /** One simulation step. Synchronous and deterministic given `rand`, for tests. */
  step(now: Date): void {
    this.ctx = this.context(now);
    this.moveExplorer(now);
    this.updateVitals();
    this.updateQrx(now);
    this.updateCh2019(now);
    this.updateDevices(now);
    this.rescue.tick(this.ctx);
    // Camp background water use (cooking, hygiene): about 4 L per simulated day.
    this.store.useCampWater((4 / 24) * this.dtSimH);
    if (now.getTime() - this.lastSampleAt >= SAMPLE_EVERY_MS) {
      this.lastSampleAt = now.getTime();
      this.vitalsHistory.push({
        at: now.toISOString(),
        heartRate: Math.round(this.hr),
        coreTemp: round1(this.core),
        dehydration: round1(this.dehydrationPct),
        fatigue: Math.round(this.fatigue),
        wbgt: this.ctx.heat.wbgt,
      });
      if (this.vitalsHistory.length > MAX_SAMPLES) this.vitalsHistory.shift();
    }
    for (const hook of this.afterTick) hook(this.ctx);
  }

  // ---------------------------------------------------------------- explorer

  get dehydrationPct(): number {
    return (this.deficitL / BODY_MASS_KG) * 100;
  }

  get atCamp(): boolean {
    return distanceM(this.position, CAMP) < 30;
  }

  private moveExplorer(now: Date): void {
    const dt = this.dtSimH;
    let moved = false;

    if (this.rescue.holdsExplorer()) {
      // Waiting at the helipad, or aboard the helicopter.
      this.activity = "repos";
      moved = true;
    } else if (this.qrxCarrying) {
      // Riding QrX16 back to camp: position follows the robot (updated in updateQrx).
      this.activity = "repos";
      moved = true;
    } else if (this.outing) {
      const o = this.outing;
      const req = o.plan.request;
      o.elapsedH += dt;
      const speedKmh = clamp(req.distanceKm / Math.max(0.5, req.durationHours), 2, 6) * (this.scenario === "epuisement" ? 0.6 : 1);
      const goal = o.phase === "aller" ? o.target : CAMP;
      const before = this.position;
      this.position = moveTowards(this.position, goal, speedKmh * 1000 * dt);
      moved = distanceM(before, this.position) > 0.5;
      const half = distanceM(CAMP, o.target) || 1;
      const fromCamp = distanceM(CAMP, this.position);
      o.progress = round1Pct(o.phase === "aller" ? fromCamp / (2 * half) : 0.5 + (1 - fromCamp / half) / 2);
      if (o.phase === "aller" && distanceM(this.position, o.target) < 1) {
        o.phase = "retour";
        this.log("Point de sortie atteint, retour vers le camp", now);
      } else if (o.phase === "retour" && distanceM(this.position, CAMP) < 1) {
        this.finishOuting(now, "Retour au camp, sortie terminée");
      }
      const heavy = req.mode === "pied" && o.plan.totalWeightKg > 20;
      this.activity = heavy || this.scenario === "epuisement" ? "effort" : "marche";
    } else {
      // Camp life: mostly resting in the shade, with short chores.
      if (this.choreTicks > 0) this.choreTicks--;
      else if (this.rand() < 0.04) this.choreTicks = 3 + Math.floor(this.rand() * 6);
      this.activity = this.choreTicks > 0 && this.scenario !== "epuisement" ? "marche" : "repos";
      moved = true; // micro-movements detected by the watch
    }

    if (this.scenario === "immobile") {
      this.activity = "immobile";
      moved = false;
    }

    if (moved) {
      this.inactiveMin = 0;
      this.lastMovementAt = now.toISOString();
    } else {
      this.inactiveMin += dt * 60;
    }
  }

  private updateVitals(): void {
    const dt = this.dtSimH;
    const a = ACTIVITY[this.activity];
    const { heat, weather } = this.ctx;
    // Resting at camp means shade: less radiant load.
    const inShade = this.atCamp && this.activity !== "marche" && this.activity !== "effort";
    const wbgt = inShade ? heat.wbgt - 2.5 : heat.wbgt;

    const sweatLh = a.sweat + Math.max(0, wbgt - 20) * 0.05 * a.heatFactor;
    this.deficitL += sweatLh * dt;
    const dehyd = this.dehydrationPct;

    const heatLoad = Math.max(0, wbgt - 26);
    const dFatigue = a.fatigue > 0 ? a.fatigue + heatLoad + dehyd * 2 : a.fatigue + heatLoad * 0.5 + dehyd * 1.5;
    this.fatigue = clamp(this.fatigue + dFatigue * dt, 0, 100);
    if (this.scenario === "epuisement") this.fatigue += (92 - this.fatigue) * 0.05;

    const replay = this.replay?.[this.replayIndex++ % this.replay.length];
    const hrTarget =
      60 + a.hr + Math.max(0, wbgt - 24) * 2.5 + dehyd * 5 + this.fatigue * 0.15 + this.hrExtra;
    if (replay) this.hr = replay.heartRate;
    else this.hr = clamp(this.hr + (hrTarget - this.hr) * 0.25 + this.noise(1.5), 40, 210);

    const coreTarget =
      37.0 + a.core + heatLoad * 0.12 + dehyd * 0.15 + (this.scenario === "epuisement" ? 0.3 : 0);
    this.core = clamp(this.core + (coreTarget - this.core) * 0.05 + this.noise(0.02), 35.5, 42);

    const skinTarget = 33 + (weather.current.temperature - 30) * 0.1 + (a.core > 0 ? 0.5 : 0);
    if (replay) this.skin = replay.skinTemp;
    else this.skin = clamp(this.skin + (skinTarget - this.skin) * 0.1 + this.noise(0.05), 30, 39);

    this.steps += a.stepsPerMin * dt * 60;
  }

  get vitals(): Vitals {
    const ex = this.scenario === "epuisement" ? 1.5 : 0;
    return {
      heartRate: Math.round(this.hr),
      coreTemp: round1(this.core),
      skinTemp: round1(this.skin),
      spo2: Math.round(clamp(98 - ex - (this.hr > 150 ? 1 : 0) + this.noise(0.5), 88, 100)),
      respiration: Math.round(12 + Math.max(0, this.hr - 60) * 0.12 + this.noise(0.5)),
      dehydration: round1(this.dehydrationPct),
      fatigue: Math.round(this.fatigue),
      activity: this.activity,
      steps: Math.round(this.steps),
      inactiveMin: Math.round(this.inactiveMin),
      lastMovementAt: this.lastMovementAt,
      lastInteractionAt: this.lastInteractionAt,
      source: this.replay ? "replay" : "simulation",
    };
  }

  private noise(amplitude: number): number {
    return (this.rand() * 2 - 1) * amplitude;
  }

  // ---------------------------------------------------------------- robots

  private updateQrx(now: Date): void {
    const q = this.qrx16;
    const dt = this.dtSimH;
    const step = QRX_SPEED_KMH * 1000 * dt;
    const solar = this.ctx.weather.current.solarRadiation;
    const canDrive = q.battery > 0;

    if (q.status === "pirate") {
      // The attacker drives in real time (not demo-accelerated): Star Command
      // watches it slip away during the CYBER_DEADLINE_MIN of the challenge.
      this.updateHijacked(now, QRX_SPEED_KMH * 1000 * (TICK_MS / 3_600_000), dt);
      return;
    }

    switch (q.status) {
      case "standby":
        q.position = this.atCamp ? { ...CAMP } : q.position;
        q.battery += 8 * Math.min(1, solar / 900) * dt; // own solar panel
        break;
      case "suivi": {
        // Follows the explorer a few metres behind.
        if (canDrive && distanceM(q.position, this.position) > 8) {
          q.position = moveTowards(q.position, this.position, step);
        }
        q.battery -= (4 + q.payloadKg * 0.05) * dt;
        if (!this.outing) {
          q.status = "standby";
          q.payloadKg = 0;
        }
        break;
      }
      case "retour_base":
        // Back under control: drives home alone, then recharges.
        if (canDrive) q.position = moveTowards(q.position, CAMP, step);
        q.battery -= 6 * dt;
        if (distanceM(q.position, CAMP) < 1) {
          q.status = "standby";
          this.log("QrX16 est rentré au camp : incident cyber clos", now);
        }
        break;
      case "en_route_explorateur":
        if (canDrive) q.position = moveTowards(q.position, this.position, step);
        q.battery -= 8 * dt;
        if (distanceM(q.position, this.position) < 10) {
          q.status = this.outing ? "suivi" : "standby";
          this.log("QrX16 est arrivé auprès de l'explorateur", now);
        }
        break;
      case "retour_camp":
      case "vers_helisurface": {
        const dest = q.status === "retour_camp" ? CAMP : this.qrxDest;
        if (!this.qrxCarrying) {
          if (canDrive) q.position = moveTowards(q.position, this.position, step);
          if (distanceM(q.position, this.position) < 10) {
            this.qrxCarrying = true;
            this.log(
              q.status === "retour_camp" ? "Explorateur à bord de QrX16, retour automatique au camp" : "Explorateur à bord de QrX16, direction l'hélisurface",
              now,
            );
          }
        } else {
          if (canDrive) q.position = moveTowards(q.position, dest, step);
          this.position = { ...q.position };
          if (distanceM(q.position, dest) < 1) {
            this.qrxCarrying = false;
            q.payloadKg = 0;
            if (q.status === "vers_helisurface") {
              q.status = "standby";
              this.log("QrX16 a amené l'explorateur à l'hélisurface", now);
            } else {
              q.status = "standby";
              if (this.outing) this.finishOuting(now, "Ramené au camp par QrX16, sortie terminée");
              else this.log("QrX16 a ramené l'explorateur au camp", now);
            }
          }
        }
        q.battery -= 10 * dt;
        break;
      }
    }
    q.battery = clamp(q.battery, 0, 100);
  }

  private updateCh2019(now: Date): void {
    const c = this.ch2019;
    const dt = this.dtSimH;
    this.snakeAgeMin += dt * 60;

    if (c.status === "recharge") {
      c.position = { ...CAMP };
      c.battery += 30 * dt;
      if (c.battery >= 95) {
        c.status = "patrouille";
        this.log("CH2019 rechargé, reprise de la patrouille", now);
      }
    } else {
      c.battery -= 3 * dt;
      const metres = CH2019_SPEED_KMH * 1000 * dt;
      this.patrolAngle = (this.patrolAngle + (metres / PATROL_RADIUS_M) * (180 / Math.PI)) % 360;
      c.position = destination(CAMP, this.patrolAngle, PATROL_RADIUS_M);
      if (c.battery < 15) {
        c.status = "recharge";
        this.log("CH2019 batterie faible, retour à la base de recharge", now);
      } else {
        c.status = this.snakeActive ? "alerte" : "patrouille";
        if (!this.snakeActive && this.rand() < SNAKE_PROB_PER_TICK) this.detectSnake(now, false);
      }
    }
    c.battery = clamp(c.battery, 0, 100);
  }

  /** A snake is near the camp right now. */
  get snakeActive(): boolean {
    return this.ch2019.lastDetection !== null && this.snakeAgeMin <= SNAKE_ACTIVE_MIN;
  }

  /** Register a detection. `close` forces a dangerous snake 20-40 m from camp (scenario). */
  detectSnake(now: Date, close: boolean): SnakeDetection {
    const dangerous = NAMIB_SNAKES.filter((s) => s.danger === "eleve");
    const species: SnakeSpecies = close ? dangerous[Math.floor(this.rand() * dangerous.length)] : randomSnake(this.rand);
    const bearing = close ? this.rand() * 360 : this.patrolAngle;
    const dist = close ? 20 + this.rand() * 20 : PATROL_RADIUS_M + (this.rand() * 2 - 1) * 10;
    const position = destination(CAMP, bearing, dist);
    const detection: SnakeDetection = {
      id: `snake-${now.getTime()}`,
      species,
      position,
      distanceFromCampM: Math.round(distanceM(CAMP, position)),
      bearingFromCamp: compass(bearingDeg(CAMP, position)),
      detectedAt: now.toISOString(),
    };
    this.ch2019.lastDetection = detection;
    this.ch2019.status = "alerte";
    this.snakeAgeMin = 0;
    this.log(`CH2019 : ${species.commonName} détecté à ${detection.distanceFromCampM} m du camp (${detection.bearingFromCamp})`, now);
    return detection;
  }

  // ---------------------------------------------------------------- devices & camp

  /** Solar panels lose efficiency when their cleaning is overdue (sand). */
  get solarOutputW(): number {
    const panels = this.store.tasks.find((t) => t.id === "panneaux-solaires");
    const clean = panels && viewTask(panels, this.ctx.now).status === "en_retard" ? 0.7 : 0.95;
    return Math.round((this.ctx.weather.current.solarRadiation / 1000) * 2000 * clean);
  }

  /**
   * Charge rate (% per simulated hour) of a plugged-in device: fast on direct
   * solar power, slower at night from the camp's storage battery (wind turbine).
   */
  get chargeRatePerHour(): number {
    return this.solarOutputW > 300 ? CHARGE_RATE_SUN : CHARGE_RATE_NIGHT;
  }

  /** Devices only charge when the explorer plugs them in at camp. */
  private updateDevices(now: Date): void {
    const dt = this.dtSimH;
    const rate = this.chargeRatePerHour;
    for (const d of this.devices) {
      if (d.charging) {
        d.battery += rate * dt;
        if (d.battery >= 100) {
          d.charging = false;
          this.log(`Charge terminée : ${d.name} (100 %)`, now);
        }
      } else if (this.outing) d.battery -= d.drainPerHour * dt;
      else d.battery -= d.drainPerHour * 0.1 * dt; // standby at camp
      d.battery = clamp(d.battery, 0, 100);
    }
  }

  /** Plug devices in at camp. Returns the devices that were plugged in. */
  chargeDevices(ids: string[] | "all", now = new Date()): Device[] {
    if (this.outing) throw new Error("Impossible en sortie : branchez l'appareil sur la batterie externe, ou rentrez au camp.");
    const targets =
      ids === "all"
        ? this.devices.filter((d) => !d.charging && d.battery < CHARGE_SOON)
        : this.devices.filter((d) => ids.includes(d.id) && !d.charging && d.battery < 100);
    for (const d of targets) d.charging = true;
    if (targets.length) this.log(`Mise en charge : ${targets.map((d) => d.name).join(", ")}`, now);
    return targets;
  }

  /** Unplug a device (e.g. to take it on an outing). */
  unplugDevice(id: string, now = new Date()): boolean {
    const d = this.devices.find((x) => x.id === id);
    if (!d || !d.charging) return false;
    d.charging = false;
    this.log(`Débranché : ${d.name} (${Math.round(d.battery)} %)`, now);
    return true;
  }

  // ---------------------------------------------------------------- cyber incident

  get qrxHijacked(): boolean {
    return this.qrx16.status === "pirate";
  }

  /** The attacker drives QrX16 away; the DUNE beacon tracks it until the deadline. */
  private updateHijacked(now: Date, step: number, dt: number): void {
    const q = this.qrx16;
    const c = this.cyber!;
    if (this.qrxCarrying) {
      this.qrxCarrying = false;
      this.log("QrX16 piraté : l'explorateur a dû descendre du robot", now);
    }
    if (q.battery > 0) q.position = moveTowards(q.position, ESCAPE_POINT, step);
    q.battery = clamp(q.battery - 3 * dt, 0, 100);
    if (c.beaconLost) return;
    if (now.getTime() >= new Date(c.deadlineAt).getTime()) {
      c.beaconLost = true;
      this.log("Balise DUNE : QrX16 hors de portée, seule la dernière position est connue", now);
      return;
    }
    c.lastKnown = { ...q.position };
    c.distanceFromCampM = Math.round(distanceM(q.position, CAMP));
    if (++this.trailTick % 5 === 0) {
      c.trail.push({ ...q.position });
      if (c.trail.length > 80) c.trail.shift();
    }
  }

  /** Demo scenario: an attacker takes control of QrX16 through the fleet API. */
  startHijack(now = new Date()): void {
    if (this.qrxHijacked) return;
    const q = this.qrx16;
    this.qrxCarrying = false;
    q.status = "pirate";
    q.payloadKg = 0;
    this.trailTick = 0;
    this.cyber = {
      startedAt: now.toISOString(),
      deadlineAt: new Date(now.getTime() + CYBER_DEADLINE_MIN * 60_000).toISOString(),
      beaconLost: false,
      lastKnown: { ...q.position },
      trail: [{ ...q.position }],
      distanceFromCampM: Math.round(distanceM(q.position, CAMP)),
      failedAttempts: 0,
      resolvedAt: null,
    };
    this.log("ALERTE CYBER : accès non autorisé à l'API de la flotte, QrX16 ne répond plus", now);
  }

  /**
   * Star Command sends the recovery code found in the incident file.
   * Throws (French message) when there is no incident or too many attempts.
   */
  recoverQrx(code: string, now = new Date(), caller = "local"): { ok: boolean; retryAfterS?: number } {
    const c = this.cyber;
    if (!c || c.resolvedAt) throw new CyberError(409, "Aucun piratage en cours : QrX16 est sous contrôle.");
    if (!this.recoveryLimiter.allow(now.getTime(), caller)) {
      throw new CyberError(429, "Trop de tentatives : attendez une minute.", this.recoveryLimiter.retryAfterS(now.getTime(), caller));
    }
    if (!isRecoveryCode(code)) {
      c.failedAttempts++;
      this.log("Code de reprise QrX16 refusé", now);
      return { ok: false };
    }
    c.resolvedAt = now.toISOString();
    this.qrx16.status = "retour_base";
    this.log("Code de reprise accepté : contrôle de QrX16 rétabli, retour au camp", now);
    return { ok: true };
  }

  /** Demo reset: no incident, QrX16 back at camp. */
  private resetCyber(): void {
    if (!this.cyber) return;
    this.cyber = null;
    if (this.qrx16.status === "pirate" || this.qrx16.status === "retour_base") {
      this.qrx16.status = "standby";
      this.qrx16.position = { ...CAMP };
    }
  }

  // ---------------------------------------------------------------- commands

  /** Any explorer action proves he is conscious. */
  touch(now = new Date()): void {
    this.lastInteractionAt = now.toISOString();
    this.inactiveMin = 0;
    this.rescue.contact();
  }

  checkin(now = new Date()): void {
    this.touch(now);
    this.lastMovementAt = now.toISOString();
    this.log("Check-in de l'explorateur : « Je vais bien »", now);
  }

  drink(liters: number, now = new Date()): void {
    this.deficitL = Math.max(0, this.deficitL - liters);
    this.store.logDrink(liters, this.outing ? "gourde" : "camp", now);
    this.log(`Hydratation : ${liters.toLocaleString("fr-FR")} L`, now);
  }

  recallQrx(now = new Date()): void {
    if (this.qrxHijacked) throw new Error("QrX16 ne répond plus : piratage en cours, le QG travaille à reprendre le contrôle.");
    if (this.qrx16.battery <= 0) throw new Error("QrX16 n'a plus de batterie.");
    this.qrx16.status = "en_route_explorateur";
    this.qrxCarrying = false;
    this.log("Commande QrX16 : « Viens à moi »", now);
  }

  returnQrx(now = new Date()): void {
    if (this.qrxHijacked) throw new Error("QrX16 ne répond plus : piratage en cours, le QG travaille à reprendre le contrôle.");
    if (this.qrx16.battery <= 0) throw new Error("QrX16 n'a plus de batterie.");
    this.qrx16.status = "retour_camp";
    this.qrxDest = CAMP;
    this.qrxCarrying = false;
    this.log("Commande QrX16 : retour automatique au camp", now);
  }

  /** Drive the explorer to a point (camp or helipad). Keeps carrying him if already aboard. */
  sendQrxTo(dest: LatLng, now = new Date()): void {
    if (this.qrxHijacked) {
      this.log("QrX16 piraté : rejoignez le point de rendez-vous à pied", now);
      return;
    }
    if (this.qrx16.battery <= 0) {
      this.log("QrX16 n'a plus de batterie : rejoignez le point de rendez-vous à pied", now);
      return;
    }
    if (distanceM(this.position, dest) < 30) return;
    const camp = distanceM(dest, CAMP) < 1;
    this.qrxDest = dest;
    this.qrx16.status = camp ? "retour_camp" : "vers_helisurface";
    this.log(camp ? "QrX16 ramène l'explorateur au camp" : "QrX16 conduit l'explorateur à l'hélisurface", now);
  }

  /** The explorer boards the helicopter: the outing ends, QrX16 stays in standby. */
  boardHelicopter(now = new Date()): void {
    if (this.outing) this.log("Sortie interrompue par l'évacuation", now);
    this.outing = null;
    this.qrxCarrying = false;
    if (!this.qrxHijacked) {
      this.qrx16.status = "standby";
      this.qrx16.payloadKg = 0;
    }
    this.activity = "repos";
  }

  /** Demo reset after an evacuation: the explorer is back at camp. */
  returnFromHospital(now = new Date()): void {
    this.position = { ...CAMP };
    this.qrx16.position = { ...CAMP };
    this.log("Démo : l'explorateur est de retour au camp", now);
  }

  startOuting(plan: OutingPlan, now = new Date()): ActiveOuting {
    if (this.outing) throw new Error("Une sortie est déjà en cours.");
    // Sossusvlei dunes lie west and south-west of the camp.
    const bearing = 200 + this.rand() * 80;
    const target = destination(CAMP, bearing, (plan.request.distanceKm * 1000) / 2);
    this.outing = { plan, startedAt: now.toISOString(), target, phase: "aller", progress: 0, elapsedH: 0 };
    // The explorer takes his devices with him: everything is unplugged.
    for (const d of this.devices) d.charging = false;
    this.store.useCampWater(plan.waterLiters);
    if (plan.request.mode === "qrx16") {
      if (!this.qrxHijacked) this.qrx16.status = "suivi";
      this.qrx16.payloadKg = Math.round(plan.totalWeightKg);
    }
    this.log(
      `Sortie démarrée : ${plan.request.distanceKm} km, ${plan.request.durationHours} h, ${plan.request.mode === "qrx16" ? "avec QrX16" : "à pied"} — ${plan.waterLiters} L d'eau emportés`,
      now,
    );
    return this.outing;
  }

  /**
   * End the outing. Back at camp: finished. Still away: the explorer turns back,
   * the outing finishes when he reaches the camp.
   */
  endOuting(now = new Date()): "terminee" | "retour" {
    if (!this.outing) throw new Error("Aucune sortie en cours.");
    if (distanceM(this.position, CAMP) < 30) {
      this.finishOuting(now, "Sortie terminée");
      return "terminee";
    }
    this.outing.phase = "retour";
    this.log("Sortie interrompue, retour vers le camp", now);
    return "retour";
  }

  private finishOuting(now: Date, message: string): void {
    this.outing = null;
    this.position = { ...CAMP };
    this.log(message, now);
  }

  setScenario(name: ScenarioName, now = new Date()): void {
    this.scenario = name;
    this.hrExtra = 0;
    switch (name) {
      case "normal":
        // Reset the demo to a calm state.
        this.fatigue = Math.min(this.fatigue, 25);
        this.deficitL = Math.min(this.deficitL, 0.4);
        this.core = Math.min(this.core, 37.2);
        this.snakeAgeMin = Infinity;
        this.inactiveMin = 0;
        this.rescue.reset(now);
        this.resetCyber();
        break;
      case "piratage":
        this.startHijack(now);
        break;
      case "sans_reponse":
        this.rescue.forceNoResponse();
        break;
      case "serpent":
        this.detectSnake(now, true);
        break;
      case "epuisement": {
        this.fatigue = Math.max(this.fatigue, 78);
        this.deficitL += 2.2;
        this.hrExtra = 25;
        const vig: VigilanceResult = {
          at: now.toISOString(),
          count: 16,
          medianMs: 402,
          meanMs: 455,
          lapses: 4,
          falseStarts: 2,
          baselineMs: this.store.vigilance.find((v) => !v.degraded)?.baselineMs ?? DEFAULT_BASELINE_MS,
          degraded: true,
          simulated: true,
        };
        this.store.addVigilance(vig);
        break;
      }
      case "immobile":
        // Start just below the limit so the alert shows up within seconds.
        this.inactiveMin = Math.max(this.inactiveMin, INACTIVITY_LIMIT_MIN - 5);
        break;
      default:
        break;
    }
    this.log(`Scénario de démonstration : ${name}`, now);
    this.step(now);
  }

  log(message: string, now = new Date()): void {
    this.events.unshift({ at: now.toISOString(), message });
    if (this.events.length > MAX_EVENTS) this.events.length = MAX_EVENTS;
  }

  archiveAlert(alert: Alert): void {
    this.alertHistory.unshift(alert);
    if (this.alertHistory.length > MAX_ALERT_HISTORY) this.alertHistory.length = MAX_ALERT_HISTORY;
  }

  // ---------------------------------------------------------------- views

  get heat(): HeatAssessment {
    return this.ctx.heat;
  }

  get weather(): Weather {
    return this.ctx.weather;
  }

  get safeWindows(): TimeWindow[] {
    return safeWindows(upcomingHours(this.ctx.weather, this.ctx.now));
  }

  snapshot(now = new Date()): Snapshot {
    const tasks = this.store.tasks;
    const lastVig = this.store.vigilance[this.store.vigilance.length - 1] ?? null;
    const charge = chargeTasks(this.devices, this.chargeRatePerHour);
    return {
      serverTime: now.toISOString(),
      scenario: this.scenario,
      status: this.status,
      weather: this.ctx.weather,
      heat: this.ctx.heat,
      safeWindows: this.safeWindows,
      vitals: this.vitals,
      explorer: {
        position: this.position,
        distanceToCampM: Math.round(distanceM(this.position, CAMP)),
        bearingToCamp: compass(bearingDeg(this.position, CAMP)),
        onOuting: this.outing !== null,
      },
      camp: { position: CAMP, waterReserveL: Math.round(this.store.waterReserveL), solarOutputW: this.solarOutputW },
      helipad: HELIPAD,
      // Hijacked: the map only knows what the DUNE beacon reports.
      qrx16: {
        ...this.qrx16,
        battery: Math.round(this.qrx16.battery),
        position: this.qrxHijacked && this.cyber ? this.cyber.lastKnown : this.qrx16.position,
      },
      ch2019: { ...this.ch2019, battery: Math.round(this.ch2019.battery) },
      devices: this.devices.map((d) => ({ ...d, battery: Math.round(d.battery) })),
      alerts: this.alerts,
      outing: this.outing,
      missions: {
        compliance: compliance(tasks, now),
        overdue: tasks.filter((t) => viewTask(t, now).status === "en_retard").length,
        toCharge: charge.filter((c) => c.status !== "en_charge").length,
      },
      charge,
      evacuation: this.rescue.evac,
      cyber: this.cyber,
      watch: this.rescue.watch(now),
      lastVigilance: lastVig,
    };
  }
}

function round1Pct(x: number): number {
  return Math.round(clamp(x, 0, 1) * 100) / 100;
}

/** Refusal of a recovery attempt, with the HTTP status to answer. */
export class CyberError extends Error {
  readonly status: number;
  readonly retryAfterS?: number;
  constructor(status: number, message: string, retryAfterS?: number) {
    super(message);
    this.status = status;
    this.retryAfterS = retryAfterS;
  }
}
