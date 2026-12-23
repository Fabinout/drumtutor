/**
 * Bibliothèque d'exercices : catalogue complet groupé par catégorie, avec la
 * progression de chaque exercice, filtres et suggestions du jour.
 */
import { useEffect, useMemo, useState } from "preact/hooks";
import {
  buildCatalog,
  initialProgress,
  type Exercise,
  type ExerciseCategory,
  type ExerciseProgress,
  type FeedbackPhase,
} from "@laurent/core";
import { ApiError, getProgressAll } from "../api.ts";
import { useCatalog } from "../exercises/use-catalog.ts";
import { hrefTo, useHashParams } from "../routing.ts";

const BASE_CATALOG = buildCatalog();
const BASE_BY_ID = new Map<string, Exercise>(BASE_CATALOG.map((ex) => [ex.id, ex]));

const CATEGORY_ORDER: readonly { key: ExerciseCategory; title: string }[] = [
  { key: "groove", title: "Grooves" },
  { key: "fill", title: "Breaks" },
  { key: "rudiment", title: "Rudiments" },
  { key: "reading", title: "Lecture" },
  { key: "endurance", title: "Endurance" },
];

const PHASE_LABELS: Record<FeedbackPhase, string> = {
  discovery: "Découverte",
  consolidation: "Consolidation",
  validation: "Validation",
};

/** Exercice créé par le coach (identifiant préfixé « gen- »). */
function isGenerated(ex: Exercise): boolean {
  return ex.id.startsWith("gen-");
}

/** Jusqu'à 3 suggestions : commencés non maîtrisés les moins récents, puis jamais commencés. */
function suggestExercises(
  exercises: Exercise[],
  progressById: Record<string, ExerciseProgress>,
): Exercise[] {
  const started = exercises.filter((ex) => {
    const p = progressById[ex.id];
    return p !== undefined && p.takes > 0 && !p.mastered;
  }).sort((a, b) => {
    const da = Date.parse(progressById[a.id].lastDateIso ?? "");
    const db = Date.parse(progressById[b.id].lastDateIso ?? "");
    return (Number.isNaN(da) ? 0 : da) - (Number.isNaN(db) ? 0 : db);
  });

  const neverStarted = exercises.filter((ex) => {
    const p = progressById[ex.id];
    return p === undefined || p.takes === 0;
  }).sort((a, b) => a.level - b.level);

  return [...started, ...neverStarted].slice(0, 3);
}

/** Tempo affiché : tempo de travail et cible si commencé, tempo de départ sinon. */
function tempoLabel(ex: Exercise, progress: ExerciseProgress): string {
  if (progress.takes > 0) return `${progress.currentBpm} BPM sur ${ex.tempo.target}`;
  return `${ex.tempo.start} BPM`;
}

/** Ligne d'état : phase en gris si commencé, badge vert si maîtrisé, rien sinon. */
function ProgressStatus({ progress }: { progress: ExerciseProgress }) {
  if (progress.mastered) {
    return (
      <span class="rounded border border-[var(--color-green)] px-2 py-0.5 text-xs font-bold text-[var(--color-green)] whitespace-nowrap">
        Maîtrisé
      </span>
    );
  }
  if (progress.takes === 0) return null;
  return <span class="text-xs text-[var(--color-text-dim)]">{PHASE_LABELS[progress.phase]}</span>;
}

function ExerciseCard({ ex, progress }: { ex: Exercise; progress: ExerciseProgress }) {
  return (
    <a
      href={hrefTo("#/exercice", { id: ex.id })}
      title={ex.focus}
      class="rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] p-4 flex items-center gap-3 hover:bg-[var(--color-border)]"
    >
      <div class="flex-1 min-w-0 space-y-1.5">
        <h3 class="font-bold text-sm">{ex.title}</h3>
        <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-[var(--color-text-dim)]">
          <span>
            Niveau <span class="tabular-nums">{ex.level}</span>
          </span>
          <span class="tabular-nums">{tempoLabel(ex, progress)}</span>
        </div>
        <ProgressStatus progress={progress} />
      </div>
      <span aria-hidden="true" class="text-xl text-[var(--color-text-dim)]">
        ›
      </span>
    </a>
  );
}

function levelFromParam(value: string | null): number | "all" {
  if (value === null) return "all";
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= 5 ? n : "all";
}

