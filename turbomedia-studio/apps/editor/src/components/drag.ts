import type { PointerEvent as ReactPointerEvent } from 'react';
import { onMultiTouch } from './touch';

/** Seuil (px) avant qu'un appui devienne un glisser ; plus large au doigt, qui tremble à la pose. */
const MOVE_THRESHOLD = 2;
const TOUCH_MOVE_THRESHOLD = 6;

/**
 * Pointeur capturé pour les glisser-déposer internes (timeline, canvas).
 * Au doigt, le glisser est abandonné dès qu'un deuxième doigt se pose (pincement, tape à trois
 * doigts) : `onEnd` est alors appelé avec `moved = false`, comme pour un simple appui.
 */
export function startDrag(
  event: ReactPointerEvent,
  onMove: (dx: number, dy: number, e: PointerEvent) => void,
  onEnd?: (moved: boolean, e: PointerEvent) => void,
): void {
  const target = event.currentTarget as HTMLElement;
  const startX = event.clientX;
  const startY = event.clientY;
  const threshold = event.pointerType === 'touch' ? TOUCH_MOVE_THRESHOLD : MOVE_THRESHOLD;
  let moved = false;
  let last: PointerEvent = event.nativeEvent;
  target.setPointerCapture(event.pointerId);
  const move = (e: PointerEvent) => {
    if (e.pointerId !== event.pointerId) return;
    last = e;
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    if (!moved && Math.abs(dx) + Math.abs(dy) < threshold) return;
    moved = true;
    onMove(dx, dy, e);
  };
  const cleanup = () => {
    target.removeEventListener('pointermove', move);
    target.removeEventListener('pointerup', up);
    target.removeEventListener('pointercancel', up);
    stopWatchingTouches();
  };
  const up = (e: PointerEvent) => {
    if (e.pointerId !== event.pointerId) return;
    cleanup();
    onEnd?.(moved, e);
  };
  const stopWatchingTouches =
    event.pointerType === 'touch'
      ? onMultiTouch(() => {
          cleanup();
          if (target.hasPointerCapture(event.pointerId)) target.releasePointerCapture(event.pointerId);
          onEnd?.(false, last);
        })
      : () => undefined;
  target.addEventListener('pointermove', move);
  target.addEventListener('pointerup', up);
  target.addEventListener('pointercancel', up);
}
