import { describe, expect, it } from "vitest";
import { barDurationSec, clicksInWindow, type MetronomeConfig } from "./metronome-schedule.ts";

const base: MetronomeConfig = {
  bpm: 120,
  beatsPerBar: 4,
  subdivision: 1,
  countInBars: 0,
  playBars: 4,
  muteBars: 0,
};

describe("clicksInWindow", () => {
  it("place les accents de mesure et de temps", () => {
    const config: MetronomeConfig = { ...base, subdivision: 2 };
    const clicks = clicksInWindow(config, 10, 10, 12); // une mesure = 2 s
    expect(clicks.map((c) => [c.barIndex, c.beat, c.sub, c.accent])).toEqual([
      [0, 0, 0, "bar"],
      [0, 0, 1, "sub"],
      [0, 1, 0, "beat"],
      [0, 1, 1, "sub"],
      [0, 2, 0, "beat"],
      [0, 2, 1, "sub"],
      [0, 3, 0, "beat"],
      [0, 3, 1, "sub"],
    ]);
    expect(clicks[0].timeSec).toBe(10);
    expect(clicks[1].timeSec).toBeCloseTo(10.25, 9);
    expect(clicks[2].timeSec).toBeCloseTo(10.5, 9);
    expect(clicks.every((c) => !c.countIn && !c.muted)).toBe(true);
  });

  it("gère le décompte avec des barIndex négatifs, toujours audible", () => {
    const config: MetronomeConfig = { ...base, countInBars: 2, playBars: 1, muteBars: 1 };
    const clicks = clicksInWindow(config, 0, 0, 8); // 4 mesures de 2 s
    expect(clicks.map((c) => c.barIndex)).toEqual([
      -2, -2, -2, -2,
      -1, -1, -1, -1,
      0, 0, 0, 0,
      1, 1, 1, 1,
    ]);
    expect(clicks.filter((c) => c.barIndex < 0).every((c) => c.countIn && !c.muted)).toBe(true);
    expect(clicks.filter((c) => c.barIndex >= 0).every((c) => !c.countIn)).toBe(true);
  });

  it("applique le cycle playBars / muteBars après le décompte", () => {
    const config: MetronomeConfig = { ...base, countInBars: 1, playBars: 2, muteBars: 1 };
    // mesures : -1 (décompte), 0 et 1 audibles, 2 muette, 3 et 4 audibles, 5 muette...
    const clicks = clicksInWindow(config, 0, 0, 7 * 2);
    const bars = new Map<number, boolean>();
    for (const c of clicks) bars.set(c.barIndex, c.muted);
    expect([...bars.entries()]).toEqual([
      [-1, false],
      [0, false],
      [1, false],
      [2, true],
      [3, false],
      [4, false],
      [5, true],
    ]);
  });

  it("est toujours audible si muteBars = 0", () => {
    const clicks = clicksInWindow({ ...base, playBars: 1, muteBars: 0 }, 0, 0, 30);
    expect(clicks.length).toBeGreaterThan(0);
    expect(clicks.every((c) => !c.muted)).toBe(true);
  });

  it("ne produit aucun clic avant startTimeSec", () => {
    const clicks = clicksInWindow(base, 5, 0, 10);
    expect(clicks.length).toBe(10);
    expect(clicks[0].timeSec).toBe(5);
    expect(clicks[9].timeSec).toBeCloseTo(9.5, 9);
    expect(clicks.every((c) => c.timeSec >= 5)).toBe(true);
  });

  it("respecte la fenêtre semi-ouverte [fromSec, toSec[", () => {
    // 120 bpm => un clic toutes les 0,5 s
    const clicks = clicksInWindow(base, 0, 1, 2);
    expect(clicks.map((c) => c.timeSec)).toEqual([1, 1.5]);
    expect(clicksInWindow(base, 0, 2, 2)).toEqual([]);
  });

  it("ne dérive pas après 10 000 clics à 173 BPM", () => {
    const config: MetronomeConfig = { bpm: 173, beatsPerBar: 4, subdivision: 4, countInBars: 0, playBars: 4, muteBars: 0 };
    const step = 60 / 173 / 4;
    const start = 1.234567;
    const from = start + 10000 * step - 1e-6;
    const to = start + 10002 * step + 1e-6;
    const clicks = clicksInWindow(config, start, from, to);
    expect(clicks.length).toBe(3);
    for (const c of clicks) {
      const index = Math.round((c.timeSec - start) / step);
      expect(c.timeSec).toBe(start + index * step);
    }
    // le dernier clic correspond exactement au calcul direct, sans accumulation
    const lastIndex = 10002;
    expect(clicks[2].timeSec).toBe(start + lastIndex * step);
    expect(Math.abs(clicks[2].timeSec - (start + lastIndex * step))).toBe(0);
  });

  it("valide la configuration", () => {
    expect(() => clicksInWindow({ ...base, bpm: 0 }, 0, 0, 1)).toThrow(/bpm/);
    expect(() => clicksInWindow({ ...base, beatsPerBar: 0 }, 0, 0, 1)).toThrow(/beatsPerBar/);
    expect(() => clicksInWindow({ ...base, countInBars: -1 }, 0, 0, 1)).toThrow(/countInBars/);
    expect(() => clicksInWindow({ ...base, muteBars: 1.5 }, 0, 0, 1)).toThrow(/muteBars/);
    expect(() => barDurationSec({ ...base, bpm: -10 })).toThrow(/bpm/);
  });
});

describe("barDurationSec", () => {
  it("calcule la durée d'une mesure", () => {
    expect(barDurationSec({ ...base, bpm: 120, beatsPerBar: 4 })).toBeCloseTo(2, 12);
    expect(barDurationSec({ ...base, bpm: 90, beatsPerBar: 3 })).toBeCloseTo(2, 12);
  });
});

describe("totalBars", () => {
  it("arrête les clics après la dernière mesure jouée (décompte non compté)", () => {
    const config: MetronomeConfig = { ...base, countInBars: 1, totalBars: 2 };
    const clicks = clicksInWindow(config, 0, 0, 100);
    // 1 mesure de décompte + 2 mesures = 12 noires, la dernière à 5,5 s.
    expect(clicks).toHaveLength(12);
    expect(clicks.at(-1)?.barIndex).toBe(1);
  });

  it("refuse un totalBars invalide", () => {
    expect(() => clicksInWindow({ ...base, totalBars: 0 }, 0, 0, 1)).toThrow(/totalBars/);
  });
});
