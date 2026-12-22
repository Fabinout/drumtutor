/** Exercices intégrés : grooves binaires punk / hard rock écrits en alphaTex. */

export interface BuiltinExercise {
  id: string;
  title: string;
  tempo: number;
  level: number;
  focus: string;
  body: string;
}

export const BUILTIN_EXERCISES: BuiltinExercise[] = [
  {
    id: "punk-1",
    title: "Punk de base : croches régulières",
    tempo: 150,
    level: 1,
    focus:
      "Groove binaire stable : grosse caisse sur 1 et 3, caisse claire sur 2 et 4, charleston en croches. La 2e mesure ajoute une petite variation et une ouverture de charleston pour relancer.",
    body: "(K H).8 H.8 (S H).8 H.8 (K H).8 H.8 (S H).8 H.8 | (K H).8 H.8 (S H).8 H.8 (K H).8 (K H).8 S.8 HO.8 |",
  },
  {
    id: "punk-2",
    title: "Punk rock : grosse caisse doublée",
    tempo: 160,
    level: 2,
    focus:
      "Ajouter la grosse caisse sur le « et » des temps 1 et 3, tout en gardant le charleston et la caisse claire bien en place. Break : caisse claire puis tom aigu sur le 4& pour retomber sur le 1.",
    body: "(K H).8 (K H).8 (S H).8 H.8 (K H).8 (K H).8 (S H).8 H.8 | (K H).8 (K H).8 (S H).8 H.8 (K H).8 (K H).8 S.8 T1.8 |",
  },
  {
    id: "punk-3",
    title: "Hard rock : charleston en doubles croches",
    tempo: 145,
    level: 3,
    focus:
      "Tenir le charleston en doubles croches d'une main, caisse claire sur 2 et 4, grosse caisse sur 1, 3 et 3&. Le break descend en doubles croches caisse claire, tom aigu et tom médium avant de retomber sur le 1.",
    body: "(K H).16 H.16 H.16 H.16 (S H).16 H.16 H.16 H.16 (K H).16 H.16 (K H).16 H.16 (S H).16 H.16 H.16 H.16 | (K H).16 H.16 H.16 H.16 (S H).16 H.16 H.16 H.16 (K H).16 H.16 (K H).16 H.16 S.16 S.16 T1.16 T2.16 |",
  },
  {
    id: "punk-4",
    title: "Punk hard rock : ride, cloche et grosse caisse syncopée",
    tempo: 172,
    level: 4,
    focus:
      "Groove sur le ride avec crash sur le 1, cloche sur le 4, grosse caisse syncopée sur le 2&. La 2e mesure enchaîne un fill rapide en doubles croches caisse claire puis toms aigu, médium et grave pour retomber sur le 1.",
    body: "(K C).8 R.8 (S R).8 (K R).8 (K R).8 R.8 (S RB).8 R.8 | (K R).8 R.8 (S R).8 (K R).8 (K R).8 R.8 S.16 T1.16 T2.16 T3.16 |",
  },
];
