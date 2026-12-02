import type { AnimatableProp, Project } from '@turbomedia/core';

export interface KeyframeSelection {
  layerId: string;
  /** `null` : toutes les propriétés portant une clé à cet instant (ligne repliée). */
  prop: AnimatableProp | null;
  t: number;
}

/** Image clé d'un groupe (voir `Group` — ses propriétés s'animent comme celles d'un calque). */
export interface GroupKeyframeSelection {
  groupId: string;
  /** `null` : toutes les propriétés du groupe portant une clé à cet instant. */
  prop: AnimatableProp | null;
  t: number;
}

export type SaveStatus = 'saved' | 'pending' | 'saving' | 'error';

export interface EditorState {
  project: Project;
  sequenceId: string;
  selectedLayerId: string | null;
  selectedKeyframe: KeyframeSelection | null;
  selectedMarkerId: string | null;
  selectedGroupId: string | null;
  selectedGroupKeyframe: GroupKeyframeSelection | null;
  /** Plan sélectionné dans la piste « Découpage » (voir `Shot`). */
  selectedShotId: string | null;
  /** Sélection multiple de calques (Ctrl/Maj+clic dans la timeline), pour l'action « Grouper » — indépendante de `selectedLayerId` (voir `toggleMultiSelect`). */
  multiSelectedLayerIds: readonly string[];
  canUndo: boolean;
  canRedo: boolean;
  saveStatus: SaveStatus;
}

export interface UpdateOptions {
  /** `false` pendant un glisser : l'état d'origine a déjà été mémorisé par `checkpoint()`. */
  record?: boolean;
}

type Listener = () => void;

const HISTORY_LIMIT = 200;

/**
 * Magasin de l'éditeur : état immuable, historique annuler/rétablir par instantanés.
 * Compatible avec `useSyncExternalStore`.
 */
export class EditorStore {
  private state: EditorState;
  private readonly listeners = new Set<Listener>();
  private undoStack: Project[] = [];
  private redoStack: Project[] = [];

  constructor(project: Project) {
    this.state = {
      project,
      sequenceId: project.sequences[0]!.id,
      selectedLayerId: null,
      selectedKeyframe: null,
      selectedMarkerId: null,
      selectedGroupId: null,
      selectedGroupKeyframe: null,
      selectedShotId: null,
      multiSelectedLayerIds: [],
      canUndo: false,
      canRedo: false,
      saveStatus: 'saved',
    };
  }

  readonly getState = (): EditorState => this.state;

  readonly subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  updateProject(recipe: (project: Project) => Project, options: UpdateOptions = {}): void {
    const current = this.state.project;
    const next = recipe(current);
    if (next === current) return;
    if (options.record !== false) this.pushUndo(current);
    this.set({ project: next, saveStatus: 'pending' });
    this.ensureValidSelection();
  }

  /** Mémorise l'état courant comme point d'annulation (début d'un geste continu). */
  checkpoint(): void {
    this.pushUndo(this.state.project);
    this.set({});
  }

  undo(): void {
    const previous = this.undoStack.pop();
    if (!previous) return;
    this.redoStack.push(this.state.project);
    this.set({ project: previous, saveStatus: 'pending' });
    this.ensureValidSelection();
  }

  redo(): void {
    const next = this.redoStack.pop();
    if (!next) return;
    this.undoStack.push(this.state.project);
    this.set({ project: next, saveStatus: 'pending' });
    this.ensureValidSelection();
  }

  selectSequence(sequenceId: string): void {
    this.set({
      sequenceId,
      selectedLayerId: null,
      selectedKeyframe: null,
      selectedMarkerId: null,
      selectedGroupId: null,
      selectedGroupKeyframe: null,
      selectedShotId: null,
      multiSelectedLayerIds: [],
    });
  }

  selectLayer(layerId: string | null): void {
    if (
      layerId === this.state.selectedLayerId &&
      !this.state.selectedKeyframe &&
      !this.state.selectedMarkerId &&
      !this.state.selectedGroupId &&
      !this.state.selectedGroupKeyframe &&
      !this.state.selectedShotId &&
      this.state.multiSelectedLayerIds.length === 0
    ) {
      return;
    }
    this.set({ selectedLayerId: layerId, selectedKeyframe: null, selectedMarkerId: null, selectedGroupId: null, selectedGroupKeyframe: null, selectedShotId: null, multiSelectedLayerIds: [] });
  }

