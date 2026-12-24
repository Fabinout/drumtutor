/**
 * Scoring : mise en correspondance des coups joués et des notes attendues,
 * puis statistiques d'une prise. Tous les temps sont en millisecondes dans la
 * même horloge.
 */
import type { Articulation, PadId } from "./kit.ts";
import type { ExpectedNote } from "./exercise-notes.ts";

export interface PlayedHit {
  timeMs: number;
  pad: PadId;
  articulation: Articulation;
  velocity: number;
}

export type NoteStatus = "perfect" | "good" | "ok" | "miss";

export interface ScoringWindows {
  perfectMs: number;
  goodMs: number;
  okMs: number;
  maxGapFraction: number;
}

export const DEFAULT_WINDOWS: ScoringWindows = {
  perfectMs: 15,
  goodMs: 35,
  okMs: 90,
  maxGapFraction: 0.4,
};

export interface NoteResult {
  note: ExpectedNote;
  status: NoteStatus;
  hit?: PlayedHit;
  /** hit.timeMs - note.timeMs (positif = en retard). */
  deltaMs?: number;
  /**
   * Renseigné quand un coup est apparié : false si l'articulation diffère sur
   * un pad où elle compte (charleston, caisse claire, ride), true sinon.
   */
  articulationOk?: boolean;
  /**
   * Note ratée mais jouée hors tolérance : écart signé (ms) du coup le plus
   * proche sur le même pad (négatif = trop tôt). Ce coup n'est pas « en trop ».
   */
  offWindowMs?: number;
}

export interface MatchResult {
  /** Dans le même ordre que `expected`. */
  notes: NoteResult[];
  /** Coups joués non appariés pendant l'exercice, triés par timeMs. */
  extras: PlayedHit[];
  /**
   * Coups non appariés joués hors de l'exercice (avant la première note ou
   * après la dernière, au-delà de la fenêtre « ok ») : ex. le « 1 » de la mesure
   * suivante joué par réflexe. Ils ne sont pas comptés comme coups en trop.
   */
  outside: PlayedHit[];
}

/** Tolérance sur les comparaisons de coûts en virgule flottante. */
const EPS = 1e-9;

/** Pads pour lesquels l'articulation (peau/cercle, ouvert/fermé, cloche/peau) compte. */
function articulationMatters(pad: PadId): boolean {
  return pad === "hihat" || pad === "snare" || pad === "ride";
}

/**
 * Groupe d'appariement : un pad, sauf la charleston au pied qui est un autre
 * membre (H + HP simultanés ne doivent pas se gêner).
 */
type MatchGroup = PadId | "hihat-pedal";

function matchGroup(pad: PadId, articulation: Articulation): MatchGroup {
  return pad === "hihat" && articulation === "pedal" ? "hihat-pedal" : pad;
}

/** En dessous de cet écart, deux notes du même groupe sont considérées simultanées. */
const SIMULTANEOUS_MS = 1;

interface PadGroup {
  /** Index des notes attendues de ce pad, triés par (timeMs, index d'origine). */
  noteIndices: number[];
  /** Fenêtre de tolérance de chaque note (même ordre). */
  windows: number[];
  /** Coups de ce pad, triés par timeMs (tri stable). */
  hits: PlayedHit[];
}

/** Calcule les fenêtres de tolérance pour les notes d'un même pad, triées par timeMs. */
function computeWindows(timesMs: number[], windows: ScoringWindows): number[] {
  const n = timesMs.length;
  return timesMs.map((time, i) => {
    // écart avec la note voisine la plus proche, en ignorant les notes simultanées
    let gap = Infinity;
    for (let k = i - 1; k >= 0; k--) {
      const d = time - timesMs[k];
      if (d > SIMULTANEOUS_MS) { gap = Math.min(gap, d); break; }
    }
    for (let k = i + 1; k < n; k++) {
      const d = timesMs[k] - time;
      if (d > SIMULTANEOUS_MS) { gap = Math.min(gap, d); break; }
    }
    if (gap === Infinity) return windows.okMs;
    return Math.min(windows.okMs, windows.maxGapFraction * gap);
  });
}

