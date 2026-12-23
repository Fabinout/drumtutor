/** Persistance de la calibration dans localStorage, séparée par mode d'entrée. */
import type { InputMode } from "./input-mode.ts";

export interface SavedCalibration {
  offsetMs: number;
  jitterMs: number;
  used: number;
  bpm: number;
  dateIso: string;
}

function storageKey(mode: InputMode): string {
  // Clé historique conservée pour la batterie (compatibilité).
  return mode === "clavier" ? "laurent:calibration:clavier" : "laurent:calibration";
}

export function loadCalibration(mode: InputMode): SavedCalibration | null {
  try {
    const raw = localStorage.getItem(storageKey(mode));
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return null;
    const obj = parsed as Record<string, unknown>;
    if (
      typeof obj.offsetMs !== "number" ||
      typeof obj.jitterMs !== "number" ||
      typeof obj.used !== "number" ||
      typeof obj.bpm !== "number" ||
      typeof obj.dateIso !== "string"
    ) {
      return null;
    }
    if (
      !Number.isFinite(obj.offsetMs) ||
      !Number.isFinite(obj.jitterMs) ||
      !Number.isFinite(obj.used) ||
      !Number.isFinite(obj.bpm)
    ) {
      return null;
    }
    return {
      offsetMs: obj.offsetMs,
      jitterMs: obj.jitterMs,
      used: obj.used,
      bpm: obj.bpm,
      dateIso: obj.dateIso,
    };
  } catch {
    return null;
  }
}

export function saveCalibration(mode: InputMode, c: SavedCalibration): void {
  try {
    localStorage.setItem(storageKey(mode), JSON.stringify(c));
  } catch {
    // stockage indisponible ou plein : on ignore
  }
}