  selectKeyframe(selection: KeyframeSelection | null): void {
    this.set({ selectedKeyframe: selection, selectedLayerId: selection?.layerId ?? this.state.selectedLayerId, selectedMarkerId: null, selectedGroupKeyframe: null, selectedShotId: null });
  }

  selectMarker(markerId: string | null): void {
    this.set({ selectedMarkerId: markerId, selectedKeyframe: null, selectedGroupId: null, selectedGroupKeyframe: null, selectedShotId: null, multiSelectedLayerIds: [] });
  }

  selectGroup(groupId: string | null): void {
    this.set({ selectedGroupId: groupId, selectedLayerId: null, selectedKeyframe: null, selectedMarkerId: null, selectedGroupKeyframe: null, selectedShotId: null, multiSelectedLayerIds: [] });
  }

  /** Plan du découpage (piste « Découpage ») : sélection exclusive, comme un point d'arrêt. */
  selectShot(shotId: string | null): void {
    this.set({
      selectedShotId: shotId,
      selectedLayerId: null,
      selectedKeyframe: null,
      selectedMarkerId: null,
      selectedGroupId: null,
      selectedGroupKeyframe: null,
      multiSelectedLayerIds: [],
    });
  }

  /** Image clé d'un GROUPE (même rôle que `selectKeyframe` pour un calque) : sélectionne aussi le groupe. */
  selectGroupKeyframe(selection: GroupKeyframeSelection | null): void {
    this.set({
      selectedGroupKeyframe: selection,
      selectedShotId: null,
      selectedGroupId: selection?.groupId ?? this.state.selectedGroupId,
      selectedLayerId: null,
      selectedKeyframe: null,
      selectedMarkerId: null,
      multiSelectedLayerIds: [],
    });
  }

  /** Ctrl/Maj+clic sur un calque dans la timeline : ajoute/retire ce calque de la sélection multiple (pour « Grouper »), sans toucher à `selectedLayerId`. */
  toggleMultiSelect(layerId: string): void {
    const current = this.state.multiSelectedLayerIds;
    const next = current.includes(layerId) ? current.filter((id) => id !== layerId) : [...current, layerId];
    this.set({ multiSelectedLayerIds: next, selectedGroupId: null, selectedGroupKeyframe: null, selectedShotId: null, selectedMarkerId: null, selectedKeyframe: null });
  }

  clearMultiSelect(): void {
    if (this.state.multiSelectedLayerIds.length === 0) return;
    this.set({ multiSelectedLayerIds: [] });
  }

  setSaveStatus(saveStatus: SaveStatus): void {
    if (saveStatus !== this.state.saveStatus) this.set({ saveStatus });
  }

  private pushUndo(project: Project): void {
    this.undoStack.push(project);
    if (this.undoStack.length > HISTORY_LIMIT) this.undoStack.shift();
    this.redoStack = [];
  }

  /** Après annulation ou suppression, la sélection ne doit pas pointer vers un élément disparu. */
  private ensureValidSelection(): void {
    const { project, sequenceId, selectedLayerId, selectedMarkerId, selectedGroupId, multiSelectedLayerIds } = this.state;
    const sequence = project.sequences.find((s) => s.id === sequenceId) ?? project.sequences[0]!;
    const patch: Partial<EditorState> = {};
    if (sequence.id !== sequenceId) patch.sequenceId = sequence.id;
    if (selectedLayerId && !sequence.layers.some((l) => l.id === selectedLayerId)) {
      patch.selectedLayerId = null;
      patch.selectedKeyframe = null;
    }
    if (selectedMarkerId && !sequence.markers.some((m) => m.id === selectedMarkerId)) patch.selectedMarkerId = null;
    if (selectedGroupId && !sequence.groups.some((g) => g.id === selectedGroupId)) {
      patch.selectedGroupId = null;
      patch.selectedGroupKeyframe = null;
    }
    if (this.state.selectedShotId && !sequence.shots.some((s) => s.id === this.state.selectedShotId)) patch.selectedShotId = null;
    const stillThere = multiSelectedLayerIds.filter((id) => sequence.layers.some((l) => l.id === id));
    if (stillThere.length !== multiSelectedLayerIds.length) patch.multiSelectedLayerIds = stillThere;
    if (Object.keys(patch).length > 0) this.set(patch);
  }

  private set(patch: Partial<EditorState>): void {
    this.state = {
      ...this.state,
      ...patch,
      canUndo: this.undoStack.length > 0,
      canRedo: this.redoStack.length > 0,
    };
    for (const listener of this.listeners) listener();
  }
}
