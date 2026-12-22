/**
 * Extraction des notes attendues d'une partition alphaTab (piste de batterie).
 *
 * Le module ne dépend d'alphaTab qu'en types : la partition est construite par
 * l'appelant (Web ou Node), et seules les valeurs runtime de base (résolution
 * en ticks) sont recodées ici.
 */
import type * as alphaTab from "@coderline/alphatab";
import type { Articulation, PadId } from "./kit.ts";
import { padForScoreNote } from "./kit.ts";

/** Durée d'une noire en ticks MIDI (alphaTab.midi.MidiUtils.QuarterTime). */
const QUARTER_TICKS = 960;

export interface ExpectedNote {
  /** Identifiant unique et stable : `${barIndex}:${beatIndexInBar}:${noteIndexInBeat}` (+ `@${loop}`). */
  id: string;
  /** Temps depuis le début de la mesure 0, en millisecondes, au tempo demandé. */
  timeMs: number;
  pad: PadId;
  articulation: Articulation;
  midi: number;
  /** Index de la mesure (0..). */
  bar: number;
  /** Temps dans la mesure (0..). */
  beat: number;
  /** Position en double croche dans le temps (0..3), la plus proche si entre deux. */
  sixteenth: number;
  /** Numéro de répétition (0..). */
  loop: number;
}

export interface ExtractOptions {
  /** Tempo demandé, en noires par minute (les tempos de la partition sont ignorés). */
  bpm: number;
  /** Nombre de répétitions bout à bout (1 par défaut). */
  loops?: number;
  /** Index de la piste à lire (0 par défaut). */
  trackIndex?: number;
}

/** Convertit des ticks en millisecondes au tempo demandé. */
function ticksToMs(ticks: number, bpm: number): number {
  return (ticks * 60000) / (bpm * QUARTER_TICKS);
}

/**
 * Extrait les notes de percussion attendues d'une partition alphaTab.
 * Seules la première portée et la première voix de la piste sont lues.
 * Les notes liées (destinations de liaison), les silences et les notes sans pad
 * TD-4 sont ignorés.
 */
export function extractDrumNotes(
  score: alphaTab.model.Score,
  opts: ExtractOptions,
): ExpectedNote[] {
  const { bpm, loops = 1, trackIndex = 0 } = opts;
  const repeatCount = Math.max(0, Math.floor(loops));
  if (repeatCount === 0 || bpm <= 0) return [];

  const track = score.tracks[trackIndex];
  if (!track) return [];
  const staff = track.staves[0];
  if (!staff) return [];

  // Durée d'une répétition : somme des durées des mesures en ticks.
  let loopTicks = 0;
  for (const masterBar of score.masterBars) {
    loopTicks += masterBar.calculateDuration();
  }

  const result: ExpectedNote[] = [];

  for (const bar of staff.bars) {
    const masterBar = bar.masterBar;
    const voice = bar.voices[0];
    if (!voice) continue;

    const barIndex = bar.index;
    // Ticks par temps selon le dénominateur de la signature (4/4 -> noire, 6/8 -> croche).
    const ticksPerBeat =
      (QUARTER_TICKS * 4) / Math.max(1, masterBar.timeSignatureDenominator || 4);
    const ticksPerSixteenth = ticksPerBeat / 4;

    let beatIndexInBar = 0;
    for (const currentBeat of voice.beats) {
      const currentBeatIndex = beatIndexInBar++;
      if (currentBeat.isRest) continue;

      const ticksInScore = currentBeat.absolutePlaybackStart;
      // Position du beat dans la mesure, en ticks.
      const ticksInBar = ticksInScore - masterBar.start;
      const beatPosition = Math.floor(ticksInBar / ticksPerBeat);
      const remainder = ticksInBar - beatPosition * ticksPerBeat;
      const sixteenth = Math.min(
        3,
        Math.max(0, Math.round(remainder / ticksPerSixteenth)),
      );

      let noteIndexInBeat = 0;
      for (const note of currentBeat.notes) {
        const currentNoteIndex = noteIndexInBeat++;
        if (note.isTieDestination) continue;

        const articulationDef = track.percussionArticulations[note.percussionArticulation];
        if (!articulationDef) continue;
        const midi = articulationDef.outputMidiNumber;
        const mapped = padForScoreNote(midi);
        if (!mapped) continue;

        for (let loop = 0; loop < repeatCount; loop++) {
          const idSuffix = loop > 0 ? `@${loop}` : "";
          result.push({
            id: `${barIndex}:${currentBeatIndex}:${currentNoteIndex}${idSuffix}`,
            timeMs: ticksToMs(ticksInScore + loop * loopTicks, bpm),
            pad: mapped.pad,
            articulation: mapped.articulation,
            midi,
            bar: barIndex,
            beat: beatPosition,
            sixteenth,
            loop,
          });
        }
      }
    }
  }

  result.sort((a, b) => a.timeMs - b.timeMs || a.midi - b.midi);
  return result;
}
