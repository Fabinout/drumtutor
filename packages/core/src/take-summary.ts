/**
 * Synthèse d'une prise : agrégation par note de la partition (toutes
 * répétitions confondues) et qualification du timing global.
 */
import type { MatchResult, NoteStatus, TakeStats } from "./scoring.ts";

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