/**
 * Coût d'appariement d'une note et d'un coup (|delta| / fenêtre), ou null si
 * l'appariement est interdit (hors fenêtre).
 */
function matchCost(
  noteTimeMs: number,
  hitTimeMs: number,
  windowMs: number,
): number | null {
  const delta = Math.abs(hitTimeMs - noteTimeMs);
  if (windowMs <= 0) {
    return delta <= EPS ? 0 : null;
  }
  if (delta > windowMs + EPS) return null;
  return delta / windowMs;
}

/**
 * Appariement optimal (programmation dynamique, type Needleman-Wunsch) entre
 * les notes attendues d'un pad et les coups joués sur ce pad.
 * Retourne pour chaque note locale l'index du coup apparié (-1 si ratée).
 */
function alignPad(
  noteTimesMs: number[],
  windows: number[],
  hits: PlayedHit[],
): { matchedHit: number[]; matchedNote: number[] } {
  const n = noteTimesMs.length;
  const m = hits.length;

  // dp[i][j] : coût minimal pour les i premières notes et les j premiers coups.
  const dp: Float64Array[] = [];
  for (let i = 0; i <= n; i++) dp.push(new Float64Array(m + 1).fill(Infinity));
  dp[0][0] = 0;
  for (let i = 1; i <= n; i++) dp[i][0] = i; // i notes ratées
  for (let j = 1; j <= m; j++) dp[0][j] = j; // j coups en trop

  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      let best = Math.min(
        dp[i - 1][j] + 1, // note i-1 ratée
        dp[i][j - 1] + 1, // coup j-1 en trop
      );
      const cost = matchCost(noteTimesMs[i - 1], hits[j - 1].timeMs, windows[i - 1]);
      if (cost !== null) {
        best = Math.min(best, dp[i - 1][j - 1] + cost);
      }
      dp[i][j] = best;
    }
  }

  // Reconstruction : en cas d'égalité, on privilégie l'appariement.
  const matchedHit: number[] = new Array<number>(n).fill(-1);
  const matchedNote: number[] = new Array<number>(m).fill(-1);
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0) {
      const cost = matchCost(noteTimesMs[i - 1], hits[j - 1].timeMs, windows[i - 1]);
      if (cost !== null && Math.abs(dp[i][j] - (dp[i - 1][j - 1] + cost)) <= EPS) {
        matchedHit[i - 1] = j - 1;
        matchedNote[j - 1] = i - 1;
        i--;
        j--;
        continue;
      }
    }
    if (i > 0 && Math.abs(dp[i][j] - (dp[i - 1][j] + 1)) <= EPS) {
      // note i-1 ratée
      i--;
      continue;
    }
    // coup j-1 en trop
    j--;
  }

  return { matchedHit, matchedNote };
}

function statusFor(deltaAbs: number, windows: ScoringWindows): NoteStatus {
  if (deltaAbs <= windows.perfectMs) return "perfect";
  if (deltaAbs <= windows.goodMs) return "good";
  return "ok";
}

/** Écart maximal (ms) pour rattacher un coup hors tolérance à une note ratée. */
const OFF_WINDOW_MAX_MS = 250;

/**
 * Rattache aux notes ratées les coups non appariés joués juste à côté (même
 * groupe de pad, plus près de cette note que de ses voisines) : c'est une note
 * jouée trop tôt ou trop tard, pas un coup en trop. La note reste ratée.
 * Renvoie l'ensemble des coups ainsi rattachés.
 */
