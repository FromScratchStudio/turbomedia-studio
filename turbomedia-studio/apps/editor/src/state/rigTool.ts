import { ToolStore } from './toolStore';

/**
 * Modes de l'outil Squelette. Les deux premiers modifient la pose de REPOS (« setup ») et montrent
 * l'image au repos ; `pose` modifie la pose courante (ce que verra le lecteur) ; `weights` peint
 * l'influence des os sur l'image, au repos.
 */
export const RIG_MODES = ['create', 'setup', 'pose', 'weights'] as const;
export type RigMode = (typeof RIG_MODES)[number];

export const RIG_MODE_LABELS: Record<RigMode, string> = {
  create: 'Créer des os',
  setup: 'Ajuster le repos',
  pose: 'Poser',
  weights: 'Peindre les poids',
};

/** Le mode travaille-t-il sur la pose de repos (image montrée au repos) ? */
export const isRestMode = (mode: RigMode): boolean => mode !== 'pose';

export interface RigToolState {
  /** Outil actif sur la scène (exclusif avec les autres outils de tracé, voir `StageCanvas`). */
  active: boolean;
  mode: RigMode;
  selectedBoneId: string | null;
  /** Rayon du pinceau de poids, en pixels d'écran. */
  brushRadius: number;
  /** Intensité d'un coup de pinceau (0–1). */
  brushStrength: number;
}

export const MIN_BRUSH_RADIUS = 5;
export const MAX_BRUSH_RADIUS = 300;

/** État d'interface de l'outil Squelette, partagé entre la scène (`RigOverlay`) et l'inspecteur (`RigSection`). */
export class RigToolStore extends ToolStore<RigToolState> {
  constructor() {
    super({ active: false, mode: 'create', selectedBoneId: null, brushRadius: 40, brushStrength: 0.25 });
  }

  clearSelection(): void {
    if (this.getSnapshot().selectedBoneId) this.set({ selectedBoneId: null });
  }

  deactivate(): void {
    if (this.getSnapshot().active) this.set({ active: false });
  }
}
