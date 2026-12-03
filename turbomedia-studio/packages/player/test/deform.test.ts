import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addBone, addSoftDeformer, createLayerForAsset, createProject, enableDeform, enableRig, offsetVertices, removeDeform, setBonePose, updateSoftDeformer, type Layer, type Project } from '@turbomedia/core';
import { drawMeshCanvas2D, SceneRenderer, shelfLayout, triangleAffine, type DeformSurface } from '../src';

/** Contexte 2D factice (jsdom n'implémente pas le canevas) : compte les opérations de dessin. */
function fakeContext(canvas: HTMLCanvasElement) {
  const calls = { drawImage: 0, clip: 0, clearRect: 0 };
  const ctx = {
    canvas,
    imageSmoothingEnabled: true,
    imageSmoothingQuality: 'low',
    setTransform: () => undefined,
    clearRect: () => void calls.clearRect++,
    drawImage: () => void calls.drawImage++,
    save: () => undefined,
    restore: () => undefined,
    beginPath: () => undefined,
    moveTo: () => undefined,
    lineTo: () => undefined,
    closePath: () => undefined,
    clip: () => void calls.clip++,
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls };
}

describe('triangleAffine', () => {
  it('envoie chaque sommet source sur son sommet de destination', () => {
    const m = triangleAffine(0, 0, 10, 0, 0, 10, 5, 5, 25, 5, 5, 15)!;
    const apply = (x: number, y: number) => [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f];
    expect(apply(0, 0)).toEqual([5, 5]);
    expect(apply(10, 0)).toEqual([25, 5]);
    expect(apply(0, 10)).toEqual([5, 15]);
  });

  it('gère la rotation et le cisaillement', () => {
    const m = triangleAffine(0, 0, 1, 0, 0, 1, 0, 0, 0, 1, -1, 0)!; // rotation de 90°
    expect([m.a, m.b, m.c, m.d].map((v) => Math.round(v))).toEqual([0, 1, -1, 0]);
  });

  it('renvoie null pour un triangle source aplati', () => {
    expect(triangleAffine(0, 0, 1, 1, 2, 2, 0, 0, 1, 0, 0, 1)).toBeNull();
  });
});

describe('shelfLayout (lot de dessins WebGL dans le tampon partagé)', () => {
  it('range de gauche à droite, passe à la rangée suivante, sans chevauchement', () => {
    const { positions, passes } = shelfLayout([{ width: 60, height: 30 }, { width: 50, height: 40 }, { width: 70, height: 20 }], 120);
    expect(positions).toEqual([{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 0, y: 40 }]);
    expect(passes).toEqual([{ items: [0, 1, 2], width: 110, height: 60 }]);
  });

  it('ouvre une nouvelle passe quand le tampon est plein', () => {
    const { positions, passes } = shelfLayout([{ width: 100, height: 80 }, { width: 100, height: 80 }, { width: 10, height: 10 }], 100);
    expect(passes.map((p) => p.items)).toEqual([[0], [1, 2]]);
    expect(positions[1]).toEqual({ x: 0, y: 0 });
    expect(positions[2]).toEqual({ x: 0, y: 80 });
  });
});

describe('drawMeshCanvas2D', () => {
  it('dessine un triangle par clip, et ignore les triangles aplatis', () => {
    const canvas = document.createElement('canvas');
    const { ctx, calls } = fakeContext(canvas);
    const uvs = new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]);
    const positions = new Float32Array([0, 0, 100, 0, 0, 100, 100, 100]);
    drawMeshCanvas2D(ctx, { image: canvas, width: 50, height: 50 }, uvs, positions, new Uint16Array([0, 1, 3, 0, 3, 2]));
    expect(calls.clip).toBe(2);
    expect(calls.drawImage).toBe(2);
    const flat = new Float32Array([0, 0, 0, 0, 0, 0, 0, 0]);
    drawMeshCanvas2D(ctx, { image: canvas, width: 50, height: 50 }, uvs, flat, new Uint16Array([0, 1, 3]));
    expect(calls.drawImage).toBe(2);
  });
});

