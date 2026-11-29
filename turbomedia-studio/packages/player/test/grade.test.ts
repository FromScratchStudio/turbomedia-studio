// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { createAdjustLayer, createProject, createTextLayer, type Stage } from '@turbomedia/core';
import { SceneRenderer } from '../src';

const stage: Stage = { width: 800, height: 600, background: '#000000' };

function renderOne(layer: ReturnType<typeof createTextLayer>) {
  const project = createProject({ title: 'Effets', width: 800, height: 600 });
  const sequence = project.sequences[0]!;
  sequence.duration = 4000;
  sequence.layers.push(layer);
  const host = document.createElement('div');
  const renderer = new SceneRenderer(host, { mode: 'editor', resolveUrl: () => '' });
  renderer.setScene(project, sequence);
  return { host, renderer, layer: sequence.layers[0]! };
}

describe('aberration chromatique et luminosité (filtre SVG dédié)', () => {
  it('aberration chromatique : `filter` référence le filtre SVG, dont les décalages suivent l\'intensité', () => {
    const base = createTextLayer(stage, { start: 0, end: 4000 });
    base.props.chromaAmount = 6;
    const { host, renderer } = renderOne(base);
    renderer.render(0, false);

    const el = host.querySelector<HTMLElement>('.tm-layer--text')!;
    expect(el.style.filter).toContain('url(#');
    const filter = host.querySelector('filter[id^="tm-grade-"]')!;
    const [offsetR, offsetB] = filter.querySelectorAll('feOffset');
    expect(offsetR!.getAttribute('dx')).toBe('-6');
    expect(offsetB!.getAttribute('dx')).toBe('6');
  });

  it('sans aberration ni luminosité : `filter` ne référence pas le filtre SVG (coût nul)', () => {
    const base = createTextLayer(stage, { start: 0, end: 4000 });
    base.props.hue = 30;
    const { host, renderer } = renderOne(base);
    renderer.render(0, false);
    const el = host.querySelector<HTMLElement>('.tm-layer--text')!;
    expect(el.style.filter).not.toContain('url(#');
    expect(el.style.filter).toBe('hue-rotate(30deg)');
  });

  it('luminosité (HSL, additive) : la matrice du filtre SVG porte la valeur demandée', () => {
    const base = createTextLayer(stage, { start: 0, end: 4000 });
    base.props.lightness = 0.25;
    const { host, renderer } = renderOne(base);
    renderer.render(0, false);
    const filter = host.querySelector('filter[id^="tm-grade-"]')!;
    const light = filter.querySelector('feColorMatrix')!;
    expect(light.getAttribute('values')).toBe('1 0 0 0 0.25 0 1 0 0 0.25 0 0 1 0 0.25 0 0 0 1 0');
  });

  it('teinte/saturation/contraste/exposition : fonctions CSS natives, dans cet ordre', () => {
    const base = createTextLayer(stage, { start: 0, end: 4000 });
    Object.assign(base.props, { hue: 10, saturation: 1.2, contrast: 1.1, exposure: 1 });
    const { host, renderer } = renderOne(base);
    renderer.render(0, false);
    const el = host.querySelector<HTMLElement>('.tm-layer--text')!;
    expect(el.style.filter).toBe('hue-rotate(10deg) saturate(1.2) contrast(1.1) brightness(2)');
  });

  it('ne réécrit pas `filter` à l\'identique entre deux images (évite une recomposition inutile)', () => {
    const base = createTextLayer(stage, { start: 0, end: 4000 });
    base.props.hue = 15;
    const { host, renderer } = renderOne(base);
    renderer.render(0, false);
    const el = host.querySelector<HTMLElement>('.tm-layer--text')!;
    el.style.setProperty('filter', el.style.filter); // valeur identique, juste pour détecter une réécriture
    const before = el.style.filter;
    renderer.render(16, false); // image suivante, valeurs inchangées
    expect(el.style.filter).toBe(before);
  });
});

