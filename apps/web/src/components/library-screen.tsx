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
import { hrefTo } from "../routing.ts";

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

const PHASE_COLORS: Record<FeedbackPhase, string> = {
  discovery: "var(--color-blue)",
  consolidation: "var(--color-yellow)",
  validation: "var(--color-orange)",
};

function formatDateFr(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" });
}

function levelDots(level: number): string {
  const filled = Math.max(0, Math.min(5, level));
  return "●".repeat(filled) + "○".repeat(5 - filled);
}

function tempoRatio(ex: Exercise, progress: ExerciseProgress): number {
  if (progress.mastered) return 1;
  const span = ex.tempo.target - ex.tempo.start;
  if (span <= 0) return 1;
  return Math.max(0, Math.min(1, (progress.currentBpm - ex.tempo.start) / span));
}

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

function PhaseBadge({ progress }: { progress: ExerciseProgress }) {
  const color = progress.mastered
    ? "var(--color-green)"
    : PHASE_COLORS[progress.phase];
  const label = progress.mastered ? "Maîtrisé" : PHASE_LABELS[progress.phase];
  return (
    <span
      class="rounded border px-2 py-0.5 text-xs font-bold whitespace-nowrap"
      style={{
        color,
        borderColor: color,
        backgroundColor: `color-mix(in srgb, ${color} 15%, transparent)`,
      }}
    >
      {label}
    </span>
  );
}

