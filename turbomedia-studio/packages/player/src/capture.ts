import type { LayerKind, LayerState, Mask, Shape } from '@turbomedia/core';

/**
 * Genres de calque dont le contenu peut être capturé en PNG (voir `SceneRenderer.captureLayer`).
 * Exclus : `audio` (aucun rendu visuel), `adjust` (n'a pas de contenu propre — son effet porte sur les
 * calques inférieurs, le capturer seul donnerait une image vide), `html`/`embed`/`code` (rendus dans
 * une `<iframe>` : contenu d'une autre origine, invisible pour une capture en canevas quelle que soit
 * la technique — restriction de sécurité du navigateur, pas une limite de cette implémentation).
 */
export function isCapturableKind(kind: LayerKind): boolean {
  return kind !== 'audio' && kind !== 'adjust' && kind !== 'html' && kind !== 'embed' && kind !== 'code';
}

export interface CaptureBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Boîte englobante (axes alignés sur la scène) de la zone VISIBLE d'un calque à l'instant courant :
 * réduite par son recadrage (`crop`) puis, en mode « reveal » seulement, par son masque — un masque
 * « subtract » retire l'intérieur de sa forme plutôt que de limiter la zone visible à elle, la boîte
 * englobante reste donc celle du recadrage (ou du calque entier). Les deux réductions sont exprimées
 * dans le même espace local (avant rotation/échelle) puis intersectées, pivotées et mises à l'échelle
 * exactement comme le fait le rendu réel (`transform: translate(x,y) rotate(deg) scale(s)`,
 * `transform-origin: 50% 50%` — voir `renderer.ts` et `StageCanvas.containsPoint`, la même convention).
 */
export function layerCaptureBounds(state: LayerState, crop: Shape | undefined, mask: Mask | undefined): CaptureBounds {
  let x0 = 0;
  let y0 = 0;
  let x1 = state.width;
  let y1 = state.height;

  if (crop) {
    x0 = Math.max(x0, (crop.x0 / 100) * state.width);
    y0 = Math.max(y0, (crop.y0 / 100) * state.height);
    x1 = Math.min(x1, (crop.x1 / 100) * state.width);
    y1 = Math.min(y1, (crop.y1 / 100) * state.height);
  }
  if (mask && mask.mode === 'reveal') {
    x0 = Math.max(x0, (state.maskX0 / 100) * state.width);
    y0 = Math.max(y0, (state.maskY0 / 100) * state.height);
    x1 = Math.min(x1, (state.maskX1 / 100) * state.width);
    y1 = Math.min(y1, (state.maskY1 / 100) * state.height);
  }
  x1 = Math.max(x1, x0 + 1);
  y1 = Math.max(y1, y0 + 1);

  const angle = (state.rotation * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const cx = state.width / 2;
  const cy = state.height / 2;
  const scale = state.scale || 1;
  const localCorners: [number, number][] = [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ];
  const corners: [number, number][] = localCorners.map(([lx, ly]) => {
    const dx = (lx - cx) * scale;
    const dy = (ly - cy) * scale;
    return [state.x + cx + dx * cos - dy * sin, state.y + cy + dx * sin + dy * cos];
  });
  const xs = corners.map(([x]) => x);
  const ys = corners.map(([, y]) => y);
  const left = Math.min(...xs);
  const top = Math.min(...ys);
  // `|| 0` normalise un éventuel `-0` (artefact habituel d'un cos/sin flottant proche de zéro, ex. rotation à 90°).
  return {
    x: Math.round(left) || 0,
    y: Math.round(top) || 0,
    width: Math.max(1, Math.round(Math.max(...xs) - left)),
    height: Math.max(1, Math.round(Math.max(...ys) - top)),
  };
}
