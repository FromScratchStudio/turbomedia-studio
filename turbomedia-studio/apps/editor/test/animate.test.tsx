// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addBone, boneChannel, createLayerForAsset, createProject, enableRig, findClip, sampleDeformAt, type Layer } from '@turbomedia/core';
import { BezierField, BEZIER_PRESETS } from '../src/components/BezierField';
import { AnimatedChannelField } from '../src/editor/AnimatedChannelField';
import { ClipSection } from '../src/editor/ClipSection';
import { effectiveDeform, setAnimatedValues } from '../src/editor/deformAnimation';
import { RigOverlay } from '../src/editor/RigOverlay';
import { SessionProvider, selectLayer, type EditorSession } from '../src/state/context';
import { createTestSession } from './testSession';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * Calque 200 × 200 en (100, 100), un os horizontal de (150, 200) à (250, 200) : glisser son extrémité
 * de (250, 200) à (150, 300) le fait pivoter de +90° autour de (150, 200)… mesuré depuis l'articulation.
 */
describe('animation des os dans l’éditeur (timeline et clips)', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let session: EditorSession;
  let layerId: string;
  let boneId: string;

  beforeEach(() => {
    Element.prototype.setPointerCapture ??= () => undefined;
    Element.prototype.hasPointerCapture ??= () => false;
    Element.prototype.releasePointerCapture ??= () => undefined;
    const project = createProject({ title: 'Anim', width: 800, height: 600 });
    const asset = { id: 'a', type: 'image' as const, name: 'perso', src: 'assets/a.png', width: 200, height: 200 };
    project.assets.push(asset);
    let layer: Layer = createLayerForAsset(asset, project.stage, { start: 0, end: 5000 });
    layer = enableRig({ ...layer, props: { ...layer.props, x: 100, y: 100, width: 200, height: 200 } }, 1);
    const bone = addBone(layer, { x: 0.25, y: 0.5 }, { x: 0.75, y: 0.5 });
    layer = bone.layer;
    boneId = bone.id!;
    project.sequences[0]!.layers.push(layer);
    layerId = layer.id;
    session = createTestSession(project);
    session.store.selectLayer(layerId);
    session.rig.set({ active: true, mode: 'pose' });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root.render(
        <SessionProvider session={session}>
          <RigOverlay zoom={1} stageWidth={800} stageHeight={600} />
          <AnimatedChannelField target={selectLayer(session.store.getState())!} rigRef={{ kind: "layer", id: layerId }} channel={boneChannel(boneId, 'rotation')} label="Rotation" />
          <ClipSectionLive />
        </SessionProvider>,
      );
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    session.clock.dispose();
  });

  /** La section des clips suit le calque courant (comme l'inspecteur). */
  function ClipSectionLive() {
    const layer = selectLayer(session.store.getState());
    return layer ? <ClipSection layer={layer} /> : null;
  }
  const rerender = () =>
    act(() => {
      root.render(
        <SessionProvider session={session}>
          <RigOverlay zoom={1} stageWidth={800} stageHeight={600} />
          <AnimatedChannelField target={selectLayer(session.store.getState())!} rigRef={{ kind: "layer", id: layerId }} channel={boneChannel(boneId, 'rotation')} label="Rotation" />
          <ClipSectionLive />
        </SessionProvider>,
      );
    });
  const layer = () => selectLayer(session.store.getState())!;
  const rot = () => boneChannel(boneId, 'rotation');
  const dragTip = (to: [number, number]) => {
    const svg = container.querySelector<SVGSVGElement>('svg.rig-overlay')!;
    const fire = (type: string, x: number, y: number) => act(() => void svg.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y })));
    fire('pointerdown', 250, 200);
    fire('pointermove', 240, 240);
    fire('pointermove', to[0], to[1]);
    fire('pointerup', to[0], to[1]);
  };
  const button = (label: string) => [...container.querySelectorAll('button')].find((b) => b.textContent?.includes(label) || b.getAttribute('aria-label')?.includes(label))!;

  it('test C dans l’éditeur : ◇ crée une clé, poser à un autre instant en crée une autre, l’animation interpole', () => {
    act(() => button('Ajouter une clé').click()); // clé à 0 s (0°)
    expect(layer().deform!.tracks![rot()]).toHaveLength(1);
    act(() => session.clock.seek(2000));
    rerender();
    dragTip([150, 300]); // +90° à 2 s
    const keys = layer().deform!.tracks![rot()]!;
    expect(keys.map((k) => k.t)).toEqual([0, 2000]);
    expect(keys[1]!.v).toBeCloseTo(90, 0);
    expect(layer().deform!.skeleton!.pose).toBeUndefined(); // la pose de base est intacte
    const mid = sampleDeformAt(layer().deform!, 1000).skeleton!.pose![boneId]!.rotation!;
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(90);
    // Le bouton reflète la clé à la tête de lecture.
    rerender();
    expect(button('Supprimer la clé').textContent).toBe('◆');
  });

  it('sans clé, poser change la pose de base (comportement de l’étape 3 conservé)', () => {
    dragTip([150, 300]);
    expect(layer().deform!.tracks).toBeUndefined();
    expect(layer().deform!.skeleton!.pose![boneId]!.rotation).toBeCloseTo(90, 0);
  });

  it('clip : ＋ Nouveau clip ouvre son édition ; poser crée des clés DANS le clip, pas sur la timeline', () => {
    act(() => button('Nouveau clip').click());
    const clipId = session.clipEdit.getSnapshot().clipId!;
    expect(clipId).toBeTruthy();
    act(() => session.clipEdit.set({ time: 500 }));
    rerender();
    dragTip([150, 300]);
    const clip = findClip(layer().deform, clipId)!;
    expect(clip.tracks[rot()]!.map((k) => k.t)).toEqual([500]);
    expect(layer().deform!.tracks).toBeUndefined();
    expect(layer().deform!.skeleton!.pose).toBeUndefined();
    // La scène montre le clip à son temps local ; en sortant de l'édition, elle revient à la timeline.
    expect(effectiveDeform(layer().deform!, 0, { clipId, time: 500 }).skeleton!.pose![boneId]!.rotation).toBeCloseTo(90, 0);
    act(() => button('Terminer l’édition').click());
    expect(session.clipEdit.getSnapshot().clipId).toBeNull();
  });

  it('clip de fond, durée, boucle : réglages enregistrés', () => {
    act(() => button('Nouveau clip').click());
    const clipId = session.clipEdit.getSnapshot().clipId!;
    rerender();
    const autoplay = [...container.querySelectorAll<HTMLInputElement>('input[type=checkbox]')].find((i) => i.parentElement?.textContent?.includes('Clip de fond'))!;
    act(() => autoplay.click());
    expect(layer().deform!.autoplayClipId).toBe(clipId);
    const loop = [...container.querySelectorAll<HTMLInputElement>('input[type=checkbox]')].find((i) => i.parentElement?.textContent?.includes('En boucle'))!;
    act(() => loop.click());
    expect(findClip(layer().deform, clipId)!.loop).toBe(false);
  });

  it('valeurs animées : routage timeline (canal animé → clé) / base', () => {
    act(() => setAnimatedValues(session, layerId, { [rot()]: 15 }));
    expect(layer().deform!.skeleton!.pose![boneId]!.rotation).toBe(15);
  });
});

describe('BezierField', () => {
  it('une courbe de départ remplace les quatre valeurs', () => {
    const container = document.createElement('div');
    const root = createRoot(container);
    const changes: unknown[] = [];
    act(() => root.render(<BezierField value={[0.1, 0.2, 0.3, 0.4]} onChange={(c) => changes.push(c)} />));
    const select = container.querySelector('select')!;
    expect(select.value).toBe(''); // « Personnalisée »
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, BEZIER_PRESETS[3]!.label);
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(changes).toEqual([BEZIER_PRESETS[3]!.curve]);
    expect(container.querySelector('.bezier-field__curve')!.getAttribute('d')).toMatch(/^M/);
    act(() => root.unmount());
  });
});
