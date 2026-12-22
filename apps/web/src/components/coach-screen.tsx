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
  getCoachConfig,
  getCoachUsage,
  putCoachConfig,
  type CoachConfig,
  type CoachProviderInfo,
  type CoachProviderName,
  type CoachUsage,
} from "../api.ts";
import { useCatalog } from "../exercises/use-catalog.ts";
import { hrefTo } from "../routing.ts";

const DURATIONS = [20, 30, 45, 60] as const;
const LAST_PLAN_KEY = "laurent:lastPlan";

/** Fournisseurs au forfait ou gratuits : coût marginal nul. */
const FLAT_RATE_PROVIDERS: ReadonlySet<CoachProviderName> = new Set([
  "umans",
  "claude-cli",
  "umans-cli",
]);

const CATEGORY_LABELS: Record<ExerciseCategory, string> = {
  groove: "Groove",
  fill: "Break",
  rudiment: "Rudiment",
  reading: "Lecture",
  endurance: "Endurance",
};

const KIND_LABELS: readonly [string, string][] = [
  ["plan", "Plan"],
  ["next", "Conseil suivant"],
  ["generate", "Création"],
  ["debrief", "Bilan"],
];

function errorMessage(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  return e instanceof Error ? e.message : String(e);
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

const CARD =
  "rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] p-4 space-y-4";
const PRIMARY_BUTTON =
  "px-4 py-1.5 rounded bg-[var(--color-accent)] text-black text-sm font-bold disabled:opacity-50";
const INPUT =
  "rounded border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1 text-sm";

function ErrorLine({ message }: { message: string }) {
  return <p class="text-sm text-[var(--color-orange)]">{message}</p>;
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
  const [planError, setPlanError] = useState<string | null>(null);

  // --- Créer un exercice ---
  const [request, setRequest] = useState("");
  const [generated, setGenerated] = useState<Exercise | null>(null);
  const [genBusy, setGenBusy] = useState(false);
  const [genError, setGenError] = useState<string | null>(null);

  // --- Bilan de la séance ---
  const [debrief, setDebrief] = useState<Debrief | null>(null);
  const [debriefBusy, setDebriefBusy] = useState(false);
  const [debriefError, setDebriefError] = useState<string | null>(null);

  // --- Réglages et coût ---
  const [config, setConfig] = useState<CoachConfig | null>(null);
  const [providers, setProviders] = useState<CoachProviderInfo[]>([]);
  const [provider, setProvider] = useState<CoachProviderName>("umans-cli");
  const [model, setModel] = useState("");
  const [capInput, setCapInput] = useState("10");
  const [configLoading, setConfigLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [configError, setConfigError] = useState<string | null>(null);
  const [configSaved, setConfigSaved] = useState(false);
  const [usage, setUsage] = useState<CoachUsage | null>(null);
  const [usageError, setUsageError] = useState<string | null>(null);

  const refreshUsage = async () => {
    try {
      setUsage(await getCoachUsage());
      setUsageError(null);
    } catch (e: unknown) {
      setUsageError(errorMessage(e));
    }
  };

  useEffect(() => {
    let cancelled = false;
    setConfigLoading(true);
    getCoachConfig()
      .then((res) => {
        if (cancelled) return;
        setConfig(res.config);
        setProviders(res.providers);
        setProvider(res.config.provider);
        setModel(res.config.model);
        setCapInput(String(res.config.monthlyCapUsd));
        setConfigError(null);
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setConfigError(errorMessage(e));
      })
      .finally(() => {
        if (!cancelled) setConfigLoading(false);
      });
    getCoachUsage()
      .then((res) => {
        if (cancelled) return;
        setUsage(res);
        setUsageError(null);
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setUsageError(errorMessage(e));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const preparePlan = async () => {
    setPlanBusy(true);
    setPlanError(null);
    try {
      const plan = await coachPlan({ minutes });
      setStoredPlan(savePlan(plan));
    } catch (e: unknown) {
      setPlanError(errorMessage(e));
    } finally {
      setPlanBusy(false);
      void refreshUsage();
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
      setGenError(errorMessage(e));
    } finally {
      setGenBusy(false);
      void refreshUsage();
    }
  };

  const runDebrief = async () => {
    setDebriefBusy(true);
    setDebriefError(null);
    try {
      const result = await coachDebrief({ sinceIso: startOfLocalDayIso() });
      setDebrief(result);
    } catch (e: unknown) {
      setDebriefError(errorMessage(e));
    } finally {
      setDebriefBusy(false);
      void refreshUsage();
    }
  };

  const selectProvider = (name: CoachProviderName) => {
    setProvider(name);
    setConfigSaved(false);
    const info = providers.find((p) => p.name === name);
    if (info && !info.models.includes(model)) {
      setModel(info.models[0] ?? "");
    }
  };

  const saveConfig = async () => {
    const cap = Number(capInput.replace(",", "."));
    if (!Number.isFinite(cap) || cap < 0) {
      setConfigError("Plafond mensuel invalide : nombre positif ou nul attendu.");
      return;
    }
    if (model.trim() === "") {
      setConfigError("Choisis un modèle.");
      return;
    }
    setSaving(true);
    setConfigError(null);
    setConfigSaved(false);
    try {
      const saved = await putCoachConfig({
        provider,
        model,
        monthlyCapUsd: cap,
      });
      setConfig(saved);
      setProvider(saved.provider);
      setModel(saved.model);
      setCapInput(String(saved.monthlyCapUsd));
      setConfigSaved(true);
      void refreshUsage();
    } catch (e: unknown) {
      setConfigError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  const selectedProvider = providers.find((p) => p.name === provider);
  const models = selectedProvider?.models ?? [];
  const usageProvider = config?.provider ?? provider;
  const formatSpend = (usd: number): string => {
    if (usd === 0 && FLAT_RATE_PROVIDERS.has(usageProvider)) {
      return "gratuit (forfait)";
    }
    return `${usd.toFixed(2)} $`;
  };

  return (
    <div class="flex-1 min-h-0 overflow-auto p-6 space-y-6">
      <header class="space-y-1">
        <h1 class="text-xl font-bold">Coach</h1>
        <p class="text-sm text-[var(--color-text-dim)]">
          Ton professeur de batterie : séance du jour, exercices sur mesure et bilan de ta séance.
        </p>
      </header>

      <section class={CARD}>
        <h2 class="font-bold">Séance du jour</h2>
        <div class="flex flex-wrap items-end gap-4 text-sm">
          <label class="space-y-1">
            <span class="block text-[var(--color-text-dim)]">Durée</span>
            <select
              value={minutes}
              disabled={planBusy}
              onChange={(e) => setMinutes(Number(e.currentTarget.value))}
              class={`${INPUT} disabled:opacity-50`}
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

        {planError !== null && <ErrorLine message={planError} />}

        {storedPlan !== null && (
          <div class="space-y-3 border-t border-[var(--color-border)] pt-4">
            <p class="text-xs text-[var(--color-text-dim)]">
              Plan enregistré le {formatDateTimeFr(storedPlan.savedAtIso)}
            </p>
            <p class="text-lg font-bold">{storedPlan.plan.message}</p>
            <p class="text-sm">
              <span class="text-[var(--color-text-dim)]">Focus : </span>
              {storedPlan.plan.focus}
            </p>
            <ul class="space-y-2">
              {storedPlan.plan.blocks.map((block, index) => {
                const title = byId.get(block.exerciseId)?.title ?? block.exerciseId;
                return (
                  <li
                    key={`${block.exerciseId}-${index}`}
                    class="flex flex-wrap items-center justify-between gap-3 rounded border border-[var(--color-border)] px-3 py-2 text-sm"
                  >
                    <div class="space-y-0.5">
                      <div>
                        <span class="font-bold">{title}</span>
                        <span class="text-[var(--color-text-dim)] ml-2">
                          {block.minutes} min
                        </span>
                      </div>
                      <div class="text-xs text-[var(--color-text-dim)]">{block.goal}</div>
                    </div>
                    <a
                      href={hrefTo("#/exercice", { id: block.exerciseId })}
                      class={PRIMARY_BUTTON}
                    >
                      Travailler
                    </a>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </section>

      <section class={CARD}>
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
            class={PRIMARY_BUTTON}
          >
            {genBusy ? "Le coach réfléchit…" : "Créer"}
          </button>
        </div>

        {genError !== null && <ErrorLine message={genError} />}

        {generated !== null && (
          <div class="space-y-3 border-t border-[var(--color-border)] pt-4">
            <div class="space-y-1">
              <h3 class="font-bold">{generated.title}</h3>
              <p class="text-sm text-[var(--color-text-dim)]">{generated.focus}</p>
              <p class="text-xs text-[var(--color-text-dim)]">
                {CATEGORY_LABELS[generated.category]} · Niveau {generated.level} · Tempo{" "}
                {generated.tempo.start} → {generated.tempo.target} BPM
              </p>
            </div>
            <ScorePreview key={generated.id} exercise={generated} />
            <a
              href={hrefTo("#/exercice", { id: generated.id })}
              class={`${PRIMARY_BUTTON} inline-block`}
            >
              Travailler
            </a>
          </div>
        )}
      </section>

      <section class={CARD}>
        <h2 class="font-bold">Bilan de la séance</h2>
        <div>
          <button
            type="button"
            disabled={debriefBusy}
            onClick={() => void runDebrief()}
            class={PRIMARY_BUTTON}
          >
            {debriefBusy ? "Le coach réfléchit…" : "Faire le bilan"}
          </button>
        </div>

        {debriefError !== null && <ErrorLine message={debriefError} />}

        {debrief !== null && (
          <div class="space-y-3 border-t border-[var(--color-border)] pt-4 text-sm">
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

      <section class={CARD}>
        <h2 class="font-bold">Réglages et coût</h2>

        {usage !== null && usage.capReached && (
          <p class="rounded border border-[var(--color-red)] px-4 py-3 text-sm text-[var(--color-red)]">
            Plafond mensuel atteint ({usage.monthUsd.toFixed(2)} $ sur {usage.cap.toFixed(2)} $) :
            le coach IA est désactivé jusqu'au mois prochain.
          </p>
        )}

        {configError !== null && <ErrorLine message={configError} />}
        {configLoading && (
          <p class="text-sm text-[var(--color-text-dim)]">Chargement des réglages…</p>
        )}

        <div class="flex flex-wrap items-end gap-4 text-sm">
          <label class="space-y-1">
            <span class="block text-[var(--color-text-dim)]">Fournisseur</span>
            <select
              value={provider}
              disabled={configLoading || saving || providers.length === 0}
              onChange={(e) =>
                selectProvider(e.currentTarget.value as CoachProviderName)
              }
              class={`${INPUT} disabled:opacity-50`}
            >
              {providers.map((p) => (
                <option key={p.name} value={p.name} disabled={!p.configured}>
                  {p.configured ? p.label : `${p.label} (clé manquante dans .env)`}
                </option>
              ))}
            </select>
          </label>

          <label class="space-y-1">
            <span class="block text-[var(--color-text-dim)]">Modèle</span>
            <select
              value={model}
              disabled={configLoading || saving || models.length === 0}
              onChange={(e) => {
                setModel(e.currentTarget.value);
                setConfigSaved(false);
              }}
              class={`${INPUT} disabled:opacity-50`}
            >
              {models.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </label>

          <label class="space-y-1">
            <span class="block text-[var(--color-text-dim)]">Plafond mensuel ($)</span>
            <input
              type="number"
              min={0}
              step={1}
              value={capInput}
              disabled={configLoading || saving}
              onInput={(e) => {
                setCapInput(e.currentTarget.value);
                setConfigSaved(false);
              }}
              class={`${INPUT} w-28 disabled:opacity-50`}
            />
          </label>

          <button
            type="button"
            disabled={configLoading || saving}
            onClick={() => void saveConfig()}
            class={PRIMARY_BUTTON}
          >
            {saving ? "Enregistrement…" : "Enregistrer"}
          </button>

          {configSaved && (
            <span class="text-xs text-[var(--color-green)] pb-1.5">Réglages enregistrés.</span>
          )}
        </div>

        {usageError !== null && <ErrorLine message={usageError} />}

        {usage !== null && (
          <div class="space-y-2 border-t border-[var(--color-border)] pt-4 text-sm">
            <div class="flex flex-wrap gap-6">
              <span>
                <span class="text-[var(--color-text-dim)]">Aujourd'hui : </span>
                {formatSpend(usage.todayUsd)}
              </span>
              <span>
                <span class="text-[var(--color-text-dim)]">Ce mois : </span>
                {formatSpend(usage.monthUsd)}
              </span>
              <span>
                <span class="text-[var(--color-text-dim)]">Appels : </span>
                {usage.calls}
              </span>
            </div>
            <div class="space-y-1">
              <h3 class="font-bold">Détail par type d'appel</h3>
              <ul class="space-y-0.5 text-xs text-[var(--color-text-dim)]">
                {KIND_LABELS.map(([kind, label]) => {
                  const detail = usage.byKind[kind];
                  const calls = detail?.calls ?? 0;
                  const usd = detail?.usd ?? 0;
                  return (
                    <li key={kind}>
                      {label} : {calls} appel{calls > 1 ? "s" : ""} · {usd.toFixed(2)} $
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
