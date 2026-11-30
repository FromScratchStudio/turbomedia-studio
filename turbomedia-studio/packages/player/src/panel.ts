import type { PanelContent } from '@turbomedia/core';
import { shapeVertices } from './shape';

/** Élément SVG natif et attributs qui tracent un panneau dans une boîte de `width` × `height` px. */
export interface PanelGeometry {
  tag: 'rect' | 'ellipse' | 'polygon' | 'path';
  attrs: Record<string, string>;
}

const fmt = (n: number) => String(Math.round(n * 100) / 100);

/**
 * Remet à l'échelle un chemin dont toutes les coordonnées sont en % (0–100) — celui produit par
 * `pointsToSmoothPath` (« M x,y C x,y x,y x,y … ») : les nombres y alternent toujours x puis y.
 */
export function scalePercentPath(d: string, left: number, top: number, width: number, height: number): string {
  let index = 0;
  return d.replace(/-?\d+(?:\.\d+)?(?:e-?\d+)?/gi, (n) => {
    const value = Number(n);
    const isX = index++ % 2 === 0;
    return fmt(isX ? left + (value / 100) * width : top + (value / 100) * height);
  });
}

/**
 * Géométrie d'un panneau, en pixels du calque. La forme est rentrée de la moitié de l'épaisseur du
 * bord, pour que le trait (centré sur le contour) reste entièrement dans la boîte du calque : la case
 * occupe exactement la place qu'on lui donne, bord compris.
 */
export function panelGeometry(panel: PanelContent, width: number, height: number): PanelGeometry {
  const inset = Math.min(panel.border ? panel.border.width / 2 : 0, width / 2, height / 2);
  const left = inset;
  const top = inset;
  const w = Math.max(0, width - 2 * inset);
  const h = Math.max(0, height - 2 * inset);
  const cx = left + w / 2;
  const cy = top + h / 2;
  const side = Math.min(w, h);

  switch (panel.kind) {
    case 'rect':
    case 'square': {
      const rw = panel.kind === 'square' ? side : w;
      const rh = panel.kind === 'square' ? side : h;
      const r = (Math.min(rw, rh) * Math.min(50, panel.corner)) / 100;
      return { tag: 'rect', attrs: { x: fmt(cx - rw / 2), y: fmt(cy - rh / 2), width: fmt(rw), height: fmt(rh), rx: fmt(r), ry: fmt(r) } };
    }
    case 'circle':
    case 'ellipse': {
      const rx = panel.kind === 'circle' ? side / 2 : w / 2;
      const ry = panel.kind === 'circle' ? side / 2 : h / 2;
      return { tag: 'ellipse', attrs: { cx: fmt(cx), cy: fmt(cy), rx: fmt(rx), ry: fmt(ry) } };
    }
    case 'freehand':
      if (panel.path) return { tag: 'path', attrs: { d: `${scalePercentPath(panel.path, left, top, w, h)} Z` } };
      break;
    default: {
      // triangle/diamond/polygon/custom : sommets en % de la boîte (mêmes règles que les masques).
      const vertices = shapeVertices({ kind: panel.kind, x0: 0, y0: 0, x1: 100, y1: 100, corner: panel.corner, sides: panel.sides, rotation: panel.rotation, points: panel.points });
      const points = vertices.map(([x, y]) => `${fmt(left + (x / 100) * w)},${fmt(top + (y / 100) * h)}`).join(' ');
      return { tag: 'polygon', attrs: { points } };
    }
  }
  // `freehand` sans tracé : rectangle plein, comme à la validation.
  return { tag: 'rect', attrs: { x: fmt(left), y: fmt(top), width: fmt(w), height: fmt(h), rx: '0', ry: '0' } };
}
