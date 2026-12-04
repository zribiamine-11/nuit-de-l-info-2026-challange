import { CAMP, INACTIVITY_LIMIT_MIN } from "./config.js";
import { REASON_LABEL } from "./evacuation.js";
import { distanceM } from "./geo.js";
import { viewTask } from "./missions.js";
import type { Simulation, TickContext } from "./simulation.js";
import type {
  ActiveOuting,
  Alert,
  CyberIncident,
  Evacuation,
  VigilanceWatch,
  AlertLevel,
  Device,
  HeatAssessment,
  HourlyWeather,
  LatLng,
  MissionTask,
  QrX16,
  SnakeDetection,
  Snapshot,
  VigilanceResult,
  Vitals,
  Weather,
} from "./types.js";
import { upcomingHours } from "./weather.js";

/**
 * Alert engine. Each rule has a stable id: an alert is created when its condition
 * appears, updated while it lasts (level may change), and archived when it clears.
 */

export type AlertCondition = Omit<Alert, "createdAt" | "acknowledged" | "resolvedAt">;

export interface AlertInputs {
  now: Date;
  heat: HeatAssessment;
  weather: Weather;
  vitals: Vitals;
  explorer: LatLng;
  onOuting: boolean;
  snake: SnakeDetection | null; // only while active
  devices: Device[];
  qrx16: QrX16;
  tasks: MissionTask[];
  waterReserveL: number;
  lastVigilance: VigilanceResult | null;
  // Optional so that rule tests can omit them.
  watch?: VigilanceWatch;
  evacuation?: Evacuation | null;
  outing?: ActiveOuting | null;
  cyber?: CyberIncident | null;
}

const fmt = (x: number, digits = 1) => x.toLocaleString("fr-FR", { maximumFractionDigits: digits });
const hourOf = (h: HourlyWeather) => h.time.slice(11, 16);

/** Serious situations where the SOS is recommended (the explorer decides). */
export function evacuationReasons(i: AlertInputs): string[] {
  const v = i.vitals;
  const r: string[] = [];
  if (v.coreTemp >= 40) r.push(`coup de chaleur grave (${fmt(v.coreTemp)} °C)`);
  if (v.dehydration >= 6) r.push(`déshydratation sévère (${fmt(v.dehydration)} %)`);
  if (v.heartRate > 180 || v.heartRate < 40) r.push(`rythme cardiaque anormal (${Math.round(v.heartRate)} bpm)`);
  if (v.inactiveMin >= INACTIVITY_LIMIT_MIN + 30) r.push(`immobile depuis ${v.inactiveMin} min`);
  const o = i.outing;
  if (o && o.elapsedH > o.plan.request.durationHours + 2) {
    r.push(`sortie en retard de ${fmt(o.elapsedH - o.plan.request.durationHours)} h`);
  }
  if (i.qrx16.status !== "pirate" && i.qrx16.battery <= 1 && distanceM(i.explorer, CAMP) > 5000) r.push("QrX16 en panne à plus de 5 km du camp");
  if (i.waterReserveL <= 0) r.push("plus d'eau au camp");
  return r;
}

const SNAKEBITE_CARE =
  "Restez immobile, membre mordu au repos sous le niveau du cœur. Retirez bagues et montre. Ni garrot, ni incision, ni aspiration.";
const WAIT_CARE = "Restez à l'ombre, buvez par petites gorgées, gardez la radio allumée.";

