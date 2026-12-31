/**
 * Écran « Exercice » : partition alphaTex jouée au métronome, coups captés par
 * Web MIDI ou au clavier, notation en direct (ou à l'aveugle) puis bilan détaillé
 * et coloration de la partition.
 */
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import * as alphaTab from "@coderline/alphatab";
import {
  TD4_PADS,
  computeStats,
  describeTiming,
  drumTex,
  findOffPad,
  exerciseTex,
  extractDrumNotes,
  feedbackModeFor,
  matchHits,
  missedScoreNotes,
  padForInputNote,
  parseSticking,
  worstStatusByScoreNote,
  type Decision,
  type ExerciseProgress,
  type ExpectedNote,
  type FeedbackPhase,
  type Articulation,
  type MatchResult,
  type PadId,
  type MetronomeConfig,
  type NextStep,
  type NoteStatus,
  type PlayedHit,
  type StickingStroke,
  type TakeStats,
  type TimingDescription,
} from "@laurent/core";
import { ApiError, coachNext, getProgress, postTake } from "../api.ts";
import { useCatalog } from "../exercises/use-catalog.ts";
import { Metronome } from "../engine/metronome.ts";
import { MetronomeVolumeSlider } from "./metronome-volume-slider.tsx";
import { midiHub } from "../engine/midi-hub.ts";
import { loadCalibration, type SavedCalibration } from "../engine/calibration-store.ts";
import { useInputMode } from "../engine/input-mode.ts";
import { legendEntriesFor } from "../engine/keyboard-kit.ts";
import { useKeyLabels } from "../engine/use-key-labels.ts";
import { KeyCap } from "./key-cap.tsx";
import { useScoreCursor } from "./score-cursor.tsx";
import { hrefTo, useHashParams } from "../routing.ts";
import { loadSpeakPref, saveSpeakPref, speakText } from "../utils/speech.ts";

type FeedbackMode = "direct" | "blind";
type Phase = "idle" | "running" | "done";
/** Retour affiché pendant la prise, déduit du mode et de la phase de progression. */
type LiveFeedbackKind = "full" | "regularity" | "blind";

const PHASE_LABELS: Record<FeedbackPhase, string> = {
  discovery: "Découverte",
  consolidation: "Consolidation",
  validation: "Validation",
};

/** Nombre d'écarts appariés utilisés pour la jauge de régularité en consolidation. */
const REGULARITY_WINDOW = 8;
/** Échelle maximale (ms) de la jauge de régularité. */
const REGULARITY_LIMIT_MS = 45;

function errorMessage(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  return e instanceof Error ? e.message : String(e);
}

function regularityColor(stdMs: number): string {
  if (stdMs <= 15) return "var(--color-green)";
  if (stdMs <= 30) return "var(--color-yellow)";
  return "var(--color-red)";
}

function stdOf(values: number[]): number {
  const mean = values.reduce((sum, v) => sum + v, 0) / values.length;
  const variance =
    values.reduce((sum, v) => sum + (v - mean) * (v - mean), 0) / values.length;
  return Math.sqrt(variance);
}

/** Couleur du bandeau de décision : vert pour une réussite, gris sinon. */
function decisionColor(decision: Decision): string {
  switch (decision.kind) {
    case "mastered":
    case "tempoUp":
      return "var(--color-green)";
    case "nextPhase":
      return decision.phase === "discovery"
        ? "var(--color-text-dim)"
        : "var(--color-green)";
    case "repeat":
    case "tempoDown":
      return "var(--color-text-dim)";
  }
}

/** Fenêtre (ms) au-delà de laquelle un coup est signalé « en trop ». */
const EXTRA_WINDOW_MS = 150;
/** Étendue de la jauge en direct, en ms de part et d'autre de 0. */
const GAUGE_LIMIT_MS = 70;

/**
 * Couleurs des têtes de note selon le statut, palette lisible par les
 * daltoniens sur fond blanc (Okabe-Ito : bleu foncé / orangé / vermillon).
 * La couleur n'est jamais la seule information : une note ratée change aussi
 * de forme (tête cerclée d'une croix) et porte « ✗ » au-dessus de la portée.
 */
const STATUS_COLORS: Record<NoteStatus, [number, number, number]> = {
  perfect: [0x00, 0x72, 0xb2],
  good: [0x00, 0x72, 0xb2],
  ok: [0xe6, 0x9f, 0x00],
  miss: [0xd5, 0x5e, 0x00],
};
/** Texte posé au-dessus d'un temps qui contient au moins une note ratée. */
const MISS_MARK = "✗";
/** Nombre maximal de notes ratées détaillées dans le bilan écrit. */
const MAX_MISSED_LISTED = 6;

const SIXTEENTH_LABELS = ["1", "e", "&", "a"];

interface LiveFeedback {
  /** Écart en ms par rapport à la note attendue la plus proche (null si en trop). */
  deltaMs: number | null;
  /** Couleur CSS du retour. */
  color: string;
  /** Libellé affiché (écart signé ou « en trop »). */
  label: string;
}

interface Session {
  exerciseId: string;
  mode: FeedbackMode;
  feedback: LiveFeedbackKind;
  bpm: number;
  reps: number;
  calibrationOffsetMs: number;
  /** Message d'erreur de chargement du serveur au démarrage (null si joignable). */
  serverErrorAtStart: string | null;
  expected: ExpectedNote[];
  /** Notes attendues décalées sur l'horloge réelle (remplies au premier clic). */
  shifted: ExpectedNote[];
  hits: PlayedHit[];
  /** Derniers écarts appariés (mode consolidation uniquement). */
  recentDeltas: number[];
  t0Ms: number | null;
  loopDurationMs: number;
}

function deltaColor(deltaAbs: number): string {
  if (deltaAbs <= 15) return "var(--color-green)";
  if (deltaAbs <= 35) return "var(--color-yellow)";
  return "var(--color-red)";
}

function formatSignedMs(v: number | null): string {
  if (v === null) return "—";
  const rounded = Math.round(v);
  return `${rounded > 0 ? "+" : ""}${rounded} ms`;
}

/** Arrondi à une décimale sans jamais afficher « -0.0 ». */
function formatOneDecimal(v: number): string {
  const rounded = Math.round(v * 10) / 10;
  return (rounded === 0 ? 0 : rounded).toFixed(1);
}

function formatMs(v: number | null): string {
  if (v === null) return "—";
  return `${formatOneDecimal(v)} ms`;
}

