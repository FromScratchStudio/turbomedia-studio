// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLayerForAsset, createProject, withMediaLoopMode, type Asset, type MediaLoopMode } from '@turbomedia/core';
import { SceneRenderer, TurboMediaPlayer } from '../src';

/** Laisse se résoudre les promesses de `play()` (le renderer n'en redemande pas tant qu'une est en vol). */
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const sound: Asset = { id: 'snd', type: 'audio', name: 'ambiance', src: 'assets/ambiance.mp3' };

/** Horloge `requestAnimationFrame` pilotée à la main, `performance.now()` compris. */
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
    get pending() {
      return queue.length;
    },
  };
}

/**
 * Séquence de 5 s, point d'arrêt à 2 s, un son de 0 à 5 s dans le mode demandé. Le média est instrumenté :
 * positions demandées (`seeks`) et état lecture/pause.
 */
function setup(mode: MediaLoopMode) {
  const raf = installFakeRaf();
  const project = createProject({ title: 'Boucle de section', width: 800, height: 600 });
  project.assets.push(sound);
  const layer = withMediaLoopMode(createLayerForAsset(sound, project.stage, { start: 0, end: 5000 }), mode);
  project.sequences[0] = { ...project.sequences[0]!, duration: 5000, layers: [layer], markers: [{ id: 'm1', t: 2000, label: 'Arrêt' }] };
  const host = document.createElement('div');
  document.body.appendChild(host);
  const player = new TurboMediaPlayer(host, project, { startOverlay: false, preload: false, splashMinMs: 0 });
  const media = host.querySelector<HTMLMediaElement>('audio')!;
  let current = 0;
  let paused = true;
  const seeks: number[] = [];
  Object.defineProperty(media, 'currentTime', { configurable: true, get: () => current, set: (v: number) => (seeks.push(v), (current = v)) });
  Object.defineProperty(media, 'paused', { configurable: true, get: () => paused });
  media.play = () => ((paused = false), Promise.resolve());
  media.pause = () => void (paused = true);
  /** Joue jusqu'au point d'arrêt (2 s), par images de 100 ms. */
  const reachStop = async () => {
    for (let i = 0; i < 25 && player.state.playing; i++) raf.advance(100);
    expect(player.state).toMatchObject({ time: 2000, playing: false });
    await flush();
  };
  return { raf, player, media, seeks, reachStop, isPaused: () => paused, setCurrent: (v: number) => (current = v) };
}

