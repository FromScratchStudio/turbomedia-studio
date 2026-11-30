// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { createPanelLayer, createProject, setPanelPath, updatePanel, type PanelContent } from '@turbomedia/core';
import { panelGeometry, scalePercentPath, SceneRenderer } from '../src';

const base: PanelContent = { fill: '#fff', kind: 'rect', corner: 0, sides: 6, rotation: 0 };

describe('panelGeometry', () => {
  it('rectangle plein cadre sans bord', () => {
    expect(panelGeometry(base, 200, 100)).toEqual({ tag: 'rect', attrs: { x: '0', y: '0', width: '200', height: '100', rx: '0', ry: '0' } });
  });

  it('rentre la forme de la moitié du bord : le trait reste dans la boîte', () => {
    const g = panelGeometry({ ...base, border: { width: 10, color: '#000', style: 'solid' } }, 200, 100);
    expect(g.attrs).toMatchObject({ x: '5', y: '5', width: '190', height: '90' });
  });

  it('carré et cercle gardent leurs proportions, centrés', () => {
    expect(panelGeometry({ ...base, kind: 'square' }, 200, 100).attrs).toMatchObject({ x: '50', y: '0', width: '100', height: '100' });
    expect(panelGeometry({ ...base, kind: 'circle' }, 200, 100)).toEqual({ tag: 'ellipse', attrs: { cx: '100', cy: '50', rx: '50', ry: '50' } });
    expect(panelGeometry({ ...base, kind: 'ellipse' }, 200, 100).attrs).toMatchObject({ rx: '100', ry: '50' });
  });

  it('arrondi des coins en % du plus petit côté', () => {
    expect(panelGeometry({ ...base, corner: 20 }, 200, 100).attrs).toMatchObject({ rx: '20', ry: '20' });
  });

  it('triangle et polygone tracé : sommets étirés dans la boîte', () => {
    const triangle = panelGeometry({ ...base, kind: 'triangle' }, 200, 100);
    expect(triangle.tag).toBe('polygon');
    expect(triangle.attrs['points']!.split(' ')[0]).toBe('100,0');
    const custom = panelGeometry({ ...base, kind: 'custom', points: [[0, 0], [100, 0], [50, 100]] }, 200, 100);
    expect(custom.attrs['points']).toBe('0,0 200,0 100,100');
  });

  it('tracé libre : chemin remis à l’échelle et refermé', () => {
    const g = panelGeometry({ ...base, kind: 'freehand', path: 'M0,0 C50,0 100,50 100,100' }, 200, 100);
    expect(g).toEqual({ tag: 'path', attrs: { d: 'M0,0 C100,0 200,50 200,100 Z' } });
  });

  it('scalePercentPath alterne bien x et y', () => {
    expect(scalePercentPath('M10,20 C30,40 50,60 70,80', 0, 0, 1000, 100)).toBe('M100,20 C300,40 500,60 700,80');
  });
});

describe('SceneRenderer — calque « panel »', () => {
  function render(panelFn: (p: PanelContent) => PanelContent = (p) => p) {
    const project = createProject({ title: 'P', width: 800, height: 600 });
    const sequence = project.sequences[0]!;
    sequence.duration = 2000;
    const layer = updatePanel(createPanelLayer(project.stage, { start: 0, end: 2000 }), panelFn);
    sequence.layers.push(layer);
    const host = document.createElement('div');
    const renderer = new SceneRenderer(host, { mode: 'editor', resolveUrl: () => '' });
    renderer.setScene(project, sequence);
    renderer.render(0, false);
    return { host, renderer, project, sequence, layer };
  }

  it('dessine la forme en pixels du calque, remplie et bordée', () => {
    const { host, layer } = render();
    const svg = host.querySelector<HTMLElement>('.tm-layer--panel')!.querySelector('svg')!;
    expect(svg.getAttribute('viewBox')).toBe(`0 0 ${layer.props.width} ${layer.props.height}`);
    const rect = svg.querySelector('rect')!;
    expect(rect.getAttribute('fill')).toBe('#ffffff');
    expect(rect.getAttribute('stroke')).toBe('#000000');
    expect(rect.getAttribute('stroke-width')).toBe('6');
  });

  it('sans bord : aucun trait', () => {
    const { host } = render(({ border: _removed, ...rest }) => rest);
    expect(host.querySelector('.tm-layer--panel rect')!.hasAttribute('stroke')).toBe(false);
  });

  it('se redessine (sans doublon) quand la forme change', () => {
    const { host, renderer, project, sequence, layer } = render();
    sequence.layers[0] = setPanelPath(layer, 'M0,0 C10,0 20,10 30,10');
    renderer.setScene(project, sequence);
    renderer.render(0, false);
    const svg = host.querySelector<HTMLElement>('.tm-layer--panel')!.querySelector('svg')!;
    expect(svg.children).toHaveLength(1);
    expect(svg.querySelector('path')!.getAttribute('d')).toMatch(/Z$/);
  });
});
