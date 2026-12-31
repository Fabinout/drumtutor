/**
 * Séance du jour « format court » (15 ou 20 minutes), pensée pour un créneau
 * court du soir : échauffement, groove, breaks, répertoire. Les exercices sont
 * choisis selon la progression (on reprend ce qui est en cours, on alterne,
 * puis on découvre la suite) et le travail du groove change chaque jour :
 * clic régulier, clic qui disparaît, puis dynamique fort/doux.
 */
import type { Exercise, ExerciseCategory } from "./exercise.ts";
import type { ExerciseProgress } from "./progression.ts";

export type PracticeBlockKind = "calibration" | "warmup" | "groove" | "fill" | "song";

/** Façon de travailler le groove ce jour-là. */
export type GrooveVariant = "regulier" | "clic-intermittent" | "dynamique";

export interface PracticeSong {
  path: string;
  title: string;
  artist: string;
}

export interface PracticeBlock {
  kind: PracticeBlockKind;
  /** Nom du bloc (« Échauffement »…). */
  label: string;
  minutes: number;
  /** Consigne du bloc, en français. */
  goal: string;
  exerciseId?: string;
  variant?: GrooveVariant;
  /** Morceau à travailler (bloc répertoire), absent si aucun morceau récent. */
  song?: PracticeSong;
  /** Tempo imposé (programme prévu) ; sinon tempo de travail de la progression. */
  bpm?: number;
  /** Astuce concrète pour réussir le bloc (programme prévu). */
  tip?: string;
}

export interface PracticeSession {
  minutes: number;
  blocks: PracticeBlock[];
}

export const PRACTICE_DURATIONS = [15, 20] as const;
export type PracticeDuration = (typeof PRACTICE_DURATIONS)[number];

/** Minutes par bloc : échauffement, groove, breaks, répertoire. */
const SPLIT: Record<PracticeDuration, [number, number, number, number]> = {
  15: [2, 5, 4, 4],
  20: [3, 7, 5, 5],
};

const VARIANTS: readonly GrooveVariant[] = ["regulier", "clic-intermittent", "dynamique"];

const VARIANT_GOALS: Record<GrooveVariant, string> = {
  regulier:
    "Un seul rythme au clic. Chaque coup de caisse claire au même volume, grosse caisse et charleston parfaitement ensemble.",
  "clic-intermittent":
    "Le clic se tait une mesure sur quatre : garde le tempo dans la tête et retombe pile quand il revient.",
  dynamique:
    "Même groove, même tempo : une répétition très fort (refrain), la suivante très doux (couplet). La vitesse ne doit pas bouger.",
};

/** Numéro du jour (jours depuis l'époque, heure locale ignorée) pour faire tourner les variantes. */
export function dayNumber(date: Date): number {
  return Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000);
}

/**
 * Choisit l'exercice du bloc parmi les candidats :
 * 1. en cours et pas encore maîtrisé, le moins récemment travaillé ;
 * 2. sinon jamais commencé, le plus facile ;
 * 3. sinon (tout est maîtrisé) le moins récemment travaillé, pour entretenir.
 */
export function pickExercise(
  candidates: readonly Exercise[],
  progressById: Readonly<Record<string, ExerciseProgress | undefined>>,
): Exercise | undefined {
  const lastTime = (ex: Exercise): number => {
    const t = Date.parse(progressById[ex.id]?.lastDateIso ?? "");
    return Number.isNaN(t) ? 0 : t;
  };
  const byLevel = (a: Exercise, b: Exercise) => a.level - b.level || a.id.localeCompare(b.id);
  const byOldest = (a: Exercise, b: Exercise) => lastTime(a) - lastTime(b) || byLevel(a, b);

  const inProgress = candidates.filter((ex) => {
    const p = progressById[ex.id];
    return p !== undefined && p.takes > 0 && !p.mastered;
  });
  if (inProgress.length > 0) return [...inProgress].sort(byOldest)[0];

  const fresh = candidates.filter((ex) => (progressById[ex.id]?.takes ?? 0) === 0);
  if (fresh.length > 0) return [...fresh].sort(byLevel)[0];

  return [...candidates].sort(byOldest)[0];
}

function ofCategory(exercises: readonly Exercise[], category: ExerciseCategory, maxLevel = 5): Exercise[] {
  return exercises.filter((ex) => ex.category === category && ex.level <= maxLevel);
}

export interface PracticeSessionInput {
  exercises: readonly Exercise[];
  progressById: Readonly<Record<string, ExerciseProgress | undefined>>;
  minutes: PracticeDuration;
  date: Date;
  /** Morceaux ouverts récemment, le plus récent d'abord. */
  recentSongs?: readonly PracticeSong[];
}

