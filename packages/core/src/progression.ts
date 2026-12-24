/**
 * Règles locales de progression (niveau « Micro ») : décident de la prise
 * suivante à partir d'un exercice et de l'historique des prises, sans IA.
 */
import type { Exercise } from "./exercise.ts";

export type FeedbackPhase = "discovery" | "consolidation" | "validation";

export interface TakeRecord {
  exerciseId: string;
  dateIso: string;
  bpm: number;
  mode: "direct" | "blind";
  score: number;
  hitRate: number;
  meanOffsetMs: number | null;
  stdMs: number | null;
  driftMsPerBar: number | null;
}

export interface ExerciseProgress {
  exerciseId: string;
  /** Tempo de travail actuel. */
  currentBpm: number;
  /** Plus haut tempo validé (prise à l'aveugle réussie). */
  bestBpm: number | null;
  phase: FeedbackPhase;
  /** Prises réussies d'affilée au tempo courant (dans la phase courante). */
  passStreak: number;
  /** Prises ratées d'affilée. */
  failStreak: number;
  /** bestBpm >= tempo.target. */
  mastered: boolean;
  /** Nombre total de prises. */
  takes: number;
  lastDateIso: string | null;
}

export type Decision =
  | { kind: "repeat"; reason: string }
  | { kind: "nextPhase"; phase: FeedbackPhase; reason: string }
  | { kind: "tempoUp"; bpm: number; reason: string }
  | { kind: "tempoDown"; bpm: number; reason: string }
  | { kind: "mastered"; reason: string };

/** Nombre d'échecs consécutifs qui déclenche un ajustement. */
const FAIL_LIMIT = 3;

/** Écart relatif au-dessus duquel on repasse en découverte après une hausse. */
const REDISCOVERY_RATIO = 0.1;

/** Mode de retour attendu pendant chaque phase. */
export function feedbackModeFor(phase: FeedbackPhase): "direct" | "blind" {
  return phase === "validation" ? "blind" : "direct";
}

/** Une prise est réussie si son score atteint le minimum de l'exercice. */
export function isPass(ex: Exercise, take: TakeRecord): boolean {
  return take.score >= ex.pass.minScore;
}

/** État initial d'un exercice : tempo de départ, phase découverte, compteurs à 0. */
export function initialProgress(ex: Exercise): ExerciseProgress {
  return {
    exerciseId: ex.id,
    currentBpm: ex.tempo.start,
    bestBpm: null,
    phase: "discovery",
    passStreak: 0,
    failStreak: 0,
    mastered: false,
    takes: 0,
    lastDateIso: null,
  };
}

/** Plancher de tempo : 60 % du tempo de départ arrondi, jamais sous 40 BPM. */
function tempoFloor(ex: Exercise): number {
  return Math.max(40, Math.round(ex.tempo.start * 0.6));
}

/**
 * Enregistre une prise et applique les règles locales pour décider de la
 * suite. N'altère jamais l'objet `progress` reçu en entrée.
 */
