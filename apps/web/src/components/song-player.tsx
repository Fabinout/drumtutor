/**
 * Lecture d'un morceau Guitar Pro : la piste batterie est affichée, toutes les
 * pistes sont jouées par le synthétiseur d'alphaTab (SoundFont GM) et la
 * batterie du morceau peut être coupée pour jouer à sa place.
 */
import { useEffect, useRef, useState } from "preact/hooks";
import * as alphaTab from "@coderline/alphatab";
import { ApiError, fetchSongFile } from "../api.ts";
import { MAX_METRONOME_VOLUME, useMetronomeVolume } from "../engine/metronome-volume.ts";
import { MetronomeVolumeSlider } from "./metronome-volume-slider.tsx";

type Track = alphaTab.model.Track;

const SPEEDS = [50, 60, 70, 75, 80, 85, 90, 95, 100, 110, 120] as const;

/** Mode de la batterie du morceau pendant la lecture. */
type DrumMode = "coupee" | "guide" | "normale";

const DRUM_MODES: readonly { mode: DrumMode; label: string }[] = [
  { mode: "coupee", label: "Coupée" },
  { mode: "guide", label: "Guide discret" },
  { mode: "normale", label: "Normale" },
];

function isDrumTrack(track: Track): boolean {
  return track.staves.some((staff) => staff.isPercussion);
}

