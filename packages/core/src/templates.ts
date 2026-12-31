/**
 * Gabarits et générateurs d'exercices de batterie (binaire uniquement :
 * croches et doubles croches, pas de triolet ni de point).
 *
 * Tous les corps produits sont conçus pour passer validateDrumBody.
 */
import { mulberry32, pick } from "./rng.ts";
import type { Exercise } from "./exercise.ts";

/** Motif de grosse caisse : 8 booléens, positions des croches dans la mesure (1..4&). */
export type KickPattern = readonly boolean[];

export interface KickMotif {
  /** Libellé français affiché dans l'interface. */
  label: string;
  pattern: KickPattern;
}

function makeKick(...positions: number[]): KickPattern {
  return Array.from({ length: 8 }, (_, i) => positions.includes(i));
}

/** Motifs de grosse caisse binaires classiques (rock, punk, hard rock). */
export const KICK_PATTERNS: Record<string, KickMotif> = {
  "1-3": { label: "1 et 3", pattern: makeKick(0, 4) },
  "1-3&-3": { label: "1, 3 et 3&", pattern: makeKick(0, 4, 5) },
  "1&-3": { label: "1& et 3", pattern: makeKick(0, 1, 4) },
  "punk": { label: "punk : 1, 2& et 3", pattern: makeKick(0, 3, 4) },
  "four-on-the-floor": { label: "four on the floor : tous les temps", pattern: makeKick(0, 2, 4, 6) },
  "1-1&-3-3&": { label: "1, 1&, 3 et 3&", pattern: makeKick(0, 1, 4, 5) },
  "1-3-4": { label: "1, 3 et 4", pattern: makeKick(0, 4, 6) },
  "1-2&-3-4": { label: "1, 2&, 3 et 4", pattern: makeKick(0, 3, 4, 6) },
};

/** Accord si plusieurs notes, note seule sinon. */
function chord(notes: readonly string[]): string {
  return notes.length === 1 ? `${notes[0]}` : `(${notes.join(" ")})`;
}

export interface GrooveOptions {
  hand: "H8" | "H16" | "R8";
  kick: KickPattern;
  /** Dernière croche de la dernière mesure ouverte (HO au lieu de H). */
  openOn4and?: boolean;
  /** Premier coup de la première mesure sur le crash (C au lieu de H/R). */
  crashOn1?: boolean;
  /** Nombre de mesures (1 par défaut). */
  bars?: number;
}

/** Construit un groove en 4/4 : caisse claire sur 2 et 4, grosse caisse selon le motif. */
export function grooveBody(opts: GrooveOptions): string {
  const { hand, kick, openOn4and = false, crashOn1 = false, bars = 1 } = opts;
  if (bars < 1) throw new Error("grooveBody : il faut au moins une mesure");
  if (kick.length !== 8) {
    throw new Error("grooveBody : le motif de grosse caisse doit compter 8 positions");
  }

  const out: string[] = [];
  for (let bar = 0; bar < bars; bar++) {
    const isFirst = bar === 0;
    const isLast = bar === bars - 1;
    const cells: string[] = [];

    if (hand === "H16") {
      for (let s = 0; s < 16; s++) {
        const notes: string[] = [];
        const eighth = Math.floor(s / 2);
        // Grosse caisse et caisse claire sont sur la grille des croches.
        if (s % 2 === 0 && kick[eighth]) notes.push("K");
        if (s === 4 || s === 12) notes.push("S");
        let cymbal = "H";
        if (crashOn1 && isFirst && s === 0) cymbal = "C";
        else if (openOn4and && isLast && s === 14) cymbal = "HO";
        notes.push(cymbal);
        cells.push(`${chord(notes)}.16`);
      }
    } else {
      for (let e = 0; e < 8; e++) {
        const notes: string[] = [];
        if (kick[e]) notes.push("K");
        if (e === 2 || e === 6) notes.push("S");
        let cymbal = hand === "R8" ? "R" : "H";
        if (crashOn1 && isFirst && e === 0) cymbal = "C";
        else if (openOn4and && isLast && hand === "H8" && e === 7) cymbal = "HO";
        notes.push(cymbal);
        cells.push(`${chord(notes)}.8`);
      }
    }
    out.push(cells.join(" "));
  }

  return `${out.join(" | ")} |`;
}

interface TexToken {
  text: string;
  /** Durée en noires. */
  beats: number;
}

/** Découpe une mesure alphaTex en jetons (notes, accords, silences), sans casser les accords. */
function tokenizeBar(bar: string): TexToken[] {
  const texts: string[] = [];
  let current = "";
  let depth = 0;
  for (const char of bar) {
    if (char === "(") {
      depth++;
      current += char;
    } else if (char === ")") {
      depth = Math.max(0, depth - 1);
      current += char;
    } else if ((/\s/.test(char) || char === "|") && depth === 0) {
      if (current !== "") {
        texts.push(current);
        current = "";
      }
    } else {
      current += char;
    }
  }
  if (current !== "") texts.push(current);

  return texts.map((text) => {
    const match = /\.(\d+)$/.exec(text);
    const duration = match ? Number(match[1]) : 4;
    return { text, beats: 4 / duration };
  });
}

