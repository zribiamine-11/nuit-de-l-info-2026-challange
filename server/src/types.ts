// Shared domain types for the NAMIB Cockpit server.

export interface LatLng {
  lat: number;
  lng: number;
}

export type ScenarioName =
  | "normal"
  | "canicule"
  | "serpent"
  | "epuisement"
  | "immobile"
  | "tempete"
  | "sans_reponse"
  | "piratage";

export interface CurrentWeather {
  time: string;
  temperature: number; // °C
  humidity: number; // %
  apparentTemperature: number; // °C
  windSpeed: number; // km/h
  windGusts: number; // km/h
  uvIndex: number;
  cloudCover: number; // %
  weatherCode: number; // WMO code
  isDay: boolean;
  solarRadiation: number; // W/m²
}

export interface HourlyWeather {
  time: string;
  temperature: number;
  humidity: number;
  windSpeed: number;
  windGusts: number;
  uvIndex: number;
  precipitationProbability: number;
  weatherCode: number;
  solarRadiation: number;
}

export interface DailyWeather {
  date: string;
  tMax: number;
  tMin: number;
  uvMax: number;
  sunrise: string;
  sunset: string;
  precipitationSum: number;
  windMax: number;
}

export interface Weather {
  source: "open-meteo" | "fallback";
  fetchedAt: string;
  current: CurrentWeather;
  hourly: HourlyWeather[];
  daily: DailyWeather[];
}

export type HeatLevel = 0 | 1 | 2 | 3 | 4;

export interface HeatAssessment {
  heatIndex: number; // °C (shade)
  wbgt: number; // °C (estimated, in the sun)
  level: HeatLevel;
  label: string;
  advice: string;
}

export interface TimeWindow {
  start: string;
  end: string;
}

export type Activity = "repos" | "marche" | "effort" | "immobile";

export interface Vitals {
  heartRate: number; // bpm
  coreTemp: number; // °C
  skinTemp: number; // °C
  spo2: number; // %
  respiration: number; // breaths / min
  dehydration: number; // % of body mass lost
  fatigue: number; // 0-100
  activity: Activity;
  steps: number;
  // Simulated minutes without any body movement (watch accelerometer).
  inactiveMin: number;
  lastMovementAt: string;
  lastInteractionAt: string;
  source: "simulation" | "replay";
}

export type QrxStatus =
  | "standby"
  | "suivi"
  | "en_route_explorateur"
  | "retour_camp"
  | "vers_helisurface"
  | "pirate" // hijacked: no telemetry, flees
  | "retour_base"; // control recovered, drives back to camp alone

export interface QrX16 {
  id: "QrX16";
  battery: number;
  position: LatLng;
  status: QrxStatus;
  payloadKg: number;
}

export interface SnakeSpecies {
  id: string;
  commonName: string;
  scientificName: string;
  danger: "faible" | "modere" | "eleve";
  venom: string;
  firstAid: string[];
}

export interface SnakeDetection {
  id: string;
  species: SnakeSpecies;
  position: LatLng;
  distanceFromCampM: number;
  bearingFromCamp: string;
  detectedAt: string;
}

export interface CH2019 {
  id: "CH2019";
  battery: number;
  position: LatLng;
  status: "patrouille" | "alerte" | "recharge";
  patrolRadiusM: number;
  lastDetection: SnakeDetection | null;
}

export interface Device {
  id: string;
  name: string;
  battery: number; // %
  drainPerHour: number; // % per hour in use
  critical: boolean;
  weightKg: number;
  charging: boolean; // plugged in at camp by the explorer
}

/** A "charge this device" task, generated live from battery levels. */
export interface ChargeTask {
  deviceId: string;
  name: string;
  battery: number;
  critical: boolean;
  status: "en_retard" | "bientot" | "en_charge";
  /** Simulated minutes until full at the current charge rate. */
  etaMin: number;
}

export type AlertLevel = "info" | "attention" | "danger";

export interface Alert {
  id: string; // rule key, stable while the condition lasts
  level: AlertLevel;
  category: "chaleur" | "sante" | "vigilance" | "faune" | "meteo" | "materiel" | "mission" | "camp" | "securite";
  title: string;
  message: string;
  action: string;
  createdAt: string;
  acknowledged: boolean;
  resolvedAt?: string;
}

export interface MissionTask {
  id: string;
  title: string;
  category: "sante" | "energie" | "robots" | "camp" | "communication" | "survie";
  intervalHours: number;
  durationMin: number;
  protocol: string[];
  lastDoneAt: string;
}

export interface MissionTaskView extends MissionTask {
  dueAt: string;
  status: "ok" | "bientot" | "en_retard";
}

export interface TaskLogEntry {
  taskId: string;
  title: string;
  doneAt: string;
  note?: string;
}

