import { describe, expect, it } from "vitest";
import type { ExpectedNote } from "./exercise-notes.ts";
import type { Articulation, PadId } from "./kit.ts";
import {
  DEFAULT_WINDOWS,
  computeStats,
  matchHits,
  type PlayedHit,
} from "./scoring.ts";

const DEFAULT_ARTICULATION: Record<PadId, Articulation> = {
  kick: "hit",
  snare: "hit",
  hihat: "closed",
  tom1: "hit",
  tom2: "hit",
  tom3: "hit",
  crash: "hit",
  ride: "hit",
};

let counter = 0;

function note(
  pad: PadId,
  timeMs: number,
  overrides: Partial<ExpectedNote> = {},
): ExpectedNote {
  counter++;
  return {
    id: `test:${counter}`,
    timeMs,
    pad,
    articulation: DEFAULT_ARTICULATION[pad],
    midi: 36,
    bar: 0,
    beat: 0,
    sixteenth: 0,
    loop: 0,
    ...overrides,
  };
}

function hit(
  pad: PadId,
  timeMs: number,
  overrides: Partial<PlayedHit> = {},
): PlayedHit {
  return {
    timeMs,
    pad,
    articulation: DEFAULT_ARTICULATION[pad],
    velocity: 100,
    ...overrides,
  };
}