function formatTime(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

/** Le volume partagé du clic (0 à 300 %) ramené au volume du métronome d'alphaTab (0 à 1). */
function alphaTabClickVolume(volume: number): number {
  return Math.min(1, volume / (MAX_METRONOME_VOLUME / 2));
}

const buttonClass =
  "rounded border border-[var(--color-border)] px-3 py-1 text-sm disabled:opacity-50";

export function SongPlayer({ path }: { path: string }) {
  const host = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const apiRef = useRef<alphaTab.AlphaTabApi | null>(null);

  const [title, setTitle] = useState<string | null>(null);
  const [artist, setArtist] = useState<string | null>(null);
  const [tracks, setTracks] = useState<Track[]>([]);
  const [shownTrack, setShownTrack] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingFile, setLoadingFile] = useState(true);
  const [soundFontPct, setSoundFontPct] = useState(0);
  const [ready, setReady] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState({ current: 0, end: 0 });
  const [speed, setSpeed] = useState(100);
  const [drumMode, setDrumMode] = useState<DrumMode>("coupee");
  const [songVolume, setSongVolume] = useState(0.8);
  const [clickOn, setClickOn] = useState(false);
  const [countIn, setCountIn] = useState(true);
  const [looping, setLooping] = useState(false);
  const [hasRange, setHasRange] = useState(false);
  const [clickVolume] = useMetronomeVolume();

  const drumTracks = tracks.filter(isDrumTrack);

  // Création de l'API alphaTab avec le lecteur (synthétiseur).
  useEffect(() => {
    if (!host.current || !scroller.current) return;
    const api = new alphaTab.AlphaTabApi(host.current, {
      core: { fontDirectory: "/font/" },
      display: { staveProfile: "Score", scale: 1.1 },
      notation: {
        elements: new Map([
          [alphaTab.NotationElement.ScoreTitle, false],
          [alphaTab.NotationElement.ScoreSubTitle, false],
          [alphaTab.NotationElement.ScoreArtist, false],
          [alphaTab.NotationElement.ScoreAlbum, false],
          [alphaTab.NotationElement.ScoreWords, false],
          [alphaTab.NotationElement.ScoreMusic, false],
          [alphaTab.NotationElement.ScoreWordsAndMusic, false],
          [alphaTab.NotationElement.ScoreCopyright, false],
        ]),
      },
      player: {
        playerMode: alphaTab.PlayerMode.EnabledSynthesizer,
        soundFont: "/soundfont/sonivox.sf2",
        scrollElement: scroller.current,
        enableCursor: true,
        enableAnimatedBeatCursor: true,
        enableUserInteraction: true,
      },
    });
    apiRef.current = api;

    api.scoreLoaded.on((score) => {
      setTitle(score.title || null);
      setArtist(score.artist || null);
      setTracks([...score.tracks]);
      const drum = score.tracks.find(isDrumTrack) ?? score.tracks[0];
      if (drum) {
        setShownTrack(drum.index);
        api.renderTracks([drum]);
      }
    });
    api.soundFontLoad.on((e) => {
      if (e.total > 0) setSoundFontPct(Math.round((e.loaded / e.total) * 100));
    });
    api.playerReady.on(() => setReady(true));
    api.playerStateChanged.on((e) => setPlaying(e.state === alphaTab.synth.PlayerState.Playing));
    api.playerPositionChanged.on((e) => {
      setPosition((prev) =>
        Math.floor(prev.current / 1000) === Math.floor(e.currentTime / 1000) && prev.end === e.endTime
          ? prev
          : { current: e.currentTime, end: e.endTime },
      );
    });
    api.playbackRangeChanged.on((e) => setHasRange(e.playbackRange !== null));
    api.error.on((e) => setError(`Lecture du fichier impossible : ${e.message}`));

    return () => {
      api.destroy();
      apiRef.current = null;
    };
  }, []);

  // Chargement du fichier Guitar Pro depuis le serveur local.
  useEffect(() => {
    let cancelled = false;
    setLoadingFile(true);
    setError(null);
    fetchSongFile(path)
      .then((data) => {
        if (cancelled) return;
        setLoadingFile(false);
        const ok = apiRef.current?.load(data);
        if (ok === false) setError("Format de fichier non reconnu.");
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setLoadingFile(false);
        setError(e instanceof ApiError || e instanceof Error ? e.message : String(e));
      });
    return () => {
      cancelled = true;
    };
  }, [path]);

  // Batterie du morceau : coupée, discrète ou normale.
  useEffect(() => {
    const api = apiRef.current;
    if (!api || drumTracks.length === 0) return;
    api.changeTrackMute(drumTracks, drumMode === "coupee");
    api.changeTrackVolume(drumTracks, drumMode === "guide" ? 0.35 : 1);
  }, [drumMode, tracks, ready]);

  useEffect(() => {
    if (apiRef.current) apiRef.current.playbackSpeed = speed / 100;
  }, [speed, ready]);

  useEffect(() => {
    if (apiRef.current) apiRef.current.masterVolume = songVolume;
  }, [songVolume, ready]);

  // Clic et décompte : le métronome d'alphaTab, calé sur le morceau.
  useEffect(() => {
    const api = apiRef.current;
    if (!api) return;
    const volume = alphaTabClickVolume(clickVolume);
    api.metronomeVolume = clickOn ? volume : 0;
    api.countInVolume = countIn ? volume : 0;
  }, [clickOn, countIn, clickVolume, ready]);

  useEffect(() => {
    if (apiRef.current) apiRef.current.isLooping = looping;
  }, [looping, ready]);

  const showTrack = (index: number) => {
    const api = apiRef.current;
    const track = api?.score?.tracks[index];
    if (!api || !track) return;
    setShownTrack(index);
    api.renderTracks([track]);
  };

  const clearRange = () => {
    const api = apiRef.current;
    if (!api) return;
    api.playbackRange = null;
    api.clearPlaybackRangeHighlight();
    setHasRange(false);
  };

  const heading = title ?? path.split("/").pop() ?? path;

  return (
    <div class="flex-1 flex flex-col min-h-0">
      <section class="px-4 py-3 border-b border-[var(--color-border)] space-y-3">
        <div class="flex flex-wrap items-baseline gap-3">
          <h1 class="text-xl font-bold">{heading}</h1>
          {artist && <span class="text-[var(--color-text-dim)]">{artist}</span>}
          <a href="#/morceaux" class="ml-auto text-sm text-[var(--color-text-dim)] underline">
            Changer de morceau
          </a>
        </div>

        <div class="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={!ready}
            onClick={() => apiRef.current?.playPause()}
            class="rounded bg-[var(--color-accent)] px-4 py-1.5 font-medium text-black disabled:opacity-50"
          >
            {playing ? "Pause" : "Lecture"}
          </button>
          <button type="button" disabled={!ready} onClick={() => apiRef.current?.stop()} class={buttonClass}>
            Revenir au début
          </button>
          <span class="text-sm tabular-nums text-[var(--color-text-dim)]">
            {formatTime(position.current)} / {formatTime(position.end)}
          </span>
          {!ready && !error && (
            <span class="text-sm text-[var(--color-text-dim)]">
              {loadingFile ? "Ouverture du fichier…" : `Chargement des sons… ${soundFontPct} %`}
            </span>
          )}
        </div>

        <div class="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
          <div class="flex items-center gap-2" role="group" aria-label="Batterie du morceau">
            <span class="text-[var(--color-text-dim)]">Batterie du morceau</span>
            {DRUM_MODES.map(({ mode, label }) => (
              <button
                key={mode}
                type="button"
                aria-pressed={drumMode === mode}
                disabled={drumTracks.length === 0}
                onClick={() => setDrumMode(mode)}
                class={`rounded px-2 py-1 disabled:opacity-50 ${
                  drumMode === mode
                    ? "bg-[var(--color-border)] text-white"
                    : "text-[var(--color-text-dim)] hover:text-white"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <label class="flex items-center gap-2">
            <span class="text-[var(--color-text-dim)]">Vitesse</span>
            <select
              value={speed}
              onChange={(e) => setSpeed(Number(e.currentTarget.value))}
              class="rounded border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1 tabular-nums"
            >
              {SPEEDS.map((s) => (
                <option key={s} value={s}>
                  {s} %
                </option>
              ))}
            </select>
          </label>

          <label class="flex items-center gap-2">
            <span class="text-[var(--color-text-dim)]">Volume du morceau</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={songVolume}
              onInput={(e) => setSongVolume(Number(e.currentTarget.value))}
              class="w-28"
            />
          </label>

          <label class="flex items-center gap-2">
            <input type="checkbox" checked={countIn} onChange={(e) => setCountIn(e.currentTarget.checked)} />
            Décompte
          </label>
          <label class="flex items-center gap-2">
            <input type="checkbox" checked={clickOn} onChange={(e) => setClickOn(e.currentTarget.checked)} />
            Clic
          </label>
          {(clickOn || countIn) && <MetronomeVolumeSlider class="w-24" />}
        </div>

        <div class="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
          <span class="text-[var(--color-text-dim)]">
            {hasRange
              ? "Passage sélectionné."
              : "Clique une note pour partir de là, glisse sur la partition pour sélectionner un passage."}
          </span>
          <label class="flex items-center gap-2">
            <input type="checkbox" checked={looping} onChange={(e) => setLooping(e.currentTarget.checked)} />
            Boucler {hasRange ? "le passage" : "le morceau"}
          </label>
          {hasRange && (
            <button type="button" onClick={clearRange} class="text-[var(--color-text-dim)] underline">
              Effacer la sélection
            </button>
          )}
          {tracks.length > 1 && (
            <label class="ml-auto flex items-center gap-2">
              <span class="text-[var(--color-text-dim)]">Partition affichée</span>
              <select
                value={shownTrack ?? ""}
                onChange={(e) => showTrack(Number(e.currentTarget.value))}
                class="max-w-56 rounded border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1"
              >
                {tracks.map((track) => (
                  <option key={track.index} value={track.index}>
                    {track.name || `Piste ${track.index + 1}`}
                    {isDrumTrack(track) ? " (batterie)" : ""}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>

        {tracks.length > 0 && drumTracks.length === 0 && (
          <p class="text-sm text-[var(--color-yellow)]">
            Ce fichier n'a pas de piste batterie : la partition affichée est celle d'un autre instrument.
          </p>
        )}
        {error && <p class="text-sm text-[var(--color-red)]">{error}</p>}
      </section>

      <div ref={scroller} class="flex-1 overflow-auto bg-white">
        <div ref={host} />
      </div>
    </div>
  );
}
