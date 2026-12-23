/**
 * Historique des prises : tableau filtrable par exercice, suppression et
 * graphiques d'évolution (score et tempo) pour l'exercice sélectionné.
 */
import { useEffect, useMemo, useState } from "preact/hooks";
import type { TakeRecord } from "@laurent/core";
import { ApiError, deleteTake, listTakes } from "../api.ts";
import { hrefTo, useHashParams } from "../routing.ts";
import { exerciseTitle } from "./library-screen.tsx";

type TakeWithId = TakeRecord & { id: number };

const PAGE_SIZE = 20;

const SECONDARY_BUTTON =
  "px-4 py-1.5 rounded border border-[var(--color-border)] text-sm hover:bg-[var(--color-border)] disabled:opacity-50";

const ROW_GRID =
  "grid grid-cols-[10rem_minmax(8rem,1fr)_4rem_4.5rem_4rem_5rem_5.5rem_1.5rem] items-center gap-4";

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

/** Graphique SVG maison : score puis tempo empilés, partageant l'axe X (numéro de prise). */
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

  // Largeur proche de celle de l'écran : le SVG s'affiche à peu près à l'échelle 1, textes lisibles et graphique bas.
  const W = 1400;
  const LEFT = 44;
  const RIGHT = 12;
  const TOP = 18;
  const SCORE_H = 120;
  const GAP = 44;
  const TEMPO_H = 64;
  const X_LABEL_H = 22;
  const H = TOP + SCORE_H + GAP + TEMPO_H + X_LABEL_H;
  const plotW = W - LEFT - RIGHT;

  const tempoTop = TOP + SCORE_H + GAP;
  const tempoBottom = tempoTop + TEMPO_H;

  const count = ordered.length;
  const xFor = (index: number): number =>
    count <= 1 ? LEFT + plotW / 2 : LEFT + (index / (count - 1)) * plotW;
  const yScore = (score: number): number =>
    TOP + (1 - Math.max(0, Math.min(100, score)) / 100) * SCORE_H;

  const bpms = ordered.map((take) => take.bpm);
  let tempoMin = Math.floor((Math.min(...bpms) - 5) / 10) * 10;
  let tempoMax = Math.ceil((Math.max(...bpms) + 5) / 10) * 10;
  if (tempoMin < 0) tempoMin = 0;
  if (tempoMax <= tempoMin) tempoMax = tempoMin + 20;
  const yTempo = (bpm: number): number =>
    tempoTop + (1 - (bpm - tempoMin) / (tempoMax - tempoMin)) * TEMPO_H;

  const scoreTicks = [0, 50, 100];
  const tempoTicks = [tempoMin, (tempoMin + tempoMax) / 2, tempoMax];

  const scorePoints = ordered.map((take, i) => ({
    take,
    x: xFor(i),
    y: yScore(take.score),
  }));
  const tempoPoints = ordered.map((take, i) => ({
    take,
    x: xFor(i),
    y: yTempo(take.bpm),
  }));

  const polyline = (points: { x: number; y: number }[]): string =>
    points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");

  const markerStyle = (color: string, blind: boolean) => ({
    stroke: color,
    strokeWidth: 2,
    fill: blind ? color : "var(--color-surface)",
  });

  // Numéros affichés sur l'axe X : tous jusqu'à 10 prises, puis un sur deux environ.
  const xStep = count <= 10 ? 1 : Math.ceil(count / 10);
  const xTickIndexes = ordered
    .map((_, i) => i)
    .filter((i) => i % xStep === 0 || i === count - 1);

  const axisTextStyle = { fill: "var(--color-text-dim)" };

  const chartTooltip = (take: TakeWithId): string =>
    `${formatDateFr(take.dateIso)}, score ${take.score}/100, ${take.bpm} BPM, ${modeLabel(take.mode)}`;

  return (
    <div class="space-y-3">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        class="w-full h-auto block"
        role="img"
        aria-label="Score et tempo au fil des prises"
      >
        <text x={LEFT} y={12} font-size="11" style={{ fill: SCORE_COLOR }}>
          Score (0-100)
        </text>

        {/* Grille et axe gauche du score */}
        {scoreTicks.map((tick) => {
          const y = yScore(tick);
          return (
            <g key={`score-tick-${tick}`}>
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
                style={axisTextStyle}
              >
                {tick}
              </text>
            </g>
          );
        })}

        <text x={LEFT} y={tempoTop - 10} font-size="11" style={{ fill: TEMPO_COLOR }}>
          Tempo (BPM)
        </text>

        {/* Grille et axe gauche du tempo */}
        {tempoTicks.map((tick) => {
          const y = yTempo(tick);
          return (
            <g key={`tempo-tick-${tick}`}>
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
                style={axisTextStyle}
              >
                {Math.round(tick)}
              </text>
            </g>
          );
        })}

        {/* Axe X commun : numéro de prise */}
        <line
          x1={LEFT}
          x2={LEFT + plotW}
          y1={tempoBottom}
          y2={tempoBottom}
          style={{ stroke: "var(--color-border)" }}
          stroke-width="1"
        />
        {xTickIndexes.map((i) => (
          <text
            key={`x-${i}`}
            x={xFor(i)}
            y={tempoBottom + 14}
            font-size="10"
            text-anchor="middle"
            style={axisTextStyle}
          >
            {i + 1}
          </text>
        ))}

        {/* Traits droits entre les points */}
        {count > 1 && (
          <>
            <polyline
              fill="none"
              stroke-width="2"
              points={polyline(scorePoints)}
              style={{ stroke: SCORE_COLOR }}
            />
            <polyline
              fill="none"
              stroke-width="2"
              points={polyline(tempoPoints)}
              style={{ stroke: TEMPO_COLOR }}
            />
          </>
        )}

        {/* Points du score : carrés pleins (à l'aveugle) ou creux (direct) */}
        {scorePoints.map(({ take, x, y }) => (
          <rect
            key={`score-${take.id}`}
            x={x - 4}
            y={y - 4}
            width={8}
            height={8}
            style={markerStyle(SCORE_COLOR, take.mode === "blind")}
          >
            <title>{chartTooltip(take)}</title>
          </rect>
        ))}

        {/* Points du tempo */}
        {tempoPoints.map(({ take, x, y }) => (
          <rect
            key={`tempo-${take.id}`}
            x={x - 4}
            y={y - 4}
            width={8}
            height={8}
            style={markerStyle(TEMPO_COLOR, take.mode === "blind")}
          >
            <title>{chartTooltip(take)}</title>
          </rect>
        ))}
      </svg>

      <div class="flex flex-wrap items-center gap-6 text-xs text-[var(--color-text-dim)]">
        <span class="flex items-center gap-1.5">
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
            <rect x="2" y="2" width="8" height="8" style={{ fill: "var(--color-text-dim)" }} />
          </svg>
          À l'aveugle
        </span>
        <span class="flex items-center gap-1.5">
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
            <rect
              x="3"
              y="3"
              width="6"
              height="6"
              style={{
                fill: "var(--color-surface)",
                stroke: "var(--color-text-dim)",
                strokeWidth: 2,
              }}
            />
          </svg>
          Direct
        </span>
      </div>
    </div>
  );
}

