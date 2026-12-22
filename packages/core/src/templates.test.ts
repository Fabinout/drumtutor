import { describe, expect, it } from "vitest";
import * as alphaTab from "@coderline/alphatab";
import { mulberry32, pick } from "./rng.ts";
import {
  enduranceBody,
  fillBody,
  grooveBody,
  KICK_PATTERNS,
  readingBody,
  rudimentBody,
} from "./templates.ts";
import type { KickPattern, RudimentKind } from "./templates.ts";
import { parseSticking, validateDrumBody } from "./exercise.ts";
import { padForScoreNote } from "./kit.ts";
import type { PadId } from "./kit.ts";
import { drumTex } from "./alphatex.ts";

const KICK_13: KickPattern = KICK_PATTERNS["1-3"]!.pattern;
const KICK_PUNK: KickPattern = KICK_PATTERNS["punk"]!.pattern;

function loadScore(body: string): alphaTab.model.Score {
  return alphaTab.importer.ScoreLoader.loadAlphaTex(drumTex({ tempo: 100, body }));
}

function beatMidis(score: alphaTab.model.Score, barIndex: number, beatIndex: number): number[] {
  const track = score.tracks[0];
  const beat = track.staves[0].bars[barIndex].voices[0].beats[beatIndex];
  return beat.notes
    .map((n) => track.percussionArticulations[n.percussionArticulation].outputMidiNumber)
    .sort((a, b) => a - b);
}

function countByPad(score: alphaTab.model.Score, pad: PadId): number[] {
  const track = score.tracks[0];
  return track.staves[0].bars.map((bar) => {
    let count = 0;
    for (const beat of bar.voices[0].beats) {
      for (const note of beat.notes) {
        const midi = track.percussionArticulations[note.percussionArticulation].outputMidiNumber;
        if (padForScoreNote(midi)?.pad === pad) count++;
      }
    }
    return count;
  });
}