describe("matchHits", () => {
  it("valide un jeu parfait", () => {
    const expected = [
      note("kick", 0),
      note("hihat", 0),
      note("snare", 500),
      note("hihat", 500),
      note("kick", 1000),
      note("hihat", 1000),
    ];
    const hits = expected.map((n) => hit(n.pad, n.timeMs, { articulation: n.articulation }));
    const result = matchHits(expected, hits);

    expect(result.extras).toEqual([]);
    expect(result.notes).toHaveLength(expected.length);
    result.notes.forEach((r, i) => {
      expect(r.note).toBe(expected[i]);
      expect(r.status).toBe("perfect");
      expect(r.deltaMs).toBe(0);
      expect(r.articulationOk).toBe(true);
      expect(r.hit).toBeDefined();
    });
    // Ordre des notes conservé = ordre de expected.
    expect(result.notes.map((r) => r.note)).toEqual(expected);
  });

  it("classe aux bornes 15 / 35 / 90 ms", () => {
    const cases: [number, string][] = [
      [15, "perfect"],
      [-15, "perfect"],
      [35, "good"],
      [-35, "good"],
      [90, "ok"],
      [-90, "ok"],
    ];
    for (const [delta, status] of cases) {
      const expected = [note("snare", 1000)];
      const result = matchHits(expected, [hit("snare", 1000 + delta)]);
      expect(result.notes[0].status).toBe(status);
      expect(result.notes[0].deltaMs).toBe(delta);
      expect(result.extras).toHaveLength(0);
    }
    // Au-delà de 90 ms : note ratée, jouée hors tolérance (pas un coup en trop).
    // (une grosse caisse plus loin garde le coup dans la durée de l'exercice)
    const missed = matchHits(
      [note("snare", 1000), note("kick", 3000)],
      [hit("snare", 1091), hit("kick", 3000)],
    );
    expect(missed.notes[0].status).toBe("miss");
    expect(missed.notes[0].hit).toBeUndefined();
    expect(missed.notes[0].deltaMs).toBeUndefined();
    expect(missed.notes[0].offWindowMs).toBe(91);
    expect(missed.extras).toEqual([]);
  });

  it("sépare l'appariement par pad : mauvais pad = miss + extra", () => {
    const expected = [note("snare", 500)];
    const result = matchHits(expected, [hit("kick", 500)]);
    expect(result.notes[0].status).toBe("miss");
    expect(result.extras).toHaveLength(1);
    expect(result.extras[0].pad).toBe("kick");
  });

  it("compte un coup en trop sur le même pad", () => {
    const expected = [note("snare", 500), note("snare", 2500)];
    const result = matchHits(expected, [hit("snare", 500), hit("snare", 1500), hit("snare", 2500)]);
    expect(result.notes[0].status).toBe("perfect");
    expect(result.extras).toEqual([hit("snare", 1500)]);
  });

  it("choisit l'appariement optimal quand un glouton se tromperait", () => {
    // Deux notes rapprochées (fenêtre réduite à 0,4 × 40 = 16 ms), un seul coup
    // à 30 ms : hors de la fenêtre de la 1re note, proche de la 2e.
    const expected = [note("snare", 0), note("snare", 40)];
    const result = matchHits(expected, [hit("snare", 30)]);
    expect(result.notes[0].status).toBe("miss");
    expect(result.notes[1].status).toBe("perfect");
    expect(result.notes[1].deltaMs).toBe(-10);
    expect(result.notes[1].hit).toEqual(hit("snare", 30));
    expect(result.extras).toHaveLength(0);
  });

  it("apparie le coup le plus proche quand plusieurs coups tombent sur une note", () => {
    const expected = [note("snare", 1000)];
    const result = matchHits(expected, [hit("snare", 1025), hit("snare", 1012)]);
    expect(result.notes[0].hit).toEqual(hit("snare", 1012));
    expect(result.notes[0].deltaMs).toBe(12);
    expect(result.notes[0].status).toBe("perfect");
    expect(result.extras).toEqual([hit("snare", 1025)]);
  });

  it("ne signale une erreur d'articulation que sur les pads concernés", () => {
    // Charleston ouverte attendue, jouée fermée : appariée, articulation fausse.
    const hihat = matchHits(
      [note("hihat", 500, { articulation: "open" })],
      [hit("hihat", 505, { articulation: "closed" })],
    );
    expect(hihat.notes[0].status).toBe("perfect");
    expect(hihat.notes[0].hit).toBeDefined();
    expect(hihat.notes[0].articulationOk).toBe(false);
    expect(hihat.extras).toEqual([]);

    // Charleston fermée jouée fermée : articulation correcte.
    const hihatOk = matchHits(
      [note("hihat", 500, { articulation: "closed" })],
      [hit("hihat", 500, { articulation: "closed" })],
    );
    expect(hihatOk.notes[0].articulationOk).toBe(true);

    // Caisse claire : cercle joué peau -> appariée, articulation fausse.
    const snare = matchHits(
      [note("snare", 500, { articulation: "rim" })],
      [hit("snare", 500, { articulation: "hit" })],
    );
    expect(snare.notes[0].status).toBe("perfect");
    expect(snare.notes[0].articulationOk).toBe(false);

    // Ride : cloche jouée peau -> appariée, articulation fausse.
    const ride = matchHits(
      [note("ride", 500, { articulation: "bell" })],
      [hit("ride", 500, { articulation: "hit" })],
    );
    expect(ride.notes[0].status).toBe("perfect");
    expect(ride.notes[0].articulationOk).toBe(false);

    // Autres pads : l'articulation n'est pas pénalisée.
    const crash = matchHits(
      [note("crash", 500, { articulation: "hit" })],
      [hit("crash", 500, { articulation: "edge" })],
    );
    expect(crash.notes[0].status).toBe("perfect");
    expect(crash.notes[0].articulationOk).toBe(true);
  });

  it("réduit la fenêtre selon maxGapFraction pour des doubles croches rapides", () => {
    // Doubles croches à 120 BPM : écart 125 ms, fenêtre = min(70, 0,4 × 125) = 50 ms.
    const expected = [
      note("snare", 0),
      note("snare", 125),
      note("snare", 250),
      note("snare", 375),
    ];
    // +50 ms : accepté (limite), statut ok.
    const within = matchHits(expected, [
      hit("snare", 0),
      hit("snare", 175),
      hit("snare", 250),
      hit("snare", 375),
    ]);
    expect(within.notes[1].status).toBe("ok");
    expect(within.notes[1].deltaMs).toBe(50);
    expect(within.extras).toHaveLength(0);

    // +55 ms : au-delà de la fenêtre réduite (50) malgré okMs = 90 -> raté, joué hors tolérance.
    const outside = matchHits(expected, [
      hit("snare", 0),
      hit("snare", 180),
      hit("snare", 250),
      hit("snare", 375),
    ]);
    expect(outside.notes[1].status).toBe("miss");
    expect(outside.notes[1].hit).toBeUndefined();
    expect(outside.notes[1].offWindowMs).toBe(55);
    expect(outside.extras).toEqual([]);
  });

  it("une note seule sur son pad garde la fenêtre okMs", () => {
    const result = matchHits([note("snare", 1000)], [hit("snare", 1070)]);
    expect(result.notes[0].status).toBe("ok");
    expect(result.extras).toHaveLength(0);
  });

  it("accepte des fenêtres personnalisées", () => {
    const result = matchHits(
      [note("snare", 1000)],
      [hit("snare", 1020)],
      { ...DEFAULT_WINDOWS, perfectMs: 20, goodMs: 40, okMs: 60 },
    );
    expect(result.notes[0].status).toBe("perfect");
  });
});

