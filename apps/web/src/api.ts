/**
 * Client typé du serveur local (fetch sur « /api/... », redirigé vers
 * 127.0.0.1:8787 par le proxy Vite).
 */
import type {
  Debrief,
  Decision,
  Exercise,
  ExerciseProgress,
  NextStep,
  PlannedPractice,
  PlayedHit,
  SessionPlan,
  TakeRecord,
  TakeStats,
} from "@laurent/core";

/** Fournisseur du coach IA, tel que renvoyé par /api/coach/config. */
export type CoachProviderName =
  | "anthropic"
  | "umans"
  | "claude-cli"
  | "umans-cli";

/** Réglages du coach IA. */
export interface CoachConfig {
  provider: CoachProviderName;
  model: string;
  monthlyCapUsd: number;
}

/** Description d'un fournisseur : disponibilité et modèles proposés. */
export interface CoachProviderInfo {
  name: CoachProviderName;
  label: string;
  configured: boolean;
  models: string[];
}

/** Réponse de GET /api/coach/config. */
export interface CoachConfigResponse {
  config: CoachConfig;
  providers: CoachProviderInfo[];
}

/** Usage et plafond du coach (réponse de GET /api/coach/usage). */
export interface CoachUsage {
  todayUsd: number;
  monthUsd: number;
  calls: number;
  byKind: Record<string, { calls: number; usd: number }>;
  cap: number;
  capReached: boolean;
}

/** Erreur d'appel à l'API ; `status` vaut null si le serveur est injoignable. */
export class ApiError extends Error {
  readonly status: number | null;

  constructor(message: string, status: number | null) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

const UNREACHABLE_MESSAGE = "Serveur local injoignable : lance `npm run dev`.";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, init);
  } catch {
    throw new ApiError(UNREACHABLE_MESSAGE, null);
  }

  if (!response.ok) {
    let detail = "";
    try {
      const data = (await response.json()) as { error?: unknown; message?: unknown };
      if (typeof data.error === "string" && data.error !== "") detail = data.error;
      else if (typeof data.message === "string" && data.message !== "") detail = data.message;
    } catch {
      // corps non JSON : on garde le message générique
    }
    const message = detail
      ? `Erreur du serveur local (${response.status}) : ${detail}`
      : `Erreur du serveur local (${response.status}).`;
    throw new ApiError(message, response.status);
  }

  if (response.status === 204) return undefined as T;
  try {
    return (await response.json()) as T;
  } catch {
    throw new ApiError("Réponse illisible du serveur local.", response.status);
  }
}

/** Progression de tous les exercices du catalogue. */
export async function getProgressAll(): Promise<Record<string, ExerciseProgress>> {
  const data = await request<{ progress: Record<string, ExerciseProgress> }>("/api/progress");
  return data.progress;
}

/** Progression d'un exercice. */
export async function getProgress(exerciseId: string): Promise<ExerciseProgress> {
  const data = await request<{ progress: ExerciseProgress }>(
    `/api/progress/${encodeURIComponent(exerciseId)}`,
  );
  return data.progress;
}

