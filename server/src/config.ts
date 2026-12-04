import type { LatLng } from "./types.js";

/** Mission geography (Sossusvlei area, Namib desert, Namibia). */
export const CAMP: LatLng = { lat: -24.7275, lng: 15.3285 };
export const HELIPAD: LatLng = { lat: -24.7195, lng: 15.3452 };
export const TIMEZONE = "Africa/Windhoek";

/** Simulation tick (ms) and demo acceleration of physiological processes. */
export const TICK_MS = 2000;
/**
 * Physiology runs faster than real time so that changes are visible during a demo.
 * 1 real second = DEMO_SPEED simulated seconds for hydration, fatigue, batteries.
 */
export const DEMO_SPEED = Number(process.env.DEMO_SPEED ?? 30);

/** Evacuation hospital: Windhoek Central Hospital (about 300 km north-east). */
export const HOSPITAL = { name: "Hôpital central de Windhoek", position: { lat: -22.5655, lng: 17.0757 } as LatLng };

/** Explorer body mass (kg), used for dehydration percentage. */
export const BODY_MASS_KG = 75;

/** Inactivity threshold (simulated minutes) before the "explorer immobile" alert. */
export const INACTIVITY_LIMIT_MIN = 45;

export const PORT = Number(process.env.PORT ?? 3001);