export function LibraryScreen() {
  const { exercises: catalog, serverError: catalogError } = useCatalog();
  const params = useHashParams();
  const [progressById, setProgressById] = useState<Record<string, ExerciseProgress>>({});
  const [error, setError] = useState<string | null>(null);
  const [levelFilter, setLevelFilter] = useState<number | "all">(() =>
    levelFromParam(params.get("niveau")),
  );
  const [hideMastered, setHideMastered] = useState(() => params.get("masquer") === "1");

  // Un changement de hash (lien de navigation) réaligne les filtres.
  useEffect(() => {
    setLevelFilter(levelFromParam(params.get("niveau")));
    setHideMastered(params.get("masquer") === "1");
  }, [params]);

  useEffect(() => {
    let cancelled = false;
    getProgressAll()
      .then((progress) => {
        if (cancelled) return;
        setProgressById(progress);
        setError(null);
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        if (e instanceof ApiError) setError(e.message);
        else setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  /** Met à jour les filtres et le hash sans empiler l'historique. */
  const applyFilters = (nextLevel: number | "all", nextHideMastered: boolean) => {
    setLevelFilter(nextLevel);
    setHideMastered(nextHideMastered);
    const nextParams: Record<string, string> = {};
    if (nextLevel !== "all") nextParams.niveau = String(nextLevel);
    if (nextHideMastered) nextParams.masquer = "1";
    history.replaceState(null, "", hrefTo("#/bibliotheque", nextParams));
  };

  const progressOf = (ex: Exercise): ExerciseProgress =>
    progressById[ex.id] ?? initialProgress(ex);

  const suggestions = useMemo(() => {
    if (error !== null) return [];
    return suggestExercises(catalog, progressById);
  }, [catalog, progressById, error]);

  const visible = (ex: Exercise): boolean => {
    if (levelFilter !== "all" && ex.level !== levelFilter) return false;
    if (hideMastered && progressOf(ex).mastered) return false;
    return true;
  };

  const generated = catalog.filter((ex) => isGenerated(ex) && visible(ex));
  const shownError = error ?? catalogError;

  return (
    <div class="flex-1 min-h-0 overflow-auto p-6 space-y-6">
      <header>
        <h1 class="text-xl font-bold">Bibliothèque</h1>
      </header>

      {shownError !== null && (
        <p class="rounded border border-[var(--color-border)] bg-[var(--color-surface)] px-4 py-3 text-sm text-[var(--color-text-dim)]">
          {shownError}
        </p>
      )}

      {suggestions.length > 0 && (
        <section class="space-y-1">
          <h2 class="font-bold mb-2">À travailler aujourd'hui</h2>
          <ul>
            {suggestions.map((ex, index) => {
              const p = progressOf(ex);
              return (
                <li key={ex.id}>
                  <a
                    href={hrefTo("#/exercice", { id: ex.id })}
                    title={ex.focus}
                    class="grid grid-cols-[auto_1fr_auto_auto] items-center gap-4 rounded px-2 py-2 -mx-2 text-sm hover:bg-[var(--color-border)]"
                  >
                    <span class="text-[var(--color-text-dim)] whitespace-nowrap">
                      Niveau <span class="tabular-nums">{ex.level}</span>
                    </span>
                    <span class="font-bold">{ex.title}</span>
                    <span class="text-right text-[var(--color-text-dim)] tabular-nums whitespace-nowrap">
                      {tempoLabel(ex, p)}
                    </span>
                    <span class="flex items-center gap-3">
                      {index === 0 && (
                        <span class="px-3 py-1 rounded bg-[var(--color-accent)] text-black text-sm font-bold whitespace-nowrap">
                          Commencer
                        </span>
                      )}
                      <span aria-hidden="true" class="text-xl text-[var(--color-text-dim)]">
                        ›
                      </span>
                    </span>
                  </a>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section class="flex flex-wrap items-end gap-6 text-sm">
        <label class="space-y-1">
          <span class="block text-[var(--color-text-dim)]">Niveau</span>
          <select
            value={levelFilter === "all" ? "all" : String(levelFilter)}
            onChange={(e) => {
              const v = e.currentTarget.value;
              applyFilters(v === "all" ? "all" : Number(v), hideMastered);
            }}
            class="rounded border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1"
          >
            <option value="all">Tous les niveaux</option>
            {[1, 2, 3, 4, 5].map((n) => (
              <option key={n} value={n}>
                Niveau {n}
              </option>
            ))}
          </select>
        </label>

        <label class="flex items-center gap-2 pb-1">
          <input
            type="checkbox"
            checked={hideMastered}
            onChange={(e) => applyFilters(levelFilter, e.currentTarget.checked)}
          />
          <span>Masquer les maîtrisés</span>
        </label>
      </section>

      {generated.length > 0 && (
        <section class="space-y-3">
          <h2 class="text-lg font-bold">Créés par le coach</h2>
          <div class="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {generated.map((ex) => (
              <ExerciseCard key={ex.id} ex={ex} progress={progressOf(ex)} />
            ))}
          </div>
        </section>
      )}

      {CATEGORY_ORDER.map(({ key, title }) => {
        const exercises = catalog.filter(
          (ex) => ex.category === key && !isGenerated(ex) && visible(ex),
        );
        if (exercises.length === 0) return null;
        return (
          <section key={key} class="space-y-3">
            <h2 class="text-lg font-bold">{title}</h2>
            <div class="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {exercises.map((ex) => (
                <ExerciseCard key={ex.id} ex={ex} progress={progressOf(ex)} />
              ))}
            </div>
          </section>
        );
      })}

      {catalog.every((ex) => !visible(ex)) && (
        <p class="text-sm text-[var(--color-text-dim)]">
          Aucun exercice ne correspond aux filtres.
        </p>
      )}
    </div>
  );
}

/** Titre d'un exercice du catalogue intégré, ou son identifiant s'il est inconnu. */
export function exerciseTitle(exerciseId: string): string {
  return BASE_BY_ID.get(exerciseId)?.title ?? exerciseId;
}
