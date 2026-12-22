import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import type { PlayedHit, TakeRecord, TakeStats } from "@laurent/core";
import { buildApp } from "./app.ts";

const EXERCISE_ID = "groove-h8-1-3";

let app: FastifyInstance;
let dateSeq = 0;

beforeEach(() => {
  app = buildApp({ dbPath: ":memory:" });
  dateSeq = 0;
});

afterEach(async () => {
  await app.close();
});

function nextDate(): string {
  dateSeq++;
  return new Date(Date.UTC(2026, 0, 1, 0, 0, dateSeq)).toISOString();
}

function makeTake(overrides: Partial<TakeRecord> = {}): TakeRecord {
  return {
    exerciseId: EXERCISE_ID,
    dateIso: nextDate(),
    bpm: 70,
    mode: "direct",
    score: 92,
    hitRate: 1,
    meanOffsetMs: 3,
    stdMs: 8,
    driftMsPerBar: 0.2,
    ...overrides,
  };
}

function makeStats(overrides: Partial<TakeStats> = {}): TakeStats {
  return {
    score: 92,
    total: 100,
    hit: 100,
    perfect: 90,
    good: 8,
    ok: 2,
    miss: 0,
    extras: 0,
    hitRate: 1,
    meanOffsetMs: 3,
    stdMs: 8,
    driftMsPerBar: 0.2,
    perPad: {},
    perSixteenth: [],
    articulationErrors: 0,
    ...overrides,
  };
}

function makeHits(): PlayedHit[] {
  return [
    { timeMs: 10, pad: "hihat", articulation: "closed", velocity: 100 },
    { timeMs: 20, pad: "kick", articulation: "hit", velocity: 110 },
  ];
}

async function postTake(
  take: TakeRecord,
  stats: TakeStats = makeStats(),
  hits?: PlayedHit[],
) {
  return app.inject({
    method: "POST",
    url: "/api/takes",
    payload: { take, stats, ...(hits ? { hits } : {}) },
  });
}

