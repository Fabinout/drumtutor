/**
 * Persistance SQLite (module intégré `node:sqlite`, Node >= 23).
 * Une seule table `takes` : une ligne par prise jouée, avec ses statistiques
 * complètes et, en option, les coups joués.
 */
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Exercise, PlayedHit, TakeRecord, TakeStats } from "@laurent/core";

/** Fournisseur configuré pour le coach IA. */
export type CoachProviderName = "anthropic" | "umans" | "claude-cli" | "umans-cli";

export interface CoachConfig {
  provider: CoachProviderName;
  model: string;
  monthlyCapUsd: number;
}

export const DEFAULT_COACH_CONFIG: CoachConfig = {
  provider: "umans-cli",
  model: "umans-flash",
  monthlyCapUsd: 10,
};

/** Migrations versionnées : la version courante est stockée dans PRAGMA user_version. */
const MIGRATIONS: readonly string[] = [
  // Migration 1 : table des prises.
  `
  CREATE TABLE takes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    exercise_id TEXT NOT NULL,
    date_iso TEXT NOT NULL,
    bpm REAL NOT NULL,
    mode TEXT NOT NULL CHECK(mode IN ('direct','blind')),
    score REAL NOT NULL,
    hit_rate REAL NOT NULL,
    mean_offset_ms REAL,
    std_ms REAL,
    drift_ms_per_bar REAL,
    stats_json TEXT NOT NULL,
    hits_json TEXT
  );
  CREATE INDEX idx_takes_exercise_date ON takes (exercise_id, date_iso);
  `,
  // Migration 2 : journal du coach, réglages et exercices générés.
  `
  CREATE TABLE coach_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    date_iso TEXT NOT NULL,
    kind TEXT NOT NULL,
    provider TEXT NOT NULL,
    model TEXT NOT NULL,
    input_tokens INTEGER NOT NULL,
    output_tokens INTEGER NOT NULL,
    cache_read_tokens INTEGER NOT NULL,
    cost_usd REAL NOT NULL,
    duration_ms INTEGER NOT NULL,
    ok INTEGER NOT NULL,
    error TEXT,
    request_excerpt TEXT,
    response_excerpt TEXT
  );
  CREATE INDEX idx_coach_log_date ON coach_log (date_iso);
  CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  CREATE TABLE generated_exercises (
    id TEXT PRIMARY KEY,
    date_iso TEXT NOT NULL,
    json TEXT NOT NULL
  );
  `,
];

