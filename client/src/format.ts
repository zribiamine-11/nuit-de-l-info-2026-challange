import type { LatLng, Snapshot } from "./types.ts";
/** Formatting helpers. All times are shown in Namibia local time (UTC+2, no DST). */

export const TZ = "Africa/Windhoek";

const timeFmt = new Intl.DateTimeFormat("fr-FR", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
const timeSecFmt = new Intl.DateTimeFormat("fr-FR", { timeZone: TZ, hour: "2-digit", minute: "2-digit", second: "2-digit" });
const dayFmt = new Intl.DateTimeFormat("fr-FR", { timeZone: TZ, weekday: "short", day: "numeric" });

export const hhmm = (iso: string | Date) => timeFmt.format(typeof iso === "string" ? new Date(iso) : iso);
export const hhmmss = (d: Date) => timeSecFmt.format(d);

/** Open-Meteo local strings ("2026-12-03T14:00") are already in Namibia time. */
export const localHHMM = (local: string) => local.slice(11, 16);
export const localDay = (date: string) => dayFmt.format(new Date(`${date}T12:00:00+02:00`));

export const num = (x: number, digits = 1) => x.toLocaleString("fr-FR", { maximumFractionDigits: digits, minimumFractionDigits: 0 });

export function ago(iso: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 60) return `il y a ${s} s`;
  const m = Math.round(s / 60);
  if (m < 60) return `il y a ${m} min`;
  return `il y a ${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")}`;
}

export function distance(m: number): string {
  return m < 1000 ? `${Math.round(m)} m` : `${num(m / 1000, 1)} km`;
}

export const ACTIVITY_LABEL: Record<string, string> = {
  repos: "Au repos",
  marche: "En marche",
  effort: "Effort intense",
  immobile: "Immobile",
};

export const QRX_STATUS_LABEL: Record<string, string> = {
  standby: "En veille au camp",
  suivi: "Vous suit",
  en_route_explorateur: "Vient vers vous",
  retour_camp: "Retour au camp",
  vers_helisurface: "Vers l'hélisurface",
  pirate: "Signal perdu : robot piraté",
  retour_base: "Contrôle rétabli, rentre seul au camp",
};

const near = (a: LatLng, b: LatLng) => Math.abs(a.lat - b.lat) < 0.0005 && Math.abs(a.lng - b.lng) < 0.0005;

/** QrX16 status, saying where it waits when in standby away from camp. */
export function qrxStatusText(s: Pick<Snapshot, "qrx16" | "camp" | "helipad">): string {
  const q = s.qrx16;
  if (q.status === "standby" && !near(q.position, s.camp.position)) {
    return near(q.position, s.helipad) ? "En veille à l'hélisurface" : "En veille";
  }
  return QRX_STATUS_LABEL[q.status];
}

export const CH_STATUS_LABEL: Record<string, string> = {
  patrouille: "En patrouille",
  alerte: "Alerte serpent",
  recharge: "En recharge",
};

export const LEVEL_LABEL: Record<string, string> = {
  ok: "RAS",
  info: "Info",
  attention: "Attention",
  danger: "Danger",
};

const dayTimeFmt = new Intl.DateTimeFormat("fr-FR", { timeZone: TZ, weekday: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
/** "jeu. 3, 14:05" in Namibia time. */
export const dayTime = (iso: string) => dayTimeFmt.format(new Date(iso));