describe("rng", () => {
  it("mulberry32 est déterministe et produit des nombres dans [0, 1)", () => {
    const a = mulberry32(42);
    const b = mulberry32(42);
    const c = mulberry32(43);
    const seqA = Array.from({ length: 20 }, () => a());
    const seqB = Array.from({ length: 20 }, () => b());
    const seqC = Array.from({ length: 20 }, () => c());
    expect(seqA).toEqual(seqB);
    expect(seqA).not.toEqual(seqC);
    for (const v of seqA) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it("pick choisit toujours dans le tableau", () => {
    const rnd = mulberry32(7);
    const arr = ["a", "b", "c"] as const;
    for (let i = 0; i < 50; i++) expect(arr).toContain(pick(rnd, arr));
    expect(pick(() => 0, ["x", "y"])).toBe("x");
    expect(pick(() => 0.999999, ["x", "y"])).toBe("y");
  });
});

describe("grooveBody", () => {
  const hands = ["H8", "H16", "R8"] as const;

  it("produit des mesures valides pour toutes les mains et tous les motifs", () => {
    for (const hand of hands) {
      for (const [name, motif] of Object.entries(KICK_PATTERNS)) {
        for (const bars of [1, 2, 4]) {
          const body = grooveBody({ hand, kick: motif.pattern, bars });
          const validation = validateDrumBody(body);
          expect(validation.ok, `${hand}/${name}/${bars} : ${validation.errors.join(" ; ")}`).toBe(
            true,
          );
          expect(validation.bars).toBe(bars);
        }
      }
    }
  });

  it("place la caisse claire sur 2 et 4 dans toutes les mains", () => {
    for (const hand of hands) {
      const score = loadScore(grooveBody({ hand, kick: KICK_13 }));
      expect(countByPad(score, "snare")).toEqual([2]);
    }
  });

  it("H16 écrit 16 doubles croches par mesure et place GC/CC sur les doubles correspondantes", () => {
    const body = grooveBody({ hand: "H16", kick: KICK_13 });
    const score = loadScore(body);
    const track = score.tracks[0];
    const beats = track.staves[0].bars[0].voices[0].beats;
    expect(beats).toHaveLength(16);
    expect(beats.every((b) => b.duration === alphaTab.model.Duration.Sixteenth)).toBe(true);
    expect(countByPad(score, "hihat")).toEqual([16]);
    expect(countByPad(score, "kick")).toEqual([2]);
    expect(countByPad(score, "snare")).toEqual([2]);
    // 1 = double croche 0, 2 = double croche 4, 3 = double croche 8.
    expect(beatMidis(score, 0, 0)).toEqual([36, 42]);
    expect(beatMidis(score, 0, 4)).toEqual([38, 42]);
    expect(beatMidis(score, 0, 8)).toEqual([36, 42]);
  });

  it("crashOn1 remplace la cymbale du premier coup de la première mesure", () => {
    const without = loadScore(grooveBody({ hand: "H8", kick: KICK_13, bars: 2 }));
    expect(beatMidis(without, 0, 0)).toEqual([36, 42]);
    const withCrash = loadScore(
      grooveBody({ hand: "H8", kick: KICK_13, crashOn1: true, bars: 2 }),
    );
    expect(beatMidis(withCrash, 0, 0)).toEqual([36, 49]);
    // Le crash n'apparaît qu'une fois, sur le 1 de la première mesure.
    expect(countByPad(withCrash, "crash")).toEqual([1, 0]);
    expect(validateDrumBody(grooveBody({ hand: "H8", kick: KICK_13, crashOn1: true })).ok).toBe(
      true,
    );
  });

  it("crashOn1 remplace la ride sur un groove R8", () => {
    const score = loadScore(grooveBody({ hand: "R8", kick: KICK_PUNK, crashOn1: true }));
    expect(beatMidis(score, 0, 0)).toEqual([36, 49]);
    expect(beatMidis(score, 0, 1)).toEqual([51]);
  });

  it("openOn4and ouvre uniquement la dernière croche de la dernière mesure", () => {
    const body = grooveBody({ hand: "H8", kick: KICK_13, openOn4and: true, bars: 2 });
    const score = loadScore(body);
    expect(beatMidis(score, 0, 7)).toEqual([42]);
    expect(beatMidis(score, 1, 7)).toEqual([46]);
    expect(countByPad(score, "hihat")).toEqual([8, 8]);
  });

  it("openOn4and en H16 ouvre la croche 4& (double croche 14) de la dernière mesure", () => {
    const body = grooveBody({ hand: "H16", kick: KICK_13, openOn4and: true, bars: 2 });
    const score = loadScore(body);
    expect(beatMidis(score, 0, 14)).toEqual([42]);
    expect(beatMidis(score, 1, 14)).toEqual([46]);
    expect(beatMidis(score, 1, 15)).toEqual([42]);
  });

  it("cumule crashOn1, openOn4and et un motif de grosse caisse", () => {
    const body = grooveBody({
      hand: "H8",
      kick: KICK_PUNK,
      crashOn1: true,
      openOn4and: true,
    });
    expect(validateDrumBody(body).ok).toBe(true);
    const score = loadScore(body);
    expect(beatMidis(score, 0, 0)).toEqual([36, 49]);
    expect(beatMidis(score, 0, 7)).toEqual([46]);
  });
});

describe("fillBody", () => {
  const groove = grooveBody({ hand: "H8", kick: KICK_13 });

  it("produit 5 mesures valides pour toutes les combinaisons", () => {
    for (const fillBeats of [1, 2] as const) {
      for (const subdivision of [8, 16] as const) {
        for (const voices of [
          ["S", "T1"],
          ["S", "T1", "T2"],
          ["S", "T1", "T2", "T3"],
        ] as const) {
          const body = fillBody({ groove, fillBeats, voices, subdivision });
          const validation = validateDrumBody(body);
          expect(validation.ok, `${fillBeats}/${subdivision} : ${validation.errors.join(" ; ")}`).toBe(
            true,
          );
          expect(validation.bars).toBe(5);
        }
      }
    }
  });

  it("la 5e mesure commence par (K C).8 puis reprend le groove", () => {
    for (const grooveHand of ["H8", "H16"] as const) {
      const source = grooveBody({ hand: grooveHand, kick: KICK_13 });
      const body = fillBody({ groove: source, fillBeats: 1, voices: ["S", "T1"], subdivision: 16 });
      expect(validateDrumBody(body).ok).toBe(true);
      const score = loadScore(body);
      const track = score.tracks[0];
      const bars = track.staves[0].bars;
      expect(bars).toHaveLength(5);
      const firstBeat = bars[4].voices[0].beats[0];
      expect(firstBeat.duration).toBe(alphaTab.model.Duration.Eighth);
      expect(beatMidis(score, 4, 0)).toEqual([36, 49]);
      // La suite du groove reprend après le crash : le charleston est de retour.
      expect(beatMidis(score, 4, 1)).toEqual([42]);
    }
  });

  it("le break descend dans l'ordre des voix sur les derniers temps", () => {
    const body = fillBody({
      groove,
      fillBeats: 2,
      voices: ["S", "T1", "T2", "T3"],
      subdivision: 16,
    });
    const score = loadScore(body);
    const track = score.tracks[0];
    const beats = track.staves[0].bars[3].voices[0].beats;
    // 2 temps de groove (4 croches) + 8 doubles croches de break.
    expect(beats).toHaveLength(12);
    const fillMidis = beats.slice(4).map((beat) => {
      const note = beat.notes[0]!;
      return track.percussionArticulations[note.percussionArticulation].outputMidiNumber;
    });
    // S=38, T1=48, T2=45, T3=43 : chaque fût deux fois, dans l'ordre décroissant des voix.
    expect(fillMidis).toEqual([38, 38, 48, 48, 45, 45, 43, 43]);
  });

  it("la 4e mesure garde le groove avant le break d'un temps", () => {
    const body = fillBody({ groove, fillBeats: 1, voices: ["S", "T1"], subdivision: 8 });
    const score = loadScore(body);
    const track = score.tracks[0];
    const beats = track.staves[0].bars[3].voices[0].beats;
    // 3 temps de groove (6 croches) + 2 croches de break.
    expect(beats).toHaveLength(8);
    const midis = beats.map((beat) =>
      beat.notes.map(
        (n) => track.percussionArticulations[n.percussionArticulation].outputMidiNumber,
      ),
    );
    expect(midis[0]).toEqual([36, 42]);
    expect(midis[2]).toEqual([38, 42]);
    expect(midis[4]).toEqual([36, 42]);
    expect(midis[6]).toEqual([38]);
    expect(midis[7]).toEqual([48]);
  });

  it("refuse un break sans voix", () => {
    expect(() => fillBody({ groove, fillBeats: 1, voices: [], subdivision: 16 })).toThrow();
  });
});

describe("rudimentBody", () => {
  const kinds: RudimentKind[] = [
    "singles",
    "doubles",
    "paradiddle",
    "invertedParadiddle",
    "accents",
  ];

  it("produit des corps valides et un doigté aligné sur les notes de caisse claire", () => {
    for (const kind of kinds) {
      for (const kickOnQuarters of [false, true]) {
        for (const bars of [1, 2]) {
          const { body, sticking } = rudimentBody(kind, bars, { kickOnQuarters });
          const validation = validateDrumBody(body);
          expect(validation.ok, `${kind}/${kickOnQuarters} : ${validation.errors.join(" ; ")}`).toBe(
            true,
          );
          expect(validation.bars).toBe(bars);

          const score = loadScore(body);
          const track = score.tracks[0];
          let snares = 0;
          for (const bar of track.staves[0].bars) {
            for (const beat of bar.voices[0].beats) {
              expect(beat.duration).toBe(alphaTab.model.Duration.Sixteenth);
              for (const note of beat.notes) {
                const midi = track.percussionArticulations[note.percussionArticulation].outputMidiNumber;
                if (padForScoreNote(midi)?.pad === "snare") snares++;
              }
            }
          }
          const strokes = parseSticking(sticking);
          expect(strokes.length, kind).toBe(snares);
          expect(snares).toBe(bars * 16);
        }
      }
    }
  });

  it("grosse caisse sur les noires avec kickOnQuarters", () => {
    const withKick = loadScore(rudimentBody("singles", 2, { kickOnQuarters: true }).body);
    expect(countByPad(withKick, "kick")).toEqual([4, 4]);
    const withoutKick = loadScore(rudimentBody("singles", 2).body);
    expect(countByPad(withoutKick, "kick")).toEqual([0, 0]);
  });

  it("respecte les motifs de doigté", () => {
    const sticks = (kind: RudimentKind) => rudimentBody(kind, 1).sticking.replace(/\s/g, "");
    expect(sticks("singles").slice(0, 8)).toBe("DGDGDGDG");
    expect(sticks("doubles").slice(0, 8)).toBe("DDGGDDGG");
    expect(sticks("paradiddle").slice(0, 8)).toBe("DGDDGDGG");
    expect(sticks("invertedParadiddle").slice(0, 8)).toBe("DGGDGDDG");
  });

  it("accents : « > » toutes les 4 notes, alphaTex sans accent", () => {
    const { body, sticking } = rudimentBody("accents", 2);
    const strokes = parseSticking(sticking);
    expect(strokes).toHaveLength(32);
    expect(strokes.filter((s) => s.accent)).toHaveLength(8);
    strokes.forEach((s, i) => expect(s.accent, `note ${i}`).toBe(i % 4 === 0));
    // Le corps ne contient que des coups simples S.16 (et pas de marque d'accent).
    expect(body.replace(/\|/g, "").trim().split(/\s+/).every((t) => t === "S.16")).toBe(true);
  });
});

describe("readingBody", () => {
  it("est déterministe : même graine => même corps", () => {
    const opts = { level: 2, bars: 4, ostinato: "hihat8" } as const;
    expect(readingBody(123, opts)).toBe(readingBody(123, opts));
    expect(readingBody(123, opts)).not.toBe(readingBody(124, opts));
  });

  it("produit des mesures valides pour tous les niveaux et ostinatos", () => {
    for (const level of [1, 2, 3] as const) {
      for (const ostinato of ["none", "hihat8", "hihat8kick13"] as const) {
        for (const seed of [1, 2, 3, 42, 99]) {
          const body = readingBody(seed, { level, bars: 4, ostinato });
          const validation = validateDrumBody(body);
          expect(
            validation.ok,
            `n${level}/${ostinato}/${seed} : ${validation.errors.join(" ; ")}`,
          ).toBe(true);
          expect(validation.bars).toBe(4);
        }
      }
    }
  });

  it("respecte le nombre de mesures demandé", () => {
    const validation = validateDrumBody(readingBody(5, { level: 1, bars: 2 }));
    expect(validation.ok).toBe(true);
    expect(validation.bars).toBe(2);
  });

  it("ostinato none : uniquement de la caisse claire", () => {
    const score = loadScore(readingBody(7, { level: 3, bars: 4, ostinato: "none" }));
    expect(countByPad(score, "hihat")).toEqual([0, 0, 0, 0]);
    expect(countByPad(score, "kick")).toEqual([0, 0, 0, 0]);
    expect(countByPad(score, "snare").every((n) => n > 0)).toBe(true);
  });

  it("ostinato hihat8 : charleston sur chaque croche, pas de grosse caisse", () => {
    const score = loadScore(readingBody(7, { level: 3, bars: 4, ostinato: "hihat8" }));
    expect(countByPad(score, "hihat")).toEqual([8, 8, 8, 8]);
    expect(countByPad(score, "kick")).toEqual([0, 0, 0, 0]);
  });

  it("ostinato hihat8kick13 : charleston en croches et grosse caisse sur 1 et 3", () => {
    const score = loadScore(readingBody(7, { level: 3, bars: 4, ostinato: "hihat8kick13" }));
    expect(countByPad(score, "hihat")).toEqual([8, 8, 8, 8]);
    expect(countByPad(score, "kick")).toEqual([2, 2, 2, 2]);
    // La grosse caisse tombe sur le 1 et le 3 : début des temps 0 et 2.
    const track = score.tracks[0];
    const beats = track.staves[0].bars[0].voices[0].beats;
    const kickBeats: number[] = [];
    let time = 0;
    for (const beat of beats) {
      const midis = beat.notes.map(
        (n) => track.percussionArticulations[n.percussionArticulation].outputMidiNumber,
      );
      if (midis.includes(36)) kickBeats.push(Math.round(time));
      time += beat.playbackDuration / 960;
    }
    expect(kickBeats).toEqual([0, 2]);
  });

  it("les cellules du niveau 3 restent binaires (aucune note pointée)", () => {
    for (let seed = 1; seed <= 20; seed++) {
      const body = readingBody(seed, { level: 3, bars: 4 });
      // Aucun point de prolongation après une durée (`.16.` etc.).
      expect(body).not.toMatch(/\.\d+\./);
    }
  });

  it("refuse un nombre de mesures nul", () => {
    expect(() => readingBody(1, { level: 1, bars: 0 })).toThrow();
  });
});

describe("enduranceBody", () => {
  it("répète le groove sans variation", () => {
    const single = grooveBody({ hand: "H8", kick: KICK_PUNK });
    const body = enduranceBody({ bars: 4, hand: "H8", kick: KICK_PUNK });
    const bars = body.split("|").map((s) => s.trim()).filter(Boolean);
    expect(bars).toHaveLength(4);
    const singleBar = single.split("|")[0]!.trim();
    for (const bar of bars) expect(bar).toBe(singleBar);
    expect(validateDrumBody(body).ok).toBe(true);
  });

  it("fonctionne aussi à la ride", () => {
    const body = enduranceBody({ bars: 8, hand: "R8", kick: KICK_13 });
    const validation = validateDrumBody(body);
    expect(validation.ok).toBe(true);
    expect(validation.bars).toBe(8);
    const score = loadScore(body);
    expect(countByPad(score, "ride")).toEqual([8, 8, 8, 8, 8, 8, 8, 8]);
  });
});
