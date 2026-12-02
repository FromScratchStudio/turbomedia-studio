import { describe, expect, it } from 'vitest';
import { addLayer, createProject, createTextLayer, groupLayers, mapSequence, removeShot, splitShotAt } from '@turbomedia/core';
import { EditorStore } from '../src/state/store';

/** Projet avec 3 calques texte (a, b, c) dans une seule séquence, prêt pour les tests de sélection. */
function makeStore() {
  let project = createProject({ title: 'Sélection' });
  const sequenceId = project.sequences[0]!.id;
  const ids: string[] = [];
  for (const name of ['a', 'b', 'c']) {
    const layer = { ...createTextLayer(project.stage, { start: 0, end: 1000 }), name };
    ids.push(layer.id);
    project = mapSequence(project, sequenceId, (s) => addLayer(s, layer));
  }
  return { store: new EditorStore(project), ids: ids as [string, string, string] };
}

describe('EditorStore — sélection de groupe et sélection multiple', () => {
  it('selectGroup efface la sélection de calque/image clé/point d’arrêt/multiple', () => {
    const { store, ids } = makeStore();
    store.selectLayer(ids[0]);
    store.toggleMultiSelect(ids[1]);
    store.selectGroup('g1');
    const state = store.getState();
    expect(state.selectedGroupId).toBe('g1');
    expect(state.selectedLayerId).toBeNull();
    expect(state.multiSelectedLayerIds).toEqual([]);
  });

  it('selectLayer efface la sélection de groupe et la sélection multiple', () => {
    const { store, ids } = makeStore();
    store.toggleMultiSelect(ids[0]);
    store.toggleMultiSelect(ids[1]);
    store.selectLayer(ids[2]);
    const state = store.getState();
    expect(state.selectedLayerId).toBe(ids[2]);
    expect(state.multiSelectedLayerIds).toEqual([]);
  });

  it('toggleMultiSelect ajoute puis retire un calque de la sélection multiple', () => {
    const { store, ids } = makeStore();
    store.toggleMultiSelect(ids[0]);
    expect(store.getState().multiSelectedLayerIds).toEqual([ids[0]]);
    store.toggleMultiSelect(ids[1]);
    expect(store.getState().multiSelectedLayerIds).toEqual([ids[0], ids[1]]);
    store.toggleMultiSelect(ids[0]);
    expect(store.getState().multiSelectedLayerIds).toEqual([ids[1]]);
  });

  it('toggleMultiSelect efface la sélection de groupe/point d’arrêt/image clé en cours', () => {
    const { store, ids } = makeStore();
    store.selectGroup('g1');
    store.toggleMultiSelect(ids[0]);
    expect(store.getState().selectedGroupId).toBeNull();
  });

  it('clearMultiSelect vide la sélection multiple, sans rien faire si elle est déjà vide', () => {
    const { store, ids } = makeStore();
    store.toggleMultiSelect(ids[0]);
    store.clearMultiSelect();
    expect(store.getState().multiSelectedLayerIds).toEqual([]);
    store.clearMultiSelect(); // ne doit pas planter ni notifier à vide
    expect(store.getState().multiSelectedLayerIds).toEqual([]);
  });

  it('ensureValidSelection annule le groupe sélectionné si l’annulation le fait disparaître', () => {
    const { store, ids } = makeStore();
    let groupId: string | undefined;
    store.updateProject((p) =>
      mapSequence(p, store.getState().sequenceId, (s) => {
        const result = groupLayers(s, [ids[0], ids[1]]);
        groupId = result.group!.id;
        return result.sequence;
      }),
    );
    store.selectGroup(groupId!);
    expect(store.getState().selectedGroupId).toBe(groupId);
    store.undo(); // avant le regroupement : le groupe n'existait pas encore
    expect(store.getState().selectedGroupId).toBeNull();
  });

  it('ensureValidSelection retire de la sélection multiple tout calque supprimé par l’annulation', () => {
    const { store, ids } = makeStore();
    store.toggleMultiSelect(ids[0]);
    store.toggleMultiSelect(ids[1]);
    store.updateProject((p) => mapSequence(p, store.getState().sequenceId, (s) => ({ ...s, layers: s.layers.filter((l) => l.id !== ids[0]) })));
    expect(store.getState().multiSelectedLayerIds).toEqual([ids[1]]);
  });
});

describe('EditorStore — image clé de groupe', () => {
  function withGroup() {
    const { store, ids } = makeStore();
    let groupId = '';
    store.updateProject((p) =>
      mapSequence(p, store.getState().sequenceId, (s) => {
        const result = groupLayers(s, [ids[0], ids[1]]);
        groupId = result.group!.id;
        return result.sequence;
      }),
    );
    return { store, ids, groupId };
  }

  it('sélectionner une image clé de groupe sélectionne le groupe et désélectionne le calque/l’image clé de calque', () => {
    const { store, ids, groupId } = withGroup();
    store.selectKeyframe({ layerId: ids[2], prop: null, t: 0 });
    store.selectGroupKeyframe({ groupId, prop: null, t: 500 });
    const state = store.getState();
    expect(state.selectedGroupId).toBe(groupId);
    expect(state.selectedGroupKeyframe).toEqual({ groupId, prop: null, t: 500 });
    expect(state.selectedLayerId).toBeNull();
    expect(state.selectedKeyframe).toBeNull();
  });

  it('sélectionner un calque ou une image clé de calque désélectionne l’image clé de groupe', () => {
    const { store, ids, groupId } = withGroup();
    store.selectGroupKeyframe({ groupId, prop: null, t: 500 });
    store.selectLayer(ids[2]);
    expect(store.getState().selectedGroupKeyframe).toBeNull();
    store.selectGroupKeyframe({ groupId, prop: null, t: 500 });
    store.selectKeyframe({ layerId: ids[2], prop: null, t: 0 });
    expect(store.getState().selectedGroupKeyframe).toBeNull();
  });

  it('l’image clé de groupe est oubliée si le groupe disparaît (annulation)', () => {
    const { store, groupId } = withGroup();
    store.selectGroupKeyframe({ groupId, prop: null, t: 500 });
    store.undo();
    expect(store.getState().selectedGroupKeyframe).toBeNull();
    expect(store.getState().selectedGroupId).toBeNull();
  });
});

describe('EditorStore — plan du découpage', () => {
  it('sélectionner un plan désélectionne calque, groupe et point d’arrêt ; sélectionner un calque désélectionne le plan', () => {
    const { store, ids } = makeStore();
    store.selectLayer(ids[0]);
    store.selectShot('plan-1');
    expect(store.getState().selectedShotId).toBe('plan-1');
    expect(store.getState().selectedLayerId).toBeNull();
    store.selectLayer(ids[1]);
    expect(store.getState().selectedShotId).toBeNull();
  });

  it('le plan sélectionné est oublié s’il disparaît (fusionné, annulation…)', () => {
    const { store } = makeStore();
    let shotId = '';
    store.updateProject((p) =>
      mapSequence(p, store.getState().sequenceId, (s) => {
        const result = splitShotAt(s, 4000);
        shotId = result.shot!.id;
        return result.sequence;
      }),
    );
    store.selectShot(shotId);
    store.updateProject((p) => mapSequence(p, store.getState().sequenceId, (s) => removeShot(s, shotId)));
    expect(store.getState().selectedShotId).toBeNull();
  });
});