function evacuationAlert(e: Evacuation): AlertCondition {
  const eta = e.etaMin === null ? "" : ` · arrivée dans ≈ ${e.etaMin} min`;
  const where = e.pickupKind === "helisurface" ? "à l'hélisurface" : "à votre position GPS";
  const care = e.reason === "morsure" ? SNAKEBITE_CARE : WAIT_CARE;
  const base = { id: "evacuation", category: "sante" as const, level: "danger" as const };
  switch (e.phase) {
    case "annulable":
      return { ...base, title: "SOS : hélicoptère en cours d'appel", message: `${REASON_LABEL[e.reason]}. Envoi automatique dans quelques secondes.`, action: "Fausse alerte ? Touchez « Annuler » maintenant." };
    case "preparation":
      return { ...base, title: "Hélicoptère en préparation", message: `${REASON_LABEL[e.reason]}. Rendez-vous ${where}${eta}.`, action: e.pickupKind === "helisurface" ? `QrX16 vous conduit à l'hélisurface. ${care}` : care };
    case "attente_meteo":
      return { ...base, title: "Hélicoptère cloué au sol", message: `${e.weatherHold ?? "Météo"} : décollage dès que possible.`, action: `Abritez-vous au camp. ${care}` };
    case "en_vol":
      return { ...base, title: "Hélicoptère en route", message: `${fmt(e.distanceKm, 0)} km, rendez-vous ${where}${eta}.`, action: care };
    case "sur_place":
      return { ...base, title: "Hélicoptère arrivé", message: e.pickupKind === "helisurface" ? "Posé sur l'hélisurface." : "Posé près de vous.", action: "Rejoignez l'équipage, embarquement en cours." };
    case "retour_ville":
      return { ...base, level: "attention", title: "En vol vers Windhoek", message: `${e.hospital.name}${eta}.`, action: "Vous êtes pris en charge par l'équipe médicale." };
    case "terminee":
      return { ...base, level: "info", title: "Évacuation terminée", message: `Explorateur admis : ${e.hospital.name}.`, action: "Mission suspendue. Le QG prend le relais." };
  }
}

function watchAlert(w: VigilanceWatch): AlertCondition | null {
  const base = { id: "vigilance-obligatoire", category: "vigilance" as const };
  if (w.stage === 1)
    return { ...base, level: "info", title: "Test de vigilance obligatoire", message: "Le test de 1 minute est à faire maintenant (toutes les 3 h).", action: `Faites le test. Sans aucune réponse dans ${w.minutesToDispatch} min, l'hélicoptère sera envoyé.` };
  if (w.stage === 2)
    return { ...base, level: "attention", title: "Test de vigilance en retard", message: `Aucune réponse depuis ${w.overdueMin} min.`, action: "Faites le test maintenant, ou touchez « Je vais bien »." };
  if (w.stage === 3)
    return { ...base, level: "danger", title: "Le QG vous appelle", message: `Aucune réponse depuis ${w.overdueMin} min. Hélicoptère envoyé dans ${w.minutesToDispatch} min.`, action: "Touchez « JE VAIS BIEN » ou faites le test." };
  return null;
}

