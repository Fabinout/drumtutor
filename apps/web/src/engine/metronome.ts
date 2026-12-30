/**
 * Métronome Web Audio : clics synthétisés, planification à anticipation,
 * horloge audio -> performance.now() via ClockMap.
 */
import {
  ClockMap,
  clicksInWindow,
  validateMetronomeConfig,
  type Click,
  type MetronomeConfig,
} from "@laurent/core";
import { getMetronomeVolume, MAX_METRONOME_VOLUME, subscribeMetronomeVolume } from "./metronome-volume.ts";

/** Anticipation de planification (secondes) : les clics sont créés un peu en avance. */
const LOOKAHEAD_SEC = 0.12;
/** Période du planificateur (ms). */
const SCHEDULER_INTERVAL_MS = 25;
/** Durée de l'enveloppe du clic (secondes). */
const CLICK_ENVELOPE_SEC = 0.03;

interface ActiveNode {
  osc: OscillatorNode;
  gain: GainNode;
}

export class Metronome {
  private readonly ctx: AudioContext;
  private readonly output: GainNode;
  private readonly clock = new ClockMap();
  private readonly clickListeners = new Set<(click: Click, perfMs: number) => void>();
  private readonly activeNodes = new Set<ActiveNode>();
  private timerId: number | null = null;
  private activeConfig: MetronomeConfig | null = null;
  private startTimeSec = 0;
  private scheduledUntilSec = 0;
  private _volume = getMetronomeVolume();
  private readonly unsubscribeVolume: () => void;

  constructor(ctx: AudioContext) {
    this.ctx = ctx;
    this.output = ctx.createGain();
    this.output.gain.value = this._volume;
    // Limiteur : au-delà de 100 %, le clic devient plus fort sans saturer.
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -3;
    limiter.knee.value = 0;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.001;
    limiter.release.value = 0.05;
    this.output.connect(limiter);
    limiter.connect(ctx.destination);
    // Suit le réglage partagé (curseur de l'exercice ou des réglages).
    this.unsubscribeVolume = subscribeMetronomeVolume((volume) => {
      this.volume = volume;
    });
  }

  /** Détache le métronome du réglage de volume partagé (à appeler en fin de vie). */
  dispose(): void {
    this.stop();
    this.unsubscribeVolume();
  }

  get volume(): number {
    return this._volume;
  }

  /** Volume de sortie (0..MAX_METRONOME_VOLUME, 1 = 100 %). */
  set volume(value: number) {
    if (!Number.isFinite(value)) return;
    this._volume = Math.min(MAX_METRONOME_VOLUME, Math.max(0, value));
    this.output.gain.value = this._volume;
  }

  /** Configuration en cours (null à l'arrêt). */
  get config(): MetronomeConfig | null {
    return this.activeConfig ? { ...this.activeConfig } : null;
  }

  get running(): boolean {
    return this.activeConfig !== null;
  }

  /**
   * Démarre le métronome ; renvoie l'instant audio de départ.
   * La configuration ne peut être changée qu'à l'arrêt (nouveau `start`).
   */
  start(config: MetronomeConfig, delaySec = 0.15): number {
    if (this.activeConfig !== null) this.stop();
    validateMetronomeConfig(config);
    const startTimeSec = this.ctx.currentTime + delaySec;
    this.activeConfig = { ...config };
    this.startTimeSec = startTimeSec;
    this.scheduledUntilSec = startTimeSec;
    this.sampleClock();
    this.tick();
    this.timerId = window.setInterval(() => this.tick(), SCHEDULER_INTERVAL_MS);
    return startTimeSec;
  }

  /** Arrête tout, y compris les sons déjà planifiés. */
  stop(): void {
    if (this.timerId !== null) {
      clearInterval(this.timerId);
      this.timerId = null;
    }
    for (const node of this.activeNodes) {
      node.osc.onended = null;
      try {
        node.osc.stop();
      } catch {
        // oscillateur déjà arrêté ou jamais démarré
      }
      try {
        node.osc.disconnect();
        node.gain.disconnect();
      } catch {
        // déjà déconnecté
      }
    }
    this.activeNodes.clear();
    this.activeConfig = null;
  }

  /** S'abonne à chaque clic (appelé à la PLANIFICATION, donc en avance). */
  onClick(listener: (click: Click, perfMs: number) => void): () => void {
    this.clickListeners.add(listener);
    return () => {
      this.clickListeners.delete(listener);
    };
  }

  /** Instant où le clic sort des haut-parleurs, dans l'horloge performance.now() (ms). */
  clickPerfMs(click: Click): number {
    if (this.clock.ready) return this.clock.audioToPerfMs(click.timeSec);
    const outputLatencySec = this.ctx.outputLatency || 0;
    return (
      performance.now() + (click.timeSec - this.ctx.currentTime + outputLatencySec) * 1000
    );
  }

  private sampleClock(): void {
    if (typeof this.ctx.getOutputTimestamp !== "function") return;
    try {
      const ts = this.ctx.getOutputTimestamp();
      const contextTimeSec = ts.contextTime;
      const performanceTimeMs = ts.performanceTime;
      if (
        contextTimeSec !== undefined &&
        performanceTimeMs !== undefined &&
        contextTimeSec > 0
      ) {
        this.clock.addSample({ contextTimeSec, performanceTimeMs });
      }
    } catch {
      // getOutputTimestamp indisponible dans ce contexte
    }
  }

  private tick(): void {
    const config = this.activeConfig;
    if (!config) return;
    this.sampleClock();

    const toSec = this.ctx.currentTime + LOOKAHEAD_SEC;
    const fromSec = Math.max(this.scheduledUntilSec, this.startTimeSec);
    if (toSec <= fromSec) return;

    const clicks = clicksInWindow(config, this.startTimeSec, fromSec, toSec);
    this.scheduledUntilSec = toSec;

    for (const click of clicks) {
      if (!click.muted) this.scheduleSound(click);
      const perfMs = this.clickPerfMs(click);
      for (const listener of [...this.clickListeners]) listener(click, perfMs);
    }
  }

  private scheduleSound(click: Click): void {
    const ctx = this.ctx;
    const t = click.timeSec;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = "sine";
    const frequency = click.accent === "bar" ? 1600 : click.accent === "beat" ? 1000 : 800;
    const peak = click.accent === "bar" ? 0.9 : click.accent === "beat" ? 0.6 : 0.25;

    osc.frequency.setValueAtTime(frequency, t);
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(peak, t + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + CLICK_ENVELOPE_SEC);

    osc.connect(gain);
    gain.connect(this.output);

    const node: ActiveNode = { osc, gain };
    this.activeNodes.add(node);
    osc.onended = () => {
      this.activeNodes.delete(node);
      try {
        osc.disconnect();
        gain.disconnect();
      } catch {
        // déjà déconnecté
      }
    };

    osc.start(t);
    osc.stop(t + CLICK_ENVELOPE_SEC + 0.005);
  }
}
