/**
 * Rapport de fin de séance : blocs joués et temps passé, prises par exercice
 * (tempos, scores, régularité, placement), tempo de reprise et pistes pour
 * préparer la séance suivante. Tout est calculé à partir des prises
 * enregistrées pendant la séance et de la progression à la fin.
 */
import type { Exercise } from "./exercise.ts";
import type { PracticeBlock } from "./practice-session.ts";
import type { ExerciseProgress, FeedbackPhase, TakeRecord } from "./progression.ts";

export interface BlockTiming {
  blockIndex: number;
  startedAt: number;
  endedAt: number;
}

export interface ReportBlock {
  label: string;
  plannedMinutes: number;
  /** Minutes réellement passées (arrondies à la demi-minute). */
  actualMinutes: number;
  /** Bloc joué : assez de temps passé dessus, ou au moins une prise de son exercice. */
  played: boolean;
  /** Exercice ou morceau prévu. */
  content: string;
}

export interface ReportExercise {
  exerciseId: string;
  title: string;
  /** Bloc de la séance qui proposait cet exercice (null si joué hors programme). */
  blockLabel: string | null;
  takes: number;
  bpmMin: number | null;
  bpmMax: number | null;
  bestScore: number | null;
  meanScore: number | null;
  lastScore: number | null;
  /** Régularité moyenne (écart type, ms). */
  meanStdMs: number | null;
  /** Placement moyen (négatif = en avance). */
  meanOffsetMs: number | null;
  /** Tempo de travail au début de la séance. */
  startBpm: number | null;
  /** Tempo de travail pour la prochaine fois. */
  nextBpm: number | null;
  targetBpm: number | null;
  phase: FeedbackPhase | null;
  mastered: boolean;
  /** Conseil pour la prochaine séance. */
  advice: string;
}

export interface SessionReport {
  /** Identifiant : date ISO du début de séance. */
  id: string;
  startedIso: string;
  endedIso: string;
  /** false si la séance a été arrêtée avant le dernier bloc. */
  completed: boolean;
  plannedMinutes: number;
  actualMinutes: number;
  totalTakes: number;
  blocks: ReportBlock[];
  exercises: ReportExercise[];
  /** Pistes pour la séance suivante, par ordre d'importance. */
  nextSession: string[];
}

export interface SessionReportInput {
  blocks: PracticeBlock[];
  timings: BlockTiming[];
  startedIso: string;
  endedIso: string;
  completed: boolean;
  /** Toutes les prises récentes : seules celles de la séance sont retenues. */
  takes: TakeRecord[];
  exercises: Exercise[];
  /** Tempo de travail par exercice au démarrage de la séance. */
  startBpmById: Record<string, number>;
  /** Progression à la fin de la séance. */
  progressById: Record<string, ExerciseProgress>;
  songLabel?: string;
}

/** Écart de placement (ms) au-delà duquel on signale « tu pousses / tu traînes ». */
const OFFSET_ALERT_MS = 10;
/** Régularité (ms) au-delà de laquelle on conseille de rester au même tempo. */
const STD_ALERT_MS = 25;
/** Durée minimale (ms) passée sur un bloc pour le compter comme joué. */
const MIN_BLOCK_MS = 20_000;

function mean(values: number[]): number | null {
  return values.length === 0 ? null : values.reduce((s, v) => s + v, 0) / values.length;
}

function roundHalf(minutes: number): number {
  return Math.round(minutes * 2) / 2;
}

function round(value: number | null): number | null {
  return value === null ? null : Math.round(value);
}

function blockContent(block: PracticeBlock, byId: Map<string, Exercise>, songLabel?: string): string {
  if (block.kind === "song") return block.song ? `${block.song.title} (${block.song.artist})` : (songLabel ?? "morceau au choix");
  return block.exerciseId ? (byId.get(block.exerciseId)?.title ?? block.exerciseId) : "aucun exercice";
}

