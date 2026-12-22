/**
 * Historique des prises : tableau filtrable par exercice, suppression et
 * graphique d'évolution (score et tempo) pour l'exercice sélectionné.
 */
import { useEffect, useMemo, useState } from "preact/hooks";
import type { TakeRecord } from "@laurent/core";
import { ApiError, deleteTake, listTakes } from "../api.ts";
import { exerciseTitle } from "./library-screen.tsx";

type TakeWithId = TakeRecord & { id: number };

function errorMessage(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  return e instanceof Error ? e.message : String(e);
}

function formatDateFr(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString("fr-FR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatShortDateFr(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("fr-FR", { day: "2-digit", month: "short" });
}

function formatSignedMs(v: number | null): string {
  if (v === null) return "—";
  const rounded = Math.round(v);
  return `${rounded > 0 ? "+" : ""}${rounded} ms`;
}

function formatMs(v: number | null): string {
  if (v === null) return "—";
  return `${v.toFixed(1)} ms`;
}

function modeLabel(mode: TakeRecord["mode"]): string {
  return mode === "blind" ? "Aveugle" : "Direct";
}

const SCORE_COLOR = "var(--color-accent)";
const TEMPO_COLOR = "var(--color-blue)";

/** Graphique SVG maison : score (axe gauche) et tempo (axe droit) dans le temps. */
function ProgressChart({ takes }: { takes: TakeWithId[] }) {
  const ordered = useMemo(
    () =>
      [...takes].sort((a, b) => {
        const da = Date.parse(a.dateIso);
        const db = Date.parse(b.dateIso);
        const diff = (Number.isNaN(da) ? 0 : da) - (Number.isNaN(db) ? 0 : db);
        return diff !== 0 ? diff : a.id - b.id;
      }),
    [takes],
  );

  const W = 720;
  const H = 300;
  const LEFT = 48;
  const RIGHT = 52;
  const TOP = 28;
  const BOTTOM = 36;
  const plotW = W - LEFT - RIGHT;
  const plotH = H - TOP - BOTTOM;

  const times = ordered.map((take, index) => {
    const parsed = Date.parse(take.dateIso);
    return Number.isNaN(parsed) ? index : parsed;
  });
  const minT = Math.min(...times);
  const maxT = Math.max(...times);
  const xFor = (t: number): number =>
    maxT === minT ? LEFT + plotW / 2 : LEFT + ((t - minT) / (maxT - minT)) * plotW;
  const yScore = (score: number): number =>
    TOP + (1 - Math.max(0, Math.min(100, score)) / 100) * plotH;

  const bpms = ordered.map((take) => take.bpm);
  let tempoMin = Math.floor((Math.min(...bpms) - 5) / 10) * 10;
  let tempoMax = Math.ceil((Math.max(...bpms) + 5) / 10) * 10;
  if (tempoMin < 0) tempoMin = 0;
  if (tempoMax <= tempoMin) tempoMax = tempoMin + 20;
  const yTempo = (bpm: number): number =>
    TOP + (1 - (bpm - tempoMin) / (tempoMax - tempoMin)) * plotH;

  const scoreTicks = [0, 25, 50, 75, 100];
  const tempoTicks = [tempoMin, (tempoMin + tempoMax) / 2, tempoMax];

  const scorePoints = ordered.map((take, i) => ({
    take,
    x: xFor(times[i]),
    y: yScore(take.score),
  }));
  const tempoPoints = ordered.map((take, i) => ({
    take,
    x: xFor(times[i]),
    y: yTempo(take.bpm),
  }));

  const polyline = (points: { x: number; y: number }[]): string =>
    points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");

  const markerStyle = (color: string, blind: boolean) => ({
    stroke: color,
    strokeWidth: 2,
    fill: blind ? color : "var(--color-surface)",
  });

  return (
    <div class="space-y-2">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        class="w-full h-auto block"
        role="img"
        aria-label="Évolution du score et du tempo au fil des prises"
      >
        <text x={LEFT} y={12} font-size="11" style={{ fill: SCORE_COLOR }}>
          Score (0-100)
        </text>
        <text
          x={W - RIGHT}
          y={12}
          font-size="11"
          text-anchor="end"
          style={{ fill: TEMPO_COLOR }}
        >
          Tempo (BPM)
        </text>

        {/* Grille et axe gauche (score) */}
        {scoreTicks.map((tick) => {
          const y = yScore(tick);
          return (
            <g key={`stitch-${tick}`}>
              <line
                x1={LEFT}
                x2={LEFT + plotW}
                y1={y}
                y2={y}
                style={{ stroke: "var(--color-border)" }}
                stroke-width="1"
              />
              <text
                x={LEFT - 6}
                y={y}
                font-size="10"
                text-anchor="end"
                dominant-baseline="middle"
                style={{ fill: "var(--color-text-dim)" }}
              >
                {tick}
              </text>
            </g>
          );
        })}

        {/* Axe droit (tempo) */}
        {tempoTicks.map((tick) => {
          const y = yTempo(tick);
          return (
            <text
              key={`tempo-tick-${tick}`}
              x={LEFT + plotW + 6}
              y={y}
              font-size="10"
              text-anchor="start"
              dominant-baseline="middle"
              style={{ fill: "var(--color-text-dim)" }}
            >
              {Math.round(tick)}
            </text>
          );
        })}

        {/* Axe horizontal : dates */}
        <line
          x1={LEFT}
          x2={LEFT + plotW}
          y1={TOP + plotH}
          y2={TOP + plotH}
          style={{ stroke: "var(--color-border)" }}
          stroke-width="1"
        />
        {ordered.length === 1 ? (
          <text
            x={LEFT + plotW / 2}
            y={H - 12}
            font-size="10"
            text-anchor="middle"
            style={{ fill: "var(--color-text-dim)" }}
          >
            {formatShortDateFr(ordered[0].dateIso)}
          </text>
        ) : (
          <>
            <text
              x={LEFT}
              y={H - 12}
              font-size="10"
              text-anchor="start"
              style={{ fill: "var(--color-text-dim)" }}
            >
              {formatShortDateFr(ordered[0].dateIso)}
            </text>
            <text
              x={LEFT + plotW}
              y={H - 12}
              font-size="10"
              text-anchor="end"
              style={{ fill: "var(--color-text-dim)" }}
            >
              {formatShortDateFr(ordered[ordered.length - 1].dateIso)}
            </text>
          </>
        )}

        {/* Courbes */}
        {ordered.length > 1 && (
          <>
            <polyline
              fill="none"
              stroke-width="2"
              stroke-linejoin="round"
              stroke-linecap="round"
              points={polyline(scorePoints)}
              style={{ stroke: SCORE_COLOR }}
            />
            <polyline
              fill="none"
              stroke-width="2"
              stroke-linejoin="round"
              stroke-linecap="round"
              points={polyline(tempoPoints)}
              style={{ stroke: TEMPO_COLOR }}
            />
          </>
        )}

        {/* Points du score */}
        {scorePoints.map(({ take, x, y }) => (
          <circle
            key={`score-${take.id}`}
            cx={x}
            cy={y}
            r={4}
            style={markerStyle(SCORE_COLOR, take.mode === "blind")}
          >
            <title>
              {`${formatDateFr(take.dateIso)} · score ${take.score}/100 · ${modeLabel(take.mode)}`}
            </title>
          </circle>
        ))}

        {/* Points du tempo */}
        {tempoPoints.map(({ take, x, y }) => (
          <circle
            key={`tempo-${take.id}`}
            cx={x}
            cy={y}
            r={4}
            style={markerStyle(TEMPO_COLOR, take.mode === "blind")}
          >
            <title>
              {`${formatDateFr(take.dateIso)} · ${take.bpm} BPM · ${modeLabel(take.mode)}`}
            </title>
          </circle>
        ))}
      </svg>

      <div class="flex flex-wrap items-center gap-4 text-xs text-[var(--color-text-dim)]">
        <span class="flex items-center gap-1.5">
          <span
            class="inline-block w-4 h-0.5 rounded"
            style={{ background: SCORE_COLOR }}
          />
          Score
        </span>
        <span class="flex items-center gap-1.5">
          <span
            class="inline-block w-4 h-0.5 rounded"
            style={{ background: TEMPO_COLOR }}
          />
          Tempo
        </span>
        <span class="flex items-center gap-1.5">
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
            <circle
              cx="6"
              cy="6"
              r="4"
              style={{ fill: "var(--color-text-dim)" }}
            />
          </svg>
          À l'aveugle (plein)
        </span>
        <span class="flex items-center gap-1.5">
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
            <circle
              cx="6"
              cy="6"
              r="4"
              style={{
                fill: "var(--color-surface)",
                stroke: "var(--color-text-dim)",
                strokeWidth: 2,
              }}
            />
          </svg>
          Direct (creux)
        </span>
      </div>
    </div>
  );
}

export function HistoryScreen() {
  const [takes, setTakes] = useState<TakeWithId[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<string>("all");
  const [busy, setBusy] = useState(false);

  const load = () => {
    listTakes({ limit: 200 })
      .then((list) => {
        setTakes(list);
        setError(null);
      })
      .catch((e: unknown) => {
        setError(errorMessage(e));
      });
  };

  useEffect(() => {
    load();
  }, []);

  // Exercices ayant au moins une prise, pour le filtre.
  const filterOptions = useMemo(() => {
    if (takes === null) return [];
    const ids = Array.from(new Set(takes.map((take) => take.exerciseId)));
    return ids
      .map((id) => ({ id, title: exerciseTitle(id) }))
      .sort((a, b) => a.title.localeCompare(b.title, "fr"));
  }, [takes]);

  const filteredTakes = useMemo(() => {
    if (takes === null) return [];
    if (filter === "all") return takes;
    return takes.filter((take) => take.exerciseId === filter);
  }, [takes, filter]);

  const chartTakes = useMemo(() => {
    if (filter === "all" || takes === null) return [];
    return takes.filter((take) => take.exerciseId === filter);
  }, [takes, filter]);

  const onDelete = async (take: TakeWithId) => {
    const label = `${exerciseTitle(take.exerciseId)} · ${formatDateFr(take.dateIso)}`;
    if (!window.confirm(`Supprimer définitivement la prise « ${label} » ?`)) return;
    setBusy(true);
    try {
      await deleteTake(take.id);
      load();
    } catch (e: unknown) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div class="flex-1 min-h-0 overflow-auto p-6 space-y-6">
      <header class="space-y-1">
        <h1 class="text-xl font-bold">Historique</h1>
        <p class="text-sm text-[var(--color-text-dim)]">
          Tes dernières prises, avec le détail du score, du biais et de la régularité.
        </p>
      </header>

      {error !== null && (
        <p class="rounded border border-[var(--color-orange)] bg-[var(--color-surface)] px-4 py-3 text-sm text-[var(--color-orange)]">
          {error}
        </p>
      )}

      {takes === null && error === null && (
        <p class="text-sm text-[var(--color-text-dim)]">Chargement…</p>
      )}

      {takes !== null && takes.length === 0 && (
        <p class="text-sm text-[var(--color-text-dim)]">
          Aucune prise enregistrée pour l'instant. Choisis un exercice dans la{" "}
          <a href="#/bibliotheque" class="underline text-[var(--color-accent)]">
            bibliothèque
          </a>{" "}
          pour commencer.
        </p>
      )}

      {takes !== null && takes.length > 0 && (
        <>
          <section class="flex flex-wrap items-end gap-4 text-sm">
            <label class="space-y-1">
              <span class="block text-[var(--color-text-dim)]">Exercice</span>
              <select
                value={filter}
                onChange={(e) => setFilter(e.currentTarget.value)}
                class="rounded border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1"
              >
                <option value="all">Tous les exercices</option>
                {filterOptions.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.title}
                  </option>
                ))}
              </select>
            </label>
            <span class="text-[var(--color-text-dim)] pb-1">
              {filteredTakes.length} prise{filteredTakes.length > 1 ? "s" : ""}
            </span>
          </section>

          {filter !== "all" && (
            <section class="rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] p-4 space-y-3">
              <h2 class="font-bold">
                Évolution · {exerciseTitle(filter)}
              </h2>
              {chartTakes.length === 0 ? (
                <p class="text-sm text-[var(--color-text-dim)]">
                  Aucune prise pour cet exercice.
                </p>
              ) : (
                <ProgressChart takes={chartTakes} />
              )}
            </section>
          )}

          <section class="overflow-x-auto">
            <table class="w-full text-sm border-collapse">
              <thead>
                <tr class="text-left text-[var(--color-text-dim)]">
                  <th class="pr-4 pb-2 font-normal">Date</th>
                  <th class="pr-4 pb-2 font-normal">Exercice</th>
                  <th class="pr-4 pb-2 font-normal text-right">Tempo</th>
                  <th class="pr-4 pb-2 font-normal">Mode</th>
                  <th class="pr-4 pb-2 font-normal text-right">Score</th>
                  <th class="pr-4 pb-2 font-normal text-right">Biais</th>
                  <th class="pr-4 pb-2 font-normal text-right">Régularité</th>
                  <th class="pb-2 font-normal" />
                </tr>
              </thead>
              <tbody>
                {filteredTakes.map((take) => (
                  <tr key={take.id} class="border-t border-[var(--color-border)]">
                    <td class="pr-4 py-2 whitespace-nowrap tabular-nums">
                      {formatDateFr(take.dateIso)}
                    </td>
                    <td class="pr-4 py-2">{exerciseTitle(take.exerciseId)}</td>
                    <td class="pr-4 py-2 text-right tabular-nums">{take.bpm}</td>
                    <td class="pr-4 py-2">{modeLabel(take.mode)}</td>
                    <td class="pr-4 py-2 text-right tabular-nums">{take.score}</td>
                    <td class="pr-4 py-2 text-right tabular-nums">
                      {formatSignedMs(take.meanOffsetMs)}
                    </td>
                    <td class="pr-4 py-2 text-right tabular-nums">
                      {formatMs(take.stdMs)}
                    </td>
                    <td class="py-2 text-right">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void onDelete(take)}
                        class="px-2 py-1 rounded border border-[var(--color-border)] text-[var(--color-text-dim)] hover:text-[var(--color-red)] hover:border-[var(--color-red)] disabled:opacity-50"
                      >
                        Supprimer
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {filteredTakes.length === 0 && (
              <p class="text-sm text-[var(--color-text-dim)] mt-2">
                Aucune prise pour cet exercice.
              </p>
            )}
          </section>
        </>
      )}
    </div>
  );
}
