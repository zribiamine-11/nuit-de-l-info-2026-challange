import { CAMP, TIMEZONE } from "./config.js";
import type { DailyWeather, HourlyWeather, ScenarioName, Weather } from "./types.js";

/**
 * Weather service.
 * - Real data from Open-Meteo (free, no API key, CC BY 4.0 — attribution shown in the UI).
 * - Cached for 15 minutes.
 * - If the network is unavailable (desert!), falls back to a realistic model of a
 *   Namib summer day so the cockpit always has data.
 */

const CACHE_MS = 15 * 60 * 1000;
const NAMIBIA_UTC_OFFSET = "+02:00"; // Namibia has no daylight saving time

let cache: Weather | null = null;
let lastAttempt = 0;

/** Open-Meteo returns local times without offset ("2026-12-03T14:00"). Convert to Date. */
export function localToDate(local: string): Date {
  const withSeconds = local.length === 16 ? `${local}:00` : local;
  return new Date(`${withSeconds}${NAMIBIA_UTC_OFFSET}`);
}

/** Format a Date as a Namibia local time string "YYYY-MM-DDTHH:mm". */
export function dateToLocal(d: Date): string {
  const shifted = new Date(d.getTime() + 2 * 3600 * 1000);
  return shifted.toISOString().slice(0, 16);
}

function buildUrl(): string {
  const params = new URLSearchParams({
    latitude: String(CAMP.lat),
    longitude: String(CAMP.lng),
    current:
      "temperature_2m,relative_humidity_2m,apparent_temperature,wind_speed_10m,wind_gusts_10m,uv_index,cloud_cover,weather_code,is_day,shortwave_radiation",
    hourly:
      "temperature_2m,relative_humidity_2m,wind_speed_10m,wind_gusts_10m,uv_index,precipitation_probability,weather_code,shortwave_radiation",
    daily:
      "temperature_2m_max,temperature_2m_min,uv_index_max,sunrise,sunset,precipitation_sum,wind_speed_10m_max",
    timezone: TIMEZONE,
    forecast_days: "3",
  });
  return `https://api.open-meteo.com/v1/forecast?${params}`;
}

// Minimal shape of the Open-Meteo response we rely on.
interface OpenMeteoResponse {
  current: Record<string, number | string>;
  hourly: Record<string, (number | string)[]>;
  daily: Record<string, (number | string)[]>;
}

const num = (v: unknown, fallback = 0): number => (typeof v === "number" && Number.isFinite(v) ? v : fallback);

export function parseOpenMeteo(data: OpenMeteoResponse, now = new Date()): Weather {
  const c = data.current;
  const h = data.hourly;
  const d = data.daily;
  const hourly: HourlyWeather[] = (h.time as string[]).map((time, i) => ({
    time,
    temperature: num(h.temperature_2m[i]),
    humidity: num(h.relative_humidity_2m[i]),
    windSpeed: num(h.wind_speed_10m[i]),
    windGusts: num(h.wind_gusts_10m[i]),
    uvIndex: num(h.uv_index[i]),
    precipitationProbability: num(h.precipitation_probability[i]),
    weatherCode: num(h.weather_code[i]),
    solarRadiation: num(h.shortwave_radiation[i]),
  }));
  const daily: DailyWeather[] = (d.time as string[]).map((date, i) => ({
    date,
    tMax: num(d.temperature_2m_max[i]),
    tMin: num(d.temperature_2m_min[i]),
    uvMax: num(d.uv_index_max[i]),
    sunrise: String(d.sunrise[i]),
    sunset: String(d.sunset[i]),
    precipitationSum: num(d.precipitation_sum[i]),
    windMax: num(d.wind_speed_10m_max[i]),
  }));
  return {
    source: "open-meteo",
    fetchedAt: now.toISOString(),
    current: {
      time: String(c.time),
      temperature: num(c.temperature_2m),
      humidity: num(c.relative_humidity_2m),
      apparentTemperature: num(c.apparent_temperature),
      windSpeed: num(c.wind_speed_10m),
      windGusts: num(c.wind_gusts_10m),
      uvIndex: num(c.uv_index),
      cloudCover: num(c.cloud_cover),
      weatherCode: num(c.weather_code),
      isDay: num(c.is_day) === 1,
      solarRadiation: num(c.shortwave_radiation),
    },
    hourly,
    daily,
  };
}

/**
 * Typical Namib summer (December) day at Sossusvlei, used when offline.
 * Tmax ≈ 39 °C at 15:00, Tmin ≈ 17 °C at sunrise, very dry air,
 * afternoon wind, UV up to 12.
 */
