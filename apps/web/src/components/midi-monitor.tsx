/**
 * Moniteur MIDI : vérifie la connexion du TD-4 (via l'UM-1EX) et le numéro de
 * note de chaque pad. Les notes non reconnues sont signalées pour corriger le
 * profil de kit.
 */
import { useEffect, useRef, useState } from "preact/hooks";
import {
  HIHAT_PEDAL_CC,
  TD4_PADS,
  padForInputNote,
  parseMidiMessage,
  type MidiEvent,
  type PadId,
} from "@laurent/core";

interface Row {
  id: number;
  event: MidiEvent;
  device: string;
  /** Écart avec le note on précédent, en ms. */
  deltaMs?: number;
}

const MAX_ROWS = 60;

export function MidiMonitor() {
  const [error, setError] = useState<string | null>(null);
  const [inputs, setInputs] = useState<string[]>([]);
  const [rows, setRows] = useState<Row[]>([]);
  const [counts, setCounts] = useState<Partial<Record<PadId, number>>>({});
  const [flash, setFlash] = useState<{ pad: PadId; velocity: number; n: number } | null>(null);
  const [hhPedal, setHhPedal] = useState<number | null>(null);
  const [unknown, setUnknown] = useState<number[]>([]);
  const seq = useRef(0);
  const lastNoteOn = useRef<number | null>(null);

  useEffect(() => {
    if (!navigator.requestMIDIAccess) {
      setError("Ce navigateur ne gère pas Web MIDI. Utilise Chrome ou Edge.");
      return;
    }
    let access: MIDIAccess | null = null;

    const onMessage = (device: string) => (e: MIDIMessageEvent) => {
      if (!e.data) return;
      const event = parseMidiMessage(e.data, e.timeStamp);
      if (!event) return;

      let deltaMs: number | undefined;
      if (event.type === "noteon") {
        if (lastNoteOn.current !== null) deltaMs = event.time - lastNoteOn.current;
        lastNoteOn.current = event.time;
        const hit = padForInputNote(event.note);
        if (hit) {
          setCounts((c) => ({ ...c, [hit.pad]: (c[hit.pad] ?? 0) + 1 }));
          setFlash({ pad: hit.pad, velocity: event.velocity, n: ++seq.current });
        } else {
          setUnknown((u) => (u.includes(event.note) ? u : [...u, event.note].sort((a, b) => a - b)));
        }
      } else if (event.type === "cc" && event.controller === HIHAT_PEDAL_CC) {
        setHhPedal(event.value);
        return; // le CC4 arrive en rafale : on ne l'ajoute pas au journal
      }
      setRows((r) => [{ id: ++seq.current, event, device, deltaMs }, ...r].slice(0, MAX_ROWS));
    };

    const attach = () => {
      if (!access) return;
      const names: string[] = [];
      for (const input of access.inputs.values()) {
        const name = input.name ?? input.id;
        names.push(name);
        input.onmidimessage = onMessage(name);
      }
      setInputs(names);
    };

    navigator
      .requestMIDIAccess()
      .then((a) => {
        access = a;
        attach();
        a.onstatechange = attach;
      })
      .catch((e: unknown) => setError(`Accès MIDI refusé : ${String(e)}`));

    return () => {
      if (!access) return;
      access.onstatechange = null;
      for (const input of access.inputs.values()) input.onmidimessage = null;
    };
  }, []);

  return (
    <div class="flex-1 overflow-auto p-6 space-y-6">
      <header class="space-y-1">
        <h1 class="text-xl font-bold">Moniteur MIDI</h1>
        <p class="text-sm text-[var(--color-text-dim)]">
          Tape chaque pad du TD-4 : la case correspondante doit s'allumer. Une note « inconnue » veut
          dire que le mapping est à corriger.
        </p>
        {error ? (
          <p class="text-[var(--color-red)]">{error}</p>
        ) : (
          <p class="text-sm">
            Entrées MIDI :{" "}
            {inputs.length ? (
              <span class="text-[var(--color-green)]">{inputs.join(", ")}</span>
            ) : (
              <span class="text-[var(--color-orange)]">aucune (branche l'UM-1EX sur MIDI OUT du TD-4)</span>
            )}
          </p>
        )}
      </header>

      <section class="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {TD4_PADS.map((pad) => {
          const active = flash?.pad === pad.id;
          return (
            <div
              key={active ? `${pad.id}-${flash!.n}` : pad.id}
              class={`rounded-lg border p-4 ${active ? "pad-flash border-[var(--color-accent)]" : "border-[var(--color-border)]"} bg-[var(--color-surface)]`}
            >
              <div class="text-lg font-bold">{pad.label}</div>
              <div class="text-xs text-[var(--color-text-dim)]">
                {Object.entries(pad.notes)
                  .map(([art, n]) => `${art} ${n}`)
                  .join(" · ")}
              </div>
              <div class="mt-2 text-sm">
                {counts[pad.id] ?? 0} coups
                {active && <span class="ml-2 text-[var(--color-accent)]">vél. {flash!.velocity}</span>}
              </div>
            </div>
          );
        })}
      </section>

      <section class="flex flex-wrap gap-6 items-center text-sm">
        <div class="flex items-center gap-2">
          <span>Pédale de charleston (CC4)</span>
          <div class="w-40 h-3 rounded bg-[var(--color-border)] overflow-hidden">
            <div class="h-full bg-[var(--color-blue)]" style={{ width: `${((hhPedal ?? 0) / 127) * 100}%` }} />
          </div>
          <span class="w-20">{hhPedal === null ? "—" : hhPedal >= 90 ? `fermée (${hhPedal})` : `${hhPedal}`}</span>
        </div>
        {unknown.length > 0 && (
          <div class="text-[var(--color-orange)]">Notes inconnues reçues : {unknown.join(", ")}</div>
        )}
      </section>

      <section>
        <h2 class="font-bold mb-2">Journal</h2>
        <table class="w-full text-sm">
          <thead class="text-left text-[var(--color-text-dim)]">
            <tr>
              <th class="py-1">Temps (ms)</th>
              <th>Δ (ms)</th>
              <th>Type</th>
              <th>Note</th>
              <th>Pad</th>
              <th>Vélocité</th>
              <th>Canal</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ id, event, deltaMs }) => {
              const note = "note" in event ? event.note : undefined;
              const hit = note !== undefined ? padForInputNote(note) : undefined;
              return (
                <tr key={id} class="border-t border-[var(--color-border)]">
                  <td class="py-1">{event.time.toFixed(1)}</td>
                  <td>{deltaMs !== undefined ? deltaMs.toFixed(1) : ""}</td>
                  <td>{event.type}</td>
                  <td>{event.type === "cc" ? `CC${event.controller}` : note}</td>
                  <td class={hit ? "" : "text-[var(--color-orange)]"}>
                    {hit ? `${TD4_PADS.find((p) => p.id === hit.pad)!.label} (${hit.articulation})` : event.type === "noteon" ? "inconnu" : ""}
                  </td>
                  <td>{event.type === "noteon" ? event.velocity : event.type === "cc" ? event.value : ""}</td>
                  <td>{event.channel + 1}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
    </div>
  );
}
