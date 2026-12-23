/**
 * Mode d'entrée : vrai kit MIDI (« batterie ») ou clavier de l'ordinateur
 * (« clavier »), persisté dans localStorage et observé par les écrans.
 */
import { useEffect, useState } from "preact/hooks";

export type InputMode = "batterie" | "clavier";

const STORAGE_KEY = "laurent:input-mode";

function loadInputMode(): InputMode {
  try {
    return localStorage.getItem(STORAGE_KEY) === "clavier" ? "clavier" : "batterie";
  } catch {
    return "batterie";
  }
}

let currentMode: InputMode = loadInputMode();
const listeners = new Set<(mode: InputMode) => void>();

export function getInputMode(): InputMode {
  return currentMode;
}

export function setInputMode(mode: InputMode): void {
  if (mode === currentMode) return;
  currentMode = mode;
  try {
    localStorage.setItem(STORAGE_KEY, mode);
  } catch {
    // stockage indisponible : le mode reste valable pour la session
  }
  for (const listener of [...listeners]) listener(mode);
}

export function subscribeInputMode(listener: (mode: InputMode) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useInputMode(): [InputMode, (mode: InputMode) => void] {
  const [mode, setMode] = useState<InputMode>(getInputMode);
  useEffect(() => subscribeInputMode(setMode), []);
  return [mode, setInputMode];
}
