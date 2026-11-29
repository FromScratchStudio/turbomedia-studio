import { describe, expect, it } from 'vitest';
import type { LayerState } from '@turbomedia/core';
import { toLayerLocal } from '../src/editor/StageCanvas';

function state(patch: Partial<LayerState> = {}): LayerState {
  return {
    x: 100,
    y: 50,
    width: 200,
    height: 100,
    rotation: 0,
    scale: 1,
    opacity: 1,
    volume: 1,
    pan: 0,
    progress: 0,
    maskX0: 10,
    maskY0: 10,
    maskX1: 90,
    maskY1: 90,
    maskFeather: 0,
    shakeIntensity: 0,
    shakeSpeed: 8,
    blinkAmount: 0,
    blinkSpeed: 500,
    blinkChaos: 0,
    chromaAmount: 0,
    hue: 0,
    saturation: 1,
    lightness: 0,
    contrast: 1,
    exposure: 0,
    active: true,
    ...patch,
  };
}

describe('toLayerLocal', () => {
  it('sans rotation ni échelle : coin haut-gauche → (0,0), centre → (w/2,h/2)', () => {
    const s = state();
    expect(toLayerLocal(s, { x: 100, y: 50 })).toEqual({ x: 0, y: 0 });
    expect(toLayerLocal(s, { x: 200, y: 100 })).toEqual({ x: 100, y: 50 });
  });

  it("l'échelle ne change pas les coordonnées locales retrouvées (même point relatif)", () => {
    const s = state({ scale: 2 });
    // à l'échelle 2, un déplacement de 2*40px en scène correspond à 40px dans le repère local non mis à l'échelle.
    const stagePoint = { x: 100 + 100 + 2 * 40, y: 50 + 50 };
    expect(toLayerLocal(s, stagePoint).x).toBeCloseTo(100 + 40, 5);
  });

  it('la rotation est correctement inversée (round-trip avec la transformation directe du rendu)', () => {
    const s = state({ rotation: 90 });
    const cx = s.x + s.width / 2;
    const cy = s.y + s.height / 2;
    // point local à droite du centre (local x = width, y = height/2) ; transformation directe
    // (même convention que `render()`/`SelectionOverlay` : translate → rotate → scale) : rotation de 90°
    // envoie l'axe local +x vers l'axe scène +y.
    const localOffsetX = s.width / 2;
    const angle = (90 * Math.PI) / 180;
    const stagePoint = { x: cx + localOffsetX * Math.cos(angle), y: cy + localOffsetX * Math.sin(angle) };
    const local = toLayerLocal(s, stagePoint);
    expect(local.x).toBeCloseTo(s.width, 5);
    expect(local.y).toBeCloseTo(s.height / 2, 5);
  });

  it('point hors-calque : coordonnées locales hors de [0,width]×[0,height] (pas de clamp ici — fait par l’appelant)', () => {
    const s = state();
    const local = toLayerLocal(s, { x: 0, y: 0 });
    expect(local.x).toBeLessThan(0);
    expect(local.y).toBeLessThan(0);
  });
});
