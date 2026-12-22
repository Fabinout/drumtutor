/**
 * Générateur pseudo-aléatoire déterministe (mulberry32) pour les exercices de
 * lecture : même graine => même suite de nombres, donc même partition.
 */

/** Retourne une fonction qui produit des nombres dans [0, 1). */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Tire un élément d'une liste non vide à partir d'un générateur [0, 1). */
export function pick<T>(rnd: () => number, arr: readonly T[]): T {
  if (arr.length === 0) throw new Error("pick : liste vide");
  const index = Math.floor(rnd() * arr.length);
  return arr[Math.min(arr.length - 1, Math.max(0, index))];
}