export function HistoryScreen() {
  const params = useHashParams();
  const [takes, setTakes] = useState<TakeWithId[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<string>(() => params.get("exercice") ?? "all");
  const [visibleCount, setVisibleCount] = useState<number>(PAGE_SIZE);
  const [busy, setBusy] = useState(false);

  // Un changement de hash (lien de navigation) réaligne le filtre.
  useEffect(() => {
    setFilter(params.get("exercice") ?? "all");
    setVisibleCount(PAGE_SIZE);
  }, [params]);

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

  const visibleTakes = filteredTakes.slice(0, visibleCount);

  const applyFilter = (value: string) => {
    setFilter(value);
    setVisibleCount(PAGE_SIZE);
    history.replaceState(
      null,
      "",
      hrefTo("#/historique", value === "all" ? undefined : { exercice: value }),
    );
  };

  const onDelete = async (take: TakeWithId) => {
    const label = `${exerciseTitle(take.exerciseId)} du ${formatDateFr(take.dateIso)}`;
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
      <h1 class="text-xl font-bold">Historique</h1>

      {error !== null && <p class="text-sm text-[var(--color-red)]">{error}</p>}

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
                onChange={(e) => applyFilter(e.currentTarget.value)}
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
          </section>

          {filter !== "all" && filteredTakes.length > 0 && (
            <ProgressChart takes={filteredTakes} />
          )}

          <section class="overflow-x-auto">
            <div class="min-w-[780px] text-sm">
              <div class="flex items-center gap-4 pb-2 text-[var(--color-text-dim)]">
                <div class={`${ROW_GRID} flex-1 px-2`}>
                  <span>Date</span>
                  <span>Exercice</span>
                  <span class="text-right">Tempo</span>
                  <span>Mode</span>
                  <span class="text-right">Score</span>
                  <span class="text-right">Biais</span>
                  <span class="text-right">Régularité</span>
                  <span />
                </div>
                <span class="w-16 shrink-0" />
              </div>
              <ul>
                {visibleTakes.map((take) => (
                  <li
                    key={take.id}
                    class="flex items-center gap-4 border-t border-[var(--color-border)]"
                  >
                    <a
                      href={hrefTo("#/exercice", { id: take.exerciseId })}
                      class={`${ROW_GRID} flex-1 rounded px-2 py-2 hover:bg-[var(--color-border)]`}
                    >
                      <span class="whitespace-nowrap tabular-nums">
                        {formatDateFr(take.dateIso)}
                      </span>
                      <span class="truncate">{exerciseTitle(take.exerciseId)}</span>
                      <span class="text-right tabular-nums">{take.bpm}</span>
                      <span>{modeLabel(take.mode)}</span>
                      <span class="text-right tabular-nums">{take.score}</span>
                      <span class="text-right tabular-nums">
                        {formatSignedMs(take.meanOffsetMs)}
                      </span>
                      <span class="text-right tabular-nums">{formatMs(take.stdMs)}</span>
                      <span
                        aria-hidden="true"
                        class="text-right text-xl leading-none text-[var(--color-text-dim)]"
                      >
                        ›
                      </span>
                    </a>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        void onDelete(take);
                      }}
                      class="w-16 shrink-0 text-right text-xs text-[var(--color-text-dim)] hover:text-[var(--color-red)] disabled:opacity-50"
                    >
                      Supprimer
                    </button>
                  </li>
                ))}
              </ul>
            </div>
            {filteredTakes.length === 0 && (
              <p class="text-sm text-[var(--color-text-dim)] mt-2">
                Aucune prise pour cet exercice.
              </p>
            )}
            {filteredTakes.length > visibleCount && (
              <button
                type="button"
                onClick={() => setVisibleCount((n) => n + PAGE_SIZE)}
                class={`${SECONDARY_BUTTON} mt-3`}
              >
                Afficher plus
              </button>
            )}
          </section>
        </>
      )}
    </div>
  );
}
