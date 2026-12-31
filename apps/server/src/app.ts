/**
 * Application Fastify du serveur local de Laurent : catalogue d'exercices,
 * progression et historique des prises (SQLite), et coach IA.
 */
import Fastify from "fastify";
import type { FastifyInstance, FastifyReply } from "fastify";
import { randomInt } from "node:crypto";
import {
  TD4_PADS,
  applyTake,
  buildCatalog,
  estimateCostUsd,
  initialProgress,
  parsePlannedPractice,
  replayHistory,
} from "@laurent/core";
import type {
  Decision,
  Exercise,
  ExerciseProgress,
  GeneratedExercise,
  PlannedPractice,
  PlayedHit,
  TakeRecord,
  TakeStats,
} from "@laurent/core";
import {
  CoachLogRepository,
  DEFAULT_COACH_CONFIG,
  GeneratedExerciseRepository,
  SettingsRepository,
  TakeRepository,
  openDb,
} from "./db.ts";
import type { CoachConfig, CoachProviderName } from "./db.ts";
import { Coach } from "./coach/coach.ts";
import { createProvider } from "./coach/llm.ts";
import type { LlmProvider } from "./coach/llm.ts";
import { createReadStream } from "node:fs";
import { SongLibrary } from "./songs.ts";

/** Dossier des tablatures par défaut : la clé USB « Untitled » de l'utilisateur. */
export const DEFAULT_SONGS_DIR = "/Volumes/Untitled/Tablatures";

const VERSION = "0.1.0";

const PAD_IDS = ["kick", "snare", "hihat", "tom1", "tom2", "tom3", "crash", "ride"];
const ARTICULATIONS = ["hit", "rim", "closed", "open", "pedal", "bell", "edge"];

/** Schéma JSON du corps de POST /api/takes. */
const takeBodySchema = {
  type: "object",
  required: ["take", "stats"],
  properties: {
    take: {
      type: "object",
      required: [
        "exerciseId",
        "dateIso",
        "bpm",
        "mode",
        "score",
        "hitRate",
        "meanOffsetMs",
        "stdMs",
        "driftMsPerBar",
      ],
      properties: {
        exerciseId: { type: "string", minLength: 1 },
        dateIso: { type: "string", minLength: 1 },
        bpm: { type: "number", minimum: 20, maximum: 400 },
        mode: { type: "string", enum: ["direct", "blind"] },
        score: { type: "number", minimum: 0, maximum: 100 },
        hitRate: { type: "number", minimum: 0, maximum: 1 },
        meanOffsetMs: { type: ["number", "null"] },
        stdMs: { type: ["number", "null"] },
        driftMsPerBar: { type: ["number", "null"] },
      },
      additionalProperties: false,
    },
    stats: {
      type: "object",
      required: ["score", "total", "hit", "hitRate"],
      properties: {
        score: { type: "number", minimum: 0, maximum: 100 },
        total: { type: "integer", minimum: 0 },
        hit: { type: "integer", minimum: 0 },
        hitRate: { type: "number", minimum: 0, maximum: 1 },
      },
      additionalProperties: true,
    },
    hits: {
      type: "array",
      items: {
        type: "object",
        required: ["timeMs", "pad", "articulation", "velocity"],
        properties: {
          timeMs: { type: "number" },
          pad: { type: "string", enum: PAD_IDS },
          articulation: { type: "string", enum: ARTICULATIONS },
          velocity: { type: "number" },
        },
        additionalProperties: false,
      },
    },
  },
  additionalProperties: false,
};

interface PostTakeBody {
  take: TakeRecord;
  stats: TakeStats;
  hits?: PlayedHit[];
}

const idParamsSchema = {
  type: "object",
  required: ["id"],
  properties: {
    id: { type: "integer", minimum: 1 },
  },
};

const takesQuerySchema = {
  type: "object",
  properties: {
    exerciseId: { type: "string", minLength: 1 },
    limit: { type: "integer", minimum: 1 },
  },
};

