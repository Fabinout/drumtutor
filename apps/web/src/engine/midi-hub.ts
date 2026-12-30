/**
 * Accès Web MIDI partagé : un seul `requestMIDIAccess`, toutes les entrées
 * écoutées, ré-abonnement automatique sur `statechange`.
 */
import { createCrosstalkFilter, createRetriggerFilter, padForInputNote, parseMidiMessage, type MidiEvent } from "@laurent/core";

type MidiListener = (event: MidiEvent, deviceName: string) => void;
type DevicesListener = () => void;

class MidiHub {
  private access: MIDIAccess | null = null;
  private initPromise: Promise<void> | null = null;
  private readonly listeners = new Set<MidiListener>();
  private readonly devicesListeners = new Set<DevicesListener>();
  private names: string[] = [];
  private _error: string | null = null;
  /** Ignore les coups fantômes (diaphonie entre pads) du vrai kit. */
  private readonly crosstalk = createCrosstalkFilter();
  /** Ignore les doubles déclenchements d'un même pad. */
  private readonly retrigger = createRetriggerFilter();
  private _ghostCount = 0;

  /** Nombre de coups fantômes ignorés depuis le chargement de la page. */
  get ghostCount(): number {
    return this._ghostCount;
  }

  get inputNames(): string[] {
    return [...this.names];
  }

  get error(): string | null {
    return this._error;
  }

  /** Demande l'accès MIDI une seule fois et s'attache à toutes les entrées. */
  init(): Promise<void> {
    if (this.initPromise) return this.initPromise;
    if (!navigator.requestMIDIAccess) {
      this._error = "Ce navigateur ne sait pas lire la batterie : utilise Chrome ou Edge.";
      this.initPromise = Promise.resolve();
      return this.initPromise;
    }
    this.initPromise = navigator
      .requestMIDIAccess()
      .then((access) => {
        this.access = access;
        this._error = null;
        this.attach();
        access.onstatechange = () => this.attach();
      })
      .catch(() => {
        this._error =
          "Chrome n'a pas accès à la batterie. Autorise l'accès MIDI dans les réglages du site (icône à gauche de l'adresse).";
        // Permet de réessayer (nouveau appel à init) après un refus.
        this.initPromise = null;
      });
    return this.initPromise;
  }

  /** Écoute tous les messages MIDI décodés ; renvoie la fonction de désabonnement. */
  subscribe(listener: MidiListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * Injecte un coup virtuel (batterie au clavier) : même forme qu'un note on
   * du TD-4 (canal 10, index 9), distribué à tous les abonnés.
   */
  emitVirtual({
    note,
    velocity,
    timeMs,
  }: {
    note: number;
    velocity: number;
    timeMs: number;
  }): void {
    const event: MidiEvent = {
      type: "noteon",
      channel: 9,
      note,
      velocity,
      time: timeMs,
    };
    for (const listener of [...this.listeners]) listener(event, "Clavier");
  }

  /** Préviens quand la liste des entrées change ; renvoie le désabonnement. */
  onDevicesChange(cb: DevicesListener): () => void {
    this.devicesListeners.add(cb);
    return () => {
      this.devicesListeners.delete(cb);
    };
  }

  private attach(): void {
    const access = this.access;
    if (!access) return;
    const names: string[] = [];
    for (const input of access.inputs.values()) {
      const name = input.name ?? input.id;
      names.push(name);
      input.onmidimessage = (e: MIDIMessageEvent) => this.handleMessage(name, e);
    }
    this.names = names;
    for (const cb of [...this.devicesListeners]) cb();
  }

  private handleMessage(deviceName: string, e: MIDIMessageEvent): void {
    if (!e.data) return;
    const event = parseMidiMessage(e.data, e.timeStamp);
    if (!event) return;
    if (event.type === "noteon") {
      const hit = padForInputNote(event.note);
      // La pédale de charleston peut sonner en même temps qu'un coup de baguette sur la charleston.
      const key = hit ? (hit.articulation === "pedal" ? "hihat-pedal" : hit.pad) : `note-${event.note}`;
      if (!this.retrigger(key, event.time) || !this.crosstalk(event.time, event.velocity)) {
        this._ghostCount++;
        return;
      }
    }
    for (const listener of [...this.listeners]) listener(event, deviceName);
  }
}

export const midiHub = new MidiHub();
