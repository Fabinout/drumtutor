/**
 * Écran « Exercice » : partition alphaTex jouée au métronome, coups captés par
 * Web MIDI ou au clavier, notation en direct (ou à l'aveugle) puis bilan détaillé
 * et coloration de la partition.
 */
import { useEffect, useRef, useState } from "preact/hooks";
import * as alphaTab from "@coderline/alphatab";
import {
  TD4_PADS,
  computeStats,
  describeTiming,
  exerciseTex,
  extractDrumNotes,
  feedbackModeFor,
  matchHits,
  padForInputNote,
  parseSticking,
  worstStatusByScoreNote,
  type Articulation,
  type Decision,
  type ExerciseProgress,
  type ExpectedNote,
  type FeedbackPhase,
  type MatchResult,
  type MetronomeConfig,
  type NextStep,
  type NoteStatus,
  type PadId,
  type PlayedHit,
  type StickingStroke,
  type TakeStats,
} from "@laurent/core";
import { ApiError, coachNext, getProgress, postTake } from "../api.ts";
import { useCatalog } from "../exercises/use-catalog.ts";
import { Metronome } from "../engine/metronome.ts";
import { midiHub } from "../engine/midi-hub.ts";
import { loadCalibration, type SavedCalibration } from "../engine/calibration-store.ts";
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

const PHASE_COLORS: Record<FeedbackPhase, string> = {
  discovery: "var(--color-blue)",
  consolidation: "var(--color-yellow)",
  validation: "var(--color-orange)",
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
  return "var(--color-orange)";
}

function stdOf(values: number[]): number {
  const mean = values.reduce((sum, v) => sum + v, 0) / values.length;
  const variance =
    values.reduce((sum, v) => sum + (v - mean) * (v - mean), 0) / values.length;
  return Math.sqrt(variance);
}

function decisionColor(kind: Decision["kind"]): string {
  switch (kind) {
    case "repeat":
      return "var(--color-text-dim)";
    case "nextPhase":
      return "var(--color-blue)";
    case "tempoUp":
      return "var(--color-green)";
    case "tempoDown":
      return "var(--color-orange)";
    case "mastered":
      return "var(--color-green)";
  }
}

/** Fenêtre (ms) au-delà de laquelle un coup est signalé « en trop ». */
const EXTRA_WINDOW_MS = 150;
/** Étendue de la jauge en direct, en ms de part et d'autre de 0. */
const GAUGE_LIMIT_MS = 70;

/** Couleurs des têtes de note selon le statut (identiques aux variables CSS). */
const STATUS_COLORS: Record<NoteStatus, [number, number, number]> = {
  perfect: [0x22, 0xc5, 0x5e],
  good: [0xea, 0xb3, 0x08],
  ok: [0xf9, 0x73, 0x16],
  miss: [0xef, 0x44, 0x44],
};

/** Raccourcis clavier pour tester sans batterie (vélocité 100). */
const KEY_HITS: Record<string, { pad: PadId; articulation: Articulation }> = {
  Space: { pad: "snare", articulation: "hit" },
  KeyJ: { pad: "snare", articulation: "hit" },
  KeyF: { pad: "kick", articulation: "hit" },
  KeyK: { pad: "hihat", articulation: "closed" },
  KeyL: { pad: "hihat", articulation: "open" },
  KeyC: { pad: "crash", articulation: "hit" },
  KeyR: { pad: "ride", articulation: "hit" },
};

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
  if (deltaAbs <= 70) return "var(--color-orange)";
  return "var(--color-red)";
}

function formatSignedMs(v: number | null): string {
  if (v === null) return "—";
  const rounded = Math.round(v);
  return `${rounded > 0 ? "+" : ""}${rounded} ms`;
}

