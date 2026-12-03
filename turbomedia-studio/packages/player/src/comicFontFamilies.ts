import type { CustomFont, Project } from '@turbomedia/core';

/**
 * Noms des polices du catalogue BD intégré (voir `comicFonts.ts`, module séparé : ~500 Ko de données
 * que le player n'embarque PAS). Le player n'a besoin que des noms : savoir qu'une police est attendue
 * et signaler un projet exporté avant ce découpage, qui ne l'intègre pas.
 */
export const COMIC_FONT_FAMILIES = [
  'Bangers',
  'Luckiest Guy',
  'Permanent Marker',
  'Patrick Hand',
  'Caveat',
  'Shadows Into Light',
  'Creepster',
  'Bungee',
  'Titan One',
  'Chewy',
  'Fredoka',
  'Bagel Fat One',
  'Bowlby One SC',
  'Boogaloo',
  'Rubik Bubbles',
  'Shrikhand',
  'Society',
] as const;

/** Préfixe d'identifiant des polices du catalogue intégrées à un projet exporté (à distinguer des polices importées). */
export const EMBEDDED_FONT_ID_PREFIX = 'tm-builtin-';

export const isEmbeddedComicFont = (font: Pick<CustomFont, 'id'>): boolean => font.id.startsWith(EMBEDDED_FONT_ID_PREFIX);

/** Noms de familles d'une pile CSS (`"'Bangers', Impact, sans-serif"` → `['Bangers', 'Impact', 'sans-serif']`). */
export function fontStackFamilies(stack: string): string[] {
  return stack
    .split(',')
    .map((part) => part.trim().replace(/^(['"])(.*)\1$/, '$2').trim())
    .filter(Boolean);
}

const CATALOG = new Set<string>(COMIC_FONT_FAMILIES);

/** Polices du catalogue BD utilisées par les textes du projet (toutes séquences), dans l'ordre du catalogue. */
export function usedComicFamilies(project: Project): string[] {
  const used = new Set<string>();
  for (const sequence of project.sequences) {
    for (const layer of sequence.layers) {
      if (!layer.text) continue;
      for (const family of fontStackFamilies(layer.text.fontFamily)) if (CATALOG.has(family)) used.add(family);
    }
  }
  return COMIC_FONT_FAMILIES.filter((f) => used.has(f));
}
