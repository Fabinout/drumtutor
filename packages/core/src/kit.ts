/**
 * Kit Roland TD-4 (kit d'origine : grosse caisse, caisse claire, charleston,
 * 3 toms, crash, ride) et regroupement des notes MIDI par "pad".
 *
 * Les numéros de note par défaut sont ceux du TD-4 ; ils sont à confirmer avec
 * l'écran "Moniteur MIDI" puis surchargés par un profil de kit si besoin.
 */

export type PadId =
  | "kick"
  | "snare"
  | "hihat"
  | "tom1"
  | "tom2"
  | "tom3"
  | "crash"
  | "ride";

export type Limb = "RH" | "LH" | "RF" | "LF";

/** Variante jouée sur un pad (ex. charleston ouverte/fermée/pédale). */
export type Articulation =
  | "hit"
  | "rim"
  | "closed"
  | "open"
  | "pedal"
  | "bell"
  | "edge";

export interface PadDef {
  id: PadId;
  /** Libellé affiché (français). */
  label: string;
  /** Membre qui joue ce pad dans un jeu "droitier" standard. */
  defaultLimb: Limb;
  /** Notes MIDI envoyées par le TD-4 pour ce pad, par articulation. */
  notes: Partial<Record<Articulation, number>>;
  /** Autres notes reçues pour un coup normal (« hit ») sur ce pad, selon le réglage du module. */
  aliases?: readonly number[];
}

export const TD4_PADS: readonly PadDef[] = [
  { id: "kick", label: "Grosse caisse", defaultLimb: "RF", notes: { hit: 36 } },
  { id: "snare", label: "Caisse claire", defaultLimb: "LH", notes: { hit: 38, rim: 40 } },
  {
    id: "hihat",
    label: "Charleston",
    defaultLimb: "RH",
    notes: { closed: 42, open: 46, pedal: 44 },
  },
  { id: "tom1", label: "Tom 1", defaultLimb: "RH", notes: { hit: 48, rim: 50 } },
  { id: "tom2", label: "Tom 2", defaultLimb: "RH", notes: { hit: 45, rim: 47 } },
  // Le TD-4 de l'utilisateur envoie 41 (entrée Tom 3, pad une zone) : mesuré le 30/12/2026.
  { id: "tom3", label: "Tom basse", defaultLimb: "RH", notes: { hit: 43, rim: 58 }, aliases: [41] },
  { id: "crash", label: "Crash", defaultLimb: "RH", notes: { hit: 49, edge: 55 } },
  // Ride du TD-4 de l'utilisateur branchée sur l'entrée Crash 2 : 57 (52 sur le bord) ; mesuré le 30/12/2026.
  { id: "ride", label: "Ride", defaultLimb: "RH", notes: { hit: 51, edge: 59, bell: 53 }, aliases: [57, 52] },
];

/** Contrôleur MIDI de la position de la pédale de charleston (0 = ouverte, 127 = fermée). */
export const HIHAT_PEDAL_CC = 4;

export interface PadHit {
  pad: PadId;
  articulation: Articulation;
}

/** Table note MIDI -> pad, construite à partir d'une liste de pads (profil de kit). */
export function buildNoteMap(pads: readonly PadDef[] = TD4_PADS): Map<number, PadHit> {
  const map = new Map<number, PadHit>();
  for (const pad of pads) {
    for (const [articulation, note] of Object.entries(pad.notes)) {
      if (note !== undefined) map.set(note, { pad: pad.id, articulation: articulation as Articulation });
    }
    for (const note of pad.aliases ?? []) {
      if (!map.has(note)) map.set(note, { pad: pad.id, articulation: "hit" });
    }
  }
  return map;
}

const DEFAULT_NOTE_MAP = buildNoteMap();

/** Identifie le pad frappé à partir d'une note MIDI reçue du kit. */
export function padForInputNote(note: number, noteMap = DEFAULT_NOTE_MAP): PadHit | undefined {
  return noteMap.get(note);
}

/**
 * Ramène une note General MIDI (fichier Guitar Pro, exercice alphaTex) sur un
 * pad du TD-4. Ex. China/Splash -> Crash, Ride 2 -> Ride, Side stick -> caisse claire.
 * Sert à comparer une partition à ce que le kit peut physiquement jouer.
 */
export function padForScoreNote(gmNote: number): PadHit | undefined {
  switch (gmNote) {
    case 35:
    case 36:
      return { pad: "kick", articulation: "hit" };
    case 37:
    case 31:
    case 40:
    case 91:
      return { pad: "snare", articulation: "rim" };
    case 38:
      return { pad: "snare", articulation: "hit" };
    case 42:
    case 92: // demi-ouverte : on l'assimile à fermée
      return { pad: "hihat", articulation: "closed" };
    case 46:
      return { pad: "hihat", articulation: "open" };
    case 44:
      return { pad: "hihat", articulation: "pedal" };
    case 48:
    case 50:
      return { pad: "tom1", articulation: "hit" };
    case 45:
    case 47:
      return { pad: "tom2", articulation: "hit" };
    case 41:
    case 43:
      return { pad: "tom3", articulation: "hit" };
    case 49:
    case 52:
    case 55:
    case 57:
    case 97:
    case 98:
    case 95:
    case 96:
      return { pad: "crash", articulation: "hit" };
    case 51:
    case 59:
    case 93:
    case 126:
      return { pad: "ride", articulation: "hit" };
    case 53:
    case 127:
      return { pad: "ride", articulation: "bell" };
    default:
      return undefined;
  }
}

export function padDef(id: PadId, pads: readonly PadDef[] = TD4_PADS): PadDef {
  const def = pads.find((p) => p.id === id);
  if (!def) throw new Error(`Pad inconnu : ${id}`);
  return def;
}
