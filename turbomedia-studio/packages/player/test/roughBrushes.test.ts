// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import type { RoughContent, RoughStroke } from '@turbomedia/core';
import { renderRough, roughStrokeStyle } from '../src/rough';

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
    expect(roughStrokeStyle({ d: D, color: '#f00', width: 5 })).toMatchObject({ stroke: '#f00', strokeWidth: '5', opacity: 1, texture: 'none', linecap: 'round', eraser: false });
  });

  it('aquarelle : plus large, translucide, texturée et multipliée', () => {
    const s = roughStrokeStyle({ d: D, color: '#00f', width: 4, tool: 'watercolor', brush: 'wash' });
    expect(Number(s.strokeWidth)).toBeGreaterThan(4);
    expect(s).toMatchObject({ multiply: true, texture: 'wash' });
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
        { d: D, color: '#aaa', width: 3, layer: 1, tool: 'ink' },
        { d: D, color: '#bbb', width: 3, layer: 0, tool: 'ink' },
        { d: D, color: '#000', width: 12, layer: 1, tool: 'eraser' },
        { d: D, color: '#ccc', width: 3, layer: 1, tool: 'ink' },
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
});