export function evaluateRules(i: AlertInputs): AlertCondition[] {
  const out: AlertCondition[] = [];

  // --- Evacuation & mandatory vigilance (first: most important for the hero card)
  if (i.evacuation) out.push(evacuationAlert(i.evacuation));
  else {
    const reasons = evacuationReasons(i);
    if (reasons.length) {
      out.push({
        id: "evacuation-recommandee",
        level: "danger",
        category: "sante",
        title: "Évacuation recommandée",
        message: reasons.map((x) => x.charAt(0).toUpperCase() + x.slice(1)).join(" · ") + ".",
        action: "Appuyez sur SOS : un hélicoptère viendra vous chercher.",
      });
    }
    const w = i.watch && watchAlert(i.watch);
    if (w) out.push(w);
  }
  const v = i.vitals;
  const away = i.onOuting;

  // --- Heat
  if (i.heat.level >= 3) {
    const extreme = i.heat.level === 4;
    out.push({
      id: "chaleur",
      level: extreme ? "danger" : "attention",
      category: "chaleur",
      title: extreme ? "Chaleur extrême" : "Stress thermique très élevé",
      message: `WBGT estimé ${fmt(i.heat.wbgt)} °C (niveau ${i.heat.label.toLowerCase()}).`,
      action: away
        ? "Mettez-vous à l'ombre, buvez, et rappelez QrX16 si besoin."
        : extreme
          ? "Ne sortez pas : restez à l'abri jusqu'à la prochaine fenêtre sûre."
          : i.heat.advice,
    });
  }

  if (v.coreTemp >= 38.5) {
    const danger = v.coreTemp >= 39.5;
    out.push({
      id: "coup-de-chaleur",
      level: danger ? "danger" : "attention",
      category: "sante",
      title: danger ? "Risque de coup de chaleur" : "Température corporelle élevée",
      message: `Température interne ${fmt(v.coreTemp)} °C.`,
      action: away
        ? "Arrêtez l'effort, ombre immédiate, mouillez la peau et buvez. Rappelez QrX16."
        : "Reportez votre départ : risque de coup de chaleur. Reposez-vous à l'ombre et buvez.",
    });
  }

  // --- Body
  if (v.dehydration >= 2) {
    const danger = v.dehydration >= 4;
    out.push({
      id: "deshydratation",
      level: danger ? "danger" : "attention",
      category: "sante",
      title: danger ? "Déshydratation sévère" : "Déshydratation",
      message: `Perte d'eau estimée : ${fmt(v.dehydration)} % du poids du corps.`,
      action: danger
        ? "Buvez 0,5 L maintenant avec électrolytes, arrêtez tout effort et prévenez le QG."
        : "Buvez 0,5 L maintenant, puis 0,25 L toutes les 15 minutes.",
    });
  }

  if (v.heartRate > 160) {
    out.push({
      id: "frequence-cardiaque",
      level: v.heartRate > 180 ? "danger" : "attention",
      category: "sante",
      title: "Fréquence cardiaque très élevée",
      message: `${v.heartRate} bpm.`,
      action: "Ralentissez et faites une pause à l'ombre jusqu'à repasser sous 120 bpm.",
    });
  }

  if (v.fatigue >= 70) {
    const danger = v.fatigue >= 85;
    out.push({
      id: "fatigue",
      level: danger ? "danger" : "attention",
      category: "sante",
      title: danger ? "Épuisement" : "Fatigue importante",
      message: `Indice de fatigue ${v.fatigue}/100.`,
      action: danger
        ? "Repos obligatoire. Aucune sortie, uniquement les tâches vitales."
        : "Prévoyez une pause longue et reportez les tâches non urgentes.",
    });
  }

  // --- Vigilance & activity
  const lv = i.lastVigilance;
  if (lv?.degraded && i.now.getTime() - new Date(lv.at).getTime() < 6 * 3600_000) {
    out.push({
      id: "vigilance",
      level: "attention",
      category: "vigilance",
      title: "Vigilance dégradée",
      message: `Dernier test : médiane ${lv.medianMs} ms (référence ${lv.baselineMs} ms), ${lv.lapses} décrochage(s).`,
      action: "Évitez les décisions risquées et les manipulations délicates. Refaites le test après repos.",
    });
  }

  if (v.inactiveMin >= INACTIVITY_LIMIT_MIN) {
    out.push({
      id: "inactivite",
      level: "danger",
      category: "vigilance",
      title: "Aucun mouvement détecté",
      message: `Aucun mouvement depuis ${v.inactiveMin} min.`,
      action: "Appuyez sur « Je vais bien ». Sans réponse, le QG déclenche l'assistance.",
    });
  }

  // --- Wildlife
  if (i.snake) {
    const s = i.snake;
    const fromExplorer = Math.round(distanceM(i.explorer, s.position));
    const close = s.distanceFromCampM < 50 || fromExplorer < 50;
    out.push({
      id: "serpent",
      level: close || s.species.danger === "eleve" ? "danger" : "attention",
      category: "faune",
      title: `Serpent : ${s.species.commonName}`,
      message: `${s.distanceFromCampM} m du camp (${s.bearingFromCamp}), à ${fromExplorer} m de vous. Danger ${s.species.danger === "eleve" ? "élevé" : s.species.danger === "modere" ? "modéré" : "faible"}.`,
      action: close
        ? "Restez immobile puis éloignez-vous lentement. Chaussures fermées, lampe la nuit."
        : `Évitez la zone ${s.bearingFromCamp} du camp.`,
    });
  }

  // --- Weather
  const next6 = upcomingHours(i.weather, i.now).slice(0, 6);
  const cur = i.weather.current;
  const stormNow = cur.weatherCode >= 95;
  const stormSoon = next6.find((h) => h.weatherCode >= 95 || h.precipitationProbability >= 50);
  if (stormNow || stormSoon) {
    out.push({
      id: "orage",
      level: stormNow ? "danger" : "attention",
      category: "meteo",
      title: stormNow ? "Orage en cours" : "Orage ou pluie prévus",
      message: stormNow ? "Orage au-dessus du camp." : `Vers ${hourOf(stormSoon!)} (probabilité ${stormSoon!.precipitationProbability} %).`,
      action: away
        ? "Rentrez au camp ou abritez-vous loin des crêtes et des lits d'oued."
        : "Pas de sortie. Arrimez la tente et protégez le matériel électrique.",
    });
  }
  if (cur.windGusts > 50) {
    out.push({
      id: "vent-sable",
      level: cur.windGusts > 80 ? "danger" : "attention",
      category: "meteo",
      title: "Vent de sable",
      message: `Rafales à ${Math.round(cur.windGusts)} km/h, visibilité réduite.`,
      action: "Lunettes et chèche. Suivez le GPS, ne vous fiez pas à la vue.",
    });
  } else {
    const gusty = next6.find((h) => h.windGusts > 60);
    if (gusty) {
      out.push({
        id: "rafales",
        level: "attention",
        category: "meteo",
        title: "Rafales violentes prévues",
        message: `${Math.round(gusty.windGusts)} km/h vers ${hourOf(gusty)}.`,
        action: "Rentrez avant cette heure et arrimez panneaux et éolienne.",
      });
    }
  }
  if (cur.uvIndex >= 11) {
    out.push({
      id: "uv",
      level: "info",
      category: "meteo",
      title: "UV extrême",
      message: `Indice UV ${fmt(cur.uvIndex, 0)}.`,
      action: "Chapeau, lunettes, crème SPF 50 et manches longues.",
    });
  }

  // --- Equipment
  for (const d of i.devices) {
    if (d.critical && d.battery < 20) {
      out.push({
        id: `batterie-${d.id}`,
        level: away && d.battery < 5 ? "danger" : "attention",
        category: "materiel",
        title: `Batterie faible : ${d.name}`,
        message: `${Math.round(d.battery)} % restants.`,
        action: away ? "Branchez-le sur la batterie externe." : "Mettez-le en charge au camp.",
      });
    }
  }
  // Hijacked robot: its battery is unknown, the cyber alert below says it all.
  if (i.qrx16.status !== "pirate" && i.qrx16.battery < 25) {
    out.push({
      id: "batterie-qrx16",
      level: i.qrx16.battery < 10 ? "danger" : "attention",
      category: "materiel",
      title: "QrX16 : batterie faible",
      message: `${Math.round(i.qrx16.battery)} % — autonomie de retour limitée.`,
      action: away ? "Rentrez maintenant avec QrX16." : "Laissez QrX16 au soleil en recharge avant toute sortie.",
    });
  }

  // --- Cyber incident
  const c = i.cyber;
  if (c && !c.resolvedAt) {
    const left = Math.max(0, Math.ceil((new Date(c.deadlineAt).getTime() - i.now.getTime()) / 60_000));
    out.push({
      id: "piratage-qrx16",
      level: "danger",
      category: "securite",
      title: "QrX16 piraté : télémétrie perdue",
      message: c.beaconLost
        ? `Balise DUNE hors de portée. Dernière position connue à ${fmt(c.distanceFromCampM / 1000)} km du camp.`
        : `Le robot s'éloigne : ${fmt(c.distanceFromCampM / 1000)} km du camp. La balise DUNE le suit encore ${left} min.`,
      action: "Ne comptez plus sur QrX16. Le QG doit résoudre le dossier d'incident pour reprendre le contrôle.",
    });
  } else if (c?.resolvedAt && i.qrx16.status === "retour_base") {
    out.push({
      id: "piratage-qrx16-retour",
      level: "info",
      category: "securite",
      title: "QrX16 : contrôle rétabli",
      message: "Le robot rentre seul au camp.",
      action: "Vérifiez ses capteurs à son arrivée (protocole de maintenance).",
    });
  }

  // --- Missions & camp
  const overdue = i.tasks.filter((t) => viewTask(t, i.now).status === "en_retard");
  if (overdue.length) {
    out.push({
      id: "missions-retard",
      level: "info",
      category: "mission",
      title: `${overdue.length} tâche${overdue.length > 1 ? "s" : ""} en retard`,
      message: overdue.map((t) => t.title).join(", "),
      action: "Ouvrez l'onglet Missions quand les conditions le permettent.",
    });
  }
  if (i.waterReserveL < 20) {
    out.push({
      id: "eau-camp",
      level: i.waterReserveL < 10 ? "danger" : "attention",
      category: "camp",
      title: "Réserve d'eau du camp basse",
      message: `${Math.round(i.waterReserveL)} L restants.`,
      action: "Demandez un ravitaillement au QG et rationnez l'eau.",
    });
  }

  return out;
}

