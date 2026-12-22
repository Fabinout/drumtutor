/** Décodage des messages MIDI bruts (indépendant de Web MIDI). */

export type MidiEvent =
  | { type: "noteon"; channel: number; note: number; velocity: number; time: number }
  | { type: "noteoff"; channel: number; note: number; time: number }
  | { type: "cc"; channel: number; controller: number; value: number; time: number }
  | { type: "aftertouch"; channel: number; note: number; value: number; time: number };

/**
 * @param data octets du message (status + données)
 * @param time horodatage en ms, dans l'horloge `performance.now()` pour Web MIDI
 * @returns l'événement décodé, ou `undefined` pour les messages ignorés
 *          (horloge MIDI, active sensing, sysex…)
 */
export function parseMidiMessage(data: ArrayLike<number>, time: number): MidiEvent | undefined {
  if (data.length < 2) return undefined;
  const status = data[0] & 0xf0;
  const channel = data[0] & 0x0f;
  const d1 = data[1];
  const d2 = data.length > 2 ? data[2] : 0;
  switch (status) {
    case 0x90:
      return d2 > 0
        ? { type: "noteon", channel, note: d1, velocity: d2, time }
        : { type: "noteoff", channel, note: d1, time };
    case 0x80:
      return { type: "noteoff", channel, note: d1, time };
    case 0xa0:
      return { type: "aftertouch", channel, note: d1, value: d2, time };
    case 0xb0:
      return { type: "cc", channel, controller: d1, value: d2, time };
    default:
      return undefined;
  }
}