function adviceFor(line: Omit<ReportExercise, "advice">, passScore: number): string {
  if (line.takes === 0) return "Pas de prise enregistrée : à reprendre en premier la prochaine fois.";
  const next = line.nextBpm !== null ? `${line.nextBpm} BPM` : "le même tempo";
  if (line.mastered) return `Maîtrisé (objectif ${line.targetBpm} BPM atteint) : garde-le en entretien et passe au suivant.`;
  const parts: string[] = [];
  if (line.meanOffsetMs !== null && line.meanOffsetMs < -OFFSET_ALERT_MS) {
    parts.push(`tu pousses (${Math.round(-line.meanOffsetMs)} ms en avance) : pose les coups au fond du clic`);
  } else if (line.meanOffsetMs !== null && line.meanOffsetMs > OFFSET_ALERT_MS) {
    parts.push(`tu traînes (${Math.round(line.meanOffsetMs)} ms en retard) : anticipe légèrement`);
  }
  if (line.meanStdMs !== null && line.meanStdMs > STD_ALERT_MS) {
    parts.push("régularité encore irrégulière, privilégie la stabilité à la vitesse");
  }
  const raised = line.nextBpm !== null && line.startBpm !== null && line.nextBpm > line.startBpm;
  const lowered = line.nextBpm !== null && line.startBpm !== null && line.nextBpm < line.startBpm;
  let head: string;
  if (raised) head = `Tempo monté à ${next} : repars de là.`;
  else if (lowered) head = `Tempo redescendu à ${next} pour consolider.`;
  else if ((line.bestScore ?? 0) >= passScore) head = `Bon niveau à ${next} : encore une prise réussie pour monter.`;
  else head = `Reste à ${next} jusqu'à dépasser ${passScore}/100.`;
  return parts.length === 0 ? head : `${head} Point d'attention : ${parts.join(" ; ")}.`;
}

export function buildSessionReport(input: SessionReportInput): SessionReport {
  const byId = new Map(input.exercises.map((e) => [e.id, e]));
  const startMs = Date.parse(input.startedIso);
  const endMs = Date.parse(input.endedIso);
  const takes = input.takes
    .filter((t) => {
      const ms = Date.parse(t.dateIso);
      return ms >= startMs && ms <= endMs + 60_000;
    })
    .sort((a, b) => a.dateIso.localeCompare(b.dateIso));

  const msByBlock = new Map<number, number>();
  for (const t of input.timings) {
    msByBlock.set(t.blockIndex, (msByBlock.get(t.blockIndex) ?? 0) + Math.max(0, t.endedAt - t.startedAt));
  }
  const blocks: ReportBlock[] = input.blocks.map((block, index) => {
    const ms = msByBlock.get(index) ?? 0;
    const hasTakes = block.exerciseId !== undefined && takes.some((t) => t.exerciseId === block.exerciseId);
    return {
      label: block.label,
      plannedMinutes: block.minutes,
      actualMinutes: roundHalf(ms / 60_000),
      played: ms >= MIN_BLOCK_MS || hasTakes,
      content: blockContent(block, byId, input.songLabel),
    };
  });

  // Exercices : ceux du programme (dans l'ordre), puis ceux joués hors programme.
  const order: { id: string; blockLabel: string | null }[] = [];
  for (const block of input.blocks) {
    if (block.exerciseId && !order.some((o) => o.id === block.exerciseId)) {
      order.push({ id: block.exerciseId, blockLabel: block.label });
    }
  }
  for (const t of takes) {
    if (!order.some((o) => o.id === t.exerciseId)) order.push({ id: t.exerciseId, blockLabel: null });
  }

  const exercises: ReportExercise[] = order.map(({ id, blockLabel }) => {
    const own = takes.filter((t) => t.exerciseId === id);
    const exercise = byId.get(id);
    const progress = input.progressById[id];
    const bpms = own.map((t) => t.bpm);
    const scores = own.map((t) => t.score);
    const line: Omit<ReportExercise, "advice"> = {
      exerciseId: id,
      title: exercise?.title ?? id,
      blockLabel,
      takes: own.length,
      bpmMin: bpms.length ? Math.min(...bpms) : null,
      bpmMax: bpms.length ? Math.max(...bpms) : null,
      bestScore: scores.length ? Math.max(...scores) : null,
      meanScore: round(mean(scores)),
      lastScore: scores.length ? scores[scores.length - 1] : null,
      meanStdMs: round(mean(own.flatMap((t) => (t.stdMs === null ? [] : [t.stdMs])))),
      meanOffsetMs: round(mean(own.flatMap((t) => (t.meanOffsetMs === null ? [] : [t.meanOffsetMs])))),
      startBpm: input.startBpmById[id] ?? exercise?.tempo.start ?? null,
      nextBpm: progress?.currentBpm ?? input.startBpmById[id] ?? exercise?.tempo.start ?? null,
      targetBpm: exercise?.tempo.target ?? null,
      phase: progress?.phase ?? null,
      mastered: progress?.mastered ?? false,
    };
    return { ...line, advice: adviceFor(line, exercise?.pass.minScore ?? 85) };
  });

  const actualMs = [...msByBlock.values()].reduce((s, v) => s + v, 0);
  return {
    id: input.startedIso,
    startedIso: input.startedIso,
    endedIso: input.endedIso,
    completed: input.completed,
    plannedMinutes: input.blocks.reduce((s, b) => s + b.minutes, 0),
    actualMinutes: roundHalf(actualMs / 60_000),
    totalTakes: takes.length,
    blocks,
    exercises,
    nextSession: nextSessionTips(blocks, exercises),
  };
}

