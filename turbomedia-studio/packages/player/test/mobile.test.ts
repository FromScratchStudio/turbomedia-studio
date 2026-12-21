// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createProject, createTextLayer, type Project } from '@turbomedia/core';
import { PLAYER_CSS, readDatasetOptions, TurboMediaPlayer } from '../src';
import { SWIPE_MAX_DURATION, SWIPE_MIN_DISTANCE, swipeDirection } from '../src/touch';

/** Projet paysage de 3 étapes (points d'arrêt à 1 s et 2 s, fin à 3 s). */
function steppedProject(): Project {
  const project = createProject({ title: 'Mobile', width: 1600, height: 900 });
  project.sequences[0] = {
    ...project.sequences[0]!,
    duration: 3000,
    layers: [createTextLayer(project.stage, { start: 0, end: 3000 })],
    markers: [
      { id: 'a', t: 1000, label: '1' },
      { id: 'b', t: 2000, label: '2' },
    ],
  };
  return project;
}

function mount(options: ConstructorParameters<typeof TurboMediaPlayer>[2] = {}) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const player = new TurboMediaPlayer(host, steppedProject(), { startOverlay: false, preload: false, splashMinMs: 0, mode: 'step', ...options });
  player.pause();
  player.seek(1000); // à l'étape 1, en attente
  const root = host.querySelector<HTMLElement>('.tm-player')!;
  return { player, root };
}

/** Événement tactile factice (jsdom n'a pas de constructeur `Touch`). */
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
  document.body.style.overflow = '';
});

describe('swipeDirection', () => {
  const at = (x: number, y = 0, t = 0) => ({ x, y, t });
  it('vers la gauche : suivant ; vers la droite : précédent', () => {
    expect(swipeDirection(at(300), at(300 - SWIPE_MIN_DISTANCE, 0, 200))).toBe('next');
    expect(swipeDirection(at(100), at(100 + SWIPE_MIN_DISTANCE, 10, 200))).toBe('prev');
  });
  it('trop court, trop lent ou trop vertical : pas un glissé (défilement de la page, doigt qui traîne)', () => {
    expect(swipeDirection(at(300), at(300 - SWIPE_MIN_DISTANCE + 1, 0, 100))).toBeNull();
    expect(swipeDirection(at(300), at(100, 0, SWIPE_MAX_DURATION + 1))).toBeNull();
    expect(swipeDirection(at(300, 0), at(200, 80, 100))).toBeNull();
  });
});

describe('TurboMediaPlayer — écran tactile', () => {
  it('glisser vers la gauche avance d’une étape, vers la droite recule', () => {
    const { player, root } = mount();
    expect(player.state.step).toBe(1);
    touch(root, 'touchstart', 400, 200);
    now += 150;
    touch(root, 'touchend', 250, 210);
    expect(player.state.playing).toBe(true); // lance la transition vers l'étape suivante
    player.pause();
    player.seek(2000);
    touch(root, 'touchstart', 100, 200);
    now += 150;
    touch(root, 'touchend', 260, 190);
    expect(player.state.time).toBe(1000); // retour à l'arrêt précédent
  });

  it('le clic qui suit un glissé n’avance pas une seconde fois ; une tape simple avance toujours', () => {
    const { player, root } = mount();
    const next = vi.spyOn(player, 'next');
    touch(root, 'touchstart', 400, 200);
    now += 100;
    touch(root, 'touchend', 200, 200);
    root.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(next).toHaveBeenCalledTimes(1);
    now += 1000;
    root.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(next).toHaveBeenCalledTimes(2);
  });

  it('pas de navigation par glissé pendant l’annotation, sur les contrôles, ou avec `swipe: false`', () => {
    const { player, root } = mount();
    const next = vi.spyOn(player, 'next');
    const bar = root.querySelector<HTMLElement>('.tm-controls')!;
    touch(bar, 'touchstart', 400, 200);
    now += 100;
    touch(bar, 'touchend', 200, 200);
    player.startAnnotating();
    touch(root, 'touchstart', 400, 200);
    now += 100;
    touch(root, 'touchend', 200, 200);
    expect(next).not.toHaveBeenCalled();
    player.stopAnnotating();

    const other = mount({ swipe: false });
    const otherNext = vi.spyOn(other.player, 'next');
    touch(other.root, 'touchstart', 400, 200);
    now += 100;
    touch(other.root, 'touchend', 200, 200);
    expect(otherNext).not.toHaveBeenCalled();
    expect(other.root.classList.contains('tm-player--swipe')).toBe(false);
    expect(root.classList.contains('tm-player--swipe')).toBe(true); // touch-action: pan-y (défilement vertical seulement)
  });

  it('option d’intégration `data-swipe="false"`', () => {
    const el = document.createElement('div');
    el.dataset['swipe'] = 'false';
    expect(readDatasetOptions(el).swipe).toBe(false);
  });
});

