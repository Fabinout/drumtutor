import { describe, expect, it } from "vitest";
import type { ExpectedNote } from "./exercise-notes.ts";
import type { MatchResult, NoteStatus, PadStats, TakeStats } from "./scoring.ts";
import { describeTiming, findOffPad, missedScoreNotes, worstStatusByScoreNote } from "./take-summary.ts";

function scoreNote(id: string): ExpectedNote {
  return {
    id,
    timeMs: 0,
    pad: "snare",
    articulation: "hit",
    midi: 38,
    bar: 0,
    beat: 0,
    sixteenth: 0,
    loop: 0,
  };
}

function resultWith(entries: [string, NoteStatus][]): MatchResult {
  return {
    notes: entries.map(([id, status]) => ({
      note: scoreNote(id),
      status,
    })),
    extras: [],
    outside: [],
  };
}

function statsWith(overrides: Partial<TakeStats>): TakeStats {
  return {
    score: 100,
    total: 0,
    hit: 0,
    perfect: 0,
    good: 0,
    ok: 0,
    miss: 0,
    extras: 0,
    hitRate: 0,
    meanOffsetMs: 0,
    stdMs: 0,
    driftMsPerBar: 0,
    perPad: {},
    perSixteenth: [],
    articulationErrors: 0,
    offWindow: 0,
    offWindowMeanMs: null,
    ...overrides,
  };
}

describe("worstStatusByScoreNote", () => {
  it("retire le suffixe de répétition et garde le pire statut", () => {
    const result = resultWith([
      ["0:0:0", "perfect"],
      ["0:0:0@1", "good"],
      ["0:0:0@2", "miss"],
      ["0:1:0", "good"],
      ["0:1:0@1", "ok"],
      ["0:2:0", "perfect"],
      ["0:2:0@1", "good"],
    ]);
    const worst = worstStatusByScoreNote(result);
    expect(worst.size).toBe(3);
    expect(worst.get("0:0:0")).toBe("miss");
    expect(worst.get("0:1:0")).toBe("ok");
    expect(worst.get("0:2:0")).toBe("good");
  });

  it("agrège une note isolée", () => {
    const worst = worstStatusByScoreNote(resultWith([["1:2:0", "ok"]]));
    expect(worst.get("1:2:0")).toBe("ok");
  });
});

describe("describeTiming", () => {
  it("qualifie le biais moyen avec les seuils à ±5 ms", () => {
    expect(describeTiming(statsWith({ meanOffsetMs: -5.1 })).bias).toBe("pousse");
    expect(describeTiming(statsWith({ meanOffsetMs: -5 })).bias).toBe("centré");
    expect(describeTiming(statsWith({ meanOffsetMs: 0 })).bias).toBe("centré");
    expect(describeTiming(statsWith({ meanOffsetMs: 5 })).bias).toBe("centré");
    expect(describeTiming(statsWith({ meanOffsetMs: 5.1 })).bias).toBe("traîne");
  });

  it("qualifie la dérive avec les seuils à ±2 ms/mesure", () => {
    expect(describeTiming(statsWith({ driftMsPerBar: -2.1 })).drift).toBe("accélère");
    expect(describeTiming(statsWith({ driftMsPerBar: -2 })).drift).toBe("stable");
    expect(describeTiming(statsWith({ driftMsPerBar: 2 })).drift).toBe("stable");
    expect(describeTiming(statsWith({ driftMsPerBar: 2.1 })).drift).toBe("ralentit");
  });

  it("renvoie centré et null quand les statistiques sont absentes", () => {
    const d = describeTiming(statsWith({ meanOffsetMs: null, driftMsPerBar: null }));
    expect(d).toEqual({ bias: "centré", drift: null });
  });
});

describe("findOffPad", () => {
  const pad = (hit: number, meanOffsetMs: number | null): PadStats => ({
    total: hit,
    hit,
    meanOffsetMs,
    stdMs: 5,
    meanVelocity: 100,
    velocityCv: 0.1,
  });

  it("repère la caisse claire qui traîne quand le reste est en place", () => {
    const stats = statsWith({
      perPad: { kick: pad(8, 3), snare: pad(8, 25), hihat: pad(32, 4) },
    });
    expect(findOffPad(stats)).toEqual({ pad: "snare", meanOffsetMs: 25 });
  });

  it("ne signale rien si tout le groupe est décalé ensemble", () => {
    const stats = statsWith({
      perPad: { kick: pad(8, 20), snare: pad(8, 24), hihat: pad(32, 22) },
    });
    expect(findOffPad(stats)).toBeNull();
  });

  it("ignore les pads avec trop peu de coups ou un seul pad", () => {
    expect(findOffPad(statsWith({ perPad: { kick: pad(8, 2), crash: pad(1, 40) } }))).toBeNull();
    expect(findOffPad(statsWith({ perPad: { snare: pad(8, 30) } }))).toBeNull();
    expect(findOffPad(statsWith({ perPad: { kick: pad(8, 2), snare: pad(8, null) } }))).toBeNull();
  });
});

describe("missedScoreNotes", () => {
  it("regroupe les ratés par note de la partition et les trie dans l'ordre de lecture", () => {
    const note = (id: string, bar: number, beat: number, loop: number): ExpectedNote => ({
      ...scoreNote(`${id}@${loop}`),
      bar,
      beat,
      loop,
    });
    const result: MatchResult = {
      notes: [
        { note: note("1:0:0", 1, 0, 0), status: "miss" },
        { note: note("0:2:0", 0, 2, 0), status: "good" },
        { note: note("1:0:0", 1, 0, 1), status: "perfect" },
        { note: note("0:2:0", 0, 2, 1), status: "miss" },
        { note: note("1:0:0", 1, 0, 2), status: "miss" },
        { note: note("0:0:0", 0, 0, 0), status: "ok" },
      ],
      extras: [],
      outside: [],
    };
    const missed = missedScoreNotes(result);
    expect(missed.map((m) => [m.id, m.misses, m.total])).toEqual([
      ["0:2:0", 1, 2],
      ["1:0:0", 2, 3],
    ]);
  });

  it("renvoie une liste vide sans raté", () => {
    expect(missedScoreNotes(resultWith([["0:0:0", "perfect"]]))).toEqual([]);
  });
});
