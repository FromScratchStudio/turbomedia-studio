import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import {
  addSoftDeformer,
  buildMeshGeometry,
  computeLayerStateInSequence,
  evaluateDeform,
  findAsset,
  offsetVertices,
  removeDeformer,
  resetVertices,
  softChannel,
  updateSoftDeformer,
  type Layer,
  type LayerDeform,
  type Project,
  type Sequence,
  type SoftDeformer,
} from '@turbomedia/core';
import { startDrag } from '../components/drag';
import { notify } from '../components/notify';
import { selectLayer, selectSequence, useClipEdit, useClock, useEditor, useSession, useWarpTool } from '../state/context';
import { effectiveDeform, setAnimatedValues } from './deformAnimation';
import {
  frameAspect,
  meshToStage,
  nearestVertex,
  positionsToStage,
  stageToMesh,
  usedVertices,
  verticesInBox,
  warpFrame,
  type Point,
  type WarpFrame,
} from './warpGeometry';

/** Rayon de saisie d'un sommet ou d'un point souple, en pixels d'écran (plus large au doigt). */
export const GRAB_RADIUS_PX = 9;
export const TOUCH_GRAB_RADIUS_PX = 18;

/** Repère de l'outil pour ce calque à l'instant `t` (position réelle à l'écran, groupe compris). */
export function frameFor(project: Project, sequence: Sequence, layer: Layer, t: number): WarpFrame {
  const asset = findAsset(project, layer.assetId);
  return warpFrame(computeLayerStateInSequence(sequence, layer, t), layer.fit, asset?.width, asset?.height);
}

export function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
}

/**
 * Outil de déformation sur la scène : affiche le maillage de l'image sélectionnée et permet de le
 * manipuler à la souris, au stylet ou au doigt.
 *  - Direct : clic sur un sommet (Maj+clic pour ajouter/retirer à la sélection), glisser pour déplacer
 *    la sélection ; glisser dans le vide pour sélectionner par rectangle ; flèches pour déplacer
 *    finement (Maj ×10) ; Suppr pour remettre la sélection au repos.
 *  - Souple : glisser n'importe où sur l'image pose un point de contrôle et le tire ; glisser un point
 *    existant le déplace ; Alt+clic ou Suppr le retire.
 * Échap vide la sélection, puis quitte l'outil. Tant que l'outil est actif, il capte les clics sur la
 * scène (comme les autres outils de tracé) et Suppr ne supprime jamais le calque.
 */
export function WarpOverlay({ zoom, stageWidth, stageHeight }: { zoom: number; stageWidth: number; stageHeight: number }) {
  const tool = useWarpTool();
  const layer = useEditor(selectLayer);
  if (!tool.active || !layer?.deform || layer.kind !== 'image') return null;
  return <WarpEditor layer={layer} deform={layer.deform} zoom={zoom} stageWidth={stageWidth} stageHeight={stageHeight} />;
}

