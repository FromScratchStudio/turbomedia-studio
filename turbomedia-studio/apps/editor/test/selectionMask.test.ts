import { describe, expect, it } from 'vitest';
import type { Raster, Vertex } from '../src/components/regionFill';
import {
  applySelectionOp,
  combineMasks,
  countRegions,
  maskIsEmpty,
  maskToPath,
  rasterizePolygons,
  selectionGrid,
  selectionOpFor,
  wandRegion,
  type SelectionGrid,
} from '../src/components/selectionMask';

const rect = (x0: number, y0: number, x1: number, y1: number): Vertex[] => [
  { x: x0, y: y0 },
  { x: x1, y: y0 },
  { x: x1, y: y1 },
  { x: x0, y: y1 },
];
const sum = (mask: Uint8Array) => mask.reduce((a, b) => a + b, 0);
const grid100: SelectionGrid = { width: 100, height: 100, scale: 1 };

/** Image RGBA ; `color(x, y)` donne [r, g, b]. */
function raster(w: number, h: number, color: (x: number, y: number) => [number, number, number]): Raster {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const [r, g, b] = color(x, y);
      data.set([r, g, b, 255], (y * w + x) * 4);
    }
  return { width: w, height: h, data };
}

describe('grille de sélection', () => {
  it('1 px de grille = 1 px du croquis jusqu’à 2048 px, réduite au-delà', () => {
    expect(selectionGrid(1920, 1080)).toEqual({ width: 1920, height: 1080, scale: 1 });
    const big = selectionGrid(4096, 1024);
    expect(big).toEqual({ width: 2048, height: 512, scale: 0.5 });
  });

  it('remplit un rectangle (centres de pixels), à l’échelle de la grille', () => {
    expect(sum(rasterizePolygons(grid100, [rect(10, 10, 20, 30)]))).toBe(10 * 20);
    expect(sum(rasterizePolygons({ width: 50, height: 50, scale: 0.5 }, [rect(10, 10, 30, 30)]))).toBe(10 * 10);
  });

  it('règle pair-impair : un contour intérieur fait un trou ; deux contours disjoints s’additionnent', () => {
    expect(sum(rasterizePolygons(grid100, [rect(0, 0, 40, 40), rect(10, 10, 30, 30)]))).toBe(1600 - 400);
    expect(sum(rasterizePolygons(grid100, [rect(0, 0, 10, 10), rect(50, 50, 60, 70)]))).toBe(100 + 200);
  });

  it('triangle et polygone qui déborde de la grille', () => {
    const tri = rasterizePolygons(grid100, [[{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 0, y: 40 }]]);
    expect(sum(tri)).toBe(780); // aire 800 ; les centres de pixels posés sur l'hypoténuse sont dehors
    expect(sum(rasterizePolygons(grid100, [rect(-50, -50, 150, 150)]))).toBe(100 * 100);
  });
});

describe('combinaison des sélections', () => {
  const a = rasterizePolygons(grid100, [rect(0, 0, 20, 20)]);
  const b = rasterizePolygons(grid100, [rect(10, 10, 30, 30)]);

  it('remplacer, ajouter (union), soustraire (différence)', () => {
    expect(sum(combineMasks(a, b, 'replace'))).toBe(400);
    expect(sum(combineMasks(a, b, 'add'))).toBe(400 + 400 - 100);
    expect(sum(combineMasks(a, b, 'subtract'))).toBe(400 - 100);
    expect(sum(combineMasks(null, b, 'add'))).toBe(400);
    expect(maskIsEmpty(combineMasks(null, b, 'subtract'))).toBe(true);
    expect(sum(a)).toBe(400); // les opérandes ne sont pas modifiés
  });

  it('Maj ajoute, Alt soustrait le temps d’un geste ; sinon l’opération choisie', () => {
    expect(selectionOpFor({ shiftKey: true, altKey: false }, 'replace')).toBe('add');
    expect(selectionOpFor({ shiftKey: false, altKey: true }, 'replace')).toBe('subtract');
    expect(selectionOpFor({ shiftKey: false, altKey: false }, 'subtract')).toBe('subtract');
    expect(selectionOpFor({ shiftKey: true, altKey: true }, 'replace')).toBe('add');
  });

  it('compte les zones disjointes', () => {
    expect(countRegions(combineMasks(a, rasterizePolygons(grid100, [rect(50, 50, 60, 60)]), 'add'), 100, 100)).toBe(2);
    expect(countRegions(combineMasks(a, b, 'add'), 100, 100)).toBe(1);
    expect(countRegions(new Uint8Array(100 * 100), 100, 100)).toBe(0);
  });
});

