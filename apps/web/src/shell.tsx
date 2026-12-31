/** Navigation entre les écrans (routage par hash, sans dépendance). */
import { useEffect, useState } from "preact/hooks";
import { CoachScreen } from "./components/coach-screen.tsx";
import { ExerciseScreen } from "./components/exercise-screen.tsx";
import { HistoryScreen } from "./components/history-screen.tsx";
import { LibraryScreen } from "./components/library-screen.tsx";
import { PracticeBanner } from "./components/practice-banner.tsx";
import { PracticeScreen } from "./components/practice-screen.tsx";
import { SettingsScreen } from "./components/settings-screen.tsx";
import { SongsScreen } from "./components/songs-screen.tsx";
import { useInputMode, type InputMode } from "./engine/input-mode.ts";
import { startKeyboardKit } from "./engine/keyboard-kit.ts";

export { hrefTo, useHashParams } from "./routing.ts";

const ROUTES = [
  { hash: "#/seance", label: "Séance", view: PracticeScreen },
  { hash: "#/bibliotheque", label: "Bibliothèque", view: LibraryScreen },
  { hash: "#/exercice", label: "Exercice", view: ExerciseScreen },
  { hash: "#/morceaux", label: "Morceaux", view: SongsScreen },
  { hash: "#/coach", label: "Coach", view: CoachScreen },
  { hash: "#/historique", label: "Historique", view: HistoryScreen },
  { hash: "#/reglages", label: "Réglages", view: SettingsScreen },
] as const;

const DEFAULT_HASH = "#/seance";

/** Anciens hash remplacés par leur nouvel emplacement. */
const REDIRECTS: Record<string, string> = {
  "#/calibration": "#/reglages?onglet=calibration",
  "#/metronome": "#/reglages?onglet=metronome",
  "#/moniteur": "#/reglages?onglet=batterie",
  "#/partition": "#/bibliotheque",
  "#/ancien": "#/bibliotheque",
};

/** Partie du hash avant « ? ». */
function baseOf(hash: string): string {
  const index = hash.indexOf("?");
  return index === -1 ? hash : hash.slice(0, index);
}

/**
 * Route courante : partie du hash avant « ? », page par défaut si inconnue.
 * Un hash vide ou un ancien hash est réécrit vers sa nouvelle adresse.
 */
function currentRoute(): string {
  const hash = location.hash;
  if (hash === "" || hash === "#/") {
    history.replaceState(null, "", DEFAULT_HASH);
    return DEFAULT_HASH;
  }
  const base = baseOf(hash);
  const redirect = REDIRECTS[base];
  if (redirect !== undefined) {
    history.replaceState(null, "", redirect);
    return baseOf(redirect);
  }
  return ROUTES.some((r) => r.hash === base) ? base : DEFAULT_HASH;
}

const INPUT_MODES: readonly { mode: InputMode; label: string }[] = [
  { mode: "batterie", label: "Batterie" },
  { mode: "clavier", label: "Clavier" },
];

export function Shell() {
  const [routeHash, setRouteHash] = useState(currentRoute);
  const [inputMode, changeInputMode] = useInputMode();
  useEffect(() => {
    startKeyboardKit();
  }, []);
  useEffect(() => {
    const onChange = () => setRouteHash(currentRoute());
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);

  const route = ROUTES.find((r) => r.hash === routeHash)!;
  const View = route.view;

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
        <div class="ml-auto flex items-center gap-1 pl-4 shrink-0">
          {INPUT_MODES.map(({ mode, label }) => (
            <button
              key={mode}
              type="button"
              onClick={() => changeInputMode(mode)}
              aria-pressed={mode === inputMode}
              class={`px-3 py-1 rounded whitespace-nowrap ${
                mode === inputMode
                  ? "bg-[var(--color-border)] text-white"
                  : "text-[var(--color-text-dim)] hover:text-white"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </nav>
      <PracticeBanner />
      <View />
    </>
  );
}
