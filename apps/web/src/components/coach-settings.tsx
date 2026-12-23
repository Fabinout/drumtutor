/**
 * Réglages et coût du coach IA (onglet « Coach » de l'écran Réglages) :
 * fournisseur, modèle, plafond mensuel et consommation.
 */
import { useEffect, useState } from "preact/hooks";
import {
  ApiError,
  getCoachConfig,
  getCoachUsage,
  putCoachConfig,
  type CoachConfig,
  type CoachProviderInfo,
  type CoachProviderName,
  type CoachUsage,
} from "../api.ts";

/** Fournisseurs au forfait ou gratuits : coût marginal nul. */
const FLAT_RATE_PROVIDERS: ReadonlySet<CoachProviderName> = new Set([
  "umans",
  "claude-cli",
  "umans-cli",
]);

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

const CARD =
  "rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] p-4 space-y-4";
const PRIMARY_BUTTON =
  "px-4 py-1.5 rounded bg-[var(--color-accent)] text-black text-sm font-bold disabled:opacity-50";
const INPUT =
  "rounded border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1 text-sm";

export function CoachSettings() {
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
    <section class={CARD}>
      <h2 class="font-bold">Réglages et coût</h2>

      {usage !== null && usage.capReached && (
        <p class="rounded border border-[var(--color-red)] px-4 py-3 text-sm text-[var(--color-red)]">
          Plafond mensuel atteint ({usage.monthUsd.toFixed(2)} $ sur {usage.cap.toFixed(2)} $) :
          le coach IA est désactivé jusqu'au mois prochain.
        </p>
      )}

      {configError !== null && <p class="text-sm text-[var(--color-orange)]">{configError}</p>}
      {configLoading && (
        <p class="text-sm text-[var(--color-text-dim)]">Chargement des réglages…</p>
      )}

      <div class="flex flex-wrap items-end gap-4 text-sm">
        <label class="space-y-1">
          <span class="block text-[var(--color-text-dim)]">Fournisseur</span>
          <select
            value={provider}
            disabled={configLoading || saving || providers.length === 0}
            onChange={(e) => selectProvider(e.currentTarget.value as CoachProviderName)}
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
          <span class="block text-[var(--color-text-dim)]">Plafond mensuel en dollars</span>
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
            class={`${INPUT} w-28 tabular-nums disabled:opacity-50`}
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

      {usageError !== null && <p class="text-sm text-[var(--color-orange)]">{usageError}</p>}

      {usage !== null && (
        <div class="space-y-2 border-t border-[var(--color-border)] pt-4 text-sm">
          <div class="flex flex-wrap gap-6 tabular-nums">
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
            <ul class="space-y-0.5 text-xs text-[var(--color-text-dim)] tabular-nums">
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
  );
}
