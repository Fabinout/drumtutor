import { describe, expect, it } from "vitest";
import * as alphaTab from "@coderline/alphatab";
import { exerciseTex, parseSticking, validateDrumBody } from "./exercise.ts";
import type { Exercise, ExerciseCategory } from "./exercise.ts";
import { buildCatalog } from "./templates.ts";
import { padForScoreNote } from "./kit.ts";
import { KICK_PATTERNS } from "./templates.ts";
import { drumTex, TEX_ARTICULATIONS } from "./alphatex.ts";

const GROOVE = "(K H).8 H.8 (S H).8 H.8 (K H).8 (K H).8 (S H).8 HO.8 |";

describe("validateDrumBody", () => {
  it("accepte une mesure valide", () => {
    const result = validateDrumBody(GROOVE);
    expect(result).toEqual({ ok: true, errors: [], bars: 1 });
  });

  it("accepte plusieurs mesures", () => {
    const result = validateDrumBody(`${GROOVE} ${GROOVE}`);
    expect(result.ok).toBe(true);
    expect(result.bars).toBe(2);
  });

  it("refuse une mesure trop courte", () => {
    const result = validateDrumBody("K.4 K.4 K.4 |");
    expect(result.ok).toBe(false);
    expect(result.errors).toContain("mesure 1 : 3 temps au lieu de 4");
  });

  it("refuse une mesure trop longue", () => {
    const result = validateDrumBody("K.4 K.4 K.4 K.4 K.4 |");
    expect(result.ok).toBe(false);
    expect(result.errors).toContain("mesure 1 : 5 temps au lieu de 4");
  });

  it("signale le numéro de la mesure fautive", () => {
    const result = validateDrumBody("K.4 K.4 K.4 K.4 | K.8 K.8 K.8 |");
    expect(result.ok).toBe(false);
    expect(result.errors).toEqual(["mesure 2 : 1.5 temps au lieu de 4"]);
  });

  it("tient compte des silences dans la durée", () => {
    const ok = validateDrumBody("r.8 K.8 r.4 K.4 K.8 r.8 |");
    expect(ok.ok).toBe(true);
    const tooShort = validateDrumBody("r.8 K.8 r.4 K.8 |");
    expect(tooShort.ok).toBe(false);
    expect(tooShort.errors).toContain("mesure 1 : 2.5 temps au lieu de 4");
  });

  it("refuse une note qui ne correspond à aucun pad du TD-4", () => {
    // Articulation personnalisée (note MIDI 60) : le parseur alphaTab l'accepte,
    // mais aucun pad du TD-4 ne joue cette note.
    const result = validateDrumBody("\\articulation X 60 X.4 K.4 K.4 K.4 |");
    expect(result.ok).toBe(false);
    expect(result.errors.join(" ")).toContain("pad inconnu");
  });

  it("refuse un alphaTex invalide", () => {
    const result = validateDrumBody("(K H.4 K.4 K.4 |");
    expect(result.ok).toBe(false);
    expect(result.errors.length).toBeGreaterThan(0);
    expect(result.bars).toBe(0);
  });

  it("refuse un corps vide", () => {
    const result = validateDrumBody("   ");
    expect(result.ok).toBe(false);
    expect(result.bars).toBe(0);
  });

  it("accepte un paramètre beatsPerBar différent de 4", () => {
    expect(validateDrumBody("K.4 K.4 K.4 |", 3).ok).toBe(true);
    expect(validateDrumBody("K.4 K.4 K.4 |", 3).bars).toBe(1);
  });
});

describe("exerciseTex", () => {
  const ex: Exercise = {
    id: "test-groove",
    title: "Groove de test",
    category: "groove",
    level: 1,
    focus: "Consigne",
    body: GROOVE,
    tempo: { start: 80, target: 160, stepUp: 5, stepDown: 5 },
    pass: { minScore: 85, consecutive: 2 },
    tags: ["test"],
  };

  it("utilise le tempo de départ par défaut", () => {
    const tex = exerciseTex(ex);
    const score = alphaTab.importer.ScoreLoader.loadAlphaTex(tex);
    expect(score.tempo).toBe(80);
    expect(score.title).toBe("Groove de test");
  });

  it("accepte un tempo explicite", () => {
    const tex = exerciseTex(ex, 120);
    const score = alphaTab.importer.ScoreLoader.loadAlphaTex(tex);
    expect(score.tempo).toBe(120);
  });
});

const CATEGORIES: ExerciseCategory[] = ["groove", "fill", "rudiment", "reading", "endurance"];

function snareCount(body: string): number {
  const score = alphaTab.importer.ScoreLoader.loadAlphaTex(drumTex({ tempo: 100, body }));
  const track = score.tracks[0];
  let count = 0;
  for (const bar of track.staves[0].bars) {
    for (const beat of bar.voices[0].beats) {
      for (const note of beat.notes) {
        const midi = track.percussionArticulations[note.percussionArticulation].outputMidiNumber;
        if (padForScoreNote(midi)?.pad === "snare") count++;
      }
    }
  }
  return count;
}

