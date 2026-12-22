/**
 * Protocole du coach IA : types des réponses JSON du LLM, validateurs
 * manuels (aucune dépendance de validation) et chiffrage des appels.
 */
import type { ExerciseCategory } from "./exercise.ts";
import { parseSticking, validateDrumBody } from "./exercise.ts";

export interface SessionPlanBlock {
  exerciseId: string;
  minutes: number;
  goal: string;
}

export interface SessionPlan {
  message: string;
  focus: string;
  blocks: SessionPlanBlock[];
}

export interface GeneratedExercise {
  title: string;
  focus: string;
  category: ExerciseCategory;
  level: number;
  body: string;
  tempoStart: number;
  tempoTarget: number;
  sticking?: string;
}

export interface NextStep {
  action: "continue" | "switch" | "generate";
  exerciseId?: string;
  bpm?: number;
  mode?: "direct" | "blind";
  message: string;
  generated?: GeneratedExercise;
}

export interface Debrief {
  message: string;
  strengths: string[];
  weaknesses: string[];
  tomorrow: string;
}

export type ParseResult<T> =
  | { ok: true; value: T }
  | { ok: false; errors: string[] };

const CATEGORIES: readonly ExerciseCategory[] = [
  "groove",
  "fill",
  "rudiment",
  "reading",
  "endurance",
];
const ACTIONS = ["continue", "switch", "generate"] as const;
const MODES = ["direct", "blind"] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function checkString(
  value: unknown,
  path: string,
  errors: string[],
): string | null {
  if (typeof value !== "string" || value.trim() === "") {
    errors.push(`${path} : chaîne non vide attendue`);
    return null;
  }
  return value;
}

function checkNumberInRange(
  value: unknown,
  path: string,
  min: number,
  max: number,
  errors: string[],
): number | null {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < min ||
    value > max
  ) {
    errors.push(`${path} : nombre entre ${min} et ${max} attendu`);
    return null;
  }
  return value;
}

function checkIntegerInRange(
  value: unknown,
  path: string,
  min: number,
  max: number,
  errors: string[],
): number | null {
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < min ||
    value > max
  ) {
    errors.push(`${path} : entier entre ${min} et ${max} attendu`);
    return null;
  }
  return value;
}

function checkStringArray(
  value: unknown,
  path: string,
  errors: string[],
): string[] | null {
  if (!Array.isArray(value)) {
    errors.push(`${path} : tableau de chaînes attendu`);
    return null;
  }
  const out: string[] = [];
  let ok = true;
  value.forEach((item, index) => {
    if (typeof item !== "string" || item.trim() === "") {
      errors.push(`${path}[${index}] : chaîne non vide attendue`);
      ok = false;
    } else {
      out.push(item);
    }
  });
  return ok ? out : null;
}

/** Valide un plan de séance : 3 à 6 blocs, minutes 2..20, ids connus. */
export function parsePlan(
  json: unknown,
  knownIds: Set<string>,
): ParseResult<SessionPlan> {
  const errors: string[] = [];
  if (!isRecord(json)) {
    return { ok: false, errors: ["plan : objet JSON attendu"] };
  }
  const message = checkString(json.message, "message", errors);
  const focus = checkString(json.focus, "focus", errors);

  const blocks: SessionPlanBlock[] = [];
  if (!Array.isArray(json.blocks)) {
    errors.push("blocks : tableau attendu");
  } else {
    if (json.blocks.length < 3 || json.blocks.length > 6) {
      errors.push(
        `blocks : 3 à 6 blocs attendus (reçu ${json.blocks.length})`,
      );
    }
    json.blocks.forEach((raw, index) => {
      const path = `blocks[${index}]`;
      if (!isRecord(raw)) {
        errors.push(`${path} : objet attendu`);
        return;
      }
      let exerciseId: string | null = null;
      if (typeof raw.exerciseId !== "string" || raw.exerciseId.trim() === "") {
        errors.push(`${path}.exerciseId : chaîne non vide attendue`);
      } else if (!knownIds.has(raw.exerciseId)) {
        errors.push(
          `${path}.exerciseId : exercice inconnu « ${raw.exerciseId} »`,
        );
      } else {
        exerciseId = raw.exerciseId;
      }
      const minutes = checkNumberInRange(
        raw.minutes,
        `${path}.minutes`,
        2,
        20,
        errors,
      );
      const goal = checkString(raw.goal, `${path}.goal`, errors);
      if (exerciseId !== null && minutes !== null && goal !== null) {
        blocks.push({ exerciseId, minutes, goal });
      }
    });
  }

  if (
    errors.length > 0 ||
    message === null ||
    focus === null
  ) {
    return { ok: false, errors };
  }
  return { ok: true, value: { message, focus, blocks } };
}

