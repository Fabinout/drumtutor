/**
 * Morceaux : recherche dans la bibliothèque Guitar Pro (clé USB) et lecture
 * d'un morceau (paramètre « path » du hash).
 */
import { useEffect, useRef, useState } from "preact/hooks";
import { ApiError, searchSongs, type SongEntry, type SongSearchResponse } from "../api.ts";
import { loadRecentSongs, rememberSong } from "../engine/recent-songs.ts";
import { hrefTo, useHashParams } from "../routing.ts";
import { SongPlayer } from "./song-player.tsx";

const PAGE_SIZE = 50;

function errorMessage(e: unknown): string {
  return e instanceof ApiError || e instanceof Error ? e.message : String(e);
}

function SongRow({ song }: { song: SongEntry }) {
  return (
    <li>
      <a
        href={hrefTo("#/morceaux", { path: song.path })}
        onClick={() => rememberSong(song)}
        class="flex items-baseline gap-3 rounded px-3 py-2 hover:bg-[var(--color-border)]"
      >
        <span class="font-medium">{song.title}</span>
        <span class="text-sm text-[var(--color-text-dim)]">{song.artist}</span>
        {song.format !== "gpx" && (
          <span class="ml-auto text-xs text-[var(--color-text-dim)] uppercase">{song.format}</span>
        )}
      </a>
    </li>
  );
}

function SongSearch() {
  const [query, setQuery] = useState("");
  const [data, setData] = useState<SongSearchResponse | null>(null);
  const [songs, setSongs] = useState<SongEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [recent] = useState(loadRecentSongs);
  const tokenRef = useRef(0);

  const run = (q: string, offset: number, rescan = false) => {
    const token = ++tokenRef.current;
    setLoading(true);
    setError(null);
    searchSongs(q, { limit: PAGE_SIZE, offset, rescan })
      .then((res) => {
        if (token !== tokenRef.current) return;
        setData(res);
        setSongs((prev) => (offset === 0 ? res.songs : [...prev, ...res.songs]));
        setLoading(false);
      })
      .catch((e: unknown) => {
        if (token !== tokenRef.current) return;
        setError(errorMessage(e));
        setLoading(false);
      });
  };

  // Recherche à la frappe, avec un court délai.
  useEffect(() => {
    const timer = window.setTimeout(() => run(query, 0), query === "" ? 0 : 200);
    return () => window.clearTimeout(timer);
  }, [query]);

  const searching = query.trim() !== "";

  return (
    <div class="flex-1 overflow-auto p-6 space-y-6">
      <div class="flex flex-wrap items-baseline gap-4">
        <h1 class="text-xl font-bold">Morceaux</h1>
        {data?.available && (
          <span class="text-sm text-[var(--color-text-dim)] tabular-nums">
            {data.count.toLocaleString("fr-FR")} tablatures
          </span>
        )}
      </div>

      <input
        type="search"
        value={query}
        onInput={(e) => setQuery(e.currentTarget.value)}
        placeholder="Artiste ou titre (ex. ramones blitzkrieg)"
        autoFocus
        class="w-full max-w-xl rounded border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2"
      />

      {error && <p class="text-sm text-[var(--color-red)]">{error}</p>}

      {data && !data.available && (
        <div class="space-y-2 text-sm">
          <p>
            Bibliothèque introuvable : branche la clé USB « Untitled » (dossier{" "}
            <code>{data.dir}</code>).
          </p>
          <button
            type="button"
            onClick={() => run(query, 0, true)}
            class="rounded border border-[var(--color-border)] px-3 py-1"
          >
            Réessayer
          </button>
        </div>
      )}

      {!searching && recent.length > 0 && (
        <section class="space-y-2">
          <h2 class="text-sm text-[var(--color-text-dim)]">Ouverts récemment</h2>
          <ul class="max-w-3xl">
            {recent.map((song) => (
              <SongRow key={song.path} song={song} />
            ))}
          </ul>
        </section>
      )}

      {data?.available && (
        <section class="space-y-2">
          <h2 class="text-sm text-[var(--color-text-dim)] tabular-nums">
            {searching
              ? `${data.total.toLocaleString("fr-FR")} résultat${data.total > 1 ? "s" : ""}`
              : "Tous les morceaux"}
          </h2>
          {songs.length === 0 && !loading && <p class="text-sm">Aucun morceau ne correspond.</p>}
          <ul class="max-w-3xl">
            {songs.map((song) => (
              <SongRow key={song.path} song={song} />
            ))}
          </ul>
          {songs.length < data.total && (
            <button
              type="button"
              disabled={loading}
              onClick={() => run(query, songs.length)}
              class="rounded border border-[var(--color-border)] px-3 py-1 text-sm disabled:opacity-50"
            >
              Afficher plus
            </button>
          )}
        </section>
      )}

      {loading && !data && <p class="text-sm text-[var(--color-text-dim)]">Lecture de la bibliothèque…</p>}
    </div>
  );
}

export function SongsScreen() {
  const params = useHashParams();
  const path = params.get("path");
  return path ? <SongPlayer key={path} path={path} /> : <SongSearch />;
}
