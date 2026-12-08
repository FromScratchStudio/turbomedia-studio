// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addMarker, createProject, createTextLayer, type Project } from '@turbomedia/core';
import {
  AnnotationLayer,
  annotationShape,
  arrowPath,
  baseStrokeWidth,
  freehandPath,
  readDatasetOptions,
  rectBetween,
  screenshotFileName,
  TurboMediaPlayer,
  type Annotation,
} from '../src';

/** rAF piloté à la main (comme dans player.test.ts). */
function installFakeRaf() {
  let now = 0;
  let queue: FrameRequestCallback[] = [];
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => (queue.push(cb), queue.length));
  vi.stubGlobal('cancelAnimationFrame', () => (queue = []));
  return {
    advance(ms: number) {
      now += ms;
      const callbacks = queue;
      queue = [];
      for (const cb of callbacks) cb(now);
    },
  };
}

function buildProject(): Project {
  const project = createProject({ title: 'Épisode d’été', width: 800, height: 600 });
  const sequence = project.sequences[0]!;
  sequence.duration = 3000;
  sequence.layers.push(createTextLayer(project.stage, { start: 0, end: 3000 }));
  project.sequences[0] = addMarker(sequence, 1000).sequence;
  return project;
}

/** Événement pointeur minimal (jsdom n'a pas toujours `PointerEvent`) ; boîte nulle en jsdom → coordonnées = scène. */
const pointer = (type: string, x: number, y: number) => new MouseEvent(type, { clientX: x, clientY: y, button: 0, bubbles: true, cancelable: true });

describe('géométrie des annotations', () => {
  it('épaisseur de base proportionnelle à la scène', () => {
    expect(baseStrokeWidth(1920)).toBeCloseTo(4.8);
    expect(baseStrokeWidth(100)).toBe(1);
  });

  it('tracé lissé : départ, courbes par les milieux, arrivée ; un point seul reste visible', () => {
    expect(freehandPath([])).toBe('');
    expect(freehandPath([{ x: 1, y: 2 }])).toMatch(/^M1,2 l/);
    const d = freehandPath([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 10 }]);
    expect(d).toBe('M0,0 Q10,0 15,5 L20,10');
  });

  it('cadre normalisé quel que soit le sens du geste', () => {
    expect(rectBetween({ x: 50, y: 40 }, { x: 10, y: 20 })).toEqual({ x: 10, y: 20, width: 40, height: 20 });
  });

  it('flèche : ligne puis pointe qui arrive sur l’extrémité', () => {
    const d = arrowPath({ x: 0, y: 0 }, { x: 100, y: 0 }, 5);
    expect(d.startsWith('M0,0 L100,0 M')).toBe(true);
    expect(d.match(/L100,0/g)).toHaveLength(2);
  });

  it('chaque outil donne sa forme SVG', () => {
    const base = { color: '#ff3b30', width: 5 };
    expect(annotationShape({ ...base, tool: 'pen', points: [{ x: 0, y: 0 }, { x: 5, y: 5 }] })).toMatchObject({ tag: 'path', attrs: { stroke: '#ff3b30', 'stroke-width': '5', fill: 'none' } });
    const hl = annotationShape({ ...base, tool: 'highlight', points: [{ x: 0, y: 0 }, { x: 5, y: 5 }] })!;
    expect(Number(hl.attrs['stroke-width'])).toBeGreaterThan(5);
    expect(Number(hl.attrs.opacity)).toBeLessThan(0.5);
    expect(annotationShape({ ...base, tool: 'rect', points: [{ x: 30, y: 30 }, { x: 10, y: 10 }] })).toMatchObject({ tag: 'rect', attrs: { x: '10', y: '10', width: '20', height: '20' } });
    expect(annotationShape({ ...base, tool: 'arrow', points: [{ x: 0, y: 0 }, { x: 50, y: 0 }] })!.tag).toBe('path');
    const text = annotationShape({ ...base, tool: 'text', points: [{ x: 5, y: 6 }], text: 'Regarde ici' })!;
    expect(text).toMatchObject({ tag: 'text', text: 'Regarde ici', attrs: { fill: '#ff3b30', stroke: '#ffffff' } });
    expect(annotationShape({ ...base, color: '#ffcc00', tool: 'text', points: [{ x: 0, y: 0 }], text: 'clair' })!.attrs.stroke).toBe('#000000'); // halo sombre sur couleur claire
    expect(annotationShape({ ...base, tool: 'text', points: [{ x: 0, y: 0 }], text: '   ' })).toBeNull();
  });

  it('nom de fichier de capture sûr', () => {
    expect(screenshotFileName('Épisode « 1 » : l’été !', 2, 3)).toBe('episode-1-l-ete-sequence-2-etape-3.png');
    expect(screenshotFileName('***', 1, 0)).toBe('turbomedia-sequence-1-etape-0.png');
  });
});

