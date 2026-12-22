/**
 * Écran de calibration : l'utilisateur joue la caisse claire sur chaque clic
 * (ou appuie sur Espace), on mesure le décalage médian et la régularité.
 */
import { useEffect, useRef, useState } from "preact/hooks";
import {
  computeCalibration,
  padForInputNote,
  type CalibrationMatch,
  type CalibrationResult,
  type MetronomeConfig,
} from "@laurent/core";
import { Metronome } from "../engine/metronome.ts";
import { midiHub } from "../engine/midi-hub.ts";
import { loadCalibration, saveCalibration, type SavedCalibration } from "../engine/calibration-store.ts";

/** 1 mesure de décompte en 4/4 + 8 mesures de noires = 32 clics attendus. */
const TOTAL_CLICKS = 32;
const BEATS_PER_BAR = 4;
const MEASURE_BARS = 8;

type Phase = "idle" | "measuring" | "done";

interface DeltaFriezeProps {
  matches: CalibrationMatch[];
}

function DeltaFrieze({ matches }: DeltaFriezeProps) {
  return (
    <div class="space-y-1">
      <div class="relative h-40 rounded border border-[var(--color-border)] bg-[var(--color-surface)]">
        {/* ligne de zéro */}
        <div class="absolute left-0 right-0 top-1/2 h-px bg-[var(--color-border)]" />
        <div class="absolute inset-0 flex items-stretch gap-px px-2 py-1">
          {matches.map((m, i) => {
            const clamped = Math.max(-100, Math.min(100, m.deltaMs));
            const frac = Math.abs(clamped) / 100;
            const color = m.outlier
              ? "var(--color-red)"
              : clamped >= 0
                ? "var(--color-accent)"
                : "var(--color-blue)";
            return (
              <div key={i} class="relative flex-1 max-w-[14px]">
                <div
                  class={`absolute left-0 right-0 ${clamped >= 0 ? "bottom-1/2" : "top-1/2"}`}
                  style={{ height: `${frac * 50}%`, background: color }}
                  title={`${m.deltaMs > 0 ? "+" : ""}${m.deltaMs.toFixed(1)} ms${m.outlier ? " (rejeté)" : ""}`}
                />
              </div>
            );
          })}
        </div>
        <span class="absolute left-1 top-1 text-xs text-[var(--color-text-dim)]">+100 ms</span>
        <span class="absolute left-1 bottom-1 text-xs text-[var(--color-text-dim)]">-100 ms</span>
        <span class="absolute right-1 top-1/2 -translate-y-1/2 text-xs text-[var(--color-text-dim)]">
          0
        </span>
      </div>
      <p class="text-xs text-[var(--color-text-dim)]">
        Écarts par clic : positif (orange) = en retard, négatif (bleu) = en avance, rouge = coup
        rejeté comme aberrant.
      </p>
    </div>
  );
}

function verdict(jitterMs: number): { label: string; color: string } {
  if (jitterMs < 15) return { label: "Excellent", color: "var(--color-green)" };
  if (jitterMs < 30) return { label: "Correct", color: "var(--color-yellow)" };
  return { label: "Irrégulier, recommence", color: "var(--color-orange)" };
}

function formatDate(dateIso: string): string {
  try {
    const d = new Date(dateIso);
    if (Number.isNaN(d.getTime())) return dateIso;
    return d.toLocaleString("fr-FR");
  } catch {
    return dateIso;
  }
}

function formatSignedMs(v: number): string {
  const rounded = Math.round(v);
  return `${rounded > 0 ? "+" : ""}${rounded} ms`;
}

