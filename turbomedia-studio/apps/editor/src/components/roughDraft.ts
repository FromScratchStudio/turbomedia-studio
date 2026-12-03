import { roughStrokeGeometry } from '@turbomedia/player';
import { pointsToSmoothPath, pointsToWidths, type StagePoint } from './motionPath';

/** Style du trait à prévisualiser : celui que recevra le trait une fois validé (`addRoughStroke`). */
export interface DraftStrokeStyle {
  color: string;
  width: number;
}

/** Attributs SVG du tracé en cours, prêts à poser sur le `<path>` d'aperçu. */
export interface DraftStrokeAttributes {
  d: string;
  fill: string;
  stroke: string;
  strokeWidth: string;
}

/**
 * Aperçu en temps réel d'un trait de croquis : même lissage (`pointsToSmoothPath`), mêmes facteurs
 * de pression (`pointsToWidths`) et même géométrie (`roughStrokeGeometry`) que le trait validé —
 * l'aperçu a donc exactement la couleur, l'épaisseur et la modulation au stylet du rendu final.
 */
export function roughDraftAttributes(points: readonly StagePoint[], style: DraftStrokeStyle): DraftStrokeAttributes {
  if (points.length === 0) return { d: '', fill: 'none', stroke: 'none', strokeWidth: '0' };
  const d = pointsToSmoothPath(points);
  const widths = pointsToWidths(points);
  const geometry = roughStrokeGeometry({ d, color: style.color, width: style.width, ...(widths ? { widths } : {}) });
  return geometry.fill
    ? { d: geometry.d, fill: style.color, stroke: 'none', strokeWidth: '0' }
    : { d: geometry.d, fill: 'none', stroke: style.color, strokeWidth: String(style.width) };
}
