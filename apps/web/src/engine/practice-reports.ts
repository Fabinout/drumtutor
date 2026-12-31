/**
 * Rapports de fin de séance, gardés dans localStorage (les plus récents
 * d'abord) pour préparer la séance suivante et revoir les précédentes.
 */
import type { Debrief, SessionReport } from "@laurent/core";

export interface StoredReport extends SessionReport {
  /** Bilan du coach IA, s'il a été demandé. */
  coach?: Debrief;
}

const STORAGE_KEY = "laurent:practice-reports";
const MAX_REPORTS = 30;

export function loadReports(): StoredReport[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]") as unknown;
    return Array.isArray(parsed)
      ? (parsed as StoredReport[]).filter((r) => typeof r?.id === "string" && Array.isArray(r.exercises))
      : [];
  } catch {
    return [];
  }
}

/** Ajoute ou remplace (même id) un rapport. */
export function saveReport(report: StoredReport): void {
  const others = loadReports().filter((r) => r.id !== report.id);
  const next = [report, ...others]
    .sort((a, b) => b.startedIso.localeCompare(a.startedIso))
    .slice(0, MAX_REPORTS);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // stockage indisponible : le rapport reste affiché jusqu'au rechargement
  }
}