export function CalibrationScreen() {
  const [bpm, setBpm] = useState(100);
  const [phase, setPhase] = useState<Phase>("idle");
  const [hitCount, setHitCount] = useState(0);
  const [expectedCount, setExpectedCount] = useState(0);
  const [lastDeltaMs, setLastDeltaMs] = useState<number | null>(null);
  const [result, setResult] = useState<CalibrationResult | null>(null);
  const [resultBpm, setResultBpm] = useState(100);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<SavedCalibration | null>(() => loadCalibration());
  const [midiError, setMidiError] = useState<string | null>(null);

  const ctxRef = useRef<AudioContext | null>(null);
  const metroRef = useRef<Metronome | null>(null);
  const unsubClickRef = useRef<(() => void) | null>(null);
  const unsubMidiRef = useRef<(() => void) | null>(null);
  const keyAbortRef = useRef<AbortController | null>(null);
  const finishTimerRef = useRef<number | null>(null);
  const expectedRef = useRef<number[]>([]);
  const hitsRef = useRef<number[]>([]);
  const measureBpmRef = useRef(100);

  const cleanupListeners = () => {
    unsubClickRef.current?.();
    unsubClickRef.current = null;
    unsubMidiRef.current?.();
    unsubMidiRef.current = null;
    keyAbortRef.current?.abort();
    keyAbortRef.current = null;
    if (finishTimerRef.current !== null) {
      window.clearTimeout(finishTimerRef.current);
      finishTimerRef.current = null;
    }
  };

  const recordHit = (timeMs: number) => {
    hitsRef.current.push(timeMs);
    setHitCount(hitsRef.current.length);
    const expected = expectedRef.current;
    if (expected.length > 0) {
      let nearest = expected[0];
      let best = Math.abs(timeMs - nearest);
      for (const ex of expected) {
        const d = Math.abs(timeMs - ex);
        if (d < best) {
          best = d;
          nearest = ex;
        }
      }
      setLastDeltaMs(timeMs - nearest);
    }
  };

  const finishMeasurement = () => {
    cleanupListeners();
    metroRef.current?.stop();
    setPhase("done");
    setResultBpm(measureBpmRef.current);
    try {
      const res = computeCalibration(expectedRef.current.slice(0, TOTAL_CLICKS), hitsRef.current);
      setResult(res);
      setError(null);
    } catch (e) {
      setResult(null);
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const cancelMeasurement = () => {
    cleanupListeners();
    metroRef.current?.stop();
    setPhase("idle");
  };

  const start = async () => {
    setError(null);
    setResult(null);
    setHitCount(0);
    setExpectedCount(0);
    setLastDeltaMs(null);
    expectedRef.current = [];
    hitsRef.current = [];
    measureBpmRef.current = bpm;
    // Sinon la barre Espace (raccourci « coup ») activerait aussi le bouton qui a le focus.
    (document.activeElement as HTMLElement | null)?.blur();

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
    }
    metro.volume = 0.8;

    cleanupListeners();

    unsubClickRef.current = metro.onClick((click, perfMs) => {
      if (click.countIn || click.muted) return;
      if (expectedRef.current.length >= TOTAL_CLICKS) return;
      expectedRef.current.push(perfMs);
      setExpectedCount(expectedRef.current.length);
      if (expectedRef.current.length === TOTAL_CLICKS) {
        // Fin ½ temps après le dernier clic : assez pour un coup en retard (tolérance 45 %),
        // et avant que le clic suivant ne sonne.
        const halfBeatMs = (60 / measureBpmRef.current) * 500;
        const delayMs = Math.max(0, perfMs + halfBeatMs - performance.now());
        finishTimerRef.current = window.setTimeout(finishMeasurement, delayMs);
      }
    });

    void midiHub.init().then(() => setMidiError(midiHub.error));
    unsubMidiRef.current = midiHub.subscribe((event) => {
      if (event.type !== "noteon") return;
      if (padForInputNote(event.note)?.pad !== "snare") return;
      recordHit(event.time);
    });

    const keyAbort = new AbortController();
    keyAbortRef.current = keyAbort;
    window.addEventListener(
      "keydown",
      (e) => {
        if (e.code !== "Space" || e.repeat) return;
        e.preventDefault();
        recordHit(e.timeStamp);
      },
      { signal: keyAbort.signal },
    );

    const config: MetronomeConfig = {
      bpm,
      beatsPerBar: BEATS_PER_BAR,
      subdivision: 1,
      countInBars: 1,
      playBars: MEASURE_BARS,
      muteBars: 0,
    };

    setPhase("measuring");
    try {
      metro.start(config);
    } catch (e) {
      cleanupListeners();
      metro.stop();
      setPhase("idle");
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  useEffect(() => {
    return () => {
      if (finishTimerRef.current !== null) window.clearTimeout(finishTimerRef.current);
      unsubClickRef.current?.();
      unsubMidiRef.current?.();
      keyAbortRef.current?.abort();
      metroRef.current?.stop();
      const ctx = ctxRef.current;
      if (ctx) void ctx.close().catch(() => {});
    };
  }, []);

  const save = () => {
    if (!result) return;
    const c: SavedCalibration = {
      offsetMs: result.offsetMs,
      jitterMs: result.jitterMs,
      used: result.used,
      bpm: resultBpm,
      dateIso: new Date().toISOString(),
    };
    saveCalibration(c);
    setSaved(c);
  };

  const measuring = phase === "measuring";

  return (
    <div class="flex-1 overflow-auto p-6 space-y-6">
      <header class="space-y-1">
        <h1 class="text-xl font-bold">Calibration</h1>
        <p class="text-sm text-[var(--color-text-dim)]">
          Joue la caisse claire exactement sur chaque clic que tu entends dans le casque.
        </p>
        <p class="text-xs text-[var(--color-text-dim)]">
          Sans batterie : la barre Espace compte aussi comme un coup. Une mesure de décompte (4/4)
          puis 8 mesures de noires (32 clics).
        </p>
      </header>

      <section class="flex flex-wrap items-end gap-4 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] p-4">
        <label class="space-y-1">
          <span class="block text-sm text-[var(--color-text-dim)]">Tempo</span>
          <select
            value={bpm}
            disabled={measuring}
            onChange={(e) => setBpm(Number(e.currentTarget.value))}
            class="rounded border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1 text-sm disabled:opacity-50"
          >
            <option value={80}>80 BPM</option>
            <option value={100}>100 BPM</option>
            <option value={120}>120 BPM</option>
          </select>
        </label>

        <button
          type="button"
          onClick={() => (measuring ? cancelMeasurement() : void start())}
          class={`px-5 py-2 rounded font-bold ${measuring ? "bg-[var(--color-red)] text-white" : "bg-[var(--color-accent)] text-black"}`}
        >
          {measuring ? "Arrêter" : "Démarrer la mesure"}
        </button>

        {measuring && (
          <div class="flex flex-wrap gap-6 text-sm">
            <span>
              Coups : <span class="font-bold">{hitCount}</span>
            </span>
            <span>
              Clics : <span class="font-bold">{expectedCount}</span> / {TOTAL_CLICKS}
            </span>
            <span>
              Dernier écart :{" "}
              <span class="font-bold">
                {lastDeltaMs === null ? "—" : formatSignedMs(lastDeltaMs)}
              </span>
            </span>
          </div>
        )}
      </section>

      {midiError && (
        <p class="text-sm text-[var(--color-orange)]">
          MIDI indisponible ({midiError}) : utilise la barre Espace.
        </p>
      )}

      {phase === "done" && error && <p class="text-[var(--color-red)]">{error}</p>}

      {phase === "done" && result && (
        <section class="space-y-4 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] p-4">
          <h2 class="font-bold">Résultat</h2>
          <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-4 text-sm">
            <div>
              <div class="text-[var(--color-text-dim)]">Latence</div>
              <div class="text-2xl font-bold">{Math.round(result.offsetMs)} ms</div>
              <div class="text-xs text-[var(--color-text-dim)]">positif = en retard</div>
            </div>
            <div>
              <div class="text-[var(--color-text-dim)]">Régularité</div>
              <div class="text-2xl font-bold">{result.jitterMs.toFixed(1)} ms</div>
              <div class="text-xs text-[var(--color-text-dim)]">écart-type des écarts</div>
            </div>
            <div>
              <div class="text-[var(--color-text-dim)]">Coups</div>
              <div class="text-2xl font-bold">
                {result.used} retenus / {result.rejected} rejetés
              </div>
              <div class="text-xs text-[var(--color-text-dim)]">
                sur {hitsRef.current.length} coups joués à {resultBpm} BPM
              </div>
            </div>
            <div>
              <div class="text-[var(--color-text-dim)]">Verdict</div>
              <div class="text-2xl font-bold" style={{ color: verdict(result.jitterMs).color }}>
                {verdict(result.jitterMs).label}
              </div>
            </div>
          </div>

          <DeltaFrieze matches={result.matches} />

          <button
            type="button"
            onClick={save}
            class="px-4 py-2 rounded bg-[var(--color-accent)] text-black font-bold"
          >
            Enregistrer cette calibration
          </button>
        </section>
      )}

      <section class="space-y-1 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] p-4 text-sm">
        <h2 class="font-bold">Calibration enregistrée</h2>
        {saved ? (
          <p>
            Latence <span class="font-bold">{Math.round(saved.offsetMs)} ms</span> · régularité{" "}
            <span class="font-bold">{saved.jitterMs.toFixed(1)} ms</span> · {saved.used} coups ·{" "}
            {saved.bpm} BPM ·{" "}
            <span class="text-[var(--color-text-dim)]">{formatDate(saved.dateIso)}</span>
          </p>
        ) : (
          <p class="text-[var(--color-text-dim)]">Aucune calibration enregistrée.</p>
        )}
      </section>
    </div>
  );
}
