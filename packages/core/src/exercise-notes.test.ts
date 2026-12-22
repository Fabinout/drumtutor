import { describe, expect, it } from "vitest";
import * as alphaTab from "@coderline/alphatab";
import { extractDrumNotes } from "./exercise-notes.ts";
import { drumTex } from "./alphatex.ts";

function loadTex(tex: string): alphaTab.model.Score {
  return alphaTab.importer.ScoreLoader.loadAlphaTex(tex);
}

const GROOVE = "(K H).8 H.8 (S H).8 H.8 (K H).8 (K H).8 (S H).8 H.8 |";

describe("extractDrumNotes", () => {
  it("extrait un groove à 120 BPM avec les temps exacts", () => {
    const score = loadTex(drumTex({ tempo: 90, body: GROOVE }));
    // Le tempo demandé (120) prime sur celui de la partition (90).
    const notes = extractDrumNotes(score, { bpm: 120 });

    // 3 K, 2 S, 8 H = 13 notes.
    expect(notes).toHaveLength(13);

    // Croche = 250 ms à 120 BPM.
    const hihats = notes.filter((n) => n.pad === "hihat");
    expect(hihats.map((n) => n.timeMs)).toEqual([
      0, 250, 500, 750, 1000, 1250, 1500, 1750,
    ]);

    // Notes simultanées K + H à t = 0, triées par midi (K avant H).
    const atZero = notes.filter((n) => n.timeMs === 0);
    expect(atZero.map((n) => [n.pad, n.midi, n.articulation])).toEqual([
      ["kick", 36, "hit"],
      ["hihat", 42, "closed"],
    ]);

    // Positions bar / beat / sixteenth.
    const snareAt500 = notes.find((n) => n.pad === "snare" && n.timeMs === 500);
    expect(snareAt500).toMatchObject({
      bar: 0,
      beat: 1,
      sixteenth: 0,
      loop: 0,
    });
    const hihatAt250 = notes.find((n) => n.pad === "hihat" && n.timeMs === 250);
    expect(hihatAt250).toMatchObject({ bar: 0, beat: 0, sixteenth: 2 });
    const hihatAt750 = notes.find((n) => n.pad === "hihat" && n.timeMs === 750);
    expect(hihatAt750).toMatchObject({ bar: 0, beat: 1, sixteenth: 2 });

    // Identifiants uniques.
    expect(new Set(notes.map((n) => n.id)).size).toBe(notes.length);
    expect(hihatAt250?.id).toBe("0:1:0");
  });

  it("place les doubles croches aux sixteenths 0..3", () => {
    const body =
      "(K H).16 H.16 H.16 H.16 (S H).16 H.16 H.16 H.16 (K H).16 H.16 H.16 H.16 (S H).16 H.16 H.16 H.16 |";
    const notes = extractDrumNotes(loadTex(drumTex({ tempo: 120, body })), {
      bpm: 120,
    });
    const hihats = notes.filter((n) => n.pad === "hihat");
    expect(hihats).toHaveLength(16);
    // Double croche = 125 ms à 120 BPM.
    expect(hihats.map((n) => n.timeMs)).toEqual([
      0, 125, 250, 375, 500, 625, 750, 875, 1000, 1125, 1250, 1375, 1500,
      1625, 1750, 1875,
    ]);
    expect(hihats.slice(0, 8).map((n) => n.sixteenth)).toEqual([
      0, 1, 2, 3, 0, 1, 2, 3,
    ]);
    expect(hihats.slice(0, 8).map((n) => n.beat)).toEqual([
      0, 0, 0, 0, 1, 1, 1, 1,
    ]);
  });

  it("répète l'exercice bout à bout avec loops", () => {
    const score = loadTex(drumTex({ tempo: 120, body: GROOVE }));
    const single = extractDrumNotes(score, { bpm: 120 });
    const doubled = extractDrumNotes(score, { bpm: 120, loops: 2 });

    expect(doubled).toHaveLength(single.length * 2);
    // Une mesure 4/4 à 120 BPM dure 2000 ms : la 2e répétition décale de 2000 ms.
    const secondLoop = doubled.filter((n) => n.loop === 1);
    expect(secondLoop).toHaveLength(single.length);
    secondLoop.forEach((n, i) => {
      expect(n.timeMs).toBeCloseTo(single[i].timeMs + 2000, 9);
      expect(n.id).toBe(`${single[i].id}@1`);
      expect(n.bar).toBe(single[i].bar);
    });
    expect(new Set(doubled.map((n) => n.id)).size).toBe(doubled.length);
  });

  it("somme les durées des mesures pour le décalage de répétition", () => {
    // Mesure en 3/4 (1500 ms à 120 BPM) puis mesure en 4/4 (2000 ms) : boucle = 3500 ms.
    const header = drumTex({ tempo: 120, body: "" });
    const tex = `${header}\\ts 3 4 K.4 K.4 K.4 | \\ts 4 4 K.4 K.4 K.4 K.4 |`;
    const score = loadTex(tex);
    const notes = extractDrumNotes(score, { bpm: 120, loops: 2 });
    const loop0 = notes.filter((n) => n.loop === 0);
    const loop1 = notes.filter((n) => n.loop === 1);
    expect(loop0.map((n) => n.timeMs)).toEqual([
      0, 500, 1000, 1500, 2000, 2500, 3000,
    ]);
    expect(loop1.map((n) => n.timeMs)).toEqual([
      3500, 4000, 4500, 5000, 5500, 6000, 6500,
    ]);
  });

  it("ignore sans planter les notes sans pad TD-4", () => {
    const tex = `\\instrument percussion \\articulation K 36 \\articulation X 60 \\tempo 120 . \\ts 4 4 (K X).4 K.4 K.4 K.4`;
    const score = loadTex(tex);
    const notes = extractDrumNotes(score, { bpm: 120 });
    expect(notes.map((n) => n.midi)).toEqual([36, 36, 36, 36]);
    expect(notes.map((n) => n.timeMs)).toEqual([0, 500, 1000, 1500]);
  });
});
