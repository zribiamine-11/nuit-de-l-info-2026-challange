import type { ChargeTask, Device, MissionTask, MissionTaskView } from "./types.js";

/** Recurring scientific, maintenance and safety protocols of the mission. */
export function defaultTasks(now = new Date()): MissionTask[] {
  const hoursAgo = (h: number) => new Date(now.getTime() - h * 3600_000).toISOString();
  return [
    {
      id: "bilan-sante",
      title: "Bilan de santé du matin",
      category: "sante",
      intervalHours: 24,
      durationMin: 15,
      protocol: [
        "Pesée à jeun (suivi de l'hydratation)",
        "Tension artérielle et fréquence cardiaque au repos",
        "Température corporelle",
        "Couleur des urines (échelle 1 à 8)",
        "Questionnaire sommeil / humeur",
      ],
      lastDoneAt: hoursAgo(20),
    },
    {
      id: "mesures-physio-soir",
      title: "Mesures physiologiques du soir",
      category: "sante",
      intervalHours: 24,
      durationMin: 10,
      protocol: ["Fréquence cardiaque au repos", "Température", "Poids", "Envoi des données au QG"],
      lastDoneAt: hoursAgo(27),
    },
    {
      id: "test-vigilance",
      title: "Test de vigilance (réaction)",
      category: "sante",
      intervalHours: 3,
      durationMin: 2,
      protocol: ["Lancer le test dans l'onglet Vigilance", "Réagir le plus vite possible pendant 1 minute"],
      lastDoneAt: hoursAgo(6),
    },
    {
      id: "panneaux-solaires",
      title: "Nettoyage des panneaux solaires",
      category: "energie",
      intervalHours: 72,
      durationMin: 30,
      protocol: [
        "Couper l'onduleur",
        "Brosser le sable à sec (ne pas rayer)",
        "Vérifier connecteurs et câbles",
        "Relancer et contrôler la production (W)",
      ],
      lastDoneAt: hoursAgo(80),
    },
    {
      id: "eolienne",
      title: "Contrôle de l'éolienne",
      category: "energie",
      intervalHours: 48,
      durationMin: 20,
      protocol: ["Inspection visuelle des pales", "Serrage du mât et des haubans", "Contrôle du régulateur de charge"],
      lastDoneAt: hoursAgo(30),
    },
    {
      id: "maintenance-qrx16",
      title: "Maintenance du robot QrX16",
      category: "robots",
      intervalHours: 48,
      durationMin: 40,
      protocol: [
        "Nettoyer filtres à air et capteurs",
        "Contrôler pression des pneus",
        "Tester le retour automatique au camp",
        "Vérifier la batterie et la charge solaire",
      ],
      lastDoneAt: hoursAgo(44),
    },
    {
      id: "capteurs-ch2019",
      title: "Vérification des capteurs CH2019",
      category: "robots",
      intervalHours: 24,
      durationMin: 15,
      protocol: ["Nettoyer caméras thermiques", "Test de détection sur cible", "Contrôle du circuit de patrouille"],
      lastDoneAt: hoursAgo(10),
    },
    {
      id: "reserves-eau",
      title: "Contrôle des réserves d'eau",
      category: "survie",
      intervalHours: 24,
      durationMin: 10,
      protocol: ["Relever le niveau des cuves", "Contrôler l'étanchéité", "Traitement si nécessaire (pastilles)"],
      lastDoneAt: hoursAgo(14),
    },
    {
      id: "tour-camp",
      title: "Inspection du camp",
      category: "camp",
      intervalHours: 12,
      durationMin: 15,
      protocol: ["Tente et ancrages", "Stockage nourriture (fermé)", "Kit de secours complet", "Extincteur"],
      lastDoneAt: hoursAgo(9),
    },
    {
      id: "rapport-qg",
      title: "Rapport quotidien au QG",
      category: "communication",
      intervalHours: 24,
      durationMin: 10,
      protocol: ["Résumé de la journée", "Anomalies matérielles", "Envoi par téléphone satellite"],
      lastDoneAt: hoursAgo(23),
    },
  ];
}

/** Remaining time ratio below which a task is "due soon". */
const DUE_SOON_RATIO = 0.15;

export function viewTask(task: MissionTask, now = new Date()): MissionTaskView {
  const due = new Date(new Date(task.lastDoneAt).getTime() + task.intervalHours * 3600_000);
  const remainingMs = due.getTime() - now.getTime();
  let status: MissionTaskView["status"] = "ok";
  if (remainingMs < 0) status = "en_retard";
  else if (remainingMs < task.intervalHours * 3600_000 * DUE_SOON_RATIO) status = "bientot";
  return { ...task, dueAt: due.toISOString(), status };
}

export function viewTasks(tasks: MissionTask[], now = new Date()): MissionTaskView[] {
  const order = { en_retard: 0, bientot: 1, ok: 2 };
  return tasks
    .map((t) => viewTask(t, now))
    .sort((a, b) => order[a.status] - order[b.status] || a.dueAt.localeCompare(b.dueAt));
}

/** Percentage of tasks that are up to date. */
export function compliance(tasks: MissionTask[], now = new Date()): number {
  if (!tasks.length) return 100;
  const ok = tasks.filter((t) => viewTask(t, now).status !== "en_retard").length;
  return Math.round((ok / tasks.length) * 100);
}

/** Battery % below which a device must be charged soon / is urgent. */
export const CHARGE_SOON = 50;
export const CHARGE_URGENT = 20;

/**
 * Charging tasks generated from the devices: one per device that is low or
 * already plugged in. Urgent first, then vital devices, then lowest battery.
 */
export function chargeTasks(devices: Device[], ratePerHour: number): ChargeTask[] {
  const order = { en_retard: 0, bientot: 1, en_charge: 2 };
  return devices
    .filter((d) => d.charging || d.battery < CHARGE_SOON)
    .map((d): ChargeTask => {
      const battery = Math.round(d.battery);
      const status = d.charging ? "en_charge" : battery < CHARGE_URGENT ? "en_retard" : "bientot";
      return {
        deviceId: d.id,
        name: d.name,
        battery,
        critical: d.critical,
        status,
        etaMin: ratePerHour > 0 ? Math.ceil(((100 - d.battery) / ratePerHour) * 60) : 0,
      };
    })
    .sort((a, b) => order[a.status] - order[b.status] || Number(b.critical) - Number(a.critical) || a.battery - b.battery);
}
