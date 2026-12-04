import type { EvacPhase, Evacuation } from "./types.ts";

/** Shared helpers for the helicopter evacuation UI. */

export const OPEN_SOS_EVENT = "namib:sos";

/** Open the SOS sheet from anywhere (hero card, snake alert...). */
export function openSos() {
  window.dispatchEvent(new Event(OPEN_SOS_EVENT));
}

export const PHASE_LABEL: Record<EvacPhase, string> = {
  annulable: "Appel en cours",
  preparation: "Hélicoptère en préparation",
  attente_meteo: "Hélicoptère cloué au sol",
  en_vol: "Hélicoptère en route",
  sur_place: "Hélicoptère arrivé",
  retour_ville: "En vol vers Windhoek",
  terminee: "Évacuation terminée",
};

export const evacActive = (e: Evacuation | null | undefined): e is Evacuation => !!e && e.phase !== "terminee";
