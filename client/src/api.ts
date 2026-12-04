import type {
  ActiveOuting,
  Alert,
  EvacReason,
  Evacuation,
  EventLogEntry,
  MissionTaskView,
  OutingPlan,
  OutingRequest,
  QrX16,
  ScenarioName,
  SnakeSpecies,
  TaskLogEntry,
  VigilanceResult,
  VitalsSample,
} from "./types.ts";

import { UNAUTHORIZED_EVENT } from "./auth.tsx";

/** Typed helpers for the NAMIB Cockpit API. Errors carry the server's French message. */

async function request<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data: unknown = await res.json().catch(() => ({}));
  if (res.status === 401) window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
  if (!res.ok) {
    const msg = (data as { error?: string }).error;
    throw new Error(msg ?? `Erreur ${res.status}`);
  }
  return data as T;
}

const get = <T,>(path: string) => request<T>("GET", path);
const post = <T,>(path: string, body?: unknown) => request<T>("POST", path, body);

export interface History {
  vitals: VitalsSample[];
  alerts: Alert[];
  events: EventLogEntry[];
  vigilance: VigilanceResult[];
  drinks: { at: string; liters: number; source: string }[];
}

export interface MissionsResponse {
  tasks: MissionTaskView[];
  log: TaskLogEntry[];
  compliance: number;
}

export const api = {
  history: () => get<History>("/history"),
  missions: () => get<MissionsResponse>("/missions"),
  snakes: () => get<SnakeSpecies[]>("/snakes"),

  ack: (id: string) => post<{ ok: true }>(`/alerts/${encodeURIComponent(id)}/ack`),
  checkin: () => post<{ ok: true }>("/explorer/checkin"),
  drink: (liters: number) => post<{ ok: true; dehydration: number }>("/explorer/drink", { liters }),
  completeMission: (id: string, note?: string) =>
    post<TaskLogEntry>(`/missions/${encodeURIComponent(id)}/complete`, note ? { note } : {}),

  planOuting: (req: OutingRequest) => post<OutingPlan>("/outing/plan", req),
  startOuting: (planId: string, packedItemIds: string[]) => post<ActiveOuting>("/outing/start", { planId, packedItemIds }),
  endOuting: () => post<{ result: "terminee" | "retour" }>("/outing/end"),

  vigilance: (reactionTimes: number[], falseStarts: number) =>
    post<VigilanceResult>("/vigilance", { reactionTimes, falseStarts }),

  chargeDevice: (id: string) => post<{ charging: string[] }>(`/devices/${encodeURIComponent(id)}/charge`),
  chargeAll: () => post<{ charging: string[] }>("/devices/charge-all"),
  unplugDevice: (id: string) => post<{ ok: true }>(`/devices/${encodeURIComponent(id)}/unplug`),

  sos: (reason: EvacReason) => post<Evacuation>("/evacuation", { reason }),
  cancelEvacuation: () => post<{ ok: true }>("/evacuation/cancel"),

  recoverQrx: (code: string) => post<{ ok: true }>("/cyber/recover", { code }),

  recallQrx: () => post<QrX16>("/robots/qrx16/recall"),
  returnQrx: () => post<QrX16>("/robots/qrx16/return"),
  scenario: (name: ScenarioName) => post<{ scenario: ScenarioName }>("/scenario", { name }),
};
