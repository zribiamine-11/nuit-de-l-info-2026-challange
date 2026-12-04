import { hourWbgt, safeWindows, wbgtLevel } from "./heat.js";
import type { Device, OutingPlan, OutingRequest, PackItem, QrX16, VigilanceResult, Vitals, Weather } from "./types.js";
import { dateToLocal, localToDate, upcomingHours } from "./weather.js";

/**
 * Outing planner: answers "can I go, and what must I take?" from the forecast over
 * the outing window, the explorer's state and the predicted battery of each device.
 */

export interface PlanContext {
  now: Date;
  weather: Weather; // with the demo scenario applied
  vitals: Vitals;
  devices: Device[];
  qrx16: QrX16;
  lastVigilance: VigilanceResult | null;
}

/** Minimum battery a device must still have when the explorer is back. */
export const BATTERY_MARGIN = 20;
/** Above this load on foot, the planner recommends taking QrX16. */
export const MAX_FOOT_LOAD_KG = 25;
const QRX_DRAIN_PER_H = 4;

const roundUpHalf = (x: number) => Math.ceil(x * 2) / 2;
const round1 = (x: number) => Math.round(x * 10) / 10;

/** Walking sweat rate (L/h) for a given WBGT, same model as the simulation. */
export function sweatRateLh(wbgt: number): number {
  return 0.45 + Math.max(0, wbgt - 20) * 0.05;
}

/** Water to carry: sweat over each hour of the outing, +20 % reserve, +1 L emergency. */
export function waterNeedL(hourlyWbgt: number[], durationHours: number): number {
  const perHour = hourlyWbgt.length ? hourlyWbgt : [25];
  let total = 0;
  for (let h = 0; h < durationHours; h++) {
    const fraction = Math.min(1, durationHours - h);
    total += sweatRateLh(perHour[Math.min(h, perHour.length - 1)]) * fraction;
  }
  return roundUpHalf(total * 1.2 + 1);
}

/** Food: about 250 kcal per hour of walking in the desert, rounded to 100 kcal. */
export function foodNeedKcal(durationHours: number): number {
  return Math.round((durationHours * 250) / 100) * 100;
}

const DEVICE_ITEMS: { deviceId: string; category: PackItem["category"]; reason: string }[] = [
  { deviceId: "radio-vhf", category: "communication", reason: "Contact avec le camp et QrX16" },
  { deviceId: "tel-sat", category: "communication", reason: "Liaison avec le QG" },
  { deviceId: "balise-plb", category: "securite", reason: "Détresse : déclenche les secours" },
  { deviceId: "gps", category: "communication", reason: "Navigation (repères invisibles dans les dunes)" },
];

