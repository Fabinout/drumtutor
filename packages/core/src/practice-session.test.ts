import { describe, expect, it } from "vitest";
import { buildCatalog } from "./templates.ts";
import { buildPracticeSession, dayNumber, parsePlannedPractice, pickExercise } from "./practice-session.ts";
import type { ExerciseProgress } from "./progression.ts";

const catalog = buildCatalog();

function progress(exerciseId: string, patch: Partial<ExerciseProgress>): ExerciseProgress {
  return {
    exerciseId,
    currentBpm: 80,
    bestBpm: null,
    phase: "discovery",
    passStreak: 0,
    failStreak: 0,
    mastered: false,
    takes: 3,
    lastDateIso: "2026-12-01T18:00:00Z",
    ...patch,
  };
}

describe("buildPracticeSession", () => {
  it("enchaîne échauffement, groove, breaks et répertoire sur 20 minutes", () => {
    const s = buildPracticeSession({ exercises: catalog, progressById: {}, minutes: 20, date: new Date(2026, 11, 31) });
    expect(s.blocks.map((b) => b.kind)).toEqual(["warmup", "groove", "fill", "song"]);
    expect(s.blocks.map((b) => b.minutes)).toEqual([3, 7, 5, 5]);
    const byId = new Map(catalog.map((ex) => [ex.id, ex]));
    expect(byId.get(s.blocks[0].exerciseId!)?.category).toBe("rudiment");
    expect(byId.get(s.blocks[1].exerciseId!)?.category).toBe("groove");
    expect(byId.get(s.blocks[2].exerciseId!)?.category).toBe("fill");
  });

  it("dure 15 minutes en format court", () => {
    const s = buildPracticeSession({ exercises: catalog, progressById: {}, minutes: 15, date: new Date(2026, 11, 31) });
    expect(s.blocks.reduce((sum, b) => sum + b.minutes, 0)).toBe(15);
  });

  it("change la façon de travailler le groove d'un jour à l'autre", () => {
    const variants = [0, 1, 2].map(
      (d) => buildPracticeSession({ exercises: catalog, progressById: {}, minutes: 20, date: new Date(2026, 11, 29 + d) }).blocks[1].variant,
    );
    expect(new Set(variants).size).toBe(3);
  });

  it("propose le dernier morceau ouvert", () => {
    const song = { path: "r/ramones/blitz.gpx", title: "Blitzkrieg Bop", artist: "Ramones" };
    const s = buildPracticeSession({ exercises: catalog, progressById: {}, minutes: 20, date: new Date(), recentSongs: [song] });
    expect(s.blocks[3].song).toEqual(song);
  });
});

describe("pickExercise", () => {
  const grooves = catalog.filter((ex) => ex.category === "groove");

  it("reprend l'exercice en cours le moins récemment travaillé", () => {
    const [a, b] = grooves;
    const picked = pickExercise(grooves, {
      [a.id]: progress(a.id, { lastDateIso: "2026-12-30T18:00:00Z" }),
      [b.id]: progress(b.id, { lastDateIso: "2026-12-20T18:00:00Z" }),
    });
    expect(picked?.id).toBe(b.id);
  });

  it("passe au plus facile des exercices jamais commencés quand le reste est maîtrisé", () => {
    const first = grooves[0];
    const picked = pickExercise(grooves, { [first.id]: progress(first.id, { mastered: true }) });
    expect(picked?.id).not.toBe(first.id);
    expect(picked?.level).toBe(Math.min(...grooves.filter((g) => g.id !== first.id).map((g) => g.level)));
  });
});

describe("dayNumber", () => {
  it("avance d'un par jour", () => {
    expect(dayNumber(new Date(2026, 11, 31, 23, 0)) - dayNumber(new Date(2026, 11, 30, 1, 0))).toBe(1);
  });
});

describe("parsePlannedPractice", () => {
  const known = new Set(catalog.map((ex) => ex.id));
  const valid = {
    title: "Placement lent",
    notes: ["Frappe franchement"],
    session: {
      blocks: [
        { kind: "calibration", label: "Calibration", minutes: 1, goal: "Mesurer la latence" },
        { kind: "warmup", label: "Noires", minutes: 2, goal: "Zéro avance", exerciseId: "time-noires-hk", bpm: 60, tip: "Compte à voix haute" },
        { kind: "song", label: "Répertoire", minutes: 5, goal: "Un morceau" },
      ],
    },
  };

  it("accepte un programme valide et calcule sa durée", () => {
    const r = parsePlannedPractice(valid, known);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.session.minutes).toBe(8);
    expect(r.value.session.blocks[1]).toMatchObject({ bpm: 60, tip: "Compte à voix haute" });
    expect(r.value.usedIso).toBeNull();
  });

  it("refuse un exercice inconnu ou un tempo absurde", () => {
    const bad = structuredClone(valid);
    bad.session.blocks[1].exerciseId = "inconnu";
    bad.session.blocks[1].bpm = 900;
    const r = parsePlannedPractice(bad, known);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors.join(" ")).toContain("exerciseId inconnu");
    expect(r.errors.join(" ")).toContain("bpm");
  });
});
