// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  addBone,
  addClip,
  addMarker,
  boneChannel,
  createLayerForAsset,
  createProject,
  enableRig,
  setAutoplayClip,
  setClipValues,
  updateClip,
  type Layer,
  type Project,
} from '@turbomedia/core';
import { SceneRenderer, TurboMediaPlayer, type DeformSurface, type PlayerState } from '../src';

/** rAF piloté à la main (comme player.test.ts) : `advance(ms)` exécute une image après `ms` millisecondes. */
function installFakeRaf() {
  let now = 0;
  let queue = new Map<number, FrameRequestCallback>();
  let nextId = 1;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    queue.set(nextId, cb);
    return nextId++;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => queue.delete(id));
  return {
    advance(ms: number) {
      now += ms;
      const callbacks = [...queue.values()];
      queue = new Map();
      for (const cb of callbacks) cb(now);
    },
    get pending() {
      return queue.size;
    },
  };
}

/** Contexte 2D factice (jsdom n'implémente pas le canevas) qui compte les dessins. */
function stubCanvas() {
  const counter = { draws: 0 };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement, kind: string) {
    if (kind !== '2d') return null;
    const noop = () => undefined;
    return {
      canvas: this,
      setTransform: noop,
      clearRect: noop,
      drawImage: () => void counter.draws++,
      save: noop,
      restore: noop,
      beginPath: noop,
      moveTo: noop,
      lineTo: noop,
      closePath: noop,
      clip: noop,
    } as unknown as CanvasRenderingContext2D;
  } as unknown as HTMLCanvasElement['getContext']);
  return counter;
}

/** Simule le décodage de l'image source d'une surface déformée (jsdom ne décode pas les images). */
function loadImage(renderer: SceneRenderer, layerId: string) {
  const surface = (renderer as unknown as { nodes: Map<string, { deform?: DeformSurface }> }).nodes.get(layerId)!.deform!;
  const img = (surface as unknown as { image: HTMLImageElement }).image;
  Object.defineProperty(img, 'naturalWidth', { value: 200 });
  Object.defineProperty(img, 'naturalHeight', { value: 200 });
  img.onload?.(new Event('load'));
}

/** Image riggée (un os) avec un clip de fond « Respiration » (boucle 1 s) et un clip « Salut » (600 ms, non bouclé) ; arrêt à 500 ms. */
function buildProject(): { project: Project; layer: Layer } {
  const project = createProject({ title: 'Clips', width: 800, height: 600 });
  const asset = { id: 'img', type: 'image' as const, name: 'perso', src: 'perso.png', width: 200, height: 200 };
  project.assets.push(asset);
  let layer = enableRig(createLayerForAsset(asset, project.stage, { start: 0, end: 3000 }), 1);
  const bone = addBone(layer, { x: 0.5, y: 0.9 }, { x: 0.5, y: 0.4 });
  const rot = boneChannel(bone.id!, 'rotation');
  const breathe = addClip(bone.layer, 'Respiration');
  layer = setClipValues(breathe.layer, breathe.id!, { [rot]: 0 }, 0);
  layer = setClipValues(layer, breathe.id!, { [rot]: 10 }, 500);
  layer = setClipValues(updateClip(layer, breathe.id!, { duration: 1000 }), breathe.id!, { [rot]: 0 }, 1000);
  layer = setAutoplayClip(layer, breathe.id);
  const wave = addClip(layer, 'Salut');
  layer = setClipValues(updateClip(wave.layer, wave.id!, { duration: 600, loop: false, blendIn: 0 }), wave.id!, { [rot]: 45 }, 300);
  const sequence = project.sequences[0]!;
  sequence.duration = 3000;
  sequence.layers.push(layer);
  project.sequences[0] = addMarker(sequence, 500).sequence;
  return { project, layer };
}

