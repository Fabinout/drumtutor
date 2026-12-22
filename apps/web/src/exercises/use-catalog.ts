/**
 * Catalogue d'exercices partagé : part des gabarits intégrés (disponibles
 * immédiatement) puis y fusionne les exercices générés par le coach reçus du
 * serveur, sans doublon d'identifiant.
 */
import { useCallback, useEffect, useMemo, useState } from "preact/hooks";
import { buildCatalog, type Exercise } from "@laurent/core";
import { ApiError, getExercises } from "../api.ts";

const BASE_CATALOG = buildCatalog();
const BASE_IDS = new Set(BASE_CATALOG.map((ex) => ex.id));

export interface Catalog {
  exercises: Exercise[];
  byId: Map<string, Exercise>;
  reload: () => void;
  /** Message si le serveur est injoignable ou répond en erreur (sinon null). */
  serverError: string | null;
}

export function useCatalog(): Catalog {
  const [fromServer, setFromServer] = useState<Exercise[] | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [generation, setGeneration] = useState(0);

  useEffect(() => {
    let cancelled = false;
    getExercises()
      .then((list) => {
        if (cancelled) return;
        setFromServer(list);
        setServerError(null);
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setServerError(e instanceof ApiError ? e.message : e instanceof Error ? e.message : String(e));
      });
    return () => {
      cancelled = true;
    };
  }, [generation]);

  const reload = useCallback(() => setGeneration((n) => n + 1), []);

  const exercises = useMemo(() => {
    if (fromServer === null) return BASE_CATALOG;
    const seen = new Set(BASE_IDS);
    const merged = [...BASE_CATALOG];
    for (const ex of fromServer) {
      if (seen.has(ex.id)) continue;
      seen.add(ex.id);
      merged.push(ex);
    }
    return merged;
  }, [fromServer]);

  const byId = useMemo(
    () => new Map<string, Exercise>(exercises.map((ex) => [ex.id, ex])),
    [exercises],
  );

  return { exercises, byId, reload, serverError };
}
