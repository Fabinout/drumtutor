/** Derniers morceaux ouverts (localStorage), pour y revenir d'un clic. */
import type { SongEntry } from "../api.ts";

const STORAGE_KEY = "laurent:recent-songs";
const MAX_RECENT = 10;

function isSongEntry(value: unknown): value is SongEntry {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return typeof v.path === "string" && typeof v.artist === "string" && typeof v.title === "string" && typeof v.format === "string";
}

export function loadRecentSongs(): SongEntry[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter(isSongEntry).slice(0, MAX_RECENT) : [];
  } catch {
    return [];
  }
}

export function rememberSong(song: SongEntry): void {
  const next = [song, ...loadRecentSongs().filter((s) => s.path !== song.path)].slice(0, MAX_RECENT);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // stockage indisponible : pas d'historique
  }
}