export function planOuting(req: OutingRequest, ctx: PlanContext, id = `plan-${ctx.now.getTime()}`): OutingPlan {
  const depart = new Date(req.departure);
  const ret = new Date(depart.getTime() + req.durationHours * 3600_000);

  // Forecast hours overlapping the outing.
  const hourStart = depart.getTime() - (depart.getTime() % 3600_000);
  let window = ctx.weather.hourly.filter((h) => {
    const t = localToDate(h.time).getTime();
    return t >= hourStart && t < ret.getTime();
  });
  if (!window.length) window = upcomingHours(ctx.weather, ctx.now).slice(0, 1);
  const wbgts = window.map(hourWbgt);
  const maxWbgt = round1(Math.max(...wbgts));
  const maxTemp = Math.max(...window.map((h) => h.temperature));
  const maxGusts = Math.max(...window.map((h) => h.windGusts));
  const maxUv = Math.max(...window.map((h) => h.uvIndex));
  const stormRisk = window.some((h) => h.weatherCode >= 95 || h.precipitationProbability >= 50);

  // Dark at any moment of the outing (checked every hour and at return)?
  const dayOf = (local: string) => ctx.weather.daily.find((d) => d.date === local.slice(0, 10)) ?? ctx.weather.daily[0];
  const isDark = (t: number) => {
    const local = dateToLocal(new Date(t));
    const day = dayOf(local);
    return local < day.sunrise || local > day.sunset;
  };
  let afterSunset = isDark(ret.getTime());
  for (let t = depart.getTime(); t < ret.getTime() && !afterSunset; t += 3600_000) afterSunset = isDark(t);

  const waterLiters = waterNeedL(wbgts, req.durationHours);
  const foodKcal = foodNeedKcal(req.durationHours);

  // ---- Pack list
  const items: PackItem[] = [
    {
      id: "eau",
      label: "Eau",
      category: "eau",
      quantity: `${waterLiters.toLocaleString("fr-FR")} L`,
      weightKg: round1(waterLiters * 1.05),
      reason: `Transpiration estimée avec WBGT max ${maxWbgt} °C, +20 % de réserve, +1 L de secours`,
    },
    {
      id: "nourriture",
      label: "Rations",
      category: "nourriture",
      quantity: `${foodKcal} kcal`,
      weightKg: round1(Math.max(0.2, foodKcal / 4000)),
    },
  ];
  if (maxWbgt >= 25 || req.durationHours >= 3) {
    items.push({ id: "electrolytes", label: "Sels de réhydratation", category: "eau", quantity: `${Math.ceil(req.durationHours / 2)} sachets`, weightKg: 0.1, reason: "Compense le sel perdu par la sueur" });
  }

  const devices = new Map(ctx.devices.map((d) => [d.id, d]));
  const deviceItem = (deviceId: string, category: PackItem["category"], reason: string): PackItem | null => {
    const d = devices.get(deviceId);
    if (!d) return null;
    const batteryAtEnd = Math.round(d.battery - d.drainPerHour * req.durationHours);
    return {
      id: deviceId,
      label: d.name,
      category,
      weightKg: d.weightKg,
      deviceId,
      batteryAtEnd,
      needsCharge: batteryAtEnd < BATTERY_MARGIN,
      reason,
    };
  };
  for (const di of DEVICE_ITEMS) {
    const item = deviceItem(di.deviceId, di.category, di.reason);
    if (item) items.push(item);
  }
  if (afterSunset) {
    const lamp = deviceItem("lampe-frontale", "materiel", "Retour après le coucher du soleil");
    if (lamp) items.push(lamp);
  }
  if (req.durationHours > 6) {
    const bank = deviceItem("batterie-ext", "materiel", "Sortie de plus de 6 h : recharger radio et téléphone");
    if (bank) items.push(bank);
  }

  items.push(
    { id: "trousse", label: "Trousse de secours (dont kit morsure de serpent)", category: "securite", weightKg: 0.6 },
    { id: "couverture", label: "Couverture de survie", category: "securite", weightKg: 0.1, reason: "Ombre d'urgence le jour, chaleur la nuit" },
  );
  if (maxUv >= 6) {
    items.push({ id: "protection-uv", label: "Chapeau, lunettes, crème SPF 50", category: "protection", weightKg: 0.3, reason: `UV jusqu'à ${Math.round(maxUv)}` });
  }
  if (maxGusts > 40) {
    items.push({ id: "cheche", label: "Chèche et lunettes anti-sable", category: "protection", weightKg: 0.2, reason: `Rafales jusqu'à ${Math.round(maxGusts)} km/h` });
  }
  if (req.durationHours > 12) {
    items.push({ id: "bivouac", label: "Abri et sac de couchage", category: "materiel", weightKg: 2.5, reason: "Nuit hors du camp" });
  }

  const totalWeightKg = round1(items.reduce((s, i) => s + i.weightKg, 0));

  // ---- Decision
  const blocking: string[] = [];
  const reserves: string[] = [];
  const v = ctx.vitals;

  if (wbgtLevel(maxWbgt) >= 4) blocking.push(`Chaleur extrême pendant la sortie (WBGT ${maxWbgt} °C).`);
  else if (wbgtLevel(maxWbgt) >= 3) reserves.push(`Stress thermique très élevé (WBGT ${maxWbgt} °C) : pauses à l'ombre obligatoires.`);
  else if (wbgtLevel(maxWbgt) >= 2) reserves.push(`Chaleur élevée (WBGT ${maxWbgt} °C) : 15 min de pause par heure.`);
  if (stormRisk) blocking.push("Orage ou pluie prévus pendant la sortie.");
  if (maxGusts > 60) blocking.push(`Rafales jusqu'à ${Math.round(maxGusts)} km/h.`);
  else if (maxGusts > 40) reserves.push(`Vent fort (rafales ${Math.round(maxGusts)} km/h) : risque de vent de sable.`);
  if (afterSunset) reserves.push("Retour après le coucher du soleil : lampe frontale obligatoire.");

  if (v.coreTemp >= 39.5) blocking.push(`Température interne ${v.coreTemp} °C : risque de coup de chaleur.`);
  else if (v.coreTemp >= 38.5) reserves.push(`Température interne élevée (${v.coreTemp} °C).`);
  if (v.dehydration >= 4) blocking.push(`Déshydratation ${v.dehydration} % : réhydratez-vous d'abord.`);
  else if (v.dehydration >= 2) reserves.push(`Déshydratation ${v.dehydration} % : buvez avant de partir.`);
  if (v.fatigue >= 85) blocking.push(`Épuisement (fatigue ${v.fatigue}/100).`);
  else if (v.fatigue >= 70) reserves.push(`Fatigue importante (${v.fatigue}/100).`);
  const lv = ctx.lastVigilance;
  if (lv?.degraded && ctx.now.getTime() - new Date(lv.at).getTime() < 6 * 3600_000) {
    reserves.push("Dernier test de vigilance dégradé.");
  }

  for (const i of items) {
    if (i.needsCharge) reserves.push(`${i.label} : ${i.batteryAtEnd} % prévu au retour, à charger avant de partir.`);
  }
  if (req.mode === "pied" && totalWeightKg > MAX_FOOT_LOAD_KG) {
    reserves.push(`Charge de ${totalWeightKg} kg : prenez QrX16 pour porter le paquetage.`);
  }
  if (req.mode === "qrx16" && ctx.qrx16.status === "pirate") {
    blocking.push("QrX16 est piraté et hors de contrôle : partez à pied ou attendez que le QG le récupère.");
  } else if (req.mode === "qrx16") {
    const qrxEnd = Math.round(ctx.qrx16.battery - QRX_DRAIN_PER_H * req.durationHours);
    if (qrxEnd < 10) blocking.push(`QrX16 n'aura pas assez de batterie pour revenir (${qrxEnd} % prévu).`);
    else if (qrxEnd < 25) reserves.push(`QrX16 : ${qrxEnd} % prévu au retour, marge faible.`);
  }

  const decision: OutingPlan["decision"] = blocking.length ? "NO_GO" : reserves.length ? "GO_RESERVES" : "GO";
  const reasons = blocking.length ? [...blocking, ...reserves] : reserves.length ? reserves : ["Conditions favorables : bonne sortie !"];

  return {
    id,
    request: req,
    returnAt: ret.toISOString(),
    conditions: { maxWbgt, maxTemp, maxGusts: Math.round(maxGusts), stormRisk, afterSunset },
    waterLiters,
    foodKcal,
    items,
    totalWeightKg,
    decision,
    reasons,
    suggestedDeparture: decision === "GO" ? null : suggestDeparture(ctx, req.durationHours),
  };
}