/** Applique les migrations non encore appliquées, chacune dans sa transaction. */
function migrate(db: DatabaseSync): void {
  const row = db.prepare("PRAGMA user_version").get();
  const current = row === undefined ? 0 : Number(row.user_version);
  for (let index = current; index < MIGRATIONS.length; index++) {
    const version = index + 1;
    db.exec("BEGIN");
    try {
      db.exec(MIGRATIONS[index]);
      db.exec(`PRAGMA user_version = ${version}`);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
}

/**
 * Ouvre (ou crée) la base à l'emplacement donné. ":memory:" crée une base
 * éphémère en mémoire, sans dossier parent ni WAL.
 */
export function openDb(path: string): DatabaseSync {
  const inMemory = path === ":memory:";
  if (!inMemory) mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  if (!inMemory) db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA foreign_keys = ON");
  migrate(db);
  return db;
}

/** Ligne brute de la table `takes` (snake_case). */
interface TakeRow {
  id: number;
  exercise_id: string;
  date_iso: string;
  bpm: number;
  mode: string;
  score: number;
  hit_rate: number;
  mean_offset_ms: number | null;
  std_ms: number | null;
  drift_ms_per_bar: number | null;
  stats_json: string;
  hits_json: string | null;
}

function toTakeRecord(row: TakeRow): TakeRecord {
  return {
    exerciseId: row.exercise_id,
    dateIso: row.date_iso,
    bpm: row.bpm,
    mode: row.mode === "blind" ? "blind" : "direct",
    score: row.score,
    hitRate: row.hit_rate,
    meanOffsetMs: row.mean_offset_ms,
    stdMs: row.std_ms,
    driftMsPerBar: row.drift_ms_per_bar,
  };
}

function asTakeRow(row: Record<string, unknown>): TakeRow {
  return row as unknown as TakeRow;
}

const TAKE_COLUMNS =
  "exercise_id, date_iso, bpm, mode, score, hit_rate, mean_offset_ms, std_ms, drift_ms_per_bar";

/** Accès typé à la table `takes` avec des requêtes préparées. */
export class TakeRepository {
  private readonly insertStmt;
  private readonly byExerciseStmt;
  private readonly allStmt;
  private readonly recentStmt;
  private readonly recentByExerciseStmt;
  private readonly deleteStmt;
  private readonly statsStmt;

  constructor(db: DatabaseSync) {
    this.insertStmt = db.prepare(
      `INSERT INTO takes (${TAKE_COLUMNS}, stats_json, hits_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    this.byExerciseStmt = db.prepare(
      `SELECT ${TAKE_COLUMNS} FROM takes
       WHERE exercise_id = ? ORDER BY date_iso ASC, id ASC`,
    );
    this.allStmt = db.prepare(
      `SELECT ${TAKE_COLUMNS} FROM takes ORDER BY date_iso ASC, id ASC`,
    );
    this.recentStmt = db.prepare(
      `SELECT id, ${TAKE_COLUMNS} FROM takes
       ORDER BY date_iso DESC, id DESC LIMIT ?`,
    );
    this.recentByExerciseStmt = db.prepare(
      `SELECT id, ${TAKE_COLUMNS} FROM takes
       WHERE exercise_id = ? ORDER BY date_iso DESC, id DESC LIMIT ?`,
    );
    this.deleteStmt = db.prepare("DELETE FROM takes WHERE id = ?");
    this.statsStmt = db.prepare("SELECT stats_json FROM takes WHERE id = ?");
  }

  /** Insère une prise et retourne son identifiant. */
  insert(take: TakeRecord, stats: TakeStats, hits?: PlayedHit[]): number {
    const result = this.insertStmt.run(
      take.exerciseId,
      take.dateIso,
      take.bpm,
      take.mode,
      take.score,
      take.hitRate,
      take.meanOffsetMs,
      take.stdMs,
      take.driftMsPerBar,
      JSON.stringify(stats),
      hits === undefined ? null : JSON.stringify(hits),
    );
    return Number(result.lastInsertRowid);
  }

  /** Prises d'un exercice, en ordre chronologique. */
  listByExercise(exerciseId: string): TakeRecord[] {
    return this.byExerciseStmt
      .all(exerciseId)
      .map((row) => toTakeRecord(asTakeRow(row)));
  }

  /** Prises les plus récentes d'abord, éventuellement filtrées par exercice. */
  listRecent(limit: number, exerciseId?: string): (TakeRecord & { id: number })[] {
    const rows =
      exerciseId === undefined
        ? this.recentStmt.all(limit)
        : this.recentByExerciseStmt.all(exerciseId, limit);
    return rows.map((row) => {
      const take = asTakeRow(row);
      return { id: take.id, ...toTakeRecord(take) };
    });
  }

  /** Toutes les prises, en ordre chronologique. */
  listAll(): TakeRecord[] {
    return this.allStmt.all().map((row) => toTakeRecord(asTakeRow(row)));
  }

  /** Supprime une prise ; retourne true si une ligne a été supprimée. */
  delete(id: number): boolean {
    const result = this.deleteStmt.run(id);
    return Number(result.changes) > 0;
  }

  /** Statistiques complètes d'une prise, ou null si elle n'existe pas. */
  getStats(id: number): TakeStats | null {
    const row = this.statsStmt.get(id);
    if (row === undefined) return null;
    return JSON.parse(String(row.stats_json)) as TakeStats;
  }
}

/** Entrée du journal des appels au coach IA. */
export interface CoachLogEntry {
  dateIso: string;
  kind: string;
  provider: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  costUsd: number;
  durationMs: number;
  ok: boolean;
  error?: string | null;
  requestExcerpt?: string | null;
  responseExcerpt?: string | null;
}

/** Ligne relue du journal des appels au coach IA. */
export interface CoachLogRecord {
  id: number;
  dateIso: string;
  kind: string;
  provider: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  costUsd: number;
  durationMs: number;
  ok: boolean;
  error: string | null;
  requestExcerpt: string | null;
  responseExcerpt: string | null;
}

export interface UsageSummary {
  todayUsd: number;
  monthUsd: number;
  calls: number;
  byKind: Record<string, { calls: number; usd: number }>;
}

interface CoachLogRow {
  id: number;
  date_iso: string;
  kind: string;
  provider: string;
  model: string;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cost_usd: number;
  duration_ms: number;
  ok: number;
  error: string | null;
  request_excerpt: string | null;
  response_excerpt: string | null;
}

function toCoachLogRecord(row: CoachLogRow): CoachLogRecord {
  return {
    id: row.id,
    dateIso: row.date_iso,
    kind: row.kind,
    provider: row.provider,
    model: row.model,
    inputTokens: row.input_tokens,
    outputTokens: row.output_tokens,
    cacheReadTokens: row.cache_read_tokens,
    costUsd: row.cost_usd,
    durationMs: row.duration_ms,
    ok: row.ok !== 0,
    error: row.error,
    requestExcerpt: row.request_excerpt,
    responseExcerpt: row.response_excerpt,
  };
}

/** Accès typé à la table `coach_log`. */
export class CoachLogRepository {
  private readonly insertStmt;
  private readonly allUsageStmt;
  private readonly recentStmt;

  constructor(db: DatabaseSync) {
    this.insertStmt = db.prepare(
      `INSERT INTO coach_log (
         date_iso, kind, provider, model, input_tokens, output_tokens,
         cache_read_tokens, cost_usd, duration_ms, ok, error,
         request_excerpt, response_excerpt
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    this.allUsageStmt = db.prepare(
      "SELECT date_iso, kind, cost_usd FROM coach_log",
    );
    this.recentStmt = db.prepare(
      "SELECT * FROM coach_log ORDER BY date_iso DESC, id DESC LIMIT ?",
    );
  }

  /** Insère une ligne de journal et retourne son identifiant. */
  insert(entry: CoachLogEntry): number {
    const result = this.insertStmt.run(
      entry.dateIso,
      entry.kind,
      entry.provider,
      entry.model,
      entry.inputTokens,
      entry.outputTokens,
      entry.cacheReadTokens,
      entry.costUsd,
      Math.round(entry.durationMs),
      entry.ok ? 1 : 0,
      entry.error ?? null,
      entry.requestExcerpt ?? null,
      entry.responseExcerpt ?? null,
    );
    return Number(result.lastInsertRowid);
  }

  /** Dépenses du jour et du mois pour l'instant donné, plus le total par type d'appel. */
  usageSummary(nowIso: string): UsageSummary {
    const day = nowIso.slice(0, 10);
    const month = nowIso.slice(0, 7);
    let todayUsd = 0;
    let monthUsd = 0;
    let calls = 0;
    const byKind: Record<string, { calls: number; usd: number }> = {};

    const rows = this.allUsageStmt.all() as unknown as {
      date_iso: string;
      kind: string;
      cost_usd: number;
    }[];
    for (const row of rows) {
      const cost = Number(row.cost_usd);
      calls++;
      const date = String(row.date_iso);
      if (date.slice(0, 10) === day) todayUsd += cost;
      if (date.slice(0, 7) === month) monthUsd += cost;
      const kind = byKind[row.kind] ?? { calls: 0, usd: 0 };
      kind.calls++;
      kind.usd += cost;
      byKind[row.kind] = kind;
    }
    return { todayUsd, monthUsd, calls, byKind };
  }

  /** Les `limit` dernières lignes de journal, les plus récentes d'abord. */
  recent(limit: number): CoachLogRecord[] {
    const rows = this.recentStmt.all(limit) as unknown as CoachLogRow[];
    return rows.map(toCoachLogRecord);
  }
}

/** Accès typé à la table `settings` (valeurs JSON). */
export class SettingsRepository {
  private readonly getStmt;
  private readonly setStmt;

  constructor(db: DatabaseSync) {
    this.getStmt = db.prepare("SELECT value FROM settings WHERE key = ?");
    this.setStmt = db.prepare(
      `INSERT INTO settings (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    );
  }

  /** Lit une valeur JSON, ou null si la clé est absente ou illisible. */
  get<T>(key: string): T | null {
    const row = this.getStmt.get(key);
    if (row === undefined) return null;
    try {
      return JSON.parse(String(row.value)) as T;
    } catch {
      return null;
    }
  }

  /** Écrit une valeur JSON (création ou remplacement). */
  set(key: string, value: unknown): void {
    this.setStmt.run(key, JSON.stringify(value));
  }
}

/** Accès typé à la table `generated_exercises`. */
export class GeneratedExerciseRepository {
  private readonly insertStmt;
  private readonly listStmt;

  constructor(db: DatabaseSync) {
    this.insertStmt = db.prepare(
      `INSERT OR REPLACE INTO generated_exercises (id, date_iso, json)
       VALUES (?, ?, ?)`,
    );
    this.listStmt = db.prepare(
      "SELECT json FROM generated_exercises ORDER BY date_iso ASC, id ASC",
    );
  }

  /** Enregistre un exercice généré. */
  insert(ex: Exercise, dateIso = new Date().toISOString()): void {
    this.insertStmt.run(ex.id, dateIso, JSON.stringify(ex));
  }

  /** Tous les exercices générés, dans l'ordre de création. */
  list(): Exercise[] {
    const rows = this.listStmt.all() as unknown as { json: string }[];
    return rows.map((row) => JSON.parse(String(row.json)) as Exercise);
  }
}