describe("serveur local", () => {
  it("répond au health check", async () => {
    const res = await app.inject({ method: "GET", url: "/api/health" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true, version: "0.1.0" });
  });

  it("sert le kit et un catalogue non vide", async () => {
    const kit = await app.inject({ method: "GET", url: "/api/kit" });
    expect(kit.statusCode).toBe(200);
    expect(kit.json().pads.length).toBeGreaterThan(0);

    const res = await app.inject({ method: "GET", url: "/api/exercises" });
    expect(res.statusCode).toBe(200);
    const { exercises } = res.json() as { exercises: { id: string }[] };
    expect(exercises.length).toBeGreaterThan(0);
    expect(exercises.some((ex) => ex.id === EXERCISE_ID)).toBe(true);
  });

  it("renvoie la progression initiale pour tous les exercices", async () => {
    const res = await app.inject({ method: "GET", url: "/api/progress" });
    expect(res.statusCode).toBe(200);
    const { progress } = res.json() as {
      progress: Record<string, { phase: string; currentBpm: number; takes: number }>;
    };
    expect(progress[EXERCISE_ID]).toMatchObject({
      exerciseId: EXERCISE_ID,
      currentBpm: 70,
      phase: "discovery",
      takes: 0,
      mastered: false,
    });
    expect(Object.keys(progress).length).toBeGreaterThan(0);

    const single = await app.inject({
      method: "GET",
      url: `/api/progress/${EXERCISE_ID}`,
    });
    expect(single.statusCode).toBe(200);
    expect(single.json().progress.currentBpm).toBe(70);

    const unknown = await app.inject({
      method: "GET",
      url: "/api/progress/exercice-inconnu",
    });
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json().error).toBeTypeOf("string");
  });

  it("enregistre une prise valide et renvoie la décision", async () => {
    const res = await postTake(makeTake(), makeStats(), makeHits());
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.id).toBeTypeOf("number");
    expect(body.progress.takes).toBe(1);
    expect(body.progress.passStreak).toBe(1);
    expect(body.decision.kind).toBe("repeat");
  });

  it("passe en consolidation après deux prises réussies en direct", async () => {
    const first = await postTake(makeTake());
    expect(first.statusCode).toBe(201);
    expect(first.json().progress.phase).toBe("discovery");

    const second = await postTake(makeTake());
    expect(second.statusCode).toBe(201);
    expect(second.json().progress.phase).toBe("consolidation");
    expect(second.json().decision).toMatchObject({
      kind: "nextPhase",
      phase: "consolidation",
    });
  });

  it("refuse un corps invalide (400) et un exercice inconnu (404)", async () => {
    const invalidMode = await app.inject({
      method: "POST",
      url: "/api/takes",
      payload: {
        take: { ...makeTake(), mode: "hasard" },
        stats: makeStats(),
      },
    });
    expect(invalidMode.statusCode).toBe(400);

    const badScore = await app.inject({
      method: "POST",
      url: "/api/takes",
      payload: { take: { ...makeTake(), score: 150 }, stats: makeStats() },
    });
    expect(badScore.statusCode).toBe(400);

    const badBpm = await app.inject({
      method: "POST",
      url: "/api/takes",
      payload: { take: { ...makeTake(), bpm: 10 }, stats: makeStats() },
    });
    expect(badBpm.statusCode).toBe(400);

    const missingStats = await app.inject({
      method: "POST",
      url: "/api/takes",
      payload: { take: makeTake() },
    });
    expect(missingStats.statusCode).toBe(400);

    const unknown = await postTake(makeTake({ exerciseId: "exercice-inconnu" }));
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json().error).toBeTypeOf("string");
  });

  it("liste les prises les plus récentes d'abord", async () => {
    const first = await postTake(makeTake());
    const second = await postTake(makeTake());
    const other = await postTake(makeTake({ exerciseId: "rud-singles" }));

    const filtered = await app.inject({
      method: "GET",
      url: `/api/takes?exerciseId=${EXERCISE_ID}&limit=1`,
    });
    expect(filtered.statusCode).toBe(200);
    const one = filtered.json().takes as (TakeRecord & { id: number })[];
    expect(one).toHaveLength(1);
    expect(one[0].exerciseId).toBe(EXERCISE_ID);
    // La plus récente des deux prises de l'exercice.
    expect(one[0].id).toBe(second.json().id);
    expect(one[0].id).not.toBe(first.json().id);

    const all = await app.inject({ method: "GET", url: "/api/takes" });
    expect(all.statusCode).toBe(200);
    const takes = all.json().takes as { id: number }[];
    expect(takes).toHaveLength(3);
    // La prise « rud-singles » est la plus récente.
    expect(takes[0].id).toBe(other.json().id);
  });

  it("renvoie les statistiques d'une prise", async () => {
    const stats = makeStats({ total: 42, extras: 3 });
    const created = await postTake(makeTake(), stats);
    const id = created.json().id as number;

    const res = await app.inject({
      method: "GET",
      url: `/api/takes/${id}/stats`,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().stats).toEqual(stats);

    const missing = await app.inject({
      method: "GET",
      url: "/api/takes/99999/stats",
    });
    expect(missing.statusCode).toBe(404);
  });

  it("supprime une prise puis recalcule la progression", async () => {
    const first = await postTake(makeTake());
    const second = await postTake(makeTake());
    const secondId = second.json().id as number;
    expect(second.json().progress.phase).toBe("consolidation");

    const del = await app.inject({
      method: "DELETE",
      url: `/api/takes/${secondId}`,
    });
    expect(del.statusCode).toBe(204);

    const progressRes = await app.inject({
      method: "GET",
      url: `/api/progress/${EXERCISE_ID}`,
    });
    expect(progressRes.statusCode).toBe(200);
    expect(progressRes.json().progress).toMatchObject({
      phase: "discovery",
      takes: 1,
      passStreak: 1,
    });

    const globalRes = await app.inject({ method: "GET", url: "/api/progress" });
    expect(globalRes.json().progress[EXERCISE_ID]).toMatchObject({
      phase: "discovery",
      takes: 1,
    });

    const takeList = await app.inject({
      method: "GET",
      url: `/api/takes?exerciseId=${EXERCISE_ID}`,
    });
    const takes = takeList.json().takes as { id: number }[];
    expect(takes).toHaveLength(1);
    expect(takes[0].id).toBe(first.json().id);

    const again = await app.inject({
      method: "DELETE",
      url: `/api/takes/${secondId}`,
    });
    expect(again.statusCode).toBe(404);

    const statsGone = await app.inject({
      method: "GET",
      url: `/api/takes/${secondId}/stats`,
    });
    expect(statsGone.statusCode).toBe(404);
  });
});
