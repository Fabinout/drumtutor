import { describe, expect, it } from "vitest";
import type { Exercise } from "./exercise.ts";
import {
  applyTake,
  feedbackModeFor,
  initialProgress,
  isPass,
  replayHistory,
} from "./progression.ts";
import type { ExerciseProgress, TakeRecord } from "./progression.ts";

function makeExercise(
  overrides: Partial<Exercise["tempo"]> & { pass?: Exercise["pass"] } = {},
): Exercise {
  const { pass, ...tempo } = overrides;
  return {
    id: "test-ex",
    title: "Exercice de test",
    category: "groove",
    level: 1,
    focus: "Rester régulier.",
    body: "K.4 K.4 K.4 K.4 |",
    tempo: { start: 80, target: 100, stepUp: 10, stepDown: 5, ...tempo },
    pass: pass ?? { minScore: 85, consecutive: 2 },
    tags: [],
  };
}

let seq = 0;
function take(
  ex: Exercise,
  bpm: number,
  score: number,
  mode: "direct" | "blind" = "direct",
  dateIso?: string,
): TakeRecord {
  seq++;
  return {
    exerciseId: ex.id,
    dateIso: dateIso ?? new Date(Date.UTC(2026, 0, 1, 0, seq)).toISOString(),
    bpm,
    mode,
    score,
    hitRate: score / 100,
    meanOffsetMs: 2,
    stdMs: 12,
    driftMsPerBar: 0.1,
  };
}

function play(
  ex: Exercise,
  progress: ExerciseProgress,
  takeRecord: TakeRecord,
): { progress: ExerciseProgress; decision: ReturnType<typeof applyTake>["decision"] } {
  return applyTake(ex, progress, takeRecord);
}

describe("initialProgress / isPass / feedbackModeFor", () => {
  it("initialise au tempo de départ en découverte", () => {
    const ex = makeExercise();
    expect(initialProgress(ex)).toEqual({
      exerciseId: "test-ex",
      currentBpm: 80,
      bestBpm: null,
      phase: "discovery",
      passStreak: 0,
      failStreak: 0,
      mastered: false,
      takes: 0,
      lastDateIso: null,
    });
  });

  it("juge une prise sur le score minimal", () => {
    const ex = makeExercise();
    expect(isPass(ex, take(ex, 80, 85))).toBe(true);
    expect(isPass(ex, take(ex, 80, 84))).toBe(false);
  });

  it("associe le mode de retour à chaque phase", () => {
    expect(feedbackModeFor("discovery")).toBe("direct");
    expect(feedbackModeFor("consolidation")).toBe("direct");
    expect(feedbackModeFor("validation")).toBe("blind");
  });
});

