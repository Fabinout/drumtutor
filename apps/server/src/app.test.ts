import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { validateDrumBody } from "@laurent/core";
import type { PlayedHit, TakeRecord, TakeStats } from "@laurent/core";
import { buildApp } from "./app.ts";
import { FakeProvider } from "./coach/llm.ts";
import type { LlmProvider, LlmRequest, LlmResponse } from "./coach/llm.ts";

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
    offWindow: 0,
    offWindowMeanMs: null,
    ...overrides,
  };
}

function makeHits(): PlayedHit[] {
  return [
    { timeMs: 10, pad: "hihat", articulation: "closed", velocity: 100 },
    { timeMs: 20, pad: "kick", articulation: "hit", velocity: 110 },
  ];
}

async function postTakeOn(
  target: FastifyInstance,
  take: TakeRecord,
  stats: TakeStats = makeStats(),
  hits?: PlayedHit[],
) {
  return target.inject({
    method: "POST",
    url: "/api/takes",
    payload: { take, stats, ...(hits ? { hits } : {}) },
  });
}

async function postTake(
  take: TakeRecord,
  stats: TakeStats = makeStats(),
  hits?: PlayedHit[],
) {
  return postTakeOn(app, take, stats, hits);
}

describe("serveur local", () => {
  it("enregistre un programme prévu, le refuse s'il est invalide et le marque lancé", async () => {
    const empty = await app.inject({ method: "GET", url: "/api/practice/plan" });
    expect(empty.json()).toEqual({ plan: null });

    const bad = await app.inject({
      method: "PUT",
      url: "/api/practice/plan",
      payload: { title: "x", session: { blocks: [{ kind: "warmup", label: "A", minutes: 2, goal: "", exerciseId: "nope" }] } },
    });
    expect(bad.statusCode).toBe(400);

    const put = await app.inject({
      method: "PUT",
      url: "/api/practice/plan",
      payload: {
        title: "Placement lent",
        session: { blocks: [{ kind: "warmup", label: "Noires", minutes: 2, goal: "", exerciseId: "time-noires-hk", bpm: 60 }] },
      },
    });
    expect(put.statusCode).toBe(200);
    const used = await app.inject({ method: "POST", url: "/api/practice/plan/used" });
    expect(used.json().plan.usedIso).toEqual(expect.any(String));
    const after = await app.inject({ method: "GET", url: "/api/practice/plan" });
    expect(after.json().plan.title).toBe("Placement lent");
  });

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

const VALID_GENERATED_BODY =
  "(K H).8 H.8 (S H).8 H.8 (K H).8 (K H).8 (S H).8 H.8 | (K H).8 H.8 (S H).8 H.8 (K H).8 (K H).8 S.8 T1.8 |";

function validPlan(): Record<string, unknown> {
  return {
    message: "Séance groove et endurance.",
    focus: "Stabilité du tempo",
    blocks: [
      { exerciseId: "rud-singles", minutes: 5, goal: "Échauffement" },
      { exerciseId: EXERCISE_ID, minutes: 15, goal: "Groove de base" },
      { exerciseId: "endu-rock-1-3-170", minutes: 10, goal: "Endurance" },
    ],
  };
}

function customProvider(
  name: LlmProvider["name"],
  model: string,
  responder: (req: LlmRequest) => string,
  usage: LlmResponse["usage"] = {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
  },
  onCall?: () => void,
): LlmProvider {
  return {
    name,
    model,
    async complete(req: LlmRequest): Promise<LlmResponse> {
      onCall?.();
      return { text: responder(req), model, usage };
    },
  };
}

describe("coach IA", () => {
  let coachApp: FastifyInstance | null = null;

  afterEach(async () => {
    if (coachApp !== null) {
      await coachApp.close();
      coachApp = null;
    }
  });

  it("planifie une séance valide avec un FakeProvider", async () => {
    const requests: LlmRequest[] = [];
    coachApp = buildApp({
      dbPath: ":memory:",
      providerFactory: () =>
        new FakeProvider((req) => {
          requests.push(req);
          return JSON.stringify(validPlan());
        }),
    });

    const res = await coachApp.inject({
      method: "POST",
      url: "/api/coach/plan",
      payload: { minutes: 30 },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      message: "Séance groove et endurance.",
      focus: "Stabilité du tempo",
    });
    expect(res.json().blocks).toHaveLength(3);

    expect(requests).toHaveLength(1);
    expect(requests[0].effort).toBe("medium");
    expect(requests[0].maxTokens).toBe(4000);
    expect(requests[0].system).toContain("Tu es Laurent, professeur de batterie");
    expect(requests[0].system).toContain("## Profil musical");
    expect(requests[0].system).toContain("## Règles de notation alphaTex");
    expect(requests[0].system).toContain(
      `${EXERCISE_ID} | groove | 1 |`,
    );
    expect(requests[0].user).toContain("30 minutes");
    expect(requests[0].user).toContain("Réponds uniquement avec l'objet JSON");

    const usage = await coachApp.inject({
      method: "GET",
      url: "/api/coach/usage",
    });
    expect(usage.statusCode).toBe(200);
    expect(usage.json()).toMatchObject({
      todayUsd: 0,
      monthUsd: 0,
      calls: 1,
      cap: 10,
      capReached: false,
    });
    expect(usage.json().byKind.plan).toEqual({ calls: 1, usd: 0 });
  });

  it("relance une fois après une réponse invalide puis accepte la seconde", async () => {
    const requests: LlmRequest[] = [];
    let calls = 0;
    coachApp = buildApp({
      dbPath: ":memory:",
      providerFactory: () =>
        new FakeProvider((req) => {
          requests.push(req);
          calls++;
          return calls === 1
            ? JSON.stringify({ message: "Plan incomplet", focus: "x", blocks: [] })
            : JSON.stringify(validPlan());
        }),
    });

    const res = await coachApp.inject({
      method: "POST",
      url: "/api/coach/plan",
      payload: { minutes: 30 },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().blocks).toHaveLength(3);
    expect(calls).toBe(2);
    expect(requests[1].user).toContain("Erreurs à corriger");
    expect(requests[1].user).toContain("blocks : 3 à 6 blocs attendus");

    const usage = await coachApp.inject({
      method: "GET",
      url: "/api/coach/usage",
    });
    expect(usage.json().calls).toBe(2);
  });

  it("renvoie 502 après deux réponses invalides", async () => {
    let calls = 0;
    coachApp = buildApp({
      dbPath: ":memory:",
      providerFactory: () =>
        new FakeProvider(() => {
          calls++;
          return "Désolé, je ne peux pas répondre en JSON.";
        }),
    });

    const res = await coachApp.inject({
      method: "POST",
      url: "/api/coach/plan",
      payload: { minutes: 30 },
    });
    expect(res.statusCode).toBe(502);
    expect(res.json().error).toContain("Réponse du coach invalide");
    expect(calls).toBe(2);
  });

  it("renvoie 502 avec le message français quand le fournisseur échoue", async () => {
    coachApp = buildApp({
      dbPath: ":memory:",
      providerFactory: () => ({
        name: "fake",
        model: "fake",
        async complete(): Promise<LlmResponse> {
          throw new Error("fournisseur injoignable");
        },
      }),
    });

    const res = await coachApp.inject({
      method: "POST",
      url: "/api/coach/plan",
      payload: { minutes: 30 },
    });
    expect(res.statusCode).toBe(502);
    expect(res.json()).toEqual({ error: "fournisseur injoignable" });
  });

  it("décide de l'exercice suivant avec les stats complètes de la prise", async () => {
    const requests: LlmRequest[] = [];
    coachApp = buildApp({
      dbPath: ":memory:",
      providerFactory: () =>
        new FakeProvider((req) => {
          requests.push(req);
          return JSON.stringify({
            action: "continue",
            exerciseId: EXERCISE_ID,
            bpm: 75,
            mode: "direct",
            message: "Continue au même tempo.",
          });
        }),
    });

    const created = await postTakeOn(coachApp, makeTake(), makeStats({ total: 77 }));
    expect(created.statusCode).toBe(201);
    const takeId = created.json().id as number;

    const res = await coachApp.inject({
      method: "POST",
      url: "/api/coach/next",
      payload: { exerciseId: EXERCISE_ID, takeId },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ action: "continue", bpm: 75 });
    expect(requests[0].effort).toBe("low");
    expect(requests[0].maxTokens).toBe(1500);
    expect(requests[0].user).toContain("perPad");
    expect(requests[0].user).toContain("perSixteenth");
    expect(requests[0].user).toContain('"total":77');

    const unknown = await coachApp.inject({
      method: "POST",
      url: "/api/coach/next",
      payload: { exerciseId: "exercice-inconnu" },
    });
    expect(unknown.statusCode).toBe(404);
  });

  it("génère un exercice jouable, visible dans le catalogue et acceptant une prise", async () => {
    coachApp = buildApp({
      dbPath: ":memory:",
      providerFactory: () =>
        new FakeProvider(() =>
          JSON.stringify({
            title: "Punk simple en croches",
            focus: "Garder le charleston régulier",
            category: "groove",
            level: 2,
            body: VALID_GENERATED_BODY,
            tempoStart: 90,
            tempoTarget: 150,
            sticking: "D G D G",
          }),
        ),
    });

    const before = await coachApp.inject({ method: "GET", url: "/api/exercises" });
    const beforeCount = (before.json().exercises as { id: string }[]).length;

    const res = await coachApp.inject({
      method: "POST",
      url: "/api/coach/generate",
      payload: { request: "Un groove punk simple en croches" },
    });
    expect(res.statusCode).toBe(200);
    const exercise = res.json() as {
      id: string;
      body: string;
      tags: string[];
      tempo: { start: number; target: number; stepUp: number; stepDown: number };
      pass: { minScore: number; consecutive: number };
      sticking?: string;
    };
    expect(exercise.id).toMatch(/^gen-\d{8}-[a-z0-9]{4}$/);
    expect(exercise.tags).toEqual(["ia"]);
    expect(exercise.tempo).toEqual({ start: 90, target: 150, stepUp: 4, stepDown: 6 });
    expect(exercise.pass).toEqual({ minScore: 85, consecutive: 2 });
    expect(exercise.sticking).toBe("D G D G");
    expect(validateDrumBody(exercise.body).ok).toBe(true);

    const list = await coachApp.inject({ method: "GET", url: "/api/exercises" });
    const ids = (list.json().exercises as { id: string }[]).map((ex) => ex.id);
    expect(ids).toContain(exercise.id);
    expect(ids).toHaveLength(beforeCount + 1);

    const progress = await coachApp.inject({
      method: "GET",
      url: `/api/progress/${exercise.id}`,
    });
    expect(progress.statusCode).toBe(200);
    expect(progress.json().progress).toMatchObject({
      exerciseId: exercise.id,
      currentBpm: 90,
      takes: 0,
    });

    const take = await postTakeOn(
      coachApp,
      makeTake({ exerciseId: exercise.id, bpm: 90 }),
      makeStats(),
    );
    expect(take.statusCode).toBe(201);
    expect(take.json().progress.takes).toBe(1);

    const progressAfter = await coachApp.inject({
      method: "GET",
      url: `/api/progress/${exercise.id}`,
    });
    expect(progressAfter.json().progress.takes).toBe(1);
  });

  it("compte l'usage et refuse (402) au-delà du plafond mensuel pour un fournisseur payant", async () => {
    let calls = 0;
    coachApp = buildApp({
      dbPath: ":memory:",
      env: {},
      providerFactory: () =>
        customProvider(
          "anthropic",
          "claude-opus-5-5",
          () => JSON.stringify(validPlan()),
          { inputTokens: 1_000_000, outputTokens: 100_000, cacheReadTokens: 0 },
          () => {
            calls++;
          },
        ),
    });

    const config = await coachApp.inject({
      method: "PUT",
      url: "/api/coach/config",
      payload: {
        provider: "anthropic",
        model: "claude-opus-5-5",
        monthlyCapUsd: 0.01,
      },
    });
    expect(config.statusCode).toBe(200);

    const first = await coachApp.inject({
      method: "POST",
      url: "/api/coach/plan",
      payload: { minutes: 30 },
    });
    expect(first.statusCode).toBe(200);
    expect(calls).toBe(1);

    const usage = await coachApp.inject({
      method: "GET",
      url: "/api/coach/usage",
    });
    expect(usage.statusCode).toBe(200);
    const summary = usage.json() as {
      todayUsd: number;
      monthUsd: number;
      calls: number;
      cap: number;
      capReached: boolean;
      byKind: Record<string, { calls: number; usd: number }>;
    };
    expect(summary.todayUsd).toBeCloseTo(6);
    expect(summary.monthUsd).toBeCloseTo(6);
    expect(summary.calls).toBe(1);
    expect(summary.cap).toBe(0.01);
    expect(summary.capReached).toBe(true);
    expect(summary.byKind.plan.calls).toBe(1);
    expect(summary.byKind.plan.usd).toBeCloseTo(6);

    const blocked = await coachApp.inject({
      method: "POST",
      url: "/api/coach/plan",
      payload: { minutes: 30 },
    });
    expect(blocked.statusCode).toBe(402);
    expect(blocked.json().error).toBeTypeOf("string");
    expect(calls).toBe(1);

    // En relevant le plafond, le coach redevient disponible.
    await coachApp.inject({
      method: "PUT",
      url: "/api/coach/config",
      payload: {
        provider: "anthropic",
        model: "claude-opus-5-5",
        monthlyCapUsd: 100,
      },
    });
    const allowedAgain = await coachApp.inject({
      method: "POST",
      url: "/api/coach/plan",
      payload: { minutes: 30 },
    });
    expect(allowedAgain.statusCode).toBe(200);
    expect(calls).toBe(2);
  });

  it("expose la config et les fournisseurs sans jamais renvoyer de clé", async () => {
    const secrets = {
      anthropic: "sk-ant-secret-xyz",
      umans: "umans-secret-abc",
    };
    coachApp = buildApp({
      dbPath: ":memory:",
      env: {
        ANTHROPIC_API_KEY: secrets.anthropic,
        UMANS_API_KEY: secrets.umans,
      },
    });

    const res = await coachApp.inject({
      method: "GET",
      url: "/api/coach/config",
    });
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toContain(secrets.anthropic);
    expect(res.body).not.toContain(secrets.umans);
    const body = res.json() as {
      config: { provider: string; model: string; monthlyCapUsd: number };
      providers: {
        name: string;
        label: string;
        configured: boolean;
        models: string[];
      }[];
    };
    expect(body.config).toEqual({
      provider: "umans-cli",
      model: "umans-flash",
      monthlyCapUsd: 10,
    });
    const byName = new Map(body.providers.map((p) => [p.name, p]));
    expect(byName.get("anthropic")).toMatchObject({
      configured: true,
      models: ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"],
    });
    expect(byName.get("umans")).toMatchObject({
      configured: true,
      models: ["umans-flash", "umans-coder"],
    });
    expect(byName.get("claude-cli")).toMatchObject({
      configured: true,
      models: ["default"],
    });
    expect(byName.get("umans-cli")).toMatchObject({
      configured: true,
      models: ["umans-flash", "umans-coder"],
    });

    const updated = await coachApp.inject({
      method: "PUT",
      url: "/api/coach/config",
      payload: {
        provider: "anthropic",
        model: "claude-sonnet-5-5",
        monthlyCapUsd: 5,
      },
    });
    expect(updated.statusCode).toBe(200);
    const after = await coachApp.inject({
      method: "GET",
      url: "/api/coach/config",
    });
    expect(after.body).not.toContain(secrets.anthropic);
    expect(after.json().config).toEqual({
      provider: "anthropic",
      model: "claude-sonnet-5-5",
      monthlyCapUsd: 5,
    });

    const invalid = await coachApp.inject({
      method: "PUT",
      url: "/api/coach/config",
      payload: { provider: "inconnu", model: "x", monthlyCapUsd: 5 },
    });
    expect(invalid.statusCode).toBe(400);
  });

  it("signale les fournisseurs à clé non configurés quand l'environnement est vide", async () => {
    coachApp = buildApp({ dbPath: ":memory:", env: {} });
    const res = await coachApp.inject({
      method: "GET",
      url: "/api/coach/config",
    });
    expect(res.statusCode).toBe(200);
    const providers = res.json().providers as {
      name: string;
      configured: boolean;
    }[];
    const byName = new Map(providers.map((p) => [p.name, p.configured]));
    expect(byName.get("anthropic")).toBe(false);
    expect(byName.get("umans")).toBe(false);
    expect(byName.get("claude-cli")).toBe(true);
    expect(byName.get("umans-cli")).toBe(true);
  });
});
