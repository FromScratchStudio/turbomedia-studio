// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { resolveBrush, type RoughContent, type RoughStroke } from '@turbomedia/core';
import { renderRough, roughStrokeGeometry, roughStrokeStyle } from '../src/rough';

const D = 'M0,0 C10,10 20,20 30,30';
const base = (strokes: RoughStroke[], extra: Partial<RoughContent> = {}): RoughContent => ({
  strokes,
  width: 400,
  height: 300,
  color: '#fff',
  strokeWidth: 4,
  background: 'transparent',
  ...extra,
});
const render = (rough: RoughContent) => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg') as SVGSVGElement;
  renderRough(svg, rough);
  return svg;
};

describe('roughStrokeStyle', () => {
  it('trait d’avant les pinceaux : rendu d’origine', () => {
    expect(roughStrokeStyle({ d: D, color: '#f00', width: 5 })).toMatchObject({ stroke: '#f00', strokeWidth: '5', opacity: 1, grain: 0, wash: 0, blur: 0, linecap: 'round', eraser: false, region: false });
  });

  it('aquarelle : plus large, translucide, texturée et multipliée', () => {
    const s = roughStrokeStyle({ d: D, color: '#00f', width: 4, tool: 'watercolor', brush: 'wash' });
    expect(Number(s.strokeWidth)).toBeGreaterThan(4);
    expect(s).toMatchObject({ multiply: true });
    expect(s.wash).toBeGreaterThan(0);
    expect(s.opacity).toBeLessThan(0.5);
  });

  it('aplat : chemin refermé, rempli', () => {
    const s = roughStrokeStyle({ d: D, color: '#0a0', width: 4, tool: 'paint' });
    expect(s.d.endsWith(' Z')).toBe(true);
    expect(s).toMatchObject({ fill: '#0a0', stroke: 'none' });
  });
});