describe("scénario complet jusqu'à la maîtrise", () => {
  it("80 → 100 en passant par toutes les phases", () => {
    const ex = makeExercise();
    let progress = initialProgress(ex);

    // Découverte à 80 : 2 prises réussies => consolidation.
    ({ progress } = play(ex, progress, take(ex, 80, 90)));
    expect(progress.passStreak).toBe(1);
    let r = play(ex, progress, take(ex, 80, 90));
    expect(r.decision.kind).toBe("nextPhase");
    if (r.decision.kind === "nextPhase") {
      expect(r.decision.phase).toBe("consolidation");
      expect(r.decision.reason).toBe("2 prises réussies : on passe en consolidation.");
    }
    progress = r.progress;
    expect(progress.phase).toBe("consolidation");
    expect(progress.passStreak).toBe(0);

    // Consolidation à 80 : 2 prises réussies => validation.
    ({ progress } = play(ex, progress, take(ex, 80, 90)));
    r = play(ex, progress, take(ex, 80, 90));
    expect(r.decision.kind).toBe("nextPhase");
    if (r.decision.kind === "nextPhase") {
      expect(r.decision.phase).toBe("validation");
    }
    progress = r.progress;
    expect(progress.phase).toBe("validation");

    // Validation à 80 : prise à l'aveugle réussie => 90 BPM, hausse de 12,5 % => découverte.
    r = play(ex, progress, take(ex, 80, 90, "blind"));
    expect(r.decision).toMatchObject({ kind: "tempoUp", bpm: 90 });
    progress = r.progress;
    expect(progress.currentBpm).toBe(90);
    expect(progress.bestBpm).toBe(80);
    expect(progress.phase).toBe("discovery");
    expect(progress.mastered).toBe(false);

    // Découverte puis consolidation à 90.
    ({ progress } = play(ex, progress, take(ex, 90, 90)));
    ({ progress } = play(ex, progress, take(ex, 90, 90)));
    expect(progress.phase).toBe("consolidation");
    ({ progress } = play(ex, progress, take(ex, 90, 90)));
    ({ progress } = play(ex, progress, take(ex, 90, 90)));
    expect(progress.phase).toBe("validation");

    // Validation à 90 réussie => 100 BPM (target, hausse 11,1 % => découverte).
    r = play(ex, progress, take(ex, 90, 88, "blind"));
    expect(r.decision).toMatchObject({ kind: "tempoUp", bpm: 100 });
    progress = r.progress;
    expect(progress.bestBpm).toBe(90);
    expect(progress.currentBpm).toBe(100);
    expect(progress.phase).toBe("discovery");

    // Découverte puis consolidation à 100.
    ({ progress } = play(ex, progress, take(ex, 100, 90)));
    ({ progress } = play(ex, progress, take(ex, 100, 90)));
    ({ progress } = play(ex, progress, take(ex, 100, 90)));
    ({ progress } = play(ex, progress, take(ex, 100, 90)));
    expect(progress.phase).toBe("validation");

    // Validation à 100 réussie => maîtrisé.
    r = play(ex, progress, take(ex, 100, 95, "blind"));
    expect(r.decision.kind).toBe("mastered");
    progress = r.progress;
    expect(progress.mastered).toBe(true);
    expect(progress.bestBpm).toBe(100);

    // On peut continuer à jouer : decision repeat, état maîtrisé conservé.
    r = play(ex, progress, take(ex, 100, 40, "blind"));
    expect(r.decision.kind).toBe("repeat");
    expect(r.progress.mastered).toBe(true);
    expect(r.progress.bestBpm).toBe(100);
    expect(r.progress.takes).toBe(progress.takes + 1);
  });

  it("une hausse de moins de 10 % mène directement en consolidation", () => {
    const ex = makeExercise({ stepUp: 5 });
    let progress: ExerciseProgress = {
      ...initialProgress(ex),
      phase: "validation",
    };
    const r = play(ex, progress, take(ex, 80, 90, "blind"));
    expect(r.decision).toMatchObject({ kind: "tempoUp", bpm: 85 });
    expect(r.progress.phase).toBe("consolidation");
    expect(r.progress.currentBpm).toBe(85);
    progress = r.progress;
    expect(progress.passStreak).toBe(0);
  });

  it("plafonne la hausse au tempo cible", () => {
    const ex = makeExercise({ stepUp: 30 });
    let progress: ExerciseProgress = {
      ...initialProgress(ex),
      phase: "validation",
    };
    const r = play(ex, progress, take(ex, 80, 90, "blind"));
    expect(r.decision).toMatchObject({ kind: "tempoUp", bpm: 100 });
  });
});

