import { contentRect, type Fit, type LayerState, type Rect } from '@turbomedia/core';

export interface Point {
  x: number;
  y: number;
}

/**
 * Repère de l'outil de déformation pour un calque à un instant donné : sa boîte sur la scène (position,
 * taille, rotation, échelle — groupe compris) et le rectangle du contenu de l'image dans cette boîte
 * (selon `fit`), dans lequel vivent les coordonnées normalisées du maillage.
 */
export interface WarpFrame {
  state: Pick<LayerState, 'x' | 'y' | 'width' | 'height' | 'rotation' | 'scale'>;
  rect: Rect;
}

export function warpFrame(state: WarpFrame['state'], fit: Fit, naturalWidth = 0, naturalHeight = 0): WarpFrame {
  return { state, rect: contentRect(fit, state.width, state.height, naturalWidth, naturalHeight) };
}

/** Largeur/hauteur du contenu : sert à mesurer les distances des points souples en pixels (voir `evaluateDeform`). */
export const frameAspect = (f: WarpFrame): number => (f.rect.height > 0 ? f.rect.width / f.rect.height : 1);

/** Coordonnées normalisées du maillage → coordonnées de scène (rotation/échelle autour du centre du calque, comme le rendu CSS). */
export function meshToStage(f: WarpFrame, nx: number, ny: number): Point {
  const { x, y, width, height, rotation, scale } = f.state;
  const lx = f.rect.x + nx * f.rect.width - width / 2;
  const ly = f.rect.y + ny * f.rect.height - height / 2;
  const a = (rotation * Math.PI) / 180;
  const s = scale || 1;
  return { x: x + width / 2 + s * (lx * Math.cos(a) - ly * Math.sin(a)), y: y + height / 2 + s * (lx * Math.sin(a) + ly * Math.cos(a)) };
}

/** Inverse de `meshToStage`. */
export function stageToMesh(f: WarpFrame, p: Point): Point {
  const { x, y, width, height, rotation, scale } = f.state;
  const dx = p.x - (x + width / 2);
  const dy = p.y - (y + height / 2);
  const a = (-rotation * Math.PI) / 180;
  const s = scale || 1;
  const lx = (dx * Math.cos(a) - dy * Math.sin(a)) / s + width / 2;
  const ly = (dx * Math.sin(a) + dy * Math.cos(a)) / s + height / 2;
  return { x: f.rect.width > 0 ? (lx - f.rect.x) / f.rect.width : 0, y: f.rect.height > 0 ? (ly - f.rect.y) / f.rect.height : 0 };
}

/** Positions normalisées (deux par sommet) → positions de scène. */
export function positionsToStage(f: WarpFrame, positions: Float32Array): Float32Array {
  const out = new Float32Array(positions.length);
  for (let i = 0; i < positions.length; i += 2) {
    const p = meshToStage(f, positions[i]!, positions[i + 1]!);
    out[i] = p.x;
    out[i + 1] = p.y;
  }
  return out;
}

/** Sommet le plus proche de `p` à moins de `radius` (unités de scène), parmi `candidates` ; −1 sinon. */
export function nearestVertex(stage: Float32Array, p: Point, radius: number, candidates: Iterable<number>): number {
  let best = -1;
  let bestD = radius * radius;
  for (const i of candidates) {
    const dx = stage[i * 2]! - p.x;
    const dy = stage[i * 2 + 1]! - p.y;
    const d = dx * dx + dy * dy;
    if (d <= bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

/** Sommets (parmi `candidates`) situés dans le rectangle de scène défini par deux coins. */
export function verticesInBox(stage: Float32Array, a: Point, b: Point, candidates: Iterable<number>): number[] {
  const x0 = Math.min(a.x, b.x);
  const x1 = Math.max(a.x, b.x);
  const y0 = Math.min(a.y, b.y);
  const y1 = Math.max(a.y, b.y);
  const result: number[] = [];
  for (const i of candidates) {
    const x = stage[i * 2]!;
    const y = stage[i * 2 + 1]!;
    if (x >= x0 && x <= x1 && y >= y0 && y <= y1) result.push(i);
  }
  return result;
}

/** Sommets réellement utilisés par au moins un triangle (ceux des cellules retirées par `cull` ne sont ni affichés ni sélectionnables). */
export function usedVertices(indices: Uint16Array): number[] {
  return [...new Set(indices)].sort((a, b) => a - b);
}