describe('renderRough', () => {
  it('range les traits dans les 5 calques liés, dans l’ordre, et respecte visibilité et opacité', () => {
    const svg = render(
      base(
        [
          { d: D, color: '#111', width: 3, layer: 2, tool: 'ink' },
          { d: D, color: '#222', width: 3, layer: 0, tool: 'pencil' },
          { d: D, color: '#333', width: 3, layer: 4, tool: 'ink' },
        ],
        { layers: [0, 1, 2, 3, 4].map((i) => ({ name: `L${i}`, visible: i !== 4, opacity: i === 2 ? 0.5 : 1 })) },
      ),
    );
    const groups = [...svg.querySelectorAll('g[data-rough-layer]')];
    expect(groups.map((g) => g.getAttribute('data-rough-layer'))).toEqual(['0', '1', '2', '3']); // le 5ᵉ est masqué
    expect(groups[2]!.getAttribute('opacity')).toBe('0.5');
    expect(groups[0]!.querySelectorAll('path')).toHaveLength(1);
    expect(svg.querySelectorAll('path[stroke="#333"]')).toHaveLength(0);
  });

  it('la gomme masque les traits d’AVANT sur son calque seulement', () => {
    const svg = render(
      base([
        { d: D, color: '#aaa', width: 3, layer: 1, tool: 'ink', brush: 'marker' },
        { d: D, color: '#bbb', width: 3, layer: 0, tool: 'ink', brush: 'marker' },
        { d: D, color: '#000', width: 12, layer: 1, tool: 'eraser' },
        { d: D, color: '#ccc', width: 3, layer: 1, tool: 'ink', brush: 'marker' },
      ]),
    );
    const masked = svg.querySelector('g[data-rough-layer="1"] > g[mask]')!;
    expect(masked.querySelectorAll('path[stroke="#aaa"]')).toHaveLength(1);
    expect(masked.querySelectorAll('path[stroke="#ccc"]')).toHaveLength(0); // posé après la gomme : intact
    expect(svg.querySelector('g[data-rough-layer="0"] g[mask]')).toBeNull(); // autre calque : intact
    expect(svg.querySelectorAll('mask')).toHaveLength(1);
  });

  it('les textures ajoutent un filtre qui couvre tout le croquis (un trait horizontal ne disparaît pas)', () => {
    const svg = render(base([{ d: D, color: '#00f', width: 4, tool: 'watercolor', brush: 'wash', layer: 3 }]));
    const filter = svg.querySelector('filter')!;
    expect(filter.getAttribute('filterUnits')).toBe('userSpaceOnUse');
    expect(filter.getAttribute('width')).toBe('400');
    expect(svg.querySelector('path')!.getAttribute('filter')).toBe(`url(#${filter.id})`);
    expect(svg.querySelector('path')!.getAttribute('style')).toContain('multiply');
  });

  it('un croquis ancien (sans outil ni calque) s’affiche comme avant, dans le premier calque', () => {
    const svg = render(base([{ d: D, color: '#fc0', width: 6 }]));
    const path = svg.querySelector('g[data-rough-layer="0"] path')!;
    expect(path.getAttribute('stroke')).toBe('#fc0');
    expect(path.getAttribute('stroke-width')).toBe('6');
    expect(path.hasAttribute('filter')).toBe(false);
  });

  it('affiche 7 calques avec leur mode de fusion (le sixième et le septième au-dessus)', () => {
    const layers = Array.from({ length: 7 }, (_, i) => ({ name: `L${i}`, visible: true, opacity: 1, ...(i === 5 ? { blendMode: 'multiply' as const } : {}) }));
    const svg = render(base([{ d: D, color: '#123', width: 3, layer: 6, tool: 'ink' }], { layers }));
    const groups = [...svg.querySelectorAll('g[data-rough-layer]')];
    expect(groups).toHaveLength(7);
    expect(groups[5]!.getAttribute('style')).toContain('mix-blend-mode:multiply');
    expect(groups[0]!.hasAttribute('style')).toBe(false);
    expect(groups[6]!.querySelectorAll('path')).toHaveLength(1);
    expect(svg.style.isolation).toBe('isolate');
  });

  it('une zone (pot de peinture) se remplit en « evenodd » ; une gomme de zone masque sans dessiner', () => {
    const svg = render(
      base([
        { d: 'M0,0 L50,0 L50,50 Z M10,10 L20,10 L20,20 Z', color: '#0a0', width: 4, tool: 'paint', region: true, layer: 0 },
        { d: 'M0,0 L9,0 L9,9 Z', color: '#000', width: 4, tool: 'eraser', region: true, layer: 0 },
      ]),
    );
    const mask = svg.querySelector('g[mask]')!;
    expect(mask.querySelector('path')!.getAttribute('fill-rule')).toBe('evenodd');
    expect(mask.querySelector('path')!.getAttribute('fill')).toBe('#0a0');
    expect(svg.querySelector('mask path')!.getAttribute('fill')).toBe('#000000');
  });

  it('un trait coupé à une sélection est enveloppé dans un clip-path (evenodd)', () => {
    const svg = render(base([{ d: D, color: '#123', width: 3, tool: 'ink', brush: 'marker', layer: 0, clip: 'M0,0 L50,0 L50,50 Z' }]));
    const group = svg.querySelector('g[clip-path]')!;
    expect(group.querySelector('path')).not.toBeNull();
    const id = /url\(#(.+)\)/.exec(group.getAttribute('clip-path')!)![1]!;
    expect(svg.querySelector(`clipPath[id="${id}"] path`)!.getAttribute('clip-rule')).toBe('evenodd');
  });

  it('deux traits coupés à la même zone partagent un seul clip-path', () => {
    const clip = 'M0,0 L50,0 L50,50 Z';
    const svg = render(base([{ d: D, color: '#1', width: 3, layer: 0, clip, tool: 'ink' }, { d: D, color: '#2', width: 3, layer: 0, clip, tool: 'ink' }]));
    expect(svg.querySelectorAll('clipPath')).toHaveLength(1);
  });

  it('un pinceau personnalisé figé sur le trait l’emporte sur le catalogue', () => {
    const params = { ...resolveBrush('ink', 'marker'), widthScale: 4, pressure: 0 };
    const s = roughStrokeStyle({ d: D, color: '#000', width: 5, tool: 'ink', brush: 'custom-zz', params });
    expect(s.strokeWidth).toBe('20');
  });
});

describe('roughStrokeGeometry — effilage et pointe plate', () => {
  const stroke: RoughStroke = { d: 'M0,0 C10,0 20,0 30,0 C40,0 50,0 60,0', color: '#000', width: 10 };
  const widthAt = (d: string) => {
    // Ruban à plat : abscisse → épaisseur (écart entre bord haut et bord bas).
    const pts = [...d.matchAll(/[ML](-?[\d.]+),(-?[\d.]+)/g)].map((m) => ({ x: Number(m[1]), y: Number(m[2]) }));
    const half = pts.length / 2;
    return pts.slice(0, half).map((p, i) => Math.abs(p.y - pts[pts.length - 1 - i]!.y));
  };

  it('sans réglage, un trait de souris reste un tracé central (inchangé)', () => {
    expect(roughStrokeGeometry(stroke)).toEqual({ d: stroke.d, fill: false });
  });

  it('l’effilage affine les deux extrémités, sans pression requise', () => {
    const g = roughStrokeGeometry(stroke, { taperStart: 0.3, taperEnd: 0.3 });
    expect(g.fill).toBe(true);
    const w = widthAt(g.d);
    expect(w[0]!).toBeLessThan(1);
    expect(w[w.length - 1]!).toBeLessThan(1);
    expect(Math.max(...w)).toBeCloseTo(10, 0);
  });

  it('la pointe plate : épais en travers, fin dans l’axe', () => {
    const across = roughStrokeGeometry(stroke, { nibAngle: 90, nibRoundness: 0.2 }); // trait horizontal, pointe verticale
    const along = roughStrokeGeometry(stroke, { nibAngle: 0, nibRoundness: 0.2 });
    expect(Math.max(...widthAt(across.d))).toBeGreaterThan(Math.max(...widthAt(along.d)) * 3);
  });

  it('la sensibilité à la pression : 0 ignore la pression, 1 la suit', () => {
    const pressed: RoughStroke = { ...stroke, widths: [0.2, 1, 0.2] };
    expect(roughStrokeGeometry(pressed, { pressure: 0, taperEnd: 0.0001 }).fill).toBe(true);
    const flat = widthAt(roughStrokeGeometry(pressed, { pressure: 0, taperEnd: 0.0001 }).d);
    const full = widthAt(roughStrokeGeometry(pressed, { pressure: 1 }).d);
    expect(Math.max(...flat) - Math.min(...flat.slice(2, -2))).toBeLessThan(0.5);
    expect(Math.max(...full) - Math.min(...full)).toBeGreaterThan(4);
  });
});
