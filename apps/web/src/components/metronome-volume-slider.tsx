import { MAX_METRONOME_VOLUME, useMetronomeVolume } from "../engine/metronome-volume.ts";

/** Curseur de volume du métronome (0 à 300 %), utilisable pendant le jeu. */
export function MetronomeVolumeSlider({ class: className = "w-32" }: { class?: string }) {
  const [volume, setVolume] = useMetronomeVolume();
  return (
    <label class="flex items-center gap-2 text-sm">
      <span class="text-[var(--color-text-dim)]">Volume du clic</span>
      <input
        type="range"
        min={0}
        max={MAX_METRONOME_VOLUME}
        step={0.05}
        value={volume}
        onInput={(e) => setVolume(Number(e.currentTarget.value))}
        class={className}
        aria-label="Volume du métronome"
      />
      <span class="tabular-nums w-12">{Math.round(volume * 100)} %</span>
    </label>
  );
}
