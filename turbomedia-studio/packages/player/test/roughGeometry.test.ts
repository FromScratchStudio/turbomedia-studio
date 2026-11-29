import { describe, expect, it } from 'vitest';
import type { RoughStroke } from '@turbomedia/core';
import { roughStrokeGeometry } from '../src';

describe('roughStrokeGeometry', () => {
  it('sans pression : renvoie le tracé central tel quel, à tracer (pas à remplir)', () => {
    const stroke: RoughStroke = { d: 'M0,0 L10,10', color: '#000', width: 4 };
    expect(roughStrokeGeometry(stroke)).toEqual({ d: 'M0,0 L10,10', fill: false });
  });

  it('un seul facteur de pression (pas assez pour un profil) : repli sur le tracé central', () => {
    const stroke: RoughStroke = { d: 'M0,0 L10,10', color: '#000', width: 4, widths: [0.5] };
    expect(roughStrokeGeometry(stroke)).toEqual({ d: 'M0,0 L10,10', fill: false });
  });

  it('nombre de facteurs incohérent avec le tracé : repli sur le tracé central (données corrompues/étrangères)', () => {
    const stroke: RoughStroke = { d: 'M0,0 C1,0 2,1 3,1', color: '#000', width: 4, widths: [0.5, 0.5, 0.5] };
    expect(roughStrokeGeometry(stroke)).toEqual({ d: 'M0,0 C1,0 2,1 3,1', fill: false });
  });

  it('avec pression : construit un contour fermé (ruban) à remplir', () => {
    const stroke: RoughStroke = { d: 'M0,0 C10,0 20,10 30,10', color: '#f00', width: 10, widths: [0.2, 1] };
    const geo = roughStrokeGeometry(stroke);
    expect(geo.fill).toBe(true);
    expect(geo.d.startsWith('M')).toBe(true);
    expect(geo.d.endsWith('Z')).toBe(true);
  });

  it('un trait plus pressé a une empreinte (boîte englobante) plus large qu\'un trait relâché', () => {
    const base = (ratio: number): RoughStroke => ({ d: 'M0,10 C10,10 20,10 30,10', color: '#000', width: 20, widths: [ratio, ratio] });
    const bbox = (d: string) => {
      const nums = d.match(/-?\d+(?:\.\d+)?/g)!.map(Number);
      const ys = nums.filter((_, i) => i % 2 === 1);
      return Math.max(...ys) - Math.min(...ys);
    };
    const light = bbox(roughStrokeGeometry(base(0.2)).d);
    const heavy = bbox(roughStrokeGeometry(base(1)).d);
    expect(heavy).toBeGreaterThan(light);
  });
});
