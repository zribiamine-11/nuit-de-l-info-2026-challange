import type { LatLng } from "./types.js";

const R = 6_371_000; // Earth radius in metres
const toRad = (d: number) => (d * Math.PI) / 180;
const toDeg = (r: number) => (r * 180) / Math.PI;

/** Great-circle distance in metres (haversine). */
export function distanceM(a: LatLng, b: LatLng): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Initial bearing from a to b, in degrees 0-360 (0 = north). */
export function bearingDeg(a: LatLng, b: LatLng): number {
  const y = Math.sin(toRad(b.lng - a.lng)) * Math.cos(toRad(b.lat));
  const x =
    Math.cos(toRad(a.lat)) * Math.sin(toRad(b.lat)) -
    Math.sin(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.cos(toRad(b.lng - a.lng));
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

const COMPASS = ["N", "NE", "E", "SE", "S", "SO", "O", "NO"];

/** French compass label (N, NE, E, SE, S, SO, O, NO) followed by the bearing in degrees. */
export function compass(deg: number): string {
  return `${COMPASS[Math.round(deg / 45) % 8]} (${Math.round(deg)}°)`;
}

/** Point reached from `from` after `meters` on `bearing` degrees. */
export function destination(from: LatLng, bearing: number, meters: number): LatLng {
  const d = meters / R;
  const br = toRad(bearing);
  const lat1 = toRad(from.lat);
  const lng1 = toRad(from.lng);
  const lat2 = Math.asin(Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(br));
  const lng2 =
    lng1 + Math.atan2(Math.sin(br) * Math.sin(d) * Math.cos(lat1), Math.cos(d) - Math.sin(lat1) * Math.sin(lat2));
  return { lat: toDeg(lat2), lng: toDeg(lng2) };
}

/** Move `from` towards `to` by at most `meters`. */
export function moveTowards(from: LatLng, to: LatLng, meters: number): LatLng {
  const dist = distanceM(from, to);
  if (dist <= meters) return { ...to };
  return destination(from, bearingDeg(from, to), meters);
}