describe('calque « adjust » (réglages) : applique son étalonnage aux calques inférieurs', () => {
  it('route son étalonnage vers `backdrop-filter`, pas `filter` (il n\'a pas de contenu propre)', () => {
    const layer = createAdjustLayer(stage, { start: 0, end: 4000 });
    layer.props.hue = 20;
    layer.props.chromaAmount = 4;
    const { host, renderer } = renderOne(layer);
    renderer.render(0, false);
    const el = host.querySelector<HTMLElement>('.tm-layer--adjust')!;
    expect(el.style.filter).toBe('');
    expect(el.style.backdropFilter).toContain('url(#');
    expect(el.style.backdropFilter).toContain('hue-rotate(20deg)');
  });

  it('plein cadre par défaut', () => {
    const project = createProject({ title: 'T', width: 1000, height: 500 });
    const layer = createAdjustLayer(project.stage, { start: 0, end: 1000 });
    expect(layer.props.width).toBe(1000);
    expect(layer.props.height).toBe(500);
    expect(layer.props.x).toBe(0);
    expect(layer.props.y).toBe(0);
  });
});

describe('tremblement de caméra et clignotement', () => {
  it('un calque qui tremble a une position différente de sa position de base', () => {
    const base = createTextLayer(stage, { start: 0, end: 4000 });
    base.props.x = 100;
    base.props.y = 100;
    base.props.shakeIntensity = 30;
    base.props.shakeSpeed = 10;
    const { host, renderer } = renderOne(base);
    renderer.render(123, false);
    const el = host.querySelector<HTMLElement>('.tm-layer--text')!;
    expect(el.style.transform).not.toContain('translate(100px, 100px)');
  });

  it('sans tremblement : position inchangée', () => {
    const base = createTextLayer(stage, { start: 0, end: 4000 });
    base.props.x = 100;
    base.props.y = 100;
    const { host, renderer } = renderOne(base);
    renderer.render(123, false);
    const el = host.querySelector<HTMLElement>('.tm-layer--text')!;
    expect(el.style.transform).toContain('translate(100px, 100px)');
  });

  it('clignotement régulier : opacité pleine puis nulle à la moitié de la période', () => {
    const base = createTextLayer(stage, { start: 0, end: 4000 });
    base.props.blinkAmount = 1;
    base.props.blinkSpeed = 1000;
    base.props.blinkChaos = 0;
    const { host, renderer } = renderOne(base);
    const el = host.querySelector<HTMLElement>('.tm-layer--text')!;

    renderer.render(100, false);
    expect(el.style.opacity).toBe('1');
    renderer.render(600, false);
    expect(el.style.opacity).toBe('0');
  });

  it('sans clignotement : toujours à l\'opacité de base', () => {
    const base = createTextLayer(stage, { start: 0, end: 4000 });
    base.props.opacity = 0.7;
    const { host, renderer } = renderOne(base);
    renderer.render(600, false);
    const el = host.querySelector<HTMLElement>('.tm-layer--text')!;
    expect(el.style.opacity).toBe('0.7');
  });
});

describe('nettoyage', () => {
  it('retirer un calque retire aussi son filtre de réglage (pas de fuite dans <defs>)', () => {
    const project = createProject({ title: 'T', width: 800, height: 600 });
    const sequence = project.sequences[0]!;
    sequence.duration = 2000;
    const layer = createTextLayer(project.stage, { start: 0, end: 2000 });
    sequence.layers.push(layer);
    const host = document.createElement('div');
    const renderer = new SceneRenderer(host, { mode: 'editor', resolveUrl: () => '' });
    renderer.setScene(project, sequence);
    expect(host.querySelectorAll('filter[id^="tm-grade-"]')).toHaveLength(1);

    sequence.layers = [];
    renderer.setScene(project, sequence);
    expect(host.querySelectorAll('filter[id^="tm-grade-"]')).toHaveLength(0);
  });
});
