// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildMeshGeometry, createLayerForAsset, createProject, enableDeform, setMeshCull, type Layer } from '@turbomedia/core';
import { WarpOverlay } from '../src/editor/WarpOverlay';
import { meshToStage, nearestVertex, stageToMesh, usedVertices, verticesInBox, warpFrame } from '../src/editor/warpGeometry';
import { SessionProvider, selectLayer, type EditorSession } from '../src/state/context';
import { createTestSession } from './testSession';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('géométrie de l’outil de déformation', () => {
  const state = { x: 100, y: 50, width: 200, height: 100, rotation: 30, scale: 1.5 };

  it('scène ↔ maillage : aller-retour exact, rotation, échelle et ajustement compris', () => {
    for (const fit of ['fill', 'contain', 'cover'] as const) {
      const f = warpFrame(state, fit, 400, 400);
      for (const [nx, ny] of [[0, 0], [1, 1], [0.3, 0.8]] as const) {
        const back = stageToMesh(f, meshToStage(f, nx, ny));
        expect(back.x).toBeCloseTo(nx, 9);
        expect(back.y).toBeCloseTo(ny, 9);
      }
    }
  });

  it('le centre du contenu est au centre du calque, quel que soit l’ajustement', () => {
    const f = warpFrame(state, 'contain', 400, 400);
    const c = meshToStage(f, 0.5, 0.5);
    expect(c.x).toBeCloseTo(200);
    expect(c.y).toBeCloseTo(100);
  });

  it('saisie et sélection par rectangle', () => {
    const stage = new Float32Array([0, 0, 10, 0, 0, 10, 10, 10]);
    expect(nearestVertex(stage, { x: 9, y: 1 }, 3, [0, 1, 2, 3])).toBe(1);
    expect(nearestVertex(stage, { x: 5, y: 5 }, 3, [0, 1, 2, 3])).toBe(-1);
    expect(nearestVertex(stage, { x: 9, y: 1 }, 3, [0, 2, 3])).toBe(-1); // sommet 1 non candidat
    expect(verticesInBox(stage, { x: 12, y: -1 }, { x: 5, y: 11 }, [0, 1, 2, 3])).toEqual([1, 3]);
  });

  it('les sommets des cellules retirées ne sont pas proposés', () => {
    const g = buildMeshGeometry({ cols: 2, rows: 1, trim: true, cull: [0] });
    expect(usedVertices(g.indices)).toEqual([1, 2, 4, 5]);
  });
});


