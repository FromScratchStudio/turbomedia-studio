// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { addBone, createLayerForAsset, createProject, enableDeform, enableGroupRig, groupLayers, setBonePose, setLayerBinding, updateGroup, type Sequence } from '@turbomedia/core';
import { SceneRenderer, type DeformSurface } from '../src';

/** Contexte 2D factice (jsdom n'implémente pas le canevas). */
function stubCanvas() {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement, kind: string) {
    if (kind !== '2d') return null;
    const noop = () => undefined;
    return { canvas: this, setTransform: noop, clearRect: noop, drawImage: noop, save: noop, restore: noop, beginPath: noop, moveTo: noop, lineTo: noop, closePath: noop, clip: noop } as unknown as CanvasRenderingContext2D;
  } as unknown as HTMLCanvasElement['getContext']);
}

/** Torse et bras dans un groupe riggé ; le bras (image avec maillage) est rattaché à `armBones`. */
function scene(armBones: 'arm' | 'both') {
  const project = createProject({ title: 'Pantin', width: 800, height: 600 });
  const a = { id: 'a', type: 'image' as const, name: 'torse', src: 't.png', width: 200, height: 300 };
  const b = { id: 'b', type: 'image' as const, name: 'bras', src: 'b.png', width: 200, height: 50 };
  project.assets.push(a, b);
  const torso = { ...createLayerForAsset(a, project.stage, { start: 0, end: 5000 }), props: { ...createLayerForAsset(a, project.stage, { start: 0, end: 5000 }).props, x: 100, y: 100, width: 200, height: 300 } };
  let arm = createLayerForAsset(b, project.stage, { start: 0, end: 5000 });
  arm = enableDeform({ ...arm, props: { ...arm.props, x: 300, y: 150, width: 200, height: 50 } }, 4);
  let sequence: Sequence = { ...project.sequences[0]!, layers: [torso, arm] };
  const grouped = groupLayers(sequence, [torso.id, arm.id]);
  sequence = grouped.sequence;
  const t = addBone(enableGroupRig(grouped.group!), { x: 200, y: 400 }, { x: 200, y: 150 });
  const r = addBone(t.layer, { x: 300, y: 175 }, { x: 500, y: 175 }, t.id);
  const posed = setBonePose(r.layer, r.id!, { rotation: 90 });
  sequence = updateGroup(sequence, grouped.group!.id, () => posed);
  sequence = { ...sequence, layers: sequence.layers.map((l) => (l.id === arm.id ? setLayerBinding(l, armBones === 'arm' ? [r.id!] : [t.id!, r.id!]) : l)) };
  return { project, sequence, armId: arm.id, groupId: posed.id };
}

describe('rendu : squelette d’un groupe de calques', () => {
  afterEach(() => vi.restoreAllMocks());

  it('une pièce rattachée à un os reçoit la rotation de l’os (transformation CSS) ; la vue « au repos » de l’éditeur l’annule', () => {
    stubCanvas();
    const { project, sequence, armId, groupId } = scene('arm');
    const host = document.createElement('div');
    const renderer = new SceneRenderer(host, { mode: 'editor', resolveUrl: (x) => x.src });
    renderer.setScene(project, sequence);
    renderer.render(0, false);
    const el = host.querySelector<HTMLElement>(`[data-layer-id="${armId}"]`)!;
    expect(el.style.transform).toContain('rotate(90deg)');
    renderer.setRestPoseGroup(groupId);
    renderer.render(0, false);
    expect(el.style.transform).toContain('rotate(0deg)');
  });

  it('une image rattachée à deux os se plie (maillage déformé), au lieu de tourner en bloc', () => {
    stubCanvas();
    const { project, sequence, armId } = scene('both');
    const host = document.createElement('div');
    const renderer = new SceneRenderer(host, { mode: 'player', resolveUrl: (x) => x.src });
    renderer.setScene(project, sequence);
    renderer.render(0, false);
    const surface = (renderer as unknown as { nodes: Map<string, { deform?: DeformSurface }> }).nodes.get(armId)!.deform!;
    const img = (surface as unknown as { image: HTMLImageElement }).image;
    Object.defineProperty(img, 'naturalWidth', { value: 200 });
    Object.defineProperty(img, 'naturalHeight', { value: 50 });
    img.onload?.(new Event('load'));
    expect(host.querySelector<HTMLElement>(`[data-layer-id="${armId}"]`)!.style.transform).toContain('rotate(0deg)');
    expect(renderer.deformStats().get(armId)!.path).toBe('canvas2d');
  });
});
