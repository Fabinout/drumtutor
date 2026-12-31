/**
 * Rapport de fin de séance : construit une seule fois à la fin (prises de la
 * séance + progression), puis gardé localement. Affichage, copie, fichier
 * texte et bilan facultatif du coach IA.
 */
import { Fragment } from "preact";
import { useEffect, useState } from "preact/hooks";
import { blockDuration, buildSessionReport, sessionReportToText, type Exercise } from "@laurent/core";
import { ApiError, coachDebrief, getProgressAll, listTakes } from "../api.ts";
import { clearFinishedRun, loadFinishedRun } from "../engine/practice-run.ts";
import { loadReports, saveReport, type StoredReport } from "../engine/practice-reports.ts";

function errorMessage(e: unknown): string {
  return e instanceof ApiError || e instanceof Error ? e.message : String(e);
}

/**
 * Transforme la séance qui vient de finir en rapport (une seule fois) et
 * renvoie le rapport demandé. Une séance arrêtée en moins d'une minute sans
 * aucune prise ne donne pas de rapport.
 */
export function useSessionReport(
  id: string | null,
  exercises: Exercise[],
): { report: StoredReport | null; loading: boolean; error: string | null; update: (r: StoredReport) => void } {
  const [report, setReport] = useState<StoredReport | null>(() =>
    id ? (loadReports().find((r) => r.id === id) ?? null) : null,
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!id) {
      setReport(null);
      return;
    }
    const finished = loadFinishedRun();
    if (!finished || finished.startedIso !== id) {
      setReport(loadReports().find((r) => r.id === id) ?? null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    Promise.all([listTakes({ limit: 500 }), getProgressAll()])
      .then(([takes, progressById]) => {
        if (cancelled) return;
        const built = buildSessionReport({
          blocks: finished.session.blocks,
          timings: finished.timings,
          startedIso: finished.startedIso,
          endedIso: finished.endedIso,
          completed: finished.completed,
          takes,
          exercises,
          startBpmById: finished.startBpmById,
          progressById,
        });
        clearFinishedRun();
        if (built.totalTakes === 0 && built.actualMinutes < 1) {
          setReport(null);
          return;
        }
        saveReport(built);
        setReport(built);
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(`Rapport impossible : ${errorMessage(e)}`);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // Le catalogue intégré suffit pour les titres : pas besoin d'attendre le serveur.
  }, [id]);

  const update = (r: StoredReport) => {
    saveReport(r);
    setReport(r);
  };
  return { report, loading, error, update };
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleString("fr-FR", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
}

function bpmRange(min: number | null, max: number | null): string {
  if (min === null || max === null) return "—";
  return min === max ? `${min}` : `${min} à ${max}`;
}

export function SessionReportView({ report, onUpdate }: { report: StoredReport; onUpdate: (r: StoredReport) => void }) {
  const [copied, setCopied] = useState(false);
  const [coachLoading, setCoachLoading] = useState(false);
  const [coachError, setCoachError] = useState<string | null>(null);

  const text = () => {
    let t = sessionReportToText(report);
    if (report.coach) {
      t += `\n\nBilan du coach\n${report.coach.message}\nPour demain : ${report.coach.tomorrow}`;
    }
    return t;
  };

  const copy = () => {
    void navigator.clipboard.writeText(text()).then(
      () => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 2000);
      },
      () => setCopied(false),
    );
  };

  const download = () => {
    const blob = new Blob([text()], { type: "text/plain;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `seance-${report.startedIso.slice(0, 10)}.txt`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  const askCoach = () => {
    setCoachLoading(true);
    setCoachError(null);
    coachDebrief({ sinceIso: report.startedIso })
      .then((coach) => onUpdate({ ...report, coach }))
      .catch((e: unknown) => setCoachError(errorMessage(e)))
      .finally(() => setCoachLoading(false));
  };

  return (
    <section class="rounded-lg bg-[var(--color-surface)] p-4 space-y-5">
      <div class="space-y-1">
        <h2 class="text-lg font-bold">
          Rapport de la séance{report.completed ? "" : " (arrêtée en cours)"}
        </h2>
        <p class="text-sm text-[var(--color-text-dim)]">
          {formatDate(report.startedIso)} · {report.actualMinutes} min sur {report.plannedMinutes} prévues ·{" "}
          {report.totalTakes} prise{report.totalTakes > 1 ? "s" : ""}
        </p>
      </div>

      <div class="space-y-2">
        <h3 class="font-bold">Pour la prochaine séance</h3>
        <ul class="list-disc pl-5 space-y-1">
          {report.nextSession.map((tip) => (
            <li key={tip}>{tip}</li>
          ))}
        </ul>
      </div>

      <div class="space-y-2">
        <h3 class="font-bold">Exercices</h3>
        <div class="overflow-x-auto">
          <table class="text-sm border-collapse w-full">
            <thead>
              <tr class="text-left text-[var(--color-text-dim)]">
                <th class="pr-4 pb-1 font-normal">Exercice</th>
                <th class="pr-4 pb-1 font-normal">Prises</th>
                <th class="pr-4 pb-1 font-normal">Joué à (BPM)</th>
                <th class="pr-4 pb-1 font-normal">Score max / moy.</th>
                <th class="pr-4 pb-1 font-normal">Régularité</th>
                <th class="pr-4 pb-1 font-normal">Placement</th>
                <th class="pb-1 font-normal">Tempo prochaine fois</th>
              </tr>
            </thead>
            <tbody>
              {report.exercises.map((e) => (
                <Fragment key={e.exerciseId}>
                  <tr class="border-t border-[var(--color-border)] align-top">
                    <td class="pr-4 pt-2">
                      <span class="font-medium">{e.title}</span>
                      <span class="block text-xs text-[var(--color-text-dim)]">{e.blockLabel ?? "hors programme"}</span>
                    </td>
                    <td class="pr-4 pt-2 tabular-nums">{e.takes}</td>
                    <td class="pr-4 pt-2 tabular-nums">{bpmRange(e.bpmMin, e.bpmMax)}</td>
                    <td class="pr-4 pt-2 tabular-nums">
                      {e.bestScore === null ? "—" : `${e.bestScore} / ${e.meanScore}`}
                    </td>
                    <td class="pr-4 pt-2 tabular-nums">{e.meanStdMs === null ? "—" : `${e.meanStdMs} ms`}</td>
                    <td class="pr-4 pt-2 tabular-nums">
                      {e.meanOffsetMs === null ? "—" : `${e.meanOffsetMs > 0 ? "+" : ""}${e.meanOffsetMs} ms`}
                    </td>
                    <td class="pt-2 tabular-nums whitespace-nowrap">
                      {e.startBpm ?? "?"} → <span class="font-bold">{e.nextBpm ?? "?"}</span>
                      <span class="text-[var(--color-text-dim)]"> / {e.targetBpm ?? "?"}</span>
                    </td>
                  </tr>
                  <tr>
                    <td colSpan={7} class="pb-2 text-[var(--color-text-dim)]">
                      {e.advice}
                    </td>
                  </tr>
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
        <p class="text-xs text-[var(--color-text-dim)]">
          Placement : négatif = en avance sur le clic, positif = en retard. Régularité : écart type des coups, plus
          c'est bas, plus c'est stable.
        </p>
      </div>

      <div class="space-y-2">
        <h3 class="font-bold">Blocs</h3>
        <ul class="text-sm space-y-1">
          {report.blocks.map((b) => (
            <li key={b.label} class="tabular-nums">
              <span class="font-medium">{b.label}</span> : {b.content} ·{" "}
              {blockDuration(b)} sur {b.plannedMinutes} min
            </li>
          ))}
        </ul>
      </div>

      {report.coach && (
        <div class="space-y-2">
          <h3 class="font-bold">Bilan du coach</h3>
          <p>{report.coach.message}</p>
          {report.coach.strengths.length > 0 && (
            <p class="text-sm">
              <span class="font-medium">Points forts :</span> {report.coach.strengths.join(" ; ")}
            </p>
          )}
          {report.coach.weaknesses.length > 0 && (
            <p class="text-sm">
              <span class="font-medium">À travailler :</span> {report.coach.weaknesses.join(" ; ")}
            </p>
          )}
          <p class="text-sm">
            <span class="font-medium">Pour demain :</span> {report.coach.tomorrow}
          </p>
        </div>
      )}

      <div class="flex flex-wrap items-center gap-3">
        <button type="button" onClick={copy} class="rounded border border-[var(--color-border)] px-3 py-1.5 text-sm">
          {copied ? "Copié" : "Copier le rapport"}
        </button>
        <button type="button" onClick={download} class="rounded border border-[var(--color-border)] px-3 py-1.5 text-sm">
          Télécharger (.txt)
        </button>
        {!report.coach && report.totalTakes > 0 && (
          <button
            type="button"
            onClick={askCoach}
            disabled={coachLoading}
            class="rounded border border-[var(--color-border)] px-3 py-1.5 text-sm disabled:opacity-50"
          >
            {coachLoading ? "Le coach analyse…" : "Demander le bilan du coach IA"}
          </button>
        )}
      </div>
      {coachError && <p class="text-sm text-[var(--color-red)]">{coachError}</p>}
    </section>
  );
}