const LEVEL_RANK: Record<AlertLevel, number> = { info: 0, attention: 1, danger: 2 };
const CATEGORY_RANK: Record<Alert["category"], number> = {
  sante: 0, vigilance: 1, faune: 2, securite: 3, chaleur: 4, meteo: 5, materiel: 6, camp: 7, mission: 8,
};

/** Alerts that must win the hero card over others of the same level. */
const ID_RANK: Record<string, number> = { evacuation: 0, "evacuation-recommandee": 1, "vigilance-obligatoire": 2, inactivite: 3 };

/** Most severe first; among equals, evacuation first, then health before equipment. */
export function sortAlerts(alerts: Alert[]): Alert[] {
  return [...alerts].sort(
    (a, b) =>
      LEVEL_RANK[b.level] - LEVEL_RANK[a.level] ||
      (ID_RANK[a.id] ?? 9) - (ID_RANK[b.id] ?? 9) ||
      CATEGORY_RANK[a.category] - CATEGORY_RANK[b.category],
  );
}

/** One-glance status: worst active alert, its title as headline and its action. */
export function globalStatus(alerts: Alert[]): Snapshot["status"] {
  const top = sortAlerts(alerts)[0];
  if (!top) return { level: "ok", headline: "Tout va bien", action: "Aucune alerte. Continuez à boire régulièrement." };
  const others = alerts.length - 1;
  return {
    level: top.level,
    headline: others > 0 ? `${top.title} (+${others})` : top.title,
    action: top.action,
  };
}

