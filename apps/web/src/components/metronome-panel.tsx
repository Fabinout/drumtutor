/**
 * Panneau Métronome : réglages, lecture, indicateur visuel synchronisé sur la
 * sortie réelle des clics (perfMs + requestAnimationFrame).
 */
import { useEffect, useRef, useState } from "preact/hooks";
import type { MetronomeConfig } from "@laurent/core";
import { Metronome } from "../engine/metronome.ts";

interface PendingClick {
  perfMs: number;
  beat: number;
  muted: boolean;
  countIn: boolean;
}

interface VisualState {
  litBeat: number | null;
  muted: boolean;
  countIn: boolean;
}

/** Durée d'allumage d'une pastille (ms). */
const LIT_MS = 90;

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

const inputClass =
  "rounded border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1 text-sm disabled:opacity-50";

export function MetronomePanel() {
  const [bpm, setBpm] = useState(100);
  const [beatsPerBar, setBeatsPerBar] = useState(4);
  const [subdivision, setSubdivision] = useState<1 | 2 | 4>(1);
  const [countInBars, setCountInBars] = useState(1);
  const [playBars, setPlayBars] = useState(4);
  const [muteBars, setMuteBars] = useState(0);
  const [volume, setVolume] = useState(0.8);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [visual, setVisual] = useState<VisualState>({ litBeat: null, muted: false, countIn: false });

  const ctxRef = useRef<AudioContext | null>(null);
  const metroRef = useRef<Metronome | null>(null);
  const unsubClickRef = useRef<(() => void) | null>(null);
  const rafRef = useRef<number | null>(null);
  const pendingRef = useRef<PendingClick[]>([]);
  const lastExitRef = useRef<PendingClick | null>(null);

  const loop = () => {
    const now = performance.now();
    const pending = pendingRef.current;
    while (pending.length > 0 && pending[0].perfMs <= now) {
      lastExitRef.current = pending.shift()!;
    }
    const last = lastExitRef.current;
    const next: VisualState = {
      litBeat: last && now - last.perfMs < LIT_MS ? last.beat : null,
      muted: last ? last.muted : false,
      countIn: last ? last.countIn : false,
    };
    setVisual((prev) =>
      prev.litBeat === next.litBeat && prev.muted === next.muted && prev.countIn === next.countIn
        ? prev
        : next,
    );
    rafRef.current = requestAnimationFrame(loop);
  };

  const stopRaf = () => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  };

  const stop = () => {
    metroRef.current?.stop();
    pendingRef.current = [];
    lastExitRef.current = null;
    stopRaf();
    setRunning(false);
    setVisual({ litBeat: null, muted: false, countIn: false });
  };

  const start = async () => {
    setError(null);
    let ctx = ctxRef.current;
    if (!ctx) {
      ctx = new AudioContext();
      ctxRef.current = ctx;
    }
    if (ctx.state === "suspended") {
      try {
        await ctx.resume();
      } catch {
        // reprise refusée : le contexte reste suspendu
      }
    }
    let metro = metroRef.current;
    if (!metro) {
      metro = new Metronome(ctx);
      metroRef.current = metro;
      unsubClickRef.current = metro.onClick((click, perfMs) => {
        if (click.accent === "sub") return; // les pastilles ne montrent que les temps
        pendingRef.current.push({
          perfMs,
          beat: click.beat,
          muted: click.muted,
          countIn: click.countIn,
        });
      });
    }
    metro.volume = volume;

    const config: MetronomeConfig = {
      bpm: clamp(Math.round(bpm), 40, 240),
      beatsPerBar: clamp(Math.round(beatsPerBar), 2, 7),
      subdivision,
      countInBars: clamp(Math.round(countInBars), 0, 2),
      // muteBars = 0 => toujours audible ; playBars ne peut pas être nul avec muteBars.
      playBars: muteBars === 0 ? Math.max(1, Math.round(playBars)) : Math.round(playBars),
      muteBars: Math.max(0, Math.round(muteBars)),
    };

    pendingRef.current = [];
    lastExitRef.current = null;
    try {
      metro.start(config);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return;
    }
    setRunning(true);
    setVisual({
      litBeat: null,
      muted: config.muteBars > 0 && config.playBars === 0,
      countIn: config.countInBars > 0,
    });
    stopRaf();
    rafRef.current = requestAnimationFrame(loop);
  };

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      unsubClickRef.current?.();
      metroRef.current?.stop();
      const ctx = ctxRef.current;
      if (ctx) void ctx.close().catch(() => {});
    };
  }, []);

  const onVolume = (v: number) => {
    const clamped = clamp(v, 0, 1);
    setVolume(clamped);
    if (metroRef.current) metroRef.current.volume = clamped;
  };

  return (
    <div class="flex-1 overflow-auto p-6 space-y-6">
      <header class="space-y-1">
        <h1 class="text-xl font-bold">Métronome</h1>
        <p class="text-sm text-[var(--color-text-dim)]">
          Les réglages se modifient à l'arrêt. Les pastilles s'allument au moment où le clic sort
          des haut-parleurs.
        </p>
      </header>

      <section class="flex flex-wrap items-center gap-6 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] p-4">
        <button
          type="button"
          onClick={() => (running ? stop() : void start())}
          class={`px-5 py-2 rounded font-bold ${running ? "bg-[var(--color-red)] text-white" : "bg-[var(--color-accent)] text-black"}`}
        >
          {running ? "Arrêter" : "Démarrer"}
        </button>

        <div class="flex items-center gap-3">
          <div class="flex gap-3">
            {Array.from({ length: clamp(beatsPerBar, 2, 7) }, (_, i) => {
              const mutedNow = running && visual.muted;
              const lit = running && visual.litBeat === i;
              const cls = lit
                ? mutedNow
                  ? "bg-[var(--color-text-dim)] border-[var(--color-text-dim)]"
                  : i === 0
                    ? "bg-[var(--color-accent)] border-[var(--color-accent)]"
                    : "bg-[var(--color-yellow)] border-[var(--color-yellow)]"
                : "bg-[var(--color-bg)] border-[var(--color-border)]";
              return (
                <div
                  key={i}
                  class={`w-8 h-8 rounded-full border-2 transition-colors duration-75 ${cls} ${mutedNow && !lit ? "opacity-40" : ""}`}
                />
              );
            })}
          </div>
          {running && visual.countIn && (
            <span class="text-sm font-bold text-[var(--color-accent)]">Décompte</span>
          )}
          {running && !visual.countIn && visual.muted && (
            <span class="text-sm text-[var(--color-text-dim)]">Mesure muette</span>
          )}
        </div>
      </section>

      {error && <p class="text-[var(--color-red)]">{error}</p>}

      <section class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <label class="space-y-1 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] p-4">
          <span class="text-sm text-[var(--color-text-dim)]">Tempo (BPM)</span>
          <div class="flex items-center gap-3">
            <input
              type="range"
              min={40}
              max={240}
              step={1}
              value={bpm}
              disabled={running}
              onInput={(e) => setBpm(clamp(Number(e.currentTarget.value), 40, 240))}
              class="flex-1"
            />
            <input
              type="number"
              min={40}
              max={240}
              value={bpm}
              disabled={running}
              onChange={(e) => {
                const v = Number(e.currentTarget.value);
                if (Number.isFinite(v)) setBpm(clamp(Math.round(v), 40, 240));
              }}
              class={`${inputClass} w-20`}
            />
          </div>
        </label>

        <label class="space-y-1 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] p-4">
          <span class="text-sm text-[var(--color-text-dim)]">Temps par mesure</span>
          <select
            value={beatsPerBar}
            disabled={running}
            onChange={(e) => setBeatsPerBar(Number(e.currentTarget.value))}
            class={`${inputClass} w-full`}
          >
            {[2, 3, 4, 5, 6, 7].map((n) => (
              <option key={n} value={n}>
                {n} temps
              </option>
            ))}
          </select>
        </label>

        <label class="space-y-1 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] p-4">
          <span class="text-sm text-[var(--color-text-dim)]">Subdivision</span>
          <select
            value={subdivision}
            disabled={running}
            onChange={(e) => setSubdivision(Number(e.currentTarget.value) as 1 | 2 | 4)}
            class={`${inputClass} w-full`}
          >
            <option value={1}>Noires</option>
            <option value={2}>Croches</option>
            <option value={4}>Doubles croches</option>
          </select>
        </label>

        <label class="space-y-1 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] p-4">
          <span class="text-sm text-[var(--color-text-dim)]">Décompte</span>
          <select
            value={countInBars}
            disabled={running}
            onChange={(e) => setCountInBars(Number(e.currentTarget.value))}
            class={`${inputClass} w-full`}
          >
            <option value={0}>Aucun</option>
            <option value={1}>1 mesure</option>
            <option value={2}>2 mesures</option>
          </select>
        </label>

        <div class="space-y-1 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] p-4">
          <span class="text-sm text-[var(--color-text-dim)]">Tempo intérieur</span>
          <div class="flex items-center gap-2 text-sm">
            <label class="flex items-center gap-1">
              <input
                type="number"
                min={0}
                max={8}
                value={playBars}
                disabled={running}
                onChange={(e) => {
                  const v = Number(e.currentTarget.value);
                  if (Number.isFinite(v)) setPlayBars(clamp(Math.round(v), 0, 8));
                }}
                class={`${inputClass} w-16`}
              />
              mesures audibles
            </label>
            <label class="flex items-center gap-1">
              <input
                type="number"
                min={0}
                max={8}
                value={muteBars}
                disabled={running}
                onChange={(e) => {
                  const v = Number(e.currentTarget.value);
                  if (Number.isFinite(v)) setMuteBars(clamp(Math.round(v), 0, 8));
                }}
                class={`${inputClass} w-16`}
              />
              mesures muettes
            </label>
          </div>
          <p class="text-xs text-[var(--color-text-dim)]">
            0 mesure muette = toujours audible.
          </p>
        </div>

        <label class="space-y-1 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] p-4">
          <span class="text-sm text-[var(--color-text-dim)]">
            Volume ({Math.round(volume * 100)} %)
          </span>
          <div class="flex items-center gap-3">
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={volume}
              onInput={(e) => onVolume(Number(e.currentTarget.value))}
              class="flex-1"
            />
            <input
              type="number"
              min={0}
              max={100}
              step={1}
              value={Math.round(volume * 100)}
              onChange={(e) => {
                const v = Number(e.currentTarget.value);
                if (Number.isFinite(v)) onVolume(clamp(v, 0, 100) / 100);
              }}
              class={`${inputClass} w-20`}
            />
          </div>
        </label>
      </section>
    </div>
  );
}