describe("buildCatalog", () => {
  const catalog = buildCatalog();

  it("contient au moins 30 exercices aux ids uniques et lisibles", () => {
    expect(catalog.length).toBeGreaterThanOrEqual(30);
    const ids = catalog.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z0-9][a-z0-9-]*$/);
  });

  it("couvre les 5 catégories et les niveaux 1 à 5", () => {
    const categories = new Set(catalog.map((e) => e.category));
    for (const category of CATEGORIES) expect(categories.has(category)).toBe(true);
    const levels = new Set(catalog.map((e) => e.level));
    for (const level of [1, 2, 3, 4, 5]) expect(levels.has(level)).toBe(true);
  });

  it("n'utilise que des articulations connues du TD-4", () => {
    const known = new Set<number>(Object.values(TEX_ARTICULATIONS));
    for (const midi of known) expect(padForScoreNote(midi)).toBeDefined();
  });

  it("a des corps valides, des tempos réalistes et des consignes en français", () => {
    for (const ex of catalog) {
      const validation = validateDrumBody(ex.body);
      expect(validation.ok, `${ex.id} : ${validation.errors.join(" ; ")}`).toBe(true);
      expect(validation.bars).toBeGreaterThan(0);
      expect(ex.title.length).toBeGreaterThan(0);
      expect(ex.focus.length).toBeGreaterThan(10);
      expect(ex.tags.length).toBeGreaterThan(0);
      expect(ex.level).toBeGreaterThanOrEqual(1);
      expect(ex.level).toBeLessThanOrEqual(5);
      expect(ex.tempo.start).toBeGreaterThan(0);
      expect(ex.tempo.target).toBeGreaterThanOrEqual(ex.tempo.start);
      expect(ex.tempo.stepUp).toBeGreaterThan(0);
      expect(ex.tempo.stepDown).toBeGreaterThan(0);
      expect(ex.pass.minScore).toBeGreaterThan(0);
      expect(ex.pass.consecutive).toBeGreaterThan(0);
    }
  });

  it("respecte les plages de tempo par catégorie", () => {
    for (const ex of catalog) {
      if (ex.category === "groove") {
        expect(ex.tempo.start, ex.id).toBeGreaterThanOrEqual(70);
        expect(ex.tempo.start, ex.id).toBeLessThanOrEqual(110);
        expect(ex.tempo.target, ex.id).toBeGreaterThanOrEqual(140);
        expect(ex.tempo.target, ex.id).toBeLessThanOrEqual(200);
      } else if (ex.category === "rudiment") {
        expect(ex.tempo.start, ex.id).toBe(60);
        expect(ex.tempo.target, ex.id).toBe(120);
      } else if (ex.category === "reading") {
        expect(ex.tempo.start, ex.id).toBe(60);
        expect(ex.tempo.target, ex.id).toBeGreaterThanOrEqual(100);
        expect(ex.tempo.target, ex.id).toBeLessThanOrEqual(120);
        expect(ex.pass.minScore, ex.id).toBe(80);
      } else if (ex.category === "endurance") {
        expect(ex.tempo.start, ex.id).toBe(150);
        expect(ex.tempo.target, ex.id).toBeGreaterThanOrEqual(160);
        expect(ex.tempo.target, ex.id).toBeLessThanOrEqual(200);
      }
    }
  });

  it("a des doigtés cohérents avec les notes de caisse claire", () => {
    for (const ex of catalog) {
      if (ex.sticking === undefined) continue;
      expect(parseSticking(ex.sticking).length, ex.id).toBe(snareCount(ex.body));
    }
  });

  it("inclut les quatre grooves punk « ia » avec leur tempo de départ à 60 %", () => {
    for (const [index, target] of [150, 160, 145, 172].entries()) {
      const id = `ia-punk-${index + 1}`;
      const ex = catalog.find((e) => e.id === id);
      expect(ex, id).toBeDefined();
      expect(ex!.category).toBe("groove");
      expect(ex!.tempo.start).toBe(Math.round(target * 0.6));
      expect(ex!.tempo.target).toBe(target);
      expect(ex!.tempo.stepUp).toBe(4);
      expect(ex!.tempo.stepDown).toBe(6);
      expect(ex!.pass).toEqual({ minScore: 85, consecutive: 2 });
      expect(ex!.tags).toEqual(["ia", "punk"]);
    }
  });

  it("est déterministe (même catalogue à chaque appel)", () => {
    expect(buildCatalog()).toEqual(catalog);
  });
});

describe("KICK_PATTERNS", () => {
  it("propose au moins 6 motifs de 8 croches avec un libellé", () => {
    const entries = Object.entries(KICK_PATTERNS);
    expect(entries.length).toBeGreaterThanOrEqual(6);
    for (const [name, motif] of entries) {
      expect(motif.pattern, name).toHaveLength(8);
      expect(motif.pattern.some(Boolean), name).toBe(true);
      expect(motif.label.length, name).toBeGreaterThan(0);
    }
    // Motif punk : positions 0, 3 et 4 (1, 2& et 3).
    expect(KICK_PATTERNS["punk"]?.pattern).toEqual([
      true, false, false, true, true, false, false, false,
    ]);
  });
});

describe("parseSticking", () => {
  it("décode mains et accents", () => {
    expect(parseSticking(">D G  D >G")).toEqual([
      { hand: "D", accent: true },
      { hand: "G", accent: false },
      { hand: "D", accent: false },
      { hand: "G", accent: true },
    ]);
  });
  it("refuse un jeton invalide", () => {
    expect(() => parseSticking("D X")).toThrow(/Doigté invalide/);
  });
});

describe("validateDrumBody : jouabilité", () => {
  it("refuse ride et cloche au même instant (une seule main)", () => {
    const v = validateDrumBody("(K R RB).8 R.8 (S R).8 R.8 (K R).8 R.8 (S R).8 R.8 |");
    expect(v.ok).toBe(false);
    expect(v.errors.join(" ")).toMatch(/mesure 1, coup 1 : ride/);
  });
  it("refuse trois notes pour les mains", () => {
    const v = validateDrumBody("(S H C).4 H.4 (S H).4 H.4 |");
    expect(v.ok).toBe(false);
    expect(v.errors.join(" ")).toMatch(/3 notes pour les mains/);
  });
  it("accepte grosse caisse + pédale de charleston + 2 mains", () => {
    expect(validateDrumBody("(K HP S C).4 H.4 (S H).4 H.4 |").ok).toBe(true);
  });
});
