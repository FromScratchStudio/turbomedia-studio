import { ToolStore } from './toolStore';

/**
 * Édition d'un clip (animation autonome d'une image déformée) : tant qu'elle est active, la scène montre
 * le clip à son temps local `time`, et chaque réglage d'un os ou d'un point souple crée une clé DANS LE
 * CLIP à cet instant (au lieu d'agir sur la timeline de la séquence). `playing` : aperçu en lecture.
 */
export interface ClipEditState {
  layerId: string | null;
  clipId: string | null;
  time: number;
  playing: boolean;
}

export class ClipEditStore extends ToolStore<ClipEditState> {
  constructor() {
    super({ layerId: null, clipId: null, time: 0, playing: false });
  }

  open(layerId: string, clipId: string): void {
    this.set({ layerId, clipId, time: 0, playing: false });
  }

  close(): void {
    if (this.getSnapshot().clipId) this.set({ layerId: null, clipId: null, time: 0, playing: false });
  }

  /** Clip en cours d'édition pour ce calque, le cas échéant. */
  editing(layerId: string | undefined): { clipId: string; time: number } | null {
    const s = this.getSnapshot();
    return layerId && s.layerId === layerId && s.clipId ? { clipId: s.clipId, time: s.time } : null;
  }
}