function nextSessionTips(blocks: ReportBlock[], exercises: ReportExercise[]): string[] {
  const tips: string[] = [];
  const notPlayed = exercises.filter((e) => e.takes === 0 && e.blockLabel !== null);
  for (const e of notPlayed) tips.push(`Reprendre « ${e.title} » (${e.blockLabel}), pas joué cette fois, à ${e.nextBpm ?? "?"} BPM.`);

  const played = exercises.filter((e) => e.takes > 0 && !e.mastered);
  const weakest = [...played].sort((a, b) => (a.meanScore ?? 0) - (b.meanScore ?? 0))[0];
  if (weakest && (weakest.meanScore ?? 0) < 85) {
    tips.push(`Priorité : « ${weakest.title} » (moyenne ${weakest.meanScore}/100), à ${weakest.nextBpm ?? "?"} BPM sans chercher la vitesse.`);
  }
  for (const e of played) {
    if (e !== weakest && e.nextBpm !== null && e.startBpm !== null && e.nextBpm > e.startBpm) {
      tips.push(`« ${e.title} » : repartir à ${e.nextBpm} BPM (contre ${e.startBpm} aujourd'hui).`);
    }
  }
  const pushing = played.filter((e) => (e.meanOffsetMs ?? 0) < -OFFSET_ALERT_MS).length;
  const dragging = played.filter((e) => (e.meanOffsetMs ?? 0) > OFFSET_ALERT_MS).length;
  if (pushing >= 2) tips.push("Tendance générale à pousser : commence par 2 minutes de noires seules au clic, très posées.");
  if (dragging >= 2) tips.push("Tendance générale à traîner : travaille avec le clic plus fort pour rester devant.");

  const song = blocks.find((b, i) => i === blocks.length - 1 && b.label === "Répertoire");
  if (song && !song.played) tips.push("Le répertoire a sauté : garde ses minutes la prochaine fois, c'est ce qui sert en répétition.");
  const skipped = blocks.filter((b) => !b.played && b.label !== "Répertoire");
  if (skipped.length > 0) tips.push(`Blocs non faits : ${skipped.map((b) => b.label.toLowerCase()).join(", ")}.`);
  if (tips.length === 0) tips.push("Tout est en place : même programme, les tempos montent tout seuls.");
  return tips;
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} à ${pad(d.getHours())}h${pad(d.getMinutes())}`;
}

/** « non fait », « moins d'1 min » ou « 4.5 min ». */
export function blockDuration(b: ReportBlock): string {
  if (!b.played) return "non fait";
  return b.actualMinutes < 1 ? "moins d'1 min" : `${b.actualMinutes} min`;
}

/** Rapport en texte brut (copier-coller, fichier, message au prof). */
export function sessionReportToText(report: SessionReport): string {
  const lines: string[] = [];
  lines.push(`Séance du ${formatDate(report.startedIso)}${report.completed ? "" : " (interrompue)"}`);
  lines.push(`Durée : ${report.actualMinutes} min sur ${report.plannedMinutes} prévues · ${report.totalTakes} prise${report.totalTakes > 1 ? "s" : ""}`);
  lines.push("");
  lines.push("Blocs");
  for (const b of report.blocks) {
    lines.push(`- ${b.label} : ${b.content} · ${blockDuration(b)} / ${b.plannedMinutes} min`);
  }
  lines.push("");
  lines.push("Exercices");
  for (const e of report.exercises) {
    lines.push(`- ${e.title}${e.blockLabel ? ` (${e.blockLabel})` : " (hors programme)"}`);
    if (e.takes > 0) {
      const bpm = e.bpmMin === e.bpmMax ? `${e.bpmMin} BPM` : `${e.bpmMin} à ${e.bpmMax} BPM`;
      lines.push(`  ${e.takes} prise${e.takes > 1 ? "s" : ""} à ${bpm} · meilleur ${e.bestScore}/100, moyenne ${e.meanScore}/100`);
      const details: string[] = [];
      if (e.meanStdMs !== null) details.push(`régularité ${e.meanStdMs} ms`);
      if (e.meanOffsetMs !== null) details.push(`placement ${e.meanOffsetMs > 0 ? "+" : ""}${e.meanOffsetMs} ms`);
      if (details.length) lines.push(`  ${details.join(" · ")}`);
    }
    lines.push(`  Tempo : ${e.startBpm ?? "?"} → ${e.nextBpm ?? "?"} BPM (objectif ${e.targetBpm ?? "?"})`);
    lines.push(`  ${e.advice}`);
  }
  lines.push("");
  lines.push("Pour la prochaine séance");
  for (const tip of report.nextSession) lines.push(`- ${tip}`);
  return lines.join("\n");
}