/** Garde les jetons contenus entièrement dans [fromBeat, toBeat). */
function sliceBeats(tokens: readonly TexToken[], fromBeat: number, toBeat: number): string[] {
  const result: string[] = [];
  let pos = 0;
  for (const token of tokens) {
    const start = pos;
    const end = pos + token.beats;
    pos = end;
    if (end <= fromBeat + 1e-9 || start >= toBeat - 1e-9) continue;
    if (start < fromBeat - 1e-9 || end > toBeat + 1e-9) {
      throw new Error("fillBody : le groove doit être aligné sur les temps découpés");
    }
    result.push(token.text);
  }
  return result;
}

function fillVoice(voices: readonly string[], index: number, count: number): string {
  const total = voices.length;
  if (count <= total) return `${voices[index]}`;
  const voiceIndex = Math.min(total - 1, Math.floor((index * total) / count));
  return `${voices[voiceIndex]}`;
}

export type FillVoice = "S" | "T1" | "T2" | "T3";

export interface FillOptions {
  /** Une mesure de groove (corps alphaTex). */
  groove: string;
  /** Nombre de temps du break (les derniers de la 4e mesure). */
  fillBeats: 1 | 2;
  /** Fûts du break, dans l'ordre de la descente. */
  voices: readonly FillVoice[];
  /** Subdivision du break : croches ou doubles croches. */
  subdivision: 8 | 16;
}

/**
 * 3 mesures de groove, une 4e mesure dont les derniers temps sont un break
 * descendant, puis une 5e mesure qui retombe sur le 1 avec (K C).8 avant de
 * reprendre le groove.
 */
export function fillBody(opts: FillOptions): string {
  const { groove, fillBeats, voices, subdivision } = opts;
  if (voices.length === 0) throw new Error("fillBody : il faut au moins un fût dans le break");

  const grooveBar = groove.replace(/\|/g, " ").trim();
  const tokens = tokenizeBar(grooveBar);
  const head = sliceBeats(tokens, 0, 4 - fillBeats).join(" ");
  const tail = sliceBeats(tokens, 0.5, 4).join(" ");

  const count = fillBeats * (subdivision === 16 ? 4 : 2);
  const fillNotes: string[] = [];
  for (let i = 0; i < count; i++) {
    fillNotes.push(`${fillVoice(voices, i, count)}.${subdivision}`);
  }

  const fillBar = `${head} ${fillNotes.join(" ")}`.trim();
  const fifthBar = `(K C).8 ${tail}`.trim();
  return `${grooveBar} | ${grooveBar} | ${grooveBar} | ${fillBar} | ${fifthBar} |`;
}

export type RudimentKind =
  | "singles"
  | "doubles"
  | "paradiddle"
  | "invertedParadiddle"
  | "accents";

export interface RudimentOptions {
  /** Grosse caisse sur chaque noire : (S K).16 sur les temps. */
  kickOnQuarters?: boolean;
}

export interface RudimentResult {
  body: string;
  sticking: string;
}

const STICKING_PATTERNS: Record<Exclude<RudimentKind, "accents">, string> = {
  singles: "DGDG",
  doubles: "DDGG",
  paradiddle: "DGDDGDGG",
  invertedParadiddle: "DGGDGDDG",
};

function formatSticking(chars: readonly string[]): string {
  const groups: string[] = [];
  for (let i = 0; i < chars.length; i += 4) {
    groups.push(chars.slice(i, i + 4).join(" "));
  }
  return groups.join(" ");
}

/** Rudiment en doubles croches sur caisse claire, avec doigté. */
export function rudimentBody(
  kind: RudimentKind,
  bars = 2,
  opts: RudimentOptions = {},
): RudimentResult {
  if (bars < 1) throw new Error("rudimentBody : il faut au moins une mesure");
  const { kickOnQuarters = false } = opts;
  const total = bars * 16;
  const pattern = kind === "accents" ? STICKING_PATTERNS.singles : STICKING_PATTERNS[kind];

  const chars: string[] = [];
  for (let i = 0; i < total; i++) {
    let char = pattern[i % pattern.length];
    if (kind === "accents") {
      // Accent (préfixe « > ») sur la première note de chaque temps, sans accent dans l'alphaTex.
      if (i % 4 === 0) char = `>${char}`;
    }
    chars.push(char);
  }

  const outBars: string[] = [];
  for (let bar = 0; bar < bars; bar++) {
    const tokens: string[] = [];
    for (let i = 0; i < 16; i++) {
      if (kickOnQuarters && i % 4 === 0) tokens.push("(S K).16");
      else tokens.push("S.16");
    }
    outBars.push(`${tokens.join(" ")} |`);
  }

  return {
    body: outBars.join(" "),
    sticking: formatSticking(chars),
  };
}

export type ReadingOstinato = "none" | "hihat8" | "hihat8kick13";

export interface ReadingOptions {
  level: 1 | 2 | 3;
  /** Nombre de mesures (4 par défaut). */
  bars?: number;
  ostinato?: ReadingOstinato;
}

interface CellNote {
  snare: boolean;
  /** Valeur de note alphaTex : 4 (noire), 8 (croche), 16 (double). */
  dur: 4 | 8 | 16;
}

type Cell = readonly CellNote[];

function cell(...items: ReadonlyArray<readonly [boolean, 4 | 8 | 16]>): Cell {
  return items.map(([snare, dur]) => ({ snare, dur }));
}