describe('AnnotationLayer', () => {
  function makeLayer() {
    const root = document.createElement('div');
    const host = document.createElement('div');
    root.appendChild(host);
    document.body.appendChild(root);
    const layer = new AnnotationLayer(document, { width: 800, height: 600 }, host, root);
    return { root, host, layer };
  }

  it('inactif : ne dessine rien et laisse passer le pointeur', () => {
    const { layer } = makeLayer();
    layer.el.dispatchEvent(pointer('pointerdown', 10, 10));
    expect(layer.annotations).toEqual([]);
    expect(layer.el.classList.contains('tm-annotations--active')).toBe(false);
  });

  it('trace au crayon, encadre, annule, efface', () => {
    const { layer } = makeLayer();
    layer.active = true;
    layer.el.dispatchEvent(pointer('pointerdown', 10, 10));
    layer.el.dispatchEvent(pointer('pointermove', 40, 30));
    layer.el.dispatchEvent(pointer('pointermove', 80, 60));
    layer.el.dispatchEvent(pointer('pointerup', 80, 60));
    expect(layer.annotations).toHaveLength(1);
    expect(layer.annotations[0]!.points).toHaveLength(3);
    expect(layer.el.querySelectorAll('path')).toHaveLength(1);

    layer.tool = 'rect';
    layer.color = '#0a84ff';
    layer.el.dispatchEvent(pointer('pointerdown', 100, 100));
    layer.el.dispatchEvent(pointer('pointermove', 200, 150));
    layer.el.dispatchEvent(pointer('pointerup', 200, 150));
    expect(layer.annotations[1]).toMatchObject({ tool: 'rect', color: '#0a84ff', points: [{ x: 100, y: 100 }, { x: 200, y: 150 }] });
    expect(layer.el.querySelector('rect')!.getAttribute('stroke')).toBe('#0a84ff');

    layer.undo();
    expect(layer.annotations).toHaveLength(1);
    layer.clear();
    expect(layer.annotations).toEqual([]);
    expect(layer.el.childNodes).toHaveLength(0);
  });

  it('un clic sans glisser ne crée pas de cadre vide', () => {
    const { layer } = makeLayer();
    layer.active = true;
    layer.tool = 'rect';
    layer.el.dispatchEvent(pointer('pointerdown', 10, 10));
    layer.el.dispatchEvent(pointer('pointerup', 10, 10));
    expect(layer.annotations).toEqual([]);
  });

  it('texte : un champ s’ouvre au clic, Entrée pose la note, Échap annule', () => {
    const { root, layer } = makeLayer();
    layer.active = true;
    layer.tool = 'text';
    layer.el.dispatchEvent(pointer('pointerdown', 50, 60));
    const input = root.querySelector<HTMLInputElement>('.tm-annotate-input')!;
    expect(input).not.toBeNull();
    input.value = 'Le héros arrive 🚀';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(root.querySelector('.tm-annotate-input')).toBeNull();
    expect(layer.annotations[0]).toMatchObject({ tool: 'text', text: 'Le héros arrive 🚀', points: [{ x: 50, y: 60 }] });
    expect(layer.el.querySelector('text')!.textContent).toBe('Le héros arrive 🚀');

    layer.el.dispatchEvent(pointer('pointerdown', 10, 10));
    const second = root.querySelector<HTMLInputElement>('.tm-annotate-input')!;
    second.value = 'annulé';
    second.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(layer.annotations).toHaveLength(1);
  });

  it('serialize : SVG autonome aux dimensions de la scène, avec les annotations', () => {
    const { layer } = makeLayer();
    const a: Annotation = { tool: 'arrow', color: '#34c759', width: 4, points: [{ x: 0, y: 0 }, { x: 100, y: 50 }] };
    layer.add(a);
    const svg = layer.serialize();
    expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(svg).toContain('viewBox="0 0 800 600"');
    expect(svg).toContain('stroke="#34c759"');
    expect(svg).not.toContain('tm-annotations');
  });
});

