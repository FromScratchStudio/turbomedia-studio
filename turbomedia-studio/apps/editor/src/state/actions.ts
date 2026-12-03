import {
  addLayer,
  addMarker,
  copyLayerStyle,
  createAdjustLayer,
  createLayerForAsset,
  createPanelLayer,
  createRoughLayer,
  createTextLayer,
  duplicateGroup as duplicateGroupLayers,
  duplicateLayer,
  groupHasCollectiveJitter,
  groupLayers,
  mapLayer,
  mapSequence,
  pasteLayerStyle,
  removeGroupAndLayers,
  removeKeyframeAt,
  removeKeyframesAt,
  removeLayer,
  removeMarker,
  removeShot,
  MIN_SHOT_DURATION,
  splitShotAt,
  startShots,
  samplePropertyAt,
  setLayerValues,
  splitLayer,
  stageDeltaToLayerDelta,
  ungroupLayers,
  updateGroup,
  type AnimatableProp,
  type Asset,
  type Group,
  type Layer,
  type LayerStyle,
  type Sequence,
} from '@turbomedia/core';
import { notify } from '../components/notify';
import type { PlaybackClock } from './clock';
import { selectLayer, selectSequence } from './context';
import type { EditorStore, UpdateOptions } from './store';

/** Presse-papiers « mise en page » : partagé par tous les calques de la session (pas persisté). */
let layerStyleClipboard: LayerStyle | null = null;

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

  /**
   * Dissocie un groupe : ses calques restent en place (sa transformation/ses effets sont reportés dans
   * leurs propres valeurs — voir `bakeGroupIntoLayer`). Seuls son tremblement/clignotement d'ensemble ne
   * peuvent pas l'être (chaque calque tremblerait pour son compte) : on le signale plutôt que de les
   * perdre en silence.
   */
  const ungroupGroup = (groupId: string) => {
    const group = currentSequence().groups.find((g) => g.id === groupId);
    if (!group) return;
    updateSequence((s) => ungroupLayers(s, groupId));
    if (groupHasCollectiveJitter(group)) notify('Groupe dissocié : son tremblement/clignotement d’ensemble ne s’applique plus (il était propre au groupe).');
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

    addPanelLayer() {
      insertLayer(createPanelLayer(store.getState().project.stage, insertionRange()));
    },

    addAdjustLayer() {
      insertLayer(createAdjustLayer(store.getState().project.stage, insertionRange()));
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

    /** Copie la « mise en page » (recadrage, bordure, masque, images clés/transitions, effets, style de
     *  texte…) du calque sélectionné — pas son contenu ni sa place dans la timeline (voir `LayerStyle`). */
    copySelectedLayerStyle() {
      const layer = selectLayer(store.getState());
      if (!layer) return;
      layerStyleClipboard = copyLayerStyle(layer);
      notify('Mise en page copiée.');
    },

    /** Colle la mise en page précédemment copiée sur le calque sélectionné (remplace entièrement la sienne). */
    pasteStyleToSelectedLayer() {
      const layer = selectLayer(store.getState());
      if (!layer) return;
      if (!layerStyleClipboard) return notify('Copiez d’abord la mise en page d’un calque (bouton « Copier le style »).', 'error');
      updateLayer(layer.id, (l) => pasteLayerStyle(l, layerStyleClipboard!));
    },

    hasLayerStyleClipboard(): boolean {
      return layerStyleClipboard !== null;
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

    /** Coupe le plan du découpage à la tête de lecture (crée le découpage s'il n'existe pas) et sélectionne le nouveau plan. */
    splitShotAtPlayhead() {
      let shotId: string | undefined;
      updateSequence((s) => {
        const result = splitShotAt(s, clock.time);
        shotId = result.shot?.id;
        return result.sequence;
      });
      if (shotId) store.selectShot(shotId);
      else notify(`Impossible de couper ici : chaque plan doit durer au moins ${MIN_SHOT_DURATION} ms (et la coupe être dans la séquence).`, 'error');
    },

    /** Coupe le plan à un instant précis (outil lame sur la piste « Découpage »). */
    splitShotAtTime(t: number) {
      let shotId: string | undefined;
      updateSequence((s) => {
        const result = splitShotAt(s, t);
        shotId = result.shot?.id;
        return result.sequence;
      });
      if (shotId) store.selectShot(shotId);
    },

    /** Commence un découpage : un seul plan couvrant toute la séquence, sélectionné pour être décrit tout de suite. */
    startShots() {
      let shotId: string | undefined;
      updateSequence((s) => {
        const result = startShots(s);
        shotId = result.shot?.id;
        return result.sequence;
      });
      if (shotId) store.selectShot(shotId);
    },

    /** Supprime la sélection la plus précise : image clé (de calque ou de groupe), puis point d'arrêt, puis plan du découpage (fusionné avec son voisin), puis groupe (et ses calques), puis calque. */
    deleteSelection() {
      const state = store.getState();
      const { selectedKeyframe: key, selectedGroupKeyframe: groupKey, selectedMarkerId, selectedShotId, selectedGroupId, selectedLayerId } = state;
      if (selectedShotId) {
        updateSequence((s) => removeShot(s, selectedShotId));
      } else if (key) {
        updateLayer(key.layerId, (l) => (key.prop ? removeKeyframeAt(l, key.prop, key.t) : removeKeyframesAt(l, key.t)));
        store.selectKeyframe(null);
      } else if (groupKey) {
        updateSequence((s) => updateGroup(s, groupKey.groupId, (g) => (groupKey.prop ? removeKeyframeAt(g, groupKey.prop, groupKey.t) : removeKeyframesAt(g, groupKey.t))));
        store.selectGroupKeyframe(null);
      } else if (selectedMarkerId) {
        updateSequence((s) => removeMarker(s, selectedMarkerId));
      } else if (selectedGroupId) {
        updateSequence((s) => removeGroupAndLayers(s, selectedGroupId));
      } else if (selectedLayerId) {
        updateSequence((s) => removeLayer(s, selectedLayerId));
      }
    },

    deleteLayer(layerId: string) {
      updateSequence((s) => removeLayer(s, layerId));
    },

    /** Regroupe la sélection multiple de la timeline (Ctrl/Maj+clic, ≥ 2 calques) et sélectionne le nouveau groupe. */
    groupSelectedLayers() {
      const ids = store.getState().multiSelectedLayerIds;
      if (ids.length < 2) return;
      let newGroupId: string | undefined;
      updateSequence((s) => {
        const result = groupLayers(s, ids);
        newGroupId = result.group?.id;
        return result.sequence;
      });
      if (newGroupId) store.selectGroup(newGroupId);
    },

    /** Dissocie le groupe sélectionné (ses calques restent, sans bouger). */
    ungroupSelectedGroup() {
      const groupId = store.getState().selectedGroupId;
      if (groupId) ungroupGroup(groupId);
    },

    ungroupGroup,

    /** Valeurs du groupe à la tête de lecture (crée/met à jour les images clés des propriétés déjà animées, comme `setValues` pour un calque). */
    setGroupValues(groupId: string, values: Partial<Record<AnimatableProp, number>>, options?: UpdateOptions) {
      updateSequence((s) => updateGroup(s, groupId, (g) => setLayerValues(g, values, clock.time)), options);
    },

    /** Modifie les propriétés/images clés du groupe (bascule d'image clé, courbe, transition…). */
    updateGroupAnimation(groupId: string, fn: (g: Group) => Group, options?: UpdateOptions) {
      updateSequence((s) => updateGroup(s, groupId, fn), options);
    },

    /** Duplique le groupe (et tous ses calques) et sélectionne la copie. */
    duplicateGroup(groupId: string) {
      let copyId: string | undefined;
      updateSequence((s) => {
        const result = duplicateGroupLayers(s, groupId);
        copyId = result.group?.id;
        return result.sequence;
      });
      if (copyId) store.selectGroup(copyId);
    },

    /** Flèches : déplace le groupe sélectionné, sinon le calque sélectionné (déplacement converti dans le repère de son groupe s'il en a un, pour suivre la flèche à l'écran). */
    nudgeSelectedLayer(dx: number, dy: number) {
      const t = clock.time;
      const groupId = store.getState().selectedGroupId;
      if (groupId) {
        updateSequence((s) => updateGroup(s, groupId, (g) => setLayerValues(g, { x: samplePropertyAt(g, 'x', t) + dx, y: samplePropertyAt(g, 'y', t) + dy }, t)));
        return;
      }
      const layer = selectLayer(store.getState());
      if (!layer || layer.locked) return;
      const local = stageDeltaToLayerDelta(currentSequence(), layer, t, dx, dy);
      updateLayer(layer.id, (l) =>
        setLayerValues(l, { x: samplePropertyAt(l, 'x', t) + local.dx, y: samplePropertyAt(l, 'y', t) + local.dy }, t),
      );
    },
  };
}

export type EditorActions = ReturnType<typeof createActions>;