/** Valide un exercice généré, corps alphaTex compris. */
export function parseGenerated(json: unknown): ParseResult<GeneratedExercise> {
  const errors: string[] = [];
  if (!isRecord(json)) {
    return { ok: false, errors: ["exercice généré : objet JSON attendu"] };
  }
  const title = checkString(json.title, "title", errors);
  const focus = checkString(json.focus, "focus", errors);

  let category: ExerciseCategory | null = null;
  if (
    typeof json.category !== "string" ||
    !(CATEGORIES as readonly string[]).includes(json.category)
  ) {
    errors.push(`category : valeur attendue parmi ${CATEGORIES.join(", ")}`);
  } else {
    category = json.category as ExerciseCategory;
  }

  const level = checkIntegerInRange(json.level, "level", 1, 5, errors);

  let body: string | null = null;
  if (typeof json.body !== "string" || json.body.trim() === "") {
    errors.push("body : chaîne non vide attendue");
  } else {
    const validation = validateDrumBody(json.body);
    if (!validation.ok) {
      for (const err of validation.errors) {
        errors.push(`body : ${err}`);
      }
    } else {
      body = json.body;
    }
  }

  const tempoStart = checkNumberInRange(
    json.tempoStart,
    "tempoStart",
    30,
    260,
    errors,
  );
  const tempoTarget = checkNumberInRange(
    json.tempoTarget,
    "tempoTarget",
    30,
    260,
    errors,
  );

  let sticking: string | undefined;
  if (json.sticking !== undefined && json.sticking !== null) {
    if (typeof json.sticking !== "string" || json.sticking.trim() === "") {
      errors.push("sticking : chaîne non vide attendue");
    } else {
      try {
        parseSticking(json.sticking);
        sticking = json.sticking;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        errors.push(`sticking : ${message}`);
      }
    }
  }

  if (
    errors.length > 0 ||
    title === null ||
    focus === null ||
    category === null ||
    level === null ||
    body === null ||
    tempoStart === null ||
    tempoTarget === null
  ) {
    return { ok: false, errors };
  }

  const value: GeneratedExercise = {
    title,
    focus,
    category,
    level,
    body,
    tempoStart,
    tempoTarget,
  };
  if (sticking !== undefined) value.sticking = sticking;
  return { ok: true, value };
}

