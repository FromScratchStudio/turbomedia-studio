import { describe, expect, it } from 'vitest';
import { floodRegion, loopsToPath, polygonPath, stabilize, traceLoops, type Raster } from '../src/components/regionFill';

/** Image blanche ; `draw` met des pixels noirs. */
function raster(w: number, h: number, draw: (x: number, y: number) => boolean): Raster {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const v = draw(x, y) ? 0 : 255;
      data[i] = data[i + 1] = data[i + 2] = v;
      data[i + 3] = 255;
    }
  return { width: w, height: h, data };
}
const ring = (x: number, y: number) => (x === 5 || x === 24 || y === 5 || y === 24) && x >= 5 && x <= 24 && y >= 5 && y <= 24;

describe('floodRegion — pot de peinture', () => {
  it('remplit l’intérieur d’un cadre fermé, pas l’extérieur', () => {
    const r = floodRegion(raster(30, 30, ring), 15, 15, { tolerance: 40, gap: 0 })!;
    expect(r.leaked).toBe(false);
    expect(r.mask[15 * 30 + 15]).toBe(1);
    expect(r.mask[2 * 30 + 2]).toBe(0);
    expect(r.count).toBeGreaterThanOrEqual(18 * 18);
    expect(r.count).toBeLessThan(24 * 24);
  });

  it('un trou dans le cadre : la peinture fuit, sauf si on demande de fermer les petits trous', () => {
    const open = (x: number, y: number) => ring(x, y) && !(x === 24 && y === 14); // 1 px de trou
    expect(floodRegion(raster(30, 30, open), 15, 15, { tolerance: 40, gap: 0 })!.leaked).toBe(true);
    const closed = floodRegion(raster(30, 30, open), 15, 15, { tolerance: 40, gap: 2 })!;
    expect(closed.leaked).toBe(false);
    expect(closed.mask[2 * 30 + 2]).toBe(0);
  });

  it('hors de l’image : rien', () => {
    expect(floodRegion(raster(10, 10, () => false), 50, 3, { tolerance: 10, gap: 0 })).toBeNull();
  });

  it('la tolérance fait passer les dégradés légers', () => {
    const img = raster(20, 10, () => false);
    for (let y = 0; y < 10; y++) for (let x = 10; x < 20; x++) img.data[(y * 20 + x) * 4] = 235; // bande légèrement rosée
    expect(floodRegion(img, 2, 5, { tolerance: 25, gap: 0 })!.count).toBe(200);
    expect(floodRegion(img, 2, 5, { tolerance: 5, gap: 0 })!.count).toBe(110) // 100 px + 1 px glissé sous la limite;
  });
});

describe('traceLoops — contour vectoriel', () => {
  it('un carré donne un contour de 4 coins', () => {
    const mask = new Uint8Array(100);
    for (let y = 2; y < 6; y++) for (let x = 3; x < 7; x++) mask[y * 10 + x] = 1;
    const loops = traceLoops(mask, 10, 10);
    expect(loops).toHaveLength(1);
    const xs = loops[0]!.map((v) => v.x);
    const ys = loops[0]!.map((v) => v.y);
    expect([Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]).toEqual([3, 7, 2, 6]);
    expect(loops[0]).toHaveLength(4);
  });

  it('un anneau donne deux contours (extérieur et trou), rempli en « evenodd »', () => {
    const mask = new Uint8Array(100);
    for (let y = 1; y < 9; y++) for (let x = 1; x < 9; x++) if (x < 3 || x > 6 || y < 3 || y > 6) mask[y * 10 + x] = 1;
    expect(traceLoops(mask, 10, 10)).toHaveLength(2);
  });

  it('deux zones séparées donnent deux contours ; les poussières sont ignorées', () => {
    const mask = new Uint8Array(400);
    for (let y = 2; y < 8; y++) for (let x = 2; x < 8; x++) mask[y * 20 + x] = 1;
    for (let y = 2; y < 8; y++) for (let x = 12; x < 18; x++) mask[y * 20 + x] = 1;
    mask[15 * 20 + 15] = 1;
    expect(traceLoops(mask, 20, 20)).toHaveLength(2);
  });

  it('chemin SVG : un M par contour, refermé', () => {
    const d = loopsToPath([[{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 4 }]], (x, y) => ({ x: x * 2, y: y * 2 }));
    expect(d).toBe('M0,0 L8,0 L8,8 Z');
    expect(polygonPath([{ x: 1, y: 1 }, { x: 5, y: 1 }, { x: 5, y: 5 }]).endsWith('Z')).toBe(true);
  });
});

describe('stabilize — lissage du geste', () => {
  const zigzag = Array.from({ length: 21 }, (_, i) => ({ x: i * 10, y: i % 2 === 0 ? 0 : 10 }));
  it('amount 0 : geste intact', () => expect(stabilize(zigzag, 0)).toEqual(zigzag));
  it('réduit les tremblements et garde les extrémités', () => {
    const out = stabilize(zigzag, 1);
    expect(out[0]).toEqual(zigzag[0]);
    expect(out[20]).toEqual(zigzag[20]);
    const amplitude = (pts: { y: number }[]) => Math.max(...pts.slice(3, 17).map((p) => p.y)) - Math.min(...pts.slice(3, 17).map((p) => p.y));
    expect(amplitude(out)).toBeLessThan(amplitude(zigzag) / 2);
  });
});
