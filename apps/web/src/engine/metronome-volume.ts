/**
 * Volume du métronome (0 à MAX_METRONOME_VOLUME, 1 = 100 %), persisté dans
 * localStorage et partagé par tous les écrans : un changement s'applique tout
 * de suite au métronome en cours.
 */
import { useEffect, useState } from "preact/hooks";

/** Au-delà de 100 %, un limiteur évite la saturation (utile face au son de la batterie). */
export const MAX_METRONOME_VOLUME = 3;
const DEFAULT_VOLUME = 1;
const STORAGE_KEY = "laurent:metronome-volume";

function clampVolume(value: number): number {
  return Math.min(MAX_METRONOME_VOLUME, Math.max(0, value));
}

function loadVolume(): number {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const value = raw === null ? NaN : Number(raw);
    return Number.isFinite(value) ? clampVolume(value) : DEFAULT_VOLUME;
  } catch {
    return DEFAULT_VOLUME;
  }
}

let current = loadVolume();
const listeners = new Set<(volume: number) => void>();

export function getMetronomeVolume(): number {
  return current;
}

export function setMetronomeVolume(value: number): void {
  if (!Number.isFinite(value)) return;
  const next = clampVolume(value);
  if (next === current) return;
  current = next;
  try {
    localStorage.setItem(STORAGE_KEY, String(next));
  } catch {
    // stockage indisponible : le volume reste valable pour la session
  }
  for (const listener of [...listeners]) listener(next);
}

export function subscribeMetronomeVolume(listener: (volume: number) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useMetronomeVolume(): [number, (volume: number) => void] {
  const [volume, setVolume] = useState(getMetronomeVolume);
  useEffect(() => subscribeMetronomeVolume(setVolume), []);
  return [volume, setMetronomeVolume];
}
