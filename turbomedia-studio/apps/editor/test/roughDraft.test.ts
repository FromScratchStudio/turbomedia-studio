import { describe, expect, it } from 'vitest';
import { roughStrokeGeometry } from '@turbomedia/player';
import { pointsToSmoothPath, pointsToWidths } from '../src/components/motionPath';
import { roughDraftAttributes } from '../src/components/roughDraft';

const mouse = [
  { x: 10, y: 10 },
  { x: 40, y: 20 },
  { x: 80, y: 60 },
];
const pen = mouse.map((p, i) => ({ ...p, pressure: [0.3, 0.9, 0.5][i]! }));

describe('roughDraftAttributes — aperçu en temps réel du trait de croquis', () => {
  it('trace à la souris : trait central dans la couleur et l’épaisseur choisies', () => {
    const attrs = roughDraftAttributes(mouse, { color: '#e63946', width: 7 });
    expect(attrs).toMatchObject({ d: pointsToSmoothPath(mouse), fill: 'none', stroke: '#e63946', strokeWidth: '7', linecap: 'round', opacity: 1 });
  });

  it('trace au stylet : ruban rempli de la couleur choisie, identique au trait qui sera rendu', () => {
    const attrs = roughDraftAttributes(pen, { color: '#1d3557', width: 12 });
    const final = roughStrokeGeometry({ d: pointsToSmoothPath(pen), color: '#1d3557', width: 12, widths: pointsToWidths(pen)! });
    expect(final.fill).toBe(true);
    expect(attrs).toMatchObject({ d: final.d, fill: '#1d3557', stroke: 'none', strokeWidth: '0' });
  });

  it('suit la couleur du croquis : deux couleurs différentes donnent deux aperçus différents', () => {
    expect(roughDraftAttributes(mouse, { color: '#000000', width: 4 }).stroke).toBe('#000000');
    expect(roughDraftAttributes(mouse, { color: '#00ff00', width: 4 }).stroke).toBe('#00ff00');
  });

  it('sans point : aperçu vide', () => {
    expect(roughDraftAttributes([], { color: '#fff', width: 4 }).d).toBe('');
  });
});

describe('roughDraftAttributes — pinceaux', () => {
  it('aquarelle : large, translucide, multiplié ; identique au style du trait validé', () => {
    const attrs = roughDraftAttributes(mouse, { color: '#2a9d8f', width: 4, tool: 'watercolor', brush: 'wash' });
    expect(attrs.opacity).toBeLessThan(0.5);
    expect(attrs.multiply).toBe(true);
    expect(Number(attrs.strokeWidth)).toBeGreaterThan(4);
  });

  it('aplat : contour refermé et rempli de la couleur', () => {
    const attrs = roughDraftAttributes(mouse, { color: '#f4a261', width: 4, tool: 'paint' });
    expect(attrs.d.trim().endsWith('Z')).toBe(true);
    expect(attrs.fill).toBe('#f4a261');
    expect(attrs.stroke).toBe('none');
  });

  it('gomme : aperçu rouge translucide (elle ne dessine rien)', () => {
    const attrs = roughDraftAttributes(mouse, { color: '#000000', width: 10, tool: 'eraser' });
    expect(attrs.stroke).toBe('#e63946');
    expect(attrs.opacity).toBeLessThan(1);
  });

  it('feutre : bouts carrés', () => {
    expect(roughDraftAttributes(mouse, { color: '#000', width: 4, tool: 'ink', brush: 'marker' }).linecap).toBe('square');
  });
});

describe('roughDraftAttributes — stabilisation et pinceaux personnalisés', () => {
  const shaky = Array.from({ length: 21 }, (_, i) => ({ x: i * 10, y: i % 2 === 0 ? 0 : 12 }));
  it('la stabilisation change l’aperçu comme le trait validé (même lissage)', () => {
    expect(roughDraftAttributes(shaky, { color: '#000', width: 4, smoothing: 1 }).d).not.toBe(roughDraftAttributes(shaky, { color: '#000', width: 4 }).d);
  });

  it('un pinceau personnalisé donne son épaisseur et son opacité', () => {
    const custom = [{ id: 'custom-a', name: 'A', tool: 'ink' as const, params: { widthScale: 3, opacity: 0.5, cap: 'butt' as const, hardness: 1, grain: 0, wash: 0, pressure: 0, taperStart: 0, taperEnd: 0, smoothing: 0, nibAngle: 0, nibRoundness: 1, multiply: false } }];
    const attrs = roughDraftAttributes(mouse, { color: '#000', width: 4, tool: 'ink', brush: 'custom-a', custom });
    expect(attrs).toMatchObject({ strokeWidth: '12', opacity: 0.5, linecap: 'butt' });
  });
});
