/**
 * Modèle d'exercice et validation des corps alphaTex de batterie.
 */
import * as alphaTab from "@coderline/alphatab";
import { drumTex } from "./alphatex.ts";
import { padForScoreNote } from "./kit.ts";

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
    for (const beat of voice.beats) {
      for (const note of beat.notes) {
        const definition = track.percussionArticulations[note.percussionArticulation];
        const midi = definition?.outputMidiNumber;
        if (midi === undefined || padForScoreNote(midi) === undefined) {
          errors.push(`mesure ${barNumber} : pad inconnu (note MIDI ${midi ?? "?"})`);
        }
      }
    }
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