export function applyTake(
  ex: Exercise,
  progress: ExerciseProgress,
  take: TakeRecord,
): { progress: ExerciseProgress; decision: Decision } {
  const next: ExerciseProgress = {
    ...progress,
    takes: progress.takes + 1,
    lastDateIso: take.dateIso,
  };

  // Une fois maîtrisé, on peut continuer à jouer sans changer l'état.
  if (progress.mastered) {
    return {
      progress: next,
      decision: {
        kind: "repeat",
        reason: "exercice déjà maîtrisé : tu peux continuer à jouer.",
      },
    };
  }

  // Prise jouée à un autre tempo que le tempo de travail : tempo libre, la
  // progression n'avance ni ne recule.
  if (take.bpm !== progress.currentBpm) {
    return {
      progress: next,
      decision: {
        kind: "repeat",
        reason: `tempo libre à ${take.bpm} BPM : la progression reste à ${progress.currentBpm} BPM.`,
      },
    };
  }

  // La prise doit être faite dans le mode de retour attendu par la phase.
  const expectedMode = feedbackModeFor(next.phase);
  if (take.mode !== expectedMode) {
    return {
      progress: next,
      decision: {
        kind: "repeat",
        reason: `prise en mode ${take.mode} ignorée pour la progression.`,
      },
    };
  }

  const passed = isPass(ex, take);
  const bpm = next.currentBpm;

  if (next.phase === "validation") {
    if (passed) {
      next.bestBpm = Math.max(next.bestBpm ?? bpm, bpm);
      if (bpm >= ex.tempo.target) {
        next.mastered = true;
        next.passStreak = 0;
        next.failStreak = 0;
        return {
          progress: next,
          decision: {
            kind: "mastered",
            reason: `prise à l'aveugle réussie à ${bpm} BPM : exercice maîtrisé.`,
          },
        };
      }
      const newBpm = Math.min(ex.tempo.target, bpm + ex.tempo.stepUp);
      const bigJump = newBpm - bpm >= REDISCOVERY_RATIO * bpm;
      next.currentBpm = newBpm;
      next.phase = bigJump ? "discovery" : "consolidation";
      next.passStreak = 0;
      next.failStreak = 0;
      return {
        progress: next,
        decision: {
          kind: "tempoUp",
          bpm: newBpm,
          reason: `prise à l'aveugle réussie : on monte à ${newBpm} BPM.`,
        },
      };
    }
    next.phase = "consolidation";
    next.passStreak = 0;
    next.failStreak = 0;
    return {
      progress: next,
      decision: {
        kind: "nextPhase",
        phase: "consolidation",
        reason: `prise à l'aveugle ratée : retour en consolidation à ${bpm} BPM.`,
      },
    };
  }

  // Découverte et consolidation : on compte les prises d'affilée.
  if (passed) {
    next.passStreak = progress.passStreak + 1;
    next.failStreak = 0;
    if (next.passStreak >= ex.pass.consecutive) {
      const streak = next.passStreak;
      const phase: FeedbackPhase =
        next.phase === "discovery" ? "consolidation" : "validation";
      next.phase = phase;
      next.passStreak = 0;
      next.failStreak = 0;
      return {
        progress: next,
        decision: {
          kind: "nextPhase",
          phase,
          reason: `${streak} prises réussies : on passe en ${phase}.`,
        },
      };
    }
    return {
      progress: next,
      decision: {
        kind: "repeat",
        reason: `prise réussie : continue au même tempo (${bpm} BPM).`,
      },
    };
  }

  const failStreak = progress.failStreak + 1;
  next.failStreak = failStreak;
  next.passStreak = 0;
  if (failStreak >= FAIL_LIMIT) {
    if (next.phase === "discovery") {
      const newBpm = Math.max(tempoFloor(ex), bpm - ex.tempo.stepDown);
      next.currentBpm = newBpm;
      next.passStreak = 0;
      next.failStreak = 0;
      if (newBpm === bpm) {
        return {
          progress: next,
          decision: {
            kind: "repeat",
            reason: `${failStreak} prises ratées, mais tu es déjà au tempo le plus lent (${bpm} BPM) : prends ton temps, isole le passage difficile.`,
          },
        };
      }
      return {
        progress: next,
        decision: {
          kind: "tempoDown",
          bpm: newBpm,
          reason: `${failStreak} prises ratées : on descend à ${newBpm} BPM.`,
        },
      };
    }
    next.phase = "discovery";
    next.passStreak = 0;
    next.failStreak = 0;
    return {
      progress: next,
      decision: {
        kind: "nextPhase",
        phase: "discovery",
        reason: `${failStreak} prises ratées : retour en découverte à ${bpm} BPM.`,
      },
    };
  }
  return {
    progress: next,
    decision: {
      kind: "repeat",
      reason: `prise ratée : reste à ${bpm} BPM.`,
    },
  };
}

/**
 * Rejoue les prises dans l'ordre chronologique depuis l'état initial.
 */
export function replayHistory(ex: Exercise, takes: TakeRecord[]): ExerciseProgress {
  const ordered = takes
    .filter((take) => take.exerciseId === ex.id)
    .map((take, index) => ({ take, index }))
    .sort((a, b) => {
      const da = Date.parse(a.take.dateIso);
      const db = Date.parse(b.take.dateIso);
      if (da !== db) return da - db;
      return a.index - b.index;
    });
  let progress = initialProgress(ex);
  for (const { take } of ordered) {
    progress = applyTake(ex, progress, take).progress;
  }
  return progress;
}
