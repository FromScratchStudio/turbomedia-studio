// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { createLayerForAsset, createProject } from '@turbomedia/core';
import { SceneRenderer } from '../src';

function setup() {
  const project = createProject({ title: 'Formes', width: 800, height: 600 });
  const sequence = project.sequences[0]!;
  sequence.duration = 2000;
  const asset = { id: 'a1', type: 'image' as const, name: 'img', src: 'a.png', width: 800, height: 600 };
  project.assets.push(asset);
  const layer = createLayerForAsset(asset, project.stage, { start: 0, end: 2000 });
  sequence.layers.push(layer);
  const host = document.createElement('div');
  const renderer = new SceneRenderer(host, { mode: 'editor', resolveUrl: () => '' });
  return { project, sequence, layer, host, renderer };
}

describe('SceneRenderer — recadrage (crop)', () => {
  it('applique un clip-path quand `layer.crop` est défini', () => {
    const { project, sequence, layer, host, renderer } = setup();
    layer.crop = { kind: 'circle', x0: 10, y0: 10, x1: 90, y1: 90, corner: 0, sides: 6, rotation: 0 };
    renderer.setScene(project, sequence);
    renderer.render(0, false);
    const el = host.querySelector<HTMLElement>('.tm-layer--image')!;
    expect(el.style.clipPath).toBe('circle(40% at 50% 50%)');
  });

  it("n'applique aucun clip-path sans recadrage", () => {
    const { project, sequence, host, renderer } = setup();
    renderer.setScene(project, sequence);
    const el = host.querySelector<HTMLElement>('.tm-layer--image')!;
    expect(el.style.clipPath).toBe('');
  });
});

describe('SceneRenderer — bordure', () => {
  it('trace un overlay SVG visible, calé sur le cadre complet sans recadrage', () => {
    const { project, sequence, layer, host, renderer } = setup();
    layer.border = { width: 6, color: '#ff0000', style: 'solid' };
    renderer.setScene(project, sequence);
    renderer.render(0, false);
    const svg = host.querySelector<SVGSVGElement>('.tm-border-overlay')!;
    expect(svg.style.display).toBe('');
    const rect = svg.querySelector('rect')!;
    expect(rect.getAttribute('stroke')).toBe('#ff0000');
    expect(rect.getAttribute('stroke-width')).toBe('6');
    expect(rect.getAttribute('width')).toBe('100');
  });

  it('suit la forme de recadrage (ellipse SVG native) quand un recadrage est défini', () => {
    const { project, sequence, layer, host, renderer } = setup();
    layer.crop = { kind: 'ellipse', x0: 20, y0: 0, x1: 80, y1: 100, corner: 0, sides: 6, rotation: 0 };
    layer.border = { width: 3, color: '#00ff00', style: 'dashed' };
    renderer.setScene(project, sequence);
    renderer.render(0, false);
    const svg = host.querySelector<SVGSVGElement>('.tm-border-overlay')!;
    const ellipse = svg.querySelector('ellipse')!;
    expect(ellipse.getAttribute('rx')).toBe('30');
    expect(ellipse.getAttribute('stroke-dasharray')).toBeTruthy();
  });

  it("reste masqué (display:none) sans bordure", () => {
    const { project, sequence, host, renderer } = setup();
    renderer.setScene(project, sequence);
    renderer.render(0, false);
    const svg = host.querySelector<SVGSVGElement>('.tm-border-overlay')!;
    expect(svg.style.display).toBe('none');
    expect(svg.querySelector('rect, ellipse, polygon')).toBeNull();
  });
});

