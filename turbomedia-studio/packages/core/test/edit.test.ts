import { describe, expect, it } from 'vitest';
import {
  addMarker,
  applyTransitionPreset,
  createProject,
  createTextLayer,
  moveLayerInTime,
  reorderLayer,
  setLayerValue,
  stepStops,
  toggleKeyframe,
  addLayer,
  type Sequence,
} from '../src';

const project = createProject({ title: 'Test', width: 1000, height: 500 });
const baseLayer = createTextLayer(project.stage, { start: 0, end: 4000 });

describe('setLayerValue', () => {
  it('modifie la valeur de base d\'une propriété non animée', () => {
    const next = setLayerValue(baseLayer, 'x', 12, 1000);
    expect(next.props.x).toBe(12);
    expect(next.tracks.x).toBeUndefined();
  });

  it('crée une clé si la propriété est animée', () => {
    const animated = toggleKeyframe(baseLayer, 'x', 0);
    const next = setLayerValue(animated, 'x', 300, 2000);
    expect(next.tracks.x?.map((k) => [k.t, k.v])).toEqual([
      [0, baseLayer.props.x],
      [2000, 300],
    ]);
  });
});

describe('toggleKeyframe', () => {
  it('la suppression de la dernière clé fige la valeur en base', () => {
    let layer = toggleKeyframe(baseLayer, 'opacity', 0);
    layer = setLayerValue(layer, 'opacity', 0.3, 0);
    layer = toggleKeyframe(layer, 'opacity', 0);
    expect(layer.tracks.opacity).toBeUndefined();
    expect(layer.props.opacity).toBe(0.3);
  });
});

describe('moveLayerInTime', () => {
  it('emporte les images clés', () => {
    const layer = toggleKeyframe(baseLayer, 'y', 500);
    const moved = moveLayerInTime(layer, 1000);
    expect([moved.start, moved.end]).toEqual([1000, 5000]);
    expect(moved.tracks.y?.[0]?.t).toBe(1500);
  });
});

describe('séquence', () => {
  const sequence: Sequence = { ...project.sequences[0]!, duration: 5000 };

  it('calcule les arrêts turbomédia', () => {
    let s = addMarker(sequence, 2000).sequence;
    s = addMarker(s, 1000).sequence;
    s = addMarker(s, 0).sequence;
    expect(addMarker(s, 1000).marker).toBeUndefined();
    expect(stepStops(s)).toEqual([1000, 2000, 5000]);
  });

  it('réordonne les calques', () => {
    const a = createTextLayer(project.stage, { start: 0, end: 10 });
    const b = createTextLayer(project.stage, { start: 0, end: 10 });
    const s = addLayer(addLayer(sequence, a), b);
    expect(reorderLayer(s, a.id, 'forward').layers.map((l) => l.id)).toEqual([b.id, a.id]);
    expect(reorderLayer(s, a.id, 'backward')).toBe(s);
  });
});

describe('transitions prédéfinies', () => {
  it('fondu entrant de 0 à l\'opacité courante', () => {
    const layer = applyTransitionPreset(baseLayer, 'fade-in', project.stage);
    expect(layer.tracks.opacity?.map((k) => [k.t, k.v])).toEqual([
      [0, 0],
      [600, 1],
    ]);
  });
});
