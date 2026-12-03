// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addIkChain, computeLayerStateInSequence, createLayerForAsset, createProject, enableGroupRig, groupLayers, updateGroup, type Group, type Layer } from '@turbomedia/core';
import { BindingSection } from '../src/editor/BindingSection';
import { groupSpace } from '../src/editor/rigGeometry';
import { RigOverlay } from '../src/editor/RigOverlay';
import { SessionProvider, selectSequence, type EditorSession } from '../src/state/context';
import { createTestSession } from './testSession';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('repère d’un groupe', () => {
  it('scène ↔ groupe : aller-retour exact, rotation et échelle du groupe comprises', () => {
    const space = groupSpace({ originX: 100, originY: 50 }, { x: 140, y: 70, width: 200, height: 100, rotation: 30, scale: 1.5 });
    const p = { x: 180, y: 90 };
    const back = space.toSkeleton(space.toStage(p));
    expect(back.x).toBeCloseTo(p.x, 9);
    expect(back.y).toBeCloseTo(p.y, 9);
    // Groupe au repos : le repère du groupe EST la scène.
    const rest = groupSpace({ originX: 100, originY: 50 }, { x: 100, y: 50, width: 200, height: 100, rotation: 0, scale: 1 });
    expect(rest.toStage(p)).toEqual(p);
  });
});

/** Torse (100,100 → 200×300) et bras (300,150 → 200×50) groupés ; le groupe est sélectionné, outil Squelette actif. */
describe('outil Squelette sur un groupe (cas multicouche)', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let session: EditorSession;
  let groupId: string;
  let armId: string;

  beforeEach(() => {
    Element.prototype.setPointerCapture ??= () => undefined;
    Element.prototype.hasPointerCapture ??= () => false;
    Element.prototype.releasePointerCapture ??= () => undefined;
    const project = createProject({ title: 'Pantin', width: 800, height: 600 });
    const a = { id: 'a', type: 'image' as const, name: 'torse', src: 't.png', width: 200, height: 300 };
    const b = { id: 'b', type: 'image' as const, name: 'bras', src: 'b.png', width: 200, height: 50 };
    project.assets.push(a, b);
    const torso: Layer = { ...createLayerForAsset(a, project.stage, { start: 0, end: 5000 }), name: 'Torse' };
    torso.props = { ...torso.props, x: 100, y: 100, width: 200, height: 300 };
    const arm: Layer = { ...createLayerForAsset(b, project.stage, { start: 0, end: 5000 }), name: 'Bras' };
    arm.props = { ...arm.props, x: 300, y: 150, width: 200, height: 50 };
    const grouped = groupLayers({ ...project.sequences[0]!, layers: [torso, arm] }, [torso.id, arm.id], 'Pantin');
    project.sequences[0] = updateGroup(grouped.sequence, grouped.group!.id, enableGroupRig);
    groupId = grouped.group!.id;
    armId = arm.id;
    session = createTestSession(project);
    session.store.selectGroup(groupId);
    session.rig.set({ active: true, mode: 'create' });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    render();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    session.clock.dispose();
  });

  function render() {
    act(() => {
      const sequence = selectSequence(session.store.getState());
      const group = sequence.groups[0]!;
      const arm = sequence.layers.find((l) => l.id === armId)!;
      root.render(
        <SessionProvider session={session}>
          <RigOverlay zoom={1} stageWidth={800} stageHeight={600} />
          <BindingSection layer={arm} group={group} />
        </SessionProvider>,
      );
    });
  }
  const group = (): Group => selectSequence(session.store.getState()).groups[0]!;
  const arm = (): Layer => selectSequence(session.store.getState()).layers.find((l) => l.id === armId)!;
  const drag = (from: [number, number], to: [number, number]) => {
    const svg = container.querySelector<SVGSVGElement>('svg.rig-overlay')!;
    const fire = (type: string, x: number, y: number) => act(() => void svg.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y })));
    fire('pointerdown', from[0], from[1]);
    fire('pointermove', (from[0] + to[0]) / 2, (from[1] + to[1]) / 2);
    fire('pointermove', to[0], to[1]);
    fire('pointerup', to[0], to[1]);
  };
  const buildSkeleton = () => {
    drag([200, 400], [200, 175]); // torse
    drag([200, 175], [300, 175]); // épaule, accrochée au bout du torse
    drag([300, 175], [500, 175]); // bras, accroché à l'épaule
  };

  it('les os se tracent dans le repère du groupe (pixels de scène)', () => {
    buildSkeleton();
    const bones = group().rig!.skeleton.bones;
    expect(bones).toHaveLength(3);
    expect(bones[0]).toMatchObject({ x: 200, y: 400, rotation: -90, length: 225 });
    expect(bones[2]!.parentId).toBe(bones[1]!.id);
  });

  it('rattacher le bras à son os (inspecteur), puis poser : le calque suit l’os', () => {
    buildSkeleton();
    render();
    act(() => [...container.querySelectorAll('button')].find((b) => b.textContent?.includes('os le plus proche'))!.click());
    const armBone = group().rig!.skeleton.bones[2]!.id;
    expect(arm().bind).toEqual({ bones: [armBone] });
    act(() => session.rig.set({ mode: 'pose' }));
    render();
    drag([500, 175], [300, 375]); // le bras passe à la verticale (+90° autour de l'épaule (300,175))
    const s = computeLayerStateInSequence(selectSequence(session.store.getState()), arm(), 0);
    expect(s.rotation).toBeCloseTo(90, 0);
    expect(s.x + s.width / 2).toBeCloseTo(300, 0);
    expect(s.y + s.height / 2).toBeCloseTo(275, 0);
  });

  it('une cible IK ◎ se déplace sur la scène et oriente les deux os de la chaîne', () => {
    buildSkeleton();
    const armBone = group().rig!.skeleton.bones[2]!.id;
    act(() => session.actions.updateGroupAnimation(groupId, (g) => addIkChain(g, armBone).layer));
    act(() => session.rig.set({ mode: 'pose' }));
    render();
    expect(container.querySelectorAll('.rig-overlay__ik')).toHaveLength(1);
    drag([500, 175], [400, 300]);
    expect(group().rig!.skeleton.ik![0]).toMatchObject({ x: 400, y: 300 });
  });

  it('Suppr en mode repos supprime l’os du groupe et détache les calques qui le suivaient', () => {
    buildSkeleton();
    render();
    act(() => [...container.querySelectorAll('button')].find((b) => b.textContent?.includes('os le plus proche'))!.click());
    act(() => session.rig.set({ mode: 'setup', selectedBoneId: group().rig!.skeleton.bones[2]!.id }));
    act(() => void document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true })));
    expect(group().rig!.skeleton.bones).toHaveLength(2);
    expect(arm().bind).toBeUndefined();
  });
});
