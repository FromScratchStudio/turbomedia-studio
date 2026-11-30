import { notify } from '../components/notify';
import type { EditorSession } from '../state/context';

/** Durée maximale (ms) d'une tape, du premier doigt posé au dernier levé. */
export const TAP_MAX_DURATION = 400;
/** Déplacement maximal (px) d'un doigt pendant une tape. */
export const TAP_MAX_MOVE = 20;
/** Délai maximal (ms) entre la fin d'une tape et le début de la suivante pour former une double tape. */
export const DOUBLE_TAP_WINDOW = 300;
const TAP_FINGERS = 3;

export interface TouchSample {
  id: number;
  x: number;
  y: number;
}

/**
 * Reconnaît les tapes à trois doigts : simple tape → `onSingle`, double tape → `onDouble`.
 * Une tape simple n'est confirmée qu'après `DOUBLE_TAP_WINDOW` sans seconde tape (même
 * compromis que le double-clic). Indépendant du DOM : on lui transmet les événements tactiles.
 */
export class ThreeFingerTapRecognizer {
  private active = 0;
  private start = 0;
  private maxFingers = 0;
  private moved = false;
  private readonly origins = new Map<number, { x: number; y: number }>();
  /** Fin de la tape précédente, en attente d'une éventuelle seconde tape. */
  private pendingTapEnd: number | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly onSingle: () => void,
    private readonly onDouble: () => void,
  ) {}

  touchStart(changed: TouchSample[], activeCount: number, now: number): void {
    if (this.active === 0) {
      // Nouveau geste : la tape simple en attente patiente jusqu'à savoir si celui-ci la double —
      // au plus TAP_MAX_DURATION, au-delà duquel ce geste ne peut plus être une tape.
      if (this.pendingTapEnd !== null) this.schedulePendingSingle(TAP_MAX_DURATION);
      this.start = now;
      this.maxFingers = 0;
      this.moved = false;
      this.origins.clear();
    }
    for (const t of changed) this.origins.set(t.id, { x: t.x, y: t.y });
    this.active = activeCount;
    this.maxFingers = Math.max(this.maxFingers, activeCount);
  }

  touchMove(changed: TouchSample[]): void {
    for (const t of changed) {
      const o = this.origins.get(t.id);
      if (o && Math.hypot(t.x - o.x, t.y - o.y) > TAP_MAX_MOVE) this.moved = true;
    }
  }

  touchEnd(activeCount: number, now: number): void {
    this.active = activeCount;
    if (activeCount > 0) return;
    const isTap = this.maxFingers === TAP_FINGERS && !this.moved && now - this.start <= TAP_MAX_DURATION;
    this.finishGesture(isTap, now);
  }

  /** Geste interrompu par le navigateur : jamais une tape. */
  touchCancel(now: number): void {
    this.active = 0;
    this.finishGesture(false, now);
  }

  dispose(): void {
    this.clearTimer();
    this.pendingTapEnd = null;
  }

  private finishGesture(isTap: boolean, now: number): void {
    this.clearTimer();
    if (this.pendingTapEnd !== null) {
      const isDouble = isTap && this.start - this.pendingTapEnd <= DOUBLE_TAP_WINDOW;
      this.pendingTapEnd = null;
      if (isDouble) {
        this.onDouble();
        return;
      }
      this.onSingle(); // la tape précédente n'a pas été doublée
    }
    if (!isTap) return;
    this.pendingTapEnd = now;
    this.schedulePendingSingle(DOUBLE_TAP_WINDOW);
  }

  private schedulePendingSingle(delay: number): void {
    this.clearTimer();
    this.timer = setTimeout(() => {
      this.timer = null;
      this.pendingTapEnd = null;
      this.onSingle();
    }, delay);
  }

  private clearTimer(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }
}

function samples(list: TouchList): TouchSample[] {
  return Array.from(list, (t) => ({ id: t.identifier, x: t.clientX, y: t.clientY }));
}

/**
 * Gestes tactiles globaux de l'éditeur : double tape à trois doigts → annuler, tape simple à
 * trois doigts → rétablir. Inactifs quand un dialogue est ouvert, comme les raccourcis clavier.
 * Renvoie la fonction de désinscription.
 */
export function bindTouchGestures(session: EditorSession): () => void {
  const { store } = session;
  const blocked = () => document.querySelector('.dialog-backdrop') !== null;
  const recognizer = new ThreeFingerTapRecognizer(
    () => {
      if (blocked()) return;
      if (!store.getState().canRedo) return notify('Rien à rétablir');
      store.redo();
      notify('↷ Rétabli');
    },
    () => {
      if (blocked()) return;
      if (!store.getState().canUndo) return notify('Rien à annuler');
      store.undo();
      notify('↶ Annulé');
    },
  );
  const start = (e: TouchEvent) => recognizer.touchStart(samples(e.changedTouches), e.touches.length, e.timeStamp);
  const move = (e: TouchEvent) => recognizer.touchMove(samples(e.changedTouches));
  const end = (e: TouchEvent) => recognizer.touchEnd(e.touches.length, e.timeStamp);
  const cancel = (e: TouchEvent) => recognizer.touchCancel(e.timeStamp);
  const options = { capture: true, passive: true };
  window.addEventListener('touchstart', start, options);
  window.addEventListener('touchmove', move, options);
  window.addEventListener('touchend', end, options);
  window.addEventListener('touchcancel', cancel, options);
  return () => {
    window.removeEventListener('touchstart', start, options);
    window.removeEventListener('touchmove', move, options);
    window.removeEventListener('touchend', end, options);
    window.removeEventListener('touchcancel', cancel, options);
    recognizer.dispose();
  };
}