/** Valide la décision « exercice suivant ». */
export function parseNextStep(
  json: unknown,
  knownIds: Set<string>,
): ParseResult<NextStep> {
  const errors: string[] = [];
  if (!isRecord(json)) {
    return { ok: false, errors: ["étape suivante : objet JSON attendu"] };
  }

  let action: NextStep["action"] | null = null;
  if (
    typeof json.action !== "string" ||
    !(ACTIONS as readonly string[]).includes(json.action)
  ) {
    errors.push("action : valeur attendue parmi continue, switch, generate");
  } else {
    action = json.action as NextStep["action"];
  }

  const message = checkString(json.message, "message", errors);

  let exerciseId: string | undefined;
  if (json.exerciseId !== undefined && json.exerciseId !== null) {
    if (typeof json.exerciseId !== "string" || json.exerciseId.trim() === "") {
      errors.push("exerciseId : chaîne non vide attendue");
    } else if (!knownIds.has(json.exerciseId)) {
      errors.push(`exerciseId : exercice inconnu « ${json.exerciseId} »`);
    } else {
      exerciseId = json.exerciseId;
    }
  } else if (action === "switch") {
    errors.push("exerciseId : requis pour l'action « switch »");
  }

  let bpm: number | undefined;
  if (json.bpm !== undefined && json.bpm !== null) {
    const parsed = checkNumberInRange(json.bpm, "bpm", 30, 260, errors);
    if (parsed !== null) bpm = parsed;
  }

  let mode: "direct" | "blind" | undefined;
  if (json.mode !== undefined && json.mode !== null) {
    if (
      typeof json.mode !== "string" ||
      !(MODES as readonly string[]).includes(json.mode)
    ) {
      errors.push("mode : valeur attendue parmi direct, blind");
    } else {
      mode = json.mode as "direct" | "blind";
    }
  }

  let generated: GeneratedExercise | undefined;
  if (json.generated !== undefined && json.generated !== null) {
    const parsed = parseGenerated(json.generated);
    if (parsed.ok) {
      generated = parsed.value;
    } else {
      for (const err of parsed.errors) errors.push(`generated.${err}`);
    }
  } else if (action === "generate") {
    errors.push("generated : requis pour l'action « generate »");
  }

  if (errors.length > 0 || action === null || message === null) {
    return { ok: false, errors };
  }

  const value: NextStep = { action, message };
  if (exerciseId !== undefined) value.exerciseId = exerciseId;
  if (bpm !== undefined) value.bpm = bpm;
  if (mode !== undefined) value.mode = mode;
  if (generated !== undefined) value.generated = generated;
  return { ok: true, value };
}

/** Valide un bilan de séance. */
export function parseDebrief(json: unknown): ParseResult<Debrief> {
  const errors: string[] = [];
  if (!isRecord(json)) {
    return { ok: false, errors: ["bilan : objet JSON attendu"] };
  }
  const message = checkString(json.message, "message", errors);
  const strengths = checkStringArray(json.strengths, "strengths", errors);
  const weaknesses = checkStringArray(json.weaknesses, "weaknesses", errors);
  const tomorrow = checkString(json.tomorrow, "tomorrow", errors);
  if (
    errors.length > 0 ||
    message === null ||
    strengths === null ||
    weaknesses === null ||
    tomorrow === null
  ) {
    return { ok: false, errors };
  }
  return { ok: true, value: { message, strengths, weaknesses, tomorrow } };
}

/**
 * Extrait le premier objet JSON d'une réponse texte (gère les blocs
 * ```json ... ``` et le texte autour). Lève une Error si rien n'est trouvé.
 */
export function extractJson(text: string): unknown {
  for (let start = 0; start < text.length; start++) {
    if (text[start] !== "{") continue;
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < text.length; i++) {
      const ch = text[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') {
        inString = true;
      } else if (ch === "{") {
        depth++;
      } else if (ch === "}") {
        depth--;
        if (depth === 0) {
          const candidate = text.slice(start, i + 1);
          try {
            const value: unknown = JSON.parse(candidate);
            if (isRecord(value)) return value;
          } catch {
            // objet mal formé : on essaie la prochaine accolade ouvrante
          }
          break;
        }
      }
    }
  }
  throw new Error("Aucun objet JSON valide trouvé dans la réponse du coach");
}

/** Tarifs API en dollars par million de tokens (entrée, sortie, lecture de cache). */
export const MODEL_PRICES_USD_PER_MTOK: Record<
  string,
  { input: number; output: number; cacheRead: number }
> = {
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01 },
};

/** Fournisseurs au forfait ou gratuits : coût marginal nul. */
const FLAT_RATE_PROVIDERS = new Set(["umans", "claude-cli", "umans-cli", "fake"]);

/**
 * Estime le coût d'un appel en dollars. Retourne 0 pour les fournisseurs
 * forfaitaires et pour un modèle inconnu.
 */
export function estimateCostUsd(
  provider: string,
  model: string,
  usage: { inputTokens: number; outputTokens: number; cacheReadTokens: number },
): number {
  if (FLAT_RATE_PROVIDERS.has(provider)) return 0;
  const price = MODEL_PRICES_USD_PER_MTOK[model];
  if (!price) return 0;
  return (
    (usage.inputTokens * price.input +
      usage.outputTokens * price.output +
      usage.cacheReadTokens * price.cacheRead) /
    1_000_000
  );
}