const CELLS_L1: readonly Cell[] = [
  cell([true, 4]), // noire
  cell([true, 8], [true, 8]), // deux croches
  cell([true, 8], [false, 8]), // croche + silence
  cell([false, 8], [true, 8]), // silence + croche
];

const CELLS_L2: readonly Cell[] = [
  ...CELLS_L1,
  cell([true, 16], [true, 16], [true, 16], [true, 16]), // quatre doubles
  cell([true, 8], [true, 16], [true, 16]), // croche + deux doubles
  cell([true, 16], [true, 16], [true, 8]), // deux doubles + croche
];

const CELLS_L3: readonly Cell[] = [
  ...CELLS_L2,
  cell([true, 16], [true, 8], [true, 16]), // double + croche + double
  cell([false, 16], [true, 16], [true, 16], [true, 16]), // silence double + trois doubles
  cell([true, 16], [false, 16], [true, 8]), // double + silence double + croche
];

interface Segment {
  /** Position en doubles croches dans le temps (0..3). */
  start: number;
  end: number;
  snare: boolean;
}

/** Découpe une cellule d'un temps en segments, coupés aux frontières demandées. */
function cellSegments(cellNotes: Cell, cuts: readonly number[]): Segment[] {
  const segments: Segment[] = [];
  const sortedCuts = [...cuts].sort((a, b) => a - b);
  let slot = 0;
  for (const note of cellNotes) {
    const length = 16 / note.dur;
    const end = slot + length;
    let partStart = slot;
    let firstPart = true;
    for (const cut of sortedCuts) {
      if (cut <= partStart || cut >= end) continue;
      segments.push({ start: partStart, end: cut, snare: firstPart ? note.snare : false });
      partStart = cut;
      firstPart = false;
    }
    segments.push({ start: partStart, end, snare: firstPart ? note.snare : false });
    slot = end;
  }
  return segments;
}

function emitCell(cellNotes: Cell, beatInBar: number, ostinato: ReadingOstinato): string {
  if (ostinato === "none") {
    return cellNotes.map((n) => `${n.snare ? "S" : "r"}.${n.dur}`).join(" ");
  }

  const withKick = ostinato === "hihat8kick13";
  // Le charleston en croches tombe sur les doubles croches 0 et 2 : on coupe les
  // durées plus longues à la double croche 2 pour que les accords tombent juste.
  const segments = cellSegments(cellNotes, [2]);
  const tokens: string[] = [];
  for (const segment of segments) {
    const length = segment.end - segment.start;
    if (length !== 1 && length !== 2 && length !== 4) {
      throw new Error("readingBody : durée de segment inattendue");
    }
    const dur = (16 / length) as 4 | 8 | 16;
    const notes: string[] = [];
    const startsBeat = segment.start === 0;
    const startsHihat = segment.start === 0 || segment.start === 2;
    if (withKick && startsBeat && (beatInBar === 0 || beatInBar === 2)) notes.push("K");
    if (segment.snare) notes.push("S");
    if (startsHihat) notes.push("H");
    tokens.push(notes.length === 0 ? `r.${dur}` : `${chord(notes)}.${dur}`);
  }
  return tokens.join(" ");
}

/**
 * Lecture rythmique binaire « façon Agostini » sur caisse claire.
 * Chaque temps est une cellule tirée au hasard (mulberry32) selon le niveau.
 * Même graine => même corps.
 */
export function readingBody(seed: number, opts: ReadingOptions): string {
  const { level, bars = 4, ostinato = "none" } = opts;
  if (bars < 1) throw new Error("readingBody : il faut au moins une mesure");
  const pool = level === 1 ? CELLS_L1 : level === 2 ? CELLS_L2 : CELLS_L3;
  const rnd = mulberry32(seed);
  const outBars: string[] = [];
  for (let bar = 0; bar < bars; bar++) {
    const beats: string[] = [];
    for (let beat = 0; beat < 4; beat++) {
      beats.push(emitCell(pick(rnd, pool), beat, ostinato));
    }
    outBars.push(beats.join(" "));
  }
  return `${outBars.join(" | ")} |`;
}

export interface EnduranceOptions {
  bars: number;
  hand: "H8" | "R8";
  kick: KickPattern;
}

/** Groove strictement répété, sans variation, pour l'endurance à tempo élevé. */
export function enduranceBody(opts: EnduranceOptions): string {
  return grooveBody({ hand: opts.hand, kick: opts.kick, bars: opts.bars });
}

function kick(name: string): KickPattern {
  const motif = KICK_PATTERNS[name];
  if (!motif) throw new Error(`Motif de grosse caisse inconnu : ${name}`);
  return motif.pattern;
}

const PASS_STANDARD = { minScore: 85, consecutive: 2 };
const PASS_READING = { minScore: 80, consecutive: 2 };

function passOf(pass: { minScore: number; consecutive: number }): { minScore: number; consecutive: number } {
  return { ...pass };
}

