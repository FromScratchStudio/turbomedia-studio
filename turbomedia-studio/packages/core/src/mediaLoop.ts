import type { Layer, MediaLoopMode } from './types';

/** Une section plus courte que ça (ms) ne boucle pas : le son bégaierait au lieu de rejouer un passage. */
export const MIN_SECTION_LOOP_MS = 100;

/** Tolérance (ms) pour retrouver le point d'arrêt précédent, comme le player. */
const EPS = 1;

/** Mode de lecture d'un calque média (voir `MEDIA_LOOP_MODES`). */
export function mediaLoopMode(layer: Pick<Layer, 'loop' | 'loopMode'>): MediaLoopMode {
  if (layer.loopMode === 'section') return 'section';
  return layer.loop ? 'loop' : 'simple';
}

/**
 * Copie du calque réglée sur `mode`. `loop` reste vrai seulement en mode `loop`, et `loopMode` n'est
 * écrit que pour `section` : un projet sans boucle de section s'enregistre comme avant.
 */
export function withMediaLoopMode<T extends Pick<Layer, 'loop' | 'loopMode'>>(layer: T, mode: MediaLoopMode): T {
  const next: T = { ...layer, loop: mode === 'loop' };
  if (mode === 'section') next.loopMode = 'section';
  else delete next.loopMode;
  return next;
}

export interface SectionLoopPosition {
  /** Temps de séquence (ms) que le média doit jouer. */
  t: number;
  /** Numéro du tour de boucle (0, 1, 2…) : quand il change, le média doit revenir au début de la section. */
  cycle: number;
}

/**
 * Où en est un calque en boucle de section pendant que la séquence attend au point d'arrêt `stop`,
 * `heldMs` après y être arrivée. La section va du point d'arrêt précédent (ou du début de la séquence,
 * ou du début du calque s'il commence plus tard) jusqu'à `stop`. Renvoie `null` si le calque ne boucle
 * pas ici : autre mode, calque masqué, absent à ce point d'arrêt, ou section trop courte.
 * Un calque qui finit pile sur le point d'arrêt boucle quand même : c'est le son de la section.
 */
export function sectionLoopPosition(layer: Layer, stops: readonly number[], stop: number, heldMs: number): SectionLoopPosition | null {
  if (mediaLoopMode(layer) !== 'section' || !layer.visible) return null;
  if (stop <= layer.start || stop > layer.end) return null;
  const previous = stops.filter((s) => s < stop - EPS).reduce((max, s) => Math.max(max, s), 0);
  const from = Math.max(previous, layer.start);
  const length = stop - from;
  if (length < MIN_SECTION_LOOP_MS) return null;
  const held = Math.max(0, heldMs);
  return { t: from + (held % length), cycle: Math.floor(held / length) };
}
