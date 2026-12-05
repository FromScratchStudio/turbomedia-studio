import { roughStrokeStyle } from '@turbomedia/player';
import type { RoughTool } from '@turbomedia/core';
import { pointsToSmoothPath, pointsToWidths, type StagePoint } from './motionPath';

/** Style du trait à prévisualiser : celui que recevra le trait une fois validé (`addRoughStroke`). */
export interface DraftStrokeStyle {
  color: string;
  width: number;
  tool?: RoughTool;
  brush?: string;
}

/** Attributs SVG du tracé en cours, prêts à poser sur le `<path>` d'aperçu. */
export interface DraftStrokeAttributes {
  d: string;
  fill: string;
  stroke: string;
  strokeWidth: string;
  linecap: 'round' | 'butt' | 'square';
  opacity: number;
  multiply: boolean;
}

/**
 * Aperçu en temps réel d'un trait de croquis : même lissage (`pointsToSmoothPath`), mêmes facteurs
 * de pression (`pointsToWidths`) et même style (`roughStrokeStyle`) que le trait validé — l'aperçu a donc
 * la couleur, l'épaisseur, l'opacité, les bouts et la modulation au stylet du rendu final. Seule la texture
 * (grain, lavis) n'est pas simulée pendant le geste : elle apparaît à la validation du trait.
 * La gomme s'affiche en rouge translucide (elle ne dessine rien : elle retire).
 */
export function roughDraftAttributes(points: readonly StagePoint[], style: DraftStrokeStyle): DraftStrokeAttributes {
  if (points.length === 0) return { d: '', fill: 'none', stroke: 'none', strokeWidth: '0', linecap: 'round', opacity: 1, multiply: false };
  const d = pointsToSmoothPath(points);
  const widths = pointsToWidths(points);
  const s = roughStrokeStyle({
    d,
    color: style.color,
    width: style.width,
    ...(widths ? { widths } : {}),
    ...(style.tool ? { tool: style.tool, ...(style.brush ? { brush: style.brush } : {}) } : {}),
  });
  if (s.eraser) {
    const recolor = (c: string) => (c === 'none' ? c : '#e63946');
    return { d: s.d, fill: recolor(s.fill), stroke: recolor(s.stroke), strokeWidth: s.strokeWidth, linecap: s.linecap, opacity: 0.45, multiply: false };
  }
  return { d: s.d, fill: s.fill, stroke: s.stroke, strokeWidth: s.strokeWidth, linecap: s.linecap, opacity: s.opacity, multiply: s.multiply };
}