describe('SceneRenderer — masque', () => {
  it('référence un <mask> via mask-image quand `layer.mask` est défini, géométrie posée au premier rendu', () => {
    const { project, sequence, layer, host, renderer } = setup();
    layer.mask = { kind: 'rect', corner: 0, sides: 6, rotation: 0, mode: 'reveal' };
    renderer.setScene(project, sequence);
    const el = host.querySelector<HTMLElement>('.tm-layer--image')!;
    expect(el.style.maskImage).toBe(`url(#tm-mask-${layer.id})`);
    const mask = host.querySelector<SVGMaskElement>(`#tm-mask-${layer.id}`)!;
    expect(mask).not.toBeNull();
    const rect = mask.querySelector('rect')!;
    expect(rect.getAttribute('fill')).toBe('white');
    expect(rect.getAttribute('x')).toBeNull(); // pas encore de render() : géométrie pas encore posée
    renderer.render(0, false);
    expect(rect.getAttribute('x')).toBe(String(layer.props.maskX0 * 0.01));
  });

  it('mode « subtract » : fond blanc révélé + forme noire qui découpe', () => {
    const { project, sequence, layer, host, renderer } = setup();
    layer.mask = { kind: 'circle', corner: 0, sides: 6, rotation: 0, mode: 'subtract' };
    renderer.setScene(project, sequence);
    renderer.render(0, false);
    const mask = host.querySelector<SVGMaskElement>(`#tm-mask-${layer.id}`)!;
    const rects = mask.querySelectorAll('rect');
    expect(rects).toHaveLength(1); // fond
    expect(rects[0]!.getAttribute('fill')).toBe('white');
    const ellipse = mask.querySelector('ellipse')!;
    expect(ellipse.getAttribute('fill')).toBe('black');
  });

  it('le filtre de flou est toujours présent, son intensité (stdDeviation) suit `maskFeather` à chaque image', () => {
    const { project, sequence, layer, host, renderer } = setup();
    layer.mask = { kind: 'rect', corner: 0, sides: 6, rotation: 0, mode: 'reveal' };
    renderer.setScene(project, sequence);
    const mask = host.querySelector<SVGMaskElement>(`#tm-mask-${layer.id}`)!;
    expect(mask.querySelector('rect')!.getAttribute('filter')).toBe(`url(#tm-feather-${layer.id})`);
    renderer.render(0, false); // `maskFeather` par défaut = 0 : contour net
    expect(mask.querySelector('feGaussianBlur')!.getAttribute('stdDeviation')).toBe('0 0');

    layer.props = { ...layer.props, maskFeather: 20 };
    sequence.layers[0] = layer;
    renderer.setScene(project, sequence); // reconstruit le squelette (comme « rough ») : relire l'élément après coup
    renderer.render(0, false);
    expect(mask.querySelector('feGaussianBlur')!.getAttribute('stdDeviation')).not.toBe('0 0');
  });

  it("retire la référence mask-image quand le masque est retiré", () => {
    const { project, sequence, layer, host, renderer } = setup();
    layer.mask = { kind: 'rect', corner: 0, sides: 6, rotation: 0, mode: 'reveal' };
    renderer.setScene(project, sequence);
    sequence.layers[0] = { ...layer, mask: undefined };
    renderer.setScene(project, sequence);
    const el = host.querySelector<HTMLElement>('.tm-layer--image')!;
    expect(el.style.maskImage).toBe('');
  });

  it('la géométrie du masque suit ses images clés (`maskX0`/`maskX1` animés)', () => {
    const { project, sequence, layer, host, renderer } = setup();
    layer.mask = { kind: 'rect', corner: 0, sides: 6, rotation: 0, mode: 'reveal' };
    layer.tracks = {
      ...layer.tracks,
      maskX1: [
        { t: 0, v: 20, ease: 'linear' },
        { t: 1000, v: 80, ease: 'linear' },
      ],
    };
    renderer.setScene(project, sequence);
    const rect = host.querySelector<SVGMaskElement>(`#tm-mask-${layer.id}`)!.querySelector('rect')!;

    renderer.render(0, false);
    const widthAtStart = rect.getAttribute('width');
    renderer.render(1000, false);
    const widthAtEnd = rect.getAttribute('width');
    expect(widthAtStart).not.toBe(widthAtEnd);
  });
});
