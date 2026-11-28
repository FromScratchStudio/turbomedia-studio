import type { Shape } from '@turbomedia/core';

/** Forme de repli : rectangle couvrant tout le calque (« pas de recadrage »), utilisée par la bordure quand aucun recadrage n'est défini. */
export const FULL_RECT_SHAPE: Shape = { kind: 'rect', x0: 0, y0: 0, x1: 100, y1: 100, corner: 0, sides: 6, rotation: 0 };

function polygonVertices(cx: number, cy: number, rx: number, ry: number, sides: number, rotationDeg: number): [number, number][] {
  const n = Math.max(3, Math.round(sides));
  const start = ((rotationDeg - 90) * Math.PI) / 180; // premier sommet vers le haut par défaut (rotation 0)
  const points: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const a = start + (i * 2 * Math.PI) / n;
    points.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]);
  }
  return points;
}

/**
 * Sommets (% de la boîte du calque) d'un triangle, losange ou polygone régulier inscrit dans la
 * boîte englobante de la forme. rect/square et circle/ellipse ont leurs propres primitives SVG
 * natives (voir `renderer.ts`), plus précises qu'une approximation par sommets, et n'appellent
 * jamais cette fonction pour leur propre tracé.
 */
export function shapeVertices(shape: Shape): [number, number][] {
  const { kind, x0, y0, x1, y1, rotation, sides, points } = shape;
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const rx = (x1 - x0) / 2;
  const ry = (y1 - y0) / 2;
  if (kind === 'triangle') return polygonVertices(cx, cy, rx, ry, 3, rotation);
  if (kind === 'diamond') return polygonVertices(cx, cy, rx, ry, 4, rotation);
  if (kind === 'polygon') return polygonVertices(cx, cy, rx, ry, sides, rotation);
  if (kind === 'custom' && points && points.length >= 3) {
    // Sommets tracés par l'utilisateur, normalisés (%) dans leur boîte NATURELLE de tracé — remis à
    // l'échelle dans la boîte courante (`x0..y1`, animable/transitionnable) : la forme propre reste
    // figée, mais sa position/taille d'ensemble suit comme toute autre forme de masque.
    const w = x1 - x0;
    const h = y1 - y0;
    return points.map(([px, py]) => [x0 + (px / 100) * w, y0 + (py / 100) * h]);
  }
  return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
}

/** `clip-path` CSS recadrant un calque à cette forme (fonctions natives quand possible : plus précises qu'un polygone approché). */
export function shapeClipPath(shape: Shape): string {
  const { kind, x0, y0, x1, y1, corner } = shape;
  if (kind === 'rect' || kind === 'square') {
    const inset = `${y0}% ${100 - x1}% ${100 - y1}% ${x0}%`;
    return corner > 0 ? `inset(${inset} round ${corner}%)` : `inset(${inset})`;
  }
  if (kind === 'circle') {
    const r = Math.min(x1 - x0, y1 - y0) / 2;
    return `circle(${r}% at ${(x0 + x1) / 2}% ${(y0 + y1) / 2}%)`;
  }
  if (kind === 'ellipse') {
    return `ellipse(${(x1 - x0) / 2}% ${(y1 - y0) / 2}% at ${(x0 + x1) / 2}% ${(y0 + y1) / 2}%)`;
  }
  return `polygon(${shapeVertices(shape)
    .map(([x, y]) => `${x}% ${y}%`)
    .join(', ')})`;
}
