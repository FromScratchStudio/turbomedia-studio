/**
 * Navigation tactile du player : glisser le doigt horizontalement tourne la page (vers la gauche :
 * étape suivante ; vers la droite : étape précédente), comme dans une liseuse. Le défilement vertical
 * de la page reste au navigateur (`touch-action: pan-y`), une tape garde son rôle (avancer).
 */

/** Déplacement horizontal minimal (px) pour qu'un glissé compte. */
export const SWIPE_MIN_DISTANCE = 48;
/** Durée maximale (ms) d'un glissé : au-delà, c'est un doigt qui traîne, pas un geste. */
export const SWIPE_MAX_DURATION = 800;
/** Le geste doit être nettement horizontal : |dx| ≥ ce facteur × |dy|. */
export const SWIPE_DIRECTION_RATIO = 1.5;

export interface TouchPoint {
  x: number;
  y: number;
  /** Instant (ms, même horloge pour les deux points). */
  t: number;
}

/** Direction de navigation d'un glissé du point `start` au point `end`, ou `null` si ce n'en est pas un. */
export function swipeDirection(start: TouchPoint, end: TouchPoint): 'next' | 'prev' | null {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const duration = end.t - start.t;
  if (duration < 0 || duration > SWIPE_MAX_DURATION) return null;
  if (Math.abs(dx) < SWIPE_MIN_DISTANCE || Math.abs(dx) < SWIPE_DIRECTION_RATIO * Math.abs(dy)) return null;
  return dx < 0 ? 'next' : 'prev';
}

type WebkitFullscreenDocument = Document & { webkitFullscreenElement?: Element | null; webkitExitFullscreen?: () => Promise<void> | void };
type WebkitFullscreenElement = HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void };

/** Élément en plein écran natif (API standard ou préfixée Safari), `null` sinon. */
export function nativeFullscreenElement(doc: Document): Element | null {
  return doc.fullscreenElement ?? (doc as WebkitFullscreenDocument).webkitFullscreenElement ?? null;
}

/**
 * Demande le plein écran natif. Renvoie `null` si le navigateur ne le propose pas pour un élément
 * quelconque (Safari sur iPhone) : le player passe alors en plein écran « simulé » (voir le player).
 */
export function requestNativeFullscreen(el: HTMLElement): Promise<void> | null {
  const webkit = el as WebkitFullscreenElement;
  try {
    if (typeof el.requestFullscreen === 'function') return Promise.resolve(el.requestFullscreen());
    if (typeof webkit.webkitRequestFullscreen === 'function') return Promise.resolve(webkit.webkitRequestFullscreen());
  } catch (error) {
    return Promise.reject(error);
  }
  return null;
}

export function exitNativeFullscreen(doc: Document): void {
  const webkit = doc as WebkitFullscreenDocument;
  try {
    if (typeof doc.exitFullscreen === 'function') void Promise.resolve(doc.exitFullscreen()).catch(() => undefined);
    else void Promise.resolve(webkit.webkitExitFullscreen?.()).catch(() => undefined);
  } catch {
    // déjà sorti : rien à faire
  }
}