function pairOffWindow(
  expected: ExpectedNote[],
  results: NoteResult[],
  extras: PlayedHit[],
  windows: ScoringWindows,
): Set<PlayedHit> {
  const paired = new Set<PlayedHit>();
  // Temps des notes par groupe, pour la distance aux voisines.
  const groupTimes = new Map<MatchGroup, number[]>();
  expected.forEach((note) => {
    const key = matchGroup(note.pad, note.articulation);
    const list = groupTimes.get(key) ?? [];
    list.push(note.timeMs);
    groupTimes.set(key, list);
  });
  for (const list of groupTimes.values()) list.sort((a, b) => a - b);

  const candidates: { noteIdx: number; hit: PlayedHit; delta: number }[] = [];
  results.forEach((result, noteIdx) => {
    if (result.status !== "miss") return;
    const note = result.note;
    const key = matchGroup(note.pad, note.articulation);
    const times = groupTimes.get(key) ?? [];
    let gap = Infinity;
    for (const time of times) {
      const d = Math.abs(time - note.timeMs);
      if (d > EPS) gap = Math.min(gap, d);
    }
    const limit = Math.min(OFF_WINDOW_MAX_MS, gap === Infinity ? 2 * windows.okMs : gap / 2);
    for (const hit of extras) {
      if (matchGroup(hit.pad, hit.articulation) !== key) continue;
      const delta = hit.timeMs - note.timeMs;
      if (Math.abs(delta) < limit) candidates.push({ noteIdx, hit, delta });
    }
  });
  candidates.sort((a, b) => Math.abs(a.delta) - Math.abs(b.delta));
  const usedNotes = new Set<number>();
  for (const c of candidates) {
    if (usedNotes.has(c.noteIdx) || paired.has(c.hit)) continue;
    usedNotes.add(c.noteIdx);
    paired.add(c.hit);
    results[c.noteIdx] = { ...results[c.noteIdx], offWindowMs: c.delta };
  }
  return paired;
}

/**
 * Met en correspondance les notes attendues et les coups joués.
 * L'appariement est fait séparément par pad, de façon optimale (pas gloutonne).
 */
export function matchHits(
  expected: ExpectedNote[],
  hits: PlayedHit[],
  windows: ScoringWindows = DEFAULT_WINDOWS,
): MatchResult {
  const groups = new Map<MatchGroup, PadGroup>();

  expected.forEach((note, index) => {
    const key = matchGroup(note.pad, note.articulation);
    let group = groups.get(key);
    if (!group) {
      group = { noteIndices: [], windows: [], hits: [] };
      groups.set(key, group);
    }
    group.noteIndices.push(index);
  });

  // Tri des notes de chaque pad par temps (stable sur l'ordre d'origine).
  for (const group of groups.values()) {
    group.noteIndices.sort(
      (a, b) => expected[a].timeMs - expected[b].timeMs || a - b,
    );
    const times = group.noteIndices.map((idx) => expected[idx].timeMs);
    group.windows = computeWindows(times, windows);
  }

  // Répartition des coups par pad, triés par temps (stable).
  const extrasByTime: PlayedHit[] = [];
  for (const hit of hits) {
    const group = groups.get(matchGroup(hit.pad, hit.articulation));
    if (!group) {
      extrasByTime.push(hit);
      continue;
    }
    group.hits.push(hit);
  }

  const results: NoteResult[] = expected.map((note) => ({ note, status: "miss" }));
  const extras: PlayedHit[] = [...extrasByTime];

  for (const [key, group] of groups) {
    const pad: PadId = key === "hihat-pedal" ? "hihat" : key;
    // Les coups sont déjà triés par pad ; on trie chaque liste par temps.
    group.hits.sort((a, b) => a.timeMs - b.timeMs);
    const times = group.noteIndices.map((idx) => expected[idx].timeMs);
    const { matchedHit, matchedNote } = alignPad(times, group.windows, group.hits);

    group.hits.forEach((hit, hitIdx) => {
      if (matchedNote[hitIdx] === -1) extras.push(hit);
    });

    group.noteIndices.forEach((noteIdx, localIdx) => {
      const hitIdx = matchedHit[localIdx];
      if (hitIdx === -1) return;
      const note = expected[noteIdx];
      const hit = group.hits[hitIdx];
      const deltaMs = hit.timeMs - note.timeMs;
      results[noteIdx] = {
        note,
        status: statusFor(Math.abs(deltaMs), windows),
        hit,
        deltaMs,
        articulationOk: articulationMatters(pad)
          ? hit.articulation === note.articulation
          : true,
      };
    });
  }

  const offWindowHits = pairOffWindow(expected, results, extras, windows);

  // Les coups non appariés hors de la durée de l'exercice ne sont pas « en trop ».
  let firstMs = Infinity;
  let lastMs = -Infinity;
  for (const note of expected) {
    firstMs = Math.min(firstMs, note.timeMs);
    lastMs = Math.max(lastMs, note.timeMs);
  }
  const inside: PlayedHit[] = [];
  const outside: PlayedHit[] = [];
  for (const hit of extras) {
    if (offWindowHits.has(hit)) continue;
    const out = hit.timeMs < firstMs - windows.okMs || hit.timeMs > lastMs + windows.okMs;
    (out ? outside : inside).push(hit);
  }
  inside.sort((a, b) => a.timeMs - b.timeMs);
  outside.sort((a, b) => a.timeMs - b.timeMs);
  return { notes: results, extras: inside, outside };
}