/** Phrase de diagnostic du timing : décalage signé et biais, centré si nul. */
function timingSentence(stats: TakeStats, timing: TimingDescription): string {
  if (stats.meanOffsetMs === null) return "Décalage non mesuré";
  const rounded = Math.round(stats.meanOffsetMs);
  if (rounded === 0) return "Centré";
  const abs = Math.abs(rounded);
  const direction = rounded > 0 ? "En retard de" : "En avance de";
  const overall = `${direction} ${abs} ms (${biasLabel(timing.bias)})`;
  // Un pad qui se détache du groupe est l'information la plus utile : on le cite d'abord.
  const off = findOffPad(stats);
  if (!off) return overall;
  const label = TD4_PADS.find((p) => p.id === off.pad)?.label ?? off.pad;
  const offMs = Math.round(off.meanOffsetMs);
  const offText = offMs > 0 ? `en retard de ${offMs} ms` : `en avance de ${-offMs} ms`;
  return `${label} ${offText}. Ensemble : ${overall.charAt(0).toLowerCase()}${overall.slice(1)}`;
}

const ARTICULATION_NAMES: Partial<Record<Articulation, string>> = {
  closed: "fermée",
  open: "ouverte",
  pedal: "au pied",
  bell: "à la cloche",
  rim: "en rimshot",
  edge: "sur le bord",
  hit: "normalement",
};

/**
 * Notes jouées hors tolérance (trop tôt ou trop tard) : sens moyen et mesure
 * où elles se concentrent, ex. « 6 notes précipitées (en moyenne 90 ms trop tôt), surtout mesure 2. »
 */
function offWindowSentence(result: MatchResult, stats: TakeStats): string | null {
  if (stats.offWindow < 2 || stats.offWindowMeanMs === null) return null;
  const off = result.notes.filter((r) => r.offWindowMs !== undefined);
  const early = off.filter((r) => (r.offWindowMs ?? 0) < 0).length;
  const mostlyEarly = early * 2 >= off.length;
  const meanAbs = Math.round(Math.abs(stats.offWindowMeanMs));
  const perBar = new Map<number, number>();
  for (const r of off) perBar.set(r.note.bar, (perBar.get(r.note.bar) ?? 0) + 1);
  let topBar = 0;
  let topCount = 0;
  for (const [bar, count] of perBar) {
    if (count > topCount) {
      topBar = bar;
      topCount = count;
    }
  }
  const where = perBar.size > 1 && topCount * 2 >= off.length ? `, surtout mesure ${topBar + 1}` : perBar.size === 1 ? `, mesure ${topBar + 1}` : "";
  const what = mostlyEarly ? "précipitées" : "retenues";
  const dir = mostlyEarly ? "trop tôt" : "trop tard";
  return `${off.length} notes ${what} hors tolérance (en moyenne ${meanAbs} ms ${dir})${where}.`;
}

/** Erreur d'articulation la plus fréquente (ex. charleston ouverte au lieu de fermée), ou null. */
function articulationSentence(result: MatchResult): string | null {
  const counts = new Map<string, { pad: PadId; played: Articulation; expected: Articulation; n: number }>();
  for (const r of result.notes) {
    if (!r.hit || r.articulationOk !== false) continue;
    const key = `${r.note.pad}:${r.hit.articulation}:${r.note.articulation}`;
    const entry = counts.get(key) ?? { pad: r.note.pad, played: r.hit.articulation, expected: r.note.articulation, n: 0 };
    entry.n++;
    counts.set(key, entry);
  }
  let worst: { pad: PadId; played: Articulation; expected: Articulation; n: number } | null = null;
  for (const entry of counts.values()) if (!worst || entry.n > worst.n) worst = entry;
  if (!worst) return null;
  const label = TD4_PADS.find((p) => p.id === worst.pad)?.label ?? worst.pad;
  const played = ARTICULATION_NAMES[worst.played] ?? worst.played;
  const expected = ARTICULATION_NAMES[worst.expected] ?? worst.expected;
  const times = worst.n === 1 ? "1 fois" : `${worst.n} fois`;
  return `${label} jouée ${played} au lieu de ${expected} (${times}).`;
}

/** « temps 2 », « temps 2 & »… : position lisible d'une note dans la mesure. */
function positionLabel(beat: number, sixteenth: number): string {
  const sub = sixteenth === 0 ? "" : ` ${SIXTEENTH_LABELS[sixteenth] ?? ""}`;
  return `temps ${beat + 1}${sub}`;
}

/** Bilan écrit des notes ratées : où, sur quel pad, combien de fois. */
function MissedNotesList({ result }: { result: MatchResult }) {
  const missed = missedScoreNotes(result);
  if (missed.length === 0) return null;
  const shown = missed.slice(0, MAX_MISSED_LISTED);
  return (
    <div class="text-sm">
      <p class="font-bold">
        {MISS_MARK} Notes ratées
      </p>
      <ul class="list-none pl-0">
        {shown.map((m) => {
          const pad = TD4_PADS.find((p) => p.id === m.pad)?.label ?? m.pad;
          return (
            <li key={m.id} class="tabular-nums">
              Mesure {m.bar + 1}, {positionLabel(m.beat, m.sixteenth)} : {pad}
              {m.total > 1 ? ` (${m.misses} fois sur ${m.total})` : ""}
            </li>
          );
        })}
      </ul>
      {missed.length > shown.length && (
        <p class="text-[var(--color-text-dim)]">
          et {missed.length - shown.length} autre{missed.length - shown.length > 1 ? "s" : ""}{" "}
          (voir les ⊗ sur la partition)
        </p>
      )}
    </div>
  );
}

function biasLabel(bias: "pousse" | "traîne" | "centré"): string {
  if (bias === "pousse") return "tu pousses";
  if (bias === "traîne") return "tu traînes";
  return "centré";
}

function driftLabel(drift: "accélère" | "ralentit" | "stable" | null): string {
  if (drift === null) return "—";
  if (drift === "accélère") return "tu accélères";
  if (drift === "ralentit") return "tu ralentis";
  return "stable";
}

const DEFAULT_EXERCISE_ID = "groove-h8-1-3";

