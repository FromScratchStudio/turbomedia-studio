// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLayerForAsset, createProject } from '@turbomedia/core';
import { injectPlayerStyles, SceneRenderer } from '../src';

afterEach(() => {
  document.body.replaceChildren();
});

/**
 * Sélecteur du `<mask>` d'un calque. L'`id` réel est `tm-mask-<instance>-<layerId>` (préfixe d'instance
 * ajouté pour éviter toute collision entre deux `SceneRenderer` affichant les mêmes calques dans le même
 * document, ex. le canevas d'édition et l'aperçu ouvert par-dessus) — on ne teste donc que le suffixe.
 */
const maskSelector = (layerId: string) => `[id$="-${layerId}"]`;
/** Motif de la référence `url(#tm-mask-<instance>-<layerId>)`, même raison que `maskSelector`. */
const maskUrlPattern = (layerId: string) => new RegExp(`^url\\(#tm-mask-.*-${layerId}\\)$`);
/** Motif de la référence `url(#tm-feather-<instance>-<layerId>)`, même raison que `maskSelector`. */
const featherUrlPattern = (layerId: string) => new RegExp(`^url\\(#tm-feather-.*-${layerId}\\)$`);

function setup() {
  // Injecte la vraie feuille de style (comme `main.tsx` le fait une fois au démarrage) : indispensable
  // pour que `getComputedStyle` révèle un bug où l'affichage retombe sur une règle CSS `display:none`
  // au lieu d'un style en ligne absent — `el.style.display` seul ne l'aurait pas détecté.
  injectPlayerStyles(document);
  const project = createProject({ title: 'Formes', width: 800, height: 600 });
  const sequence = project.sequences[0]!;
  sequence.duration = 2000;
  const asset = { id: 'a1', type: 'image' as const, name: 'img', src: 'a.png', width: 800, height: 600 };
  project.assets.push(asset);
  const layer = createLayerForAsset(asset, project.stage, { start: 0, end: 2000 });
  sequence.layers.push(layer);
  const host = document.createElement('div');
  document.body.appendChild(host); // `getComputedStyle` n'applique les règles CSS que sur un élément attaché au document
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
    // `getComputedStyle` (pas `svg.style.display`) : la règle CSS `.tm-border-overlay{display:none}`
    // doit être explicitement vaincue par un style en ligne non vide — un `display:''` retomberait
    // silencieusement sur cette règle et resterait invisible (bug corrigé ici).
    expect(getComputedStyle(svg).display).not.toBe('none');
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
    expect(getComputedStyle(svg).display).toBe('none');
    expect(svg.querySelector('rect, ellipse, polygon')).toBeNull();
  });
});

describe('SceneRenderer — bordure du masque', () => {
  it('trace un overlay SVG distinct de celui du recadrage, visible et calé sur la forme du masque', () => {
    const { project, sequence, layer, host, renderer } = setup();
    layer.mask = { kind: 'circle', corner: 0, sides: 6, rotation: 0, mode: 'reveal', border: { width: 4, color: '#0000ff', style: 'solid' } };
    layer.props = { ...layer.props, maskX0: 10, maskY0: 10, maskX1: 90, maskY1: 90 };
    renderer.setScene(project, sequence);
    renderer.render(0, false);
    const overlays = host.querySelectorAll<SVGSVGElement>('.tm-border-overlay');
    expect(overlays).toHaveLength(2); // recadrage (masqué) + masque (visible)
    const maskBorder = overlays[1]!;
    expect(getComputedStyle(maskBorder).display).not.toBe('none');
    const ellipse = maskBorder.querySelector('ellipse')!;
    expect(ellipse.getAttribute('stroke')).toBe('#0000ff');
    expect(ellipse.getAttribute('rx')).toBe('40');
  });

  it('les bordures de recadrage et de masque sont indépendantes (l’une sans l’autre)', () => {
    const { project, sequence, layer, host, renderer } = setup();
    layer.border = { width: 6, color: '#ff0000', style: 'solid' }; // recadrage/cadre complet
    layer.mask = { kind: 'rect', corner: 0, sides: 6, rotation: 0, mode: 'reveal' }; // pas de bordure de masque
    renderer.setScene(project, sequence);
    renderer.render(0, false);
    const [cropBorder, maskBorder] = host.querySelectorAll<SVGSVGElement>('.tm-border-overlay');
    expect(getComputedStyle(cropBorder!).display).not.toBe('none');
    expect(getComputedStyle(maskBorder!).display).toBe('none');
  });

  it('suit la géométrie animée du masque (même boîte que le contenu révélé)', () => {
    const { project, sequence, layer, host, renderer } = setup();
    layer.mask = { kind: 'rect', corner: 0, sides: 6, rotation: 0, mode: 'reveal', border: { width: 3, color: '#00ff00', style: 'solid' } };
    layer.tracks = { ...layer.tracks, maskX1: [{ t: 0, v: 20, ease: 'linear' }, { t: 1000, v: 90, ease: 'linear' }] };
    renderer.setScene(project, sequence);
    const maskBorderRect = host.querySelectorAll<SVGSVGElement>('.tm-border-overlay')[1]!.querySelector('rect')!;

    renderer.render(0, false);
    const widthAtStart = maskBorderRect.getAttribute('width');
    renderer.render(1000, false);
    const widthAtEnd = maskBorderRect.getAttribute('width');
    expect(widthAtStart).not.toBe(widthAtEnd);
  });

  it("reste masqué (display:none) sans bordure de masque, même avec un masque actif", () => {
    const { project, sequence, layer, host, renderer } = setup();
    layer.mask = { kind: 'rect', corner: 0, sides: 6, rotation: 0, mode: 'reveal' };
    renderer.setScene(project, sequence);
    renderer.render(0, false);
    const maskBorder = host.querySelectorAll<SVGSVGElement>('.tm-border-overlay')[1]!;
    expect(getComputedStyle(maskBorder).display).toBe('none');
    expect(maskBorder.querySelector('rect, ellipse, polygon')).toBeNull();
  });
});

