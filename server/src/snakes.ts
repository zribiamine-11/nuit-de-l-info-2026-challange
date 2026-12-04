import type { SnakeSpecies } from "./types.js";

/**
 * Snake species recorded in the Namib desert and its edges.
 * Occurrence data for Namibia is available from GBIF (https://www.gbif.org).
 * First-aid guidance is general and does not replace medical advice.
 */

const COMMON_FIRST_AID = [
  "Restez calme et éloignez-vous lentement du serpent (au moins 5 m).",
  "Immobilisez le membre mordu, au niveau du cœur, et limitez vos mouvements.",
  "Retirez bagues, montre et vêtements serrés avant le gonflement.",
  "Ne pas inciser, ne pas aspirer, pas de garrot.",
  "Notez l'heure de la morsure et prévenez le QG : évacuation vers un hôpital avec antivenin.",
];

export const NAMIB_SNAKES: SnakeSpecies[] = [
  {
    id: "bitis-peringueyi",
    commonName: "Vipère de Péringuey",
    scientificName: "Bitis peringueyi",
    danger: "modere",
    venom: "Cytotoxique faible à modéré : douleur et gonflement locaux.",
    firstAid: COMMON_FIRST_AID,
  },
  {
    id: "bitis-caudalis",
    commonName: "Vipère à cornes",
    scientificName: "Bitis caudalis",
    danger: "modere",
    venom: "Cytotoxique : douleur, gonflement, possibles nécroses locales.",
    firstAid: COMMON_FIRST_AID,
  },
  {
    id: "bitis-arietans",
    commonName: "Vipère heurtante",
    scientificName: "Bitis arietans",
    danger: "eleve",
    venom: "Cytotoxique puissant : urgence médicale, risque de nécrose et de choc.",
    firstAid: COMMON_FIRST_AID,
  },
  {
    id: "naja-nivea",
    commonName: "Cobra du Cap",
    scientificName: "Naja nivea",
    danger: "eleve",
    venom: "Neurotoxique : risque de paralysie respiratoire. Urgence vitale.",
    firstAid: [...COMMON_FIRST_AID, "Surveillez la respiration : déclenchez l'évacuation hélicoptère immédiatement."],
  },
  {
    id: "naja-nigricincta",
    commonName: "Cobra cracheur zébré",
    scientificName: "Naja nigricincta nigricincta",
    danger: "eleve",
    venom: "Cytotoxique ; crache son venin vers les yeux.",
    firstAid: [
      "Venin dans les yeux : rincez abondamment à l'eau claire pendant 15 min, sans frotter.",
      ...COMMON_FIRST_AID,
    ],
  },
  {
    id: "psammophis-namibensis",
    commonName: "Serpent des sables du Namib",
    scientificName: "Psammophis namibensis",
    danger: "faible",
    venom: "Faiblement venimeux (crochets arrière), sans danger sérieux pour l'homme.",
    firstAid: ["Nettoyez la plaie et désinfectez.", "Surveillez une éventuelle réaction locale."],
  },
  {
    id: "dipsina-multimaculata",
    commonName: "Serpent à bec nain",
    scientificName: "Dipsina multimaculata",
    danger: "faible",
    venom: "Pratiquement inoffensif.",
    firstAid: ["Nettoyez la plaie et désinfectez."],
  },
];

export function randomSnake(rand = Math.random): SnakeSpecies {
  return NAMIB_SNAKES[Math.floor(rand() * NAMIB_SNAKES.length)];
}
