/**
 * Filtre anti-diaphonie : sur un kit électronique, la vibration d'un pad frappé
 * déclenche parfois un pad voisin (ex. crash → charleston) ou l'autre zone du
 * même pad (cercle → peau), avec une vélocité très faible, quelques ms après.
 * Mesuré sur le TD-4 : crash 55 (vél. 38-67) suivie de charleston 46 (vél. 6-8).
 */

export interface CrosstalkOptions {
  /** Fenêtre (ms) après un coup pendant laquelle un coup faible est suspect. */
  windowMs: number;
  /** Vélocité maximale d'un coup fantôme. */
  maxGhostVelocity: number;
  /** Le coup fantôme doit être au moins `ratio` fois plus faible que le coup source. */
  ratio: number;
}

export const DEFAULT_CROSSTALK: CrosstalkOptions = {
  windowMs: 25,
  maxGhostVelocity: 20,
  ratio: 3,
};

/**
 * Crée un filtre à état : appelé pour chaque note on dans l'ordre d'arrivée,
 * il renvoie false pour un coup fantôme (à ignorer), true sinon.
 */
export function createCrosstalkFilter(options: CrosstalkOptions = DEFAULT_CROSSTALK) {
  const recent: { timeMs: number; velocity: number }[] = [];
  return (timeMs: number, velocity: number): boolean => {
    while (recent.length > 0 && timeMs - recent[0].timeMs > options.windowMs) recent.shift();
    const ghost =
      velocity <= options.maxGhostVelocity &&
      recent.some((r) => r.velocity >= velocity * options.ratio);
    if (!ghost) recent.push({ timeMs, velocity });
    return !ghost;
  };
}

/** Fenêtre (ms) en dessous de laquelle deux coups sur le même pad sont un double déclenchement. */
export const RETRIGGER_WINDOW_MS = 35;

/**
 * Filtre anti-double déclenchement : un capteur de pad envoie parfois deux notes
 * pour un seul coup, à 10-25 ms d'écart (mesuré sur la ride et le crash du TD-4).
 * Appelé avec une clé de pad pour chaque note on, il renvoie false pour un second
 * coup trop rapproché sur le même pad. Le premier coup (bon horodatage) est gardé.
 */
export function createRetriggerFilter(windowMs = RETRIGGER_WINDOW_MS) {
  const last = new Map<string, number>();
  return (key: string, timeMs: number): boolean => {
    const previous = last.get(key);
    if (previous !== undefined && timeMs - previous < windowMs) return false;
    last.set(key, timeMs);
    return true;
  };
}