export interface PadStats {
  total: number;
  hit: number;
  meanOffsetMs: number | null;
  stdMs: number | null;
  meanVelocity: number | null;
  velocityCv: number | null;
}

export interface SixteenthStats {
  sixteenth: number;
  /** Nombre de coups appariés à cette position (base des moyennes/écarts-types). */
  count: number;
  meanOffsetMs: number | null;
  stdMs: number | null;
}

export interface TakeStats {
  /** 0..100 arrondi. */
  score: number;
  total: number;
  hit: number;
  perfect: number;
  good: number;
  ok: number;
  miss: number;
  extras: number;
  /** hit / total. */
  hitRate: number;
  /** Biais (moyenne des delta), null si aucun coup apparié. */
  meanOffsetMs: number | null;
  /** Régularité (écart-type population des delta), null si aucun coup apparié. */
  stdMs: number | null;
  /** Pente de la régression delta = f(mesure) (+ = de plus en plus en retard). */
  driftMsPerBar: number | null;
  perPad: Partial<Record<PadId, PadStats>>;
  perSixteenth: SixteenthStats[];
  articulationErrors: number;
  /** Notes ratées mais jouées hors tolérance (trop tôt ou trop tard). */
  offWindow: number;
  /** Écart moyen signé de ces notes (négatif = trop tôt), null si aucune. */
  offWindowMeanMs: number | null;
}

/** Moyenne et écart-type (population) d'une série, ou null si vide. */
function meanAndStd(values: number[]): { mean: number | null; std: number | null } {
  if (values.length === 0) return { mean: null, std: null };
  const mean = values.reduce((sum, v) => sum + v, 0) / values.length;
  const variance =
    values.reduce((sum, v) => sum + (v - mean) * (v - mean), 0) / values.length;
  return { mean, std: Math.sqrt(variance) };
}

const SCORE_WEIGHTS: Record<NoteStatus, number> = {
  perfect: 1,
  good: 0.85,
  ok: 0.5,
  miss: 0,
};

