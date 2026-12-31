/**
 * Bandeau de la séance en cours, sous la barre de navigation : bloc actif,
 * consigne, temps restant et passage au bloc suivant. Un petit carillon
 * signale la fin du temps du bloc.
 */
import { useEffect, useRef, useState } from "preact/hooks";
import { finishPracticeRun, hrefForBlock, nextPracticeBlock, resumePracticeBlock, usePracticeRun } from "../engine/practice-run.ts";

function formatRemaining(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

/** Deux notes douces : fin du temps du bloc. */
function chime(): void {
  try {
    const ctx = new AudioContext();
    [880, 1320].forEach((frequency, i) => {
      const t = ctx.currentTime + i * 0.18;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = frequency;
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(0.4, t + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.6);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.65);
    });
    window.setTimeout(() => void ctx.close().catch(() => {}), 1500);
  } catch {
    // audio indisponible : le bandeau suffit
  }
}

export function PracticeBanner() {
  const run = usePracticeRun();
  const [now, setNow] = useState(Date.now);
  const chimedRef = useRef<string | null>(null);

  useEffect(() => {
    if (!run) return;
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, [run]);

  if (!run) return null;
  const block = run.session.blocks[run.blockIndex];
  if (!block) return null;

  const remainingMs = run.blockStartedAt + block.minutes * 60_000 - now;
  const over = remainingMs <= 0;
  const key = `${run.startedIso}-${run.blockIndex}`;
  if (over && chimedRef.current !== key) {
    chimedRef.current = key;
    chime();
  }
  const last = run.blockIndex === run.session.blocks.length - 1;

  return (
    <div
      class={`flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2 text-sm border-b border-[var(--color-border)] ${
        over ? "bg-[color-mix(in_srgb,var(--color-accent)_20%,var(--color-surface))]" : "bg-[var(--color-surface)]"
      }`}
    >
      <span class="font-medium whitespace-nowrap">
        Séance · {block.label}{" "}
        <span class="text-[var(--color-text-dim)] tabular-nums">
          ({run.blockIndex + 1}/{run.session.blocks.length})
        </span>
      </span>
      <span class="text-[var(--color-text-dim)] flex-1 min-w-64">
        {block.goal}
        {block.tip && <span class="block text-[var(--color-text)]">Astuce : {block.tip}</span>}
      </span>
      <span class={`tabular-nums font-bold ${over ? "text-[var(--color-accent)]" : ""}`}>
        {over ? "Temps écoulé" : formatRemaining(remainingMs)}
      </span>
      {decodeURIComponent(location.hash) !== decodeURIComponent(hrefForBlock(block)) && (
        <button type="button" onClick={resumePracticeBlock} class="text-[var(--color-text-dim)] underline whitespace-nowrap">
          Revenir au bloc
        </button>
      )}
      <button
        type="button"
        onClick={nextPracticeBlock}
        class={`rounded px-3 py-1 whitespace-nowrap ${
          over ? "bg-[var(--color-accent)] text-black font-medium" : "border border-[var(--color-border)]"
        }`}
      >
        {last ? "Terminer la séance" : "Bloc suivant"}
      </button>
      <button type="button" onClick={() => finishPracticeRun(false)} class="text-[var(--color-text-dim)] underline whitespace-nowrap">
        Arrêter
      </button>
    </div>
  );
}
