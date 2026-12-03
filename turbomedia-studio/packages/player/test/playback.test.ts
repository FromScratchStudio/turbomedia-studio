// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLayerForAsset, createProject, createTextLayer, DEFAULT_AUDIO_EFFECTS, type Asset, type Layer, type Project } from '@turbomedia/core';
import { MAX_FRAME_STEP_MS, needsWebAudio, SceneRenderer, TurboMediaPlayer, webAudioCanRead } from '../src';

const video: Asset = { id: 'v', type: 'video', name: 'clip', src: 'assets/clip.mp4' };

function projectWith(layer: (project: Project) => Layer): { project: Project; layer: Layer } {
  const project = createProject({ title: 'Lecture', width: 800, height: 600 });
  project.assets.push(video);
  const built = layer(project);
  project.sequences[0] = { ...project.sequences[0]!, duration: 10_000, layers: [built] };
  return { project, layer: built };
}
const videoLayer = (project: Project, patch: Partial<Layer> = {}): Layer => ({ ...createLayerForAsset(video, project.stage, { start: 0, end: 10_000 }), ...patch });

/** `AudioContext` factice : chaque nœud accepte `connect` et expose des paramètres `{ value }`. */
function installFakeAudioContext() {
  const param = () => ({ value: 0 });
  const audioNode = () =>
    new Proxy({} as Record<string | symbol, unknown>, {
      get: (target, key) => (key === 'connect' || key === 'disconnect' ? () => undefined : (target[key] ??= param())),
      set: (target, key, value) => ((target[key] = value), true),
    });
  const instances: { state: string; resume: ReturnType<typeof vi.fn> }[] = [];
  class FakeAudioContext {
    state = 'suspended';
    sampleRate = 44_100;
    destination = {};
    resume = vi.fn(async () => {
      this.state = 'running';
    });
    close = async () => undefined;
    constructor() {
      instances.push(this);
      return new Proxy(this, {
        get: (target, key) => {
          if (key in target) return target[key as keyof FakeAudioContext];
          if (key === 'createBuffer') return () => ({ getChannelData: () => new Float32Array(8) });
          if (typeof key === 'string' && key.startsWith('create')) return () => audioNode();
          return undefined;
        },
      });
    }
  }
  vi.stubGlobal('AudioContext', FakeAudioContext);
  return instances;
}

