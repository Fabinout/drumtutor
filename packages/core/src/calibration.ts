/** Calcul de la latence à partir d'une série « je tape la caisse claire sur chaque clic ». */

export interface CalibrationMatch {
  expectedMs: number;
  hitMs: number;
  /** hitMs - expectedMs : positif = joué en retard. */
  deltaMs: number;
  outlier: boolean;
}

export interface CalibrationResult {
  /** Médiane des deltas retenus (ms). */
  offsetMs: number;
  /** Écart-type (population) des deltas retenus (ms). */
  jitterMs: number;
  /** Nombre de coups retenus (non aberrants). */
  used: number;
  /** Nombre de coups rejetés comme aberrants. */
  rejected: number;
  matches: CalibrationMatch[];
}

export interface CalibrationOptions {
  /** Écart maximal (ms) pour associer un coup à un clic. */
  maxDeltaMs?: number;
  /** Nombre minimal de coups retenus. */
  minHits?: number;
}

/** Facteur qui transforme le MAD en estimation de l'écart-type (loi normale). */
const MAD_TO_SIGMA = 1.4826;
/**
 * Écart minimal à la médiane pour qu'un coup soit aberrant. Sans ce plancher, un jeu
 * très régulier (MAD ≈ 0) ferait rejeter des coups décalés de 1 ms.
 */
const MIN_OUTLIER_MS = 20;

function median(values: number[]): number {
  if (values.length === 0) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Associe les clics attendus aux coups, rejette les valeurs aberrantes
 * (|delta - médiane| > max(3 σ robuste, 20 ms), σ robuste = 1,4826 × MAD)
 * et renvoie le décalage médian et le jitter.
 */
export function computeCalibration(
  expectedMs: number[],
  hitsMs: number[],
  opts: CalibrationOptions = {},
): CalibrationResult {
  const minHits = opts.minHits ?? 8;
  if (!Number.isInteger(minHits) || minHits < 1) {
    throw new Error(`minHits doit être un entier >= 1 (reçu ${minHits}).`);
  }
  if (opts.maxDeltaMs !== undefined && (!Number.isFinite(opts.maxDeltaMs) || opts.maxDeltaMs <= 0)) {
    throw new Error(`maxDeltaMs doit être un nombre > 0 (reçu ${opts.maxDeltaMs}).`);
  }
  if (expectedMs.some((v) => !Number.isFinite(v))) {
    throw new Error("Les clics attendus doivent être des nombres finis.");
  }
  if (hitsMs.some((v) => !Number.isFinite(v))) {
    throw new Error("Les coups doivent être des nombres finis.");
  }

  // Écart médian entre clics attendus consécutifs.
  let maxDeltaMs: number;
  if (opts.maxDeltaMs !== undefined) {
    maxDeltaMs = opts.maxDeltaMs;
  } else if (expectedMs.length < 2) {
    maxDeltaMs = 250;
  } else {
    const sortedExpected = [...expectedMs].sort((a, b) => a - b);
    const gaps: number[] = [];
    for (let i = 1; i < sortedExpected.length; i++) gaps.push(sortedExpected[i] - sortedExpected[i - 1]);
    maxDeltaMs = 0.45 * median(gaps);
  }

  // Association : chaque clic attendu prend le coup libre le plus proche dans la tolérance.
  const usedHit = new Array<boolean>(hitsMs.length).fill(false);
  const pairs: { expectedMs: number; hitMs: number; deltaMs: number }[] = [];
  for (const expected of expectedMs) {
    let bestIndex = -1;
    let bestAbsDelta = Infinity;
    for (let j = 0; j < hitsMs.length; j++) {
      if (usedHit[j]) continue;
      const absDelta = Math.abs(hitsMs[j] - expected);
      if (absDelta <= maxDeltaMs && absDelta < bestAbsDelta) {
        bestAbsDelta = absDelta;
        bestIndex = j;
      }
    }
    if (bestIndex >= 0) {
      usedHit[bestIndex] = true;
      pairs.push({ expectedMs: expected, hitMs: hitsMs[bestIndex], deltaMs: hitsMs[bestIndex] - expected });
    }
  }

  if (pairs.length === 0) {
    throw new Error(
      `Calibration impossible : aucun coup associé à un clic (minHits = ${minHits}, tolérance = ${maxDeltaMs.toFixed(1)} ms).`,
    );
  }

  // Rejet des valeurs aberrantes par la règle MAD.
  const deltas = pairs.map((p) => p.deltaMs);
  const med = median(deltas);
  const mad = median(deltas.map((d) => Math.abs(d - med)));
  const matches: CalibrationMatch[] = pairs.map((p) => ({
    ...p,
    outlier: Math.abs(p.deltaMs - med) > Math.max(3 * MAD_TO_SIGMA * mad, MIN_OUTLIER_MS),
  }));

  const retained = matches.filter((m) => !m.outlier).map((m) => m.deltaMs);
  const rejected = matches.length - retained.length;
  if (retained.length < minHits) {
    throw new Error(
      `Calibration impossible : seulement ${retained.length} coups retenus sur ${matches.length} associés (minimum ${minHits}).`,
    );
  }

  const offsetMs = median(retained);
  // écart-type autour de la moyenne (et non de la médiane)
  const mean = retained.reduce((acc, d) => acc + d, 0) / retained.length;
  const variance = retained.reduce((acc, d) => acc + (d - mean) ** 2, 0) / retained.length;
  const jitterMs = Math.sqrt(variance);

  return { offsetMs, jitterMs, used: retained.length, rejected, matches };
}
