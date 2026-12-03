import { DEFAULT_SOFT_RADIUS } from '@turbomedia/core';
import { ToolStore } from './toolStore';

/** `direct` : on saisit les sommets du maillage eux-mêmes. `soft` : on pose et tire des points de contrôle à influence progressive. */
export type WarpMode = 'direct' | 'soft';

export interface WarpToolState {
  /** Outil actif sur la scène (exclusif avec les autres outils de tracé, voir `StageCanvas`). */
  active: boolean;
  mode: WarpMode;
  /** Affiche le maillage (désactiver pour juger le résultat sans la grille par-dessus). */
  showMesh: boolean;
  /** Sommets sélectionnés (mode direct), index de la grille. */
  selectedVertices: readonly number[];
  /** Point souple sélectionné (mode souple). */
  selectedDeformerId: string | null;
  /** Rayon donné aux nouveaux points souples (hauteurs de contenu). */
  defaultRadius: number;
}

/** État d'interface de l'outil de déformation, partagé entre la scène (`WarpOverlay`) et l'inspecteur. */
export class WarpToolStore extends ToolStore<WarpToolState> {
  constructor() {
    super({ active: false, mode: 'direct', showMesh: true, selectedVertices: [], selectedDeformerId: null, defaultRadius: DEFAULT_SOFT_RADIUS });
  }

  /** Change de mode en vidant la sélection (une sélection de sommets n'a pas de sens en mode souple, et inversement). */
  setMode(mode: WarpMode): void {
    if (mode !== this.getSnapshot().mode) this.set({ mode, selectedVertices: [], selectedDeformerId: null });
  }

  clearSelection(): void {
    const s = this.getSnapshot();
    if (s.selectedVertices.length > 0 || s.selectedDeformerId) this.set({ selectedVertices: [], selectedDeformerId: null });
  }

  deactivate(): void {
    if (this.getSnapshot().active) this.set({ active: false, selectedVertices: [], selectedDeformerId: null });
  }
}
