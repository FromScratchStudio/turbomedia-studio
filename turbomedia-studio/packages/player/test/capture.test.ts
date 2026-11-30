import { describe, expect, it } from 'vitest';
import { computeLayerState, createProject, createTextLayer, LAYER_KINDS, setLayerValues, updateCrop, updateMask, type Stage } from '@turbomedia/core';
import { isCapturableKind, layerCaptureBounds } from '../src';

const stage: Stage = { width: 800, height: 600, background: '#000000' };

function stateFor(patch: Record<string, number> = {}) {
  const base = setLayerValues(createTextLayer(stage, { start: 0, end: 1000 }), { x: 100, y: 50, width: 200, height: 100, rotation: 0, scale: 1, ...patch }, 0);
  return computeLayerState(base, 0);
}

describe('isCapturableKind', () => {
  it('exclut audio, réglages et contenu iframe (html/embed/code)', () => {
    expect(isCapturableKind('audio')).toBe(false);
    expect(isCapturableKind('adjust')).toBe(false);
    expect(isCapturableKind('html')).toBe(false);
    expect(isCapturableKind('embed')).toBe(false);
    expect(isCapturableKind('code')).toBe(false);
  });

  it('accepte tous les autres genres', () => {
    for (const kind of LAYER_KINDS) {
      if (['audio', 'adjust', 'html', 'embed', 'code'].includes(kind)) continue;
      expect(isCapturableKind(kind)).toBe(true);
    }
  });
});

describe('layerCaptureBounds', () => {
  it('sans recadrage ni masque : la boîte du calque telle quelle', () => {
    const state = stateFor();
    expect(layerCaptureBounds(state, undefined, undefined)).toEqual({ x: 100, y: 50, width: 200, height: 100 });
  });

  it('recadrage (10%–90%) : la boîte se réduit en conséquence', () => {
    const layer = updateCrop(createTextLayer(stage, { start: 0, end: 1000 }), (s) => ({ ...s, x0: 10, y0: 10, x1: 90, y1: 90 }));
    const state = computeLayerState(setLayerValues(layer, { x: 100, y: 50, width: 200, height: 100, rotation: 0, scale: 1 }, 0), 0);
    // 10%*200=20, 90%*200=180 → largeur 160 ; 10%*100=10, 90%*100=90 → hauteur 80
    expect(layerCaptureBounds(state, layer.crop, undefined)).toEqual({ x: 120, y: 60, width: 160, height: 80 });
  });

  it('masque « reveal » : réduit comme le recadrage', () => {
    const layer = updateMask(createTextLayer(stage, { start: 0, end: 1000 }), (m) => ({ ...m, mode: 'reveal' }));
    const stateLayer = setLayerValues(layer, { x: 100, y: 50, width: 200, height: 100, rotation: 0, scale: 1, maskX0: 25, maskY0: 25, maskX1: 75, maskY1: 75 }, 0);
    const state = computeLayerState(stateLayer, 0);
    expect(layerCaptureBounds(state, undefined, layer.mask)).toEqual({ x: 150, y: 75, width: 100, height: 50 });
  });

  it('masque « subtract » : ne réduit PAS la boîte (retire l’intérieur, ne limite pas la zone visible à lui)', () => {
    const layer = updateMask(createTextLayer(stage, { start: 0, end: 1000 }), (m) => ({ ...m, mode: 'subtract' }));
    const stateLayer = setLayerValues(layer, { x: 100, y: 50, width: 200, height: 100, rotation: 0, scale: 1, maskX0: 25, maskY0: 25, maskX1: 75, maskY1: 75 }, 0);
    const state = computeLayerState(stateLayer, 0);
    expect(layerCaptureBounds(state, undefined, layer.mask)).toEqual({ x: 100, y: 50, width: 200, height: 100 });
  });

  it('recadrage ET masque (reveal) : les deux réductions s’intersectent', () => {
    const layer = updateMask(updateCrop(createTextLayer(stage, { start: 0, end: 1000 }), (s) => ({ ...s, x0: 0, y0: 0, x1: 60, y1: 100 })), (m) => ({ ...m, mode: 'reveal' }));
    const stateLayer = setLayerValues(layer, { x: 100, y: 50, width: 200, height: 100, rotation: 0, scale: 1, maskX0: 40, maskY0: 0, maskX1: 100, maskY1: 100 }, 0);
    const state = computeLayerState(stateLayer, 0);
    // recadrage : x in [0,120] (0–60% de 200) ; masque : x in [80,200] (40–100%) → intersection x in [80,120], largeur 40.
    expect(layerCaptureBounds(state, layer.crop, layer.mask)).toEqual({ x: 180, y: 50, width: 40, height: 100 });
  });

  it('rotation à 90° : la boîte englobante pivote autour du centre (largeur/hauteur transposées)', () => {
    const state = stateFor({ rotation: 90 });
    // centre à (100+100, 50+50) = (200,100) ; un rectangle 200×100 pivoté à 90° donne une boîte englobante 100×200, centrée au même point.
    expect(layerCaptureBounds(state, undefined, undefined)).toEqual({ x: 150, y: 0, width: 100, height: 200 });
  });

  it('échelle 2× : la boîte double, toujours centrée au même point', () => {
    const state = stateFor({ scale: 2 });
    // centre (200,100) ; 200×100 à l'échelle 2 → 400×200, centré au même point → coin (0,0).
    expect(layerCaptureBounds(state, undefined, undefined)).toEqual({ x: 0, y: 0, width: 400, height: 200 });
  });
});
