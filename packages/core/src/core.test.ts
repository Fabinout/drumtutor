import { describe, expect, it } from "vitest";
import * as alphaTab from "@coderline/alphatab";
import { buildNoteMap, padForInputNote, padForScoreNote, TD4_PADS } from "./kit.ts";
import { parseMidiMessage } from "./midi.ts";
import { drumTex } from "./alphatex.ts";

describe("parseMidiMessage", () => {
  it("décode un note on du TD-4 (canal 10)", () => {
    expect(parseMidiMessage([0x99, 38, 100], 12.5)).toEqual({
      type: "noteon",
      channel: 9,
      note: 38,
      velocity: 100,
      time: 12.5,
    });
  });
  it("traite un note on de vélocité 0 comme un note off", () => {
    expect(parseMidiMessage([0x99, 38, 0], 0)?.type).toBe("noteoff");
  });
  it("décode la position de pédale de charleston (CC4)", () => {
    expect(parseMidiMessage([0xb9, 4, 90], 0)).toMatchObject({ type: "cc", controller: 4, value: 90 });
  });
  it("ignore l'horloge MIDI et l'active sensing", () => {
    expect(parseMidiMessage([0xf8], 0)).toBeUndefined();
    expect(parseMidiMessage([0xfe], 0)).toBeUndefined();
  });
});

describe("kit TD-4", () => {
  it("n'a pas deux pads sur la même note", () => {
    const notes = TD4_PADS.flatMap((p) => [...Object.values(p.notes), ...(p.aliases ?? [])]);
    expect(new Set(notes).size).toBe(notes.length);
    expect(buildNoteMap().size).toBe(notes.length);
  });
  it("identifie les pads frappés", () => {
    expect(padForInputNote(46)).toEqual({ pad: "hihat", articulation: "open" });
    expect(padForInputNote(60)).toBeUndefined();
    // Tom basse du TD-4 réel : note 41 (pad une zone), en plus de 43.
    expect(padForInputNote(41)).toEqual({ pad: "tom3", articulation: "hit" });
    expect(padForInputNote(43)).toEqual({ pad: "tom3", articulation: "hit" });
    expect(padForInputNote(57)).toEqual({ pad: "ride", articulation: "hit" });
  });
  it("ramène les cymbales d'un fichier GP sur le crash ou la ride", () => {
    expect(padForScoreNote(52)?.pad).toBe("crash"); // China
    expect(padForScoreNote(55)?.pad).toBe("crash"); // Splash
    expect(padForScoreNote(59)?.pad).toBe("ride"); // Ride 2
    expect(padForScoreNote(35)?.pad).toBe("kick");
  });
});

describe("drumTex", () => {
  it("produit un alphaTex que alphaTab sait lire, avec les notes du TD-4", () => {
    const tex = drumTex({ tempo: 160, body: "(K C).8 H.8 (S H).8 H.8 (K H).8 (K H).8 (S H).8 HO.8 |" });
    const score = alphaTab.importer.ScoreLoader.loadAlphaTex(tex);
    const track = score.tracks[0];
    expect(track.staves[0].isPercussion).toBe(true);
    expect(score.tempo).toBe(160);
    expect(track.staves[0].bars[0].clef).toBe(alphaTab.model.Clef.Neutral);
    const midi = track.staves[0].bars[0].voices[0].beats.map((b) =>
      b.notes.map((n) => track.percussionArticulations[n.percussionArticulation].outputMidiNumber).sort(),
    );
    expect(midi).toEqual([[36, 49], [42], [38, 42], [42], [36, 42], [36, 42], [38, 42], [46]]);
    // toutes les notes de la partition correspondent à un pad du kit
    for (const beat of midi) for (const n of beat) expect(padForScoreNote(n)).toBeDefined();
  });
});