describe('SceneRenderer — masque', () => {
  it('référence un <mask> via mask-image quand `layer.mask` est défini, géométrie posée au premier rendu', () => {
    const { project, sequence, layer, host, renderer } = setup();
    layer.mask = { kind: 'rect', corner: 0, sides: 6, rotation: 0, mode: 'reveal' };
    renderer.setScene(project, sequence);
    const el = host.querySelector<HTMLElement>('.tm-layer--image')!;
    expect(el.style.maskImage).toMatch(maskUrlPattern(layer.id));
    const mask = host.querySelector<SVGMaskElement>(maskSelector(layer.id))!;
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
    const mask = host.querySelector<SVGMaskElement>(maskSelector(layer.id))!;
    const rects = mask.querySelectorAll('rect');
    expect(rects).toHaveLength(1); // fond
    expect(rects[0]!.getAttribute('fill')).toBe('white');
    const ellipse = mask.querySelector('ellipse')!;
    expect(ellipse.getAttribute('fill')).toBe('black');
  });

  it("un masque net (feather 0, le cas courant) ne référence aucun filtre — la forme n'a pas de `filter`", () => {
    // Référencer systématiquement un filtre (même à `stdDeviation: 0 0`) a été identifié comme une
    // régression : combiné à `maskContentUnits="objectBoundingBox"`, certains navigateurs ne révèlent
    // alors plus rien du calque (masque « vide »). Le filtre ne doit donc être attaché que si demandé.
    const { project, sequence, layer, host, renderer } = setup();
    layer.mask = { kind: 'rect', corner: 0, sides: 6, rotation: 0, mode: 'reveal' };
    renderer.setScene(project, sequence);
    renderer.render(0, false);
    const mask = host.querySelector<SVGMaskElement>(maskSelector(layer.id))!;
    expect(mask.querySelector('rect')!.getAttribute('filter')).toBeNull();
  });

  it('un adoucissement (`maskFeather` > 0) référence le filtre et son intensité le suit à chaque image', () => {
    const { project, sequence, layer, host, renderer } = setup();
    layer.mask = { kind: 'rect', corner: 0, sides: 6, rotation: 0, mode: 'reveal' };
    layer.props = { ...layer.props, maskFeather: 20 };
    renderer.setScene(project, sequence);
    renderer.render(0, false);
    const mask = host.querySelector<SVGMaskElement>(maskSelector(layer.id))!;
    const rect = mask.querySelector('rect')!;
    expect(rect.getAttribute('filter')).toMatch(featherUrlPattern(layer.id));
    expect(mask.querySelector('feGaussianBlur')!.getAttribute('stdDeviation')).not.toBe('0 0');
  });

  it('retire le filtre dès que `maskFeather` retombe à 0 (ex. transition « contour qui se durcit »)', () => {
    const { project, sequence, layer, host, renderer } = setup();
    layer.mask = { kind: 'rect', corner: 0, sides: 6, rotation: 0, mode: 'reveal' };
    layer.tracks = { ...layer.tracks, maskFeather: [{ t: 0, v: 40, ease: 'linear' }, { t: 1000, v: 0, ease: 'linear' }] };
    renderer.setScene(project, sequence);
    const mask = host.querySelector<SVGMaskElement>(maskSelector(layer.id))!;
    const rect = mask.querySelector('rect')!;

    renderer.render(0, false);
    expect(rect.getAttribute('filter')).toMatch(featherUrlPattern(layer.id));
    renderer.render(1000, false);
    expect(rect.getAttribute('filter')).toBeNull();
  });

  it("n'écrit pas la géométrie à l'identique à chaque image pour un masque non animé (évite les saccades)", () => {
    const { project, sequence, layer, host, renderer } = setup();
    layer.mask = { kind: 'rect', corner: 0, sides: 6, rotation: 0, mode: 'reveal' };
    renderer.setScene(project, sequence);
    const rect = host.querySelector<SVGMaskElement>(maskSelector(layer.id))!.querySelector('rect')!;
    renderer.render(0, false);
    const setAttributeSpy = vi.spyOn(rect, 'setAttribute');
    renderer.render(16, false); // image suivante, rien n'a changé dans un masque statique
    expect(setAttributeSpy).not.toHaveBeenCalled();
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
    const rect = host.querySelector<SVGMaskElement>(maskSelector(layer.id))!.querySelector('rect')!;

    renderer.render(0, false);
    const widthAtStart = rect.getAttribute('width');
    renderer.render(1000, false);
    const widthAtEnd = rect.getAttribute('width');
    expect(widthAtStart).not.toBe(widthAtEnd);
  });

  it('polygone personnalisé : rendu en <polygon>, sommets remis à l’échelle dans maskX0..maskY1', () => {
    const { project, sequence, layer, host, renderer } = setup();
    layer.mask = { kind: 'custom', corner: 0, sides: 6, rotation: 0, mode: 'reveal', points: [[0, 0], [100, 0], [50, 100]] };
    layer.props = { ...layer.props, maskX0: 0, maskY0: 0, maskX1: 50, maskY1: 50 };
    renderer.setScene(project, sequence);
    renderer.render(0, false);
    const polygon = host.querySelector<SVGMaskElement>(maskSelector(layer.id))!.querySelector('polygon')!;
    expect(polygon.getAttribute('points')).toBe('0,0 0.5,0 0.25,0.5');
  });

  it('polygone personnalisé : la boîte (maskX0..maskY1) reste animable — la forme suit une transition de position/taille', () => {
    const { project, sequence, layer, host, renderer } = setup();
    layer.mask = { kind: 'custom', corner: 0, sides: 6, rotation: 0, mode: 'reveal', points: [[0, 0], [100, 0], [50, 100]] };
    layer.tracks = { ...layer.tracks, maskX1: [{ t: 0, v: 20, ease: 'linear' }, { t: 1000, v: 100, ease: 'linear' }] };
    renderer.setScene(project, sequence);
    const polygon = host.querySelector<SVGMaskElement>(maskSelector(layer.id))!.querySelector('polygon')!;

    renderer.render(0, false);
    const pointsAtStart = polygon.getAttribute('points');
    renderer.render(1000, false);
    const pointsAtEnd = polygon.getAttribute('points');
    expect(pointsAtStart).not.toBe(pointsAtEnd);
  });

  it(
    "deux SceneRenderer affichant le même calque (ex. le canevas d'édition ET l'aperçu ouvert par-dessus) " +
      "ne collisionnent pas sur l'`id` du `<mask>` — chacun référence bien SA PROPRE géométrie",
    () => {
      const { project, sequence, layer, host: hostA, renderer: rendererA } = setup();
      layer.mask = { kind: 'rect', corner: 0, sides: 6, rotation: 0, mode: 'reveal' };
      layer.props = { ...layer.props, maskX0: 10, maskY0: 10, maskX1: 90, maskY1: 90 };

      // Deuxième renderer, même document, même séquence — donc le MÊME `layer.id` — comme le canevas
      // d'édition (toujours monté) et l'aperçu (ouvert par-dessus) le font simultanément dans l'éditeur.
      const hostB = document.createElement('div');
      document.body.appendChild(hostB);
      const rendererB = new SceneRenderer(hostB, { mode: 'player', resolveUrl: () => '' });
      const layerB = { ...layer, props: { ...layer.props, maskX0: 30, maskY0: 30, maskX1: 70, maskY1: 70 } };
      const sequenceB: typeof sequence = { ...sequence, layers: [layerB] };

      rendererA.setScene(project, sequence);
      rendererA.render(0, false);
      rendererB.setScene(project, sequenceB);
      rendererB.render(0, false);

      const idA = hostA.querySelector<HTMLElement>('.tm-layer--image')!.style.maskImage;
      const idB = hostB.querySelector<HTMLElement>('.tm-layer--image')!.style.maskImage;
      expect(idA).not.toBe(idB); // les deux `<mask>` ont des `id` distincts malgré le même `layer.id`

      const rectA = document.querySelector(idA.replace(/^url\((#.*)\)$/, '$1'))!.querySelector('rect')!;
      const rectB = document.querySelector(idB.replace(/^url\((#.*)\)$/, '$1'))!.querySelector('rect')!;
      expect(rectA.getAttribute('x')).toBe('0.1'); // 10%, pas écrasé par la géométrie de B
      expect(rectB.getAttribute('x')).toBe('0.3'); // 30%, pas écrasé par la géométrie de A
    },
  );
});
