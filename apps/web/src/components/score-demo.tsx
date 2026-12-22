/**
 * Démo d'intégration alphaTab : affiche un exercice écrit en alphaTex (noms de
 * pads du TD-4) et le joue avec le synthé intégré, le métronome et le décompte.
 * Ce même rendu servira pour les exercices générés et les fichiers Guitar Pro.
 */
import { useEffect, useRef, useState } from "preact/hooks";
import * as alphaTab from "@coderline/alphatab";
import { drumTex } from "@laurent/core";

const GROOVE = drumTex({
  title: "Groove punk : croches + break",
  tempo: 120,
  body: [
    "(K C).8 H.8 (S H).8 H.8 (K H).8 (K H).8 (S H).8 H.8 |",
    "(K H).8 H.8 (S H).8 H.8 (K H).8 (K H).8 (S H).8 H.8 |",
    "(K H).8 H.8 (S H).8 H.8 (K H).8 (K H).8 (S H).8 HO.8 |",
    "S.16 S.16 S.16 S.16 T1.16 T1.16 T2.16 T2.16 T3.16 T3.16 T3.16 T3.16 (K C).4 |",
  ].join(" "),
});

export function ScoreDemo() {
  const host = useRef<HTMLDivElement>(null);
  const api = useRef<alphaTab.AlphaTabApi | null>(null);
  const [ready, setReady] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(100);
  const [click, setClick] = useState(true);

  useEffect(() => {
    if (!host.current) return;
    const a = new alphaTab.AlphaTabApi(host.current, {
      core: { fontDirectory: "/font/" },
      display: { staveProfile: "Score", scale: 1.2 },
      player: {
        playerMode: "EnabledSynthesizer",
        soundFont: "/soundfont/sonivox.sf2",
        scrollElement: host.current.parentElement ?? undefined,
      },
    });
    a.playerReady.on(() => setReady(true));
    a.playerStateChanged.on((e) => setPlaying(e.state === alphaTab.synth.PlayerState.Playing));
    a.tex(GROOVE);
    a.metronomeVolume = 1;
    a.countInVolume = 1;
    a.isLooping = true;
    api.current = a;
    return () => {
      a.destroy();
      api.current = null;
    };
  }, []);

  useEffect(() => {
    if (api.current) api.current.playbackSpeed = speed / 100;
  }, [speed]);

  useEffect(() => {
    if (api.current) api.current.metronomeVolume = click ? 1 : 0;
  }, [click]);

  return (
    <div class="flex-1 flex flex-col min-h-0">
      <div class="flex flex-wrap items-center gap-4 p-4 border-b border-[var(--color-border)]">
        <button
          class="px-4 py-2 rounded bg-[var(--color-accent)] text-black font-bold disabled:opacity-40"
          disabled={!ready}
          onClick={() => api.current?.playPause()}
        >
          {!ready ? "Chargement du son…" : playing ? "Pause" : "Lecture"}
        </button>
        <label class="flex items-center gap-2 text-sm">
          Tempo {Math.round(120 * (speed / 100))} BPM
          <input type="range" min={50} max={150} step={5} value={speed} onInput={(e) => setSpeed(+e.currentTarget.value)} />
        </label>
        <label class="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={click} onChange={(e) => setClick(e.currentTarget.checked)} />
          Métronome
        </label>
        <span class="text-xs text-[var(--color-text-dim)]">Lecture en boucle, décompte d'une mesure.</span>
      </div>
      {/* alphaTab dessine une partition sur fond clair */}
      <div class="flex-1 overflow-auto bg-white text-black">
        <div ref={host} />
      </div>
    </div>
  );
}