describe("computeStats", () => {
  it("calcule biais et régularité", () => {
    const expected = [0, 1000, 2000, 3000].map((t) => note("snare", t));
    const hits = [10, 20, 30, 40].map((d, i) => hit("snare", i * 1000 + d));
    const stats = computeStats(matchHits(expected, hits));

    expect(stats.total).toBe(4);
    expect(stats.hit).toBe(4);
    // 10 -> perfect, 20 et 30 -> good, 40 -> ok.
    expect(stats.perfect).toBe(1);
    expect(stats.good).toBe(2);
    expect(stats.ok).toBe(1);
    expect(stats.miss).toBe(0);
    expect(stats.hitRate).toBe(1);
    expect(stats.meanOffsetMs).toBeCloseTo(25, 9);
    // Écart-type population de [10, 20, 30, 40] = sqrt(125).
    expect(stats.stdMs).toBeCloseTo(Math.sqrt(125), 9);
    // Poids : 1 + 0,85 + 0,85 + 0,5 = 3,2 -> 80.
    expect(stats.score).toBe(80);
    expect(stats.extras).toBe(0);
  });

  it("détecte une dérive positive quand le joueur ralentit", () => {
    const expected = [0, 1, 2, 3].map((bar) =>
      note("snare", bar * 1000, { bar }),
    );
    const deltas = [0, 10, 20, 30];
    const hits = deltas.map((d, i) => hit("snare", i * 1000 + d));
    const stats = computeStats(matchHits(expected, hits));
    expect(stats.driftMsPerBar).toBeCloseTo(10, 9);

    // Dérive négative si le joueur accélère.
    const accelHits = [30, 20, 10, 0].map((d, i) => hit("snare", i * 1000 + d));
    const accelStats = computeStats(matchHits(expected, accelHits));
    expect(accelStats.driftMsPerBar).toBeCloseTo(-10, 9);
  });

  it("renvoie une dérive nulle avec une seule mesure jouée", () => {
    const expected = [note("snare", 0, { bar: 0 }), note("snare", 500, { bar: 0 })];
    const stats = computeStats(
      matchHits(expected, [hit("snare", 10), hit("snare", 520)]),
    );
    expect(stats.driftMsPerBar).toBeNull();

    // Deux notes sur deux mesures mais une seule jouée : toujours null.
    const expected2 = [
      note("snare", 0, { bar: 0 }),
      note("snare", 2000, { bar: 1 }),
    ];
    const stats2 = computeStats(matchHits(expected2, [hit("snare", 10)]));
    expect(stats2.driftMsPerBar).toBeNull();
  });

  it("calcule la dérive en tenant compte des répétitions", () => {
    // 2 mesures par répétition : les mesures absolues sont 0, 1, 2, 3.
    const expected = [
      note("snare", 0, { bar: 0, loop: 0 }),
      note("snare", 1000, { bar: 1, loop: 0 }),
      note("snare", 2000, { bar: 0, loop: 1 }),
      note("snare", 3000, { bar: 1, loop: 1 }),
    ];
    const deltas = [0, 10, 20, 30];
    const hits = deltas.map((d, i) => hit("snare", i * 1000 + d));
    const stats = computeStats(matchHits(expected, hits));
    expect(stats.driftMsPerBar).toBeCloseTo(10, 9);
  });

  it("regroupe les statistiques par position de double croche", () => {
    const expected = [
      note("snare", 0, { sixteenth: 0 }),
      note("snare", 250, { sixteenth: 2 }),
      note("snare", 500, { sixteenth: 0 }),
      note("snare", 750, { sixteenth: 2 }),
    ];
    const hits = [
      hit("snare", 10), // 0 / +10
      hit("snare", 280), // 2 / +30
      hit("snare", 520), // 0 / +20
      hit("snare", 770), // 2 / +40
    ];
    const stats = computeStats(matchHits(expected, hits));
    expect(stats.perSixteenth).toHaveLength(4);
    expect(stats.perSixteenth.map((s) => s.sixteenth)).toEqual([0, 1, 2, 3]);

    const pos0 = stats.perSixteenth[0];
    expect(pos0.count).toBe(2);
    expect(pos0.meanOffsetMs).toBeCloseTo(15, 9);
    expect(pos0.stdMs).toBeCloseTo(5, 9);

    const pos2 = stats.perSixteenth[2];
    expect(pos2.count).toBe(2);
    expect(pos2.meanOffsetMs).toBeCloseTo(25, 9);
    expect(pos2.stdMs).toBeCloseTo(5, 9);

    expect(stats.perSixteenth[1]).toEqual({
      sixteenth: 1,
      count: 0,
      meanOffsetMs: null,
      stdMs: null,
    });
    expect(stats.perSixteenth[3]).toEqual({
      sixteenth: 3,
      count: 0,
      meanOffsetMs: null,
      stdMs: null,
    });
  });

  it("calcule le score avec les coups en trop et les ratés", () => {
    // 4 notes : perfect, good, ok, miss -> poids 1 + 0,85 + 0,5 + 0 = 2,35.
    // 2 coups en trop : pénalité 0,5 × 2 / 4 = 0,25.
    // score = 100 × (2,35 / 4 − 0,25) = 33,75 -> 34.
    const expected = [
      note("snare", 0),
      note("snare", 1000),
      note("snare", 2000),
      note("snare", 3000),
    ];
    const hits = [
      hit("snare", 0), // perfect
      hit("snare", 1025), // good
      hit("snare", 2050), // ok
      // note à 3000 ratée
      hit("kick", 500), // en trop (pad absent)
      hit("kick", 1500), // en trop
    ];
    const stats = computeStats(matchHits(expected, hits));
    expect(stats.total).toBe(4);
    expect(stats.perfect).toBe(1);
    expect(stats.good).toBe(1);
    expect(stats.ok).toBe(1);
    expect(stats.miss).toBe(1);
    expect(stats.hit).toBe(3);
    expect(stats.extras).toBe(2);
    expect(stats.hitRate).toBeCloseTo(0.75, 9);
    expect(stats.score).toBe(34);
    expect(stats.meanOffsetMs).toBeCloseTo((0 + 25 + 50) / 3, 9);
    expect(stats.meanOffsetMs).not.toBeNull();
    expect((stats.stdMs ?? 0) > 0).toBe(true);
  });

  it("ne descend jamais sous 0 et gère une prise vide", () => {
    const expected = [note("snare", 0), note("snare", 1000)];
    const manyExtras = Array.from({ length: 10 }, (_, i) => hit("kick", i * 100));
    const stats = computeStats(matchHits(expected, manyExtras));
    expect(stats.score).toBe(0);
    expect(stats.miss).toBe(2);
    expect(stats.extras).toBe(10);
    expect(stats.meanOffsetMs).toBeNull();
    expect(stats.stdMs).toBeNull();
    expect(stats.driftMsPerBar).toBeNull();

    const empty = computeStats(matchHits([], []));
    expect(empty.total).toBe(0);
    expect(empty.score).toBe(0);
    expect(empty.hitRate).toBe(0);
    expect(empty.meanOffsetMs).toBeNull();
    expect(empty.stdMs).toBeNull();
    expect(empty.driftMsPerBar).toBeNull();
    expect(empty.perPad).toEqual({});
    expect(empty.perSixteenth).toHaveLength(4);
    expect(empty.perSixteenth.every((s) => s.count === 0 && s.meanOffsetMs === null)).toBe(true);
  });

  it("calcule les statistiques par pad et la régularité de vélocité", () => {
    const expected = [
      note("kick", 0),
      note("kick", 500),
      note("kick", 1000),
      note("hihat", 0),
      note("hihat", 500),
    ];
    const hits = [
      hit("kick", 10, { velocity: 100 }),
      hit("kick", 520, { velocity: 120 }),
      // kick à 1000 raté
      hit("hihat", 0, { velocity: 80 }),
      hit("hihat", 500, { velocity: 80, articulation: "open" }),
    ];
    const stats = computeStats(matchHits(expected, hits));

    const kick = stats.perPad.kick;
    expect(kick).toBeDefined();
    expect(kick?.total).toBe(3);
    expect(kick?.hit).toBe(2);
    expect(kick?.meanOffsetMs).toBeCloseTo(15, 9);
    expect(kick?.stdMs).toBeCloseTo(5, 9); // deltas 10 et 20
    expect(kick?.meanVelocity).toBeCloseTo(110, 9);
    expect(kick?.velocityCv).toBeCloseTo(10 / 110, 9);

    const hihat = stats.perPad.hihat;
    expect(hihat?.total).toBe(2);
    expect(hihat?.hit).toBe(2);
    expect(hihat?.meanOffsetMs).toBeCloseTo(0, 9);
    expect(hihat?.stdMs).toBeCloseTo(0, 9);
    expect(hihat?.meanVelocity).toBeCloseTo(80, 9);
    expect(hihat?.velocityCv).toBeCloseTo(0, 9);

    expect(stats.perPad.snare).toBeUndefined();
    // Un coup de charleston ouvert au lieu de fermé.
    expect(stats.articulationErrors).toBe(1);
  });
});

