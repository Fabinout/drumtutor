/**
 * Notation alphaTex des exercices de batterie, avec des noms courts adaptés au
 * TD-4. Ce format sert aux gabarits d'exercices et à la génération par l'IA.
 *
 * Exemple de mesure (groove rock en croches) :
 *   (K H).8 H.8 (S H).8 H.8 (K H).8 (K H).8 (S H).8 H.8 |
 */

/** Nom court alphaTex -> identifiant d'articulation alphaTab (= note GM). */
export const TEX_ARTICULATIONS = {
  K: 36, // grosse caisse
  S: 38, // caisse claire
  SR: 37, // cercle / side stick
  H: 42, // charleston fermée
  HO: 46, // charleston ouverte
  HP: 44, // charleston au pied
  T1: 48, // tom 1
  T2: 45, // tom 2
  T3: 43, // tom basse
  C: 49, // crash
  R: 51, // ride
  RB: 53, // cloche de ride
} as const;

export type TexArticulation = keyof typeof TEX_ARTICULATIONS;

export const TEX_DRUM_HEADER =
  "\\instrument percussion " +
  Object.entries(TEX_ARTICULATIONS)
    .map(([name, id]) => `\\articulation ${name} ${id}`)
    .join(" ");

export interface DrumTexOptions {
  title?: string;
  tempo: number;
  /** Signature rythmique, 4/4 par défaut. */
  timeSignature?: [number, number];
  /** Corps de la partition : mesures séparées par `|`. */
  body: string;
}

/** Construit un document alphaTex complet pour une piste de batterie. */
export function drumTex({ title, tempo, timeSignature = [4, 4], body }: DrumTexOptions): string {
  const head = [title ? `\\title "${title.replace(/"/g, "'")}"` : "", `\\tempo ${tempo}`, TEX_DRUM_HEADER]
    .filter(Boolean)
    .join(" ");
  return `${head} . \\ts ${timeSignature[0]} ${timeSignature[1]} \\clef neutral ${body}`;
}
