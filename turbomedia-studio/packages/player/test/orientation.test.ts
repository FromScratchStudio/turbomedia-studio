// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createProject, createTextLayer, type Project, type ReadingOrientation } from '@turbomedia/core';
import { AnnotationLayer } from '../src/annotate';
import { effectiveOrientation, frameGeometry, needsQuarterTurn, nextOrientation, toFrameLocal } from '../src/orientation';
import { readDatasetOptions, TurboMediaPlayer } from '../src';

/** Histoire en paysage (1600 × 900), points d'arrêt à 1 s et 2 s. */
function landscapeProject(orientation?: Exclude<ReadingOrientation, 'auto'>): Project {
  const project = createProject({ title: 'Orientation', width: 1600, height: 900 });
  project.sequences[0] = {
    ...project.sequences[0]!,
    duration: 3000,
    layers: [createTextLayer(project.stage, { start: 0, end: 3000 })],
    markers: [
      { id: 'a', t: 1000, label: '1' },
      { id: 'b', t: 2000, label: '2' },
    ],
  };
  if (orientation) project.orientation = orientation;
  return project;
}

/** Écran simulé : tactile ou non, tenu en portrait ou en paysage ; `rotate` le fait tourner (événement `change`). */
function setScreen(touch: boolean, portrait: boolean) {
  const listeners = new Set<() => void>();
  const state = { touch, portrait };
  window.matchMedia = ((query: string) => ({
    get matches() {
      return query.includes('coarse') ? state.touch : query.includes('portrait') ? state.portrait : false;
    },
    media: query,
    addEventListener: (_: string, l: () => void) => listeners.add(l),
    removeEventListener: (_: string, l: () => void) => listeners.delete(l),
  })) as unknown as typeof window.matchMedia;
  return {
    rotate(toPortrait: boolean) {
      state.portrait = toPortrait;
      listeners.forEach((l) => l());
    },
  };
}

/** Boîte du lecteur à l'écran (jsdom ne calcule pas de mise en page). */
function sized(root: HTMLElement, width: number, height: number) {
  root.getBoundingClientRect = () => ({ left: 0, top: 0, right: width, bottom: height, width, height, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
}

function mount(project: Project, options: ConstructorParameters<typeof TurboMediaPlayer>[2] = {}, box: [number, number] = [390, 693]) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  // Taille posée avant toute mise en page (le constructeur en fait une).
  const spy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, right: box[0], bottom: box[1], width: box[0], height: box[1], x: 0, y: 0, toJSON: () => ({}) } as DOMRect);
  const player = new TurboMediaPlayer(host, project, { startOverlay: false, preload: false, splashMinMs: 0, ...options });
  spy.mockRestore();
  player.pause();
  player.seek(1000);
  const root = host.querySelector<HTMLElement>('.tm-player')!;
  sized(root, box[0], box[1]);
  const frame = root.querySelector<HTMLElement>('.tm-frame')!;
  const button = root.querySelector<HTMLButtonElement>('[data-tm-role=orientation]');
  return { player, root, frame, button };
}

function touch(target: HTMLElement, type: 'touchstart' | 'touchend', x: number, y: number) {
  const event = new Event(type, { bubbles: true });
  const point = { clientX: x, clientY: y };
  Object.defineProperty(event, 'touches', { value: type === 'touchstart' ? [point] : [] });
  Object.defineProperty(event, 'changedTouches', { value: [point] });
  target.dispatchEvent(event);
}

