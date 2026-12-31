/**
 * Séance du jour : programme court (15 ou 20 minutes) construit à partir de la
 * progression, puis enchaîné bloc par bloc avec le bandeau de séance.
 */
import { useEffect, useMemo, useState } from "preact/hooks";
import {
  buildPracticeSession,
  PRACTICE_DURATIONS,
  type ExerciseProgress,
  type GrooveVariant,
  type PracticeDuration,
} from "@laurent/core";
import { ApiError, getProgressAll } from "../api.ts";
import { useCatalog } from "../exercises/use-catalog.ts";
import { resumePracticeBlock, startPracticeRun, usePracticeRun } from "../engine/practice-run.ts";
import { loadRecentSongs } from "../engine/recent-songs.ts";
import { useHashParams } from "../routing.ts";

const DURATION_KEY = "laurent:practice-minutes";

const VARIANT_LABELS: Record<GrooveVariant, string> = {
  regulier: "clic régulier",
  "clic-intermittent": "clic qui disparaît",
  dynamique: "fort / doux",
};

function loadDuration(): PracticeDuration {
  try {
    return localStorage.getItem(DURATION_KEY) === "15" ? 15 : 20;
  } catch {
    return 20;
  }
}

function saveDuration(minutes: PracticeDuration): void {
  try {
    localStorage.setItem(DURATION_KEY, String(minutes));
  } catch {
    // stockage indisponible
  }
}

export function PracticeScreen() {
  const { exercises, byId } = useCatalog();
  const params = useHashParams();
  const run = usePracticeRun();
  const [minutes, setMinutes] = useState<PracticeDuration>(loadDuration);
  const [progressById, setProgressById] = useState<Record<string, ExerciseProgress> | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getProgressAll()
      .then(setProgressById)
      .catch((e: unknown) => {
        setError(e instanceof ApiError || e instanceof Error ? e.message : String(e));
        setProgressById({});
      });
  }, []);

  const session = useMemo(
    () =>
      buildPracticeSession({
        exercises,
        progressById: progressById ?? {},
        minutes,
        date: new Date(),
        recentSongs: loadRecentSongs(),
      }),
    [exercises, progressById, minutes],
  );

  const chooseDuration = (value: PracticeDuration) => {
    setMinutes(value);
    saveDuration(value);
  };

  const finished = params.get("terminee") === "1" && !run;

  return (
    <div class="flex-1 overflow-auto p-6 space-y-6 max-w-3xl">
      <div class="flex flex-wrap items-center gap-4">
        <h1 class="text-xl font-bold">Séance du jour</h1>
        <div class="flex items-center gap-1 text-sm" role="group" aria-label="Durée">
          {PRACTICE_DURATIONS.map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={value === minutes}
              disabled={run !== null}
              onClick={() => chooseDuration(value)}
              class={`rounded px-3 py-1 disabled:opacity-50 ${
                value === minutes ? "bg-[var(--color-border)] text-white" : "text-[var(--color-text-dim)] hover:text-white"
              }`}
            >
              {value} min
            </button>
          ))}
        </div>
      </div>

      {finished && (
        <p class="rounded bg-[var(--color-surface)] p-3">
          Séance terminée. Si un passage sonne bien, enregistre 30 secondes et envoie-les au groupe.
        </p>
      )}
      {error && <p class="text-sm text-[var(--color-red)]">{error}</p>}

      <ol class="space-y-3">
        {session.blocks.map((block, index) => {
          const exercise = block.exerciseId ? byId.get(block.exerciseId) : undefined;
          const progress = block.exerciseId ? progressById?.[block.exerciseId] : undefined;
          const active = run !== null && run.blockIndex === index;
          const done = run !== null && run.blockIndex > index;
          return (
            <li
              key={block.kind}
              class={`rounded-lg p-4 space-y-1 bg-[var(--color-surface)] ${active ? "ring-1 ring-[var(--color-accent)]" : ""} ${
                done ? "opacity-50" : ""
              }`}
            >
              <div class="flex flex-wrap items-baseline gap-3">
                <span class="tabular-nums text-sm text-[var(--color-text-dim)] w-14">{block.minutes} min</span>
                <span class="font-bold">{block.label}</span>
                {block.variant && (
                  <span class="text-xs rounded px-2 py-0.5 bg-[var(--color-border)]">{VARIANT_LABELS[block.variant]}</span>
                )}
              </div>
              <p class="pl-[4.25rem]">
                {block.kind === "song"
                  ? block.song
                    ? `${block.song.title} (${block.song.artist})`
                    : "Morceau à choisir dans l'onglet Morceaux"
                  : (exercise?.title ?? "Aucun exercice disponible")}
                {progress && block.kind !== "song" && (
                  <span class="text-sm text-[var(--color-text-dim)] tabular-nums"> · {progress.currentBpm} BPM</span>
                )}
              </p>
              <p class="pl-[4.25rem] text-sm text-[var(--color-text-dim)]">{block.goal}</p>
            </li>
          );
        })}
      </ol>

      {run ? (
        <button
          type="button"
          onClick={resumePracticeBlock}
          class="rounded bg-[var(--color-accent)] px-5 py-2 font-medium text-black"
        >
          Reprendre la séance
        </button>
      ) : (
        <button
          type="button"
          disabled={progressById === null}
          onClick={() => startPracticeRun(session)}
          class="rounded bg-[var(--color-accent)] px-5 py-2 font-medium text-black disabled:opacity-50"
        >
          Commencer la séance
        </button>
      )}
    </div>
  );
}
