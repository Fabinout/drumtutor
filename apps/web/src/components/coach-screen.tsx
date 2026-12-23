/**
 * Écran « Coach » : séance du jour, création d'exercice, bilan de la séance
 * et réglages / coût du coach IA.
 */
import { useEffect, useRef, useState } from "preact/hooks";
import * as alphaTab from "@coderline/alphatab";
import {
  exerciseTex,
  type Debrief,
  type Exercise,
  type ExerciseCategory,
  type SessionPlan,
} from "@laurent/core";
import {
  ApiError,
  coachDebrief,
  coachGenerate,
  coachPlan,
} from "../api.ts";
import { useCatalog } from "../exercises/use-catalog.ts";
import { hrefTo } from "../routing.ts";

const DURATIONS = [20, 30, 45, 60] as const;
const LAST_PLAN_KEY = "laurent:lastPlan";

const CATEGORY_LABELS: Record<ExerciseCategory, string> = {
  groove: "Groove",
  fill: "Break",
  rudiment: "Rudiment",
  reading: "Lecture",
  endurance: "Endurance",
};

function errorMessage(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  return e instanceof Error ? e.message : String(e);
}

interface ScreenError {
  message: string;
  /** Vrai si l'erreur empêche l'action (plafond atteint, fournisseur indisponible…). */
  blocking: boolean;
}

function errorInfo(e: unknown): ScreenError {
  const message = errorMessage(e);
  if (e instanceof ApiError) {
    return {
      message,
      blocking: e.status === null || e.status === 402 || e.status === 502,
    };
  }
  return { message, blocking: true };
}

/** Clé locale du jour (AAAA-MM-JJ) pour dater le dernier plan. */
function localDateKey(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** Début du jour local, au format ISO (utilisé pour le bilan). */
function startOfLocalDayIso(): string {
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  return date.toISOString();
}

interface StoredPlan {
  /** Jour local d'enregistrement (AAAA-MM-JJ). */
  date: string;
  savedAtIso: string;
  plan: SessionPlan;
}

function loadTodayPlan(): StoredPlan | null {
  try {
    const raw = localStorage.getItem(LAST_PLAN_KEY);
    if (raw === null) return null;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return null;
    const obj = parsed as Record<string, unknown>;
    if (typeof obj.date !== "string" || obj.date !== localDateKey()) return null;
    if (typeof obj.savedAtIso !== "string") return null;
    if (typeof obj.plan !== "object" || obj.plan === null) return null;
    return {
      date: obj.date,
      savedAtIso: obj.savedAtIso,
      plan: obj.plan as SessionPlan,
    };
  } catch {
    return null;
  }
}

function savePlan(plan: SessionPlan): StoredPlan {
  const now = new Date();
  const stored: StoredPlan = {
    date: localDateKey(now),
    savedAtIso: now.toISOString(),
    plan,
  };
  try {
    localStorage.setItem(LAST_PLAN_KEY, JSON.stringify(stored));
  } catch {
    // stockage indisponible ou plein : le plan reste affiché en mémoire
  }
  return stored;
}

function formatDateTimeFr(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" });
}

const PRIMARY_BUTTON =
  "px-4 py-1.5 rounded bg-[var(--color-accent)] text-black text-sm font-bold disabled:opacity-50";
const SECONDARY_BUTTON =
  "px-4 py-1.5 rounded border border-[var(--color-border)] text-sm hover:bg-[var(--color-border)] disabled:opacity-50";
const INPUT =
  "rounded border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1 text-sm";

function ErrorLine({ error }: { error: ScreenError }) {
  return (
    <p
      class={`text-sm ${
        error.blocking ? "text-[var(--color-red)]" : "text-[var(--color-text-dim)]"
      }`}
    >
      {error.message}
    </p>
  );
}

/** Rendu alphaTab en lecture seule d'une partition (sans lecteur). */
function ScorePreview({ exercise }: { exercise: Exercise }) {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!host.current) return;
    const a = new alphaTab.AlphaTabApi(host.current, {
      core: { fontDirectory: "/font/" },
      display: { staveProfile: "Score", scale: 1.2 },
      // Comme sur l'écran Exercice : tempo et nuance masqués, sans intérêt ici.
      notation: {
        elements: new Map([
          [alphaTab.NotationElement.EffectTempo, false],
          [alphaTab.NotationElement.EffectDynamics, false],
        ]),
      },
      player: { playerMode: "Disabled" },
    });
    a.tex(exerciseTex(exercise));
    return () => {
      a.destroy();
    };
  }, [exercise.id]);

  return (
    <div class="overflow-auto rounded border border-[var(--color-border)] bg-white text-black">
      <div ref={host} />
    </div>
  );
}