export function fallbackWeather(now = new Date()): Weather {
  const startLocal = dateToLocal(now).slice(0, 13) + ":00";
  const start = localToDate(startLocal);
  const hourly: HourlyWeather[] = [];
  for (let i = 0; i < 72; i++) {
    const t = new Date(start.getTime() + i * 3600 * 1000);
    const local = dateToLocal(t);
    const hour = Number(local.slice(11, 13));
    hourly.push(modelHour(local, hour));
  }
  const days = [...new Set(hourly.map((h) => h.time.slice(0, 10)))].slice(0, 3);
  const daily: DailyWeather[] = days.map((date) => {
    const hrs = hourly.filter((h) => h.time.startsWith(date));
    return {
      date,
      tMax: Math.max(...hrs.map((h) => h.temperature)),
      tMin: Math.min(...hrs.map((h) => h.temperature)),
      uvMax: Math.max(...hrs.map((h) => h.uvIndex)),
      sunrise: `${date}T05:47`,
      sunset: `${date}T19:13`,
      precipitationSum: 0,
      windMax: Math.max(...hrs.map((h) => h.windSpeed)),
    };
  });
  const cur = hourly[0];
  const hourNow = Number(cur.time.slice(11, 13));
  return {
    source: "fallback",
    fetchedAt: now.toISOString(),
    current: {
      time: cur.time,
      temperature: cur.temperature,
      humidity: cur.humidity,
      apparentTemperature: cur.temperature + 1,
      windSpeed: cur.windSpeed,
      windGusts: cur.windGusts,
      uvIndex: cur.uvIndex,
      cloudCover: 3,
      weatherCode: 0,
      isDay: hourNow >= 6 && hourNow < 19,
      solarRadiation: cur.solarRadiation,
    },
    hourly,
    daily,
  };
}

function modelHour(time: string, hour: number): HourlyWeather {
  const tMin = 17;
  const tMax = 39;
  // Warming from 06:00 to 15:00, then cooling until 06:00 the next day.
  let shape: number;
  if (hour >= 6 && hour <= 15) shape = Math.sin(((hour - 6) / 9) * (Math.PI / 2));
  else {
    const since = (hour - 15 + 24) % 24; // hours since the peak
    shape = Math.cos((since / 15) * (Math.PI / 2));
  }
  shape = Math.max(0, Math.min(1, shape));
  const sun = hour >= 6 && hour <= 19 ? Math.max(0, Math.sin(((hour - 6) / 13) * Math.PI)) : 0;
  const round1 = (x: number) => Math.round(x * 10) / 10;
  return {
    time,
    temperature: round1(tMin + (tMax - tMin) * shape),
    humidity: Math.round(42 - 34 * shape),
    windSpeed: round1(7 + 18 * shape),
    windGusts: round1((7 + 18 * shape) * 1.6),
    uvIndex: round1(12 * sun),
    precipitationProbability: 0,
    weatherCode: 0,
    solarRadiation: Math.round(1050 * sun),
  };
}

/** Get weather (cached). Never throws: falls back to the model when offline. */
export async function getWeather(now = new Date()): Promise<Weather> {
  const fresh = cache && now.getTime() - new Date(cache.fetchedAt).getTime() < CACHE_MS;
  if (fresh && cache) return cache;
  // Avoid hammering the API when offline: retry at most every 60 s.
  if (cache && now.getTime() - lastAttempt < 60_000) return cache;
  lastAttempt = now.getTime();
  try {
    const res = await fetch(buildUrl(), { signal: AbortSignal.timeout(6000) });
    if (!res.ok) throw new Error(`Open-Meteo HTTP ${res.status}`);
    cache = parseOpenMeteo((await res.json()) as OpenMeteoResponse, now);
  } catch (err) {
    console.warn(`[weather] Open-Meteo unavailable, using offline Namib model: ${(err as Error).message}`);
    cache = fallbackWeather(now);
  }
  return cache;
}

/** Hourly entries from the current hour onwards. */
export function upcomingHours(weather: Weather, now = new Date()): HourlyWeather[] {
  const hourStart = now.getTime() - (now.getTime() % 3600_000);
  return weather.hourly.filter((h) => localToDate(h.time).getTime() >= hourStart);
}

/**
 * Demo scenarios alter the real weather so the jury can see the cockpit react.
 * Returns a modified copy; the cached real data is untouched.
 */
export function applyScenario(weather: Weather, scenario: ScenarioName, now = new Date()): Weather {
  if (scenario !== "canicule" && scenario !== "tempete") return weather;
  const w: Weather = structuredClone(weather);
  const next = upcomingHours(w, now);
  if (scenario === "canicule") {
    const heat = (x: { temperature: number; humidity: number; uvIndex: number; solarRadiation: number }) => {
      x.temperature = Math.max(x.temperature + 9, 46);
      x.humidity = Math.max(x.humidity, 18);
      x.uvIndex = Math.max(x.uvIndex, 12);
      x.solarRadiation = Math.max(x.solarRadiation, 1000);
    };
    heat(w.current);
    w.current.apparentTemperature = w.current.temperature + 3;
    w.current.isDay = true;
    next.slice(0, 8).forEach(heat);
    w.daily[0].tMax = Math.max(w.daily[0].tMax + 9, 47);
  }
  if (scenario === "tempete") {
    w.current.windSpeed = 62;
    w.current.windGusts = 95;
    w.current.weatherCode = 95; // thunderstorm
    w.current.cloudCover = 90;
    next.slice(0, 6).forEach((h) => {
      h.windSpeed = 60;
      h.windGusts = 90;
      h.weatherCode = 95;
      h.precipitationProbability = 80;
    });
  }
  return w;
}

/** French description of WMO weather codes. */
export function describeWeatherCode(code: number): string {
  if (code === 0) return "Ciel dégagé";
  if (code <= 3) return "Partiellement nuageux";
  if (code <= 48) return "Brume / brouillard";
  if (code <= 67) return "Pluie";
  if (code <= 77) return "Neige";
  if (code <= 82) return "Averses";
  return "Orage";
}
