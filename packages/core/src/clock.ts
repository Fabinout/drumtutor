/** Correspondance entre l'horloge audio (AudioContext, secondes) et performance.now() (ms). */

export interface ClockSample {
  /** Instant dans l'horloge de l'AudioContext (secondes). */
  contextTimeSec: number;
  /** Instant correspondant dans l'horloge `performance.now()` (millisecondes). */
  performanceTimeMs: number;
}

/** Médiane d'une liste de nombres (la liste n'est pas modifiée). */
function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Estime le décalage entre l'horloge audio et `performance.now()` à partir
 * d'échantillons (typiquement `AudioContext.getOutputTimestamp()`).
 * Le décalage est la médiane des `performanceTimeMs - contextTimeSec * 1000`,
 * ce qui le rend robuste à un échantillon aberrant.
 */
export class ClockMap {
  private readonly maxSamples: number;
  private readonly samples: ClockSample[] = [];

  constructor(maxSamples = 32) {
    if (!Number.isInteger(maxSamples) || maxSamples < 1) {
      throw new Error(`maxSamples doit être un entier >= 1 (reçu ${maxSamples}).`);
    }
    this.maxSamples = maxSamples;
  }

  /** Ajoute un échantillon ; ignore les valeurs non finies ou <= 0. */
  addSample(s: ClockSample): void {
    const { contextTimeSec, performanceTimeMs } = s;
    if (
      !Number.isFinite(contextTimeSec) ||
      !Number.isFinite(performanceTimeMs) ||
      contextTimeSec <= 0 ||
      performanceTimeMs <= 0
    ) {
      return;
    }
    this.samples.push({ contextTimeSec, performanceTimeMs });
    while (this.samples.length > this.maxSamples) this.samples.shift();
  }

  /** Vrai dès qu'au moins un échantillon valide a été ajouté. */
  get ready(): boolean {
    return this.samples.length > 0;
  }

  /** Décalage estimé en ms : médiane de (performanceTimeMs - contextTimeSec * 1000). */
  get offsetMs(): number {
    this.assertReady();
    return median(this.samples.map((s) => s.performanceTimeMs - s.contextTimeSec * 1000));
  }

  /** Convertit un temps audio (secondes) en temps `performance.now()` (ms). */
  audioToPerfMs(timeSec: number): number {
    return timeSec * 1000 + this.offsetMs;
  }

  /** Convertit un temps `performance.now()` (ms) en temps audio (secondes). */
  perfMsToAudio(timeMs: number): number {
    return (timeMs - this.offsetMs) / 1000;
  }

  private assertReady(): void {
    if (!this.ready) {
      throw new Error(
        "ClockMap n'a aucun échantillon valide : ajoutez au moins un échantillon avant de convertir.",
      );
    }
  }
}
