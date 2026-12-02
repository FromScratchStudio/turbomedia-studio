import type { Easing } from '@turbomedia/core';

/** Libellés des courbes d'interpolation (inspecteur : image clé de la timeline, clé d'un clip). */
export const EASING_LABELS: Record<Easing, string> = {
  linear: 'Linéaire',
  'ease-in': 'Accélération',
  'ease-out': 'Décélération',
  'ease-in-out': 'Accélération + décélération',
  hold: 'Maintien (saut)',
  bezier: 'Courbe de Bézier (personnalisée)',
};