function setup(layer: (project: Project) => Layer) {
  const { project, layer: built } = projectWith(layer);
  const host = document.createElement('div');
  document.body.appendChild(host);
  const renderer = new SceneRenderer(host, { mode: 'player', resolveUrl: (a) => new URL(a.src, document.baseURI).href });
  renderer.setScene(project, project.sequences[0]!);
  const el = host.querySelector<HTMLElement>(`[data-layer-id="${built.id}"].tm-layer`)!;
  return { renderer, el, media: renderer.mediaElement(built.id) };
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

describe('needsWebAudio / webAudioCanRead', () => {
  it('Web Audio seulement pour les effets et le panoramique (le volume se règle nativement)', () => {
    expect(needsWebAudio(DEFAULT_AUDIO_EFFECTS, 0)).toBe(false);
    expect(needsWebAudio(DEFAULT_AUDIO_EFFECTS, -0.5)).toBe(true);
    expect(needsWebAudio({ ...DEFAULT_AUDIO_EFFECTS, reverb: { mix: 0.3, decay: 2 } }, 0)).toBe(true);
    expect(needsWebAudio({ ...DEFAULT_AUDIO_EFFECTS, eq: { low: 3, mid: 0, high: 0 } }, 0)).toBe(true);
  });

  it('Web Audio ne lit que les médias de même origine, blob: ou data: — jamais file:// ni une autre origine', () => {
    expect(webAudioCanRead('https://site.fr/a.mp3', 'https://site.fr')).toBe(true);
    expect(webAudioCanRead('blob:https://site.fr/123', 'https://site.fr')).toBe(true);
    expect(webAudioCanRead('data:audio/wav;base64,AAAA', 'null')).toBe(true);
    expect(webAudioCanRead('https://cdn.autre.fr/a.mp3', 'https://site.fr')).toBe(false);
    expect(webAudioCanRead('file:///C:/export/assets/a.mp3', 'null')).toBe(false);
  });
});

describe('SceneRenderer — son', () => {
  it('sans effet : aucun contexte Web Audio (le son sort directement de l’élément)', () => {
    const contexts = installFakeAudioContext();
    const { renderer, media } = setup((p) => videoLayer(p));
    renderer.render(100, true);
    expect(contexts).toHaveLength(0);
    expect(media!.muted).toBe(false);
  });

  it('avec effets et média de même origine : routé par Web Audio', () => {
    const contexts = installFakeAudioContext();
    const { renderer } = setup((p) => videoLayer(p, { audioEffects: { ...DEFAULT_AUDIO_EFFECTS, eq: { low: 4, mid: 0, high: 0 } } }));
    renderer.render(100, true);
    expect(contexts).toHaveLength(1);
  });

  it('avec effets mais média illisible par Web Audio (autre origine) : son natif conservé, signalé une fois', () => {
    const contexts = installFakeAudioContext();
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const { project } = projectWith((p) => videoLayer(p, { audioEffects: { ...DEFAULT_AUDIO_EFFECTS, reverb: { mix: 0.5, decay: 2 } } }));
    const host = document.createElement('div');
    const renderer = new SceneRenderer(host, { mode: 'player', resolveUrl: () => 'https://cdn.autre-origine.example/clip.mp4' });
    renderer.setScene(project, project.sequences[0]!);
    renderer.render(100, true);
    renderer.render(140, true);
    expect(contexts).toHaveLength(0);
    expect(info).toHaveBeenCalledTimes(1);
  });

  it('un geste de l’utilisateur relance le contexte audio suspendu', () => {
    const contexts = installFakeAudioContext();
    const { renderer } = setup((p) => videoLayer(p, { audioEffects: { ...DEFAULT_AUDIO_EFFECTS, eq: { low: 4, mid: 0, high: 0 } } }));
    renderer.render(100, true);
    document.dispatchEvent(new Event('pointerdown'));
    expect(contexts[0]!.resume).toHaveBeenCalled();
  });

  it('son refusé par l’autoplay : la vidéo joue muette au lieu de rester figée, le son revient au premier geste', async () => {
    vi.mocked(HTMLMediaElement.prototype.play).mockImplementation(function (this: HTMLMediaElement) {
      return this.muted ? Promise.resolve() : Promise.reject(new DOMException('geste requis', 'NotAllowedError'));
    });
    const { renderer, media } = setup((p) => videoLayer(p));
    renderer.render(100, true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(media!.muted).toBe(true);
    expect(HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(2); // refus avec son, puis relance muette
    renderer.render(140, true);
    expect(media!.muted).toBe(true); // reste muet tant qu'aucun geste
    document.dispatchEvent(new Event('pointerdown'));
    expect(media!.muted).toBe(false);
  });

  it('ne redemande pas play() à chaque image tant que la précédente n’a pas répondu', () => {
    vi.mocked(HTMLMediaElement.prototype.play).mockImplementation(() => new Promise(() => undefined));
    const { renderer } = setup((p) => videoLayer(p));
    renderer.render(100, true);
    renderer.render(116, true);
    renderer.render(132, true);
    expect(HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(1);
  });
});

describe('SceneRenderer — fluidité', () => {
  it('recalage d’un média en lecture : pas plus d’un par seconde (plus de boucle « figé puis saccadé »)', () => {
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const { renderer, media } = setup((p) => videoLayer(p));
    let current = 0;
    const seeks: number[] = [];
    Object.defineProperty(media!, 'currentTime', { get: () => current, set: (v: number) => (seeks.push(v), (current = 0)) });
    renderer.render(2000, true); // 2 s d'écart : recalage
    now += 300;
    renderer.render(2300, true); // toujours en retard, mais trop tôt pour recaler encore
    expect(seeks).toHaveLength(1);
    now += 1000;
    renderer.render(3300, true);
    expect(seeks).toHaveLength(2);
  });

  it('calque animé : promu en couche GPU pendant la lecture seulement ; calque fixe : jamais', () => {
    const project = createProject({ title: 'GPU', width: 800, height: 600 });
    const moving: Layer = {
      ...createTextLayer(project.stage, { start: 0, end: 4000 }),
      tracks: { x: [{ t: 0, v: 0, ease: 'linear' }, { t: 2000, v: 300, ease: 'linear' }] },
    };
    const still = createTextLayer(project.stage, { start: 0, end: 4000 });
    const sequence = { ...project.sequences[0]!, duration: 4000, layers: [moving, still] };
    const host = document.createElement('div');
    const renderer = new SceneRenderer(host, { mode: 'player', resolveUrl: () => '' });
    renderer.setScene(project, sequence);
    const el = (id: string) => host.querySelector<HTMLElement>(`[data-layer-id="${id}"].tm-layer`)!;
    renderer.render(500, true);
    expect(el(moving.id).style.willChange).toBe('transform, opacity');
    expect(el(still.id).style.willChange).toBe('');
    renderer.render(500, false);
    expect(el(moving.id).style.willChange).toBe('');
  });
});

describe('TurboMediaPlayer — horloge', () => {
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
      skip(ms: number) {
        now += ms;
      },
    };
  }

  function continuousPlayer() {
    const project = createProject({ title: 'Horloge', width: 800, height: 600 });
    project.sequences[0] = { ...project.sequences[0]!, duration: 60_000, layers: [createTextLayer(project.stage, { start: 0, end: 60_000 })] };
    return new TurboMediaPlayer(document.createElement('div'), project, { startOverlay: false, splashMinMs: 0, mode: 'continuous' });
  }

  it('une image lente (200 ms) fait avancer le temps de 200 ms, pas de 100 : pas de retard sur les médias', () => {
    const raf = installFakeRaf();
    const player = continuousPlayer();
    raf.advance(200);
    expect(player.state.time).toBe(200);
    raf.advance(1000);
    expect(player.state.time).toBe(200 + MAX_FRAME_STEP_MS);
  });

  it('retour sur un onglet masqué : repart de maintenant, sans sauter le temps passé ailleurs', () => {
    const raf = installFakeRaf();
    const player = continuousPlayer();
    raf.advance(16);
    raf.skip(30_000); // onglet masqué : aucune image
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
    raf.advance(16);
    expect(player.state.time).toBe(32);
  });
});
