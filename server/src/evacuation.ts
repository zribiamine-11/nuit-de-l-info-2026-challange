import { CAMP, HELIPAD, HOSPITAL, INACTIVITY_LIMIT_MIN, TICK_MS } from "./config.js";
import { distanceM, moveTowards } from "./geo.js";
import type { Simulation, TickContext } from "./simulation.js";
import type { EvacPhase, EvacReason, Evacuation, LatLng, ScenarioName, VigilanceWatch } from "./types.js";
import { dateToLocal } from "./weather.js";

/**
 * Helicopter evacuation and the mandatory vigilance watch.
 *
 * Team rule: the helicopter only leaves on its own when the explorer stops
 * answering (mandatory test unanswered, no contact at all for 45 min). Every
 * other emergency (heat stroke, dehydration, late outing...) only RECOMMENDS
 * the SOS: the explorer decides, to avoid false alarms.
 */

/** A vigilance test is mandatory every VIGILANCE_INTERVAL_H real hours while awake. */
export const VIGILANCE_INTERVAL_H = 3;
/** Sleep mode (Namibia local time): no mandatory test, the watch keeps monitoring vitals. */
export const SLEEP_START_H = 22;
export const SLEEP_END_H = 6;
/** Escalation once the test is due, in minutes without any contact. */
export const ESCALATION = { attention: 15, danger: 30, dispatch: 45 } as const;
/** Seconds to cancel a manual SOS (false alarm). */
export const SOS_CANCEL_S = 60;

export const HELI_SPEED_KMH = 220;
export const HELI_PREP_MIN = 15;
export const HELI_NIGHT_EXTRA_MIN = 30;
export const BOARDING_MIN = 10;
/** Above these gusts the helicopter cannot fly. */
export const HELI_MAX_GUSTS_KMH = 60;

export const REASON_LABEL: Record<EvacReason, string> = {
  sos: "SOS déclenché par l'explorateur",
  morsure: "Morsure de serpent",
  sans_reponse: "Explorateur sans réponse",
};

export function isSleepTime(now: Date): boolean {
  const h = Number(dateToLocal(now).slice(11, 13));
  return h >= SLEEP_START_H || h < SLEEP_END_H;
}

export function escalationStage(overdueMin: number): 1 | 2 | 3 | 4 {
  if (overdueMin >= ESCALATION.dispatch) return 4;
  if (overdueMin >= ESCALATION.danger) return 3;
  if (overdueMin >= ESCALATION.attention) return 2;
  return 1;
}

/** Why the helicopter cannot fly right now, or null. */
export function groundedReason(ctx: TickContext, scenario: ScenarioName): string | null {
  const c = ctx.weather.current;
  if (c.weatherCode >= 95) return "Orage sur la zone";
  if (c.windGusts > HELI_MAX_GUSTS_KMH) return `Rafales à ${Math.round(c.windGusts)} km/h (max ${HELI_MAX_GUSTS_KMH})`;
  if (scenario === "tempete") return "Tempête de sable";
  return null;
}

const flightMin = (km: number) => (km / HELI_SPEED_KMH) * 60;
const NEAR_M = 60;

export class Rescue {
  evac: Evacuation | null = null;
  private readonly sim: Simulation;
  private overdueMin = 0;
  private lastStage = 0;
  /** Demo "ne répond plus": test forced due, escalation runs at DEMO_SPEED. */
  private forced = false;
  private prepLeftMin = 0;
  private boardLeftMin = BOARDING_MIN;

  constructor(sim: Simulation) {
    this.sim = sim;
  }

  // ---------------------------------------------------------------- vigilance watch

  private dueAt(now: Date): Date {
    if (this.forced) return now;
    const last = [...this.sim.store.vigilance].reverse().find((v) => !v.simulated);
    return last ? new Date(new Date(last.at).getTime() + VIGILANCE_INTERVAL_H * 3600_000) : now;
  }

  /** Asleep at camp at night: the mandatory test is suspended. */
  private sleeping(now: Date): boolean {
    return !this.forced && isSleepTime(now) && this.sim.atCamp && !this.sim.outing;
  }

  watch(now: Date): VigilanceWatch {
    const dueAt = this.dueAt(now);
    const sleeping = this.sleeping(now);
    const due = dueAt.getTime() <= now.getTime();
    const active = due && !sleeping;
    const stage = this.evac?.reason === "sans_reponse" ? 4 : active ? Math.min(3, escalationStage(this.overdueMin)) : 0;
    return {
      dueAt: dueAt.toISOString(),
      sleeping,
      due,
      overdueMin: active ? Math.floor(this.overdueMin) : 0,
      stage: stage as VigilanceWatch["stage"],
      minutesToDispatch: Math.max(0, Math.ceil(ESCALATION.dispatch - this.overdueMin)),
    };
  }