function WarpEditor({ layer, deform, zoom, stageWidth, stageHeight }: { layer: Layer; deform: LayerDeform; zoom: number; stageWidth: number; stageHeight: number }) {
  const session = useSession();
  const { store, actions, warp, clock } = session;
  const tool = useWarpTool();
  const clipEdit = useClipEdit();
  const project = useEditor((s) => s.project);
  const sequence = useEditor(selectSequence);
  const { time } = useClock();
  const svgRef = useRef<SVGSVGElement>(null);
  const [box, setBox] = useState<{ a: Point; b: Point } | null>(null);

  const frame = frameFor(project, sequence, layer, time);
  const aspect = frameAspect(frame);
  const geometry = useMemo(() => buildMeshGeometry(deform.mesh), [deform.mesh]);
  const used = useMemo(() => usedVertices(geometry.indices), [geometry]);
  // Points souples à leur valeur animée (tête de lecture, ou clip en cours d'édition) ; le warp se règle au repos du squelette.
  const editing = clipEdit.layerId === layer.id && clipEdit.clipId ? { clipId: clipEdit.clipId, time: clipEdit.time } : null;
  const shown = useMemo(() => effectiveDeform(deform, time, editing), [deform, time, editing?.clipId, editing?.time]); // eslint-disable-line react-hooks/exhaustive-deps
  const positions = useMemo(() => evaluateDeform(shown, geometry, aspect, undefined, { pose: false }), [shown, geometry, aspect]);
  const stagePts = positionsToStage(frame, positions);

  /** Arêtes de la grille (sans les diagonales des triangles, pour une lecture claire), en un seul chemin SVG. */
  const edgesPath = useMemo(() => {
    const seen = new Set<string>();
    const parts: string[] = [];
    const idx = geometry.indices;
    const add = (i: number, j: number) => {
      const key = i < j ? `${i}-${j}` : `${j}-${i}`;
      if (seen.has(key)) return;
      seen.add(key);
      parts.push(`M${stagePts[i * 2]!.toFixed(1)} ${stagePts[i * 2 + 1]!.toFixed(1)}L${stagePts[j * 2]!.toFixed(1)} ${stagePts[j * 2 + 1]!.toFixed(1)}`);
    };
    // Chaque cellule = 6 index : (a, b, e) puis (a, e, d) — voir `buildMeshGeometry`.
    for (let k = 0; k < idx.length; k += 6) {
      add(idx[k]!, idx[k + 1]!);
      add(idx[k + 1]!, idx[k + 2]!);
      add(idx[k + 4]!, idx[k + 5]!);
      add(idx[k + 5]!, idx[k + 3]!);
    }
    return parts.join('');
  }, [geometry, stagePts]);

  const selected = useMemo(() => new Set(tool.selectedVertices.filter((i) => i < geometry.vertexCount)), [tool.selectedVertices, geometry.vertexCount]);

  // Clavier : capté AVANT les raccourcis globaux (phase de capture) pour que Suppr/Échap/flèches agissent sur la déformation, pas sur le calque.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || isTyping(e.target) || document.querySelector('.dialog-backdrop')) return;
      const current = selectLayer(store.getState());
      if (!current?.deform) return;
      const t = warp.getSnapshot();
      let handled = true;
      if (e.key === 'Escape') {
        if (t.selectedVertices.length > 0 || t.selectedDeformerId) warp.clearSelection();
        else warp.deactivate();
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        // Toujours capté (même sans sélection, même verrouillé) : Suppr ne doit jamais supprimer le calque pendant qu'on le déforme.
        if (current.locked) {
          // rien à faire
        } else if (t.mode === 'direct' && t.selectedVertices.length > 0) actions.updateLayer(current.id, (l) => resetVertices(l, t.selectedVertices));
        else if (t.mode === 'soft' && t.selectedDeformerId) {
          const id = t.selectedDeformerId;
          actions.updateLayer(current.id, (l) => removeDeformer(l, id));
          warp.set({ selectedDeformerId: null });
        }
      } else if (e.key.startsWith('Arrow') && t.mode === 'direct' && t.selectedVertices.length > 0 && !current.locked) {
        const step = e.shiftKey ? 10 : 1;
        const sx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const sy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        const f = frameFor(store.getState().project, selectSequence(store.getState()), current, clock.time);
        const origin = meshToStage(f, 0.5, 0.5);
        const moved = stageToMesh(f, { x: origin.x + sx, y: origin.y + sy });
        actions.updateLayer(current.id, (l) => offsetVertices(l, l.deform?.offsets, t.selectedVertices, moved.x - 0.5, moved.y - 0.5));
      } else handled = false;
      if (handled) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [store, actions, warp, clock]);

  const toStage = (e: { clientX: number; clientY: number }): Point => {
    const r = svgRef.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / zoom, y: (e.clientY - r.top) / zoom };
  };

  /** Geste continu : l'état d'origine n'entre dans l'historique qu'au premier mouvement (un simple clic ne crée pas d'étape d'annulation). */
  const gesture = (e: ReactPointerEvent, apply: (p: Point) => void, onEnd?: (moved: boolean, p: Point) => void) => {
    let recorded = false;
    startDrag(
      e,
      (_dx, _dy, ev) => {
        if (!recorded) {
          store.checkpoint();
          recorded = true;
        }
        apply(toStage(ev));
      },
      (moved, ev) => onEnd?.(moved, toStage(ev)),
    );
  };

  const softHandles = shown.deformers
    .filter((d): d is SoftDeformer => d.kind === 'soft')
    .map((d) => ({ d, rest: meshToStage(frame, d.u, d.v), moved: meshToStage(frame, d.u + d.dx, d.v + d.dy) }));

  const onPointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation(); // l'outil capte le clic : pas de sélection/déplacement de calque en dessous
    clock.pause();
    if (layer.locked) {
      notify('Calque verrouillé : déverrouillez-le pour le déformer', 'error');
      return;
    }
    const p = toStage(e);
    const grab = (e.pointerType === 'touch' ? TOUCH_GRAB_RADIUS_PX : GRAB_RADIUS_PX) / zoom;
    const f0 = frame; // repère figé au début du geste
    const start = stageToMesh(f0, p);
    const delta = (q: Point) => {
      const m = stageToMesh(f0, q);
      return { du: m.x - start.x, dv: m.y - start.y };
    };

    if (tool.mode === 'direct') {
      const hit = nearestVertex(stagePts, p, grab, used);
      if (hit < 0) {
        // Sélection par rectangle (Maj : ajoute à la sélection existante).
        const additive = e.shiftKey;
        setBox({ a: p, b: p });
        startDrag(
          e,
          (_dx, _dy, ev) => setBox({ a: p, b: toStage(ev) }),
          (moved, ev) => {
            setBox(null);
            if (!moved) {
              if (!additive) warp.set({ selectedVertices: [] });
              return;
            }
            const inside = verticesInBox(stagePts, p, toStage(ev), used);
            warp.set({ selectedVertices: additive ? [...new Set([...tool.selectedVertices, ...inside])] : inside });
          },
        );
        return;
      }
      let selection = [...selected];
      if (e.shiftKey) {
        if (selected.has(hit)) {
          warp.set({ selectedVertices: selection.filter((i) => i !== hit) });
          return;
        }
        selection = [...selection, hit];
      } else if (!selected.has(hit)) {
        selection = [hit];
      }
      warp.set({ selectedVertices: selection });
      const base = deform.offsets;
      gesture(e, (q) => {
        const { du, dv } = delta(q);
        actions.updateLayer(layer.id, (l) => offsetVertices(l, base, selection, du, dv), { record: false });
      });
      return;
    }

    // Mode souple
    let target: (typeof softHandles)[number] | undefined;
    let best = grab * grab;
    for (const h of softHandles) {
      const d = (h.moved.x - p.x) ** 2 + (h.moved.y - p.y) ** 2;
      if (d <= best) {
        best = d;
        target = h;
      }
    }
    if (target) {
      const { d } = target;
      if (e.altKey) {
        actions.updateLayer(layer.id, (l) => removeDeformer(l, d.id));
        warp.set({ selectedDeformerId: null });
        return;
      }
      warp.set({ selectedDeformerId: d.id });
      gesture(e, (q) => {
        const { du, dv } = delta(q);
        setAnimatedValues(session, layer.id, { [softChannel(d.id, 'dx')]: d.dx + du, [softChannel(d.id, 'dy')]: d.dy + dv }, { record: false });
      });
      return;
    }
    // Rien sous le pointeur : un glisser pose un nouveau point (au départ du geste) et le tire ; un simple clic ne fait que désélectionner.
    let createdId: string | undefined;
    gesture(
      e,
      (q) => {
        const { du, dv } = delta(q);
        if (!createdId) {
          actions.updateLayer(
            layer.id,
            (l) => {
              const result = addSoftDeformer(l, start.x, start.y, warp.getSnapshot().defaultRadius);
              createdId = result.id;
              return result.layer;
            },
            { record: false },
          );
          if (createdId) warp.set({ selectedDeformerId: createdId });
        }
        const id = createdId;
        if (id) actions.updateLayer(layer.id, (l) => updateSoftDeformer(l, id, { dx: du, dy: dv }), { record: false });
      },
      (moved) => {
        if (!moved) warp.set({ selectedDeformerId: null });
      },
    );
  };

  const r = 4 / zoom;
  const showMesh = tool.showMesh;
  return (
    <svg
      ref={svgRef}
      className={`warp-overlay${layer.locked ? ' warp-overlay--locked' : ''}`}
      width={stageWidth * zoom}
      height={stageHeight * zoom}
      viewBox={`0 0 ${stageWidth} ${stageHeight}`}
      onPointerDown={onPointerDown}
    >
      {showMesh && <path className="warp-overlay__edges" d={edgesPath} />}
      {tool.mode === 'direct' &&
        showMesh &&
        used.map((i) => (
          <circle
            key={i}
            className={selected.has(i) ? 'warp-overlay__vertex warp-overlay__vertex--selected' : 'warp-overlay__vertex'}
            cx={stagePts[i * 2]}
            cy={stagePts[i * 2 + 1]}
            r={selected.has(i) ? r * 1.4 : r}
          />
        ))}
      {tool.mode === 'soft' &&
        softHandles.map(({ d, rest, moved }) => {
          const isSelected = d.id === tool.selectedDeformerId;
          return (
            <g key={d.id} className={isSelected ? 'warp-overlay__soft warp-overlay__soft--selected' : 'warp-overlay__soft'}>
              <circle className="warp-overlay__radius" cx={rest.x} cy={rest.y} r={d.radius * frame.rect.height * (frame.state.scale || 1)} />
              <line x1={rest.x} y1={rest.y} x2={moved.x} y2={moved.y} />
              <circle className="warp-overlay__handle" cx={moved.x} cy={moved.y} r={r * 1.6} />
            </g>
          );
        })}
      {box && <rect className="warp-overlay__box" x={Math.min(box.a.x, box.b.x)} y={Math.min(box.a.y, box.b.y)} width={Math.abs(box.b.x - box.a.x)} height={Math.abs(box.b.y - box.a.y)} />}
    </svg>
  );
}
