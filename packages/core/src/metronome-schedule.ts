/** Calcul pur (sans Web Audio) des clics du métronome. */

export type ClickAccent = "bar" | "beat" | "sub";

export interface MetronomeConfig {
  /** Noires par minute. */
  bpm: number;
  /** Temps par mesure (ex. 4). */
  beatsPerBar: number;
  /** 1 = noires, 2 = croches, 4 = doubles croches. */
  subdivision: 1 | 2 | 4;
  /** Mesures de décompte (toujours audibles) avant la mesure 0. */
  countInBars: number;
  /** Tempo intérieur : cycle de playBars mesures audibles puis muteBars mesures muettes. */
  playBars: number;
  /** 0 => toujours audible. */
  muteBars: number;
  /**
   * Nombre de mesures jouées après le décompte ; aucun clic au-delà.
   * Absent => le métronome tourne sans fin.
   */
  totalBars?: number;
}

export interface Click {
  /** Instant du clic dans l'horloge audio (secondes). */
  timeSec: number;
  /** Mesure : négative pendant le décompte (-1 = dernière mesure du décompte), 0 = première mesure jouée. */
  barIndex: number;
  /** Temps dans la mesure (0-indexé). */
  beat: number;
  /** Subdivision dans le temps (0-indexée). */
  sub: number;
  accent: ClickAccent;
  muted: boolean;
  countIn: boolean;
}

const EPS_SEC = 1e-9;

/** Valide la configuration du métronome et lève une Error en français sinon. */
export function validateMetronomeConfig(config: MetronomeConfig): void {
  const { bpm, beatsPerBar, subdivision, countInBars, playBars, muteBars } = config;
  if (!Number.isFinite(bpm) || bpm <= 0) {
    throw new Error(`Le tempo (bpm) doit être un nombre > 0 (reçu ${bpm}).`);
  }
  if (!Number.isInteger(beatsPerBar) || beatsPerBar < 1) {
    throw new Error(`beatsPerBar doit être un entier >= 1 (reçu ${beatsPerBar}).`);
  }
  if (subdivision !== 1 && subdivision !== 2 && subdivision !== 4) {
    throw new Error(`subdivision doit valoir 1, 2 ou 4 (reçu ${subdivision}).`);
  }
  if (!Number.isInteger(countInBars) || countInBars < 0) {
    throw new Error(`countInBars doit être un entier >= 0 (reçu ${countInBars}).`);
  }
  if (!Number.isInteger(playBars) || playBars < 0) {
    throw new Error(`playBars doit être un entier >= 0 (reçu ${playBars}).`);
  }
  if (!Number.isInteger(muteBars) || muteBars < 0) {
    throw new Error(`muteBars doit être un entier >= 0 (reçu ${muteBars}).`);
  }
  const { totalBars } = config;
  if (totalBars !== undefined && (!Number.isInteger(totalBars) || totalBars < 1)) {
    throw new Error(`totalBars doit être un entier >= 1 (reçu ${totalBars}).`);
  }
  if (playBars === 0 && muteBars === 0) {
    throw new Error("playBars et muteBars ne peuvent pas être tous les deux nuls.");
  }
}

/** Durée d'une mesure en secondes. */
export function barDurationSec(config: MetronomeConfig): number {
  validateMetronomeConfig(config);
  return (config.beatsPerBar * 60) / config.bpm;
}

/** Durée d'une subdivision (clic) en secondes. */
function clickIntervalSec(config: MetronomeConfig): number {
  return 60 / config.bpm / config.subdivision;
}

/**
 * Renvoie les clics dont l'instant vérifie `fromSec <= timeSec < toSec`,
 * triés par instant croissant. Aucun clic avant `startTimeSec`.
 * Chaque instant est calculé directement depuis l'index global (sans dérive).
 */
export function clicksInWindow(
  config: MetronomeConfig,
  startTimeSec: number,
  fromSec: number,
  toSec: number,
): Click[] {
  validateMetronomeConfig(config);
  if (!Number.isFinite(startTimeSec)) {
    throw new Error(`startTimeSec doit être un nombre fini (reçu ${startTimeSec}).`);
  }
  if (!Number.isFinite(fromSec) || !Number.isFinite(toSec)) {
    throw new Error(`Les bornes de fenêtre doivent être finies (reçu ${fromSec} et ${toSec}).`);
  }
  const clicks: Click[] = [];
  if (toSec <= fromSec) return clicks;

  const { beatsPerBar, subdivision, countInBars, playBars, muteBars } = config;
  const step = clickIntervalSec(config);
  const subsPerBar = beatsPerBar * subdivision;

  // Premier index global dont l'instant est >= fromSec (index 0 = startTimeSec).
  const rawFirst = Math.ceil((fromSec - startTimeSec) / step - EPS_SEC);
  const firstIndex = Math.max(0, rawFirst);

  for (let index = firstIndex; ; index++) {
    const timeSec = startTimeSec + index * step;
    if (timeSec >= toSec - EPS_SEC) break;
    if (timeSec < fromSec - EPS_SEC) continue;

    const barIndex = Math.floor(index / subsPerBar) - countInBars;
    if (config.totalBars !== undefined && barIndex >= config.totalBars) break;
    const localSub = index % subsPerBar;
    const beat = Math.floor(localSub / subdivision);
    const sub = localSub % subdivision;
    const accent: ClickAccent = beat === 0 && sub === 0 ? "bar" : sub === 0 ? "beat" : "sub";
    const countIn = barIndex < 0;

    let muted = false;
    if (!countIn && muteBars > 0) {
      if (playBars === 0) {
        muted = true;
      } else {
        const cycle = playBars + muteBars;
        muted = barIndex % cycle >= playBars;
      }
    }

    clicks.push({ timeSec, barIndex, beat, sub, accent, muted, countIn });
  }
  return clicks;
}
