/** Navigation entre les écrans (routage par hash, sans dépendance). */
import { useEffect, useState } from "preact/hooks";
import { App } from "./app.tsx";
import { CalibrationScreen } from "./components/calibration-screen.tsx";
import { ExerciseScreen } from "./components/exercise-screen.tsx";
import { MetronomePanel } from "./components/metronome-panel.tsx";
import { MidiMonitor } from "./components/midi-monitor.tsx";
import { ScoreDemo } from "./components/score-demo.tsx";

const ROUTES = [
  { hash: "#/", label: "Entraînement", view: App },
  { hash: "#/exercice", label: "Exercice", view: ExerciseScreen },
  { hash: "#/partition", label: "Partition", view: ScoreDemo },
  { hash: "#/metronome", label: "Métronome", view: MetronomePanel },
  { hash: "#/calibration", label: "Calibration", view: CalibrationScreen },
  { hash: "#/moniteur", label: "Moniteur MIDI", view: MidiMonitor },
] as const;

function currentHash() {
  return ROUTES.some((r) => r.hash === location.hash) ? location.hash : "#/";
}

export function Shell() {
  const [hash, setHash] = useState(currentHash);
  useEffect(() => {
    const onChange = () => setHash(currentHash());
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);

  const route = ROUTES.find((r) => r.hash === hash)!;
  const View = route.view;
  return (
    <>
      <nav class="flex items-center gap-1 px-4 h-10 shrink-0 border-b border-[var(--color-border)] bg-[var(--color-surface)] text-sm">
        <span class="font-bold text-[var(--color-accent)] mr-4">Laurent</span>
        {ROUTES.map((r) => (
          <a
            key={r.hash}
            href={r.hash}
            class={`px-3 py-1 rounded ${r.hash === hash ? "bg-[var(--color-border)] text-white" : "text-[var(--color-text-dim)] hover:text-white"}`}
          >
            {r.label}
          </a>
        ))}
      </nav>
      <View />
    </>
  );
}
