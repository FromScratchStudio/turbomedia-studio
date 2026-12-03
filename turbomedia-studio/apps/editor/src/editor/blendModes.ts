import type { BlendMode } from '@turbomedia/core';

/**
 * Libellés des modes de fusion, regroupés par famille dans l'ordre de Photoshop (version française),
 * avec le nom anglais entre parenthèses quand le terme français prête à confusion (« Superposition »
 * est l'Écran/Screen, « Incrustation » l'Overlay). Chaque mode de `BLEND_MODES` y figure une fois.
 */
export const BLEND_MODE_GROUPS: { label: string; modes: { mode: BlendMode; label: string }[] }[] = [
  { label: 'Normal', modes: [{ mode: 'normal', label: 'Normal' }] },
  {
    label: 'Obscurcir',
    modes: [
      { mode: 'darken', label: 'Obscurcir (Darken)' },
      { mode: 'multiply', label: 'Produit (Multiply)' },
      { mode: 'color-burn', label: 'Densité couleur + (Color Burn)' },
    ],
  },
  {
    label: 'Éclaircir',
    modes: [
      { mode: 'lighten', label: 'Éclaircir (Lighten)' },
      { mode: 'screen', label: 'Superposition (Screen)' },
      { mode: 'color-dodge', label: 'Densité couleur − (Color Dodge)' },
      { mode: 'add', label: 'Densité linéaire − / Ajout (Add)' },
    ],
  },
  {
    label: 'Contraste',
    modes: [
      { mode: 'overlay', label: 'Incrustation (Overlay)' },
      { mode: 'soft-light', label: 'Lumière tamisée (Soft Light)' },
      { mode: 'hard-light', label: 'Lumière crue (Hard Light)' },
    ],
  },
  {
    label: 'Comparaison',
    modes: [
      { mode: 'difference', label: 'Différence (Difference)' },
      { mode: 'exclusion', label: 'Exclusion' },
      { mode: 'subtract', label: 'Soustraction (Subtract)' },
    ],
  },
  {
    label: 'Composantes',
    modes: [
      { mode: 'hue', label: 'Teinte (Hue)' },
      { mode: 'saturation', label: 'Saturation' },
      { mode: 'color', label: 'Couleur (Color)' },
      { mode: 'luminosity', label: 'Luminosité (Luminosity)' },
    ],
  },
];