describe("matchHits : notes simultanées", () => {
  it("valide charleston main + pied joués ensemble (la pédale est un groupe à part)", () => {
    const expected = [
      note("hihat", 0),
      note("hihat", 0, { articulation: "pedal", midi: 44 }),
      note("hihat", 250),
      note("hihat", 500),
      note("hihat", 500, { articulation: "pedal", midi: 44 }),
    ];
    const hits = [
      hit("hihat", 8),
      hit("hihat", 5, { articulation: "pedal" }),
      hit("hihat", 255),
      hit("hihat", 490),
      hit("hihat", 512, { articulation: "pedal" }),
    ];
    const r = matchHits(expected, hits);
    expect(r.extras).toHaveLength(0);
    expect(r.notes.map((n) => n.status)).toEqual(["perfect", "perfect", "perfect", "perfect", "perfect"]);
    expect(r.notes.every((n) => n.articulationOk)).toBe(true);
  });

  it("garde une fenêtre normale quand deux notes du même pad sont à la même position", () => {
    // doublon (ex. fichier GP avec deux voix) : la fenêtre se calcule sur la note voisine distincte
    const expected = [note("snare", 0), note("snare", 0), note("snare", 500)];
    const r = matchHits(expected, [hit("snare", 30), hit("snare", 510)]);
    expect(r.notes[0].status === "good" || r.notes[1].status === "good").toBe(true);
    expect(r.notes[2].status).toBe("perfect");
  });
});