export function CoachScreen() {
  const { byId, reload: reloadCatalog } = useCatalog();

  // --- Séance du jour ---
  const [minutes, setMinutes] = useState<number>(30);
  const [storedPlan, setStoredPlan] = useState<StoredPlan | null>(() =>
    loadTodayPlan(),
  );
  const [planBusy, setPlanBusy] = useState(false);
  const [planError, setPlanError] = useState<ScreenError | null>(null);

  // --- Créer un exercice ---
  const [request, setRequest] = useState("");
  const [generated, setGenerated] = useState<Exercise | null>(null);
  const [genBusy, setGenBusy] = useState(false);
  const [genError, setGenError] = useState<ScreenError | null>(null);

  // --- Bilan de la séance ---
  const [debrief, setDebrief] = useState<Debrief | null>(null);
  const [debriefBusy, setDebriefBusy] = useState(false);
  const [debriefError, setDebriefError] = useState<ScreenError | null>(null);

  const preparePlan = async () => {
    setPlanBusy(true);
    setPlanError(null);
    try {
      const plan = await coachPlan({ minutes });
      setStoredPlan(savePlan(plan));
    } catch (e: unknown) {
      setPlanError(errorInfo(e));
    } finally {
      setPlanBusy(false);
    }
  };

  const createExercise = async () => {
    const text = request.trim();
    if (text === "") return;
    setGenBusy(true);
    setGenError(null);
    try {
      const ex = await coachGenerate({ request: text });
      setGenerated(ex);
      reloadCatalog();
    } catch (e: unknown) {
      setGenError(errorInfo(e));
    } finally {
      setGenBusy(false);
    }
  };

  const runDebrief = async () => {
    setDebriefBusy(true);
    setDebriefError(null);
    try {
      const result = await coachDebrief({ sinceIso: startOfLocalDayIso() });
      setDebrief(result);
    } catch (e: unknown) {
      setDebriefError(errorInfo(e));
    } finally {
      setDebriefBusy(false);
    }
  };

  return (
    <div class="flex-1 min-h-0 overflow-auto p-6 space-y-8">
      <h1 class="text-xl font-bold">Coach</h1>

      <section class="space-y-3">
        <h2 class="font-bold">Séance du jour</h2>
        <div class="flex flex-wrap items-end gap-4 text-sm">
          <label class="space-y-1">
            <span class="block text-[var(--color-text-dim)]">Durée</span>
            <select
              value={minutes}
              disabled={planBusy}
              onChange={(e) => setMinutes(Number(e.currentTarget.value))}
              class={`${INPUT} tabular-nums disabled:opacity-50`}
            >
              {DURATIONS.map((n) => (
                <option key={n} value={n}>
                  {n} min
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            disabled={planBusy}
            onClick={() => void preparePlan()}
            class={PRIMARY_BUTTON}
          >
            {planBusy ? "Le coach réfléchit…" : "Préparer ma séance"}
          </button>
        </div>

        {planError !== null && <ErrorLine error={planError} />}

        {storedPlan !== null && (
          <div class="space-y-3">
            <p class="text-xs text-[var(--color-text-dim)]">
              Plan enregistré le {formatDateTimeFr(storedPlan.savedAtIso)}
            </p>
            <p class="text-lg font-bold">{storedPlan.plan.message}</p>
            <p class="text-sm">
              <span class="text-[var(--color-text-dim)]">Focus : </span>
              {storedPlan.plan.focus}
            </p>
            <ul>
              {storedPlan.plan.blocks.map((block, index) => {
                const title = byId.get(block.exerciseId)?.title ?? block.exerciseId;
                return (
                  <li key={`${block.exerciseId}-${index}`}>
                    <a
                      href={hrefTo("#/exercice", { id: block.exerciseId })}
                      class="grid grid-cols-[1fr_auto_auto] items-center gap-4 rounded px-2 py-2 -mx-2 text-sm hover:bg-[var(--color-border)]"
                    >
                      <span class="min-w-0">
                        <span class="block font-bold">{title}</span>
                        <span class="block text-xs text-[var(--color-text-dim)]">
                          {block.goal}
                        </span>
                      </span>
                      <span class="text-right text-[var(--color-text-dim)] tabular-nums whitespace-nowrap">
                        {block.minutes} min
                      </span>
                      <span aria-hidden="true" class="text-xl text-[var(--color-text-dim)]">
                        ›
                      </span>
                    </a>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </section>

      <section class="space-y-3">
        <h2 class="font-bold">Créer un exercice</h2>
        <div class="space-y-2">
          <textarea
            value={request}
            disabled={genBusy}
            onInput={(e) => setRequest(e.currentTarget.value)}
            rows={3}
            placeholder="Ex. : un groove punk à la ride avec la grosse caisse sur le 2&"
            class={`${INPUT} w-full disabled:opacity-50`}
          />
          <button
            type="button"
            disabled={genBusy || request.trim() === ""}
            onClick={() => void createExercise()}
            class={SECONDARY_BUTTON}
          >
            {genBusy ? "Le coach réfléchit…" : "Créer l'exercice"}
          </button>
        </div>

        {genError !== null && <ErrorLine error={genError} />}

        {generated !== null && (
          <div class="space-y-3">
            <div class="space-y-1">
              <h3 class="font-bold">{generated.title}</h3>
              <p class="text-sm text-[var(--color-text-dim)]">{generated.focus}</p>
              <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--color-text-dim)]">
                <span>{CATEGORY_LABELS[generated.category]}</span>
                <span>
                  Niveau <span class="tabular-nums">{generated.level}</span>
                </span>
                <span class="tabular-nums">
                  Tempo {generated.tempo.start} → {generated.tempo.target} BPM
                </span>
              </div>
            </div>
            <ScorePreview key={generated.id} exercise={generated} />
            <a
              href={hrefTo("#/exercice", { id: generated.id })}
              class={`${SECONDARY_BUTTON} inline-block`}
            >
              Travailler
            </a>
          </div>
        )}
      </section>

      <section class="space-y-3">
        <h2 class="font-bold">Bilan de la séance</h2>
        <div>
          <button
            type="button"
            disabled={debriefBusy}
            onClick={() => void runDebrief()}
            class={SECONDARY_BUTTON}
          >
            {debriefBusy ? "Le coach réfléchit…" : "Faire le bilan"}
          </button>
        </div>

        {debriefError !== null && <ErrorLine error={debriefError} />}

        {debrief !== null && (
          <div class="space-y-3 text-sm">
            <p class="text-base font-bold">{debrief.message}</p>
            <div class="space-y-1">
              <h3 class="font-bold">Points forts</h3>
              <ul class="list-disc pl-5 space-y-0.5">
                {debrief.strengths.map((item, index) => (
                  <li key={index}>{item}</li>
                ))}
              </ul>
            </div>
            <div class="space-y-1">
              <h3 class="font-bold">Points faibles</h3>
              <ul class="list-disc pl-5 space-y-0.5">
                {debrief.weaknesses.map((item, index) => (
                  <li key={index}>{item}</li>
                ))}
              </ul>
            </div>
            <p>
              <span class="text-[var(--color-text-dim)]">Objectif de demain : </span>
              {debrief.tomorrow}
            </p>
          </div>
        )}
      </section>
    </div>
  );
}
