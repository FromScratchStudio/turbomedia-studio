import type { BlendMode } from '@turbomedia/core';

/**
 * Valeur CSS `mix-blend-mode` d'un mode de fusion (`''` = normal, rien à poser). Les modes standards
 * portent déjà leur nom CSS ; `add` (densité linéaire −) correspond à `plus-lighter` (somme des
 * couleurs, plafonnée au blanc). `subtract` n'existe pas en CSS : il utilise aussi `plus-lighter`,
 * mais pris entre deux inversions de l'arrière-plan (voir `needsInvertSandwich`).
 */
export function blendModeCss(mode: BlendMode | undefined): string {
  if (!mode || mode === 'normal') return '';
  if (mode === 'add' || mode === 'subtract') return 'plus-lighter';
  return mode;
}

/**
 * Soustraction (fond − calque, plancher au noir) par l'identité exacte
 * `max(0, B − S) = 1 − min(1, (1 − B) + S)` : un voile `backdrop-filter: invert(1)` inverse ce qui
 * est déjà peint, le calque s'y AJOUTE (`plus-lighter`), un second voile ré-inverse le tout. Hors
 * du calque (S = 0), les deux inversions s'annulent : le reste de la scène est intact.
 */
export function needsInvertSandwich(mode: BlendMode | undefined): boolean {
  return mode === 'subtract';
}
