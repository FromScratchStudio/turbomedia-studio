/**
 * Suivi global des doigts posés sur l'écran (pointeurs `touch`).
 *
 * Sert à distinguer un geste à un doigt (glisser un calque, tracer…) d'un geste à plusieurs doigts
 * (pincement, tape à trois doigts) : dès qu'un deuxième doigt se pose, les glisser en cours sont
 * abandonnés (voir `startDrag`) et le `pointerdown` des doigts supplémentaires est arrêté avant
 * d'atteindre l'interface, pour qu'un pincement ou une tape à trois doigts ne sélectionne, ne coupe
 * ni ne déplace rien. Exception : les dialogues (le sampleur se joue à plusieurs doigts).
 */

const activeTouches = new Set<number>();
const multiTouchListeners = new Set<() => void>();

export function activeTouchCount(): number {
  return activeTouches.size;
}

/** Appelé à chaque doigt supplémentaire posé alors qu'un autre est déjà au contact. */
export function onMultiTouch(listener: () => void): () => void {
  multiTouchListeners.add(listener);
  return () => multiTouchListeners.delete(listener);
}

function inDialog(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('.dialog-backdrop') !== null;
}

/** Installe le suivi (phase de capture, avant React). Renvoie la fonction de désinstallation. */
export function installTouchTracking(): () => void {
  const down = (e: PointerEvent) => {
    if (e.pointerType !== 'touch') return;
    const multi = activeTouches.size > 0;
    activeTouches.add(e.pointerId);
    if (!multi) return;
    [...multiTouchListeners].forEach((l) => l());
    if (!inDialog(e.target)) e.stopPropagation();
  };
  const up = (e: PointerEvent) => {
    if (e.pointerType === 'touch') activeTouches.delete(e.pointerId);
  };
  window.addEventListener('pointerdown', down, true);
  window.addEventListener('pointerup', up, true);
  window.addEventListener('pointercancel', up, true);
  return () => {
    window.removeEventListener('pointerdown', down, true);
    window.removeEventListener('pointerup', up, true);
    window.removeEventListener('pointercancel', up, true);
    activeTouches.clear();
  };
}

export interface ClientPoint {
  x: number;
  y: number;
}

/** Milieu et écart entre les deux premiers doigts d'un `TouchList`. */
export function twoFingers(touches: TouchList): { mid: ClientPoint; distance: number } {
  const a = touches[0]!;
  const b = touches[1]!;
  return {
    mid: { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 },
    distance: Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)),
  };
}

/** Écart (px) en deçà duquel deux doigts posés ne déclenchent pas encore de pincement : laisse passer la tape à trois doigts. */
export const PINCH_SLOP = 10;
