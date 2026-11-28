// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { addRoughStroke, createProject, createRoughLayer } from '@turbomedia/core';
import { SceneRenderer } from '../src';

describe('SceneRenderer — calque « rough » (croquis)', () => {
  it('rend les traits comme des <path> SVG, calés sur le plan de travail du croquis', () => {
    const project = createProject({ title: 'Croquis', width: 800, height: 600 });
    const sequence = project.sequences[0]!;
    sequence.duration = 2000;
    let layer = createRoughLayer(project.stage, { start: 0, end: 2000 });
    layer = addRoughStroke(layer, project.stage, 'M0,0 L100,100');
    layer = addRoughStroke(layer, project.stage, 'M10,10 L50,10');
    sequence.layers.push(layer);

    const host = document.createElement('div');
    const renderer = new SceneRenderer(host, { mode: 'editor', resolveUrl: () => '' });
    renderer.setScene(project, sequence);
    renderer.render(0, false);

    const el = host.querySelector<HTMLElement>('.tm-layer--rough')!;
    const svg = el.querySelector('svg')!;
    expect(svg.getAttribute('viewBox')).toBe('0 0 800 600');
    const paths = svg.querySelectorAll('path');
    expect(paths).toHaveLength(2);
    expect(paths[0]!.getAttribute('d')).toBe('M0,0 L100,100');
    expect(paths[1]!.getAttribute('stroke')).toBe(layer.rough!.color);
  });

  it('se reconstruit proprement après un changement de traits (pas de doublons)', () => {
    const project = createProject({ title: 'Croquis', width: 400, height: 300 });
    const sequence = project.sequences[0]!;
    sequence.duration = 1000;
    let layer = createRoughLayer(project.stage, { start: 0, end: 1000 });
    layer = addRoughStroke(layer, project.stage, 'M0,0 L10,10');
    sequence.layers.push(layer);

    const host = document.createElement('div');
    const renderer = new SceneRenderer(host, { mode: 'editor', resolveUrl: () => '' });
    renderer.setScene(project, sequence);

    const updated = addRoughStroke(layer, project.stage, 'M20,20 L30,30');
    sequence.layers[0] = updated;
    renderer.setScene(project, sequence);

    const svg = host.querySelector<HTMLElement>('.tm-layer--rough')!.querySelector('svg')!;
    expect(svg.querySelectorAll('path')).toHaveLength(2);
  });
});
