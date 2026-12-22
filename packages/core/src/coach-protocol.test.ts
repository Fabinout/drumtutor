import { describe, expect, it } from "vitest";
import {
  MODEL_PRICES_USD_PER_MTOK,
  estimateCostUsd,
  extractJson,
  parseDebrief,
  parseGenerated,
  parseNextStep,
  parsePlan,
} from "./coach-protocol.ts";

const VALID_BODY =
  "(K H).8 H.8 (S H).8 H.8 (K H).8 (K H).8 (S H).8 H.8 | (K H).8 H.8 (S H).8 H.8 (K H).8 (K H).8 S.8 HO.8 |";

const KNOWN = new Set(["groove-h8-1-3", "rud-singles", "endu-rock-1-3-170"]);

function generated(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    title: "Punk en croches",
    focus: "Garder le charleston régulier",
    category: "groove",
    level: 2,
    body: VALID_BODY,
    tempoStart: 90,
    tempoTarget: 150,
    ...overrides,
  };
}

describe("parsePlan", () => {
  it("accepte un plan valide", () => {
    const result = parsePlan(
      {
        message: "On travaille le groove.",
        focus: "Stabilité du tempo",
        blocks: [
          { exerciseId: "rud-singles", minutes: 5, goal: "Échauffement" },
          { exerciseId: "groove-h8-1-3", minutes: 15, goal: "Groove de base" },
          { exerciseId: "endu-rock-1-3-170", minutes: 10, goal: "Endurance" },
        ],
      },
      KNOWN,
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.blocks).toHaveLength(3);
      expect(result.value.blocks[1].exerciseId).toBe("groove-h8-1-3");
    }
  });

  it("signale un exercice inconnu, un nombre de blocs et des minutes hors bornes", () => {
    const result = parsePlan(
      {
        message: "ok",
        focus: "x",
        blocks: [
          { exerciseId: "inconnu", minutes: 1, goal: "a" },
          { exerciseId: "rud-singles", minutes: 25, goal: "b" },
        ],
      },
      KNOWN,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      const joined = result.errors.join("\n");
      expect(joined).toContain("blocks : 3 à 6 blocs attendus");
      expect(joined).toContain("blocks[0].exerciseId : exercice inconnu");
      expect(joined).toContain("blocks[0].minutes : nombre entre 2 et 20 attendu");
      expect(joined).toContain("blocks[1].minutes : nombre entre 2 et 20 attendu");
    }
  });

  it("refuse un JSON non objet et les champs texte manquants", () => {
    const notObject = parsePlan("texte", KNOWN);
    expect(notObject.ok).toBe(false);
    if (!notObject.ok) {
      expect(notObject.errors[0]).toContain("plan : objet JSON attendu");
    }

    const missing = parsePlan({ blocks: [] }, KNOWN);
    expect(missing.ok).toBe(false);
    if (!missing.ok) {
      const joined = missing.errors.join("\n");
      expect(joined).toContain("message : chaîne non vide attendue");
      expect(joined).toContain("focus : chaîne non vide attendue");
    }
  });
});

describe("parseGenerated", () => {
  it("accepte un exercice généré valide, avec sticking optionnel", () => {
    const result = parseGenerated(
      generated({ sticking: "D G >D G D G >D G" }),
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.sticking).toBe("D G >D G D G >D G");
      expect(result.value.category).toBe("groove");
    }

    const sansSticking = parseGenerated(generated());
    expect(sansSticking.ok).toBe(true);
    if (sansSticking.ok) {
      expect(sansSticking.value.sticking).toBeUndefined();
    }
  });

  it("rejette un corps alphaTex invalide (mesure incomplète)", () => {
    const result = parseGenerated(generated({ body: "(K H).8 |" }));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      const joined = result.errors.join("\n");
      expect(joined).toContain("body : mesure 1");
    }
  });

  it("rejette catégorie, niveau, tempos et sticking invalides", () => {
    const result = parseGenerated(
      generated({
        category: "metal",
        level: 9,
        tempoStart: 20,
        tempoTarget: 300,
        sticking: "D X",
      }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      const joined = result.errors.join("\n");
      expect(joined).toContain("category :");
      expect(joined).toContain("level : entier entre 1 et 5 attendu");
      expect(joined).toContain("tempoStart : nombre entre 30 et 260 attendu");
      expect(joined).toContain("tempoTarget : nombre entre 30 et 260 attendu");
      expect(joined).toContain("sticking : Doigté invalide");
    }

    const nonEntier = parseGenerated(generated({ level: 2.5 }));
    expect(nonEntier.ok).toBe(false);
  });
});