  /** Any explorer action proves he is conscious: the escalation restarts (the test stays due). */
  contact(): void {
    this.overdueMin = 0;
    this.lastStage = 0;
  }

  /** A vigilance test was completed. */
  testDone(): void {
    this.contact();
    this.forced = false;
  }

  /** Demo: the explorer stops answering. */
  forceNoResponse(): void {
    this.forced = true;
    this.overdueMin = 0;
    this.lastStage = 0;
  }

  // ---------------------------------------------------------------- tick

  tick(ctx: TickContext): void {
    const now = ctx.now;
    if (!this.evac || this.evac.phase === "terminee") {
      const w = this.watch(now);
      if (w.due && !w.sleeping && !this.evac) {
        // Real minutes, except in the demo scenario (simulated minutes).
        this.overdueMin += this.forced ? this.sim.dtSimH * 60 : TICK_MS / 60_000;
        const stage = escalationStage(this.overdueMin);
        if (stage !== this.lastStage) {
          this.lastStage = stage;
          if (stage === 1) this.sim.log("Rappel : test de vigilance obligatoire", now);
          if (stage === 3) this.sim.log("QG : appel par téléphone satellite, l'explorateur ne répond pas", now);
          if (stage === 4) this.request("sans_reponse", ctx);
        }
      }
    }
    if (this.evac) this.advance(ctx);
  }

  // ---------------------------------------------------------------- evacuation

  request(reason: EvacReason, ctx: TickContext): Evacuation {
    const now = ctx.now;
    if (this.evac && this.evac.phase !== "terminee") throw new Error("Une évacuation est déjà en cours.");
    const manual = reason !== "sans_reponse";
    this.evac = {
      reason,
      requestedAt: now.toISOString(),
      cancelableUntil: manual ? new Date(now.getTime() + SOS_CANCEL_S * 1000).toISOString() : null,
      cancelable: true,
      phase: "annulable",
      heliPosition: { ...HOSPITAL.position },
      pickup: { ...HELIPAD },
      pickupKind: "helisurface",
      distanceKm: 0,
      etaMin: null,
      night: !ctx.weather.current.isDay,
      weatherHold: null,
      explorerAboard: false,
      hospital: HOSPITAL,
    };
    if (manual) this.sim.log(`${REASON_LABEL[reason]} : hélicoptère dans ${SOS_CANCEL_S} s sauf annulation`, now);
    else {
      this.sim.log(`Aucune réponse depuis ${ESCALATION.dispatch} min : le QG envoie l'hélicoptère`, now);
      this.dispatch(ctx);
    }
    this.updateEta();
    return this.evac;
  }

  private dispatch(ctx: TickContext): void {
    const e = this.evac!;
    e.phase = "preparation";
    e.night = !ctx.weather.current.isDay;
    this.prepLeftMin = HELI_PREP_MIN + (e.night ? HELI_NIGHT_EXTRA_MIN : 0);
    this.boardLeftMin = BOARDING_MIN;
    this.choosePickup(ctx.now);
    this.sim.log(
      `Hélicoptère déclenché depuis Windhoek${e.night ? " (vol de nuit, préparation +30 min)" : ""}. Balise PLB activée, position transmise au QG`,
      ctx.now,
    );
  }

  /** The explorer can still move: helipad, brought by QrX16. Otherwise: his GPS position. */
  private explorerCanMove(): boolean {
    return this.evac?.reason !== "sans_reponse" && this.sim.vitals.inactiveMin < INACTIVITY_LIMIT_MIN;
  }

  private choosePickup(now: Date): void {
    const e = this.evac!;
    if (this.explorerCanMove()) {
      e.pickupKind = "helisurface";
      e.pickup = { ...HELIPAD };
      if (distanceM(this.sim.position, HELIPAD) > NEAR_M && this.sim.qrx16.status !== "vers_helisurface") {
        this.sim.sendQrxTo(HELIPAD, now);
      }
    } else {
      e.pickupKind = "explorateur";
      e.pickup = { ...this.sim.position };
    }
  }

  /** While waiting at the helipad or flying, the explorer does not walk around. */
  holdsExplorer(): boolean {
    const e = this.evac;
    if (!e) return false;
    if (e.phase === "retour_ville" || e.phase === "terminee") return e.explorerAboard;
    return e.phase !== "annulable" && e.pickupKind === "helisurface" && distanceM(this.sim.position, HELIPAD) < NEAR_M;
  }

  cancel(now: Date): void {
    const e = this.evac;
    if (!e || e.phase === "terminee") throw new Error("Aucune évacuation en cours.");
    if (!e.cancelable) throw new Error("L'hélicoptère est déjà engagé : annulation impossible.");
    this.evac = null;
    this.contact();
    this.forced = false;
    if (this.sim.qrx16.status === "vers_helisurface") this.sim.sendQrxTo(CAMP, now);
    this.sim.log(e.phase === "annulable" ? "SOS annulé : fausse alerte" : "Évacuation annulée : l'explorateur a répondu", now);
  }