/** Enregistre une prise et récupère la décision de progression. */
export function postTake(body: {
  take: TakeRecord;
  stats: TakeStats;
  hits?: PlayedHit[];
}): Promise<{ id: number; progress: ExerciseProgress; decision: Decision }> {
  return request("/api/takes", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

/** Prises récentes, éventuellement filtrées par exercice. */
export async function listTakes(opts?: {
  exerciseId?: string;
  limit?: number;
}): Promise<(TakeRecord & { id: number })[]> {
  const query = new URLSearchParams();
  if (opts?.exerciseId !== undefined) query.set("exerciseId", opts.exerciseId);
  if (opts?.limit !== undefined) query.set("limit", String(opts.limit));
  const suffix = query.toString();
  const data = await request<{ takes: (TakeRecord & { id: number })[] }>(
    `/api/takes${suffix === "" ? "" : `?${suffix}`}`,
  );
  return data.takes;
}

/** Supprime une prise. */
export async function deleteTake(id: number): Promise<void> {
  await request<void>(`/api/takes/${id}`, { method: "DELETE" });
}

/** Statistiques complètes d'une prise. */
export async function getTakeStats(id: number): Promise<TakeStats> {
  const data = await request<{ stats: TakeStats }>(`/api/takes/${id}/stats`);
  return data.stats;
}

/** Catalogue complet du serveur : gabarits + exercices générés par le coach. */
export async function getExercises(): Promise<Exercise[]> {
  const data = await request<{ exercises: Exercise[] }>("/api/exercises");
  return data.exercises;
}

/** Programme de séance prévu (null s'il n'y en a pas). */
export async function getPracticePlan(): Promise<PlannedPractice | null> {
  const data = await request<{ plan: PlannedPractice | null }>("/api/practice/plan");
  return data.plan;
}

/** Marque le programme prévu comme lancé. */
export function markPracticePlanUsed(): Promise<{ plan: PlannedPractice }> {
  return postJson<{ plan: PlannedPractice }>("/api/practice/plan/used", {});
}

function postJson<T>(path: string, body: unknown): Promise<T> {
  return request<T>(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

/** Réglages actuels du coach et liste des fournisseurs disponibles. */
export function getCoachConfig(): Promise<CoachConfigResponse> {
  return request<CoachConfigResponse>("/api/coach/config");
}

/** Enregistre les réglages du coach et retourne ceux retenus. */
export async function putCoachConfig(cfg: CoachConfig): Promise<CoachConfig> {
  const data = await request<{ config: CoachConfig }>("/api/coach/config", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(cfg),
  });
  return data.config;
}

/** Dépenses du coach (jour, mois, par type d'appel) et état du plafond. */
export function getCoachUsage(): Promise<CoachUsage> {
  return request<CoachUsage>("/api/coach/usage");
}

/** Plan de séance pour la durée demandée (erreurs 402/502 -> ApiError). */
export function coachPlan(opts: { minutes: number }): Promise<SessionPlan> {
  return postJson<SessionPlan>("/api/coach/plan", opts);
}

/** Conseil du coach après une prise (erreurs 402/502 -> ApiError). */
export function coachNext(opts: {
  exerciseId: string;
  takeId?: number;
}): Promise<NextStep> {
  return postJson<NextStep>("/api/coach/next", opts);
}

/** Crée un exercice à partir d'une demande libre (erreurs 402/502 -> ApiError). */
export function coachGenerate(opts: { request: string }): Promise<Exercise> {
  return postJson<Exercise>("/api/coach/generate", opts);
}

/** Bilan des prises depuis la date donnée (erreurs 402/502 -> ApiError). */
export function coachDebrief(opts: { sinceIso: string }): Promise<Debrief> {
  return postJson<Debrief>("/api/coach/debrief", opts);
}

/** Morceau de la bibliothèque Guitar Pro (déduit du nom de fichier). */
export interface SongEntry {
  path: string;
  artist: string;
  title: string;
  format: string;
}

/** Réponse de GET /api/songs. */
export interface SongSearchResponse {
  /** Dossier de la bibliothèque sur le Mac. */
  dir: string;
  /** Le dossier est-il accessible (clé USB branchée) ? */
  available: boolean;
  /** Nombre total de morceaux indexés. */
  count: number;
  /** Nombre de morceaux correspondant à la recherche. */
  total: number;
  songs: SongEntry[];
}

/** Recherche dans la bibliothèque de morceaux. */
export async function searchSongs(
  q: string,
  opts?: { limit?: number; offset?: number; rescan?: boolean },
): Promise<SongSearchResponse> {
  const params = new URLSearchParams({ q });
  if (opts?.limit !== undefined) params.set("limit", String(opts.limit));
  if (opts?.offset !== undefined) params.set("offset", String(opts.offset));
  if (opts?.rescan) params.set("rescan", "1");
  return request<SongSearchResponse>(`/api/songs?${params.toString()}`);
}

/** Contenu binaire d'un fichier Guitar Pro de la bibliothèque. */
export async function fetchSongFile(path: string): Promise<Uint8Array> {
  let response: Response;
  try {
    response = await fetch(`/api/songs/file?${new URLSearchParams({ path }).toString()}`);
  } catch {
    throw new ApiError(UNREACHABLE_MESSAGE, null);
  }
  if (!response.ok) {
    throw new ApiError(
      response.status === 404
        ? "Morceau introuvable : la clé USB est-elle branchée ?"
        : `Erreur du serveur local (${response.status}).`,
      response.status,
    );
  }
  return new Uint8Array(await response.arrayBuffer());
}
