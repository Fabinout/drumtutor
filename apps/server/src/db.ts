/**
 * Persistance SQLite (module intégré `node:sqlite`, Node >= 23).
 * Une seule table `takes` : une ligne par prise jouée, avec ses statistiques
 * complètes et, en option, les coups joués.
 */
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { PlayedHit, TakeRecord, TakeStats } from "@laurent/core";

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
