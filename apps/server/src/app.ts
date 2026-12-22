/**
 * Application Fastify du serveur local de Laurent : catalogue d'exercices,
 * progression et historique des prises (SQLite).
 */
import Fastify from "fastify";
import type { FastifyInstance } from "fastify";
import {
  TD4_PADS,
  applyTake,
  buildCatalog,
  initialProgress,
  replayHistory,
} from "@laurent/core";
import type {
  Decision,
  Exercise,
  ExerciseProgress,
  PlayedHit,
  TakeRecord,
  TakeStats,
} from "@laurent/core";
import { TakeRepository, openDb } from "./db.ts";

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

function recomputeProgress(
  ex: Exercise,
  takes: TakeRecord[],
): ExerciseProgress {
  return takes.length === 0 ? initialProgress(ex) : replayHistory(ex, takes);
}

export interface BuildAppOptions {
  dbPath: string;
  logger?: boolean;
}

/** Construit l'application Fastify branchée sur la base SQLite donnée. */
export function buildApp(opts: BuildAppOptions): FastifyInstance {
  const db = openDb(opts.dbPath);
  const repo = new TakeRepository(db);

  // Catalogue calculé une fois et indexé par identifiant.
  const catalog = buildCatalog();
  const catalogById = new Map<string, Exercise>(
    catalog.map((ex) => [ex.id, ex]),
  );

  const app = Fastify({ logger: opts.logger ?? false });

  app.addHook("onClose", async () => {
    db.close();
  });

  app.get("/api/health", async () => ({ ok: true, version: VERSION }));

  app.get("/api/kit", async () => ({ pads: TD4_PADS }));

  app.get("/api/exercises", async () => ({ exercises: catalog }));

  app.get("/api/progress", async () => {
    const takesByExercise = new Map<string, TakeRecord[]>();
    for (const take of repo.listAll()) {
      const list = takesByExercise.get(take.exerciseId);
      if (list) list.push(take);
      else takesByExercise.set(take.exerciseId, [take]);
    }
    const progress: Record<string, ExerciseProgress> = {};
    for (const ex of catalog) {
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

  return app;
}