describe('TurboMediaPlayer — mode annotation', () => {
  let raf: ReturnType<typeof installFakeRaf>;
  beforeEach(() => {
    raf = installFakeRaf();
    document.body.innerHTML = '';
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function mountPlayer(options = {}) {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const player = new TurboMediaPlayer(container, buildProject(), { startOverlay: false, preload: false, ...options });
    return { container, player };
  }

  it('annoter met la lecture en pause et affiche la barre d’outils', () => {
    const { container, player } = mountPlayer();
    raf.advance(16);
    expect(player.state.playing).toBe(true);
    const events: string[] = [];
    player.on('pause', () => events.push('pause'));
    player.on('annotatestart', () => events.push('annotatestart'));
    player.startAnnotating();
    expect(player.state.playing).toBe(false);
    expect(player.annotating).toBe(true);
    expect(events).toEqual(['pause', 'annotatestart']);
    expect(container.querySelector('.tm-annotate-bar')).not.toBeNull();
    expect(container.querySelector('.tm-annotations--active')).not.toBeNull();
  });

  it('pendant l’annotation, ni le clic ni les flèches ne font avancer ; l’image reste figée', () => {
    const { container, player } = mountPlayer();
    player.startAnnotating();
    const before = player.state.time;
    const root = container.querySelector<HTMLElement>('.tm-player')!;
    root.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    root.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    raf.advance(500);
    expect(player.state.playing).toBe(false);
    expect(player.state.time).toBe(before);
    expect(player.annotating).toBe(true);
  });

  it('Échap termine et efface les annotations ; reprendre la lecture termine aussi', () => {
    const { container, player } = mountPlayer();
    const root = container.querySelector<HTMLElement>('.tm-player')!;
    player.startAnnotating();
    const layer = container.querySelector<SVGSVGElement>('.tm-annotations')!;
    layer.dispatchEvent(pointer('pointerdown', 10, 10));
    layer.dispatchEvent(pointer('pointermove', 50, 50));
    layer.dispatchEvent(pointer('pointerup', 50, 50));
    expect(layer.querySelectorAll('path')).toHaveLength(1);
    root.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(player.annotating).toBe(false);
    expect(layer.querySelectorAll('path')).toHaveLength(0);
    expect(container.querySelector('.tm-annotate-bar')).toBeNull();

    player.startAnnotating();
    player.play();
    expect(player.annotating).toBe(false);
    expect(player.state.playing).toBe(true);
  });

  it('touche A et bouton des contrôles ; absents avec annotations: false (et data-annotations="false")', () => {
    const { container, player } = mountPlayer();
    const root = container.querySelector<HTMLElement>('.tm-player')!;
    root.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    expect(player.annotating).toBe(true);
    player.stopAnnotating();
    const button = [...container.querySelectorAll<HTMLButtonElement>('.tm-controls button')].find((b) => b.textContent === '✎')!;
    button.click();
    expect(player.annotating).toBe(true);

    const off = mountPlayer({ annotations: false });
    expect([...off.container.querySelectorAll('.tm-controls button')].some((b) => b.textContent === '✎')).toBe(false);
    off.container.querySelector<HTMLElement>('.tm-player')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    expect(off.player.annotating).toBe(false);

    const el = document.createElement('div');
    el.dataset['annotations'] = 'false';
    expect(readDatasetOptions(el).annotations).toBe(false);
  });

  it('capture : la scène seule quand il n’y a pas d’annotation ; enregistrée sous un nom parlant', async () => {
    const { player } = mountPlayer();
    const scene = new Blob(['PNG'], { type: 'image/png' });
    const renderer = (player as unknown as { renderer: { captureStage: () => Promise<Blob> } }).renderer;
    renderer.captureStage = vi.fn(async () => scene);
    expect(await player.captureScreen()).toBe(scene);

    const created: string[] = [];
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => undefined }));
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      created.push(this.download);
    });
    const name = await player.saveScreenshot();
    expect(name).toMatch(/^episode-d-ete-sequence-1-etape-\d+\.png$/);
    expect(created).toEqual([name]);
    click.mockRestore();
  });

  it('changer de séquence ou détruire le lecteur termine proprement l’annotation', () => {
    const { container, player } = mountPlayer();
    player.startAnnotating();
    player.goToSequence(0);
    expect(player.annotating).toBe(false);
    player.startAnnotating();
    player.destroy();
    expect(container.querySelector('.tm-annotations')).toBeNull();
  });

  describe('reprise de la lecture à la fermeture', () => {
    const closeButton = (container: HTMLElement) =>
      [...container.querySelectorAll<HTMLButtonElement>('.tm-annotate-bar button')].find((b) => b.textContent === '✕')!;

    it('la lecture tournait : fermer (✕) la reprend là où elle s’était arrêtée', () => {
      const { container, player } = mountPlayer();
      raf.advance(16);
      raf.advance(200);
      expect(player.state.playing).toBe(true);
      player.startAnnotating();
      const frozen = player.state.time;
      raf.advance(500); // le temps passé à annoter ne compte pas
      const events: string[] = [];
      player.on('annotateend', () => events.push('annotateend'));
      player.on('play', () => events.push('play'));
      closeButton(container).click();
      expect(player.annotating).toBe(false);
      expect(player.state.playing).toBe(true);
      expect(player.state.time).toBe(frozen);
      expect(events).toEqual(['annotateend', 'play']);
      raf.advance(100);
      expect(player.state.time).toBeGreaterThan(frozen);
    });

    it('Échap et le bouton ✎ des contrôles reprennent aussi', () => {
      const { container, player } = mountPlayer();
      raf.advance(16);
      const root = container.querySelector<HTMLElement>('.tm-player')!;
      player.startAnnotating();
      root.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      expect(player.state.playing).toBe(true);

      player.startAnnotating();
      const pen = [...container.querySelectorAll<HTMLButtonElement>('.tm-controls button')].find((b) => b.textContent === '✎')!;
      pen.click();
      expect(player.annotating).toBe(false);
      expect(player.state.playing).toBe(true);
    });

    it('la lecture était en pause (arrêt d’étape) : fermer la laisse en pause', () => {
      const { container, player } = mountPlayer();
      player.pause();
      const time = player.state.time;
      player.startAnnotating();
      closeButton(container).click();
      expect(player.annotating).toBe(false);
      expect(player.state.playing).toBe(false);
      expect(player.state.time).toBe(time);
    });

    it('stopAnnotating({ resume: false }) ne relance pas ; la navigation ne lance pas deux fois la lecture', () => {
      const { player } = mountPlayer();
      raf.advance(16);
      player.startAnnotating();
      player.stopAnnotating({ resume: false });
      expect(player.state.playing).toBe(false);

      player.play();
      player.startAnnotating();
      const plays: number[] = [];
      player.on('play', () => plays.push(1));
      player.next();
      expect(player.annotating).toBe(false);
      expect(plays).toHaveLength(1);
    });
  });

  describe('réglage du projet (éditeur)', () => {
    function mountWith(projectAllows: boolean, options = {}) {
      const container = document.createElement('div');
      document.body.appendChild(container);
      const project = buildProject();
      if (!projectAllows) project.annotations = false;
      const player = new TurboMediaPlayer(container, project, { startOverlay: false, preload: false, ...options });
      return { container, player };
    }
    const hasPenButton = (c: HTMLElement) => [...c.querySelectorAll('.tm-controls button')].some((b) => b.textContent === '✎');

    it('projet qui refuse : ni bouton, ni touche A, ni API — même si la page d’intégration demande annotations: true', () => {
      const { container, player } = mountWith(false, { annotations: true });
      expect(player.annotationsAllowed).toBe(false);
      expect(hasPenButton(container)).toBe(false);
      container.querySelector<HTMLElement>('.tm-player')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
      expect(player.annotating).toBe(false);
      player.startAnnotating();
      expect(player.annotating).toBe(false);
      expect(container.querySelector('.tm-annotate-bar')).toBeNull();
    });

    it('projet qui autorise : bouton présent ; la page peut quand même masquer le bouton (annotations: false)', () => {
      expect(hasPenButton(mountWith(true).container)).toBe(true);
      const hidden = mountWith(true, { annotations: false });
      expect(hasPenButton(hidden.container)).toBe(false);
      hidden.player.startAnnotating(); // l'API reste disponible pour la page
      expect(hidden.player.annotating).toBe(true);
    });
  });
});

