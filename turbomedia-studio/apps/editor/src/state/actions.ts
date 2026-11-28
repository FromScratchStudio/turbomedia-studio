import {
  addLayer,
  addMarker,
  createLayerForAsset,
  createRoughLayer,
  createTextLayer,
  duplicateLayer,
  mapLayer,
  mapSequence,
  removeKeyframeAt,
  removeKeyframesAt,
  removeLayer,
  removeMarker,
  samplePropertyAt,
  setLayerValues,
  splitLayer,
  type AnimatableProp,
  type Asset,
  type Layer,
  type Sequence,
} from '@turbomedia/core';
import type { PlaybackClock } from './clock';
import { selectLayer, selectSequence } from './context';
import type { EditorStore, UpdateOptions } from './store';

/** Commandes de haut niveau de l'éditeur, partagées par l'interface et les raccourcis clavier. */
export function createActions(store: EditorStore, clock: PlaybackClock) {
  const currentSequence = () => selectSequence(store.getState());

  const updateSequence = (fn: (s: Sequence) => Sequence, options?: UpdateOptions) =>
    store.updateProject((p) => mapSequence(p, currentSequence().id, fn), options);

  const updateLayer = (layerId: string, fn: (l: Layer) => Layer, options?: UpdateOptions) =>
    store.updateProject((p) => mapLayer(p, currentSequence().id, layerId, fn), options);

  /** Fenêtre par défaut d'un nouveau calque : de la tête de lecture à la fin de la séquence. */
  const insertionRange = () => {
    const { duration } = currentSequence();
    const start = Math.min(clock.time, Math.max(0, duration - 100));
    return { start, end: duration };
  };

  const insertLayer = (layer: Layer) => {
    updateSequence((s) => addLayer(s, layer));
    store.selectLayer(layer.id);
  };

  return {
    updateSequence,
    updateLayer,

    /** Valeurs de transformation à l'instant courant (crée des clés pour les propriétés animées). */
    setValues(layerId: string, values: Partial<Record<AnimatableProp, number>>, options?: UpdateOptions) {
      updateLayer(layerId, (l) => setLayerValues(l, values, clock.time), options);
    },

    addAssetLayer(asset: Asset, center?: { x: number; y: number }) {
      const { project } = store.getState();
      const layer = createLayerForAsset(asset, project.stage, insertionRange());
      if (center) {
        layer.props.x = Math.round(center.x - layer.props.width / 2);
        layer.props.y = Math.round(center.y - layer.props.height / 2);
      }
      insertLayer(layer);
    },

    /** Comme `addAssetLayer`, mais à un instant précis plutôt qu'à la tête de lecture courante
     *  (ex. un enregistrement micro démarré pendant la lecture, dont le calque doit commencer
     *  là où l'enregistrement a réellement débuté, pas là où la tête se trouve à la validation). */
    insertAssetLayerAt(asset: Asset, start: number) {
      const { project } = store.getState();
      const layer = createLayerForAsset(asset, project.stage, { start, end: currentSequence().duration });
      insertLayer(layer);
    },

    addTextLayer() {
      insertLayer(createTextLayer(store.getState().project.stage, insertionRange()));
    },

    addRoughLayer() {
      insertLayer(createRoughLayer(store.getState().project.stage, insertionRange()));
    },

    /** Outil lame : coupe le calque en deux à l'instant `t` (vidéo/audio reprennent le média exactement où le premier morceau s'arrête). */
    splitLayerAt(layerId: string, t: number) {
      let newLayerId: string | undefined;
      updateSequence((s) => {
        const result = splitLayer(s, layerId, t);
        newLayerId = result.layer?.id;
        return result.sequence;
      });
      if (newLayerId) store.selectLayer(newLayerId);
    },

    duplicateSelectedLayer() {
      const layerId = store.getState().selectedLayerId;
      if (!layerId) return;
      let copyId: string | undefined;
      updateSequence((s) => {
        const result = duplicateLayer(s, layerId);
        copyId = result.layer?.id;
        return result.sequence;
      });
      if (copyId) store.selectLayer(copyId);
    },

    addMarkerAtPlayhead() {
      let markerId: string | undefined;
      updateSequence((s) => {
        const result = addMarker(s, clock.time);
        markerId = result.marker?.id;
        return result.sequence;
      });
      if (markerId) store.selectMarker(markerId);
    },

    /** Supprime la sélection la plus précise : image clé, puis point d'arrêt, puis calque. */
    deleteSelection() {
      const state = store.getState();
      const { selectedKeyframe: key, selectedMarkerId, selectedLayerId } = state;
      if (key) {
        updateLayer(key.layerId, (l) => (key.prop ? removeKeyframeAt(l, key.prop, key.t) : removeKeyframesAt(l, key.t)));
        store.selectKeyframe(null);
      } else if (selectedMarkerId) {
        updateSequence((s) => removeMarker(s, selectedMarkerId));
      } else if (selectedLayerId) {
        updateSequence((s) => removeLayer(s, selectedLayerId));
      }
    },

    deleteLayer(layerId: string) {
      updateSequence((s) => removeLayer(s, layerId));
    },

    nudgeSelectedLayer(dx: number, dy: number) {
      const layer = selectLayer(store.getState());
      if (!layer || layer.locked) return;
      const t = clock.time;
      updateLayer(layer.id, (l) =>
        setLayerValues(l, { x: samplePropertyAt(l, 'x', t) + dx, y: samplePropertyAt(l, 'y', t) + dy }, t),
      );
    },
  };
}

export type EditorActions = ReturnType<typeof createActions>;
