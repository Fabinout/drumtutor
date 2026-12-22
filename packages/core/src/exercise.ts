/**
 * Modèle d'exercice et validation des corps alphaTex de batterie.
 */
import * as alphaTab from "@coderline/alphatab";
import { drumTex } from "./alphatex.ts";
import { padForScoreNote, type PadHit } from "./kit.ts";

export type ExerciseCategory = "groove" | "fill" | "rudiment" | "reading" | "endurance";

export interface Exercise {
  id: string;
  title: string;
  category: ExerciseCategory;
  /** Niveau de difficulté, 1..5. */
  level: number;
  /** Consigne pédagogique courte en français. */
  focus: string;
  /** Corps alphaTex (mesures séparées par ` |`). */
  body: string;
  tempo: { start: number; target: number; stepUp: number; stepDown: number };
  pass: { minScore: number; consecutive: number };
  /**
   * Doigté, un jeton par note de caisse claire séparé par des espaces : "D" (droite) ou "G" (gauche),
   * précédé de ">" si le coup est accentué. Ex. ">D G D G >D G D G". Lire avec parseSticking().
   */
  sticking?: string;
  tags: string[];
}

export interface TexValidation {
  ok: boolean;
  errors: string[];
  bars: number;
}

/** Durée d'une noire en ticks MIDI (alphaTab.midi.MidiUtils.QuarterTime). */
const QUARTER_TICKS = 960;

/** Formate un nombre de temps sans décimales inutiles (3, 4, 4.5…). */
function formatBeats(beats: number): string {
  return String(Math.round(beats * 1000) / 1000);
}

/**
 * Vérifie un corps alphaTex de batterie :
 * - alphaTab doit pouvoir le lire ;
 * - il contient au moins une mesure ;
 * - chaque mesure dure exactement `beatsPerBar` noires ;
 * - chaque note correspond à un pad du TD-4.
 */
export function validateDrumBody(body: string, beatsPerBar = 4): TexValidation {
  const errors: string[] = [];
  if (body.trim() === "") {
    return { ok: false, errors: ["aucune mesure"], bars: 0 };
  }

  let score: alphaTab.model.Score;
  try {
    score = alphaTab.importer.ScoreLoader.loadAlphaTex(drumTex({ tempo: 100, body }));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, errors: [message], bars: 0 };
  }

  const track = score.tracks[0];
  const staff = track?.staves[0];
  const bars = staff?.bars ?? [];
  if (bars.length === 0) {
    errors.push("aucune mesure");
    return { ok: false, errors, bars: 0 };
  }

  for (const bar of bars) {
    const barNumber = bar.index + 1;
    const voice = bar.voices[0];
    let beats = 0;
    if (voice) {
      for (const beat of voice.beats) {
        const playback = beat.playbackDuration;
        beats += typeof playback === "number" && playback > 0 ? playback / QUARTER_TICKS : 4 / beat.duration;
      }
    }
    if (Math.abs(beats - beatsPerBar) > 1e-6) {
      errors.push(`mesure ${barNumber} : ${formatBeats(beats)} temps au lieu de ${beatsPerBar}`);
    }

    if (!voice) continue;
    voice.beats.forEach((beat, beatIndex) => {
      const hits: PadHit[] = [];
      for (const note of beat.notes) {
        const definition = track.percussionArticulations[note.percussionArticulation];
        const midi = definition?.outputMidiNumber;
        const hit = midi === undefined ? undefined : padForScoreNote(midi);
        if (!hit) {
          errors.push(`mesure ${barNumber} : pad inconnu (note MIDI ${midi ?? "?"})`);
        } else {
          hits.push(hit);
        }
      }
      for (const problem of playabilityProblems(hits)) {
        errors.push(`mesure ${barNumber}, coup ${beatIndex + 1} : ${problem}`);
      }
    });
  }

  return { ok: errors.length === 0, errors, bars: bars.length };
}

/** Document alphaTex complet d'un exercice, au tempo de départ ou au tempo demandé. */
export function exerciseTex(ex: Exercise, bpm?: number): string {
  return drumTex({ title: ex.title, tempo: bpm ?? ex.tempo.start, body: ex.body });
}

export interface StickingStroke {
  hand: "D" | "G";
  accent: boolean;
}

/** Décode un doigté ("D G >D G…") ; lève une Error en français sur un jeton invalide. */
export function parseSticking(sticking: string): StickingStroke[] {
  return sticking
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((token) => {
      const m = /^(>?)([DG])$/.exec(token);
      if (!m) throw new Error(`Doigté invalide : « ${token} » (attendu D, G, >D ou >G)`);
      return { hand: m[2] as "D" | "G", accent: m[1] === ">" };
    });
}

const PAD_LABELS: Record<string, string> = {
  kick: "grosse caisse", snare: "caisse claire", hihat: "charleston", tom1: "tom 1",
  tom2: "tom 2", tom3: "tom basse", crash: "crash", ride: "ride",
};

/**
 * Problèmes de jouabilité d'un ensemble de notes simultanées sur le kit TD-4 (sans double pédale) :
 * au plus 2 notes pour les mains, un seul coup par fût/cymbale (ex. ride + cloche = même main),
 * une seule grosse caisse et une seule pédale de charleston.
 */
export function playabilityProblems(hits: readonly PadHit[]): string[] {
  const problems: string[] = [];
  const isFoot = (h: PadHit) => h.pad === "kick" || (h.pad === "hihat" && h.articulation === "pedal");
  const hands = hits.filter((h) => !isFoot(h));
  if (hands.length > 2) {
    problems.push(`${hands.length} notes pour les mains en même temps (2 au maximum)`);
  }
  const byPad = new Map<string, number>();
  for (const h of hands) byPad.set(h.pad, (byPad.get(h.pad) ?? 0) + 1);
  for (const [pad, count] of byPad) {
    if (count > 1) problems.push(`${PAD_LABELS[pad] ?? pad} frappé(e) ${count} fois au même instant (ex. ride et cloche : une seule main)`);
  }
  if (hits.filter((h) => h.pad === "kick").length > 1) problems.push("deux grosses caisses en même temps (pas de double pédale)");
  if (hits.filter((h) => h.pad === "hihat" && h.articulation === "pedal").length > 1) problems.push("deux pédales de charleston en même temps");
  return problems;
}