/** Start of the first safe window (next 48 h) long enough for the outing. */
export function suggestDeparture(ctx: Pick<PlanContext, "weather" | "now">, durationHours: number): string | null {
  const windows = safeWindows(upcomingHours(ctx.weather, ctx.now), 48);
  for (const w of windows) {
    const start = localToDate(w.start);
    const end = localToDate(w.end);
    const begin = start.getTime() < ctx.now.getTime() ? ctx.now : start;
    if (end.getTime() - begin.getTime() >= durationHours * 3600_000) return begin.toISOString();
  }
  return null;
}

/** Recently computed plans, so that "start" uses exactly the plan the explorer reviewed. */
export class PlanRegistry {
  private plans = new Map<string, OutingPlan>();

  add(plan: OutingPlan): void {
    this.plans.set(plan.id, plan);
    if (this.plans.size > 20) this.plans.delete(this.plans.keys().next().value!);
  }

  get(id: string): OutingPlan | undefined {
    return this.plans.get(id);
  }

  /** Checks before starting. Returns a French error message, or null when OK. */
  checkStart(plan: OutingPlan, packedItemIds: string[]): string | null {
    if (plan.decision === "NO_GO") return "Sortie déconseillée : impossible de la démarrer.";
    const packed = new Set(packedItemIds);
    const missing = plan.items.filter((i) => !packed.has(i.id));
    if (missing.length) return `Paquetage incomplet : ${missing.map((i) => i.label).join(", ")}.`;
    return null;
  }
}