describe("coups hors de l'exercice", () => {
  it("ne compte pas en trop le « 1 » joué après la dernière mesure", () => {
    // Prise réelle (100 BPM) : dernière charleston à 9300 ms, puis grosse caisse
    // et charleston sur le 1 suivant (≈ 9500) et une charleston de plus.
    const expected = [note("kick", 8400), note("hihat", 9000), note("hihat", 9300)];
    const hits = [
      hit("kick", 8390),
      hit("hihat", 9005),
      hit("hihat", 9290),
      hit("hihat", 9494),
      hit("kick", 9498),
      hit("hihat", 9783),
    ];
    const result = matchHits(expected, hits);
    expect(result.extras).toEqual([]);
    expect(result.outside.map((h) => h.timeMs)).toEqual([9494, 9498, 9783]);
    expect(computeStats(result).extras).toBe(0);
  });

  it("garde en trop un coup non apparié pendant l'exercice et ignore l'anticipation", () => {
    const expected = [note("snare", 1000), note("snare", 2000)];
    const result = matchHits(expected, [hit("snare", 500), hit("snare", 1000), hit("snare", 1500), hit("snare", 2000)]);
    expect(result.outside.map((h) => h.timeMs)).toEqual([500]);
    expect(result.extras.map((h) => h.timeMs)).toEqual([1500]);
  });
});

describe("notes jouées hors tolérance", () => {
  it("compte une note précipitée comme ratée et trop tôt, pas comme un coup en trop", () => {
    // Croches à 90 BPM (333 ms) : la caisse claire arrive 100 ms trop tôt.
    const expected = [note("snare", 0), note("snare", 667), note("snare", 1333)];
    const result = matchHits(expected, [hit("snare", 0), hit("snare", 567), hit("snare", 1333)]);
    expect(result.notes[1].status).toBe("miss");
    expect(result.notes[1].offWindowMs).toBe(-100);
    expect(result.extras).toEqual([]);
    const stats = computeStats(result);
    expect(stats.offWindow).toBe(1);
    expect(stats.offWindowMeanMs).toBe(-100);
    expect(stats.extras).toBe(0);
  });

  it("garde en trop un coup loin de toute note ratée", () => {
    const expected = [note("snare", 0), note("snare", 1000), note("snare", 2000)];
    const result = matchHits(expected, [hit("snare", 0), hit("snare", 500), hit("snare", 2000)]);
    expect(result.notes[1].status).toBe("miss");
    expect(result.notes[1].offWindowMs).toBeUndefined();
    expect(result.extras.map((h) => h.timeMs)).toEqual([500]);
  });

  it("ne rattache pas un coup d'un autre pad", () => {
    const expected = [note("snare", 0), note("kick", 1000), note("snare", 2000)];
    const result = matchHits(expected, [hit("snare", 0), hit("snare", 1050), hit("snare", 2000)]);
    expect(result.notes[1].offWindowMs).toBeUndefined();
    expect(result.extras.map((h) => h.timeMs)).toEqual([1050]);
  });
});
