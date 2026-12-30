import { describe, expect, it } from "vitest";
import { createCrosstalkFilter } from "./crosstalk.ts";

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