describe('SceneRenderer — images déformées', () => {
  const contexts: ReturnType<typeof fakeContext>[] = [];
  let project: Project;
  let base: Layer;

  beforeEach(() => {
    contexts.length = 0;
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement, kind: string) {
      if (kind !== '2d') return null; // pas de WebGL sous jsdom : repli Canvas 2D, comme sur un navigateur sans GPU
      const fake = fakeContext(this);
      contexts.push(fake);
      return fake.ctx;
    } as unknown as HTMLCanvasElement['getContext']);
    project = createProject({ title: 't', width: 800, height: 600 });
    const asset = { id: 'img', type: 'image' as const, name: 'perso', src: 'perso.png', width: 200, height: 400 };
    project.assets.push(asset);
    base = createLayerForAsset(asset, project.stage, { start: 0, end: 1000 });
  });

  afterEach(() => vi.restoreAllMocks());

  const mount = (layer: Layer) => {
    const host = document.createElement('div');
    const renderer = new SceneRenderer(host, { mode: 'player', resolveUrl: (a) => a.src });
    const sequence = { ...project.sequences[0]!, layers: [layer] };
    renderer.setScene(project, sequence);
    return { host, renderer, sequence };
  };

  /** Simule la fin du chargement de l'image source (jsdom ne décode pas les images). */
  const loadImage = (renderer: SceneRenderer, layerId: string, width = 200, height = 400) => {
    const surface = (renderer as unknown as { nodes: Map<string, { deform?: DeformSurface }> }).nodes.get(layerId)!.deform!;
    const img = (surface as unknown as { image: HTMLImageElement }).image;
    Object.defineProperty(img, 'naturalWidth', { value: width });
    Object.defineProperty(img, 'naturalHeight', { value: height });
    img.onload?.(new Event('load'));
  };

  it('sans déformation, le calque reste un <img> (rendu inchangé)', () => {
    const { host } = mount(base);
    expect(host.querySelector('img.tm-layer--image')).not.toBeNull();
    expect(host.querySelector('.tm-layer--deform')).toBeNull();
  });

  it('avec déformation, un canevas remplace l’image et suit le cycle de vie du calque', () => {
    const layer = enableDeform(base, 0.5);
    const { host, renderer, sequence } = mount(layer);
    const box = host.querySelector<HTMLElement>('.tm-layer--deform')!;
    expect(box).not.toBeNull();
    expect(box.dataset['layerId']).toBe(layer.id);
    expect(box.querySelector('canvas.tm-deform-canvas')).not.toBeNull();

    // Retirer la déformation : retour au <img>, canevas libéré.
    const canvas = box.querySelector('canvas')!;
    renderer.setScene(project, { ...sequence, layers: [removeDeform(layer)] });
    expect(host.querySelector('.tm-layer--deform')).toBeNull();
    expect(host.querySelector('img.tm-layer--image')).not.toBeNull();
    expect(canvas.width).toBe(0);
  });

  it('déformation neutre : image dessinée telle quelle, en un seul appel', () => {
    const layer = enableDeform(base, 0.5);
    const { renderer } = mount(layer);
    renderer.render(0, false);
    loadImage(renderer, layer.id);
    const stats = renderer.deformStats().get(layer.id)!;
    expect(stats.path).toBe('image');
    expect(contexts[0]!.calls.drawImage).toBe(1);
  });

  it('déformation active : rendu Canvas 2D en repli (pas de WebGL), un triangle par clip', () => {
    let layer = enableDeform(base, 0.5);
    layer = offsetVertices(layer, undefined, [0], 0.1, 0);
    const { renderer } = mount(layer);
    renderer.render(0, false);
    loadImage(renderer, layer.id);
    const stats = renderer.deformStats().get(layer.id)!;
    expect(stats.path).toBe('canvas2d');
    expect(stats.triangleCount).toBe(5 * 10 * 2);
    expect(contexts[0]!.calls.clip).toBe(stats.triangleCount);
  });

  it('ne redessine pas une image déformée immobile ; redessine quand la déformation change', () => {
    let layer = enableDeform(base, 0.5);
    const added = addSoftDeformer(layer, 0.5, 0.5);
    layer = updateSoftDeformer(added.layer, added.id!, { dx: 0.1 });
    const { renderer, sequence } = mount(layer);
    renderer.render(0, false);
    loadImage(renderer, layer.id);
    const calls = contexts[0]!.calls;
    const afterFirst = calls.drawImage;
    renderer.render(10, true);
    renderer.render(20, true);
    expect(calls.drawImage).toBe(afterFirst);

    const moved = updateSoftDeformer(layer, added.id!, { dx: 0.2 });
    renderer.setScene(project, { ...sequence, layers: [moved] });
    renderer.render(30, true);
    expect(calls.drawImage).toBeGreaterThan(afterFirst);
  });

  it('le canevas déborde du cadre quand la déformation tire l’image au-dehors', () => {
    let layer = enableDeform({ ...base, props: { ...base.props, x: 0, y: 0, width: 200, height: 400 } }, 0.5);
    layer = offsetVertices(layer, undefined, [0], -0.25, 0); // coin haut-gauche tiré de 50 px vers la gauche
    const { host, renderer } = mount(layer);
    renderer.render(0, false);
    loadImage(renderer, layer.id);
    const canvas = host.querySelector<HTMLCanvasElement>('canvas.tm-deform-canvas')!;
    expect(canvas.style.left).toBe('-50px');
    expect(canvas.style.width).toBe('250px');
  });

  it('image riggée : la pose du squelette déforme l’image ; la vue « au repos » de l’éditeur la montre telle quelle', () => {
    let layer = enableRig(base, 0.5);
    const torso = addBone(layer, { x: 0.25, y: 0.2 }, { x: 0.25, y: 0.5 });
    layer = addBone(torso.layer, { x: 0.25, y: 0.5 }, { x: 0.25, y: 0.9 }, torso.id).layer;
    const { renderer, sequence } = mount(layer);
    renderer.render(0, false);
    loadImage(renderer, layer.id);
    expect(renderer.deformStats().get(layer.id)!.path).toBe('image'); // squelette au repos : rien à déformer

    const legId = layer.deform!.skeleton!.bones[1]!.id;
    const posed = setBonePose(layer, legId, { rotation: 40 });
    renderer.setScene(project, { ...sequence, layers: [posed] });
    renderer.render(10, true);
    expect(renderer.deformStats().get(layer.id)!.path).toBe('canvas2d');

    renderer.setRestPoseLayer(layer.id);
    renderer.render(20, true);
    expect(renderer.deformStats().get(layer.id)!.path).toBe('image');
    renderer.setRestPoseLayer(null);
    renderer.render(30, true);
    expect(renderer.deformStats().get(layer.id)!.path).toBe('canvas2d');
  });

  it('en « couvrir », l’image déformée reste rognée à son cadre', () => {
    const layer = enableDeform({ ...base, fit: 'cover' }, 0.5);
    const { host } = mount(layer);
    expect(host.querySelector<HTMLElement>('.tm-layer--deform')!.style.overflow).toBe('hidden');
  });
});