describe('WarpOverlay (montage réel, pointeur et clavier)', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let session: EditorSession;
  let layerId: string;

  beforeEach(() => {
    // jsdom n'implémente pas la capture du pointeur.
    Element.prototype.setPointerCapture ??= () => undefined;
    Element.prototype.hasPointerCapture ??= () => false;
    Element.prototype.releasePointerCapture ??= () => undefined;

    const project = createProject({ title: 'Warp', width: 800, height: 600 });
    const asset = { id: 'a', type: 'image' as const, name: 'perso', src: 'assets/a.png', width: 200, height: 200 };
    project.assets.push(asset);
    let layer: Layer = createLayerForAsset(asset, project.stage, { start: 0, end: 5000 });
    layer = { ...layer, props: { ...layer.props, x: 100, y: 100, width: 200, height: 200 } };
    layer = { ...enableDeform(layer, 1), deform: { mesh: { cols: 2, rows: 2, trim: false }, deformers: [] } };
    project.sequences[0]!.layers.push(layer);
    layerId = layer.id;

    session = createTestSession(project);
    const store = session.store;
    store.selectLayer(layerId);
    session.warp.set({ active: true });

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root.render(
        <SessionProvider session={session}>
          <WarpOverlay zoom={1} stageWidth={800} stageHeight={600} />
        </SessionProvider>,
      );
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    session.clock.dispose();
  });

  const svg = () => container.querySelector<SVGSVGElement>('svg.warp-overlay')!;
  const pointer = (type: string, x: number, y: number, init: MouseEventInit = {}) =>
    act(() => {
      svg().dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y, ...init }));
    });
  const key = (k: string) =>
    act(() => {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
    });
  const deform = () => selectLayer(session.store.getState())!.deform!;

  it('affiche le maillage et un point par sommet', () => {
    expect(svg()).not.toBeNull();
    expect(container.querySelectorAll('.warp-overlay__vertex')).toHaveLength(9);
  });

  it('glisser un sommet le déplace, en une seule étape d’annulation', () => {
    pointer('pointerdown', 100, 100); // coin haut-gauche du calque = sommet 0
    pointer('pointermove', 120, 110);
    pointer('pointermove', 140, 120);
    pointer('pointerup', 140, 120);
    expect(deform().offsets!.slice(0, 2)).toEqual([0.2, 0.1]); // 40 px / 200 px, 20 px / 200 px
    expect(session.warp.getSnapshot().selectedVertices).toEqual([0]);
    act(() => session.store.undo());
    expect(deform().offsets).toBeUndefined();
  });

  it('Suppr remet la sélection au repos et ne supprime jamais le calque', () => {
    pointer('pointerdown', 300, 300); // sommet 8
    pointer('pointermove', 310, 300);
    pointer('pointerup', 310, 300);
    expect(deform().offsets).toBeDefined();
    key('Delete');
    expect(deform().offsets).toBeUndefined();
    act(() => session.warp.clearSelection());
    key('Delete');
    expect(selectLayer(session.store.getState())?.id).toBe(layerId);
  });

  it('sélection par rectangle, puis flèche pour un déplacement fin', () => {
    pointer('pointerdown', 50, 50);
    pointer('pointermove', 210, 150);
    pointer('pointerup', 210, 150);
    expect([...session.warp.getSnapshot().selectedVertices].sort()).toEqual([0, 1]);
    key('ArrowRight');
    expect(deform().offsets!.slice(0, 4)).toEqual([0.005, 0, 0.005, 0]); // 1 px / 200 px
  });

  it('mode souple : glisser pose un point et tire la matière ; Échap désélectionne puis quitte', () => {
    act(() => session.warp.setMode('soft'));
    pointer('pointerdown', 200, 200); // centre de l'image
    pointer('pointermove', 220, 200);
    pointer('pointerup', 220, 200);
    const [point] = deform().deformers;
    expect(point).toMatchObject({ kind: 'soft', u: 0.5, v: 0.5, dx: 0.1, dy: 0 });
    expect(session.warp.getSnapshot().selectedDeformerId).toBe(point!.id);

    // Reprendre le point par sa poignée (position déplacée) et le tirer plus loin.
    pointer('pointerdown', 220, 200);
    pointer('pointermove', 240, 220);
    pointer('pointerup', 240, 220);
    expect(deform().deformers[0]).toMatchObject({ dx: 0.2, dy: 0.1 });

    key('Escape');
    expect(session.warp.getSnapshot()).toMatchObject({ active: true, selectedDeformerId: null });
    key('Escape');
    expect(session.warp.getSnapshot().active).toBe(false);
  });

  it('un simple clic dans le vide ne crée pas de point (ni d’étape d’annulation)', () => {
    act(() => session.warp.setMode('soft'));
    pointer('pointerdown', 200, 200);
    pointer('pointerup', 200, 200);
    expect(deform().deformers).toEqual([]);
    expect(session.store.getState().canUndo).toBe(false);
  });

  it('cache les sommets des zones transparentes retirées', () => {
    act(() => session.actions.updateLayer(layerId, (l) => setMeshCull(l, true, [0, 1, 2])));
    expect(container.querySelectorAll('.warp-overlay__vertex')).toHaveLength(4); // seule la cellule bas-droite reste
  });
});
