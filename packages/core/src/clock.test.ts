import { describe, expect, it } from "vitest";
import { ClockMap } from "./clock.ts";

describe("ClockMap", () => {
  it("n'est pas prêt sans échantillon et lève une Error à la conversion", () => {
    const map = new ClockMap();
    expect(map.ready).toBe(false);
    expect(() => map.audioToPerfMs(1)).toThrow(/échantillon/i);
    expect(() => map.perfMsToAudio(1000)).toThrow(/échantillon/i);
    expect(() => map.offsetMs).toThrow();
  });

  it("ignore les échantillons non finis ou <= 0", () => {
    const map = new ClockMap();
    map.addSample({ contextTimeSec: 0, performanceTimeMs: 1000 });
    map.addSample({ contextTimeSec: 1, performanceTimeMs: 0 });
    map.addSample({ contextTimeSec: NaN, performanceTimeMs: 1000 });
    map.addSample({ contextTimeSec: 1, performanceTimeMs: Infinity });
    map.addSample({ contextTimeSec: -1, performanceTimeMs: 1000 });
    expect(map.ready).toBe(false);
    map.addSample({ contextTimeSec: 2, performanceTimeMs: 3500 });
    expect(map.ready).toBe(true);
    expect(map.offsetMs).toBe(1500);
  });

  it("estime le décalage par la médiane, robuste à un échantillon aberrant", () => {
    const map = new ClockMap();
    // décalage réel : +500 ms
    map.addSample({ contextTimeSec: 10, performanceTimeMs: 10500 });
    map.addSample({ contextTimeSec: 11, performanceTimeMs: 11501 });
    map.addSample({ contextTimeSec: 12, performanceTimeMs: 12500 });
    map.addSample({ contextTimeSec: 13, performanceTimeMs: 99999 }); // aberrant
    expect(map.offsetMs).toBeCloseTo(500.5, 5);
  });

  it("ne garde que les maxSamples derniers échantillons", () => {
    const map = new ClockMap(3);
    for (let i = 1; i <= 5; i++) {
      map.addSample({ contextTimeSec: i, performanceTimeMs: i * 1000 + 100 * i });
    }
    // Les trois derniers : i = 3, 4, 5 => décalages 300, 400, 500
    expect(map.offsetMs).toBe(400);
  });

  it("convertit dans les deux sens (aller-retour)", () => {
    const map = new ClockMap();
    map.addSample({ contextTimeSec: 100, performanceTimeMs: 12000 });
    // offset = 12000 - 100000 = -88000 ms
    expect(map.offsetMs).toBe(-88000);
    expect(map.audioToPerfMs(100)).toBeCloseTo(12000, 6);
    expect(map.perfMsToAudio(12000)).toBeCloseTo(100, 9);
    for (const t of [0, 0.5, 12.345, 1000]) {
      expect(map.perfMsToAudio(map.audioToPerfMs(t))).toBeCloseTo(t, 9);
      expect(map.audioToPerfMs(map.perfMsToAudio(t * 1000)) / 1000).toBeCloseTo(t, 9);
    }
  });
});