export function LibraryScreen() {
  const { exercises: catalog, serverError: catalogError } = useCatalog();
  const [progressById, setProgressById] = useState<Record<string, ExerciseProgress>>({});
  const [error, setError] = useState<string | null>(null);
  const [levelFilter, setLevelFilter] = useState<number | "all">("all");
  const [hideMastered, setHideMastered] = useState(false);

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
      <header class="space-y-1">
        <h1 class="text-xl font-bold">Bibliothèque</h1>
        <p class="text-sm text-[var(--color-text-dim)]">
          Tous les exercices classés par catégorie, avec ta progression et le tempo de travail.
        </p>
      </header>

      {shownError !== null && (
        <p class="rounded border border-[var(--color-orange)] bg-[var(--color-surface)] px-4 py-3 text-sm text-[var(--color-orange)]">
          {shownError}
        </p>
      )}

      {suggestions.length > 0 && (
        <section class="rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] p-4 space-y-3">
          <h2 class="font-bold">À travailler aujourd'hui</h2>
          <ul class="space-y-2">
            {suggestions.map((ex) => {
              const p = progressOf(ex);
              const started = p.takes > 0;
              return (
                <li
                  key={ex.id}
                  class="flex flex-wrap items-center justify-between gap-3 text-sm"
                >
                  <span>
                    <span class="text-[var(--color-text-dim)] mr-2">
                      Niveau {ex.level}
                    </span>
                    <span class="font-bold">{ex.title}</span>
                    <span class="text-[var(--color-text-dim)] ml-2">
                      {started
                        ? `${p.currentBpm} → ${ex.tempo.target} BPM`
                        : `jamais commencé · ${ex.tempo.start} → ${ex.tempo.target} BPM`}
                    </span>
                  </span>
                  <a
                    href={hrefTo("#/exercice", { id: ex.id })}
                    class="px-3 py-1 rounded bg-[var(--color-accent)] text-black text-sm font-bold"
                  >
                    Travailler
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
              setLevelFilter(v === "all" ? "all" : Number(v));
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
            onChange={(e) => setHideMastered(e.currentTarget.checked)}
          />
          <span>Masquer les maîtrisés</span>
        </label>
      </section>

      {generated.length > 0 && (
        <section class="space-y-3">
          <h2 class="text-lg font-bold">
            Créés par le coach{" "}
            <span class="text-sm font-normal text-[var(--color-text-dim)]">
              ({generated.length})
            </span>
          </h2>
          <div class="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {generated.map((ex) => {
              const p = progressOf(ex);
              const ratio = tempoRatio(ex, p);
              const barColor = p.mastered ? "var(--color-green)" : "var(--color-accent)";
              return (
                <article
                  key={ex.id}
                  class="rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] p-4 flex flex-col gap-3"
                >
                  <div class="flex items-start justify-between gap-2">
                    <h3 class="font-bold text-sm">{ex.title}</h3>
                    <span
                      class="text-[var(--color-accent)] text-xs whitespace-nowrap"
                      title={`Niveau ${ex.level} sur 5`}
                    >
                      {levelDots(ex.level)}
                    </span>
                  </div>

                  <p class="text-xs text-[var(--color-text-dim)] line-clamp-2">{ex.focus}</p>

                  <div class="space-y-1">
                    <div class="flex items-center justify-between text-sm">
                      <span>
                        {p.currentBpm} → {ex.tempo.target} BPM
                      </span>
                      <span class="text-xs text-[var(--color-text-dim)]">
                        départ {ex.tempo.start}
                      </span>
                    </div>
                    <div class="h-2 rounded bg-[var(--color-border)] overflow-hidden">
                      <div
                        class="h-full rounded"
                        style={{ width: `${ratio * 100}%`, background: barColor }}
                      />
                    </div>
                  </div>

                  <div class="flex items-center justify-between gap-2 text-xs">
                    <PhaseBadge progress={p} />
                    <span class="text-[var(--color-text-dim)]">
                      {p.takes === 0
                        ? "aucune prise"
                        : `${p.takes} prise${p.takes > 1 ? "s" : ""}${p.lastDateIso ? ` · ${formatDateFr(p.lastDateIso)}` : ""}`}
                    </span>
                  </div>

                  <a
                    href={hrefTo("#/exercice", { id: ex.id })}
                    class="mt-auto self-start px-4 py-1.5 rounded bg-[var(--color-accent)] text-black text-sm font-bold"
                  >
                    Travailler
                  </a>
                </article>
              );
            })}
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
            <h2 class="text-lg font-bold">
              {title}{" "}
              <span class="text-sm font-normal text-[var(--color-text-dim)]">
                ({exercises.length})
              </span>
            </h2>
            <div class="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {exercises.map((ex) => {
                const p = progressOf(ex);
                const ratio = tempoRatio(ex, p);
                const barColor = p.mastered ? "var(--color-green)" : "var(--color-accent)";
                return (
                  <article
                    key={ex.id}
                    class="rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] p-4 flex flex-col gap-3"
                  >
                    <div class="flex items-start justify-between gap-2">
                      <h3 class="font-bold text-sm">{ex.title}</h3>
                      <span
                        class="text-[var(--color-accent)] text-xs whitespace-nowrap"
                        title={`Niveau ${ex.level} sur 5`}
                      >
                        {levelDots(ex.level)}
                      </span>
                    </div>

                    <p class="text-xs text-[var(--color-text-dim)] line-clamp-2">{ex.focus}</p>

                    <div class="space-y-1">
                      <div class="flex items-center justify-between text-sm">
                        <span>
                          {p.currentBpm} → {ex.tempo.target} BPM
                        </span>
                        <span class="text-xs text-[var(--color-text-dim)]">
                          départ {ex.tempo.start}
                        </span>
                      </div>
                      <div class="h-2 rounded bg-[var(--color-border)] overflow-hidden">
                        <div
                          class="h-full rounded"
                          style={{ width: `${ratio * 100}%`, background: barColor }}
                        />
                      </div>
                    </div>

                    <div class="flex items-center justify-between gap-2 text-xs">
                      <PhaseBadge progress={p} />
                      <span class="text-[var(--color-text-dim)]">
                        {p.takes === 0
                          ? "aucune prise"
                          : `${p.takes} prise${p.takes > 1 ? "s" : ""}${p.lastDateIso ? ` · ${formatDateFr(p.lastDateIso)}` : ""}`}
                      </span>
                    </div>

                    <a
                      href={hrefTo("#/exercice", { id: ex.id })}
                      class="mt-auto self-start px-4 py-1.5 rounded bg-[var(--color-accent)] text-black text-sm font-bold"
                    >
                      Travailler
                    </a>
                  </article>
                );
              })}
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