const COACH_PROVIDERS: readonly CoachProviderName[] = [
  "anthropic",
  "umans",
  "claude-cli",
  "umans-cli",
];

const COACH_CONFIG_KEY = "coach_config";

const coachConfigBodySchema = {
  type: "object",
  required: ["provider", "model", "monthlyCapUsd"],
  properties: {
    provider: { type: "string", enum: COACH_PROVIDERS },
    model: { type: "string", minLength: 1 },
    monthlyCapUsd: { type: "number", minimum: 0 },
  },
  additionalProperties: false,
};

const coachPlanBodySchema = {
  type: "object",
  required: ["minutes"],
  properties: {
    minutes: { type: "number", minimum: 1, maximum: 600 },
  },
  additionalProperties: false,
};

const coachNextBodySchema = {
  type: "object",
  required: ["exerciseId"],
  properties: {
    exerciseId: { type: "string", minLength: 1 },
    takeId: { type: "integer", minimum: 1 },
  },
  additionalProperties: false,
};

const coachGenerateBodySchema = {
  type: "object",
  required: ["request"],
  properties: {
    request: { type: "string", minLength: 1 },
  },
  additionalProperties: false,
};

const coachDebriefBodySchema = {
  type: "object",
  required: ["sinceIso"],
  properties: {
    sinceIso: { type: "string", minLength: 1 },
  },
  additionalProperties: false,
};

interface ProviderInfo {
  name: CoachProviderName;
  label: string;
  configured: boolean;
  models: string[];
}

function providerInfos(env: NodeJS.ProcessEnv): ProviderInfo[] {
  return [
    {
      name: "anthropic",
      label: "API Anthropic",
      configured: Boolean(env.ANTHROPIC_API_KEY),
      models: ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"],
    },
    {
      name: "umans",
      label: "API Umans",
      configured: Boolean(env.UMANS_API_KEY),
      models: ["umans-flash", "umans-coder"],
    },
    {
      name: "claude-cli",
      label: "Claude Code (CLI)",
      configured: true,
      models: ["default"],
    },
    {
      name: "umans-cli",
      label: "Umans (CLI)",
      configured: true,
      models: ["umans-flash", "umans-coder"],
    },
  ];
}

function isCoachProviderName(value: unknown): value is CoachProviderName {
  return (
    typeof value === "string" &&
    (COACH_PROVIDERS as readonly string[]).includes(value)
  );
}

const GENERATED_ID_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";

/** Identifiant `gen-<AAAAMMJJ>-<4 caractères aléatoires>`, unique dans le catalogue. */
function makeGeneratedId(known: Map<string, Exercise>): string {
  const date = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  for (let attempt = 0; attempt < 50; attempt++) {
    let suffix = "";
    for (let i = 0; i < 4; i++) {
      suffix += GENERATED_ID_ALPHABET[randomInt(GENERATED_ID_ALPHABET.length)];
    }
    const id = `gen-${date}-${suffix}`;
    if (!known.has(id)) return id;
  }
  throw new Error("impossible de générer un identifiant unique pour l'exercice");
}

function exerciseFromGenerated(gen: GeneratedExercise, id: string): Exercise {
  const exercise: Exercise = {
    id,
    title: gen.title,
    category: gen.category,
    level: gen.level,
    focus: gen.focus,
    body: gen.body,
    tempo: {
      start: gen.tempoStart,
      target: gen.tempoTarget,
      stepUp: 4,
      stepDown: 6,
    },
    pass: { minScore: 85, consecutive: 2 },
    tags: ["ia"],
  };
  if (gen.sticking !== undefined) exercise.sticking = gen.sticking;
  return exercise;
}

function recomputeProgress(
  ex: Exercise,
  takes: TakeRecord[],
): ExerciseProgress {
  return takes.length === 0 ? initialProgress(ex) : replayHistory(ex, takes);
}

