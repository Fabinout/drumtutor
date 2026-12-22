import { describe, expect, it } from "vitest";
import { computeCalibration } from "./calibration.ts";

const expected = Array.from({ length: 16 }, (_, i) => 1000 + i * 500);

describe("computeCalibration", () => {
  it("retrouve un décalage constant de +23 ms avec un bruit déterministe", () => {
    const noise = [2, -2, 1, -1, 4, -4, 0, 0, 2, -2, 1, -1, 3, -3, 0, 0];
    const hits = expected.map((t, i) => t + 23 + noise[i]);
    const res = computeCalibration(expected, hits);
    expect(res.offsetMs).toBeCloseTo(23, 9);
    expect(res.jitterMs).toBeGreaterThan(0);
    expect(res.jitterMs).toBeLessThan(5);
    expect(res.used).toBe(16);
    expect(res.rejected).toBe(0);
    expect(res.matches.every((m) => m.deltaMs === m.hitMs - m.expectedMs && !m.outlier)).toBe(true);
  });

  it("rejette un coup aberrant", () => {
    const noise = [2, -2, 1, -1, 4, -4, 0, 0, 2, -2, 1, -1, 3, -3, 0, 0];
    const hits = expected.map((t, i) => t + 23 + noise[i]);
    hits[5] = expected[5] + 23 + 200; // dans la tolérance (225 ms) mais aberrant
    const res = computeCalibration(expected, hits);
    expect(res.rejected).toBe(1);
    expect(res.used).toBe(15);
    expect(res.offsetMs).toBeCloseTo(23, 9);
    const outliers = res.matches.filter((m) => m.outlier);
    expect(outliers).toHaveLength(1);
    expect(outliers[0].expectedMs).toBe(expected[5]);
  });

  it("ignore les coups en trop", () => {
    const noise = [2, -2, 1, -1, 4, -4, 0, 0, 2, -2, 1, -1, 3, -3, 0, 0];
    const hits = expected.map((t, i) => t + 23 + noise[i]);
    // coups parasites loin de tout clic
    hits.push(expected[0] - 250, expected[3] + 250, expected[9] + 250);
    const res = computeCalibration(expected, hits);
    expect(res.used).toBe(16);
    expect(res.rejected).toBe(0);
    expect(res.matches).toHaveLength(16);
    expect(res.offsetMs).toBeCloseTo(23, 9);
  });

  it("lève une Error s'il n'y a pas assez de coups retenus", () => {
    const hits = expected.slice(0, 5).map((t) => t + 23);
    expect(() => computeCalibration(expected, hits)).toThrow(/Calibration impossible/);
    expect(() => computeCalibration(expected, hits, { minHits: 5 })).not.toThrow();
    expect(() => computeCalibration(expected, [])).toThrow();
  });

  it("utilise 250 ms de tolérance par défaut avec moins de 2 clics attendus", () => {
    const res = computeCalibration([1000], [1220], { minHits: 1 });
    expect(res.used).toBe(1);
    expect(res.offsetMs).toBe(220);
    expect(() => computeCalibration([1000], [1400], { minHits: 1 })).toThrow();
  });

  it("rejette quand même un coup très aberrant si MAD = 0 (plancher de 20 ms)", () => {
    const hits = expected.map((t) => t + 10);
    hits[0] = expected[0] + 200; // un seul écart -> MAD = 0
    const res = computeCalibration(expected, hits);
    expect(res.rejected).toBe(1);
    expect(res.used).toBe(15);
    expect(res.jitterMs).toBe(0);
  });
});

describe("computeCalibration : jitter", () => {
  it("calcule l'écart-type autour de la moyenne, pas de la médiane", () => {
    const expected = Array.from({ length: 10 }, (_, i) => 1000 + i * 500);
    // deltas : 8 × 10 ms et 2 × 30 ms -> médiane 10, moyenne 14, écart-type 8
    const deltas = [10, 10, 10, 10, 10, 10, 10, 10, 30, 30];
    const r = computeCalibration(expected, expected.map((e, i) => e + deltas[i]), { minHits: 8 });
    expect(r.offsetMs).toBe(10);
    expect(r.rejected).toBe(0); // MAD = 0 -> aucun rejet
    expect(r.jitterMs).toBeCloseTo(8, 9);
  });
});

describe("computeCalibration : jeu très régulier", () => {
  it("ne rejette pas des coups à 1 ms près quand le MAD est presque nul", () => {
    const expected = Array.from({ length: 16 }, (_, i) => 1000 + i * 600);
    const noise = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0];
    const r = computeCalibration(expected, expected.map((e, i) => e + 40 + noise[i]));
    expect(r.rejected).toBe(0);
    expect(r.used).toBe(16);
    expect(r.offsetMs).toBe(40);
  });
});