let now = 0;
beforeEach(() => {
  now = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.stubGlobal('requestAnimationFrame', () => 0);
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('Règles d’orientation', () => {
  it('le choix du spectateur prime ; le réglage du projet ne vaut que sur écran tactile', () => {
    expect(effectiveOrientation(null, 'landscape', true)).toBe('landscape');
    expect(effectiveOrientation(null, 'landscape', false)).toBe('auto'); // ordinateur : jamais de rotation imposée
    expect(effectiveOrientation('portrait', 'landscape', false)).toBe('portrait');
    expect(effectiveOrientation('auto', 'landscape', true)).toBe('auto');
  });

  it('quart de tour seulement si l’écran est tenu dans l’autre sens', () => {
    expect(needsQuarterTurn('landscape', true)).toBe(true);
    expect(needsQuarterTurn('landscape', false)).toBe(false);
    expect(needsQuarterTurn('portrait', false)).toBe(true);
    expect(needsQuarterTurn('portrait', true)).toBe(false);
    expect(needsQuarterTurn('auto', true)).toBe(false);
  });

  it('bouton : automatique → paysage → portrait → automatique', () => {
    expect(nextOrientation('auto')).toBe('landscape');
    expect(nextOrientation('landscape')).toBe('portrait');
    expect(nextOrientation('portrait')).toBe('auto');
  });

  it('géométrie du cadre pivoté et conversion des points d’écran', () => {
    expect(frameGeometry(390, 693, false)).toEqual({ width: '100%', height: '100%', transform: '' });
    expect(frameGeometry(390, 693, true)).toEqual({ width: '693px', height: '390px', transform: 'translate(390px, 0px) rotate(90deg)' });
    const rect = { left: 10, top: 20, right: 400 };
    expect(toFrameLocal(50, 70, rect, false)).toEqual({ x: 40, y: 50 });
    // Pivoté : le haut du cadre longe le bord droit de l'écran, sa gauche le haut de l'écran.
    expect(toFrameLocal(400, 20, rect, true)).toEqual({ x: 0, y: 0 });
    expect(toFrameLocal(10, 120, rect, true)).toEqual({ x: 100, y: 390 });
  });
});

describe('TurboMediaPlayer — orientation de lecture', () => {
  it('téléphone en portrait + projet « paysage » : l’histoire pivote et remplit l’écran', () => {
    setScreen(true, true);
    const { player, root, frame } = mount(landscapeProject('landscape'));
    expect(player.orientation).toBe('landscape');
    expect(player.rotated).toBe(true);
    expect(root.classList.contains('tm-player--turned')).toBe(true);
    expect(root.style.aspectRatio).toBe('900 / 1600'); // lecteur haut et étroit, comme l'histoire couchée
    expect(frame.style.transform).toBe('translate(390px, 0px) rotate(90deg)');
    expect(frame.style.width).toBe('693px');
    // Échelle calculée sur le cadre couché : 693 × 390 pour une scène 1600 × 900.
    const viewport = root.querySelector<HTMLElement>('.tm-viewport')!;
    expect(viewport.style.transform).toMatch(/scale\(0\.433/);
  });

  it('l’appareil tourné en paysage : l’histoire se redresse ; retourné en portrait : elle repivote', () => {
    const screen = setScreen(true, true);
    const { player, root, frame } = mount(landscapeProject('landscape'));
    sized(root, 844, 390);
    screen.rotate(false);
    expect(player.rotated).toBe(false);
    expect(root.style.aspectRatio).toBe('1600 / 900');
    expect(frame.style.transform).toBe('');
    sized(root, 390, 693);
    screen.rotate(true);
    expect(player.rotated).toBe(true);
  });

  it('ordinateur : le réglage du projet ne fait rien pivoter ; le spectateur peut choisir', () => {
    setScreen(false, false);
    const { player, button } = mount(landscapeProject('portrait'), {}, [800, 450]);
    expect(player.orientation).toBe('auto');
    expect(player.rotated).toBe(false);
    expect(button!.dataset['orientation']).toBe('auto');
    const changes = vi.fn();
    player.on('orientationchange', changes);
    player.setOrientation('portrait'); // écran en paysage, lecture en portrait : quart de tour
    expect(player.rotated).toBe(true);
    expect(changes).toHaveBeenCalledTimes(1);
  });

  it('le bouton fait défiler les orientations et affiche l’orientation courante', () => {
    setScreen(true, true);
    const { player, button } = mount(landscapeProject());
    expect(button!.dataset['orientation']).toBe('auto');
    expect(button!.title).toContain('toucher pour passer en paysage');
    button!.click();
    expect(player.orientation).toBe('landscape');
    expect(player.rotated).toBe(true);
    expect(button!.dataset['orientation']).toBe('landscape');
    expect(player.state.step).toBe(1); // le bouton ne fait pas avancer l'histoire
    button!.click();
    expect(player.orientation).toBe('portrait');
    expect(player.rotated).toBe(false); // téléphone déjà en portrait
    button!.click();
    expect(player.orientation).toBe('auto');
  });

  it('option d’intégration : remplace le réglage du projet ; bouton masquable', () => {
    setScreen(true, true);
    expect(mount(landscapeProject('landscape'), { orientation: 'auto' }).player.rotated).toBe(false);
    expect(mount(landscapeProject('landscape'), { orientationSwitch: false }).button).toBeNull();
    const el = document.createElement('div');
    el.dataset['orientation'] = 'landscape';
    el.dataset['orientationSwitch'] = 'false';
    expect(readDatasetOptions(el)).toMatchObject({ orientation: 'landscape', orientationSwitch: false });
    el.dataset['orientation'] = 'diagonale';
    expect(readDatasetOptions(el).orientation).toBeUndefined();
  });

  it('pivoté, le glissé suit le sens de lecture : de haut en bas à l’écran = vers la gauche pour le lecteur', () => {
    setScreen(true, true);
    const { player, root } = mount(landscapeProject('landscape'));
    const next = vi.spyOn(player, 'next');
    const prev = vi.spyOn(player, 'prev');
    touch(root, 'touchstart', 200, 500);
    now += 100;
    touch(root, 'touchend', 380, 500); // horizontal à l'écran = vertical pour le lecteur : rien
    expect(next).not.toHaveBeenCalled();
    touch(root, 'touchstart', 200, 500);
    now += 100;
    touch(root, 'touchend', 200, 300); // vers le haut de l'écran = vers la gauche pour le lecteur
    expect(next).toHaveBeenCalledTimes(1);
    now += 1000;
    touch(root, 'touchstart', 200, 300);
    now += 100;
    touch(root, 'touchend', 200, 500);
    expect(prev).toHaveBeenCalledTimes(1);
  });

  it('tout le lecteur est dans le cadre qui pivote (contrôles, écran de chargement)', () => {
    setScreen(true, true);
    const { root, frame } = mount(landscapeProject('landscape'));
    expect(frame.querySelector('.tm-controls')).not.toBeNull();
    expect(frame.querySelector('.tm-viewport')).not.toBeNull();
    expect([...root.children]).toEqual([frame]);
  });
});

describe('Annotation dans un cadre pivoté', () => {
  it('le pointeur est converti en coordonnées de scène, quart de tour compris', () => {
    const host = document.createElement('div');
    const layer = new AnnotationLayer(document, { width: 1600, height: 900 }, host, host);
    // Scène affichée couchée : 450 px de large à l'écran (= sa hauteur), 800 px de haut (= sa largeur).
    layer.el.getBoundingClientRect = () => ({ left: 0, top: 0, right: 450, bottom: 800, width: 450, height: 800, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
    layer.quarterTurn = true;
    expect(layer.toStage(450, 0)).toEqual({ x: 0, y: 0 }); // coin haut-gauche de la scène : en haut à droite de l'écran
    expect(layer.toStage(0, 800)).toEqual({ x: 1600, y: 900 });
    layer.quarterTurn = false;
    layer.el.getBoundingClientRect = () => ({ left: 0, top: 0, right: 800, bottom: 450, width: 800, height: 450, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
    expect(layer.toStage(400, 225)).toEqual({ x: 800, y: 450 });
  });
});
