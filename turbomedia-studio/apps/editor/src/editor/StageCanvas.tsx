import { useEffect, useLayoutEffect, useRef, useState, type DragEvent, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { addRoughStroke, computeLayerState, findAsset, setMotionPath, type Layer, type LayerState, type Sequence } from '@turbomedia/core';
import { SceneRenderer } from '@turbomedia/player';
import { startDrag } from '../components/drag';
import { pointsToSmoothPath, type StagePoint } from '../components/motionPath';
import { notify } from '../components/notify';
import { selectLayer, selectSequence, useAssetUrlsVersion, useClock, useEditor, useSession } from '../state/context';
import { ASSET_DRAG_TYPE } from './AssetPanel';

type Point = { x: number; y: number };
type Handle = 'nw' | 'ne' | 'sw' | 'se';

const ZOOM_LEVELS = [0.25, 0.5, 0.75, 1, 1.5, 2];
const FIT_MARGIN = 48;
const MIN_SIZE = 4;
const LOUPE_SIZE = 220;
const LOUPE_OFFSET = 18;
const LOUPE_REFRESH_MS = 150;

const toRadians = (deg: number) => (deg * Math.PI) / 180;

/** Le point (coordonnées de scène) est-il dans le rectangle transformé du calque ? */
function containsPoint(s: LayerState, p: Point): boolean {
  const angle = -toRadians(s.rotation);
  const dx = p.x - (s.x + s.width / 2);
  const dy = p.y - (s.y + s.height / 2);
  const scale = s.scale || 1;
  const lx = (dx * Math.cos(angle) - dy * Math.sin(angle)) / scale;
  const ly = (dx * Math.sin(angle) + dy * Math.cos(angle)) / scale;
  return Math.abs(lx) <= s.width / 2 && Math.abs(ly) <= s.height / 2;
}

/** Calque visible le plus en avant sous le point. */
function hitTest(sequence: Sequence, p: Point, t: number): Layer | undefined {
  for (let i = sequence.layers.length - 1; i >= 0; i--) {
    const layer = sequence.layers[i]!;
    if (layer.kind === 'audio' || layer.locked) continue;
    const state = computeLayerState(layer, t);
    if (state.active && containsPoint(state, p)) return layer;
  }
  return undefined;
}

export function StageCanvas() {
  const { store, clock, assetUrls, actions } = useSession();
  const project = useEditor((s) => s.project);
  const sequence = useEditor(selectSequence);
  const urlsVersion = useAssetUrlsVersion();
  const viewportRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<SceneRenderer | null>(null);
  const [fitZoom, setFitZoom] = useState(0.5);
  const [zoomChoice, setZoomChoice] = useState<'fit' | number>('fit');
  const [loupeActive, setLoupeActive] = useState(false);
  const [pathToolActive, setPathToolActive] = useState(false);
  const [roughToolActive, setRoughToolActive] = useState(false);
  const draftPathRef = useRef<SVGPathElement>(null);
  const zoom = zoomChoice === 'fit' ? fitZoom : zoomChoice;
  const { width: stageWidth, height: stageHeight } = project.stage;
  const selectedLayer = useEditor(selectLayer);

  useEffect(() => {
    const renderer = new SceneRenderer(hostRef.current!, { mode: 'editor', resolveUrl: assetUrls.resolve });
    rendererRef.current = renderer;
    return () => {
      renderer.destroy();
      rendererRef.current = null;
    };
  }, [assetUrls]);

  useEffect(() => {
    const renderer = rendererRef.current;
    if (!renderer) return;
    renderer.setScene(project, sequence);
    renderer.render(clock.time, clock.playing);
  }, [project, sequence, urlsVersion, clock]);

  // Rendu impératif à chaque image : pas de re-rendu React du canvas pendant la lecture.
  useEffect(() => clock.subscribe(() => rendererRef.current?.render(clock.time, clock.playing)), [clock]);

  useLayoutEffect(() => {
    const viewport = viewportRef.current!;
    const update = () => {
      const { clientWidth, clientHeight } = viewport;
      setFitZoom(Math.max(0.05, Math.min((clientWidth - FIT_MARGIN) / stageWidth, (clientHeight - FIT_MARGIN) / stageHeight)));
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [stageWidth, stageHeight]);

  const toStage = (e: { clientX: number; clientY: number }): Point => {
    const rect = frameRef.current!.getBoundingClientRect();
    return { x: (e.clientX - rect.left) / zoom, y: (e.clientY - rect.top) / zoom };
  };

  /** Démarre un geste continu ; l'état d'origine n'est mémorisé dans l'historique qu'au premier mouvement. */
  const gesture = (e: ReactPointerEvent, apply: (dx: number, dy: number, ev: PointerEvent) => void) => {
    let recorded = false;
    startDrag(e, (dx, dy, ev) => {
      if (!recorded) {
        store.checkpoint();
        recorded = true;
      }
      apply(dx, dy, ev);
    });
  };

  /** Dessine le `d` courant (ou l'efface si `points` est vide) sur le tracé en cours, sans re-rendu React. */
  const updateDraftPath = (points: StagePoint[]) => {
    draftPathRef.current?.setAttribute('d', points.length > 0 ? pointsToSmoothPath(points) : '');
  };

  /** Capture un tracé à main levée (souris ou doigt) puis le lisse en courbe, pour l'outil trajectoire comme pour le croquis. */
  const startFreehandDraw = (e: ReactPointerEvent<HTMLDivElement>, onCommit: (d: string) => void) => {
    const points: StagePoint[] = [toStage(e)];
    updateDraftPath(points);
    startDrag(
      e,
      (_dx, _dy, ev) => {
        points.push(toStage(ev));
        updateDraftPath(points);
      },
      (moved) => {
        updateDraftPath([]);
        if (moved && points.length >= 2) onCommit(pointsToSmoothPath(points));
      },
    );
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || loupeActive) return;
    if (pathToolActive || roughToolActive) {
      if (!selectedLayer || selectedLayer.locked) {
        notify('Sélectionnez un calque (non verrouillé) avant de dessiner', 'error');
        return;
      }
      if (roughToolActive) {
        if (selectedLayer.kind !== 'rough') {
          notify('L’outil croquis ne dessine que sur un calque « Croquis »', 'error');
          return;
        }
        startFreehandDraw(e, (d) => actions.updateLayer(selectedLayer.id, (l) => addRoughStroke(l, project.stage, d)));
      } else {
        startFreehandDraw(e, (d) => actions.updateLayer(selectedLayer.id, (l) => setMotionPath(l, d)));
      }
      return;
    }
    clock.pause();
    const t = clock.time;
    const handle = (e.target as HTMLElement).dataset['handle'] as Handle | undefined;
    const selected = selectLayer(store.getState());

    if (handle && selected && !selected.locked) {
      const s0 = computeLayerState(selected, t);
      const angle = -toRadians(s0.rotation);
      const sx = handle.endsWith('e') ? 1 : -1;
      const sy = handle.startsWith('s') ? 1 : -1;
      gesture(e, (dx, dy, ev) => {
        // Déplacement exprimé dans le repère local du calque (rotation et échelle annulées)
        const factor = zoom * (s0.scale || 1);
        const ldx = (dx * Math.cos(angle) - dy * Math.sin(angle)) / factor;
        const ldy = (dx * Math.sin(angle) + dy * Math.cos(angle)) / factor;
        let width = Math.max(MIN_SIZE, s0.width + sx * ldx);
        let height = Math.max(MIN_SIZE, s0.height + sy * ldy);
        if (ev.shiftKey) {
          const ratio = s0.width / s0.height;
          if (Math.abs(width - s0.width) / s0.width > Math.abs(height - s0.height) / s0.height) height = width / ratio;
          else width = height * ratio;
        }
        const x = sx < 0 ? s0.x + (s0.width - width) : s0.x;
        const y = sy < 0 ? s0.y + (s0.height - height) : s0.y;
        actions.setValues(selected.id, { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) }, { record: false });
      });
      return;
    }

    const hit = hitTest(sequence, toStage(e), t);
    store.selectLayer(hit?.id ?? null);
    if (!hit) return;
    const s0 = computeLayerState(hit, t);
    gesture(e, (dx, dy) => {
      actions.setValues(hit.id, { x: Math.round(s0.x + dx / zoom), y: Math.round(s0.y + dy / zoom) }, { record: false });
    });
  };

  const onDrop = (e: DragEvent) => {
    const assetId = e.dataTransfer.getData(ASSET_DRAG_TYPE);
    const asset = findAsset(store.getState().project, assetId);
    if (!asset) return;
    e.preventDefault();
    actions.addAssetLayer(asset, toStage(e));
  };

  return (
    <section className="canvas">
      <div
        ref={viewportRef}
        className="canvas__viewport"
        onPointerDown={(e) => {
          if (e.target !== e.currentTarget) return;
          store.selectLayer(null);
          setPathToolActive(false);
          setRoughToolActive(false);
        }}
      >
        <div
          ref={frameRef}
          className={`canvas__frame${loupeActive ? ' canvas__frame--loupe' : ''}${pathToolActive || roughToolActive ? ' canvas__frame--path' : ''}`}
          style={{ width: stageWidth * zoom, height: stageHeight * zoom }}
          onPointerDown={onPointerDown}
          onDragOver={(e) => e.dataTransfer.types.includes(ASSET_DRAG_TYPE) && e.preventDefault()}
          onDrop={onDrop}
        >
          <div ref={hostRef} className="canvas__host" style={{ transform: `scale(${zoom})` }} />
          <SelectionOverlay zoom={zoom} />
          {selectedLayer?.motionPath && <MotionPathOverlay d={selectedLayer.motionPath.d} zoom={zoom} stageWidth={stageWidth} stageHeight={stageHeight} />}
          {(pathToolActive || roughToolActive) && (
            <svg className="canvas__path-draft" width={stageWidth * zoom} height={stageHeight * zoom} viewBox={`0 0 ${stageWidth} ${stageHeight}`}>
              <path ref={draftPathRef} />
            </svg>
          )}
        </div>
      </div>
      <Loupe active={loupeActive} zoom={zoom} frameRef={frameRef} />
      <div className="canvas__toolbar">
        <select value={String(zoomChoice)} onChange={(e) => setZoomChoice(e.target.value === 'fit' ? 'fit' : Number(e.target.value))} aria-label="Zoom">
          <option value="fit">Ajuster ({Math.round(fitZoom * 100)} %)</option>
          {ZOOM_LEVELS.map((z) => (
            <option key={z} value={z}>
              {z * 100} %
            </option>
          ))}
        </select>
        <button
          type="button"
          className={loupeActive ? 'active' : ''}
          onClick={() => {
            setLoupeActive((v) => !v);
            setPathToolActive(false);
            setRoughToolActive(false);
          }}
          title="Loupe : survolez la scène pour vérifier l’alignement précis des éléments"
        >
          🔍 Loupe
        </button>
        <button
          type="button"
          className={pathToolActive ? 'active' : ''}
          disabled={!selectedLayer || selectedLayer.locked}
          onClick={() => {
            setPathToolActive((v) => !v);
            setLoupeActive(false);
            setRoughToolActive(false);
          }}
          title="Trajectoire : dessinez à la souris ou au doigt le chemin suivi par le calque sélectionné"
        >
          🛤 Trajectoire
        </button>
        {selectedLayer?.motionPath && (
          <button type="button" onClick={() => actions.updateLayer(selectedLayer.id, (l) => setMotionPath(l, null))} title="Supprimer la trajectoire de ce calque">
            ✕ Trajectoire
          </button>
        )}
        <button
          type="button"
          className={roughToolActive ? 'active' : ''}
          disabled={!selectedLayer || selectedLayer.locked || selectedLayer.kind !== 'rough'}
          onClick={() => {
            setRoughToolActive((v) => !v);
            setLoupeActive(false);
            setPathToolActive(false);
          }}
          title="Croquis : esquissez à la souris ou au doigt sur le calque croquis sélectionné"
        >
          ✏️ Croquis
        </button>
        <span className="muted">
          {stageWidth} × {stageHeight}
        </span>
      </div>
    </section>
  );
}

/**
 * Trajectoire du calque sélectionné : simple guide visuel (le calque lui-même, déjà positionné par
 * le moteur de rendu le long de la courbe, montre la position courante — pas besoin de point séparé).
 * `viewBox` cale le chemin (coordonnées de scène) sur la taille zoomée sans recalculer ses points.
 */
function MotionPathOverlay({ d, zoom, stageWidth, stageHeight }: { d: string; zoom: number; stageWidth: number; stageHeight: number }) {
  return (
    <svg className="canvas__path-overlay" width={stageWidth * zoom} height={stageHeight * zoom} viewBox={`0 0 ${stageWidth} ${stageHeight}`}>
      <path d={d} />
    </svg>
  );
}

/** Cadre de sélection : suit la tête de lecture (re-rendu à chaque image, composant isolé). */
function SelectionOverlay({ zoom }: { zoom: number }) {
  const layer = useEditor(selectLayer);
  const { time } = useClock();
  if (!layer || layer.kind === 'audio') return null;
  const s = computeLayerState(layer, time);
  if (!s.active) return null;
  return (
    <div
      className={`selection${layer.locked ? ' selection--locked' : ''}`}
      style={{
        width: s.width * zoom,
        height: s.height * zoom,
        transform: `translate(${s.x * zoom}px, ${s.y * zoom}px) rotate(${s.rotation}deg) scale(${s.scale})`,
      }}
    >
      {!layer.locked && (['nw', 'ne', 'sw', 'se'] as const).map((h) => <span key={h} className={`selection__handle selection__handle--${h}`} data-handle={h} />)}
    </div>
  );
}

/**
 * Loupe : au survol du cadre, affiche un miroir agrandi (clone DOM repositionné) de la scène
 * sous le curseur, pour vérifier un alignement précis sans changer le zoom général du canvas.
 * Le clone est nécessaire pour ne pas perturber le rendu principal (iframes, vidéos) ; les vidéos
 * clonées sont resynchronisées sur l'image courante et coupées (pas de double lecture audio).
 */
function Loupe({ active, zoom, frameRef }: { active: boolean; zoom: number; frameRef: RefObject<HTMLDivElement | null> }) {
  const lensRef = useRef<HTMLDivElement>(null);
  const mirrorRef = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);

  const refreshMirror = () => {
    const source = frameRef.current?.querySelector<HTMLElement>('.canvas__host');
    const mirror = mirrorRef.current;
    if (!source || !mirror) return;
    const clone = source.cloneNode(true) as HTMLElement;
    clone.style.transform = ''; // on repart des coordonnées natives de la scène ; le grossissement est géré ci-dessous
    const originals = source.querySelectorAll('video');
    clone.querySelectorAll('video').forEach((c, i) => {
      const original = originals[i];
      if (!original) return;
      c.muted = true;
      c.currentTime = original.currentTime;
    });
    mirror.replaceChildren(clone);
  };

  useEffect(() => {
    const frame = frameRef.current;
    if (!active || !frame) {
      setVisible(false);
      return;
    }
    const onMove = (e: PointerEvent) => {
      const lens = lensRef.current;
      const mirror = mirrorRef.current;
      if (!lens || !mirror) return;
      const rect = frame.getBoundingClientRect();
      const stageX = (e.clientX - rect.left) / zoom;
      const stageY = (e.clientY - rect.top) / zoom;
      const magnification = Math.max(2, zoom * 4);
      mirror.style.transform = `translate(${LOUPE_SIZE / 2 - stageX * magnification}px, ${LOUPE_SIZE / 2 - stageY * magnification}px) scale(${magnification})`;
      lens.style.left = `${e.clientX + LOUPE_OFFSET}px`;
      lens.style.top = `${Math.max(0, e.clientY - LOUPE_SIZE - LOUPE_OFFSET)}px`;
    };
    const onEnter = (e: PointerEvent) => {
      setVisible(true);
      onMove(e);
    };
    const onLeave = () => setVisible(false);

    frame.addEventListener('pointermove', onMove);
    frame.addEventListener('pointerenter', onEnter);
    frame.addEventListener('pointerleave', onLeave);
    return () => {
      frame.removeEventListener('pointermove', onMove);
      frame.removeEventListener('pointerenter', onEnter);
      frame.removeEventListener('pointerleave', onLeave);
    };
  }, [active, zoom, frameRef]);

  useEffect(() => {
    if (!visible) return;
    refreshMirror();
    const id = window.setInterval(refreshMirror, LOUPE_REFRESH_MS);
    return () => window.clearInterval(id);
  }, [visible]);

  if (!active || !visible) return null;
  return (
    <div ref={lensRef} className="loupe">
      <div ref={mirrorRef} className="loupe__mirror" />
      <span className="loupe__crosshair" />
    </div>
  );
}