describe("échecs répétés et plancher", () => {
  it("descend de stepDown après 3 échecs en découverte", () => {
    const ex = makeExercise();
    let progress = initialProgress(ex);
    ({ progress } = play(ex, progress, take(ex, 80, 60)));
    expect(progress.failStreak).toBe(1);
    ({ progress } = play(ex, progress, take(ex, 80, 60)));
    expect(progress.failStreak).toBe(2);
    const r = play(ex, progress, take(ex, 80, 60));
    expect(r.decision.kind).toBe("tempoDown");
    if (r.decision.kind === "tempoDown") {
      expect(r.decision.bpm).toBe(75);
    }
    expect(r.progress.currentBpm).toBe(75);
    expect(r.progress.failStreak).toBe(0);
    expect(r.progress.passStreak).toBe(0);
  });

  it("un échec casse la série de réussites et inversement", () => {
    const ex = makeExercise({ pass: { minScore: 85, consecutive: 3 } });
    let progress = initialProgress(ex);
    ({ progress } = play(ex, progress, take(ex, 80, 90)));
    expect(progress.passStreak).toBe(1);
    ({ progress } = play(ex, progress, take(ex, 80, 50)));
    expect(progress.passStreak).toBe(0);
    expect(progress.failStreak).toBe(1);
    ({ progress } = play(ex, progress, take(ex, 80, 90)));
    expect(progress.failStreak).toBe(0);
    expect(progress.passStreak).toBe(1);
  });

  it("ne descend jamais sous 60 % du tempo de départ arrondi", () => {
    const ex = makeExercise({ start: 100, target: 130 });
    let progress: ExerciseProgress = {
      ...initialProgress(ex),
      currentBpm: 62,
    };
    ({ progress } = play(ex, progress, take(ex, 62, 50)));
    ({ progress } = play(ex, progress, take(ex, 62, 50)));
    const r = play(ex, progress, take(ex, 62, 50));
    expect(r.decision).toMatchObject({ kind: "tempoDown", bpm: 60 });
    progress = r.progress;
    ({ progress } = play(ex, progress, take(ex, 60, 50)));
    ({ progress } = play(ex, progress, take(ex, 60, 50)));
    const r2 = play(ex, progress, take(ex, 60, 50));
    // déjà au plancher : pas de fausse « baisse » vers le même tempo
    expect(r2.decision.kind).toBe("repeat");
    expect(r2.progress.currentBpm).toBe(60);
  });

  it("le plancher n'est jamais sous 40 BPM", () => {
    const ex = makeExercise({ start: 50, target: 70, stepDown: 20 });
    let progress = initialProgress(ex);
    ({ progress } = play(ex, progress, take(ex, 50, 50)));
    ({ progress } = play(ex, progress, take(ex, 50, 50)));
    const r = play(ex, progress, take(ex, 50, 50));
    expect(r.decision).toMatchObject({ kind: "tempoDown", bpm: 40 });
  });

  it("en consolidation, 3 échecs ramènent en découverte au même tempo", () => {
    const ex = makeExercise();
    let progress: ExerciseProgress = {
      ...initialProgress(ex),
      phase: "consolidation",
      currentBpm: 90,
    };
    ({ progress } = play(ex, progress, take(ex, 90, 50)));
    ({ progress } = play(ex, progress, take(ex, 90, 50)));
    const r = play(ex, progress, take(ex, 90, 50));
    expect(r.decision.kind).toBe("nextPhase");
    if (r.decision.kind === "nextPhase") {
      expect(r.decision.phase).toBe("discovery");
    }
    expect(r.progress.phase).toBe("discovery");
    expect(r.progress.currentBpm).toBe(90);
    expect(r.progress.failStreak).toBe(0);
  });

  it("en validation, un échec ramène en consolidation au même tempo", () => {
    const ex = makeExercise();
    let progress: ExerciseProgress = {
      ...initialProgress(ex),
      phase: "validation",
      currentBpm: 90,
    };
    const r = play(ex, progress, take(ex, 90, 50, "blind"));
    expect(r.decision).toMatchObject({ kind: "nextPhase", phase: "consolidation" });
    expect(r.progress.phase).toBe("consolidation");
    expect(r.progress.currentBpm).toBe(90);
    expect(r.progress.passStreak).toBe(0);
    expect(r.progress.failStreak).toBe(0);
  });
});

describe("mode de prise et tempo", () => {
  it("ignore pour la progression une prise en mauvais mode", () => {
    const ex = makeExercise();
    let progress = initialProgress(ex);
    // En découverte, une prise aveugle est ignorée.
    const before = progress;
    const r = play(ex, progress, take(ex, 80, 95, "blind"));
    expect(r.decision.kind).toBe("repeat");
    if (r.decision.kind === "repeat") {
      expect(r.decision.reason).toBe("prise en mode blind ignorée pour la progression.");
    }
    expect(r.progress.takes).toBe(1);
    expect(r.progress.lastDateIso).not.toBeNull();
    expect(r.progress.phase).toBe(before.phase);
    expect(r.progress.passStreak).toBe(0);
    expect(r.progress.failStreak).toBe(0);
    progress = r.progress;

    // En validation, une prise directe est ignorée.
    progress = { ...progress, phase: "validation" };
    const r2 = play(ex, progress, take(ex, 80, 95, "direct"));
    expect(r2.decision.kind).toBe("repeat");
    if (r2.decision.kind === "repeat") {
      expect(r2.decision.reason).toBe("prise en mode direct ignorée pour la progression.");
    }
    expect(r2.progress.phase).toBe("validation");
    expect(r2.progress.bestBpm).toBeNull();
    expect(r2.progress.takes).toBe(progress.takes + 1);
  });

  it("une prise réussie à un autre tempo ne fait pas avancer la progression", () => {
    const ex = makeExercise();
    const progress = initialProgress(ex);
    const r = play(ex, progress, take(ex, 120, 90));
    expect(r.decision).toEqual({
      kind: "repeat",
      reason: "tempo libre à 120 BPM : la progression reste à 80 BPM.",
    });
    expect(r.progress.takes).toBe(1);
    expect(r.progress.lastDateIso).not.toBeNull();
    expect(r.progress.currentBpm).toBe(80);
    expect(r.progress.phase).toBe("discovery");
    expect(r.progress.passStreak).toBe(0);
    expect(r.progress.failStreak).toBe(0);
    expect(r.progress.bestBpm).toBeNull();
  });

  it("une prise ratée à un autre tempo n'incrémente pas failStreak", () => {
    const ex = makeExercise();
    const progress: ExerciseProgress = {
      ...initialProgress(ex),
      passStreak: 1,
      failStreak: 1,
    };
    const r = play(ex, progress, take(ex, 70, 30));
    expect(r.decision).toEqual({
      kind: "repeat",
      reason: "tempo libre à 70 BPM : la progression reste à 80 BPM.",
    });
    expect(r.progress.takes).toBe(progress.takes + 1);
    expect(r.progress.passStreak).toBe(1);
    expect(r.progress.failStreak).toBe(1);
    expect(r.progress.currentBpm).toBe(80);
    expect(r.progress.phase).toBe("discovery");
  });

  it("n'altère pas l'objet progress passé en entrée", () => {
    const ex = makeExercise();
    const progress = initialProgress(ex);
    const snapshot = structuredClone(progress);
    play(ex, progress, take(ex, 80, 90));
    expect(progress).toEqual(snapshot);
    expect(progress).not.toBe(snapshot);

    const validation: ExerciseProgress = {
      ...initialProgress(ex),
      phase: "validation",
    };
    const snapV = structuredClone(validation);
    play(ex, validation, take(ex, 80, 95, "blind"));
    expect(validation).toEqual(snapV);
  });
});

