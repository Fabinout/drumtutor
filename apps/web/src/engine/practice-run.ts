/**
 * Séance en cours : blocs, bloc actif et minuteur, persistés dans localStorage
 * pour survivre à un rechargement et suivre l'utilisateur d'un écran à l'autre
 * (exercice, morceaux).
 */
import { useEffect, useState } from "preact/hooks";
import type { PracticeBlock, PracticeSession } from "@laurent/core";
import { hrefTo } from "../routing.ts";

export interface PracticeRun {
  session: PracticeSession;
  blockIndex: number;
  /** Début du bloc actif (Date.now()). */
  blockStartedAt: number;
  /** Date de début de la séance (ISO), pour ne pas reprendre une séance d'un autre jour. */
  startedIso: string;
}

const STORAGE_KEY = "laurent:practice-run";

function isSameDay(iso: string, now: Date): boolean {
  const d = new Date(iso);
  return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
}

function loadRun(): PracticeRun | null {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as PracticeRun | null;
    if (
      parsed === null ||
      typeof parsed.blockIndex !== "number" ||
      typeof parsed.blockStartedAt !== "number" ||
      typeof parsed.startedIso !== "string" ||
      !Array.isArray(parsed.session?.blocks) ||
      !isSameDay(parsed.startedIso, new Date())
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

let current: PracticeRun | null = loadRun();
const listeners = new Set<(run: PracticeRun | null) => void>();

function save(run: PracticeRun | null): void {
  current = run;
  try {
    if (run === null) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, JSON.stringify(run));
  } catch {
    // stockage indisponible : la séance reste valable jusqu'au rechargement
  }
  for (const listener of [...listeners]) listener(run);
}

export function getPracticeRun(): PracticeRun | null {
  return current;
}

/** Adresse de l'écran où se joue un bloc. */
export function hrefForBlock(block: PracticeBlock): string {
  if (block.kind === "song") return block.song ? hrefTo("#/morceaux", { path: block.song.path }) : "#/morceaux";
  if (!block.exerciseId) return "#/bibliotheque";
  const params: Record<string, string> = { id: block.exerciseId };
  if (block.variant === "clic-intermittent") params.clic = "intermittent";
  return hrefTo("#/exercice", params);
}

function goToBlock(run: PracticeRun): void {
  const block = run.session.blocks[run.blockIndex];
  if (block) location.hash = hrefForBlock(block);
}

export function startPracticeRun(session: PracticeSession): void {
  const run: PracticeRun = { session, blockIndex: 0, blockStartedAt: Date.now(), startedIso: new Date().toISOString() };
  save(run);
  goToBlock(run);
}

/** Passe au bloc suivant (ou termine la séance après le dernier). */
export function nextPracticeBlock(): void {
  if (!current) return;
  const nextIndex = current.blockIndex + 1;
  if (nextIndex >= current.session.blocks.length) {
    stopPracticeRun();
    location.hash = hrefTo("#/seance", { terminee: "1" });
    return;
  }
  const run = { ...current, blockIndex: nextIndex, blockStartedAt: Date.now() };
  save(run);
  goToBlock(run);
}

/** Retourne sur l'écran du bloc actif. */
export function resumePracticeBlock(): void {
  if (current) goToBlock(current);
}

export function stopPracticeRun(): void {
  save(null);
}

export function usePracticeRun(): PracticeRun | null {
  const [run, setRun] = useState(getPracticeRun);
  useEffect(() => {
    listeners.add(setRun);
    return () => {
      listeners.delete(setRun);
    };
  }, []);
  return run;
}