/** Keeps the active alerts keyed by rule id. */
export class AlertBook {
  private active = new Map<string, Alert>();

  /** Apply this tick's conditions. Returns alerts that appeared or worsened, and those resolved. */
  update(conditions: AlertCondition[], now = new Date()): { raised: Alert[]; resolved: Alert[] } {
    const raised: Alert[] = [];
    const resolved: Alert[] = [];
    const seen = new Set<string>();
    for (const c of conditions) {
      seen.add(c.id);
      const prev = this.active.get(c.id);
      if (!prev) {
        const alert: Alert = { ...c, createdAt: now.toISOString(), acknowledged: false };
        this.active.set(c.id, alert);
        raised.push(alert);
      } else {
        const worse = LEVEL_RANK[c.level] > LEVEL_RANK[prev.level];
        Object.assign(prev, c);
        if (worse) {
          prev.acknowledged = false; // a worsening must be seen again
          raised.push(prev);
        }
      }
    }
    for (const [id, alert] of this.active) {
      if (!seen.has(id)) {
        this.active.delete(id);
        resolved.push({ ...alert, resolvedAt: now.toISOString() });
      }
    }
    return { raised, resolved };
  }

  ack(id: string): boolean {
    const a = this.active.get(id);
    if (!a) return false;
    a.acknowledged = true;
    return true;
  }

  list(): Alert[] {
    return sortAlerts([...this.active.values()]);
  }
}

/** Plug the alert engine into the simulation loop. */
export function attachAlerts(sim: Simulation): AlertBook {
  const book = new AlertBook();
  sim.afterTick.push((ctx: TickContext) => {
    const now = ctx.now;
    const lastVigilance = sim.store.vigilance[sim.store.vigilance.length - 1] ?? null;
    const conditions = evaluateRules({
      now,
      heat: ctx.heat,
      weather: ctx.weather,
      vitals: sim.vitals,
      explorer: sim.position,
      onOuting: sim.outing !== null,
      snake: sim.snakeActive ? sim.ch2019.lastDetection : null,
      devices: sim.devices,
      qrx16: sim.qrx16,
      tasks: sim.store.tasks,
      waterReserveL: sim.store.waterReserveL,
      lastVigilance,
      watch: sim.rescue.watch(now),
      evacuation: sim.rescue.evac,
      outing: sim.outing,
      cyber: sim.cyber,
    });
    const { raised, resolved } = book.update(conditions, now);
    for (const a of raised) if (a.level !== "info") sim.log(`Alerte ${a.level} : ${a.title}`, now);
    for (const a of resolved) sim.archiveAlert(a);
    sim.alerts = book.list();
    sim.status = globalStatus(sim.alerts);
  });
  return book;
}
