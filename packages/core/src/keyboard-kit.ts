/**
 * Disposition « batterie virtuelle » : chaque touche physique du clavier de
 * l'ordinateur correspond à un pad du TD-4 (même note MIDI d'entrée).
 * Les libellés de repli sont ceux d'un clavier AZERTY français.
 */
import type { Articulation, PadId } from "./kit.ts";

export interface KeyboardKey {
  /** Code physique de la touche (KeyboardEvent.code). */
  code: string;
  pad: PadId;
  articulation: Articulation;
  /** Note MIDI d'entrée du TD-4 correspondante. */
  note: number;
  /** Libellé affiché sur un clavier AZERTY français. */
  fallbackLabel: string;
}

export const KEYBOARD_KIT: readonly KeyboardKey[] = [
  { code: "Space", pad: "kick", articulation: "hit", note: 36, fallbackLabel: "Espace" },
  { code: "KeyF", pad: "snare", articulation: "hit", note: 38, fallbackLabel: "F" },
  { code: "KeyD", pad: "snare", articulation: "hit", note: 38, fallbackLabel: "D" },
  { code: "KeyJ", pad: "hihat", articulation: "closed", note: 42, fallbackLabel: "J" },
  { code: "KeyK", pad: "hihat", articulation: "open", note: 46, fallbackLabel: "K" },
  { code: "KeyS", pad: "hihat", articulation: "pedal", note: 44, fallbackLabel: "S" },
  { code: "KeyU", pad: "tom1", articulation: "hit", note: 48, fallbackLabel: "U" },
  { code: "KeyI", pad: "tom2", articulation: "hit", note: 45, fallbackLabel: "I" },
  { code: "KeyO", pad: "tom3", articulation: "hit", note: 43, fallbackLabel: "O" },
  { code: "KeyY", pad: "crash", articulation: "hit", note: 49, fallbackLabel: "Y" },
  { code: "KeyL", pad: "ride", articulation: "hit", note: 51, fallbackLabel: "L" },
  { code: "Semicolon", pad: "ride", articulation: "bell", note: 53, fallbackLabel: "M" },
];

export function keyboardKeyFor(code: string): KeyboardKey | undefined {
  return KEYBOARD_KIT.find((key) => key.code === code);
}

/** Vélocité d'une frappe : Maj enfoncée = accent. */
export const KEYBOARD_VELOCITY = { normal: 90, accent: 127 } as const;
