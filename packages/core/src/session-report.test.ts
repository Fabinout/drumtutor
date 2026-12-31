import { describe, expect, it } from "vitest";
import { buildCatalog } from "./templates.ts";
import { buildPracticeSession } from "./practice-session.ts";
import type { ExerciseProgress, TakeRecord } from "./progression.ts";
import { buildSessionReport, sessionReportToText } from "./session-report.ts";

const catalog = buildCatalog();
const session = buildPracticeSession({ exercises: catalog, progressById: {}, minutes: 20, date: new Date(2026, 11, 31) });
const [warmup, groove, fill] = session.blocks;
const start = Date.parse("2026-12-31T18:30:00Z");
const min = 60_000;

function take(exerciseId: string, minute: number, bpm: number, score: number, offset = 0): TakeRecord {
  return {
    exerciseId,
    dateIso: new Date(start + minute * min).toISOString(),
    bpm,
    mode: "direct",
    score,
    hitRate: 1,
    meanOffsetMs: offset,
    stdMs: 12,
    driftMsPerBar: 0,
  };
}

function progress(exerciseId: string, currentBpm: number): ExerciseProgress {
  return {
    exerciseId,
    currentBpm,
    bestBpm: null,
    phase: "consolidation",
    passStreak: 0,
    failStreak: 0,
    mastered: false,
    takes: 5,
    lastDateIso: null,
  };
}

function report() {
  return buildSessionReport({
    blocks: session.blocks,
    timings: [
      { blockIndex: 0, startedAt: start, endedAt: start + 3 * min },
      { blockIndex: 1, startedAt: start + 3 * min, endedAt: start + 11 * min },
      { blockIndex: 3, startedAt: start + 11 * min, endedAt: start + 11 * min + 5000 },
    ],
    startedIso: new Date(start).toISOString(),
    endedIso: new Date(start + 12 * min).toISOString(),
    completed: true,
    takes: [
      take("autre-jour", -60 * 24, 90, 99),
      take(warmup.exerciseId!, 1, 60, 92),
      take(warmup.exerciseId!, 2, 65, 88),
      take(groove.exerciseId!, 5, 75, 60, -25),
      take(groove.exerciseId!, 8, 75, 70, -20),
    ],
    exercises: catalog,
    startBpmById: { [warmup.exerciseId!]: 60, [groove.exerciseId!]: 75 },
    progressById: { [warmup.exerciseId!]: progress(warmup.exerciseId!, 70), [groove.exerciseId!]: progress(groove.exerciseId!, 75) },
  });
}

describe("buildSessionReport", () => {
  it("ne garde que les prises de la séance et les regroupe par exercice", () => {
    const r = report();
    expect(r.totalTakes).toBe(4);
    const w = r.exercises.find((e) => e.exerciseId === warmup.exerciseId)!;
    expect([w.takes, w.bpmMin, w.bpmMax, w.bestScore, w.meanScore, w.lastScore]).toEqual([2, 60, 65, 92, 90, 88]);
    expect([w.startBpm, w.nextBpm]).toEqual([60, 70]);
    expect(w.advice).toContain("70 BPM");
  });

  it("mesure le temps passé par bloc et ignore les passages éclair", () => {
    const r = report();
    expect(r.blocks.map((b) => b.actualMinutes)).toEqual([3, 8, 0, 0]);
    expect(r.blocks.map((b) => b.played)).toEqual([true, true, false, false]);
    expect(r.actualMinutes).toBe(11);
  });

  it("signale l'exercice qui pousse, le bloc oublié et le répertoire sauté", () => {
    const r = report();
    const g = r.exercises.find((e) => e.exerciseId === groove.exerciseId)!;
    expect(g.advice).toContain("tu pousses");
    expect(r.nextSession.some((t) => t.includes(`Priorité`) && t.includes(g.title))).toBe(true);
    expect(r.nextSession.some((t) => t.includes(fill.label) || t.includes("pas joué"))).toBe(true);
    expect(r.nextSession.some((t) => t.includes("répertoire"))).toBe(true);
  });

  it("compte comme joué un bloc court qui a des prises", () => {
    const r = buildSessionReport({
      blocks: session.blocks,
      timings: [{ blockIndex: 0, startedAt: start, endedAt: start + 5000 }],
      startedIso: new Date(start).toISOString(),
      endedIso: new Date(start + 6000).toISOString(),
      completed: false,
      takes: [{ ...take(warmup.exerciseId!, 0, 60, 90), dateIso: new Date(start + 3000).toISOString() }],
      exercises: catalog,
      startBpmById: {},
      progressById: {},
    });
    expect(r.blocks[0].played).toBe(true);
    expect(r.nextSession.join(" ")).not.toContain("échauffement");
  });

  it("produit un texte lisible à copier", () => {
    const text = sessionReportToText(report());
    expect(text).toContain("Pour la prochaine séance");
    expect(text).toContain("60 à 65 BPM");
  });
});
