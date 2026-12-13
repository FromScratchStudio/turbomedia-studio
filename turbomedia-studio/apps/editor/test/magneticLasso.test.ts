import { describe, expect, it } from 'vitest';
import type { Raster, Vertex } from '../src/components/regionFill';
import { edgeMap, MagneticLasso, pathTree, snapToEdge, tracePath } from '../src/components/magneticLasso';
import { rasterizePolygons } from '../src/components/selectionMask';

/** Image blanche avec un rectangle noir plein [x0, x1[ × [y0, y1[. */
function withRect(w: number, h: number, x0: number, y0: number, x1: number, y1: number): Raster {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const v = x >= x0 && x < x1 && y >= y0 && y < y1 ? 0 : 255;
      data.set([v, v, v, 255], (y * w + x) * 4);
    }
  return { width: w, height: h, data };
}

const img = withRect(200, 160, 40, 30, 160, 130);
const map = edgeMap(img);
const strengthAt = (p: Vertex) => map.strength[p.y * map.width + p.x]!;
/** Distance au bord du rectangle (colonnes 39/40 et 159/160, lignes 29/30 et 129/130). */
const distToBorder = (p: Vertex) => {
  const inside = p.x >= 39 && p.x <= 160 && p.y >= 29 && p.y <= 130;
  const dx = Math.min(Math.abs(p.x - 39.5), Math.abs(p.x - 159.5));
  const dy = Math.min(Math.abs(p.y - 29.5), Math.abs(p.y - 129.5));
  return inside ? Math.min(dx, dy) : Math.hypot(Math.max(0, 39.5 - p.x, p.x - 159.5), Math.max(0, 29.5 - p.y, p.y - 129.5));
};

describe('carte des bords', () => {
  it('bord franc ≈ 1, aplat = 0 ; un pixel de bord coûte bien moins qu’un aplat', () => {
    expect(strengthAt({ x: 40, y: 80 })).toBe(1);
    expect(strengthAt({ x: 100, y: 80 })).toBe(0);
    expect(strengthAt({ x: 10, y: 10 })).toBe(0);
    expect(map.cost[80 * 200 + 40]!).toBeLessThan(0.1);
    expect(map.cost[80 * 200 + 100]!).toBe(1);
  });

  it('la transparence compte comme du blanc (croquis sur fond transparent)', () => {
    const data = new Uint8ClampedArray(10 * 10 * 4); // entièrement transparent
    for (let i = 0; i < 10; i++) data.set([0, 0, 0, 255], (5 * 10 + i) * 4); // une ligne noire opaque
    const m = edgeMap({ width: 10, height: 10, data });
    expect(m.strength[4 * 10 + 5]!).toBeGreaterThan(0.5);
    expect(m.strength[0]!).toBe(0);
  });
});

describe('accroche et plus court chemin', () => {
  it('le pointeur près d’un bord s’y accroche ; loin de tout bord, il reste où il est', () => {
    const snapped = snapToEdge(map, { x: 46, y: 80 }, 10);
    expect(distToBorder(snapped)).toBeLessThanOrEqual(1);
    expect(snapToEdge(map, { x: 100, y: 80 }, 10)).toEqual({ x: 100, y: 80 });
    expect(snapToEdge(map, { x: 46, y: 80 }, 2)).toEqual({ x: 46, y: 80 }); // rayon trop court
  });

  it('entre deux coins opposés, le chemin longe le bord au lieu de couper en diagonale', () => {
    const tree = pathTree(map, { x: 40, y: 30 }, { x0: 0, y0: 0, x1: 199, y1: 159 });
    const path = tracePath(tree, { x: 159, y: 129 })!;
    expect(path[0]).toEqual({ x: 40, y: 30 });
    expect(path[path.length - 1]).toEqual({ x: 159, y: 129 });
    expect(path.every((p) => distToBorder(p) <= 1)).toBe(true);
    // Pas à pas de 1 px (8 voisins).
    expect(path.every((p, i) => i === 0 || Math.max(Math.abs(p.x - path[i - 1]!.x), Math.abs(p.y - path[i - 1]!.y)) === 1)).toBe(true);
  });

  it('hors de la fenêtre de calcul : pas de chemin', () => {
    const tree = pathTree(map, { x: 40, y: 30 }, { x0: 20, y0: 20, x1: 60, y1: 60 });
    expect(tracePath(tree, { x: 100, y: 100 })).toBeNull();
    expect(tracePath(tree, { x: 50, y: 30 })).not.toBeNull();
  });
});

describe('MagneticLasso — tracé complet', () => {
  it('contourne le rectangle en quelques clics ; la zone fermée est le rectangle', () => {
    const lasso = new MagneticLasso(map, { x: 42, y: 33 }, { width: 6, frequency: 0 });
    expect(distToBorder(lasso.anchors[0]!)).toBeLessThanOrEqual(1);
    lasso.addAnchor({ x: 158, y: 33 });
    lasso.addAnchor({ x: 157, y: 127 });
    lasso.move({ x: 44, y: 126 });
    const polygon = lasso.close();
    expect(polygon.every((p) => distToBorder(p) <= 1.5)).toBe(true);
    const area = rasterizePolygons({ width: 200, height: 160, scale: 1 }, [polygon]).reduce((a, b) => a + b, 0);
    expect(Math.abs(area - 120 * 100)).toBeLessThan(2 * (120 + 100)); // à un pixel de bord près
  });

  it('ancres automatiques à la fréquence choisie ; retour arrière ; fermeture près du départ', () => {
    const lasso = new MagneticLasso(map, { x: 40, y: 30 }, { width: 4, frequency: 20 });
    for (let x = 45; x <= 155; x += 5) lasso.move({ x, y: 30 });
    const auto = lasso.anchors.length;
    expect(auto).toBeGreaterThanOrEqual(4); // ~110 px à 20 px d'intervalle (moitié gardée « vivante »)
    expect(lasso.points.every((p) => distToBorder(p) <= 1)).toBe(true);
    expect(lasso.undo()).toBe(true);
    expect(lasso.anchors).toHaveLength(auto - 1);
    expect(lasso.isNearStart({ x: 42, y: 31 }, 4)).toBe(true);
    expect(lasso.isNearStart({ x: 100, y: 31 }, 4)).toBe(false);
  });

  it('pointeur sorti de la fenêtre de calcul : des ancres se posent en chemin et le fil le rejoint', () => {
    const big = withRect(900, 200, 20, 50, 880, 150);
    const lasso = new MagneticLasso(edgeMap(big), { x: 20, y: 50 }, { width: 4, frequency: 0 });
    lasso.move({ x: 870, y: 50 }); // bien au-delà de la fenêtre de 120 px autour de l'ancre
    const points = lasso.points;
    expect(points[points.length - 1]!.x).toBeGreaterThan(860);
    expect(lasso.anchors.length).toBeGreaterThan(2);
  });

  it('undo sans ancre posée : false (le tracé peut alors être abandonné)', () => {
    expect(new MagneticLasso(map, { x: 40, y: 30 }, { width: 4, frequency: 0 }).undo()).toBe(false);
  });
});
