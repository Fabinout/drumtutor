/**
 * Curseur de lecture sur la partition : une barre verticale qui suit le temps
 * joué par le métronome (comme un curseur de lecture Guitar Pro).
 *
 * Les positions viennent des bornes de rendu d'alphaTab (ancre par temps et
 * ancre de fin de mesure) ; le déplacement se fait par `transform` pour ne
 * jamais déclencher de recalcul de mise en page.
 */
import { useEffect, useRef } from "preact/hooks";
import type * as alphaTab from "@coderline/alphatab";

/** Durée d'une noire en ticks MIDI. */
const QUARTER_TICKS = 960;

export interface CursorAnchor {
  tick: number;
  x: number;
  y: number;
  h: number;
  /** Index du système (ligne de portée) à laquelle appartient l'ancre. */
  system: number;
  /** Vrai pour l'ancre de fin de mesure (bord droit de la mesure). */
  barEnd: boolean;
}

export interface CursorGeometry {
  anchors: CursorAnchor[];
  /** Durée d'une répétition, en ticks. */
  loopTicks: number;
}

export interface CursorPosition {
  x: number;
  y: number;
  h: number;
}

/** Horloge de la prise en cours, lue à chaque image. */
export interface PlaybackTiming {
  /** Temps (performance.now) du premier temps après le décompte, null pendant le décompte. */
  t0Ms: number | null;
  bpm: number;
}

export interface UseScoreCursorOptions {
  apiRef: { current: alphaTab.AlphaTabApi | null };
  sessionRef: { current: PlaybackTiming | null };
  /** Vrai pendant la prise : le curseur n'est visible que pendant la prise. */
  running: boolean;
}

/**
 * Construit les ancres du curseur à partir des bornes de rendu d'alphaTab.
 * Une ancre par temps (position sur les notes) plus une ancre au bord droit de
 * chaque mesure. Les ancres sont triées par tick, dans l'ordre de lecture.
 */
export function buildCursorGeometry(
  lookup: alphaTab.rendering.BoundsLookup,
  score: alphaTab.model.Score,
): CursorGeometry {
  const anchors: CursorAnchor[] = [];
  let loopTicks = 0;

  for (let systemIndex = 0; systemIndex < lookup.staffSystems.length; systemIndex++) {
    const system = lookup.staffSystems[systemIndex];
    if (!system) continue;
    for (const masterBarBounds of system.bars) {
      const masterBar = score.masterBars[masterBarBounds.index];
      if (!masterBar) continue;
      const line = masterBarBounds.lineAlignedBounds;
      const y = line.h > 0 ? line.y : masterBarBounds.realBounds.y;
      const h = line.h > 0 ? line.h : masterBarBounds.realBounds.h;
      const barBounds = masterBarBounds.bars[0];

      if (barBounds) {
        for (const beatBounds of barBounds.beats) {
          anchors.push({
            tick: beatBounds.beat.absolutePlaybackStart,
            x: beatBounds.onNotesX,
            y,
            h,
            system: systemIndex,
            barEnd: false,
          });
        }
      }

      const bounds = barBounds ? barBounds.realBounds : masterBarBounds.realBounds;
      const endTick = masterBar.start + masterBar.calculateDuration();
      anchors.push({
        tick: endTick,
        x: bounds.x + bounds.w,
        y,
        h,
        system: systemIndex,
        barEnd: true,
      });
      loopTicks = Math.max(loopTicks, endTick);
    }
  }

  // Tri stable : à tick égal, l'ordre de lecture (fin de mesure puis temps
  // suivant) est conservé.
  anchors.sort((a, b) => a.tick - b.tick);
  return { anchors, loopTicks };
}

/** Position horizontale et verticale du curseur pour un tick donné dans la boucle. */
export function positionAtTick(
  geometry: CursorGeometry,
  tick: number,
): CursorPosition | null {
  const { anchors, loopTicks } = geometry;
  if (anchors.length === 0 || loopTicks <= 0) return null;

  let wrapped = tick % loopTicks;
  if (wrapped < 0) wrapped += loopTicks;

  // Dernière ancre dont le tick est <= au tick courant.
  let index = 0;
  for (let i = 0; i < anchors.length; i++) {
    const anchor = anchors[i];
    if (!anchor) break;
    if (anchor.tick <= wrapped) index = i;
    else break;
  }

  const current = anchors[index];
  if (!current) return null;
  const next = anchors[index + 1];
  if (!next || next.tick <= current.tick) {
    return { x: current.x, y: current.y, h: current.h };
  }

  const ratio = Math.min(1, Math.max(0, (wrapped - current.tick) / (next.tick - current.tick)));

  if (next.system !== current.system) {
    // Passage à la ligne suivante : on rejoint le bord droit de la mesure
    // de la ligne courante.
    let lineEnd = current;
    for (let i = index + 1; i < anchors.length; i++) {
      const anchor = anchors[i];
      if (!anchor || anchor.system !== current.system) break;
      if (anchor.barEnd) lineEnd = anchor;
    }
    return {
      x: current.x + (lineEnd.x - current.x) * ratio,
      y: current.y,
      h: current.h,
    };
  }

  return {
    x: current.x + (next.x - current.x) * ratio,
    y: current.y,
    h: current.h,
  };
}

/** Tick (dans la boucle) à l'instant `nowMs`, au tempo de la prise. */
export function tickAt(
  nowMs: number,
  timing: PlaybackTiming,
  loopTicks: number,
): number {
  if (timing.t0Ms === null || nowMs < timing.t0Ms) return 0;
  const raw = ((nowMs - timing.t0Ms) * timing.bpm * QUARTER_TICKS) / 60000;
  return loopTicks > 0 ? raw % loopTicks : raw;
}

/**
 * Hook du curseur de lecture : à attacher au div du curseur, positionné en
 * absolu dans un parent `position: relative` qui contient le host d'alphaTab.
 */
export function useScoreCursor({ apiRef, sessionRef, running }: UseScoreCursorOptions) {
  const cursorRef = useRef<HTMLDivElement>(null);
  const geometryRef = useRef<CursorGeometry>({ anchors: [], loopTicks: 0 });

  // Reconstruit les ancres après chaque rendu de la partition.
  useEffect(() => {
    const api = apiRef.current;
    if (!api) return;
    const rebuild = () => {
      const lookup = api.renderer.boundsLookup ?? api.boundsLookup;
      const score = api.score;
      geometryRef.current =
        lookup && score
          ? buildCursorGeometry(lookup, score)
          : { anchors: [], loopTicks: 0 };
    };
    rebuild();
    const unsubscribe = api.postRenderFinished.on(rebuild);
    return () => {
      unsubscribe();
    };
  }, []);

  // Boucle d'animation pendant la prise uniquement.
  useEffect(() => {
    const el = cursorRef.current;
    if (!el) return;
    if (!running) {
      el.style.display = "none";
      return;
    }
    let raf = 0;
    const frame = () => {
      const timing = sessionRef.current;
      const geometry = geometryRef.current;
      const position =
        timing !== null
          ? positionAtTick(geometry, tickAt(performance.now(), timing, geometry.loopTicks))
          : null;
      if (position) {
        el.style.display = "block";
        el.style.height = `${position.h}px`;
        el.style.transform = `translate(${position.x - 1}px, ${position.y}px)`;
      } else {
        el.style.display = "none";
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      el.style.display = "none";
    };
  }, [running]);

  return cursorRef;
}
