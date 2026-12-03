// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { BLEND_MODES, createAdjustLayer, createProject, createTextLayer, type BlendMode, type Layer, type Sequence } from '@turbomedia/core';
import { blendModeCss, needsInvertSandwich, SceneRenderer } from '../src';

describe('blendModeCss', () => {
  it('normal (ou absent) : rien à poser', () => {
    expect(blendModeCss(undefined)).toBe('');
    expect(blendModeCss('normal')).toBe('');
  });

  it('ajout et soustraction passent par plus-lighter ; les autres gardent leur nom CSS', () => {
    expect(blendModeCss('add')).toBe('plus-lighter');
    expect(blendModeCss('subtract')).toBe('plus-lighter');
    expect(blendModeCss('multiply')).toBe('multiply');
    expect(blendModeCss('hard-light')).toBe('hard-light');
    for (const mode of BLEND_MODES) expect(blendModeCss(mode)).toMatch(/^(|[a-z-]+)$/);
  });

  it('seule la soustraction demande les voiles d’inversion', () => {
    expect(BLEND_MODES.filter(needsInvertSandwich)).toEqual(['subtract']);
  });
});

describe('SceneRenderer — mode de fusion', () => {
  const project = createProject({ title: 'Fusion', width: 800, height: 600 });

  function setup(mode: BlendMode | undefined, base?: Layer) {
    const layer: Layer = { ...(base ?? createTextLayer(project.stage, { start: 0, end: 1000 })), ...(mode ? { blendMode: mode } : {}) };
    const sequence: Sequence = { ...project.sequences[0]!, duration: 4000, layers: [createTextLayer(project.stage, { start: 0, end: 4000 }), layer] };
    const host = document.createElement('div');
    const renderer = new SceneRenderer(host, { mode: 'editor', resolveUrl: () => '' });
    renderer.setScene(project, sequence);
    const el = host.querySelector<HTMLElement>(`[data-layer-id="${layer.id}"].tm-layer`)!;
    const veils = () => [...host.querySelectorAll<HTMLElement>(`.tm-blend-veil[data-layer-id="${layer.id}"]`)];
    return { renderer, host, layer, sequence, el, veils };
  }

  it('applique mix-blend-mode au calque', () => {
    const { el, veils } = setup('multiply');
    expect(el.style.mixBlendMode).toBe('multiply');
    expect(veils()).toHaveLength(0);
  });

  it('soustraction : deux voiles encadrent le calque, au même z-index, avant ses bordures', () => {
    const { el, veils } = setup('subtract');
    const [before, after] = veils();
    expect(el.style.mixBlendMode).toBe('plus-lighter');
    expect(before!.nextElementSibling).toBe(el);
    expect(el.nextElementSibling).toBe(after);
    expect(after!.nextElementSibling?.classList.contains('tm-border-overlay')).toBe(true);
    expect(before!.style.zIndex).toBe(el.style.zIndex);
    expect(after!.style.zIndex).toBe(el.style.zIndex);
  });

  it('les voiles suivent la visibilité du calque, et disparaissent quand on revient en normal', () => {
    const { renderer, layer, sequence, el, veils } = setup('subtract');
    expect(veils()).toHaveLength(2);
    renderer.render(2000, false); // calque terminé à 1000 ms
    expect(veils().every((v) => v.style.display === 'none')).toBe(true);
    renderer.render(500, false);
    expect(veils().every((v) => v.style.display === '')).toBe(true);

    const { blendMode: _removed, ...normal } = sequence.layers[1]!;
    renderer.setScene(project, { ...sequence, layers: [sequence.layers[0]!, normal] });
    expect(veils()).toHaveLength(0);
    expect(el.style.mixBlendMode).toBe('');
    expect(layer.id).toBe(normal.id);
  });

  it('supprimer le calque retire aussi ses voiles', () => {
    const { renderer, sequence, veils } = setup('subtract');
    expect(veils()).toHaveLength(2);
    renderer.setScene(project, { ...sequence, layers: [sequence.layers[0]!] });
    expect(veils()).toHaveLength(0);
  });

  it('un calque de réglages ignore le mode de fusion (pas de contenu propre)', () => {
    const { el } = setup('multiply', createAdjustLayer(project.stage, { start: 0, end: 1000 }));
    expect(el.style.mixBlendMode).toBe('');
  });
});