  /** Demo reset: no evacuation, explorer back at camp. */
  reset(now: Date): void {
    const wasAway = this.evac?.explorerAboard;
    this.evac = null;
    this.forced = false;
    this.contact();
    if (wasAway) this.sim.returnFromHospital(now);
  }

  private setPhase(phase: EvacPhase, message: string, now: Date): void {
    this.evac!.phase = phase;
    this.sim.log(message, now);
  }

  private advance(ctx: TickContext): void {
    const e = this.evac!;
    const now = ctx.now;
    const dtMin = this.sim.dtSimH * 60;
    const stepM = HELI_SPEED_KMH * 1000 * this.sim.dtSimH;

    switch (e.phase) {
      case "annulable":
        if (e.cancelableUntil && now.getTime() >= new Date(e.cancelableUntil).getTime()) this.dispatch(ctx);
        break;

      case "preparation":
      case "attente_meteo":
      case "en_vol": {
        const hold = groundedReason(ctx, this.sim.scenario);
        if (hold && e.phase !== "attente_meteo") {
          e.weatherHold = hold;
          this.setPhase("attente_meteo", `Hélicoptère cloué au sol : ${hold}`, now);
          // Meanwhile QrX16 brings the explorer to the shelter of the camp.
          if (this.explorerCanMove() && !this.sim.atCamp) this.sim.sendQrxTo(CAMP, now);
        } else if (!hold && e.phase === "attente_meteo") {
          e.weatherHold = null;
          this.setPhase(this.prepLeftMin > 0 ? "preparation" : "en_vol", "Conditions de vol rétablies, l'hélicoptère repart", now);
          this.choosePickup(now);
        }
        if (e.phase === "preparation") {
          this.prepLeftMin -= dtMin;
          if (this.prepLeftMin <= 0) this.setPhase("en_vol", "Décollage de Windhoek", now);
        } else if (e.phase === "en_vol") {
          if (e.pickupKind === "explorateur") e.pickup = { ...this.sim.position };
          e.heliPosition = moveTowards(e.heliPosition, e.pickup, stepM);
          if (distanceM(e.heliPosition, e.pickup) < 5) {
            e.cancelable = false;
            this.setPhase(
              "sur_place",
              e.pickupKind === "helisurface" ? "Hélicoptère posé sur l'hélisurface" : "Hélicoptère posé auprès de l'explorateur",
              now,
            );
          }
        }
        break;
      }

      case "sur_place": {
        e.cancelable = false;
        const near = distanceM(this.sim.position, e.heliPosition) < NEAR_M;
        if (!near) {
          if (e.pickupKind === "helisurface" && this.sim.qrx16.status !== "vers_helisurface") this.sim.sendQrxTo(HELIPAD, now);
          break;
        }
        this.boardLeftMin -= dtMin;
        if (this.boardLeftMin <= 0) {
          e.explorerAboard = true;
          this.sim.boardHelicopter(now);
          this.setPhase("retour_ville", `Explorateur à bord, vol vers ${HOSPITAL.name}`, now);
        }
        break;
      }

      case "retour_ville":
        e.heliPosition = moveTowards(e.heliPosition, HOSPITAL.position, stepM);
        this.sim.position = { ...e.heliPosition };
        if (distanceM(e.heliPosition, HOSPITAL.position) < 5) {
          this.setPhase("terminee", `Explorateur admis à l'${HOSPITAL.name.charAt(0).toLowerCase()}${HOSPITAL.name.slice(1)}`, now);
        }
        break;

      case "terminee":
        break;
    }
    // Once the helicopter has left, a manual SOS is final; an automatic one can
    // still be cancelled by the explorer until the helicopter lands.
    if (e.phase !== "annulable" && e.reason !== "sans_reponse") e.cancelable = false;
    this.updateEta();
  }

  private updateEta(): void {
    const e = this.evac;
    if (!e) return;
    const target: LatLng = e.phase === "retour_ville" || e.phase === "terminee" ? HOSPITAL.position : e.pickup;
    e.distanceKm = Math.round(distanceM(e.heliPosition, target) / 100) / 10;
    const flight = flightMin(e.distanceKm);
    const prep = HELI_PREP_MIN + (e.night ? HELI_NIGHT_EXTRA_MIN : 0);
    switch (e.phase) {
      case "annulable":
        e.etaMin = Math.ceil(prep + flight);
        break;
      case "preparation":
        e.etaMin = Math.ceil(Math.max(0, this.prepLeftMin) + flight);
        break;
      case "attente_meteo":
        e.etaMin = null;
        break;
      case "sur_place":
        e.etaMin = Math.ceil(Math.max(0, this.boardLeftMin));
        break;
      case "terminee":
        e.etaMin = 0;
        break;
      default:
        e.etaMin = Math.ceil(flight);
    }
  }
}