/** Calcule les statistiques d'une prise à partir du résultat d'appariement. */
export function computeStats(result: MatchResult): TakeStats {
  const total = result.notes.length;
  let perfect = 0;
  let good = 0;
  let ok = 0;
  let miss = 0;
  let articulationErrors = 0;
  let offWindow = 0;
  let offWindowSumMs = 0;
  let weightSum = 0;

  const matched: { note: ExpectedNote; deltaMs: number; hit: PlayedHit }[] = [];

  for (const noteResult of result.notes) {
    switch (noteResult.status) {
      case "perfect":
        perfect++;
        break;
      case "good":
        good++;
        break;
      case "ok":
        ok++;
        break;
      case "miss":
        miss++;
        if (noteResult.offWindowMs !== undefined) {
          offWindow++;
          offWindowSumMs += noteResult.offWindowMs;
        }
        break;
    }
    weightSum += SCORE_WEIGHTS[noteResult.status];
    if (
      noteResult.hit &&
      noteResult.deltaMs !== undefined &&
      noteResult.status !== "miss"
    ) {
      matched.push({
        note: noteResult.note,
        deltaMs: noteResult.deltaMs,
        hit: noteResult.hit,
      });
      if (noteResult.articulationOk === false) articulationErrors++;
    }
  }

  const hit = perfect + good + ok;
  const extras = result.extras.length;
  const score =
    total === 0
      ? 0
      : Math.round(100 * Math.max(0, weightSum / total - (0.5 * extras) / total));
  const hitRate = total === 0 ? 0 : hit / total;

  const deltas = matched.map((m) => m.deltaMs);
  const { mean: meanOffsetMs, std: stdMs } = meanAndStd(deltas);

  // Dérive : régression linéaire de delta en fonction du numéro de mesure
  // absolu (mesure + répétition × nombre de mesures par répétition).
  let driftMsPerBar: number | null = null;
  if (matched.length > 0) {
    let maxBar = -1;
    for (const noteResult of result.notes) {
      if (noteResult.note.bar > maxBar) maxBar = noteResult.note.bar;
    }
    const barsPerLoop = maxBar + 1;
    const xs = matched.map((m) => m.note.bar + m.note.loop * barsPerLoop);
    const ys = deltas;
    const distinct = new Set(xs);
    if (distinct.size >= 2) {
      const xMean = xs.reduce((s, x) => s + x, 0) / xs.length;
      const yMean = ys.reduce((s, y) => s + y, 0) / ys.length;
      let cov = 0;
      let varX = 0;
      for (let i = 0; i < xs.length; i++) {
        cov += (xs[i] - xMean) * (ys[i] - yMean);
        varX += (xs[i] - xMean) * (xs[i] - xMean);
      }
      driftMsPerBar = varX > 0 ? cov / varX : null;
    }
  }

  // Statistiques par pad.
  const perPad: Partial<Record<PadId, PadStats>> = {};
  const padBuckets = new Map<
    PadId,
    {
      total: number;
      hit: number;
      deltas: number[];
      velocities: number[];
    }
  >();
  for (const noteResult of result.notes) {
    const pad = noteResult.note.pad;
    let bucket = padBuckets.get(pad);
    if (!bucket) {
      bucket = { total: 0, hit: 0, deltas: [], velocities: [] };
      padBuckets.set(pad, bucket);
    }
    bucket.total++;
    if (
      noteResult.hit &&
      noteResult.deltaMs !== undefined &&
      noteResult.status !== "miss"
    ) {
      bucket.hit++;
      bucket.deltas.push(noteResult.deltaMs);
      bucket.velocities.push(noteResult.hit.velocity);
    }
  }
  for (const [pad, bucket] of padBuckets) {
    const { mean, std } = meanAndStd(bucket.deltas);
    const vel = meanAndStd(bucket.velocities);
    const velocityCv =
      vel.mean !== null && vel.std !== null && vel.mean !== 0
        ? vel.std / vel.mean
        : null;
    perPad[pad] = {
      total: bucket.total,
      hit: bucket.hit,
      meanOffsetMs: mean,
      stdMs: std,
      meanVelocity: vel.mean,
      velocityCv,
    };
  }

  // Statistiques par position de double croche (0..3).
  const perSixteenth: SixteenthStats[] = [];
  for (let sixteenth = 0; sixteenth < 4; sixteenth++) {
    const values = matched
      .filter((m) => m.note.sixteenth === sixteenth)
      .map((m) => m.deltaMs);
    const { mean, std } = meanAndStd(values);
    perSixteenth.push({
      sixteenth,
      count: values.length,
      meanOffsetMs: mean,
      stdMs: std,
    });
  }

  return {
    score,
    total,
    hit,
    perfect,
    good,
    ok,
    miss,
    extras,
    hitRate,
    meanOffsetMs,
    stdMs,
    driftMsPerBar,
    perPad,
    perSixteenth,
    articulationErrors,
    offWindow,
    offWindowMeanMs: offWindow > 0 ? offWindowSumMs / offWindow : null,
  };
}