function formatMs(v: number | null): string {
  if (v === null) return "—";
  return `${v.toFixed(1)} ms`;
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
  const idParam = params.get("id");
  const { exercises: catalog, byId } = useCatalog();
  const defaultExercise = byId.get(DEFAULT_EXERCISE_ID) ?? catalog[0]!;
  const requested = idParam === null ? undefined : byId.get(idParam);
  const initialExercise = requested ?? defaultExercise;
  const [exerciseId, setExerciseId] = useState(initialExercise.id);
  const [bpm, setBpm] = useState(initialExercise.tempo.start);
  const [reps, setReps] = useState(4);
  const [mode, setMode] = useState<FeedbackMode>("direct");
  const [phase, setPhase] = useState<Phase>("idle");
  const [live, setLive] = useState<LiveFeedback | null>(null);
  const [liveStdMs, setLiveStdMs] = useState<number | null>(null);
  const [feedbackKind, setFeedbackKind] = useState<LiveFeedbackKind>("full");
  const [loopNum, setLoopNum] = useState(1);
  const [result, setResult] = useState<MatchResult | null>(null);
  const [stats, setStats] = useState<TakeStats | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [midiError, setMidiError] = useState<string | null>(null);
  const [calibration, setCalibration] = useState<SavedCalibration | null>(() =>
    loadCalibration(),
  );
  const [progress, setProgress] = useState<ExerciseProgress | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [decision, setDecision] = useState<Decision | null>(null);
  const [takeError, setTakeError] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const [noHits, setNoHits] = useState(false);
  const [sessionTakes, setSessionTakes] = useState(0);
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
  const keyAbortRef = useRef<AbortController | null>(null);
  const finishTimerRef = useRef<number | null>(null);
  const loopTimerRef = useRef<number | null>(null);
  const sessionRef = useRef<Session | null>(null);
  const coloredNotesRef = useRef<alphaTab.model.Note[]>([]);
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
    coloredNotesRef.current = [];
    if (notes.length === 0) return;
    for (const note of notes) note.style = undefined;
    if (rerender) apiRef.current?.render();
  };

  /** Arrête le métronome et détache tous les écouteurs de la prise. */
  const cleanupPlayback = () => {
    unsubClickRef.current?.();
    unsubClickRef.current = null;
    unsubMidiRef.current?.();
    unsubMidiRef.current = null;
    keyAbortRef.current?.abort();
    keyAbortRef.current = null;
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
    for (const [id, status] of worst) {
      const parts = id.split(":");
      if (parts.length !== 3) continue;
      const barIndex = Number(parts[0]);
      const beatIndex = Number(parts[1]);
      const noteIndex = Number(parts[2]);
      const note = staff.bars[barIndex]?.voices[0]?.beats[beatIndex]?.notes[noteIndex];
      if (!note) continue;
      const [r, g, b] = STATUS_COLORS[status];
      const style = new alphaTab.model.NoteStyle();
      style.colors.set(
        alphaTab.model.NoteSubElement.StandardNotationNoteHead,
        new alphaTab.model.Color(r, g, b, 255),
      );
      note.style = style;
      colored.push(note);
    }
    coloredNotesRef.current = colored;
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
    setSessionTakes((n) => n + 1);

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

  const start = async (overrides?: { bpm?: number; mode?: FeedbackMode }) => {
    const api = apiRef.current;
    const score = api?.score;
    if (!api || !score) return;
    const takeBpm = overrides?.bpm ?? bpm;
    const takeMode = overrides?.mode ?? mode;
    if (overrides?.bpm !== undefined) setBpm(overrides.bpm);
    if (overrides?.mode !== undefined) setMode(overrides.mode);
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

    // Sinon la barre Espace (raccourci « coup ») activerait aussi le bouton qui a le focus.
    (document.activeElement as HTMLElement | null)?.blur();

    const calib = loadCalibration();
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
    metro.volume = 0.8;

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

    void midiHub.init().then(() => setMidiError(midiHub.error));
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

    const keyAbort = new AbortController();
    keyAbortRef.current = keyAbort;
    window.addEventListener(
      "keydown",
      (e) => {
        if (e.repeat) return;
        const mapped = KEY_HITS[e.code];
        if (!mapped) return;
        e.preventDefault();
        recordHit({
          timeMs: e.timeStamp,
          pad: mapped.pad,
          articulation: mapped.articulation,
          velocity: 100,
        });
      },
      { signal: keyAbort.signal },
    );

    const config: MetronomeConfig = {
      bpm: takeBpm,
      beatsPerBar: 4,
      subdivision: 1,
      countInBars: 1,
      playBars: 1,
      muteBars: 0,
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
    const nextBpm = progress?.currentBpm ?? bpm;
    const nextMode: FeedbackMode = progress ? feedbackModeFor(progress.phase) : mode;
    void start({ bpm: nextBpm, mode: nextMode });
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

  /** Applique le tempo et/ou le mode suggérés par le coach. */
  const applyCoach = () => {
    if (coachStep === null) return;
    if (coachStep.bpm !== undefined) setBpm(coachStep.bpm);
    if (coachStep.mode !== undefined) setMode(coachStep.mode);
  };

  // Création unique de l'API alphaTab (sans lecteur : le métronome joue le clic).
  useEffect(() => {
    if (!host.current) return;
    const a = new alphaTab.AlphaTabApi(host.current, {
      core: { fontDirectory: "/font/" },
      display: { staveProfile: "Score", scale: 1.2 },
      // Le tempo réel s'affiche dans l'écran (il change avec la progression) : on masque
      // l'indication de la partition, ainsi que la nuance, sans intérêt ici.
      notation: {
        elements: new Map([
          [alphaTab.NotationElement.EffectTempo, false],
          [alphaTab.NotationElement.EffectDynamics, false],
        ]),
      },
      player: { playerMode: "Disabled" },
    });
    apiRef.current = a;
    void midiHub.init().then(() => setMidiError(midiHub.error));
    return () => {
      clearNoteColors(false);
      a.destroy();
      apiRef.current = null;
    };
  }, []);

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
    setSessionTakes(0);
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
        setBpm(p.currentBpm);
        setMode(feedbackModeFor(p.phase));
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setProgress(null);
        setServerError(errorMessage(e));
        setBpm(current.tempo.start);
        setMode("direct");
      });
    return () => {
      cancelled = true;
    };
  }, [exerciseId]);

  // Un changement d'identifiant dans l'URL (hashchange) sélectionne l'exercice.
  useEffect(() => {
    if (idParam === null) return;
    const next = byId.get(idParam);
    if (!next || next.id === exerciseId) return;
    if (running) stop();
    setExerciseId(next.id);
    setBpm(next.tempo.start);
  }, [idParam, byId]);

  // Nettoyage complet au démontage.
  useEffect(() => {
    return () => {
      cleanupPlayback();
      keyAbortRef.current?.abort();
      sessionRef.current = null;
      metroRef.current = null;
      const ctx = ctxRef.current;
      ctxRef.current = null;
      if (ctx) void ctx.close().catch(() => {});
    };
  }, []);

  const onExerciseChange = (id: string) => {
    const next = byId.get(id);
    if (!next) return;
    setExerciseId(id);
    setBpm(next.tempo.start);
    history.replaceState(null, "", hrefTo("#/exercice", { id }));
  };

  const timing = stats ? describeTiming(stats) : null;
  const padRows = stats
    ? TD4_PADS.filter((p) => stats.perPad[p.id] !== undefined).map((p) => ({
        pad: p,
        s: stats.perPad[p.id]!,
      }))
    : [];
  const sixteenthRows = stats ? stats.perSixteenth.filter((s) => s.count > 0) : [];

  const phaseLabel = progress
    ? progress.mastered
      ? "Maîtrisé"
      : PHASE_LABELS[progress.phase]
    : null;
  const phaseColor = progress
    ? progress.mastered
      ? "var(--color-green)"
      : PHASE_COLORS[progress.phase]
    : null;
  let phaseExplanation: string | null = null;
  if (progress) {
    if (progress.mastered) {
      phaseExplanation = `Exercice maîtrisé (meilleur tempo : ${progress.bestBpm ?? progress.currentBpm} BPM). Tu peux continuer pour le plaisir ou monter au-delà.`;
    } else if (progress.phase === "discovery") {
      phaseExplanation = `Retour complet pendant le jeu. Objectif : ${exercise.pass.consecutive} prises ≥ ${exercise.pass.minScore} d'affilée.`;
    } else if (progress.phase === "consolidation") {
      phaseExplanation = `Retour simplifié : seule ta régularité s'affiche. Objectif : ${exercise.pass.consecutive} prises ≥ ${exercise.pass.minScore} d'affilée.`;
    } else {
      phaseExplanation = `Prise à l'aveugle : aucun retour pendant le jeu. Une prise ≥ ${exercise.pass.minScore} valide le tempo.`;
    }
  }
  const modeMismatch =
    progress !== null && mode !== feedbackModeFor(progress.phase);

  return (
    <div class="flex-1 min-h-0 overflow-auto">
      <section class="p-4 space-y-4 border-b border-[var(--color-border)]">
        <div class="flex flex-wrap items-end gap-4">
          <label class="space-y-1">
            <span class="block text-sm text-[var(--color-text-dim)]">Exercice</span>
            <select
              value={exerciseId}
              disabled={running}
              onChange={(e) => onExerciseChange(e.currentTarget.value)}
              class="rounded border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1 text-sm disabled:opacity-50"
            >
              {catalog.map((e) => (
                <option key={e.id} value={e.id}>
                  Niveau {e.level} · {e.title}
                </option>
              ))}
            </select>
          </label>

          <label class="space-y-1">
            <span class="block text-sm text-[var(--color-text-dim)]">
              Tempo : {bpm} BPM
            </span>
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

          <label class="space-y-1">
            <span class="block text-sm text-[var(--color-text-dim)]">Répétitions</span>
            <select
              value={reps}
              disabled={running}
              onChange={(e) => setReps(Number(e.currentTarget.value))}
              class="rounded border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1 text-sm disabled:opacity-50"
            >
              {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>

          <div class="space-y-1">
            <span class="block text-sm text-[var(--color-text-dim)]">Mode de retour</span>
            <div class="flex gap-1">
              {(
                [
                  ["direct", "Direct"],
                  ["blind", "À l'aveugle"],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  disabled={running}
                  onClick={() => setMode(value)}
                  class={`px-3 py-1 rounded text-sm border ${mode === value ? "bg-[var(--color-accent)] text-black border-[var(--color-accent)] font-bold" : "border-[var(--color-border)] text-[var(--color-text-dim)]"} disabled:opacity-50`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            onClick={() => (running ? stop() : void start())}
            class={`px-5 py-2 rounded font-bold ${running ? "bg-[var(--color-red)] text-white" : "bg-[var(--color-accent)] text-black"}`}
          >
            {running ? "Arrêter" : "Démarrer"}
          </button>
        </div>

        <div class="space-y-1">
          <h2 class="font-bold">
            <span class="text-[var(--color-text-dim)] text-sm mr-2">
              Niveau {exercise.level}
            </span>
            {exercise.title}
          </h2>
          <p class="text-sm text-[var(--color-text-dim)]">{exercise.focus}</p>
          {progress && phaseLabel !== null && phaseColor !== null && (
            <div class="space-y-1 pt-1">
              <div class="flex flex-wrap items-center gap-2">
                <span
                  class="rounded border px-2 py-0.5 text-xs font-bold whitespace-nowrap"
                  style={{
                    color: phaseColor,
                    borderColor: phaseColor,
                    backgroundColor: `color-mix(in srgb, ${phaseColor} 15%, transparent)`,
                  }}
                >
                  {phaseLabel}
                </span>
                {phaseExplanation !== null && (
                  <span class="text-sm">{phaseExplanation}</span>
                )}
              </div>
              <p class="text-xs text-[var(--color-text-dim)]">
                Tempo de travail : {progress.currentBpm} BPM · meilleur validé :{" "}
                {progress.bestBpm === null ? "—" : `${progress.bestBpm} BPM`} · cible :{" "}
                {exercise.tempo.target} BPM · Prises : {progress.takes}
              </p>
              {modeMismatch && (
                <p class="text-xs text-[var(--color-orange)]">
                  Ce mode ne compte pas pour la progression (phase : {phaseLabel}).
                </p>
              )}
            </div>
          )}
          {serverError !== null && (
            <p class="rounded border border-[var(--color-orange)] bg-[var(--color-surface)] px-3 py-2 text-sm text-[var(--color-orange)]">
              {serverError}
            </p>
          )}
          <p class="text-xs">
            <a href="#/historique" class="underline text-[var(--color-text-dim)]">
              Voir l'historique de cet exercice
            </a>
          </p>
        </div>

        <p class="text-xs">
          {calibration ? (
            <span class="text-[var(--color-text-dim)]">
              Calibration utilisée : {Math.round(calibration.offsetMs)} ms ·{" "}
              <a href="#/calibration" class="underline">
                modifier
              </a>
            </span>
          ) : (
            <span class="text-[var(--color-orange)]">
              Calibration : non calibré, 0 ms ·{" "}
              <a href="#/calibration" class="underline">
                calibrer
              </a>
            </span>
          )}
        </p>

        {midiError && (
          <p class="text-xs text-[var(--color-orange)]">
            MIDI indisponible ({midiError}) : les raccourcis clavier (Espace/J = caisse claire, F =
            grosse caisse, K/L = charleston, C = crash, R = ride) permettent de jouer.
          </p>
        )}

        {error && <p class="text-sm text-[var(--color-red)]">{error}</p>}
      </section>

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
                    stroke.hand === "G" ? "var(--color-blue)" : "var(--color-orange)",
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
        <div ref={host} />
      </section>

      {running && (
        <section class="p-4 space-y-4 border-t border-[var(--color-border)] bg-[var(--color-surface)]">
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
                  {liveStdMs === null ? "—" : `${liveStdMs.toFixed(1)} ms`}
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
        </section>
      )}

      {phase === "done" && result && stats && timing && (
        <section class="p-4 space-y-6 border-t border-[var(--color-border)] bg-[var(--color-surface)]">
          {noHits ? (
            <p class="text-sm text-[var(--color-orange)]">
              Aucun coup détecté : vérifie le Moniteur MIDI.
            </p>
          ) : (
            <>
              <div class="space-y-2">
                {decision !== null && (
                  <div
                    class="rounded border px-4 py-3 flex flex-wrap items-center justify-between gap-3"
                    style={{
                      borderColor: decisionColor(decision.kind),
                      backgroundColor: `color-mix(in srgb, ${decisionColor(decision.kind)} 15%, transparent)`,
                    }}
                  >
                    <div class="text-sm">
                      {decision.kind === "mastered" && (
                        <span
                          class="font-bold"
                          style={{ color: decisionColor(decision.kind) }}
                        >
                          Bravo !{" "}
                        </span>
                      )}
                      <span
                        style={{
                          color:
                            decision.kind === "repeat"
                              ? "var(--color-text)"
                              : decisionColor(decision.kind),
                        }}
                      >
                        {decision.reason.charAt(0).toUpperCase() + decision.reason.slice(1)}
                      </span>
                    </div>
                    <div class="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={lastTakeId === null || recording || coachBusy}
                        onClick={askCoach}
                        class="px-4 py-1.5 rounded border border-[var(--color-border)] text-sm disabled:opacity-50"
                      >
                        {coachBusy ? "Le coach réfléchit…" : "Conseil du coach"}
                      </button>
                      <button
                        type="button"
                        onClick={nextTake}
                        class="px-4 py-1.5 rounded bg-[var(--color-accent)] text-black text-sm font-bold"
                      >
                        Prise suivante
                      </button>
                    </div>
                  </div>
                )}
                {coachError !== null && (
                  <p class="rounded border border-[var(--color-orange)] px-4 py-3 text-sm text-[var(--color-orange)]">
                    {coachError}
                  </p>
                )}
                {coachStep !== null && (
                  <div class="rounded border border-[var(--color-border)] px-4 py-3 text-sm space-y-2">
                    <p>{coachStep.message}</p>
                    {coachStep.action === "continue" &&
                      (coachStep.bpm !== undefined || coachStep.mode !== undefined) && (
                        <button
                          type="button"
                          onClick={applyCoach}
                          class="px-3 py-1 rounded bg-[var(--color-accent)] text-black text-xs font-bold"
                        >
                          Appliquer
                        </button>
                      )}
                    {coachStep.action === "switch" && coachStep.exerciseId !== undefined && (
                      <a
                        href={hrefTo("#/exercice", { id: coachStep.exerciseId })}
                        class="block underline text-[var(--color-accent)]"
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
                  <p class="rounded border border-[var(--color-orange)] px-4 py-3 text-sm text-[var(--color-orange)]">
                    Prise non enregistrée : {takeError}
                  </p>
                )}
                <p class="text-xs text-[var(--color-text-dim)]">
                  Prises de la séance : {sessionTakes}
                </p>
              </div>

              <div class="flex flex-wrap items-end gap-8">
            <div>
              <div class="text-[var(--color-text-dim)] text-sm">Score</div>
              <div class="text-5xl font-bold">
                {stats.score}
                <span class="text-xl text-[var(--color-text-dim)]"> / 100</span>
              </div>
            </div>
            <div>
              <div class="text-[var(--color-text-dim)] text-sm">Notes réussies</div>
              <div class="text-2xl font-bold">
                {stats.hit} / {stats.total}
              </div>
            </div>
            <div>
              <div class="text-[var(--color-text-dim)] text-sm">Détail</div>
              <div class="text-sm">
                <span style={{ color: "#22c55e" }}>{stats.perfect} parfaites</span> ·{" "}
                <span style={{ color: "#eab308" }}>{stats.good} bonnes</span> ·{" "}
                <span style={{ color: "#f97316" }}>{stats.ok} limites</span> ·{" "}
                <span style={{ color: "#ef4444" }}>{stats.miss} ratées</span>
              </div>
              <div class="text-sm text-[var(--color-text-dim)]">
                {stats.extras} coup{stats.extras > 1 ? "s" : ""} en trop
              </div>
              {stats.articulationErrors > 0 && (
                <div class="text-sm" style={{ color: "#f97316" }}>
                  {stats.articulationErrors} erreur{stats.articulationErrors > 1 ? "s" : ""} d'articulation
                  (charleston ouverte/fermée, cercle, cloche)
                </div>
              )}
            </div>
          </div>

          <div class="grid gap-4 sm:grid-cols-3 text-sm">
            <div>
              <div class="text-[var(--color-text-dim)]">Biais moyen</div>
              <div class="text-xl font-bold">
                {formatSignedMs(stats.meanOffsetMs)}{" "}
                <span class="text-base text-[var(--color-text-dim)]">
                  ({biasLabel(timing.bias)})
                </span>
              </div>
            </div>
            <div>
              <div class="text-[var(--color-text-dim)]">Régularité</div>
              <div class="text-xl font-bold">{formatMs(stats.stdMs)}</div>
            </div>
            <div>
              <div class="text-[var(--color-text-dim)]">Dérive</div>
              <div class="text-xl font-bold">
                {stats.driftMsPerBar === null
                  ? "—"
                  : `${stats.driftMsPerBar > 0 ? "+" : ""}${stats.driftMsPerBar.toFixed(1)} ms/mesure`}{" "}
                <span class="text-base text-[var(--color-text-dim)]">
                  ({driftLabel(timing.drift)})
                </span>
              </div>
            </div>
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
                        <td class="pr-6 py-1 tabular-nums">{formatSignedMs(s.meanOffsetMs)}</td>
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
                        <td class="pr-6 py-1 tabular-nums">{formatSignedMs(s.meanOffsetMs)}</td>
                        <td class="pr-6 py-1 tabular-nums">{formatMs(s.stdMs)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
            </>
          )}
        </section>
      )}
    </div>
  );
}
