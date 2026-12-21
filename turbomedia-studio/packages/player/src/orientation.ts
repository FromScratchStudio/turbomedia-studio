import { READING_ORIENTATIONS, type ReadingOrientation } from '@turbomedia/core';

/**
 * Orientation de lecture (voir `READING_ORIENTATIONS`) : quand l'écran est tenu dans l'autre sens que
 * l'orientation demandée, le cadre du lecteur (scène, contrôles, annotation, écran de chargement) pivote
 * d'un quart de tour dans le sens horaire : le spectateur tourne son appareil d'un quart de tour vers la
 * gauche pour lire, l'histoire remplit alors l'écran.
 */

export function isReadingOrientation(value: unknown): value is ReadingOrientation {
  return typeof value === 'string' && (READING_ORIENTATIONS as readonly string[]).includes(value);
}

/**
 * Orientation appliquée : le choix du spectateur s'il en a fait un (sur tout appareil) ; sinon celle du
 * projet ou de l'intégration, mais seulement sur écran tactile (un ordinateur ne se tourne pas : sur un
 * écran en paysage, une histoire réglée « portrait » s'afficherait couchée).
 */
export function effectiveOrientation(reader: ReadingOrientation | null, preferred: ReadingOrientation, touch: boolean): ReadingOrientation {
  return reader ?? (touch ? preferred : 'auto');
}

/** Faut-il faire pivoter le cadre ? Oui si une orientation est imposée et que l'écran est tenu dans l'autre sens. */
export function needsQuarterTurn(orientation: ReadingOrientation, screenPortrait: boolean): boolean {
  return orientation !== 'auto' && (orientation === 'portrait') !== screenPortrait;
}

/** Bouton d'orientation : automatique → paysage → portrait → automatique. */
export function nextOrientation(orientation: ReadingOrientation): ReadingOrientation {
  return orientation === 'auto' ? 'landscape' : orientation === 'landscape' ? 'portrait' : 'auto';
}

export const ORIENTATION_LABELS: Record<ReadingOrientation, string> = { auto: 'automatique', portrait: 'portrait', landscape: 'paysage' };
export const ORIENTATION_ICONS: Record<ReadingOrientation, string> = { auto: '⟲', portrait: '▯', landscape: '▭' };

/** Taille et transformation CSS du cadre dans une boîte `width` × `height` (px), pivoté ou non. */
export function frameGeometry(width: number, height: number, turned: boolean): { width: string; height: string; transform: string } {
  if (!turned) return { width: '100%', height: '100%', transform: '' };
  return { width: `${height}px`, height: `${width}px`, transform: `translate(${width}px, 0px) rotate(90deg)` };
}

/**
 * Point d'écran (`clientX`, `clientY`) exprimé dans le repère propre d'un élément du cadre, dont
 * `rect` est la boîte à l'écran (`getBoundingClientRect`, alignée sur l'écran même quand le cadre pivote).
 */
export function toFrameLocal(clientX: number, clientY: number, rect: { left: number; top: number; right: number }, turned: boolean): { x: number; y: number } {
  if (!turned) return { x: clientX - rect.left, y: clientY - rect.top };
  // Quart de tour horaire : le haut du cadre est contre le bord droit de l'écran, sa gauche contre le haut.
  return { x: clientY - rect.top, y: rect.right - clientX };
}
