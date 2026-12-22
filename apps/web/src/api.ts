/**
 * Client typé du serveur local (fetch sur « /api/... », redirigé vers
 * 127.0.0.1:8787 par le proxy Vite).
 */
import type {
  Decision,
  ExerciseProgress,
  PlayedHit,
  TakeRecord,
  TakeStats,
} from "@laurent/core";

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
