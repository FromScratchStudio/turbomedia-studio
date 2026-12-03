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
    expect(attrs).toEqual({ d: pointsToSmoothPath(mouse), fill: 'none', stroke: '#e63946', strokeWidth: '7' });
  });

  it('trace au stylet : ruban rempli de la couleur choisie, identique au trait qui sera rendu', () => {
    const attrs = roughDraftAttributes(pen, { color: '#1d3557', width: 12 });
    const final = roughStrokeGeometry({ d: pointsToSmoothPath(pen), color: '#1d3557', width: 12, widths: pointsToWidths(pen)! });
    expect(final.fill).toBe(true);
    expect(attrs).toEqual({ d: final.d, fill: '#1d3557', stroke: 'none', strokeWidth: '0' });
  });

  it('suit la couleur du croquis : deux couleurs différentes donnent deux aperçus différents', () => {
    expect(roughDraftAttributes(mouse, { color: '#000000', width: 4 }).stroke).toBe('#000000');
    expect(roughDraftAttributes(mouse, { color: '#00ff00', width: 4 }).stroke).toBe('#00ff00');
  });

  it('sans point : aperçu vide', () => {
    expect(roughDraftAttributes([], { color: '#fff', width: 4 }).d).toBe('');
  });
});
