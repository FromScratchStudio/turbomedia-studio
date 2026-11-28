import { describe, expect, it } from 'vitest';
import type { Shape } from '@turbomedia/core';
import { FULL_RECT_SHAPE, shapeClipPath, shapeVertices } from '../src';

const base: Shape = { kind: 'rect', x0: 10, y0: 20, x1: 90, y1: 80, corner: 0, sides: 6, rotation: 0 };

describe('shapeClipPath', () => {
  it('rect : inset() calé sur la boîte englobante', () => {
    expect(shapeClipPath(base)).toBe('inset(20% 10% 20% 10%)');
  });

  it('rect avec arrondi : round ajouté', () => {
    expect(shapeClipPath({ ...base, corner: 15 })).toBe('inset(20% 10% 20% 10% round 15%)');
  });

  it("couvre tout le calque sans recadrage (`FULL_RECT_SHAPE`)", () => {
    expect(shapeClipPath(FULL_RECT_SHAPE)).toBe('inset(0% 0% 0% 0%)');
  });

  it('circle : rayon = la moitié du plus petit côté de la boîte', () => {
    expect(shapeClipPath({ ...base, kind: 'circle' })).toBe('circle(30% at 50% 50%)');
  });

  it('ellipse : rayons distincts par axe', () => {
    expect(shapeClipPath({ ...base, kind: 'ellipse' })).toBe('ellipse(40% 30% at 50% 50%)');
  });

  it('triangle/diamond/polygon : polygone CSS depuis les sommets', () => {
    const shape: Shape = { kind: 'diamond', x0: 0, y0: 0, x1: 100, y1: 100, corner: 0, sides: 6, rotation: 0 };
    const clip = shapeClipPath(shape);
    expect(clip.startsWith('polygon(')).toBe(true);
    expect(clip).toContain('%');
  });
});

describe('shapeVertices', () => {
  it('diamant (rotation 0) : sommets haut/droite/bas/gauche', () => {
    const [top, right, bottom, left] = shapeVertices({ kind: 'diamond', x0: 0, y0: 0, x1: 100, y1: 100, corner: 0, sides: 6, rotation: 0 });
    expect(top![1]).toBeCloseTo(0, 5);
    expect(right![0]).toBeCloseTo(100, 5);
    expect(bottom![1]).toBeCloseTo(100, 5);
    expect(left![0]).toBeCloseTo(0, 5);
  });

  it('triangle : 3 sommets, apex en haut par défaut', () => {
    const vertices = shapeVertices({ kind: 'triangle', x0: 0, y0: 0, x1: 100, y1: 100, corner: 0, sides: 6, rotation: 0 });
    expect(vertices).toHaveLength(3);
    expect(vertices[0]![1]).toBeCloseTo(0, 5);
  });

  it('polygon : respecte le nombre de côtés demandé', () => {
    const vertices = shapeVertices({ kind: 'polygon', x0: 0, y0: 0, x1: 100, y1: 100, corner: 0, sides: 8, rotation: 0 });
    expect(vertices).toHaveLength(8);
  });

  it('rect/square : les 4 coins de la boîte, dans l\'ordre', () => {
    expect(shapeVertices(base)).toEqual([
      [10, 20],
      [90, 20],
      [90, 80],
      [10, 80],
    ]);
  });

  it('la rotation décale les sommets sans changer leur nombre ni leur rayon', () => {
    const shape: Shape = { kind: 'triangle', x0: 0, y0: 0, x1: 100, y1: 100, corner: 0, sides: 6, rotation: 0 };
    const rotated = shapeVertices({ ...shape, rotation: 60 });
    expect(rotated).toHaveLength(3);
    expect(rotated).not.toEqual(shapeVertices(shape));
  });

  describe('custom (polygone tracé par l’utilisateur)', () => {
    it('remet les sommets normalisés (0–100) à l’échelle dans la boîte courante', () => {
      const shape: Shape = { kind: 'custom', x0: 0, y0: 0, x1: 200, y1: 50, corner: 0, sides: 6, rotation: 0, points: [[0, 0], [100, 100], [50, 50]] };
      expect(shapeVertices(shape)).toEqual([
        [0, 0],
        [200, 50],
        [100, 25],
      ]);
    });

    it('la même forme tracée suit une boîte différente (position ET taille) sans recalculer les sommets', () => {
      const points: Shape['points'] = [[0, 0], [100, 0], [50, 100]];
      const small = shapeVertices({ kind: 'custom', x0: 0, y0: 0, x1: 10, y1: 10, corner: 0, sides: 6, rotation: 0, points });
      const movedAndBigger = shapeVertices({ kind: 'custom', x0: 50, y0: 50, x1: 150, y1: 150, corner: 0, sides: 6, rotation: 0, points });
      expect(small).toEqual([[0, 0], [10, 0], [5, 10]]);
      expect(movedAndBigger).toEqual([[50, 50], [150, 50], [100, 150]]);
    });

    it('se replie sur un rectangle si moins de 3 points sont fournis', () => {
      expect(shapeVertices({ ...base, kind: 'custom', points: [[0, 0], [1, 1]] })).toEqual(shapeVertices(base));
    });

    it('se replie sur un rectangle si aucun point n’est fourni', () => {
      expect(shapeVertices({ ...base, kind: 'custom' })).toEqual(shapeVertices(base));
    });
  });
});