export interface VigilanceResult {
  at: string;
  count: number;
  medianMs: number;
  meanMs: number;
  lapses: number; // responses > 500 ms
  falseStarts: number;
  baselineMs: number;
  degraded: boolean;
  /** Injected by a demo scenario, not a real test. */
  simulated?: boolean;
}

export interface OutingRequest {
  durationHours: number;
  distanceKm: number;
  mode: "pied" | "qrx16";
  departure: string; // ISO
}

export interface PackItem {
  id: string;
  label: string;
  category: "eau" | "nourriture" | "communication" | "securite" | "protection" | "materiel";
  quantity?: string;
  weightKg: number;
  deviceId?: string;
  batteryAtEnd?: number;
  needsCharge?: boolean;
  reason?: string;
}

export interface OutingPlan {
  id: string;
  request: OutingRequest;
  returnAt: string;
  conditions: {
    maxWbgt: number;
    maxTemp: number;
    maxGusts: number;
    stormRisk: boolean;
    afterSunset: boolean;
  };
  waterLiters: number;
  foodKcal: number;
  items: PackItem[];
  totalWeightKg: number;
  decision: "GO" | "GO_RESERVES" | "NO_GO";
  reasons: string[];
  suggestedDeparture: string | null;
}

export interface ActiveOuting {
  plan: OutingPlan;
  startedAt: string;
  target: LatLng;
  phase: "aller" | "retour";
  progress: number; // 0-1, by distance walked
  elapsedH: number; // simulated hours since departure
}

/** QrX16 hijacked through the fleet API (Cyber Escape Challenge). */
export interface CyberIncident {
  startedAt: string;
  /** Real time when the DUNE beacon loses the robot. */
  deadlineAt: string;
  beaconLost: boolean;
  /** Robot position as last seen by the beacon (frozen once lost). */
  lastKnown: LatLng;
  /** Path of the fleeing robot, as tracked by the beacon. */
  trail: LatLng[];
  distanceFromCampM: number;
  failedAttempts: number;
  resolvedAt: string | null;
}

/** Why the helicopter was called. Only "sans_reponse" is automatic. */
export type EvacReason = "sos" | "morsure" | "sans_reponse";

export type EvacPhase =
  | "annulable" // manual SOS: 60 s to cancel a false alarm
  | "preparation" // crew and helicopter getting ready in Windhoek
  | "attente_meteo" // grounded: gusts, sandstorm, thunderstorm
  | "en_vol" // flying to the pickup point
  | "sur_place" // landed, waiting for / boarding the explorer
  | "retour_ville" // explorer aboard, flying to hospital
  | "terminee";

export interface Evacuation {
  reason: EvacReason;
  requestedAt: string;
  /** Real time until which a false alarm can be cancelled (manual requests only). */
  cancelableUntil: string | null;
  cancelable: boolean;
  phase: EvacPhase;
  heliPosition: LatLng;
  pickup: LatLng;
  pickupKind: "helisurface" | "explorateur";
  /** Distance (km) to the current destination: pickup, then hospital. */
  distanceKm: number;
  /** Simulated minutes to the current destination; null while grounded. */
  etaMin: number | null;
  night: boolean;
  weatherHold: string | null;
  explorerAboard: boolean;
  hospital: { name: string; position: LatLng };
}

/** Mandatory vigilance test every few hours, with escalation when unanswered. */
export interface VigilanceWatch {
  dueAt: string;
  sleeping: boolean;
  due: boolean;
  /** Minutes without any contact since the test became due. */
  overdueMin: number;
  /** 0 not due · 1 reminder · 2 attention · 3 HQ calling · 4 helicopter sent */
  stage: 0 | 1 | 2 | 3 | 4;
  /** Minutes left before the helicopter is sent automatically. */
  minutesToDispatch: number;
}

export interface EventLogEntry {
  at: string;
  message: string;
}

export interface VitalsSample {
  at: string;
  heartRate: number;
  coreTemp: number;
  dehydration: number;
  fatigue: number;
  wbgt: number;
}

export interface Snapshot {
  serverTime: string;
  scenario: ScenarioName;
  status: { level: "ok" | AlertLevel; headline: string; action: string };
  weather: Weather;
  heat: HeatAssessment;
  safeWindows: TimeWindow[];
  vitals: Vitals;
  explorer: { position: LatLng; distanceToCampM: number; bearingToCamp: string; onOuting: boolean };
  camp: { position: LatLng; waterReserveL: number; solarOutputW: number };
  helipad: LatLng;
  qrx16: QrX16;
  ch2019: CH2019;
  devices: Device[];
  alerts: Alert[];
  outing: ActiveOuting | null;
  missions: { compliance: number; overdue: number; toCharge: number };
  charge: ChargeTask[];
  evacuation: Evacuation | null;
  cyber: CyberIncident | null;
  watch: VigilanceWatch;
  lastVigilance: VigilanceResult | null;
}
