import type { PointerEvent as ReactPointerEvent } from 'react';

/** Pointeur capturé pour les glisser-déposer internes (timeline, canvas). */
export function startDrag(
  event: ReactPointerEvent,
  onMove: (dx: number, dy: number, e: PointerEvent) => void,
  onEnd?: (moved: boolean, e: PointerEvent) => void,
): void {
  const target = event.currentTarget as HTMLElement;
  const startX = event.clientX;
  const startY = event.clientY;
  let moved = false;
  target.setPointerCapture(event.pointerId);
  const move = (e: PointerEvent) => {
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    if (!moved && Math.abs(dx) + Math.abs(dy) < 2) return;
    moved = true;
    onMove(dx, dy, e);
  };
  const up = (e: PointerEvent) => {
    target.removeEventListener('pointermove', move);
    target.removeEventListener('pointerup', up);
    target.removeEventListener('pointercancel', up);
    onEnd?.(moved, e);
  };
  target.addEventListener('pointermove', move);
  target.addEventListener('pointerup', up);
  target.addEventListener('pointercancel', up);
}
