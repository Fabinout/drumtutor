/**
 * Batterie virtuelle : en mode clavier, le clavier de l'ordinateur remplace
 * les pads du TD-4. Chaque touche produit un événement MIDI virtuel (même
 * chemin que le vrai kit : scoring, calibration, test de la batterie) et joue
 * le son de batterie correspondant.
 */
import {
  KEYBOARD_KIT,
  KEYBOARD_VELOCITY,
  TD4_PADS,
  keyboardKeyFor,
  type Articulation,
  type PadId,
} from "@laurent/core";
import { AudioEngine } from "./audio-engine.ts";
import { midiHub } from "./midi-hub.ts";
import { getInputMode, subscribeInputMode } from "./input-mode.ts";

/** Notes sans sample dédié : on joue celui du pad. */
const SOUND_NOTE: Record<number, number> = {
  53: 51, // cloche de ride -> ride
};

let started = false;
let engine: AudioEngine | null = null;

function ensureKit(): void {
  if (engine) return;
  const audio = new AudioEngine();
  engine = audio;
  void audio.loadKit("/samples/").catch(() => {
    // samples indisponibles : le mode clavier reste utilisable sans son
  });
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (target instanceof HTMLElement && target.isContentEditable) return true;
  return target.closest('[contenteditable]:not([contenteditable="false"])') !== null;
}

/**
 * Après un clic sur « Démarrer », le bouton garde le focus : Espace (grosse
 * caisse) l'activerait au relâchement. On retire le focus avant le keyup pour
 * que la frappe compte sans recliquer le bouton.
 */
function releaseFocusedButton(target: EventTarget | null): void {
  const button = target instanceof Element ? target.closest("button, a, summary") : null;
  if (button instanceof HTMLElement) button.blur();
}

function onKeyDown(e: KeyboardEvent): void {
  if (getInputMode() !== "clavier") return;
  if (e.repeat || e.ctrlKey || e.altKey || e.metaKey) return;
  const key = keyboardKeyFor(e.code);
  if (!key) return;
  if (isEditableTarget(e.target)) return;

  e.preventDefault();
  if (e.code === "Space") releaseFocusedButton(e.target);
  const velocity = e.shiftKey ? KEYBOARD_VELOCITY.accent : KEYBOARD_VELOCITY.normal;
  midiHub.emitVirtual({ note: key.note, velocity, timeMs: e.timeStamp });
  if (engine) {
    void engine.resume();
    engine.trigger(SOUND_NOTE[key.note] ?? key.note, velocity);
  }
}

/** Démarre la batterie virtuelle (idempotent) et charge les sons à la première activation. */
export function startKeyboardKit(): void {
  if (started) return;
  started = true;
  window.addEventListener("keydown", onKeyDown);
  subscribeInputMode((mode) => {
    if (mode === "clavier") ensureKit();
  });
  if (getInputMode() === "clavier") ensureKit();
}

/** Touches associées à un pad, dans l'ordre de la disposition. */
export function keysForPad(pad: PadId): readonly string[] {
  return KEYBOARD_KIT.filter((key) => key.pad === pad).map((key) => key.code);
}

export interface LegendEntry {
  key: string;
  codes: readonly string[];
  label: string;
}

/** Nom d'une articulation quand elle doit être distinguée (charleston, cloche). */
const ARTICULATION_LABELS: Partial<Record<Articulation, string>> = {
  closed: "fermée",
  open: "ouverte",
  pedal: "au pied",
  bell: "cloche",
};

/**
 * Légende du mode clavier : une entrée par couple pad + articulation utilisé
 * par l'exercice (ex. « J Charleston fermée » seule pour un groove en
 * charleston fermée), pour ne pas laisser croire que K ou S conviennent aussi.
 */
export function legendEntriesFor(
  notes: readonly { pad: PadId; articulation: Articulation }[],
): LegendEntry[] {
  const used = new Set(notes.map((n) => `${n.pad}:${n.articulation}`));
  const entries: LegendEntry[] = [];
  for (const pad of TD4_PADS) {
    const keys = KEYBOARD_KIT.filter((k) => k.pad === pad.id && used.has(`${k.pad}:${k.articulation}`));
    const articulations = [...new Set(keys.map((k) => k.articulation))];
    for (const articulation of articulations) {
      const suffix = ARTICULATION_LABELS[articulation];
      entries.push({
        key: `${pad.id}:${articulation}`,
        codes: keys.filter((k) => k.articulation === articulation).map((k) => k.code),
        label: suffix ? `${pad.label} ${suffix}` : pad.label,
      });
    }
  }
  return entries;
}
