import { describe, expect, it } from "vitest";
import { createCrosstalkFilter, createRetriggerFilter } from "./crosstalk.ts";

describe("createCrosstalkFilter", () => {
  it("ignore la charleston fantôme déclenchée par la crash (mesure réelle du TD-4)", () => {
    const keep = createCrosstalkFilter();
    expect(keep(1000, 48)).toBe(true); // crash
    expect(keep(1003, 6)).toBe(false); // charleston fantôme
    expect(keep(1200, 52)).toBe(true);
    expect(keep(1202, 8)).toBe(false);
  });

  it("garde une note fantôme volontaire jouée seule", () => {
    const keep = createCrosstalkFilter();
    expect(keep(1000, 8)).toBe(true);
    expect(keep(1300, 10)).toBe(true);
  });

  it("garde deux coups forts simultanés et un coup faible hors fenêtre", () => {
    const keep = createCrosstalkFilter();
    expect(keep(1000, 100)).toBe(true);
    expect(keep(1001, 90)).toBe(true); // grosse caisse + charleston ensemble
    expect(keep(1040, 10)).toBe(true); // 40 ms après : pas de la diaphonie
  });

  it("garde un coup faible si le coup précédent n'est pas assez fort", () => {
    const keep = createCrosstalkFilter();
    expect(keep(1000, 30)).toBe(true);
    expect(keep(1005, 15)).toBe(true);
  });
});

describe("createRetriggerFilter", () => {
  it("ignore le second coup d'un double déclenchement (ride du TD-4 : 10 ms d'écart)", () => {
    const keep = createRetriggerFilter();
    expect(keep("ride", 1000)).toBe(true);
    expect(keep("ride", 1010)).toBe(false);
    expect(keep("ride", 1600)).toBe(true);
  });

  it("garde des coups rapides réels et des pads différents simultanés", () => {
    const keep = createRetriggerFilter();
    expect(keep("snare", 1000)).toBe(true);
    expect(keep("snare", 1062)).toBe(true); // triple croche à 120 BPM
    expect(keep("kick", 1062)).toBe(true);
    expect(keep("hihat-pedal", 1063)).toBe(true);
  });
});