/** Catalogue progressif d'exercices (déterministe). */
export function buildCatalog(): Exercise[] {
  const exercises: Exercise[] = [];

  // --- Grooves ---
  exercises.push(
    {
      id: "time-noires-hk",
      title: "Noires : charleston et grosse caisse",
      category: "rudiment",
      level: 1,
      focus:
        "Charleston et grosse caisse ensemble sur chaque clic, rien d'autre. Compte les doubles croches à voix haute (1-e-et-a) pour remplir le vide et ne pas anticiper.",
      body: "(K H).4 (K H).4 (K H).4 (K H).4 | (K H).4 (K H).4 (K H).4 (K H).4 |",
      tempo: { start: 60, target: 120, stepUp: 5, stepDown: 5 },
      pass: passOf(PASS_STANDARD),
      tags: ["placement", "tempo-lent", "charleston"],
    },
    {
      id: "groove-h8-1-3",
      title: "Groove rock : grosse caisse sur 1 et 3",
      category: "groove",
      level: 1,
      focus:
        "Charleston en croches, caisse claire sur 2 et 4, grosse caisse sur 1 et 3. Garde le tempo strictement constant.",
      body: grooveBody({ hand: "H8", kick: kick("1-3") }),
      tempo: { start: 70, target: 140, stepUp: 5, stepDown: 5 },
      pass: passOf(PASS_STANDARD),
      tags: ["groove", "rock", "charleston"],
    },
    {
      id: "groove-h8-1-3-4",
      title: "Groove rock : grosse caisse sur 1, 3 et 4",
      category: "groove",
      level: 2,
      focus:
        "Ajoute la grosse caisse sur le 4 sans déplacer le 2 et le 4 de la caisse claire. Le charleston reste en croches régulières.",
      body: grooveBody({ hand: "H8", kick: kick("1-3-4") }),
      tempo: { start: 75, target: 150, stepUp: 5, stepDown: 5 },
      pass: passOf(PASS_STANDARD),
      tags: ["groove", "rock", "grosse-caisse"],
    },
    {
      id: "groove-h8-four-on-the-floor",
      title: "Four on the floor",
      category: "groove",
      level: 2,
      focus:
        "Grosse caisse sur chaque temps, caisse claire sur 2 et 4, charleston en croches. Travaille l'indépendance pied droit / main droite.",
      body: grooveBody({ hand: "H8", kick: kick("four-on-the-floor") }),
      tempo: { start: 75, target: 150, stepUp: 5, stepDown: 5 },
      pass: passOf(PASS_STANDARD),
      tags: ["groove", "rock", "four-on-the-floor"],
    },
    {
      id: "groove-h8-1-et-3",
      title: "Groove syncopé : grosse caisse sur 1& et 3",
      category: "groove",
      level: 2,
      focus:
        "Grosse caisse sur le 1& et le 3. La syncope tombe juste entre le 1 et le 2 : reste calé sur le charleston.",
      body: grooveBody({ hand: "H8", kick: kick("1&-3") }),
      tempo: { start: 75, target: 155, stepUp: 5, stepDown: 5 },
      pass: passOf(PASS_STANDARD),
      tags: ["groove", "rock", "syncope"],
    },
    {
      id: "groove-h8-punk",
      title: "Groove punk : grosse caisse sur 1, 2& et 3",
      category: "groove",
      level: 3,
      focus:
        "Motif punk caractéristique : grosse caisse sur 1, 2& et 3. Le 2 et le 4 de la caisse claire doivent rester les repères.",
      body: grooveBody({ hand: "H8", kick: kick("punk") }),
      tempo: { start: 80, target: 170, stepUp: 5, stepDown: 5 },
      pass: passOf(PASS_STANDARD),
      tags: ["groove", "punk", "syncope"],
    },
    {
      id: "groove-h8-1-3-et-3",
      title: "Groove rock : grosse caisse sur 1, 3 et 3&",
      category: "groove",
      level: 3,
      focus:
        "Double coup de grosse caisse sur 3 et 3& : garde la même force sur les deux frappes et ne retarde pas le 4.",
      body: grooveBody({ hand: "H8", kick: kick("1-3&-3") }),
      tempo: { start: 80, target: 170, stepUp: 5, stepDown: 5 },
      pass: passOf(PASS_STANDARD),
      tags: ["groove", "rock", "double-grosse-caisse"],
    },
    {
      id: "groove-h8-1-1et-3-3et",
      title: "Groove hard rock : grosse caisse sur 1, 1&, 3 et 3&",
      category: "groove",
      level: 4,
      focus:
        "Grosse caisse sur 1, 1&, 3 et 3&. Les paires de croches doivent être régulières et le charleston ne doit pas bouger.",
      body: grooveBody({ hand: "H8", kick: kick("1-1&-3-3&") }),
      tempo: { start: 85, target: 185, stepUp: 5, stepDown: 5 },
      pass: passOf(PASS_STANDARD),
      tags: ["groove", "hard-rock", "grosse-caisse"],
    },
    {
      id: "groove-r8-1-3",
      title: "Groove à la ride : grosse caisse sur 1 et 3",
      category: "groove",
      level: 3,
      focus:
        "Même groove de base mais à la ride en croches. Cherche un rebond régulier de la baguette droite et un son de ride homogène.",
      body: grooveBody({ hand: "R8", kick: kick("1-3") }),
      tempo: { start: 80, target: 165, stepUp: 5, stepDown: 5 },
      pass: passOf(PASS_STANDARD),
      tags: ["groove", "rock", "ride"],
    },
    {
      id: "groove-h8-open-1-3",
      title: "Groove avec charleston ouvert sur 4&",
      category: "groove",
      level: 3,
      focus:
        "Charleston fermé sauf la dernière croche (4&) ouverte. Ouvre et referme la pédale de charleston sans décaler le tempo.",
      body: grooveBody({ hand: "H8", kick: kick("1-3"), openOn4and: true }),
      tempo: { start: 75, target: 155, stepUp: 5, stepDown: 5 },
      pass: passOf(PASS_STANDARD),
      tags: ["groove", "rock", "charleston-ouvert"],
    },
    {
      id: "groove-r8-punk",
      title: "Groove punk à la ride",
      category: "groove",
      level: 4,
      focus:
        "Groove punk sur la ride : grosse caisse sur 1, 2& et 3. Le 2 et le 4 de la caisse claire ancrent la mesure.",
      body: grooveBody({ hand: "R8", kick: kick("punk") }),
      tempo: { start: 80, target: 170, stepUp: 5, stepDown: 5 },
      pass: passOf(PASS_STANDARD),
      tags: ["groove", "punk", "ride"],
    },
    {
      id: "groove-h16-punk",
      title: "Groove punk en doubles croches",
      category: "groove",
      level: 4,
      focus:
        "Charleston en doubles croches, grosse caisse sur 1, 2& et 3, caisse claire sur 2 et 4. La main droite doit rester souple et régulière.",
      body: grooveBody({ hand: "H16", kick: kick("punk") }),
      tempo: { start: 80, target: 175, stepUp: 5, stepDown: 5 },
      pass: passOf(PASS_STANDARD),
      tags: ["groove", "punk", "doubles-croches"],
    },
    {
      id: "groove-h16-crash-open",
      title: "Doubles croches : crash sur le 1 et charleston ouvert sur 4&",
      category: "groove",
      level: 5,
      focus:
        "Groove en doubles croches avec crash sur le 1 et charleston ouvert sur le 4&. Garde les doubles croches régulières malgré les accents.",
      body: grooveBody({
        hand: "H16",
        kick: kick("1-3&-3"),
        crashOn1: true,
        openOn4and: true,
      }),
      tempo: { start: 85, target: 190, stepUp: 5, stepDown: 5 },
      pass: passOf(PASS_STANDARD),
      tags: ["groove", "hard-rock", "doubles-croches", "crash"],
    },
    {
      id: "ia-punk-1",
      title: "Punk de base : croches régulières",
      category: "groove",
      level: 1,
      focus:
        "Groove binaire stable : grosse caisse sur 1 et 3, caisse claire sur 2 et 4, charleston en croches. La 2e mesure ajoute une petite variation et une ouverture de charleston pour relancer.",
      body: "(K H).8 H.8 (S H).8 H.8 (K H).8 H.8 (S H).8 H.8 | (K H).8 H.8 (S H).8 H.8 (K H).8 (K H).8 S.8 HO.8 |",
      tempo: { start: 90, target: 150, stepUp: 4, stepDown: 6 },
      pass: passOf(PASS_STANDARD),
      tags: ["ia", "punk"],
    },
    {
      id: "ia-punk-2",
      title: "Punk rock : grosse caisse doublée",
      category: "groove",
      level: 2,
      focus:
        "Ajouter la grosse caisse sur le « et » des temps 1 et 3, tout en gardant le charleston et la caisse claire bien en place. Break : caisse claire puis tom aigu sur le 4& pour retomber sur le 1.",
      body: "(K H).8 (K H).8 (S H).8 H.8 (K H).8 (K H).8 (S H).8 H.8 | (K H).8 (K H).8 (S H).8 H.8 (K H).8 (K H).8 S.8 T1.8 |",
      tempo: { start: 96, target: 160, stepUp: 4, stepDown: 6 },
      pass: passOf(PASS_STANDARD),
      tags: ["ia", "punk"],
    },
    {
      id: "ia-punk-3",
      title: "Hard rock : charleston en doubles croches",
      category: "groove",
      level: 3,
      focus:
        "Tenir le charleston en doubles croches d'une main, caisse claire sur 2 et 4, grosse caisse sur 1, 3 et 3&. Le break descend en doubles croches caisse claire, tom aigu et tom médium avant de retomber sur le 1.",
      body: "(K H).16 H.16 H.16 H.16 (S H).16 H.16 H.16 H.16 (K H).16 H.16 (K H).16 H.16 (S H).16 H.16 H.16 H.16 | (K H).16 H.16 H.16 H.16 (S H).16 H.16 H.16 H.16 (K H).16 H.16 (K H).16 H.16 S.16 S.16 T1.16 T2.16 |",
      tempo: { start: 87, target: 145, stepUp: 4, stepDown: 6 },
      pass: passOf(PASS_STANDARD),
      tags: ["ia", "punk"],
    },
    {
      id: "ia-punk-4",
      title: "Punk hard rock : ride, cloche et grosse caisse syncopée",
      category: "groove",
      level: 4,
      focus:
        "Groove sur le ride avec crash sur le 1, cloche sur le 4, grosse caisse syncopée sur le 2&. La 2e mesure enchaîne un fill rapide en doubles croches caisse claire puis toms aigu, médium et grave pour retomber sur le 1.",
      body: "(K C).8 R.8 (S R).8 (K R).8 (K R).8 R.8 (S RB).8 R.8 | (K R).8 R.8 (S R).8 (K R).8 (K R).8 R.8 S.16 T1.16 T2.16 T3.16 |",
      tempo: { start: 103, target: 172, stepUp: 4, stepDown: 6 },
      pass: passOf(PASS_STANDARD),
      tags: ["ia", "punk"],
    },
  );

  // --- Breaks (fils) ---
  const groove13 = grooveBody({ hand: "H8", kick: kick("1-3") });
  const groovePunk16 = grooveBody({ hand: "H16", kick: kick("punk") });
  exercises.push(
    {
      id: "fill-1t-8-s-t1",
      title: "Break d'un temps en croches : caisse claire puis tom 1",
      category: "fill",
      level: 1,
      focus:
        "Trois mesures de groove, puis deux croches caisse claire -> tom 1 sur le 4. Le 1 suivant retombe avec grosse caisse et crash.",
      body: fillBody({ groove: groove13, fillBeats: 1, voices: ["S", "T1"], subdivision: 8 }),
      tempo: { start: 65, target: 130, stepUp: 5, stepDown: 5 },
      pass: passOf(PASS_STANDARD),
      tags: ["fill", "tom", "croches"],
    },
    {
      id: "fill-1t-s-t1",
      title: "Break d'un temps : caisse claire puis tom 1",
      category: "fill",
      level: 2,
      focus:
        "Break d'un temps en doubles croches qui descend de la caisse claire vers le tom 1. Retombe bien sur le 1 suivant.",
      body: fillBody({ groove: groove13, fillBeats: 1, voices: ["S", "T1"], subdivision: 16 }),
      tempo: { start: 70, target: 140, stepUp: 5, stepDown: 5 },
      pass: passOf(PASS_STANDARD),
      tags: ["fill", "tom-1", "doubles-croches"],
    },
    {
      id: "fill-1t-s-t1-t2",
      title: "Break d'un temps : caisse claire, tom 1, tom 2",
      category: "fill",
      level: 3,
      focus:
        "Break d'un temps en doubles croches qui descend sur tom 1 puis tom 2. Les deux derniers coups doivent être à la même hauteur que les premiers.",
      body: fillBody({ groove: groove13, fillBeats: 1, voices: ["S", "T1", "T2"], subdivision: 16 }),
      tempo: { start: 70, target: 150, stepUp: 5, stepDown: 5 },
      pass: passOf(PASS_STANDARD),
      tags: ["fill", "toms", "doubles-croches"],
    },
    {
      id: "fill-2t-8-s-t1-t2",
      title: "Break de deux temps en croches : caisse claire, tom 1, tom 2",
      category: "fill",
      level: 2,
      focus:
        "Break de deux temps en croches sur toute la fin de la 4e mesure. Garde le tempo pendant le break et retombe sur le crash.",
      body: fillBody({ groove: groove13, fillBeats: 2, voices: ["S", "T1", "T2"], subdivision: 8 }),
      tempo: { start: 70, target: 140, stepUp: 5, stepDown: 5 },
      pass: passOf(PASS_STANDARD),
      tags: ["fill", "toms", "croches"],
    },
    {
      id: "fill-2t-16-s-t1-t2-t3",
      title: "Break de deux temps en doubles croches : descente complète",
      category: "fill",
      level: 4,
      focus:
        "Descente complète caisse claire -> tom 1 -> tom 2 -> tom basse en doubles croches sur les deux derniers temps. Régularité plutôt que vitesse.",
      body: fillBody({
        groove: groove13,
        fillBeats: 2,
        voices: ["S", "T1", "T2", "T3"],
        subdivision: 16,
      }),
      tempo: { start: 75, target: 160, stepUp: 5, stepDown: 5 },
      pass: passOf(PASS_STANDARD),
      tags: ["fill", "toms", "doubles-croches"],
    },
    {
      id: "fill-1t-16-h16-s-t1-t2",
      title: "Break d'un temps après groove en doubles croches",
      category: "fill",
      level: 4,
      focus:
        "Groove en doubles croches puis break d'un temps caisse claire -> tom 1 -> tom 2. Le passage du charleston au break doit rester fluide.",
      body: fillBody({
        groove: groovePunk16,
        fillBeats: 1,
        voices: ["S", "T1", "T2"],
        subdivision: 16,
      }),
      tempo: { start: 75, target: 160, stepUp: 5, stepDown: 5 },
      pass: passOf(PASS_STANDARD),
      tags: ["fill", "punk", "doubles-croches"],
    },
    {
      id: "fill-2t-16-h16-punk",
      title: "Break punk de deux temps en doubles croches",
      category: "fill",
      level: 5,
      focus:
        "Trois mesures de groove punk en doubles croches, puis deux temps de descente sur tous les fûts. Retombe sur le 1 avec crash et grosse caisse.",
      body: fillBody({
        groove: groovePunk16,
        fillBeats: 2,
        voices: ["S", "T1", "T2", "T3"],
        subdivision: 16,
      }),
      tempo: { start: 80, target: 170, stepUp: 5, stepDown: 5 },
      pass: passOf(PASS_STANDARD),
      tags: ["fill", "punk", "doubles-croches"],
    },
  );

  // --- Rudiments ---
  const rudiment = (
    id: string,
    title: string,
    level: number,
    kind: RudimentKind,
    focus: string,
    kickOnQuarters = false,
    tags: string[] = ["rudiment", "caisse-claire"],
  ): Exercise => {
    const { body, sticking } = rudimentBody(kind, 2, { kickOnQuarters });
    return {
      id,
      title,
      category: "rudiment",
      level,
      focus,
      body,
      tempo: { start: 60, target: 120, stepUp: 4, stepDown: 6 },
      pass: passOf(PASS_STANDARD),
      sticking,
      tags,
    };
  };

  exercises.push(
    rudiment(
      "rud-singles",
      "Coups simples en doubles croches",
      1,
      "singles",
      "Coups simples alternés main droite / main gauche sur caisse claire en doubles croches. Cherche une hauteur et une force identiques.",
    ),
    rudiment(
      "rud-singles-k",
      "Coups simples avec grosse caisse sur les noires",
      2,
      "singles",
      "Coups simples en doubles croches avec grosse caisse sur chaque temps. Le pied droit doit rester indépendant des mains.",
      true,
      ["rudiment", "caisse-claire", "indépendance"],
    ),
    rudiment(
      "rud-doubles",
      "Doubles coups en doubles croches",
      2,
      "doubles",
      "Doubles coups main droite / main gauche en doubles croches. Garde deux rebonds propres et identiques par main.",
    ),
    rudiment(
      "rud-doubles-k",
      "Doubles coups avec grosse caisse sur les noires",
      3,
      "doubles",
      "Doubles coups en doubles croches avec grosse caisse sur chaque temps. Ne laisse pas le pied droit écraser les doubles.",
      true,
      ["rudiment", "caisse-claire", "indépendance"],
    ),
    rudiment(
      "rud-paradiddle",
      "Paradiddle en doubles croches",
      3,
      "paradiddle",
      "Paradiddle (D G D D  G D G G) en doubles croches sur caisse claire. Accentue légèrement le premier coup de chaque groupe.",
    ),
    rudiment(
      "rud-paradiddle-k",
      "Paradiddle avec grosse caisse sur les noires",
      4,
      "paradiddle",
      "Paradiddle en doubles croches avec grosse caisse sur chaque temps. Les mains doivent rester souples pendant que le pied garde le tempo.",
      true,
      ["rudiment", "caisse-claire", "indépendance"],
    ),
    rudiment(
      "rud-inverted-paradiddle",
      "Paradiddle inversé en doubles croches",
      4,
      "invertedParadiddle",
      "Paradiddle inversé (D G G D  G D D G) en doubles croches. Les paires de coups changent de main : garde un volume égal.",
    ),
    rudiment(
      "rud-inverted-paradiddle-k",
      "Paradiddle inversé avec grosse caisse sur les noires",
      5,
      "invertedParadiddle",
      "Paradiddle inversé en doubles croches avec grosse caisse sur chaque temps. Travaille l'indépendance sans serrer les poignets.",
      true,
      ["rudiment", "caisse-claire", "indépendance"],
    ),
    rudiment(
      "rud-accents",
      "Coups simples avec accents tous les quatre coups",
      3,
      "accents",
      "Coups simples en doubles croches avec un accent sur la première note de chaque temps (noté « > » dans le doigté). Les autres coups restent légers.",
    ),
    rudiment(
      "rud-accents-k",
      "Coups simples accentués avec grosse caisse sur les noires",
      4,
      "accents",
      "Coups simples accentués toutes les quatre notes avec grosse caisse sur chaque temps. Sépare bien le coup fort du coup faible.",
      true,
      ["rudiment", "caisse-claire", "accents", "indépendance"],
    ),
  );

  // --- Lecture ---
  const reading = (
    id: string,
    title: string,
    level: number,
    seed: number,
    readingLevel: 1 | 2 | 3,
    ostinato: ReadingOstinato,
    target: number,
    focus: string,
    tags: string[],
  ): Exercise => ({
    id,
    title,
    category: "reading",
    level,
    focus,
    body: readingBody(seed, { level: readingLevel, bars: 4, ostinato }),
    tempo: { start: 60, target, stepUp: 4, stepDown: 5 },
    pass: passOf(PASS_READING),
    tags,
  });

  exercises.push(
    reading(
      "read-l1-001",
      "Lecture binaire niveau 1 : noires, croches et silences",
      1,
      101,
      1,
      "none",
      100,
      "Lecture sur caisse claire : noires, croches, croches et silences. Lis chaque cellule du temps sans anticiper la suivante.",
      ["lecture", "niveau-1", "caisse-claire"],
    ),
    reading(
      "read-l1-hh-001",
      "Lecture niveau 1 avec charleston en croches",
      2,
      102,
      1,
      "hihat8",
      100,
      "Mêmes cellules de base avec charleston en croches. La caisse claire se glisse dans le flot régulier du charleston.",
      ["lecture", "niveau-1", "charleston"],
    ),
    reading(
      "read-l2-001",
      "Lecture binaire niveau 2 : premières doubles croches",
      3,
      103,
      2,
      "none",
      110,
      "Niveau 2 : ajoute les quatre doubles croches et les cellules croche + deux doubles. Garde le tempo du début à la fin.",
      ["lecture", "niveau-2", "doubles-croches"],
    ),
    reading(
      "read-l2-hh-001",
      "Lecture niveau 2 avec charleston en croches",
      3,
      104,
      2,
      "hihat8",
      110,
      "Lecture niveau 2 sur caisse claire avec charleston en croches. Les doubles croches ne doivent pas déformer le huitième régulier.",
      ["lecture", "niveau-2", "charleston"],
    ),
    reading(
      "read-l2-k13-001",
      "Lecture niveau 2 avec charleston et grosse caisse sur 1 et 3",
      4,
      105,
      2,
      "hihat8kick13",
      110,
      "Ostinato charleston en croches et grosse caisse sur 1 et 3, lecture niveau 2 à la caisse claire. Trois membres indépendants.",
      ["lecture", "niveau-2", "indépendance"],
    ),
    reading(
      "read-l3-001",
      "Lecture binaire niveau 3 : syncopes sans point",
      4,
      106,
      3,
      "none",
      120,
      "Niveau 3 : syncopes binaires (double + croche + double, silence sur la double). Compte les doubles croches à voix haute si besoin.",
      ["lecture", "niveau-3", "syncope"],
    ),
    reading(
      "read-l3-hh-001",
      "Lecture niveau 3 avec charleston en croches",
      5,
      107,
      3,
      "hihat8",
      120,
      "Lecture niveau 3 avec charleston en croches : lis les syncopes sans perdre la régularité du poignet droit.",
      ["lecture", "niveau-3", "charleston", "syncope"],
    ),
    reading(
      "read-l3-k13-001",
      "Lecture niveau 3 avec charleston et grosse caisse sur 1 et 3",
      5,
      108,
      3,
      "hihat8kick13",
      120,
      "Lecture niveau 3 avec charleston en croches et grosse caisse sur 1 et 3. Lis les syncopes sans décaler le pied droit.",
      ["lecture", "niveau-3", "indépendance", "syncope"],
    ),
  );

  // --- Endurance ---
  const endurance = (
    id: string,
    title: string,
    level: number,
    hand: "H8" | "R8",
    kickName: string,
    bars: number,
    target: number,
    focus: string,
    tags: string[],
  ): Exercise => ({
    id,
    title,
    category: "endurance",
    level,
    focus,
    body: enduranceBody({ bars, hand, kick: kick(kickName) }),
    tempo: { start: 150, target, stepUp: 5, stepDown: 5 },
    pass: passOf(PASS_STANDARD),
    tags,
  });

  exercises.push(
    endurance(
      "endu-rock-1-3-170",
      "Endurance groove de base : 170 BPM",
      1,
      "H8",
      "1-3",
      8,
      170,
      "Huit mesures du groove de base sans aucun arrêt. Priorité à la régularité du charleston et du 2-4.",
      ["endurance", "rock"],
    ),
    endurance(
      "endu-rock-1-3-180",
      "Endurance groove rock : 180 BPM",
      2,
      "H8",
      "1-3",
      8,
      180,
      "Huit mesures à 180 BPM sur grosse caisse 1 et 3. Relâche les épaules et laisse la baguette rebondir.",
      ["endurance", "rock"],
    ),
    endurance(
      "endu-punk-180",
      "Endurance groove punk : 180 BPM",
      3,
      "H8",
      "punk",
      8,
      180,
      "Huit mesures du groove punk (grosse caisse sur 1, 2& et 3). Tiens le tempo sans accélérer dans les refrains.",
      ["endurance", "punk", "syncope"],
    ),
    endurance(
      "endu-four-180",
      "Endurance four on the floor : 180 BPM",
      3,
      "H8",
      "four-on-the-floor",
      8,
      180,
      "Huit mesures de four on the floor. La grosse caisse sur chaque temps doit rester aussi régulière qu'une horloge.",
      ["endurance", "rock", "four-on-the-floor"],
    ),
    endurance(
      "endu-ride-punk-190",
      "Endurance punk à la ride : 190 BPM",
      4,
      "R8",
      "punk",
      8,
      190,
      "Huit mesures de groove punk sur la ride à 190 BPM. Garde un son de ride homogène et un 2-4 solide.",
      ["endurance", "punk", "ride"],
    ),
    {
      id: "endu-h16-punk-190",
      title: "Endurance punk en doubles croches : 190 BPM",
      category: "endurance",
      level: 5,
      focus:
        "Huit mesures en doubles croches à la charleston sur groove punk. La régularité des doubles croches passe avant la vitesse.",
      body: grooveBody({ hand: "H16", kick: kick("punk"), bars: 8 }),
      tempo: { start: 150, target: 190, stepUp: 5, stepDown: 5 },
      pass: passOf(PASS_STANDARD),
      tags: ["endurance", "punk", "doubles-croches"],
    },
    endurance(
      "endu-punk-200",
      "Endurance punk : 200 BPM",
      5,
      "H8",
      "punk",
      16,
      200,
      "Seize mesures de groove punk à 200 BPM. Reste relâché quand la fatigue arrive et ne laisse pas le tempo dériver.",
      ["endurance", "punk"],
    ),
  );

  return exercises;
}