/** Construit la séance du jour. */
export function buildPracticeSession(input: PracticeSessionInput): PracticeSession {
  const { exercises, progressById, minutes, date } = input;
  const [warmupMin, grooveMin, fillMin, songMin] = SPLIT[minutes];
  const variant = VARIANTS[dayNumber(date) % VARIANTS.length];
  const blocks: PracticeBlock[] = [];

  // Échauffement : rudiments simples (coups simples, doubles, paradiddle), lentement.
  const warmup = pickExercise(ofCategory(exercises, "rudiment", 3), progressById);
  blocks.push({
    kind: "warmup",
    label: "Échauffement",
    minutes: warmupMin,
    goal: "Lentement, juste pour délier les poignets. Des coups réguliers, sans forcer.",
    exerciseId: warmup?.id,
  });

  const groove = pickExercise(ofCategory(exercises, "groove"), progressById);
  blocks.push({
    kind: "groove",
    label: "Groove",
    minutes: grooveMin,
    goal: VARIANT_GOALS[variant],
    exerciseId: groove?.id,
    variant,
  });

  const fill = pickExercise(ofCategory(exercises, "fill"), progressById);
  blocks.push({
    kind: "fill",
    label: "Transitions et breaks",
    minutes: fillMin,
    goal: "Trois mesures de groove, une mesure de break, et retombe pile sur le 1 sans accélérer ni ralentir.",
    exerciseId: fill?.id,
  });

  const song = input.recentSongs?.[0];
  blocks.push({
    kind: "song",
    label: "Répertoire",
    minutes: songMin,
    goal: song
      ? "Joue le morceau en entier, ou boucle le passage qui coince. Soigne la fin : un arrêt net, tous ensemble."
      : "Choisis un morceau du groupe et joue-le en entier, ou boucle le passage qui coince.",
    song,
  });

  return { minutes, blocks };
}

/** Programme de séance préparé à l'avance (par le prof, le coach ou à la main). */
export interface PlannedPractice {
  title: string;
  /** Remarques générales à garder en tête pendant la séance. */
  notes: string[];
  session: PracticeSession;
  createdIso: string;
  /** Date de démarrage : un programme déjà lancé n'est plus proposé. */
  usedIso: string | null;
}

const BLOCK_KINDS: readonly PracticeBlockKind[] = ["calibration", "warmup", "groove", "fill", "song"];

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/**
 * Vérifie un programme prévu reçu en JSON. Les exercices inconnus sont
 * refusés (liste `knownExerciseIds`).
 */
export function parsePlannedPractice(
  json: unknown,
  knownExerciseIds: ReadonlySet<string>,
): { ok: true; value: PlannedPractice } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  if (!isRecord(json)) return { ok: false, errors: ["programme : objet attendu"] };
  const title = typeof json.title === "string" && json.title.trim() !== "" ? json.title.trim() : null;
  if (!title) errors.push("title : texte attendu");
  const notes = Array.isArray(json.notes) ? json.notes.filter((n): n is string => typeof n === "string") : [];
  const rawBlocks = isRecord(json.session) && Array.isArray(json.session.blocks) ? json.session.blocks : null;
  if (!rawBlocks || rawBlocks.length === 0) errors.push("session.blocks : liste non vide attendue");
  const blocks: PracticeBlock[] = [];
  (rawBlocks ?? []).forEach((raw: unknown, i: number) => {
    const where = `session.blocks[${i}]`;
    if (!isRecord(raw)) {
      errors.push(`${where} : objet attendu`);
      return;
    }
    const kind = raw.kind as PracticeBlockKind;
    if (!BLOCK_KINDS.includes(kind)) errors.push(`${where}.kind inconnu`);
    if (typeof raw.label !== "string" || raw.label === "") errors.push(`${where}.label : texte attendu`);
    if (typeof raw.goal !== "string") errors.push(`${where}.goal : texte attendu`);
    if (typeof raw.minutes !== "number" || raw.minutes <= 0 || raw.minutes > 60) errors.push(`${where}.minutes : 1 à 60`);
    if (raw.exerciseId !== undefined && (typeof raw.exerciseId !== "string" || !knownExerciseIds.has(raw.exerciseId))) {
      errors.push(`${where}.exerciseId inconnu : ${String(raw.exerciseId)}`);
    }
    if ((kind === "warmup" || kind === "groove" || kind === "fill") && raw.exerciseId === undefined) {
      errors.push(`${where} : exerciseId requis`);
    }
    if (raw.bpm !== undefined && (typeof raw.bpm !== "number" || raw.bpm < 20 || raw.bpm > 300)) {
      errors.push(`${where}.bpm : 20 à 300`);
    }
    if (raw.variant !== undefined && !VARIANTS.includes(raw.variant as GrooveVariant)) errors.push(`${where}.variant inconnu`);
    blocks.push({
      kind,
      label: String(raw.label),
      minutes: Number(raw.minutes),
      goal: String(raw.goal ?? ""),
      ...(typeof raw.exerciseId === "string" ? { exerciseId: raw.exerciseId } : {}),
      ...(typeof raw.bpm === "number" ? { bpm: Math.round(raw.bpm) } : {}),
      ...(typeof raw.tip === "string" && raw.tip !== "" ? { tip: raw.tip } : {}),
      ...(raw.variant !== undefined ? { variant: raw.variant as GrooveVariant } : {}),
    });
  });
  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: {
      title: title!,
      notes,
      session: { minutes: blocks.reduce((sum, b) => sum + b.minutes, 0), blocks },
      createdIso: typeof json.createdIso === "string" ? json.createdIso : new Date().toISOString(),
      usedIso: typeof json.usedIso === "string" ? json.usedIso : null,
    },
  };
}
