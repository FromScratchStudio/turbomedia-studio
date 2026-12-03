/**
 * Catalogue de polices, groupées par famille. La plupart sont « web-safe » (déjà présentes sur la
 * plupart des systèmes). Les groupes « Titres BD & affichage impactant » et « Manuscrite / lettrage
 * BD » référencent le catalogue de polices intégré (`@turbomedia/player/comic-fonts`) plutôt que
 * Google Fonts : chargé à part dans l'éditeur, et intégré à l'export pour les seules polices utilisées
 * (en `data:`) — même rendu fiable, sans dépendance réseau qui casserait un export autonome ouvert hors
 * ligne ou en `file://`. Chaque valeur est une pile CSS complète (polices de repli incluses).
 */

export interface FontOption {
  label: string;
  value: string;
}

export interface FontGroup {
  label: string;
  fonts: FontOption[];
}

export const FONT_GROUPS: FontGroup[] = [
  {
    // Catalogue intégré (`@turbomedia/player/comic-fonts`) : intégré à l'export pour les polices utilisées —
    // fonctionnent aussi hors ligne, contrairement à un chargement Google Fonts en direct.
    label: 'Titres BD & affichage impactant',
    fonts: [
      { label: 'Bangers (titre choc, capitales)', value: "'Bangers', Impact, sans-serif" },
      { label: 'Luckiest Guy (titre BD arrondi)', value: "'Luckiest Guy', Impact, sans-serif" },
      { label: 'Titan One (titre BD épais, effet 3D)', value: "'Titan One', Impact, sans-serif" },
      { label: 'Bowlby One SC (petites capitales massives)', value: "'Bowlby One SC', Impact, sans-serif" },
      { label: 'Bungee (urbain, graffiti/blocs)', value: "'Bungee', Impact, sans-serif" },
      { label: 'Chewy (bulle ronde, cartoon)', value: "'Chewy', 'Comic Sans MS', sans-serif" },
      { label: 'Fredoka (rond, moderne, chaleureux)', value: "'Fredoka', 'Comic Sans MS', sans-serif" },
      { label: 'Bagel Fat One (très épais, tendance)', value: "'Bagel Fat One', Impact, sans-serif" },
      { label: 'Boogaloo (casual décontracté)', value: "'Boogaloo', 'Comic Sans MS', sans-serif" },
      { label: 'Rubik Bubbles (bulle rétro/glitch, fun)', value: "'Rubik Bubbles', 'Comic Sans MS', sans-serif" },
      { label: 'Shrikhand (massif, très affirmé)', value: "'Shrikhand', Impact, sans-serif" },
      { label: 'Creepster (horreur/trash, dégoulinant)', value: "'Creepster', Impact, sans-serif" },
      { label: 'Society (blocs géométriques, fait main)', value: "'Society', Impact, sans-serif" },
    ],
  },
  {
    label: 'Manuscrite / lettrage BD',
    fonts: [
      { label: 'Permanent Marker (feutre)', value: "'Permanent Marker', 'Comic Sans MS', cursive" },
      { label: 'Patrick Hand (manuscrite, bulles de dialogue)', value: "'Patrick Hand', 'Comic Sans MS', cursive" },
      { label: 'Caveat (manuscrite fluide)', value: "'Caveat', 'Comic Sans MS', cursive" },
      { label: 'Shadows Into Light (manuscrite fine)', value: "'Shadows Into Light', 'Comic Sans MS', cursive" },
    ],
  },
  {
    label: 'Sans-serif',
    fonts: [
      { label: 'Système (par défaut)', value: 'system-ui, sans-serif' },
      { label: 'Arial', value: 'Arial, Helvetica, sans-serif' },
      { label: 'Helvetica', value: 'Helvetica, Arial, sans-serif' },
      { label: 'Verdana', value: 'Verdana, Geneva, sans-serif' },
      { label: 'Tahoma', value: 'Tahoma, Geneva, sans-serif' },
      { label: 'Trebuchet MS', value: '"Trebuchet MS", sans-serif' },
      { label: 'Segoe UI', value: '"Segoe UI", sans-serif' },
      { label: 'Calibri', value: 'Calibri, sans-serif' },
      { label: 'Century Gothic', value: '"Century Gothic", sans-serif' },
      { label: 'Futura', value: 'Futura, sans-serif' },
      { label: 'Gill Sans', value: '"Gill Sans", sans-serif' },
      { label: 'Lucida Sans', value: '"Lucida Sans", "Lucida Grande", sans-serif' },
    ],
  },
  {
    label: 'Serif',
    fonts: [
      { label: 'Times New Roman', value: '"Times New Roman", Times, serif' },
      { label: 'Georgia', value: 'Georgia, serif' },
      { label: 'Garamond', value: 'Garamond, serif' },
      { label: 'Palatino', value: 'Palatino, "Palatino Linotype", serif' },
      { label: 'Cambria', value: 'Cambria, serif' },
      { label: 'Book Antiqua', value: '"Book Antiqua", Palatino, serif' },
      { label: 'Didot', value: 'Didot, serif' },
      { label: 'Rockwell', value: 'Rockwell, serif' },
    ],
  },
  {
    label: 'Monospace',
    fonts: [
      { label: 'Courier New', value: '"Courier New", Courier, monospace' },
      { label: 'Consolas', value: 'Consolas, monospace' },
      { label: 'Lucida Console', value: '"Lucida Console", Monaco, monospace' },
    ],
  },
  {
    label: 'Manuscrite / script',
    fonts: [
      { label: 'Brush Script', value: '"Brush Script MT", cursive' },
      { label: 'Comic Sans MS', value: '"Comic Sans MS", cursive' },
      { label: 'Segoe Script', value: '"Segoe Script", cursive' },
    ],
  },
  {
    label: 'Fantaisie / affichage',
    fonts: [
      { label: 'Impact', value: 'Impact, "Arial Narrow", sans-serif' },
      { label: 'Papyrus', value: 'Papyrus, fantasy' },
      { label: 'Copperplate', value: 'Copperplate, fantasy' },
      { label: 'Bahnschrift', value: 'Bahnschrift, sans-serif' },
    ],
  },
];

export const ALL_FONTS: FontOption[] = FONT_GROUPS.flatMap((g) => g.fonts);

/** Entrée correspondant à `value` (comparaison exacte) ; `undefined` si c'est une police CSS personnalisée. */
export function findFont(value: string): FontOption | undefined {
  return ALL_FONTS.find((f) => f.value === value);
}
