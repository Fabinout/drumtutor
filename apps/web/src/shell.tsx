/** Navigation entre les écrans (routage par hash, sans dépendance). */
import { useEffect, useState } from "preact/hooks";
import { App } from "./app.tsx";
import { CalibrationScreen } from "./components/calibration-screen.tsx";
import { CoachScreen } from "./components/coach-screen.tsx";
import { ExerciseScreen } from "./components/exercise-screen.tsx";
import { HistoryScreen } from "./components/history-screen.tsx";
import { LibraryScreen } from "./components/library-screen.tsx";
import { MetronomePanel } from "./components/metronome-panel.tsx";
import { MidiMonitor } from "./components/midi-monitor.tsx";
import { ScoreDemo } from "./components/score-demo.tsx";

export { hrefTo, useHashParams } from "./routing.ts";

const ROUTES = [
  { hash: "#/bibliotheque", label: "Bibliothèque", view: LibraryScreen },
  { hash: "#/coach", label: "Coach", view: CoachScreen },
  { hash: "#/exercice", label: "Exercice", view: ExerciseScreen },
  { hash: "#/historique", label: "Historique", view: HistoryScreen },
  { hash: "#/partition", label: "Partition", view: ScoreDemo },
  { hash: "#/metronome", label: "Métronome", view: MetronomePanel },
  { hash: "#/calibration", label: "Calibration", view: CalibrationScreen },
  { hash: "#/moniteur", label: "Moniteur MIDI", view: MidiMonitor },
  { hash: "#/ancien", label: "Ancien (MIDI)", view: App },
] as const;

const DEFAULT_HASH = "#/bibliotheque";

/** Route courante : partie du hash avant « ? », ou page par défaut si inconnue. */
function currentRoute(): string {
  const hash = location.hash;
  const index = hash.indexOf("?");
  const base = index === -1 ? hash : hash.slice(0, index);
  return ROUTES.some((r) => r.hash === base) ? base : DEFAULT_HASH;
}

export function Shell() {
  const [routeHash, setRouteHash] = useState(currentRoute);
  useEffect(() => {
    const onChange = () => setRouteHash(currentRoute());
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);

  const route = ROUTES.find((r) => r.hash === routeHash)!;
  const View = route.view;

  // La page par défaut est la bibliothèque : on normalise un hash vide ou « #/ ».
  useEffect(() => {
    if (location.hash === "" || location.hash === "#/") {
      history.replaceState(null, "", DEFAULT_HASH);
    }
  }, []);

  return (
    <>
      <nav class="flex items-center gap-1 px-4 h-10 shrink-0 overflow-x-auto border-b border-[var(--color-border)] bg-[var(--color-surface)] text-sm">
        <span class="font-bold text-[var(--color-accent)] mr-4">Laurent</span>
        {ROUTES.map((r) => (
          <a
            key={r.hash}
            href={r.hash}
            class={`px-3 py-1 rounded whitespace-nowrap ${r.hash === routeHash ? "bg-[var(--color-border)] text-white" : "text-[var(--color-text-dim)] hover:text-white"}`}
          >
            {r.label}
          </a>
        ))}
      </nav>
      <View />
    </>
  );
}
