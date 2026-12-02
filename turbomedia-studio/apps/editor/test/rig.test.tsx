// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { boneEnds, boneWorlds, createLayerForAsset, createProject, enableRig, influencesOf, type Layer, type Skeleton } from '@turbomedia/core';
import { RigOverlay } from '../src/editor/RigOverlay';
import { brushStrokes, groupSpace, hitBone, layerSpace, skeletonToStage, stageBones, stageToSkeleton, wrapAngle } from '../src/editor/rigGeometry';
import { warpFrame } from '../src/editor/warpGeometry';
import { SessionProvider, selectLayer, type EditorSession } from '../src/state/context';
import { createTestSession } from './testSession';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('géométrie de l’outil Squelette', () => {
  it('scène ↔ repère du squelette : aller-retour exact (rotation, échelle, image non carrée)', () => {
    const f = warpFrame({ x: 100, y: 50, width: 300, height: 150, rotation: 20, scale: 1.3 }, 'fill');
    const skeleton = { aspect: 2 };
    const p = { x: 1.2, y: 0.4 };
    const back = stageToSkeleton(f, skeleton, skeletonToStage(f, skeleton, p));
    expect(back.x).toBeCloseTo(p.x, 9);
    expect(back.y).toBeCloseTo(p.y, 9);
    // Unité = hauteur du contenu : (aspect, 1) est le coin bas-droit de l'image.
    const corner = skeletonToStage(warpFrame({ x: 0, y: 0, width: 300, height: 150, rotation: 0, scale: 1 }, 'fill'), skeleton, { x: 2, y: 1 });
    expect(corner.x).toBeCloseTo(300);
    expect(corner.y).toBeCloseTo(150);
  });

  it('saisie : les articulations d’abord (celles de l’os sélectionné en priorité), puis le corps de l’os', () => {
    const bones = [
      { id: 'a', index: 0, head: { x: 0, y: 0 }, tail: { x: 100, y: 0 }, angle: 0 },
      { id: 'b', index: 1, head: { x: 100, y: 0 }, tail: { x: 100, y: 100 }, angle: 90 },
    ];
    expect(hitBone(bones, { x: 101, y: 1 }, 5, null)).toEqual({ id: 'a', part: 'tail' });
    expect(hitBone(bones, { x: 101, y: 1 }, 5, 'b')).toEqual({ id: 'b', part: 'head' });
    expect(hitBone(bones, { x: 50, y: 3 }, 5, null)).toEqual({ id: 'a', part: 'body' });
    expect(hitBone(bones, { x: 50, y: 30 }, 5, null)).toBeNull();
  });

  it('pinceau : intensité décroissante du centre vers le bord', () => {
    const stage = new Float32Array([0, 0, 5, 0, 20, 0]);
    const strokes = brushStrokes(stage, { x: 0, y: 0 }, 10, 0.5, [0, 1, 2]);
    expect(strokes.map(([v]) => v)).toEqual([0, 1]);
    expect(strokes[0]![1]).toBe(0.5);
    expect(strokes[1]![1]).toBeLessThan(0.5);
  });

  it('écart d’angle continu au passage de ±180°', () => {
    expect(wrapAngle(350)).toBe(-10);
    expect(wrapAngle(-190)).toBe(170);
  });
});


/**
 * Calque image 200 × 200 en (100, 100) : un pixel de scène = 1/200 d'unité du squelette.
 * Point de scène (x, y) ↔ repère du squelette ((x − 100) / 200, (y − 100) / 200).
 */