describe("parseNextStep", () => {
  it("accepte continue, switch et generate valides", () => {
    const cont = parseNextStep(
      { action: "continue", bpm: 95, mode: "blind", message: "On monte." },
      KNOWN,
    );
    expect(cont.ok).toBe(true);
    if (cont.ok) {
      expect(cont.value).toMatchObject({ action: "continue", bpm: 95, mode: "blind" });
    }

    const sw = parseNextStep(
      { action: "switch", exerciseId: "groove-h8-1-3", message: "Change d'exercice." },
      KNOWN,
    );
    expect(sw.ok).toBe(true);

    const gen = parseNextStep(
      { action: "generate", message: "Je te fabrique un exercice.", generated: generated() },
      KNOWN,
    );
    expect(gen.ok).toBe(true);
    if (gen.ok && gen.value.generated) {
      expect(gen.value.generated.title).toBe("Punk en croches");
    }
  });

  it("exige exerciseId pour switch et generated pour generate", () => {
    const noEx = parseNextStep({ action: "switch", message: "change" }, KNOWN);
    expect(noEx.ok).toBe(false);
    if (!noEx.ok) {
      expect(noEx.errors.join("\n")).toContain(
        "exerciseId : requis pour l'action « switch »",
      );
    }

    const noGen = parseNextStep({ action: "generate", message: "gen" }, KNOWN);
    expect(noGen.ok).toBe(false);
    if (!noGen.ok) {
      expect(noGen.errors.join("\n")).toContain(
        "generated : requis pour l'action « generate »",
      );
    }
  });

  it("signale un exercice inconnu, un bpm hors bornes et un generated invalide", () => {
    const result = parseNextStep(
      {
        action: "switch",
        exerciseId: "nope",
        bpm: 500,
        mode: "hasard",
        message: "",
        generated: generated({ body: "n'importe quoi" }),
      },
      KNOWN,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      const joined = result.errors.join("\n");
      expect(joined).toContain("exerciseId : exercice inconnu « nope »");
      expect(joined).toContain("bpm : nombre entre 30 et 260 attendu");
      expect(joined).toContain("mode : valeur attendue parmi direct, blind");
      expect(joined).toContain("message : chaîne non vide attendue");
      expect(joined).toContain("generated.body :");
    }
  });
});

describe("parseDebrief", () => {
  it("accepte un bilan valide", () => {
    const result = parseDebrief({
      message: "Belle séance.",
      strengths: ["Groove stable"],
      weaknesses: ["Grosse caisse en retard sur 3&"],
      tomorrow: "Groove punk à 90 BPM",
    });
    expect(result.ok).toBe(true);
  });

  it("refuse tableau manquant et éléments non textuels", () => {
    const result = parseDebrief({
      message: "Bilan",
      strengths: "pas un tableau",
      weaknesses: ["ok", 3],
      tomorrow: "",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      const joined = result.errors.join("\n");
      expect(joined).toContain("strengths : tableau de chaînes attendu");
      expect(joined).toContain("weaknesses[1] : chaîne non vide attendue");
      expect(joined).toContain("tomorrow : chaîne non vide attendue");
    }
  });
});

describe("extractJson", () => {
  it("extrait un objet nu, entouré de texte ou dans un bloc ```json", () => {
    expect(extractJson('{"a":1}')).toEqual({ a: 1 });
    expect(extractJson('Voici le résultat : {"a":2} merci')).toEqual({ a: 2 });
    expect(
      extractJson('```json\n{"message": "ok", "nested": {"b": [1, 2]}}\n```'),
    ).toEqual({ message: "ok", nested: { b: [1, 2] } });
  });

  it("gère les accolades dans les chaînes et saute un objet mal formé", () => {
    expect(extractJson('{"texte": "attention } ici"}')).toEqual({
      texte: "attention } ici",
    });
    expect(extractJson('{oops} puis {"a": 3}')).toEqual({ a: 3 });
  });

  it("lève une Error s'il n'y a aucun objet JSON", () => {
    expect(() => extractJson("aucun json ici")).toThrow(/Aucun objet JSON/);
    expect(() => extractJson("[1, 2, 3]")).toThrow(/Aucun objet JSON/);
  });
});

describe("estimateCostUsd", () => {
  it("applique les tarifs par modèle", () => {
    expect(MODEL_PRICES_USD_PER_MTOK["claude-opus-5-5"]).toEqual({
      input: 4,
      output: 20,
      cacheRead: 0.2,
    });
    const usage = {
      inputTokens: 1_000_000,
      outputTokens: 1_000_000,
      cacheReadTokens: 1_000_000,
    };
    expect(estimateCostUsd("anthropic", "claude-opus-5-5", usage)).toBeCloseTo(24.2);
    expect(estimateCostUsd("anthropic", "claude-sonnet-5-5", usage)).toBeCloseTo(12.1);
    expect(estimateCostUsd("anthropic", "claude-haiku-5-5", usage)).toBeCloseTo(0.61);
  });

  it("calcule un coût réaliste pour un petit appel", () => {
    const cost = estimateCostUsd("anthropic", "claude-sonnet-5-5", {
      inputTokens: 6000,
      outputTokens: 2000,
      cacheReadTokens: 0,
    });
    expect(cost).toBeCloseTo(0.032);
  });

  it("retourne 0 pour les fournisseurs forfaitaires et les modèles inconnus", () => {
    const usage = { inputTokens: 1_000_000, outputTokens: 1_000_000, cacheReadTokens: 0 };
    for (const provider of ["umans", "claude-cli", "umans-cli", "fake"]) {
      expect(estimateCostUsd(provider, "claude-opus-5-5", usage)).toBe(0);
    }
    expect(estimateCostUsd("anthropic", "modele-inconnu", usage)).toBe(0);
  });
});