describe('applySelectionOp — sélection du croquis', () => {
  it('remplacer garde le tracé exact du lasso (pas de passage par la grille)', () => {
    const exact = 'M10.3,10.7 L40.2,12 L25,44.9 Z';
    const s = applySelectionOp(null, grid100, [[{ x: 10.3, y: 10.7 }, { x: 40.2, y: 12 }, { x: 25, y: 44.9 }]], 'replace', exact)!;
    expect(s.d).toBe(exact);
    expect(sum(s.mask)).toBeGreaterThan(0);
  });

  it('plusieurs zones disjointes : ajouter garde les deux, et leur chemin les contient toutes', () => {
    let s = applySelectionOp(null, grid100, [rect(5, 5, 25, 25)], 'replace', 'exact')!;
    s = applySelectionOp(s, grid100, [rect(60, 60, 90, 80)], 'add', 'exact-2')!;
    expect(s.d).not.toBe('exact-2'); // combinée : contour retracé
    expect(s.d.match(/Z/g)).toHaveLength(2);
    expect(countRegions(s.mask, 100, 100)).toBe(2);
    expect(sum(s.mask)).toBe(400 + 600);
    // Le chemin retracé redonne exactement le masque (coupe des traits = zone affichée).
    const loops = s.d.split('Z').filter((part) => part.trim()).map((part) => [...part.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)].map((m) => ({ x: Number(m[1]), y: Number(m[2]) })));
    expect(rasterizePolygons(grid100, loops)).toEqual(s.mask);
  });

  it('soustraire au milieu fait un trou ; tout soustraire vide la sélection', () => {
    let s = applySelectionOp(null, grid100, [rect(0, 0, 60, 60)], 'replace')!;
    s = applySelectionOp(s, grid100, [rect(20, 20, 40, 40)], 'subtract')!;
    expect(sum(s.mask)).toBe(3600 - 400);
    expect(s.mask[30 * 100 + 30]).toBe(0);
    expect(s.d.match(/Z/g)).toHaveLength(2); // contour + trou (rendu evenodd)
    expect(applySelectionOp(s, grid100, [rect(-1, -1, 101, 101)], 'subtract')).toBeNull();
  });

  it('ajouter à une sélection vide garde le tracé exact ; une grille différente repart de zéro', () => {
    expect(applySelectionOp(null, grid100, [rect(1, 1, 9, 9)], 'add', 'exact')!.d).toBe('exact');
    const s = applySelectionOp(null, grid100, [rect(0, 0, 10, 10)], 'replace')!;
    const other = applySelectionOp(s, { width: 50, height: 50, scale: 0.5 }, [rect(40, 40, 60, 60)], 'add')!;
    expect(sum(other.mask)).toBe(100);
  });

  it('le contour retracé est en coordonnées du croquis (grille réduite)', () => {
    const grid = { width: 50, height: 50, scale: 0.5 };
    const s = applySelectionOp(applySelectionOp(null, grid, [rect(0, 0, 20, 20)], 'replace'), grid, [rect(40, 40, 60, 60)], 'add')!;
    expect(maskToPath(s.mask, grid)).toContain('M40,40');
  });
});

describe('wandRegion — baguette magique', () => {
  // Deux carrés rouges séparés par du blanc, un carré rouge un peu plus sombre.
  const img = raster(40, 20, (x, y) => {
    if (y >= 5 && y < 15 && x >= 2 && x < 12) return [220, 0, 0];
    if (y >= 5 && y < 15 && x >= 25 && x < 35) return [200, 10, 10];
    return [255, 255, 255];
  });

  it('zone contiguë : seulement le carré cliqué, exactement (sans débord sous les bords)', () => {
    const mask = wandRegion(img, 5, 8, { tolerance: 30, contiguous: true })!;
    expect(sum(mask)).toBe(100);
    expect(mask[8 * 40 + 30]).toBe(0);
  });

  it('non contiguë : la même couleur partout ; la tolérance décide des teintes voisines', () => {
    expect(sum(wandRegion(img, 5, 8, { tolerance: 30, contiguous: false })!)).toBe(200);
    expect(sum(wandRegion(img, 5, 8, { tolerance: 5, contiguous: false })!)).toBe(100);
  });

  it('le fond blanc : tout sauf les carrés ; clic hors de l’image → null', () => {
    expect(sum(wandRegion(img, 0, 0, { tolerance: 10, contiguous: true })!)).toBe(800 - 200);
    expect(wandRegion(img, -1, 3, { tolerance: 10, contiguous: true })).toBeNull();
  });
});