beforeEach(() => {
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve());
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('Boucle de section des sons (mode `section`)', () => {
  it('à l’arrêt, le son rejoue la section depuis son début, tour après tour', async () => {
    const { raf, reachStop, seeks, isPaused } = setup('section');
    await reachStop();
    seeks.length = 0;
    raf.advance(100); // première image de l'attente : retour au début de la section
    expect(seeks).toEqual([0]);
    expect(isPaused()).toBe(false);
    for (let i = 0; i < 19; i++) raf.advance(100); // 1,9 s d'attente : toujours dans le premier tour
    expect(seeks.filter((v) => v === 0)).toHaveLength(1);
    raf.advance(100); // 2 s d'attente = longueur de la section : nouveau tour
    expect(seeks.at(-1)).toBe(0);
    expect(seeks.filter((v) => v === 0)).toHaveLength(2);
    expect(isPaused()).toBe(false);
    expect(raf.pending).toBe(1); // l'horloge de fond continue tant que le son boucle
  });

  it('à la reprise, le son repart de là où la lecture s’était arrêtée, pas de sa position dans la boucle', async () => {
    const { raf, player, reachStop, seeks, setCurrent } = setup('section');
    await reachStop();
    for (let i = 0; i < 8; i++) raf.advance(100); // la boucle tourne
    setCurrent(0.7); // le son est à 0,7 s dans sa boucle
    seeks.length = 0;
    player.play();
    raf.advance(100);
    expect(player.state.time).toBe(2100);
    expect(seeks).toHaveLength(1);
    expect(seeks[0]).toBeCloseTo(2.1, 5); // recalé aussitôt sur la timeline (2 s + l'image écoulée)
  });

  it('mode simple : à l’arrêt, le son reste en pause à la position de la timeline (comportement d’avant)', async () => {
    const { raf, reachStop, seeks, isPaused } = setup('simple');
    await reachStop();
    seeks.length = 0;
    for (let i = 0; i < 30; i++) raf.advance(100);
    expect(isPaused()).toBe(true);
    expect(seeks.every((v) => v === 2)).toBe(true);
    expect(raf.pending).toBe(0); // pas d'horloge de fond inutile
  });

  it('l’annotation suspend la boucle (son en pause à l’arrêt), qui reprend à la fermeture', async () => {
    const { raf, player, reachStop, seeks, isPaused } = setup('section');
    await reachStop();
    raf.advance(16);
    expect(isPaused()).toBe(false);
    player.startAnnotating();
    raf.advance(16);
    expect(isPaused()).toBe(true);
    expect(seeks.at(-1)).toBe(2); // remis sur la position de la timeline
    player.stopAnnotating();
    await flush();
    raf.advance(16);
    expect(isPaused()).toBe(false);
  });

  it('revenir en arrière (début de séquence, hors point d’arrêt) arrête la boucle', async () => {
    const { raf, player, reachStop, isPaused } = setup('section');
    await reachStop();
    raf.advance(16);
    expect(isPaused()).toBe(false);
    player.prev();
    expect(isPaused()).toBe(true); // tout de suite, sans attendre l'image suivante
    raf.advance(16);
    expect(player.state.time).toBe(0);
    expect(isPaused()).toBe(true);
  });
});

describe('SceneRenderer.holdMedia', () => {
  function renderer(end: number) {
    const project = createProject({ title: 'Boucle', width: 800, height: 600 });
    project.assets.push(sound);
    const layer = withMediaLoopMode(createLayerForAsset(sound, project.stage, { start: 0, end }), 'section');
    const sequence = { ...project.sequences[0]!, duration: 5000, layers: [layer] };
    const host = document.createElement('div');
    const r = new SceneRenderer(host, { mode: 'player', resolveUrl: () => '' });
    r.setScene(project, sequence);
    const media = r.mediaElement(layer.id)!;
    let paused = true;
    Object.defineProperty(media, 'paused', { configurable: true, get: () => paused });
    media.play = () => ((paused = false), Promise.resolve());
    media.pause = () => void (paused = true);
    return { r, isPaused: () => paused };
  }

  it('une image redessinée pendant l’attente ne coupe pas la boucle ; la fin de l’attente la rend à la timeline', () => {
    const { r, isPaused } = renderer(5000);
    expect(r.holdMedia(2000, 300, [2000, 5000])).toBe(true);
    expect(isPaused()).toBe(false);
    r.render(2000, false);
    expect(isPaused()).toBe(false);
    expect(r.releaseMediaHold()).toBe(true);
    r.render(2000, false);
    expect(isPaused()).toBe(true);
    expect(r.releaseMediaHold()).toBe(false);
  });

  it('un son qui finit pile sur le point d’arrêt continue sa boucle même redessiné', () => {
    const { r, isPaused } = renderer(2000);
    expect(r.holdMedia(2000, 300, [2000, 5000])).toBe(true);
    r.render(2000, false); // calque inactif à 2 s : il n'est pas mis en pause pour autant
    expect(isPaused()).toBe(false);
  });

  it('calque absent au point d’arrêt : rien ne joue, l’horloge de fond peut s’arrêter', () => {
    const { r, isPaused } = renderer(2000);
    expect(r.holdMedia(5000, 300, [2000, 5000])).toBe(false);
    expect(isPaused()).toBe(true);
  });
});