describe("replayHistory", () => {
  it("égale l'application successive dans l'ordre chronologique", () => {
    const ex = makeExercise();
    const takes: TakeRecord[] = [
      take(ex, 80, 90, "direct", "2026-01-01T10:00:00.000Z"),
      take(ex, 80, 90, "direct", "2026-01-01T10:10:00.000Z"),
      take(ex, 90, 60, "direct", "2026-01-02T10:00:00.000Z"),
      take(ex, 90, 60, "direct", "2026-01-02T10:10:00.000Z"),
      take(ex, 90, 60, "direct", "2026-01-02T10:20:00.000Z"),
      take(ex, 85, 90, "direct", "2026-01-03T10:00:00.000Z"),
      take(ex, 85, 90, "blind", "2026-01-03T10:10:00.000Z"),
      take(ex, 85, 95, "blind", "2026-01-03T10:20:00.000Z"),
    ];

    // Ordre mélangé en entrée : le rejeu doit trier par dateIso.
    const shuffled = [takes[4], takes[0], takes[7], takes[2], takes[5], takes[1], takes[6], takes[3]];

    let expected = initialProgress(ex);
    for (const t of takes) {
      expected = applyTake(ex, expected, t).progress;
    }
    expect(replayHistory(ex, shuffled)).toEqual(expected);
    expect(replayHistory(ex, [])).toEqual(initialProgress(ex));
  });

  it("ignore les prises d'un autre exercice", () => {
    const ex = makeExercise();
    const other = take(ex, 80, 95, "direct");
    other.exerciseId = "autre-exercice";
    expect(replayHistory(ex, [other])).toEqual(initialProgress(ex));
  });
});

describe("progression : cas limites", () => {
  const ex = {
    id: "t", title: "t", category: "groove", level: 1, focus: "", body: "(K H).4 H.4 (S H).4 H.4 |",
    tempo: { start: 80, target: 100, stepUp: 10, stepDown: 5 }, pass: { minScore: 85, consecutive: 2 }, tags: [],
  } satisfies Exercise;
  const take = (mode: "direct" | "blind", score: number, i: number, bpm = 80): TakeRecord => ({
    exerciseId: "t", dateIso: `2026-12-22T10:00:${String(i).padStart(2, "0")}Z`, bpm, mode, score,
    hitRate: 1, meanOffsetMs: 0, stdMs: 5, driftMsPerBar: 0,
  });

  it("un exercice maîtrisé répond « déjà maîtrisé » quel que soit le mode", () => {
    const p = { ...initialProgress(ex), mastered: true, phase: "validation" as const };
    const r = applyTake(ex, p, take("direct", 95, 1));
    expect(r.decision.kind).toBe("repeat");
    expect(r.decision.reason).toMatch(/maîtrisé/);
  });

  it("au tempo plancher, trois échecs ne prétendent pas baisser le tempo", () => {
    let p = { ...initialProgress(ex), currentBpm: 48 }; // plancher = 60 % de 80 = 48
    let d;
    for (let i = 0; i < 3; i++) ({ progress: p, decision: d } = applyTake(ex, p, take("direct", 20, i, 48)));
    expect(d!.kind).toBe("repeat");
    expect(p.currentBpm).toBe(48);
  });
});