export function ExerciseScreen() {
  const params = useHashParams();
  const bpmParamRaw = Number(params.get("bpm"));
  const bpmParam = Number.isFinite(bpmParamRaw) && bpmParamRaw >= 20 && bpmParamRaw <= 300 ? Math.round(bpmParamRaw) : null;
  /** Clic qui se tait une mesure sur quatre (séance : travail du tempo intérieur). */
  const gapClick = params.get("clic") === "intermittent";
  const idParam = params.get("id");
  const [inputMode, changeInputMode] = useInputMode();
  const keyLabels = useKeyLabels();
  const { exercises: catalog, byId } = useCatalog();
  const defaultExercise = byId.get(DEFAULT_EXERCISE_ID) ?? catalog[0]!;
  const requested = idParam === null ? undefined : byId.get(idParam);
  const initialExercise = requested ?? defaultExercise;
  const [exerciseId, setExerciseId] = useState(initialExercise.id);
  const [bpm, setBpm] = useState(initialExercise.tempo.start);
  const [reps, setReps] = useState(4);
  const [phase, setPhase] = useState<Phase>("idle");
  const [live, setLive] = useState<LiveFeedback | null>(null);
  const [liveStdMs, setLiveStdMs] = useState<number | null>(null);
  const [feedbackKind, setFeedbackKind] = useState<LiveFeedbackKind>("full");
  const [loopNum, setLoopNum] = useState(1);
  const [result, setResult] = useState<MatchResult | null>(null);
  const [stats, setStats] = useState<TakeStats | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [midiStatus, setMidiStatus] = useState<{
    checked: boolean;
    error: string | null;
    inputs: string[];
  }>({ checked: false, error: null, inputs: [] });
  const [calibration, setCalibration] = useState<SavedCalibration | null>(() =>
    loadCalibration(inputMode),
  );
  const [progress, setProgress] = useState<ExerciseProgress | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [decision, setDecision] = useState<Decision | null>(null);
  const [takeError, setTakeError] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const [noHits, setNoHits] = useState(false);
  const [lastTakeId, setLastTakeId] = useState<number | null>(null);
  const [coachStep, setCoachStep] = useState<NextStep | null>(null);
  const [coachBusy, setCoachBusy] = useState(false);
  const [coachError, setCoachError] = useState<string | null>(null);
  const [speak, setSpeak] = useState<boolean>(() => loadSpeakPref());

  const host = useRef<HTMLDivElement>(null);
  const apiRef = useRef<alphaTab.AlphaTabApi | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const metroRef = useRef<Metronome | null>(null);
  const unsubClickRef = useRef<(() => void) | null>(null);
  const unsubMidiRef = useRef<(() => void) | null>(null);
  const finishTimerRef = useRef<number | null>(null);
  const loopTimerRef = useRef<number | null>(null);
  const sessionRef = useRef<Session | null>(null);
  const coloredNotesRef = useRef<alphaTab.model.Note[]>([]);
  /** Temps marqués « ✗ » et leur texte d'origine, à restaurer. */
  const markedBeatsRef = useRef<{ beat: alphaTab.model.Beat; text: string | null }[]>([]);
  const takeTokenRef = useRef(0);
  const coachTokenRef = useRef(0);

  const exercise = byId.get(exerciseId) ?? defaultExercise;
  const running = phase === "running";

  let stickingStrokes: StickingStroke[] | null = null;
  if (exercise.sticking !== undefined) {
    try {
      stickingStrokes = parseSticking(exercise.sticking);
    } catch {
      stickingStrokes = null;
    }
  }

  /** Retire la coloration des notes ; re-dessine si demandé et nécessaire. */
  const clearNoteColors = (rerender: boolean) => {
    const notes = coloredNotesRef.current;
    const marked = markedBeatsRef.current;
    coloredNotesRef.current = [];
    markedBeatsRef.current = [];
    if (notes.length === 0 && marked.length === 0) return;
    for (const note of notes) note.style = undefined;
    for (const { beat, text } of marked) beat.text = text;
    if (rerender) apiRef.current?.render();
  };

  /** Arrête le métronome et détache tous les écouteurs de la prise. */
  const cleanupPlayback = () => {
    unsubClickRef.current?.();
    unsubClickRef.current = null;
    unsubMidiRef.current?.();
    unsubMidiRef.current = null;
    if (finishTimerRef.current !== null) {
      window.clearTimeout(finishTimerRef.current);
      finishTimerRef.current = null;
    }
    if (loopTimerRef.current !== null) {
      window.clearInterval(loopTimerRef.current);
      loopTimerRef.current = null;
    }
    metroRef.current?.stop();
  };

  /** Colore les têtes de notes de la partition à partir du résultat. */
  const applyNoteColors = (matchResult: MatchResult) => {
    const api = apiRef.current;
    const score = api?.score;
    if (!api || !score) return;
    const staff = score.tracks[0]?.staves[0];
    clearNoteColors(false);
    if (!staff) return;

    const worst = worstStatusByScoreNote(matchResult);
    const colored: alphaTab.model.Note[] = [];
    const marked: { beat: alphaTab.model.Beat; text: string | null }[] = [];
    for (const [id, status] of worst) {
      const parts = id.split(":");
      if (parts.length !== 3) continue;
      const barIndex = Number(parts[0]);
      const beatIndex = Number(parts[1]);
      const noteIndex = Number(parts[2]);
      const beat = staff.bars[barIndex]?.voices[0]?.beats[beatIndex];
      const note = beat?.notes[noteIndex];
      if (!beat || !note) continue;
      const [r, g, b] = STATUS_COLORS[status];
      const style = new alphaTab.model.NoteStyle();
      style.colors.set(
        alphaTab.model.NoteSubElement.StandardNotationNoteHead,
        new alphaTab.model.Color(r, g, b, 255),
      );
      if (status === "miss") {
        style.noteHead = alphaTab.model.MusicFontSymbol.NoteheadCircleX;
        if (!marked.some((m) => m.beat === beat)) {
          marked.push({ beat, text: beat.text });
          beat.text = MISS_MARK;
        }
      }
      note.style = style;
      colored.push(note);
    }
    coloredNotesRef.current = colored;
    markedBeatsRef.current = marked;
    if (colored.length > 0) api.render();
  };

  const finish = () => {
    const session = sessionRef.current;
    if (!session) return;
    cleanupPlayback();
    sessionRef.current = null;
    const t0 = session.t0Ms;
    if (t0 === null) {
      setPhase("idle");
      return;
    }
    const matchResult = matchHits(session.shifted, session.hits);
    const nextStats = computeStats(matchResult);
    setResult(matchResult);
    setStats(nextStats);
    setPhase("done");
    setLoopNum(session.reps);
    applyNoteColors(matchResult);

    // Prise sans aucun coup : ni bilan ni enregistrement.
    if (nextStats.hit === 0 && session.hits.length === 0) {
      setNoHits(true);
      setDecision(null);
      setTakeError(null);
      setRecording(false);
      setLastTakeId(null);
      setCoachStep(null);
      setCoachError(null);
      return;
    }
    setNoHits(false);

    // Serveur jugé injoignable au démarrage : rien n'est envoyé.
    if (session.serverErrorAtStart !== null) {
      setDecision(null);
      setTakeError(session.serverErrorAtStart);
      setRecording(false);
      setLastTakeId(null);
      setCoachStep(null);
      setCoachError(null);
      return;
    }

    const token = takeTokenRef.current;
    const takeHits: PlayedHit[] = session.hits.map((hit) => ({
      ...hit,
      timeMs: Math.round((hit.timeMs - t0) * 10) / 10,
    }));
    setDecision(null);
    setTakeError(null);
    setRecording(true);
    setLastTakeId(null);
    setCoachStep(null);
    setCoachError(null);
    coachTokenRef.current++;
    void postTake({
      take: {
        exerciseId: session.exerciseId,
        dateIso: new Date().toISOString(),
        bpm: session.bpm,
        mode: session.mode,
        score: nextStats.score,
        hitRate: nextStats.hitRate,
        meanOffsetMs: nextStats.meanOffsetMs,
        stdMs: nextStats.stdMs,
        driftMsPerBar: nextStats.driftMsPerBar,
      },
      stats: nextStats,
      hits: takeHits,
    })
      .then((response) => {
        if (takeTokenRef.current !== token) return;
        setProgress(response.progress);
        setDecision(response.decision);
        // Seul un changement de tempo décidé par la progression déplace le curseur.
        if (response.decision.kind === "tempoUp" || response.decision.kind === "tempoDown") {
          setBpm(response.decision.bpm);
        }
        setLastTakeId(response.id);
        setRecording(false);
      })
      .catch((e: unknown) => {
        if (takeTokenRef.current !== token) return;
        setTakeError(errorMessage(e));
        setRecording(false);
      });
  };

  const recordHit = (hit: PlayedHit) => {
    const session = sessionRef.current;
    if (!session || session.t0Ms === null) return;
    session.hits.push(hit);

    if (session.mode === "direct") {
      let nearest: ExpectedNote | null = null;
      let bestDelta = EXTRA_WINDOW_MS;
      for (const note of session.shifted) {
        if (note.pad !== hit.pad) continue;
        const delta = hit.timeMs - note.timeMs;
        const abs = Math.abs(delta);
        if (abs < bestDelta) {
          bestDelta = abs;
          nearest = note;
        }
      }
      if (session.feedback === "regularity") {
        if (nearest) {
          session.recentDeltas.push(hit.timeMs - nearest.timeMs);
          if (session.recentDeltas.length > REGULARITY_WINDOW) {
            session.recentDeltas.shift();
          }
          setLiveStdMs(stdOf(session.recentDeltas));
        }
        return;
      }
      if (nearest) {
        const deltaMs = hit.timeMs - nearest.timeMs;
        const color = deltaColor(Math.abs(deltaMs));
        const rounded = Math.round(deltaMs);
        setLive({
          deltaMs,
          color,
          label: `${rounded > 0 ? "+" : ""}${rounded} ms`,
        });
      } else {
        setLive({ deltaMs: null, color: "var(--color-red)", label: "en trop" });
      }
    }
  };

  const start = async (overrides?: { bpm?: number }) => {
    const api = apiRef.current;
    const score = api?.score;
    if (!api || !score) return;
    const takeBpm = overrides?.bpm ?? bpm;
    // Le mode de retour vient toujours de la phase de progression.
    const takeMode: FeedbackMode = feedbackModeFor(progress?.phase ?? "discovery");
    if (overrides?.bpm !== undefined) setBpm(overrides.bpm);
    const kind: LiveFeedbackKind =
      takeMode === "blind"
        ? "blind"
        : progress?.phase === "consolidation"
          ? "regularity"
          : "full";
    takeTokenRef.current++;
    setFeedbackKind(kind);
    setError(null);
    setResult(null);
    setStats(null);
    setLive(null);
    setLiveStdMs(null);
    setDecision(null);
    setTakeError(null);
    setRecording(false);
    setNoHits(false);
    setLastTakeId(null);
    setCoachStep(null);
    setCoachError(null);
    setCoachBusy(false);
    coachTokenRef.current++;
    setLoopNum(1);
    cleanupPlayback();
    clearNoteColors(true);

    // Sinon la barre Espace (grosse caisse au clavier) activerait aussi le bouton qui a le focus.
    (document.activeElement as HTMLElement | null)?.blur();

    const calib = loadCalibration(inputMode);
    setCalibration(calib);
    const calibrationOffsetMs = calib?.offsetMs ?? 0;

    let ctx = ctxRef.current;
    if (!ctx) {
      ctx = new AudioContext();
      ctxRef.current = ctx;
    }
    if (ctx.state === "suspended") {
      try {
        await ctx.resume();
      } catch {
        // reprise refusée : le contexte reste suspendu
      }
    }
    let metro = metroRef.current;
    if (!metro) {
      metro = new Metronome(ctx);
      metroRef.current = metro;
    }

    const expected = extractDrumNotes(score, { bpm: takeBpm, loops: reps });
    const barsPerLoop = score.tracks[0]?.staves[0]?.bars.length ?? 1;
    const loopDurationMs = barsPerLoop * 4 * (60000 / takeBpm);
    const session: Session = {
      exerciseId,
      mode: takeMode,
      feedback: kind,
      bpm: takeBpm,
      reps,
      calibrationOffsetMs,
      serverErrorAtStart: serverError,
      expected,
      shifted: [],
      hits: [],
      recentDeltas: [],
      t0Ms: null,
      loopDurationMs,
    };
    sessionRef.current = session;

    unsubClickRef.current = metro.onClick((click, perfMs) => {
      if (
        click.barIndex !== 0 ||
        click.beat !== 0 ||
        click.sub !== 0 ||
        session.t0Ms !== null
      ) {
        return;
      }
      session.t0Ms = perfMs;
      session.shifted = session.expected.map((n) => ({
        ...n,
        timeMs: perfMs + n.timeMs + session.calibrationOffsetMs,
      }));

      // Fin automatique un temps après la dernière note attendue.
      const last = session.expected[session.expected.length - 1];
      if (last) {
        const beatMs = 60000 / session.bpm;
        const endMs = perfMs + last.timeMs + session.calibrationOffsetMs + beatMs;
        const delayMs = Math.max(0, endMs - performance.now());
        finishTimerRef.current = window.setTimeout(finish, delayMs);
      } else {
        finishTimerRef.current = window.setTimeout(finish, loopDurationMs * session.reps);
      }

      loopTimerRef.current = window.setInterval(() => {
        const elapsed = performance.now() - perfMs;
        const loop = Math.floor(elapsed / session.loopDurationMs) + 1;
        setLoopNum(Math.min(session.reps, Math.max(1, loop)));
      }, 100);
    });

    unsubMidiRef.current = midiHub.subscribe((event) => {
      if (event.type !== "noteon") return;
      const mapped = padForInputNote(event.note);
      if (!mapped) return;
      recordHit({
        timeMs: event.time,
        pad: mapped.pad,
        articulation: mapped.articulation,
        velocity: event.velocity,
      });
    });

    const config: MetronomeConfig = {
      bpm: takeBpm,
      beatsPerBar: 4,
      subdivision: 1,
      countInBars: 1,
      playBars: gapClick ? 3 : 1,
      muteBars: gapClick ? 1 : 0,
      // Plus de clic après la dernière mesure : sinon on rejoue le « 1 » suivant par réflexe.
      totalBars: barsPerLoop * reps,
    };

    setPhase("running");
    try {
      metro.start(config);
    } catch (e) {
      cleanupPlayback();
      sessionRef.current = null;
      setPhase("idle");
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const stop = () => {
    cleanupPlayback();
    sessionRef.current = null;
    setLive(null);
    setLiveStdMs(null);
    setPhase("idle");
  };

  const nextTake = () => {
    // Relance au tempo du curseur (tempo libre s'il diffère du tempo de travail).
    void start();
  };

  /** Demande un conseil au coach pour la dernière prise enregistrée. */
  const askCoach = () => {
    if (lastTakeId === null || recording) return;
    const token = coachTokenRef.current;
    setCoachBusy(true);
    setCoachError(null);
    setCoachStep(null);
    coachNext({ exerciseId, takeId: lastTakeId })
      .then((step) => {
        if (coachTokenRef.current !== token) return;
        setCoachStep(step);
        setCoachBusy(false);
        if (speak) speakText(step.message);
      })
      .catch((e: unknown) => {
        if (coachTokenRef.current !== token) return;
        setCoachError(errorMessage(e));
        setCoachBusy(false);
      });
  };

  /** Applique le tempo suggéré par le coach. */
  const applyCoach = () => {
    if (coachStep === null) return;
    if (coachStep.bpm !== undefined) setBpm(coachStep.bpm);
  };

  // Création unique de l'API alphaTab (sans lecteur : le métronome joue le clic).
  useEffect(() => {
    if (!host.current) return;
    const a = new alphaTab.AlphaTabApi(host.current, {
      core: { fontDirectory: "/font/" },
      display: { staveProfile: "Score", scale: 1.8 },
      // Le titre est déjà affiché par la page, le tempo réel par l'écran : on
      // masque les titres et indications de la partition sans intérêt ici.
      notation: {
        elements: new Map([
          [alphaTab.NotationElement.ScoreTitle, false],
          [alphaTab.NotationElement.ScoreSubTitle, false],
          [alphaTab.NotationElement.ScoreArtist, false],
          [alphaTab.NotationElement.ScoreAlbum, false],
          [alphaTab.NotationElement.ScoreWords, false],
          [alphaTab.NotationElement.ScoreMusic, false],
          [alphaTab.NotationElement.ScoreWordsAndMusic, false],
          [alphaTab.NotationElement.ScoreCopyright, false],
          [alphaTab.NotationElement.EffectTempo, false],
          [alphaTab.NotationElement.EffectDynamics, false],
        ]),
      },
      player: { playerMode: "Disabled" },
    });
    apiRef.current = a;
    return () => {
      clearNoteColors(false);
      a.destroy();
      apiRef.current = null;
    };
  }, []);

  // Curseur de lecture : suit le temps joué sur la partition pendant la prise.
  const cursorRef = useScoreCursor({ apiRef, sessionRef, running });

  // (Re)charge la partition à chaque changement d'exercice.
  useEffect(() => {
    clearNoteColors(true);
    setLive(null);
    setLiveStdMs(null);
    setResult(null);
    setStats(null);
    setLoopNum(1);
    setDecision(null);
    setTakeError(null);
    setRecording(false);
    setNoHits(false);
    setLastTakeId(null);
    setCoachStep(null);
    setCoachError(null);
    setCoachBusy(false);
    takeTokenRef.current++;
    coachTokenRef.current++;
    const current = byId.get(exerciseId);
    if (current) apiRef.current?.tex(exerciseTex(current));
  }, [exerciseId, byId]);

  // Charge la progression de l'exercice : tempo et mode par défaut, phase affichée.
  useEffect(() => {
    let cancelled = false;
    const current = byId.get(exerciseId);
    if (!current) return;
    setProgress(null);
    setServerError(null);
    getProgress(current.id)
      .then((p) => {
        if (cancelled) return;
        setProgress(p);
        // Tempo imposé par la séance (programme prévu), sinon tempo de travail.
        setBpm(bpmParam ?? p.currentBpm);
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setProgress(null);
        setServerError(errorMessage(e));
        setBpm(bpmParam ?? current.tempo.start);
      });
    return () => {
      cancelled = true;
    };
  }, [exerciseId, bpmParam]);

  // Un changement d'identifiant dans l'URL (hashchange) sélectionne l'exercice.
  useEffect(() => {
    if (idParam === null) return;
    const next = byId.get(idParam);
    if (!next || next.id === exerciseId) return;
    if (running) stop();
    setExerciseId(next.id);
    // Le tempo est fixé par l'effet de chargement de la progression.
  }, [idParam, byId]);

  // Écoute l'état MIDI (erreur ou aucune entrée) pour proposer le mode clavier.
  useEffect(() => {
    let cancelled = false;
    const sync = () => {
      if (cancelled) return;
      setMidiStatus({ checked: true, error: midiHub.error, inputs: midiHub.inputNames });
    };
    const unsubscribe = midiHub.onDevicesChange(sync);
    void midiHub.init().then(sync);
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  // La calibration dépend du mode d'entrée actif.
  useEffect(() => {
    setCalibration(loadCalibration(inputMode));
  }, [inputMode]);

  // Pads utilisés par l'exercice affiché, pour la légende du mode clavier.
  const legendPads = useMemo(() => {
    if (inputMode !== "clavier") return [];
    try {
      const score = alphaTab.importer.ScoreLoader.loadAlphaTex(
        drumTex({ tempo: exercise.tempo.start, body: exercise.body }),
      );
      const notes = extractDrumNotes(score, { bpm: exercise.tempo.start, loops: 1 });
      return legendEntriesFor(notes);
    } catch {
      return [];
    }
  }, [exercise, inputMode]);

  // Nettoyage complet au démontage.
  useEffect(() => {
    return () => {
      cleanupPlayback();
      sessionRef.current = null;
      metroRef.current?.dispose();
      metroRef.current = null;
      const ctx = ctxRef.current;
      ctxRef.current = null;
      if (ctx) void ctx.close().catch(() => {});
    };
  }, []);

  const timing = stats ? describeTiming(stats) : null;
  const padRows = stats
    ? TD4_PADS.filter((p) => stats.perPad[p.id] !== undefined).map((p) => ({
        pad: p,
        s: stats.perPad[p.id]!,
      }))
    : [];
  const sixteenthRows = stats ? stats.perSixteenth.filter((s) => s.count > 0) : [];

  let statusText: string | null = null;
  if (progress) {
    if (progress.mastered) {
      statusText = `Maîtrisé : meilleur tempo ${progress.bestBpm ?? progress.currentBpm} BPM`;
    } else if (progress.phase === "validation") {
      statusText = `${PHASE_LABELS.validation} : une prise à ${exercise.pass.minScore} ou plus valide le tempo`;
    } else {
      statusText = `${PHASE_LABELS[progress.phase]} : ${exercise.pass.consecutive} prises à ${exercise.pass.minScore} ou plus d'affilée`;
    }
  }
  const afterTake = phase === "done";
  const tempoLibre = progress !== null && bpm !== progress.currentBpm;
  const noBattery =
    midiStatus.checked && (midiStatus.error !== null || midiStatus.inputs.length === 0);

  return (
    <div class="flex-1 min-h-0 overflow-auto">
      <section class="px-4 py-3 space-y-2 border-b border-[var(--color-border)]">
        <div class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h1 class="text-xl font-bold" title={exercise.focus}>
            {exercise.title}
          </h1>
          <a
            href="#/bibliotheque"
            class="text-xs text-[var(--color-text-dim)] underline whitespace-nowrap"
          >
            Changer d'exercice
          </a>
        </div>

        <div class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 min-h-5 text-sm">
          {statusText !== null && (
            <span class="tabular-nums">
              {statusText}
            </span>
          )}
          {progress && (
            <a
              href="#/historique"
              class="text-xs text-[var(--color-text-dim)] underline whitespace-nowrap"
            >
              Historique
            </a>
          )}
        </div>

        {!calibration && (
          <p class="text-xs text-[var(--color-text-dim)]">
            Pas encore calibré{" "}
            <a href="#/reglages?onglet=calibration" class="underline">
              Calibrer
            </a>
          </p>
        )}

        {inputMode === "batterie" && noBattery && (
          <p class="text-xs text-[var(--color-text-dim)]" title={midiStatus.error ?? undefined}>
            Pas de batterie détectée.{" "}
            <button
              type="button"
              onClick={() => changeInputMode("clavier")}
              class="text-[var(--color-text)] underline hover:text-white"
            >
              Jouer au clavier
            </button>
          </p>
        )}

        {serverError !== null && (
          <p class="text-sm text-[var(--color-red)]">{serverError}</p>
        )}

        {error && <p class="text-sm text-[var(--color-red)]">{error}</p>}
      </section>

      <section class="px-4 py-2 border-b border-[var(--color-border)]">
        <div class="flex flex-wrap items-center gap-6">
          <div class="flex items-center gap-2 text-sm">
            <label class="flex items-center gap-2">
              <span class="text-[var(--color-text-dim)]">Tempo</span>
              <input
                type="range"
                min={40}
                max={240}
                step={1}
                value={bpm}
                disabled={running}
                onInput={(e) => setBpm(Number(e.currentTarget.value))}
                class="w-48 disabled:opacity-50"
              />
            </label>
            <span
              class="font-bold tabular-nums w-20"
              title={tempoLibre ? "Ce tempo ne compte pas pour la progression" : undefined}
            >
              {bpm} BPM
            </span>
            <span class="text-xs text-[var(--color-text-dim)] tabular-nums">
              cible {exercise.tempo.target}
            </span>
            {tempoLibre && progress && (
              <button
                type="button"
                disabled={running}
                onClick={() => setBpm(progress.currentBpm)}
                class="text-xs text-[var(--color-text-dim)] underline whitespace-nowrap disabled:opacity-50"
              >
                Revenir à {progress.currentBpm} BPM
              </button>
            )}
          </div>

          <MetronomeVolumeSlider />

          {gapClick && (
            <span class="text-sm text-[var(--color-text-dim)]">Clic muet une mesure sur quatre</span>
          )}

          <label class="flex items-center gap-2 text-sm">
            <span class="text-[var(--color-text-dim)]">Répétitions</span>
            <select
              value={reps}
              disabled={running}
              onChange={(e) => setReps(Number(e.currentTarget.value))}
              class="rounded border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1 text-sm tabular-nums disabled:opacity-50"
            >
              {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>

          <button
            type="button"
            disabled={afterTake && recording}
            onClick={() => {
              if (running) stop();
              else if (afterTake) nextTake();
              else void start();
            }}
            class={`px-5 py-2 rounded font-bold border disabled:opacity-50 ${
              running
                ? "border-[var(--color-border)] text-[var(--color-text)]"
                : "border-[var(--color-accent)] bg-[var(--color-accent)] text-black"
            }`}
          >
            {running ? "Arrêter" : afterTake ? "Prise suivante" : "Démarrer"}
          </button>
        </div>
      </section>

      {inputMode === "clavier" && legendPads.length > 0 && (
        <section class="px-4 py-2 flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-[var(--color-border)] text-xs text-[var(--color-text-dim)]">
          {legendPads.map((entry) => (
            <span key={entry.key} class="inline-flex items-center gap-1.5">
              <span class="inline-flex items-center gap-1">
                {entry.codes.map((code) => (
                  <KeyCap key={code} label={keyLabels.get(code) ?? code} />
                ))}
              </span>
              {entry.label}
            </span>
          ))}
          <span>Maj = accent</span>
        </section>
      )}

      {stickingStrokes !== null && (
        <section class="px-4 py-2 space-y-1 border-t border-[var(--color-border)] bg-[var(--color-surface)]">
          <div class="flex flex-wrap items-center">
            {stickingStrokes.map((stroke, index) => (
              <span
                key={index}
                class={`inline-flex items-center justify-center min-w-[1.5rem] text-base ${
                  index > 0 && index % 4 === 0 ? "ml-4" : ""
                } ${stroke.accent ? "font-bold" : ""}`}
                style={{
                  color:
                    stroke.hand === "G" ? "var(--color-blue)" : "var(--color-text)",
                }}
              >
                {stroke.accent ? ">" : ""}
                {stroke.hand}
              </span>
            ))}
          </div>
          <p class="text-xs text-[var(--color-text-dim)]">
            D = main droite, G = main gauche, &gt; = accent
          </p>
        </section>
      )}

      {/* alphaTab dessine une partition sur fond clair */}
      <section class="overflow-auto bg-white text-black">
        <div class="relative">
          <div ref={host} />
          <div
            ref={cursorRef}
            aria-hidden="true"
            class="absolute left-0 top-0 z-10 w-[2px] pointer-events-none"
            style={{ display: "none", background: "var(--color-accent)", opacity: 0.7 }}
          />
        </div>
        {phase === "done" && result && !noHits && (
          <p class="px-4 pb-2 text-sm">
            <span class="font-bold">{MISS_MARK}</span> au-dessus et tête cerclée d'une croix
            (⊗) = note ratée au moins une fois. Tête pleine = note jouée (bleu foncé si dans
            le temps, orangé si limite).
          </p>
        )}
      </section>

      {/* Zone des résultats : hauteur minimale réservée pour éviter tout décalage. */}
      <section class="p-4 min-h-44 space-y-4 border-t border-[var(--color-border)] bg-[var(--color-surface)]">
        {running && (
          <>
          {feedbackKind === "blind" ? (
            <div class="space-y-1">
              <p class="text-lg font-bold">Prise en cours…</p>
              <p class="text-sm text-[var(--color-text-dim)]">
                Répétition <span class="font-bold text-[var(--color-text)]">{loopNum}</span> /{" "}
                {reps}
              </p>
            </div>
          ) : feedbackKind === "regularity" ? (
            <div class="space-y-3">
              <div class="flex items-center justify-between gap-6">
                <span class="text-sm text-[var(--color-text-dim)]">
                  Régularité (écart-type des 8 derniers coups)
                </span>
                <span
                  class="text-4xl font-bold tabular-nums"
                  style={{
                    color:
                      liveStdMs === null
                        ? "var(--color-text-dim)"
                        : regularityColor(liveStdMs),
                  }}
                >
                  {liveStdMs === null ? "—" : formatMs(liveStdMs)}
                </span>
              </div>
              <div class="relative h-8 rounded border border-[var(--color-border)] bg-[var(--color-bg)]">
                <div
                  class="absolute top-0 bottom-0 w-px bg-[var(--color-border)]"
                  style={{ left: `${(15 / REGULARITY_LIMIT_MS) * 100}%` }}
                />
                <div
                  class="absolute top-0 bottom-0 w-px bg-[var(--color-border)]"
                  style={{ left: `${(30 / REGULARITY_LIMIT_MS) * 100}%` }}
                />
                {liveStdMs !== null && (
                  <div
                    class="absolute left-0 top-1 bottom-1 rounded"
                    style={{
                      width: `${Math.min(1, liveStdMs / REGULARITY_LIMIT_MS) * 100}%`,
                      background: regularityColor(liveStdMs),
                    }}
                  />
                )}
              </div>
              <div class="text-sm text-[var(--color-text-dim)]">
                Répétition <span class="font-bold text-[var(--color-text)]">{loopNum}</span> /{" "}
                {reps}
              </div>
            </div>
          ) : (
            <div class="space-y-3">
              <div class="flex items-center gap-6">
                <div
                  class="text-4xl font-bold tabular-nums"
                  style={{ color: live ? live.color : "var(--color-text-dim)" }}
                >
                  {live ? live.label : "—"}
                </div>
                <div class="text-sm text-[var(--color-text-dim)]">
                  Répétition <span class="font-bold text-[var(--color-text)]">{loopNum}</span> /{" "}
                  {reps}
                </div>
              </div>
              <div class="relative h-8 rounded border border-[var(--color-border)] bg-[var(--color-bg)]">
                <div class="absolute left-1/2 top-0 bottom-0 w-px bg-[var(--color-border)]" />
                {live && live.deltaMs !== null && (
                  <div
                    class="absolute top-1 bottom-1 w-1.5 -translate-x-1/2 rounded"
                    style={{
                      left: `${((Math.max(-GAUGE_LIMIT_MS, Math.min(GAUGE_LIMIT_MS, live.deltaMs)) + GAUGE_LIMIT_MS) / (2 * GAUGE_LIMIT_MS)) * 100}%`,
                      background: live.color,
                    }}
                  />
                )}
                <span class="absolute left-1 top-1/2 -translate-y-1/2 text-[10px] text-[var(--color-text-dim)]">
                  -{GAUGE_LIMIT_MS} ms
                </span>
                <span class="absolute right-1 top-1/2 -translate-y-1/2 text-[10px] text-[var(--color-text-dim)]">
                  +{GAUGE_LIMIT_MS} ms
                </span>
              </div>
            </div>
          )}
          </>
        )}

        {phase === "done" && result && stats && timing && (
          noHits ? (
            <p class="text-sm text-[var(--color-text-dim)]">
              Aucun coup détecté : vérifie le Test de la batterie.
            </p>
          ) : (
            <div class="space-y-4">
              <div class="space-y-2">
                {decision !== null && (
                  <div class="flex flex-wrap items-center justify-between gap-3">
                    <p class="text-sm" style={{ color: decisionColor(decision) }}>
                      {decision.kind === "mastered" ? "Bravo ! " : ""}
                      {decision.reason.charAt(0).toUpperCase() + decision.reason.slice(1)}
                    </p>
                    <button
                      type="button"
                      disabled={lastTakeId === null || recording || coachBusy}
                      onClick={askCoach}
                      class="px-4 py-1.5 rounded border border-[var(--color-border)] text-sm disabled:opacity-50"
                    >
                      {coachBusy ? "Le coach réfléchit…" : "Conseil du coach"}
                    </button>
                  </div>
                )}
                {coachError !== null && (
                  <p class="text-sm text-[var(--color-red)]">{coachError}</p>
                )}
                {coachStep !== null && (
                  <div class="rounded border border-[var(--color-border)] px-4 py-3 text-sm space-y-2">
                    <p>{coachStep.message}</p>
                    {coachStep.action === "continue" && coachStep.bpm !== undefined && (
                      <button
                        type="button"
                        onClick={applyCoach}
                        class="px-3 py-1 rounded border border-[var(--color-border)] text-xs"
                      >
                        Appliquer
                      </button>
                    )}
                    {coachStep.action === "switch" && coachStep.exerciseId !== undefined && (
                      <a
                        href={hrefTo("#/exercice", { id: coachStep.exerciseId })}
                        class="block underline"
                      >
                        Passer à :{" "}
                        {byId.get(coachStep.exerciseId)?.title ?? coachStep.exerciseId}
                      </a>
                    )}
                    <label class="flex items-center gap-2 text-xs text-[var(--color-text-dim)]">
                      <input
                        type="checkbox"
                        checked={speak}
                        onChange={(e) => {
                          const checked = e.currentTarget.checked;
                          setSpeak(checked);
                          saveSpeakPref(checked);
                          if (checked) speakText(coachStep.message);
                        }}
                      />
                      <span>Lire les conseils à voix haute</span>
                    </label>
                  </div>
                )}
                {recording && (
                  <p class="text-xs text-[var(--color-text-dim)]">
                    Enregistrement de la prise…
                  </p>
                )}
                {takeError !== null && (
                  <p class="text-sm text-[var(--color-red)]">
                    Prise non enregistrée : {takeError}
                  </p>
                )}
              </div>

              <div class="flex flex-wrap items-center gap-x-8 gap-y-2">
                <div class="text-5xl font-bold tabular-nums">
                  {stats.score}
                  <span class="text-xl text-[var(--color-text-dim)]"> / 100</span>
                </div>
                <p class="text-sm">
                  {timingSentence(stats, timing)}. Régularité :{" "}
                  <span class="tabular-nums">{formatMs(stats.stdMs)}</span>.
                  {offWindowSentence(result, stats) !== null && (
                    <span class="block text-[var(--color-orange)]">{offWindowSentence(result, stats)}</span>
                  )}
                  {articulationSentence(result) !== null && (
                    <span class="block text-[var(--color-orange)]">{articulationSentence(result)}</span>
                  )}
                </p>
                <MissedNotesList result={result} />
              </div>

              <details class="text-sm">
                <summary class="cursor-pointer text-[var(--color-text-dim)]">Détail</summary>
                <div class="pt-3 space-y-4">
                  <div class="flex flex-wrap gap-x-4 gap-y-1">
                    {stats.hit > 0 && (
                      <span class="tabular-nums">
                        {stats.hit} / {stats.total} notes réussies
                      </span>
                    )}
                    {stats.perfect > 0 && (
                      <span class="tabular-nums">{stats.perfect} parfaites</span>
                    )}
                    {stats.good > 0 && (
                      <span class="tabular-nums">{stats.good} bonnes</span>
                    )}
                    {stats.ok > 0 && (
                      <span class="tabular-nums">{stats.ok} limites</span>
                    )}
                    {stats.miss > 0 && (
                      <span class="tabular-nums font-bold">
                        {MISS_MARK} {stats.miss} ratées
                        {stats.offWindow > 0 && (
                          <span class="text-[var(--color-text-dim)]">
                            {" "}dont {stats.offWindow} jouée{stats.offWindow > 1 ? "s" : ""} hors tolérance
                          </span>
                        )}
                      </span>
                    )}
                    {stats.extras > 0 && (
                      <span class="tabular-nums">
                        {stats.extras} coup{stats.extras > 1 ? "s" : ""} en trop
                      </span>
                    )}
                    {stats.articulationErrors > 0 && (
                      <span class="text-[var(--color-text-dim)] tabular-nums">
                        {stats.articulationErrors} erreur
                        {stats.articulationErrors > 1 ? "s" : ""} d'articulation
                      </span>
                    )}
                  </div>

                  <div class="flex flex-wrap gap-x-6 gap-y-1">
                    <span>
                      <span class="text-[var(--color-text-dim)]">Dérive</span>{" "}
                      <span class="font-bold tabular-nums">
                        {stats.driftMsPerBar === null
                          ? "—"
                          : `${stats.driftMsPerBar > 0 ? "+" : ""}${formatOneDecimal(stats.driftMsPerBar)} ms/mesure`}
                      </span>{" "}
                      <span class="text-[var(--color-text-dim)]">
                        ({driftLabel(timing.drift)})
                      </span>
                    </span>
                  </div>

                  {padRows.length > 0 && (
                    <div class="space-y-2">
                      <h3 class="font-bold">Par pad</h3>
                      <div class="overflow-x-auto">
                        <table class="text-sm border-collapse">
                          <thead>
                            <tr class="text-left text-[var(--color-text-dim)]">
                              <th class="pr-6 pb-1 font-normal">Pad</th>
                              <th class="pr-6 pb-1 font-normal">Réussite</th>
                              <th class="pr-6 pb-1 font-normal">Biais</th>
                              <th class="pr-6 pb-1 font-normal">Régularité</th>
                              <th class="pr-6 pb-1 font-normal">Vélocité moy.</th>
                              <th class="pr-6 pb-1 font-normal">CV vélocité</th>
                            </tr>
                          </thead>
                          <tbody>
                            {padRows.map(({ pad, s }) => (
                              <tr key={pad.id} class="border-t border-[var(--color-border)]">
                                <td class="pr-6 py-1">{pad.label}</td>
                                <td class="pr-6 py-1 tabular-nums">
                                  {s.hit} / {s.total}
                                  {s.total > 0 && (
                                    <span class="text-[var(--color-text-dim)]">
                                      {" "}
                                      ({Math.round((s.hit / s.total) * 100)} %)
                                    </span>
                                  )}
                                </td>
                                <td class="pr-6 py-1 tabular-nums">
                                  {formatSignedMs(s.meanOffsetMs)}
                                </td>
                                <td class="pr-6 py-1 tabular-nums">{formatMs(s.stdMs)}</td>
                                <td class="pr-6 py-1 tabular-nums">
                                  {s.meanVelocity === null ? "—" : Math.round(s.meanVelocity)}
                                </td>
                                <td class="pr-6 py-1 tabular-nums">
                                  {s.velocityCv === null
                                    ? "—"
                                    : `${Math.round(s.velocityCv * 100)} %`}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {sixteenthRows.length > 0 && (
                    <div class="space-y-2">
                      <h3 class="font-bold">Par position dans le temps</h3>
                      <div class="overflow-x-auto">
                        <table class="text-sm border-collapse">
                          <thead>
                            <tr class="text-left text-[var(--color-text-dim)]">
                              <th class="pr-6 pb-1 font-normal">Position</th>
                              <th class="pr-6 pb-1 font-normal">Coups</th>
                              <th class="pr-6 pb-1 font-normal">Biais</th>
                              <th class="pr-6 pb-1 font-normal">Régularité</th>
                            </tr>
                          </thead>
                          <tbody>
                            {sixteenthRows.map((s) => (
                              <tr key={s.sixteenth} class="border-t border-[var(--color-border)]">
                                <td class="pr-6 py-1 font-bold">
                                  {SIXTEENTH_LABELS[s.sixteenth] ?? s.sixteenth}
                                </td>
                                <td class="pr-6 py-1 tabular-nums">{s.count}</td>
                                <td class="pr-6 py-1 tabular-nums">
                                  {formatSignedMs(s.meanOffsetMs)}
                                </td>
                                <td class="pr-6 py-1 tabular-nums">{formatMs(s.stdMs)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              </details>
            </div>
          )
        )}
      </section>
    </div>
  );
}