describe('RigOverlay (montage réel, pointeur et clavier)', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let session: EditorSession;
  let layerId: string;

  beforeEach(() => {
    Element.prototype.setPointerCapture ??= () => undefined;
    Element.prototype.hasPointerCapture ??= () => false;
    Element.prototype.releasePointerCapture ??= () => undefined;

    const project = createProject({ title: 'Rig', width: 800, height: 600 });
    const asset = { id: 'a', type: 'image' as const, name: 'perso', src: 'assets/a.png', width: 200, height: 200 };
    project.assets.push(asset);
    let layer: Layer = createLayerForAsset(asset, project.stage, { start: 0, end: 5000 });
    layer = enableRig({ ...layer, props: { ...layer.props, x: 100, y: 100, width: 200, height: 200 } }, 1);
    project.sequences[0]!.layers.push(layer);
    layerId = layer.id;

    session = createTestSession(project);
    const store = session.store;
    store.selectLayer(layerId);
    session.rig.set({ active: true, mode: 'create' });

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root.render(
        <SessionProvider session={session}>
          <RigOverlay zoom={1} stageWidth={800} stageHeight={600} />
        </SessionProvider>,
      );
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    session.clock.dispose();
  });

  const svg = () => container.querySelector<SVGSVGElement>('svg.rig-overlay')!;
  const pointer = (type: string, x: number, y: number, init: MouseEventInit = {}) =>
    act(() => {
      svg().dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y, ...init }));
    });
  const drag = (from: [number, number], to: [number, number], init: MouseEventInit = {}) => {
    pointer('pointerdown', from[0], from[1], init);
    pointer('pointermove', (from[0] + to[0]) / 2, (from[1] + to[1]) / 2, init);
    pointer('pointermove', to[0], to[1], init);
    pointer('pointerup', to[0], to[1], init);
  };
  const key = (k: string, init: KeyboardEventInit = {}) =>
    act(() => {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, ...init }));
    });
  const skeleton = (): Skeleton => selectLayer(session.store.getState())!.deform!.skeleton!;
  const ends = (s: Skeleton, i: number, posed = false) => boneEnds(boneWorlds(s, posed)[i]!, s.bones[i]!.length);

  /** Torse (200,140)→(200,200), bras accroché à l'extrémité du torse : (200,200)→(260,200). */
  const buildArm = () => {
    drag([200, 140], [200, 200]);
    drag([200, 200], [260, 200]);
  };

  it('créer : glisser trace un os ; partir de son extrémité y accroche le suivant', () => {
    buildArm();
    const s = skeleton();
    expect(s.bones).toHaveLength(2);
    expect(s.bones[1]!.parentId).toBe(s.bones[0]!.id);
    const arm = ends(s, 1);
    expect(arm.head.x).toBeCloseTo(0.5);
    expect(arm.head.y).toBeCloseTo(0.5);
    expect(arm.tail.x).toBeCloseTo(0.8);
    expect(session.rig.getSnapshot().selectedBoneId).toBe(s.bones[1]!.id);
    expect(container.querySelectorAll('.rig-overlay__bone')).toHaveLength(2);
    // Un simple clic dans le vide ne crée rien.
    pointer('pointerdown', 120, 280);
    pointer('pointerup', 120, 280);
    expect(skeleton().bones).toHaveLength(2);
  });

  it('poser : glisser l’extrémité fait pivoter l’os autour de son articulation ; annuler en une étape', () => {
    buildArm();
    act(() => session.rig.set({ mode: 'pose' }));
    drag([260, 200], [200, 260]); // le bras passe de l'horizontale à la verticale (vers le bas)
    const s = skeleton();
    const armId = s.bones[1]!.id;
    expect(s.pose?.[armId]?.rotation).toBeCloseTo(90, 0); // vu de l'articulation (200,200) : (60,0) → (0,60) = +90°
    const posed = ends(s, 1, true);
    expect(Math.atan2(posed.tail.y - posed.head.y, posed.tail.x - posed.head.x) * (180 / Math.PI)).toBeCloseTo(90, 0);
    expect(s.bones[1]!.rotation).toBe(skeleton().bones[1]!.rotation); // la pose de repos n'a pas bougé
    act(() => session.store.undo());
    expect(skeleton().pose).toBeUndefined();
  });

  it('poser au clavier, Suppr remet l’os au repos sans jamais supprimer le calque', () => {
    buildArm();
    act(() => session.rig.set({ mode: 'pose' }));
    const armId = skeleton().bones[1]!.id;
    key('ArrowRight', { shiftKey: true });
    key('ArrowLeft');
    expect(skeleton().pose?.[armId]?.rotation).toBe(9);
    key('Delete');
    expect(skeleton().pose).toBeUndefined();
    expect(skeleton().bones).toHaveLength(2);
    expect(selectLayer(session.store.getState())?.id).toBe(layerId);
  });

  it('ajuster le repos : déplacer l’articulation commune (épaule) garde la main en place', () => {
    buildArm();
    act(() => session.rig.set({ mode: 'setup' }));
    drag([200, 200], [200, 220]);
    const s = skeleton();
    expect(ends(s, 0).tail.y).toBeCloseTo(0.6);
    expect(ends(s, 1).head.y).toBeCloseTo(0.6);
    expect(ends(s, 1).tail.x).toBeCloseTo(0.8);
    expect(ends(s, 1).tail.y).toBeCloseTo(0.5);
  });

  it('poids : peindre renforce l’os choisi (Alt : diminue), en une étape d’annulation', () => {
    buildArm();
    act(() => session.rig.set({ mode: 'weights', brushRadius: 30, brushStrength: 1 }));
    const torsoId = skeleton().bones[0]!.id;
    expect(container.querySelectorAll('.rig-overlay__heat').length).toBeGreaterThan(0);
    // Sommet de la grille par défaut (10 × 10) le plus proche de (280, 200) : colonne 9, ligne 5 → index 64 ; dominé par le bras.
    const vertex = 5 * 11 + 9;
    pointer('pointerdown', 200, 140); // articulation du torse : le choisit (pas de peinture)
    pointer('pointerup', 200, 140);
    expect(session.rig.getSnapshot().selectedBoneId).toBe(torsoId);
    drag([280, 200], [281, 201]);
    const painted = influencesOf(skeleton().skin!, vertex);
    expect(painted.find((i) => i.bone === 0)!.weight).toBeGreaterThan(0.9);
    drag([280, 200], [281, 201], { altKey: true });
    expect(influencesOf(skeleton().skin!, vertex).find((i) => i.bone === 0)?.weight ?? 0).toBeLessThan(0.5);
    act(() => session.store.undo());
    act(() => session.store.undo());
    expect(skeleton().skin).toBeUndefined();
  });

  it('Suppr supprime l’os sélectionné (pas le calque) ; Échap désélectionne puis quitte l’outil', () => {
    buildArm();
    key('Delete');
    expect(skeleton().bones).toHaveLength(1);
    expect(session.rig.getSnapshot().selectedBoneId).toBe(skeleton().bones[0]!.id); // sélection remontée au parent
    key('Escape');
    expect(session.rig.getSnapshot().selectedBoneId).toBeNull();
    key('Escape');
    expect(session.rig.getSnapshot().active).toBe(false);
    expect(container.querySelector('svg.rig-overlay')).toBeNull();
    expect(selectLayer(session.store.getState())?.id).toBe(layerId);
  });

  it('les os sont dessinés en pose courante en mode « poser », au repos sinon', () => {
    buildArm();
    act(() => session.rig.set({ mode: 'pose' }));
    drag([260, 200], [200, 260]);
    const s = skeleton();
    const f = warpFrame({ x: 100, y: 100, width: 200, height: 200, rotation: 0, scale: 1 }, 'fill');
    expect(stageBones(layerSpace(f, s), s, true)[1]!.tail.y).toBeCloseTo(260, 0);
    expect(stageBones(layerSpace(f, s), s, false)[1]!.tail.y).toBeCloseTo(200, 0);
  });
});
