/**
 * Synthèse d'une prise : agrégation par note de la partition (toutes
 * répétitions confondues) et qualification du timing global.
 */
import type { PadId } from "./kit.ts";
import type { MatchResult, NoteStatus, PadStats, TakeStats } from "./scoring.ts";

/** Ordre de gravité des statuts : plus le rang est élevé, plus c'est grave. */
const STATUS_RANK: Record<NoteStatus, number> = {
  perfect: 0,
  good: 1,
  ok: 2,
  miss: 3,
};

/**
 * Pour chaque note de la partition (clé = id sans suffixe `@loop`), renvoie le
 * pire statut obtenu sur l'ensemble des répétitions (miss > ok > good > perfect).
 */
export function worstStatusByScoreNote(result: MatchResult): Map<string, NoteStatus> {
  const worst = new Map<string, NoteStatus>();
  for (const noteResult of result.notes) {
    const key = noteResult.note.id.split("@")[0];
    const current = worst.get(key);
    if (!current || STATUS_RANK[noteResult.status] > STATUS_RANK[current]) {
      worst.set(key, noteResult.status);
    }
  }
  return worst;
}

export interface TimingDescription {
  bias: "pousse" | "traîne" | "centré";
  drift: "accélère" | "ralentit" | "stable" | null;
}

/**
 * Qualifie le biais moyen et la dérive d'une prise.
 * - biais : « pousse » si < -5 ms, « traîne » si > +5 ms, sinon « centré » ;
 * - dérive : « accélère » si < -2 ms/mesure, « ralentit » si > +2 ms/mesure,
 *   « stable » sinon, null si la dérive n'est pas calculable.
 */
export function describeTiming(stats: TakeStats): TimingDescription {
  let bias: TimingDescription["bias"] = "centré";
  if (stats.meanOffsetMs !== null) {
    if (stats.meanOffsetMs < -5) bias = "pousse";
    else if (stats.meanOffsetMs > 5) bias = "traîne";
  }

  let drift: TimingDescription["drift"] = null;
  if (stats.driftMsPerBar !== null) {
    if (stats.driftMsPerBar < -2) drift = "accélère";
    else if (stats.driftMsPerBar > 2) drift = "ralentit";
    else drift = "stable";
  }

  return { bias, drift };
}

export interface OffPad {
  pad: PadId;
  meanOffsetMs: number;
}

/**
 * Pad qui s'écarte nettement du reste du groupe (ex. caisse claire qui traîne
 * alors que grosse caisse et charleston sont en place), ou null.
 * Conditions : au moins `minHits` coups réussis sur ce pad, |décalage| ≥ 12 ms
 * et au moins 8 ms d'écart avec la moyenne des autres pads.
 */
export function findOffPad(stats: TakeStats, minHits = 4): OffPad | null {
  const pads = (Object.entries(stats.perPad) as [PadId, PadStats | undefined][])
    .filter((entry): entry is [PadId, PadStats & { meanOffsetMs: number }] => {
      const s = entry[1];
      return s !== undefined && s.meanOffsetMs !== null && s.hit >= minHits;
    });
  if (pads.length < 2) return null;
  let best: OffPad | null = null;
  let bestGap = 0;
  for (const [pad, s] of pads) {
    const others = pads.filter(([p]) => p !== pad);
    const othersHits = others.reduce((n, [, o]) => n + o.hit, 0);
    const othersMean = others.reduce((sum, [, o]) => sum + o.meanOffsetMs * o.hit, 0) / othersHits;
    const gap = Math.abs(s.meanOffsetMs - othersMean);
    if (Math.abs(s.meanOffsetMs) >= 12 && gap >= 8 && gap > bestGap) {
      best = { pad, meanOffsetMs: s.meanOffsetMs };
      bestGap = gap;
    }
  }
  return best;
}

export interface MissedScoreNote {
  /** Id de la note dans la partition (sans suffixe `@loop`). */
  id: string;
  pad: PadId;
  bar: number;
  beat: number;
  sixteenth: number;
  /** Nombre de répétitions où la note a été ratée. */
  misses: number;
  /** Nombre de répétitions jouées pour cette note. */
  total: number;
}

/**
 * Notes de la partition ratées au moins une fois, dans l'ordre de la partition
 * (mesure, temps, double croche), avec le nombre de ratés sur le nombre de
 * répétitions. Sert au bilan écrit, lisible sans code couleur.
 */
export function missedScoreNotes(result: MatchResult): MissedScoreNote[] {
  const byId = new Map<string, MissedScoreNote>();
  for (const r of result.notes) {
    const id = r.note.id.split("@")[0];
    let entry = byId.get(id);
    if (!entry) {
      entry = {
        id,
        pad: r.note.pad,
        bar: r.note.bar,
        beat: r.note.beat,
        sixteenth: r.note.sixteenth,
        misses: 0,
        total: 0,
      };
      byId.set(id, entry);
    }
    entry.total++;
    if (r.status === "miss") entry.misses++;
  }
  return [...byId.values()]
    .filter((e) => e.misses > 0)
    .sort((a, b) => a.bar - b.bar || a.beat - b.beat || a.sixteenth - b.sixteenth);
}