export interface BuildAppOptions {
  dbPath: string;
  logger?: boolean;
  env?: NodeJS.ProcessEnv;
  /** Fabrique de fournisseur LLM (injectée dans les tests). */
  providerFactory?: (cfg: CoachConfig) => LlmProvider;
  /** Dossier de la bibliothèque Guitar Pro (sinon LAURENT_SONGS_DIR ou la clé USB). */
  songsDir?: string;
}

/** Construit l'application Fastify branchée sur la base SQLite donnée. */
export function buildApp(opts: BuildAppOptions): FastifyInstance {
  const db = openDb(opts.dbPath);
  const repo = new TakeRepository(db);
  const log = new CoachLogRepository(db);
  const settings = new SettingsRepository(db);
  const generatedRepo = new GeneratedExerciseRepository(db);

  // Catalogue (gabarits + exercices générés persistés) indexé par identifiant.
  const baseCatalog = buildCatalog();
  const baseIds = new Set(baseCatalog.map((ex) => ex.id));
  const exercises: Exercise[] = [
    ...baseCatalog,
    ...generatedRepo.list().filter((ex) => !baseIds.has(ex.id)),
  ];
  const catalogById = new Map<string, Exercise>(
    exercises.map((ex) => [ex.id, ex]),
  );

  const env = opts.env ?? process.env;
  const providerFactory =
    opts.providerFactory ??
    ((cfg: CoachConfig): LlmProvider => createProvider(cfg, env));

  function readConfig(): CoachConfig {
    const stored = settings.get<Record<string, unknown>>(COACH_CONFIG_KEY);
    if (stored === null || typeof stored !== "object") {
      return { ...DEFAULT_COACH_CONFIG };
    }
    return {
      provider: isCoachProviderName(stored.provider)
        ? stored.provider
        : DEFAULT_COACH_CONFIG.provider,
      model:
        typeof stored.model === "string" && stored.model.trim() !== ""
          ? stored.model
          : DEFAULT_COACH_CONFIG.model,
      monthlyCapUsd:
        typeof stored.monthlyCapUsd === "number" &&
        Number.isFinite(stored.monthlyCapUsd) &&
        stored.monthlyCapUsd >= 0
          ? stored.monthlyCapUsd
          : DEFAULT_COACH_CONFIG.monthlyCapUsd,
    };
  }

  const coach = new Coach({
    provider: () => providerFactory(readConfig()),
    repo,
    catalog: exercises,
    log,
  });

  /** Message d'erreur si le plafond mensuel bloque un fournisseur payant. */
  function capError(): string | null {
    const cfg = readConfig();
    // Coût > 0 pour un million de tokens d'entrée : le fournisseur est payant.
    const paid =
      estimateCostUsd(cfg.provider, cfg.model, {
        inputTokens: 1_000_000,
        outputTokens: 0,
        cacheReadTokens: 0,
      }) > 0;
    if (!paid) return null;
    const summary = log.usageSummary(new Date().toISOString());
    if (summary.monthUsd < cfg.monthlyCapUsd) return null;
    return `plafond mensuel atteint (${summary.monthUsd.toFixed(2)} $ dépensés sur ${cfg.monthlyCapUsd.toFixed(2)} $) : le coach IA est désactivé jusqu'au mois prochain`;
  }

  /** Vérifie le plafond puis exécute l'appel au coach ; erreurs -> 402 ou 502. */
  async function runCoach<T>(
    reply: FastifyReply,
    fn: () => Promise<T>,
  ): Promise<T | FastifyReply> {
    const blocked = capError();
    if (blocked !== null) return reply.code(402).send({ error: blocked });
    try {
      return await fn();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return reply.code(502).send({ error: message });
    }
  }

  const songs = new SongLibrary(opts.songsDir ?? env.LAURENT_SONGS_DIR ?? DEFAULT_SONGS_DIR);

  const app = Fastify({ logger: opts.logger ?? false });

  app.addHook("onClose", async () => {
    db.close();
  });

  app.get("/api/health", async () => ({ ok: true, version: VERSION }));

  app.get("/api/kit", async () => ({ pads: TD4_PADS }));

  // --- Bibliothèque de morceaux Guitar Pro -------------------------------

  app.get<{ Querystring: { q?: string; limit?: number; offset?: number; rescan?: string } }>(
    "/api/songs",
    {
      schema: {
        querystring: {
          type: "object",
          properties: {
            q: { type: "string", maxLength: 200 },
            limit: { type: "integer", minimum: 1, maximum: 200, default: 50 },
            offset: { type: "integer", minimum: 0, default: 0 },
            rescan: { type: "string" },
          },
        },
      },
    },
    async (req) => {
      const available = await songs.available();
      if (req.query.rescan !== undefined || (available && songs.count === 0)) await songs.scan();
      else await songs.ensureScanned();
      const result = songs.search(req.query.q ?? "", req.query.limit ?? 50, req.query.offset ?? 0);
      return { dir: songs.rootDir, available, count: songs.count, ...result };
    },
  );

  app.get<{ Querystring: { path: string } }>(
    "/api/songs/file",
    {
      schema: {
        querystring: {
          type: "object",
          required: ["path"],
          properties: { path: { type: "string", minLength: 1, maxLength: 1000 } },
        },
      },
    },
    async (req, reply) => {
      const file = await songs.resolveFile(req.query.path);
      if (file === null) return reply.code(404).send({ error: "morceau introuvable" });
      return reply.type("application/octet-stream").send(createReadStream(file));
    },
  );

  app.get("/api/exercises", async () => ({ exercises }));

  // Programme de séance préparé à l'avance (un seul à la fois).
  const PRACTICE_PLAN_KEY = "practice-plan";
  app.get("/api/practice/plan", async () => ({
    plan: settings.get<PlannedPractice>(PRACTICE_PLAN_KEY),
  }));

  app.put<{ Body: unknown }>("/api/practice/plan", async (request, reply) => {
    const parsed = parsePlannedPractice(request.body, new Set(catalogById.keys()));
    if (!parsed.ok) return reply.code(400).send({ error: parsed.errors.join(" ; ") });
    settings.set(PRACTICE_PLAN_KEY, parsed.value);
    return { plan: parsed.value };
  });

  /** Marque le programme comme lancé : il n'est plus proposé ensuite. */
  app.post("/api/practice/plan/used", async (_request, reply) => {
    const plan = settings.get<PlannedPractice>(PRACTICE_PLAN_KEY);
    if (!plan) return reply.code(404).send({ error: "aucun programme prévu" });
    const used = { ...plan, usedIso: plan.usedIso ?? new Date().toISOString() };
    settings.set(PRACTICE_PLAN_KEY, used);
    return { plan: used };
  });

  app.get("/api/progress", async () => {
    const takesByExercise = new Map<string, TakeRecord[]>();
    for (const take of repo.listAll()) {
      const list = takesByExercise.get(take.exerciseId);
      if (list) list.push(take);
      else takesByExercise.set(take.exerciseId, [take]);
    }
    const progress: Record<string, ExerciseProgress> = {};
    for (const ex of exercises) {
      progress[ex.id] = recomputeProgress(ex, takesByExercise.get(ex.id) ?? []);
    }
    return { progress };
  });

  app.get<{ Params: { exerciseId: string } }>(
    "/api/progress/:exerciseId",
    async (request, reply) => {
      const ex = catalogById.get(request.params.exerciseId);
      if (!ex) {
        return reply.code(404).send({ error: "exercice inconnu" });
      }
      const progress = recomputeProgress(ex, repo.listByExercise(ex.id));
      return { progress };
    },
  );

  app.post<{ Body: PostTakeBody }>(
    "/api/takes",
    { schema: { body: takeBodySchema } },
    async (request, reply) => {
      const { take, stats, hits } = request.body;
      const ex = catalogById.get(take.exerciseId);
      if (!ex) {
        return reply.code(404).send({ error: "exercice inconnu" });
      }
      const existing = repo.listByExercise(ex.id);
      const before = recomputeProgress(ex, existing);
      // La décision est calculée avant l'insertion, à partir des prises existantes.
      const { progress, decision }: { progress: ExerciseProgress; decision: Decision } =
        applyTake(ex, before, take);
      const id = repo.insert(take, stats, hits);
      return reply.code(201).send({ id, progress, decision });
    },
  );

  app.get<{ Querystring: { exerciseId?: string; limit?: number } }>(
    "/api/takes",
    { schema: { querystring: takesQuerySchema } },
    async (request) => {
      const { exerciseId, limit } = request.query;
      const safeLimit = Math.min(limit ?? 50, 500);
      return { takes: repo.listRecent(safeLimit, exerciseId) };
    },
  );

  app.get<{ Params: { id: number } }>(
    "/api/takes/:id/stats",
    { schema: { params: idParamsSchema } },
    async (request, reply) => {
      const stats = repo.getStats(request.params.id);
      if (!stats) {
        return reply.code(404).send({ error: "prise inconnue" });
      }
      return { stats };
    },
  );

  app.delete<{ Params: { id: number } }>(
    "/api/takes/:id",
    { schema: { params: idParamsSchema } },
    async (request, reply) => {
      const deleted = repo.delete(request.params.id);
      if (!deleted) {
        return reply.code(404).send({ error: "prise inconnue" });
      }
      return reply.code(204).send();
    },
  );

  // --- Coach IA ---

  app.get("/api/coach/config", async () => ({
    config: readConfig(),
    providers: providerInfos(env),
  }));

  app.put<{ Body: CoachConfig }>(
    "/api/coach/config",
    { schema: { body: coachConfigBodySchema } },
    async (request) => {
      settings.set(COACH_CONFIG_KEY, request.body);
      return { config: readConfig() };
    },
  );

  app.get("/api/coach/usage", async () => {
    const config = readConfig();
    const summary = log.usageSummary(new Date().toISOString());
    return {
      ...summary,
      cap: config.monthlyCapUsd,
      capReached: summary.monthUsd >= config.monthlyCapUsd,
    };
  });

  app.post<{ Body: { minutes: number } }>(
    "/api/coach/plan",
    { schema: { body: coachPlanBodySchema } },
    async (request, reply) =>
      runCoach(reply, () =>
        coach.planSession({ minutes: request.body.minutes }),
      ),
  );

  app.post<{ Body: { exerciseId: string; takeId?: number } }>(
    "/api/coach/next",
    { schema: { body: coachNextBodySchema } },
    async (request, reply) => {
      const { exerciseId, takeId } = request.body;
      if (!catalogById.has(exerciseId)) {
        return reply.code(404).send({ error: "exercice inconnu" });
      }
      if (takeId !== undefined && repo.getStats(takeId) === null) {
        return reply.code(404).send({ error: "prise inconnue" });
      }
      return runCoach(reply, () => coach.nextStep({ exerciseId, takeId }));
    },
  );

  app.post<{ Body: { request: string } }>(
    "/api/coach/generate",
    { schema: { body: coachGenerateBodySchema } },
    async (request, reply) =>
      runCoach(reply, async () => {
        const generated = await coach.generateExercise({
          request: request.body.request,
        });
        const id = makeGeneratedId(catalogById);
        const exercise = exerciseFromGenerated(generated, id);
        generatedRepo.insert(exercise);
        exercises.push(exercise);
        catalogById.set(exercise.id, exercise);
        return exercise;
      }),
  );

  app.post<{ Body: { sinceIso: string } }>(
    "/api/coach/debrief",
    { schema: { body: coachDebriefBodySchema } },
    async (request, reply) =>
      runCoach(reply, () =>
        coach.debrief({ sinceIso: request.body.sinceIso }),
      ),
  );

  return app;
}
