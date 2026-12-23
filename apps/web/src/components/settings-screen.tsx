/** Écran « Réglages » : onglets Calibration, Métronome, Test de la batterie, Coach. */
import { CalibrationScreen } from "./calibration-screen.tsx";
import { CoachSettings } from "./coach-settings.tsx";
import { MetronomePanel } from "./metronome-panel.tsx";
import { MidiMonitor } from "./midi-monitor.tsx";
import { hrefTo, useHashParams } from "../routing.ts";

const TABS = [
  { key: "calibration", label: "Calibration" },
  { key: "metronome", label: "Métronome" },
  { key: "batterie", label: "Test de la batterie" },
  { key: "coach", label: "Coach" },
] as const;

type TabKey = (typeof TABS)[number]["key"];

function tabFromParam(value: string | null): TabKey {
  return TABS.some((t) => t.key === value) ? (value as TabKey) : "calibration";
}

export function SettingsScreen() {
  const params = useHashParams();
  const active = tabFromParam(params.get("onglet"));

  return (
    <div class="flex-1 min-h-0 overflow-auto p-6 space-y-6">
      <h1 class="text-xl font-bold">Réglages</h1>

      <nav class="flex gap-6 border-b border-[var(--color-border)] text-sm">
        {TABS.map((tab) => (
          <a
            key={tab.key}
            href={hrefTo("#/reglages", { onglet: tab.key })}
            aria-current={tab.key === active ? "page" : undefined}
            class={`pb-2 -mb-px border-b-2 whitespace-nowrap ${
              tab.key === active
                ? "border-[var(--color-accent)] text-white"
                : "border-transparent text-[var(--color-text-dim)] hover:text-white"
            }`}
          >
            {tab.label}
          </a>
        ))}
      </nav>

      {active === "calibration" && <CalibrationScreen embedded />}
      {active === "metronome" && <MetronomePanel embedded />}
      {active === "batterie" && <MidiMonitor embedded />}
      {active === "coach" && <CoachSettings />}
    </div>
  );
}