describe('TurboMediaPlayer — plein écran sur mobile', () => {
  it('sans plein écran d’élément (Safari iPhone) : le player occupe toute la fenêtre, et en sort au 2ᵉ appui ou avec Échap', () => {
    const { player, root } = mount();
    document.body.style.overflow = 'auto';
    expect((root as { requestFullscreen?: unknown }).requestFullscreen).toBeUndefined();
    player.toggleFullscreen();
    expect(player.fullscreen).toBe(true);
    expect(root.classList.contains('tm-player--fullscreen')).toBe(true);
    expect(document.body.style.overflow).toBe('hidden');
    player.toggleFullscreen();
    expect(player.fullscreen).toBe(false);
    expect(document.body.style.overflow).toBe('auto');

    player.toggleFullscreen();
    root.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(player.fullscreen).toBe(false);
    expect(player.state.step).toBe(1); // Échap ne navigue pas
  });

  it('plein écran natif disponible : utilisé ; refusé : repli sur le plein écran simulé', async () => {
    const { player, root } = mount();
    const request = vi.fn(() => Promise.resolve());
    Object.defineProperty(root, 'requestFullscreen', { configurable: true, value: request });
    player.toggleFullscreen();
    await Promise.resolve();
    expect(request).toHaveBeenCalledTimes(1);
    expect(root.classList.contains('tm-player--fullscreen')).toBe(false);

    Object.defineProperty(root, 'requestFullscreen', { configurable: true, value: () => Promise.reject(new Error('refusé')) });
    player.toggleFullscreen();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(root.classList.contains('tm-player--fullscreen')).toBe(true);
  });

  it('préfixe Safari (iPad) : webkitRequestFullscreen', () => {
    const { player, root } = mount();
    const request = vi.fn();
    Object.defineProperty(root, 'webkitRequestFullscreen', { configurable: true, value: request });
    player.toggleFullscreen();
    expect(request).toHaveBeenCalledTimes(1);
    expect(player.fullscreen).toBe(false); // pas de repli tant que le navigateur accepte
  });

  it('détruire le player en plein écran simulé rend le défilement à la page', () => {
    const { player } = mount();
    player.toggleFullscreen();
    player.destroy();
    expect(document.body.style.overflow).toBe('');
  });
});

describe('Contrôles sur petit écran', () => {
  it('chaque bouton porte son rôle, que la feuille de style utilise pour masquer les secondaires', () => {
    const { root } = mount();
    const roles = [...root.querySelectorAll<HTMLButtonElement>('.tm-controls button')].map((b) => b.dataset['tmRole']);
    expect(roles).toEqual(expect.arrayContaining(['prev', 'play', 'next', 'theme', 'annotate', 'fullscreen']));
    expect(PLAYER_CSS).toContain('container-type:inline-size');
    expect(PLAYER_CSS).toMatch(/@container \(max-width:400px\)\{[^}]*\[data-tm-role=theme\]\{display:none\}/);
  });
});
