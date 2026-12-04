import type { HeatAssessment, HeatLevel, HourlyWeather, TimeWindow } from "./types.js";
import { dateToLocal, localToDate } from "./weather.js";

/**
 * Heat-stress calculations.
 *
 * Heat Index: US National Weather Service (Rothfusz regression + Steadman
 * simple formula for mild conditions). Valid in the shade.
 *
 * WBGT (Wet Bulb Globe Temperature): estimated with the Australian Bureau of
 * Meteorology approximation from air temperature and humidity, plus a solar
 * load term because the explorer walks in full sun. This is an estimate; a
 * real WBGT needs a black-globe thermometer.
 */

const cToF = (c: number) => (c * 9) / 5 + 32;
const fToC = (f: number) => ((f - 32) * 5) / 9;
const round1 = (x: number) => Math.round(x * 10) / 10;

export function heatIndexC(tempC: number, rh: number): number {
  const T = cToF(tempC);
  const R = Math.max(0, Math.min(100, rh));
  // Steadman simple formula, used when the result is below 80 °F.
  const simple = 0.5 * (T + 61 + (T - 68) * 1.2 + R * 0.094);
  if ((simple + T) / 2 < 80) return round1(fToC(simple));
  let hi =
    -42.379 +
    2.04901523 * T +
    10.14333127 * R -
    0.22475541 * T * R -
    0.00683783 * T * T -
    0.05481717 * R * R +
    0.00122874 * T * T * R +
    0.00085282 * T * R * R -
    0.00000199 * T * T * R * R;
  // NWS adjustments
  if (R < 13 && T >= 80 && T <= 112) {
    hi -= ((13 - R) / 4) * Math.sqrt((17 - Math.abs(T - 95)) / 17);
  } else if (R > 85 && T >= 80 && T <= 87) {
    hi += ((R - 85) / 10) * ((87 - T) / 5);
  }
  return round1(fToC(hi));
}

/** Water vapour pressure (hPa) from temperature and relative humidity. */
export function vapourPressure(tempC: number, rh: number): number {
  return (rh / 100) * 6.105 * Math.exp((17.27 * tempC) / (237.7 + tempC));
}

/**
 * Estimated WBGT in °C.
 * Shade value: 0.567·Ta + 0.393·e + 3.94 (Australian BoM approximation).
 * Sun load: up to +3 °C at 1000 W/m² of solar radiation, reduced by wind.
 */
export function wbgtC(tempC: number, rh: number, solarWm2: number, windKmh: number): number {
  const shade = 0.567 * tempC + 0.393 * vapourPressure(tempC, rh) + 3.94;
  const windFactor = 1 / (1 + Math.max(0, windKmh) / 40);
  const sunLoad = 3 * Math.min(1.1, Math.max(0, solarWm2) / 1000) * windFactor;
  return round1(shade + sunLoad);
}

/** Heat-stress level from WBGT, using common sport / occupational thresholds. */
export function wbgtLevel(wbgt: number): HeatLevel {
  if (wbgt < 25) return 0;
  if (wbgt < 28) return 1;
  if (wbgt < 31) return 2;
  if (wbgt < 33) return 3;
  return 4;
}

const LABELS: Record<HeatLevel, { label: string; advice: string }> = {
  0: { label: "Faible", advice: "Activité normale. Buvez régulièrement." },
  1: { label: "Modéré", advice: "Effort possible. Pauses à l'ombre toutes les heures, buvez 0,5 L/h." },
  2: { label: "Élevé", advice: "Limitez l'effort. Pause 15 min/h à l'ombre, buvez 0,75 L/h." },
  3: { label: "Très élevé", advice: "Évitez la marche. Seulement les tâches essentielles, à l'ombre." },
  4: { label: "Extrême", advice: "Aucune sortie. Restez à l'abri et réduisez toute activité physique." },
};

export function assessHeat(tempC: number, rh: number, solarWm2: number, windKmh: number): HeatAssessment {
  const wbgt = wbgtC(tempC, rh, solarWm2, windKmh);
  const level = wbgtLevel(wbgt);
  return { heatIndex: heatIndexC(tempC, rh), wbgt, level, ...LABELS[level] };
}

/** WBGT of an hourly forecast entry. */
export function hourWbgt(h: HourlyWeather): number {
  return wbgtC(h.temperature, h.humidity, h.solarRadiation, h.windSpeed);
}

/**
 * Time windows (within the next `hours`) when walking is reasonable:
 * heat level ≤ 1, no storm, gusts below 50 km/h. Windows shorter than 2 h are ignored.
 */
export function safeWindows(hourly: HourlyWeather[], hours = 24): TimeWindow[] {
  const slice = hourly.slice(0, hours);
  const windows: TimeWindow[] = [];
  let start: string | null = null;
  let length = 0;
  const close = (endTime: string) => {
    if (start && length >= 2) windows.push({ start, end: endTime });
    start = null;
    length = 0;
  };
  for (const h of slice) {
    const ok = wbgtLevel(hourWbgt(h)) <= 1 && h.weatherCode < 95 && h.windGusts < 50;
    if (ok) {
      if (!start) start = h.time;
      length++;
    } else {
      close(h.time);
    }
  }
  if (start && slice.length) {
    const last = localToDate(slice[slice.length - 1].time);
    close(dateToLocal(new Date(last.getTime() + 3600_000)));
  }
  return windows;
}