describe('clips dans le lecteur (horloge de fond)', () => {
  let raf: ReturnType<typeof installFakeRaf>;
  let counter: ReturnType<typeof stubCanvas>;
  let host: HTMLDivElement;

  beforeEach(() => {
    raf = installFakeRaf();
    counter = stubCanvas();
    host = document.createElement('div');
    document.body.appendChild(host);
  });

  afterEach(() => {
    host.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const start = () => {
    const { project, layer } = buildProject();
    const player = new TurboMediaPlayer(host, project, { startOverlay: false, controls: false, preload: false });
    const renderer = (player as unknown as { renderer: SceneRenderer }).renderer;
    loadImage(renderer, layer.id);
    return { player, renderer, layer };
  };
  const rotation = (renderer: SceneRenderer, layerId: string) => {
    const deform = (renderer as unknown as { nodes: Map<string, { deformCache?: { result: Layer['deform'] } }> }).nodes.get(layerId)!.deformCache!.result!;
    return deform.skeleton!.pose?.[deform.skeleton!.bones[0]!.id]?.rotation ?? 0;
  };

  it('le clip de fond tourne pendant que la séquence attend un clic au point d’arrêt', () => {
    const { player, renderer, layer } = start();
    for (let i = 0; i < 40; i++) raf.advance(16); // la séquence avance jusqu'à l'arrêt (500 ms) et s'y arrête
    expect(player.state.playing).toBe(false);
    expect(player.state.time).toBe(500);
    expect(player.clipState(layer.id)).toEqual({ clip: 'Respiration', paused: false });
    const drawsAtStop = counter.draws;
    const r1 = rotation(renderer, layer.id);
    raf.advance(16);
    raf.advance(16);
    raf.advance(200);
    expect(counter.draws).toBeGreaterThan(drawsAtStop); // l'image est redessinée…
    expect(rotation(renderer, layer.id)).not.toBe(r1); // …avec une pose qui évolue
    expect(player.state.time).toBe(500); // sans que la séquence n'avance
    player.destroy();
  });

  it('un clip déclenché se joue, signale sa fin, puis la boucle de fond reprend', () => {
    const { player, renderer, layer } = start();
    for (let i = 0; i < 40; i++) raf.advance(16);
    const ended: PlayerState['clip'][] = [];
    player.on('clipend', (s) => ended.push(s.clip));
    expect(player.playClip(layer.id, 'Salut')).toBe(true);
    expect(player.playClip(layer.id, 'Inconnu')).toBe(false);
    for (let i = 0; i < 15; i++) raf.advance(20);
    expect(rotation(renderer, layer.id)).toBeCloseTo(45, 0);
    expect(player.clipState(layer.id).clip).toBe('Salut');
    for (let i = 0; i < 20; i++) raf.advance(20); // un pas d'horloge est borné à 100 ms : on avance par petites images
    expect(ended).toEqual([{ layerId: layer.id, clipId: expect.any(String), name: 'Salut' }]);
    expect(player.clipState(layer.id).clip).toBe('Respiration');
    player.destroy();
  });

  it('pause : plus aucune image ni calcul ; reprise ; vitesse', () => {
    const { player, renderer, layer } = start();
    for (let i = 0; i < 40; i++) raf.advance(16);
    player.pauseClips();
    raf.advance(16); // la dernière image demandée s'exécute, puis l'horloge s'arrête
    expect(raf.pending).toBe(0);
    const draws = counter.draws;
    const r = rotation(renderer, layer.id);
    raf.advance(500);
    expect(counter.draws).toBe(draws);
    player.resumeClips();
    expect(raf.pending).toBe(1);
    player.setClipSpeed(layer.id, 2);
    raf.advance(16);
    raf.advance(100);
    expect(rotation(renderer, layer.id)).not.toBe(r);
    player.destroy();
  });

  it('hors de l’écran, l’horloge de fond s’arrête ; elle repart quand le lecteur redevient visible', () => {
    let notify: (entries: { isIntersecting: boolean }[]) => void = () => undefined;
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(cb: typeof notify) {
          notify = cb;
        }
        observe() {}
        disconnect() {}
      },
    );
    const { player } = start();
    for (let i = 0; i < 40; i++) raf.advance(16);
    expect(raf.pending).toBe(1);
    notify([{ isIntersecting: false }]);
    raf.advance(16);
    expect(raf.pending).toBe(0);
    notify([{ isIntersecting: true }]);
    expect(raf.pending).toBe(1);
    player.destroy();
  });

  it('dans l’éditeur, les clips ne jouent pas seuls ; l’aperçu d’un clip montre son temps local', () => {
    const { project, layer } = buildProject();
    const editorHost = document.createElement('div');
    const renderer = new SceneRenderer(editorHost, { mode: 'editor', resolveUrl: (a) => a.src });
    renderer.setScene(project, project.sequences[0]!);
    expect(renderer.clipMixer(layer.id)).toBeUndefined();
    renderer.render(0, false);
    loadImage(renderer, layer.id);
    expect(rotation(renderer, layer.id)).toBe(0);
    renderer.setClipPreview({ layerId: layer.id, clipId: layer.deform!.autoplayClipId!, time: 500 });
    renderer.render(0, false);
    expect(rotation(renderer, layer.id)).toBe(10);
  });
});
