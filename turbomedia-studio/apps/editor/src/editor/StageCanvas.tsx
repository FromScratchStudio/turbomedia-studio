import { useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import {
  addRoughRegion,
  addRoughStroke,
  resolveBrush,
  roughLayers,
  canDeform,
  computeGroupProps,
  defaultRough,
  computeLayerState,
  computeLayerStateInSequence,
  enableDeform,
  enableGroupRig,
  enableRig,
  findAsset,
  setMaskPoints,
  setMotionPath,
  setPanelPath,
  setPanelPoints,
  shotAt,
  shotLabel,
  shotRanges,
  SHOT_FRAMING_LABELS,
  stageDeltaToLayerDelta,
  updateCrop,
  updateMask,
  type Group,
  type Layer,
  type LayerState,
  type Sequence,
} from '@turbomedia/core';
import { isCapturableKind, SceneRenderer, scalePercentPath, type ClipPreview } from '@turbomedia/player';
import { downloadBlob } from '../components/download';
import { startDrag } from '../components/drag';
import { decimatePoints, pointsToSmoothPath, pointsToWidths, type StagePoint } from '../components/motionPath';
import { loadComicFonts } from '../components/comicFonts';
import { DEFAULT_SELECTION_OPTIONS, SketchToolbox, type BucketOptions, type SelectionOptions, type SketchMode } from './SketchToolbox';
import { SketchSelectionOverlay } from './SketchSelectionOverlay';
import { floodRegion, loopsToPath, polygonPath, stabilize, traceLoops, type Raster, type Vertex } from '../components/regionFill';
import { applySelectionOp, countRegions, selectionGrid, selectionOpFor, wandRegion, type SelectionOp, type SelectionState } from '../components/selectionMask';
import { edgeMap, MagneticLasso } from '../components/magneticLasso';
import { rasterizeRough } from '../components/sketchRaster';

import { roughDraftAttributes, type DraftStrokeStyle } from '../components/roughDraft';
import { notify, notifyError } from '../components/notify';
import { PINCH_SLOP, twoFingers, type ClientPoint } from '../components/touch';
import { folderNameFor } from '../screens/NewProjectDialog';
import { createZip } from '../services/zip';

const SKETCH_TOOLBOX_KEY = 'turbomedia.sketchToolbox';
import { selectGroup, selectLayer, selectSequence, useAssetUrlsVersion, useClock, useEditor, useRigTool, useSession, useWarpTool } from '../state/context';
import type { ClipEditState } from '../state/clipEdit';
import { isRestMode, RIG_MODE_LABELS, RIG_MODES, type RigMode } from '../state/rigTool';
import { ASSET_DRAG_TYPE } from './AssetPanel';
import { RigOverlay } from './RigOverlay';
import { WarpOverlay } from './WarpOverlay';

type Point = { x: number; y: number };
type Handle = 'nw' | 'ne' | 'sw' | 'se';

const ZOOM_LEVELS = [0.25, 0.5, 0.75, 1, 1.5, 2];
const FIT_MARGIN = 48;
/** Bornes du zoom au pincement. */
const MIN_ZOOM = 0.05;
const MAX_ZOOM = 4;
const MIN_SIZE = 4;
const LOUPE_SIZE = 220;
const LOUPE_OFFSET = 18;
const LOUPE_REFRESH_MS = 150;

const toRadians = (deg: number) => (deg * Math.PI) / 180;

type Frame = Pick<LayerState, 'x' | 'y' | 'width' | 'height' | 'rotation' | 'scale'>;

/** Le point (coordonnées de scène) est-il dans le rectangle transformé du calque (ou du cadre d'un groupe) ? */
function containsPoint(s: Frame, p: Point): boolean {
  const angle = -toRadians(s.rotation);
  const dx = p.x - (s.x + s.width / 2);
  const dy = p.y - (s.y + s.height / 2);
  const scale = s.scale || 1;
  const lx = (dx * Math.cos(angle) - dy * Math.sin(angle)) / scale;
  const ly = (dx * Math.sin(angle) + dy * Math.cos(angle)) / scale;
  return Math.abs(lx) <= s.width / 2 && Math.abs(ly) <= s.height / 2;
}

/** Point de scène vers coordonnées locales du calque (origine en haut-à-gauche, rotation/échelle annulées) — pour tracer une forme (crop/masque) alignée sur le calque plutôt que sur l'écran. */
export function toLayerLocal(s: LayerState, p: Point): Point {
  const angle = -toRadians(s.rotation);
  const dx = p.x - (s.x + s.width / 2);
  const dy = p.y - (s.y + s.height / 2);
  const scale = s.scale || 1;
  const lx = (dx * Math.cos(angle) - dy * Math.sin(angle)) / scale;
  const ly = (dx * Math.sin(angle) + dy * Math.cos(angle)) / scale;
  return { x: lx + s.width / 2, y: ly + s.height / 2 };
}

/** Calque visible le plus en avant sous le point (à sa position réelle, groupe compris). */
function hitTest(sequence: Sequence, p: Point, t: number): Layer | undefined {
  for (let i = sequence.layers.length - 1; i >= 0; i--) {
    const layer = sequence.layers[i]!;
    if (layer.kind === 'audio' || layer.locked) continue;
    const state = computeLayerStateInSequence(sequence, layer, t);
    if (state.active && containsPoint(state, p)) return layer;
  }
  return undefined;
}

/** Le point est-il dans le cadre du groupe (sa boîte de référence, transformée comme un calque — voir `Group`) ? */
function groupContainsPoint(group: Group, p: Point, t: number): boolean {
  return containsPoint(computeGroupProps(group, t), p);
}

const clipPreviewOf = (s: ClipEditState): ClipPreview | null => (s.layerId && s.clipId ? { layerId: s.layerId, clipId: s.clipId, time: s.time } : null);

export function StageCanvas() {
  const { store, clock, assetUrls, actions, warp, rig, clipEdit } = useSession();
  const warpTool = useWarpTool();
  const rigTool = useRigTool();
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
  const [sketchMode, setSketchMode] = useState<SketchMode>('draw');
  /** Sélection du croquis (une ou plusieurs zones) : son chemin coupe tout ce qui est peint ensuite. */
  const [sketchSelection, setSketchSelection] = useState<SelectionState | null>(null);
  const [selectionOptions, setSelectionOptions] = useState<SelectionOptions>(DEFAULT_SELECTION_OPTIONS);
  const selectionSummary = useMemo(() => {
    if (!sketchSelection) return undefined;
    const n = countRegions(sketchSelection.mask, sketchSelection.grid.width, sketchSelection.grid.height);
    return n > 1 ? `${n} zones` : '1 zone';
  }, [sketchSelection]);
  /** Lasso magnétique en cours de tracé (coordonnées de l'image analysée = scène × `scale`). */
  const magneticRef = useRef<{ lasso: MagneticLasso; scale: number; op: SelectionOp; layerId: string } | null>(null);
  const [, setMagneticVersion] = useState(0);
  const redrawMagnetic = () => setMagneticVersion((v) => v + 1);
  const [magneticLoading, setMagneticLoading] = useState(false);
  const [bucket, setBucket] = useState<BucketOptions>({ tolerance: 40, gap: 3, source: 'sketch' });
  const [sketchToolbox, setSketchToolbox] = useState(() => localStorage.getItem(SKETCH_TOOLBOX_KEY) !== 'hidden');
  const toggleSketchToolbox = (open: boolean) => {
    setSketchToolbox(open);
    localStorage.setItem(SKETCH_TOOLBOX_KEY, open ? 'shown' : 'hidden');
  };
  const [cropToolActive, setCropToolActive] = useState(false);
  const [maskToolActive, setMaskToolActive] = useState(false);
  const [panelToolActive, setPanelToolActive] = useState(false);
  /** Capture PNG en cours (voir `captureFrame`/`captureVisibleLayers`) : désactive les deux boutons pendant l'opération. */
  const [capturing, setCapturing] = useState<'frame' | 'layers' | null>(null);
  const draftPathRef = useRef<SVGPathElement>(null);
  /** Boîte en cours de tracé (outil recadrage/masque) : `state` figé au départ du geste, `a`/`b` ses deux coins (coordonnées locales du calque, non mises à l'échelle). */
  const [draftBox, setDraftBox] = useState<{ state: LayerState; a: Point; b: Point } | null>(null);
  /** Polygone personnalisé (masque « custom ») en cours de tracé : un clic par sommet, `cursor` pour l'aperçu du segment courant. */
  const [polygonDraft, setPolygonDraft] = useState<{ state: LayerState; points: Point[]; cursor: Point | null } | null>(null);
  const zoom = zoomChoice === 'fit' ? fitZoom : zoomChoice;
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  /** Pincement en cours : le point de scène `stage` doit rester sous le milieu des doigts `client`. */
  const pinchAnchorRef = useRef<{ stage: Point; client: ClientPoint } | null>(null);
  const { width: stageWidth, height: stageHeight } = project.stage;
  const selectedLayer = useEditor(selectLayer);
  const selectedGroupForRig = useEditor(selectGroup);
  /** Groupe ciblé par l'outil Squelette (cas multicouche) : groupe sélectionné, aucun calque sélectionné. */
  const rigGroup = !selectedLayer ? selectedGroupForRig : undefined;

  // Changer de calque vide la sélection de points de l'outil de déformation (elle désignait les sommets de l'ancien).
  useEffect(() => warp.clearSelection(), [selectedLayer?.id, warp]);
  useEffect(() => rig.clearSelection(), [selectedLayer?.id, rig]);
  // L'édition d'un clip concerne un calque : elle se termine quand on en sélectionne un autre.
  useEffect(() => {
    if (clipEdit.getSnapshot().layerId !== (selectedLayer?.id ?? null)) clipEdit.close();
  }, [selectedLayer?.id, clipEdit]);

  // Les modes qui travaillent au repos (maillage, création/ajustement du squelette, poids) montrent l'image riggée au repos.
  const restPoseLayerId = selectedLayer?.deform?.skeleton && (warpTool.active || (rigTool.active && isRestMode(rigTool.mode))) ? selectedLayer.id : null;
  const restPoseGroupId = rigGroup?.rig && rigTool.active && isRestMode(rigTool.mode) ? rigGroup.id : null;

  useEffect(() => {
    const renderer = new SceneRenderer(hostRef.current!, {
      mode: 'editor',
      resolveUrl: assetUrls.resolve,
      // Captures PNG : seules les polices BD réellement utilisées par les textes capturés y sont intégrées.
      captureFontCss: async (families) => (await loadComicFonts()).comicFontsCss(families),
    });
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
    renderer.setRestPoseLayer(restPoseLayerId);
    renderer.setRestPoseGroup(restPoseGroupId);
    renderer.setClipPreview(clipPreviewOf(clipEdit.getSnapshot()));
    renderer.render(clock.time, clock.playing);
  }, [project, sequence, urlsVersion, clock, restPoseLayerId, restPoseGroupId, clipEdit]);

  // Aperçu du clip en cours d'édition : rendu impératif à chaque changement de son temps local (lecture d'aperçu comprise).
  useEffect(
    () =>
      clipEdit.subscribe(() => {
        const renderer = rendererRef.current;
        if (!renderer) return;
        renderer.setClipPreview(clipPreviewOf(clipEdit.getSnapshot()));
        renderer.render(clock.time, clock.playing);
      }),
    [clipEdit, clock],
  );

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

  /** Fait défiler la vue pour que le point de scène du pincement reste sous les doigts (zoom centré + panoramique à deux doigts). */
  const applyPinchAnchor = () => {
    const anchor = pinchAnchorRef.current;
    const viewport = viewportRef.current;
    const frame = frameRef.current;
    if (!anchor || !viewport || !frame) return;
    pinchAnchorRef.current = null;
    const rect = frame.getBoundingClientRect();
    viewport.scrollLeft += rect.left + anchor.stage.x * zoomRef.current - anchor.client.x;
    viewport.scrollTop += rect.top + anchor.stage.y * zoomRef.current - anchor.client.y;
  };

  useLayoutEffect(applyPinchAnchor, [zoom]);

  // Pincement à deux doigts : zoom centré sur les doigts, et glisser à deux doigts pour se déplacer.
  useEffect(() => {
    const viewport = viewportRef.current!;
    let pinch: { distance: number; zoom: number; mid: ClientPoint; stage: Point; started: boolean } | null = null;
    const onStart = (e: TouchEvent) => {
      if (e.touches.length !== 2) {
        pinch = null; // un troisième doigt : tape à trois doigts, pas un pincement
        return;
      }
      const { mid, distance } = twoFingers(e.touches);
      const rect = frameRef.current!.getBoundingClientRect();
      const z = zoomRef.current;
      pinch = { distance, zoom: z, mid, stage: { x: (mid.x - rect.left) / z, y: (mid.y - rect.top) / z }, started: false };
    };
    const onMove = (e: TouchEvent) => {
      if (!pinch || e.touches.length !== 2) return;
      e.preventDefault();
      const { mid, distance } = twoFingers(e.touches);
      if (!pinch.started) {
        if (Math.abs(distance - pinch.distance) < PINCH_SLOP && Math.hypot(mid.x - pinch.mid.x, mid.y - pinch.mid.y) < PINCH_SLOP) return;
        pinch.started = true;
      }
      const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, (pinch.zoom * distance) / pinch.distance));
      pinchAnchorRef.current = { stage: pinch.stage, client: mid };
      if (Math.abs(next - zoomRef.current) < 1e-4) applyPinchAnchor();
      else setZoomChoice(next);
    };
    const onEnd = (e: TouchEvent) => {
      if (e.touches.length !== 2) pinch = null;
    };
    viewport.addEventListener('touchstart', onStart, { passive: true });
    viewport.addEventListener('touchmove', onMove, { passive: false });
    viewport.addEventListener('touchend', onEnd);
    viewport.addEventListener('touchcancel', onEnd);
    return () => {
      viewport.removeEventListener('touchstart', onStart);
      viewport.removeEventListener('touchmove', onMove);
      viewport.removeEventListener('touchend', onEnd);
      viewport.removeEventListener('touchcancel', onEnd);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toStage = (e: { clientX: number; clientY: number }): Point => {
    const rect = frameRef.current!.getBoundingClientRect();
    return { x: (e.clientX - rect.left) / zoom, y: (e.clientY - rect.top) / zoom };
  };

  /** État effectif du calque (composé avec son groupe s'il en a un) : sa position réelle à l'écran, celle que voient les outils de tracé et la sélection. */
  const effectiveState = (layer: Layer, t = clock.time) => computeLayerStateInSequence(selectSequence(store.getState()), layer, t);

  /**
   * Couleur/épaisseur du prochain trait de croquis, en unités de scène : le croquis est dessiné sur son
   * plan de travail (`rough.width`) étiré sur le cadre réel du calque — l'épaisseur affichée l'est d'autant.
   */
  const roughDraftStyle = (layer: Layer): DraftStrokeStyle => {
    const rough = layer.rough ?? defaultRough(project.stage);
    const s = effectiveState(layer);
    const stretch = (s.width * (s.scale || 1)) / Math.max(1, rough.width);
    const smoothing = rough.tool ? resolveBrush(rough.tool, rough.brush, rough.brushes).smoothing : 0;
    return {
      color: rough.color,
      width: rough.strokeWidth * stretch,
      ...(rough.tool ? { tool: rough.tool, ...(rough.brush ? { brush: rough.brush } : {}), ...(rough.brushes ? { custom: rough.brushes } : {}) } : {}),
      smoothing,
    };
  };

  /**
   * Point de la scène → plan de travail du croquis (l'inverse du placement du calque : position, rotation,
   * échelle). Pour un croquis plein cadre non transformé, c'est l'identité.
   */
  const toRoughPoint = (layer: Layer, p: Point): Point => {
    const s = effectiveState(layer);
    const rough = layer.rough ?? defaultRough(project.stage);
    const l = toLayerLocal(s, p);
    return { x: (l.x * rough.width) / Math.max(1, s.width), y: (l.y * rough.height) / Math.max(1, s.height) };
  };

  const [bucketBusy, setBucketBusy] = useState(false);

  /**
   * Image de référence du pot de peinture et de la baguette magique : le calque lié actif ou tout le croquis (dans
   * le plan du croquis), toute la scène ou un calque du projet (dans le plan de la scène). `seed` : le point cliqué
   * dans cette image ; `back` : pixel de l'image → coordonnées du croquis.
   */
  const sampleSource = async (
    layer: Layer,
    source: BucketOptions['source'],
    stagePoint: Point,
    maxSide = 1024,
  ): Promise<{ image: Raster; seed: Vertex; back: (x: number, y: number) => Vertex } | null> => {
    const rough = layer.rough ?? defaultRough(project.stage);
    if (source === 'sublayer' || source === 'sketch') {
      const only = source === 'sublayer' ? [rough.activeLayer ?? 0] : roughLayers(rough).map((_, i) => i);
      const sample = await rasterizeRough(rough, only, maxSide);
      const rp = toRoughPoint(layer, stagePoint);
      return { image: sample.image, seed: { x: rp.x * sample.scale, y: rp.y * sample.scale }, back: (x, y) => ({ x: x / sample.scale, y: y / sample.scale }) };
    }
    const renderer = rendererRef.current;
    if (!renderer) return null;
    const sample = await renderer.sampleStage(source === 'scene' ? undefined : source, maxSide);
    return {
      image: sample.image,
      seed: { x: stagePoint.x * sample.scale, y: stagePoint.y * sample.scale },
      back: (x, y) => toRoughPoint(layer, { x: x / sample.scale, y: y / sample.scale }),
    };
  };

  /**
   * Pot de peinture : détecte la zone cliquée (murs = traits du calque lié actif, de tout le croquis, de la
   * scène entière ou d'un calque du projet, selon le réglage), en trace le contour vectoriel et le pose en aplat
   * sur le calque lié actif. Une zone ouverte (la peinture déborderait sur l'image) n'est pas peinte.
   */
  const fillWithBucket = async (e: ReactPointerEvent<HTMLDivElement>, layer: Layer) => {
    if (bucketBusy) return;
    const point = toStage(e);
    const clip = sketchSelection?.d;
    setBucketBusy(true);
    try {
      const sample = await sampleSource(layer, bucket.source, point);
      if (!sample) return;
      const { image, seed, back } = sample;
      const region = floodRegion(image, seed.x, seed.y, { tolerance: bucket.tolerance, gap: bucket.gap });
      if (!region) return notify('Cliquez dans une zone, pas sur un trait ni hors de la scène.', 'error');
      if (region.leaked) return notify('La zone n’est pas fermée : la peinture déborderait. Fermez le contour ou augmentez « Fermeture ».', 'error');
      const loops = traceLoops(region.mask, image.width, image.height);
      if (loops.length === 0) return notify('Zone trop petite pour être peinte.', 'error');
      actions.updateLayer(layer.id, (l) => addRoughRegion(l, project.stage, loopsToPath(loops, back), { ...(clip ? { clip } : {}) }));
    } catch (error) {
      notifyError(error, 'Pot de peinture (contenu d’une autre origine sans autorisation CORS ?)');
    } finally {
      setBucketBusy(false);
    }
  };

  /** Combine une zone (polygones en coordonnées du croquis) avec la sélection courante. */
  const commitSelection = (layer: Layer, loops: Vertex[][], op: SelectionOp, exact?: string) => {
    const rough = layer.rough ?? defaultRough(project.stage);
    const grid = selectionGrid(rough.width, rough.height);
    setSketchSelection((current) => applySelectionOp(current, grid, loops, op, exact));
  };

  /** Baguette magique : zone de couleur proche du point cliqué, dans l'image choisie, combinée à la sélection. */
  const selectWithWand = async (e: ReactPointerEvent<HTMLDivElement>, layer: Layer, op: SelectionOp) => {
    if (bucketBusy) return;
    const point = toStage(e);
    setBucketBusy(true);
    try {
      // Même finesse que la grille de sélection (2048 px), pour ne pas perdre de précision au passage.
      const sample = await sampleSource(layer, selectionOptions.source, point, 2048);
      if (!sample) return;
      const { image, seed, back } = sample;
      const mask = wandRegion(image, seed.x, seed.y, { tolerance: selectionOptions.tolerance, contiguous: selectionOptions.contiguous });
      if (!mask) return notify('Cliquez sur l’image analysée (dans la scène).', 'error');
      const loops = traceLoops(mask, image.width, image.height, 0.6, 2).map((loop) => loop.map((v) => back(v.x, v.y)));
      if (loops.length === 0) return notify('Zone trop petite pour être sélectionnée.', 'error');
      commitSelection(layer, loops, op);
    } catch (error) {
      notifyError(error, 'Baguette magique (contenu d’une autre origine sans autorisation CORS ?)');
    } finally {
      setBucketBusy(false);
    }
  };

  const cancelMagnetic = () => {
    if (!magneticRef.current) return;
    magneticRef.current = null;
    redrawMagnetic();
  };

  /** Ferme le contour magnétique et l'applique à la sélection. */
  const finishMagnetic = () => {
    const session = magneticRef.current;
    if (!session) return;
    magneticRef.current = null;
    redrawMagnetic();
    const layer = sequence.layers.find((l) => l.id === session.layerId);
    if (!layer) return;
    const polygon = decimatePoints(
      session.lasso.close().map((v) => toRoughPoint(layer, { x: v.x / session.scale, y: v.y / session.scale })),
      1.5,
    );
    if (polygon.length >= 3) commitSelection(layer, [polygon], session.op, polygonPath(polygon));
  };

  /**
   * Lasso magnétique : le premier clic analyse les bords de l'image choisie et pose le départ ; les clics suivants
   * posent des ancres ; un clic près du départ ferme le contour.
   */
  const magneticPointerDown = async (e: ReactPointerEvent<HTMLDivElement>, layer: Layer, op: SelectionOp) => {
    const stagePoint = toStage(e);
    const session = magneticRef.current;
    if (session) {
      const p = { x: stagePoint.x * session.scale, y: stagePoint.y * session.scale };
      if (session.lasso.isNearStart(p, (8 / zoom) * session.scale)) finishMagnetic();
      else {
        session.lasso.addAnchor(p);
        redrawMagnetic();
      }
      return;
    }
    if (magneticLoading) return;
    setMagneticLoading(true);
    try {
      const renderer = rendererRef.current;
      if (!renderer) return;
      const source = selectionOptions.source;
      const only = source === 'scene' ? undefined : source === 'sketch' || source === 'sublayer' ? layer.id : source;
      const sample = await renderer.sampleStage(only, 2048);
      const lasso = new MagneticLasso(edgeMap(sample.image), { x: stagePoint.x * sample.scale, y: stagePoint.y * sample.scale }, {
        width: selectionOptions.width * sample.scale,
        frequency: selectionOptions.frequency * sample.scale,
      });
      magneticRef.current = { lasso, scale: sample.scale, op, layerId: layer.id };
      redrawMagnetic();
    } catch (error) {
      notifyError(error, 'Lasso magnétique (contenu d’une autre origine sans autorisation CORS ?)');
    } finally {
      setMagneticLoading(false);
    }
  };

  /** Le fil magnétique suit le pointeur (au plus une fois par image affichée). */
  const magneticMovePending = useRef<Point | null>(null);
  const magneticPointerMove = (stagePoint: Point) => {
    if (!magneticRef.current) return;
    const first = magneticMovePending.current === null;
    magneticMovePending.current = stagePoint;
    if (!first) return;
    requestAnimationFrame(() => {
      const p = magneticMovePending.current;
      magneticMovePending.current = null;
      const session = magneticRef.current;
      if (!p || !session) return;
      session.lasso.move({ x: p.x * session.scale, y: p.y * session.scale });
      redrawMagnetic();
    });
  };

  // Tracé magnétique : Entrée ferme, Échap annule, Retour arrière retire la dernière ancre.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const session = magneticRef.current;
      if (!session) return;
      const typing = (e.target as HTMLElement | null)?.tagName?.match(/^(INPUT|TEXTAREA|SELECT)$/);
      if (typing) return;
      if (e.key === 'Enter') finishMagnetic();
      else if (e.key === 'Escape') cancelMagnetic();
      else if (e.key === 'Backspace') {
        if (!session.lasso.undo()) cancelMagnetic();
        else redrawMagnetic();
      } else return;
      e.preventDefault();
      e.stopImmediatePropagation(); // Échap n'efface pas aussi la sélection existante
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  // Changer d'outil, de mode, de type de sélection ou de calque abandonne le tracé magnétique en cours.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => cancelMagnetic(), [selectedLayer?.id, roughToolActive, sketchMode, selectionOptions.kind]);

  /** Remplit (ou efface, sur le calque lié actif) la zone sélectionnée au lasso. */
  const applySelection = (erase: boolean) => {
    if (!selectedLayer || !sketchSelection) return;
    actions.updateLayer(selectedLayer.id, (l) => addRoughRegion(l, project.stage, sketchSelection.d, { erase }));
  };

  // La sélection appartient à un croquis : elle disparaît avec lui (autre calque, outil désactivé) ou sur Échap.
  useEffect(() => setSketchSelection(null), [selectedLayer?.id, roughToolActive]);
  useEffect(() => {
    if (!sketchSelection) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement | null)?.tagName?.match(/^(INPUT|TEXTAREA|SELECT)$/);
      if (e.key === 'Escape' && !typing && !magneticRef.current) setSketchSelection(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [sketchSelection]);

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

  /**
   * Dessine le tracé en cours (ou l'efface si `points` est vide), sans re-rendu React. Avec `style`
   * (croquis), l'aperçu a la couleur, l'épaisseur et la modulation au stylet du trait final ; sans
   * (trajectoire, contour de panneau), c'est le trait guide blanc fin de la feuille de style.
   */
  const updateDraftPath = (points: StagePoint[], style?: DraftStrokeStyle) => {
    const path = draftPathRef.current;
    if (!path) return;
    if (!style || points.length === 0) {
      path.setAttribute('d', points.length > 0 ? pointsToSmoothPath(points) : '');
      path.removeAttribute('style');
      return;
    }
    const attrs = roughDraftAttributes(points, style);
    path.setAttribute('d', attrs.d);
    // Styles en ligne : priment sur la règle `.canvas__path-draft path` (blanc, 2 px, non mis à l'échelle).
    path.style.fill = attrs.fill;
    path.style.stroke = attrs.stroke;
    path.style.strokeWidth = attrs.strokeWidth;
    path.style.strokeLinecap = attrs.linecap;
    path.style.strokeLinejoin = 'round';
    path.style.opacity = String(attrs.opacity);
    path.style.mixBlendMode = attrs.multiply ? 'multiply' : '';
    path.style.setProperty('vector-effect', 'none'); // l'épaisseur suit le zoom, comme le trait rendu
  };

  /**
   * Capture un tracé à main levée (souris, doigt ou stylet) puis le lisse en courbe, pour l'outil
   * trajectoire comme pour le croquis. Au stylet (`pointerType === 'pen'`), capte aussi la pression
   * à chaque point ; `onCommit` reçoit alors les facteurs d'épaisseur correspondants (voir
   * `addRoughStroke`), ignorés par l'outil trajectoire qui n'en a pas besoin. `style` : aperçu du
   * trait de croquis dans sa couleur/épaisseur réelles (voir `updateDraftPath`).
   */
  const startFreehandDraw = (
    e: ReactPointerEvent<HTMLDivElement>,
    onCommit: (d: string, widths: number[] | undefined, points: StagePoint[]) => void,
    style?: DraftStrokeStyle,
  ) => {
    const pen = e.pointerType === 'pen';
    const points: StagePoint[] = [{ ...toStage(e), pressure: pen ? e.pressure : undefined }];
    updateDraftPath(points, style);
    startDrag(
      e,
      (_dx, _dy, ev) => {
        points.push({ ...toStage(ev), pressure: pen ? ev.pressure : undefined });
        updateDraftPath(points, style);
      },
      (moved) => {
        updateDraftPath([]);
        if (moved && points.length >= 2) onCommit(pointsToSmoothPath(points), pen ? pointsToWidths(points) : undefined, points);
      },
    );
  };

  /**
   * Trace une boîte englobante (crop/masque) à la souris ou au doigt, alignée sur le calque (pas sur
   * l'écran) : les deux coins sont convertis en coordonnées locales du calque dès la capture, pour
   * rester corrects même si le calque est pivoté/mis à l'échelle. `onCommit` reçoit la boîte en %
   * (0–100) de la taille du calque, prête pour `Shape`/`maskX0..maskY1`.
   */
  const startShapeDraw = (e: ReactPointerEvent<HTMLDivElement>, layer: Layer, onCommit: (box: { x0: number; y0: number; x1: number; y1: number }) => void) => {
    const state0 = effectiveState(layer);
    const start = toLayerLocal(state0, toStage(e));
    setDraftBox({ state: state0, a: start, b: start });
    startDrag(
      e,
      (_dx, _dy, ev) => setDraftBox({ state: state0, a: start, b: toLayerLocal(state0, toStage(ev)) }),
      (moved, ev) => {
        setDraftBox(null);
        if (!moved) return;
        const end = toLayerLocal(state0, toStage(ev));
        const width = Math.max(1, state0.width);
        const height = Math.max(1, state0.height);
        const x0 = Math.max(0, Math.min(start.x, end.x));
        const x1 = Math.min(width, Math.max(start.x, end.x));
        const y0 = Math.max(0, Math.min(start.y, end.y));
        const y1 = Math.min(height, Math.max(start.y, end.y));
        if (x1 - x0 < 2 || y1 - y0 < 2) return; // trop petit : probablement un clic accidentel
        onCommit({ x0: Math.round((x0 / width) * 100), y0: Math.round((y0 / height) * 100), x1: Math.round((x1 / width) * 100), y1: Math.round((y1 / height) * 100) });
      },
    );
  };

  /**
   * Un sommet (seuil ~3px en coordonnées locales) de moins entre deux clics trop rapprochés — absorbe
   * les deux `pointerdown` qu'un double-clic produit avant son propre événement `dblclick`.
   */
  const dedupePoints = (points: Point[]): Point[] => points.filter((p, i) => i === 0 || Math.hypot(p.x - points[i - 1]!.x, p.y - points[i - 1]!.y) > 3);

  /** Ajoute un sommet au polygone personnalisé en cours de tracé (un clic = un sommet, pas de glisser). */
  const addPolygonPoint = (e: ReactPointerEvent<HTMLDivElement>, layer: Layer) => {
    setPolygonDraft((draft) => {
      const state = draft?.state ?? effectiveState(layer);
      const point = toLayerLocal(state, toStage(e));
      return { state, points: [...(draft?.points ?? []), point], cursor: null };
    });
  };

  /**
   * Contour à main levée d'un panneau : chaque point est ramené dans le repère du calque (rotation/
   * échelle annulées, borné à son cadre), lissé en pixels du calque, puis exprimé en % de ce cadre —
   * le contour suit ainsi les redimensionnements ultérieurs du calque.
   */
  const startPanelFreehand = (e: ReactPointerEvent<HTMLDivElement>, layer: Layer) => {
    const state0 = effectiveState(layer);
    const width = Math.max(1, state0.width);
    const height = Math.max(1, state0.height);
    startFreehandDraw(e, (_d, _widths, points) => {
      const local = points.map((p) => {
        const l = toLayerLocal(state0, p);
        return { x: Math.min(width, Math.max(0, l.x)), y: Math.min(height, Math.max(0, l.y)) };
      });
      const d = pointsToSmoothPath(local);
      if (!d.includes('C')) return;
      actions.updateLayer(layer.id, (l) => setPanelPath(l, scalePercentPath(d, 0, 0, 10000 / width, 10000 / height)));
    });
  };

  /** Termine le polygone (≥ 3 sommets) : sommets normalisés (0–100) dans leur propre boîte, posés sur le masque ; `maskX0..maskY1` calés sur cette même boîte. */
  const finishPolygon = () => {
    const draft = polygonDraft;
    setPolygonDraft(null);
    const points = draft && dedupePoints(draft.points);
    if (!points || points.length < 3 || !selectedLayer) return;
    if (panelToolActive) {
      // Panneau : sommets en % du cadre du calque (bornés à ce cadre), pas de leur propre boîte.
      const { width, height } = draft.state;
      const pct = (v: number, size: number) => Math.round(Math.min(100, Math.max(0, (v / Math.max(1, size)) * 100)) * 100) / 100;
      actions.updateLayer(selectedLayer.id, (l) => setPanelPoints(l, points.map((p) => [pct(p.x, width), pct(p.y, height)])));
      return;
    }
    const xs = points.map((p) => p.x);
    const ys = points.map((p) => p.y);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const w = Math.max(1, maxX - minX);
    const h = Math.max(1, maxY - minY);
    const normalized: [number, number][] = points.map((p) => [((p.x - minX) / w) * 100, ((p.y - minY) / h) * 100]);
    actions.updateLayer(selectedLayer.id, (l) => setMaskPoints(l, normalized));
    actions.setValues(selectedLayer.id, {
      maskX0: Math.round((minX / draft.state.width) * 100),
      maskY0: Math.round((minY / draft.state.height) * 100),
      maskX1: Math.round((maxX / draft.state.width) * 100),
      maskY1: Math.round((maxY / draft.state.height) * 100),
    });
  };

  useEffect(() => {
    if (!polygonDraft) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement | null)?.tagName?.match(/^(INPUT|TEXTAREA|SELECT)$/);
      if (typing) return;
      if (e.key === 'Enter') finishPolygon();
      else if (e.key === 'Escape') setPolygonDraft(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [polygonDraft]);

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || loupeActive) return;
    if (pathToolActive || roughToolActive || cropToolActive || maskToolActive || panelToolActive) {
      if (!selectedLayer || selectedLayer.locked) {
        notify('Sélectionnez un calque (non verrouillé) avant de dessiner', 'error');
        return;
      }
      if (panelToolActive) {
        if (selectedLayer.kind !== 'panel') {
          notify('L’outil « Forme du panneau » ne trace que sur un calque « Panneau »', 'error');
          return;
        }
        if (selectedLayer.panel?.kind === 'custom') addPolygonPoint(e, selectedLayer);
        else startPanelFreehand(e, selectedLayer);
      } else if (roughToolActive) {
        if (selectedLayer.kind !== 'rough') {
          notify('L’outil croquis ne dessine que sur un calque « Croquis »', 'error');
          return;
        }
        if (sketchMode === 'bucket') void fillWithBucket(e, selectedLayer);
        else if (sketchMode === 'lasso') {
          const op = selectionOpFor(e, selectionOptions.op);
          if (selectionOptions.kind === 'wand') void selectWithWand(e, selectedLayer, op);
          else if (selectionOptions.kind === 'magnetic') void magneticPointerDown(e, selectedLayer, op);
          else
            startFreehandDraw(e, (_d, _w, points) => {
              const polygon = decimatePoints(points.map((p) => toRoughPoint(selectedLayer, p)), 3);
              if (polygon.length >= 3) commitSelection(selectedLayer, [polygon], op, polygonPath(polygon));
            });
        } else {
          const smoothing = roughDraftStyle(selectedLayer).smoothing ?? 0;
          const clip = sketchSelection?.d;
          startFreehandDraw(
            e,
            (_d, _w, points) => {
              // Même chaîne que l'aperçu : stabilisation du geste, puis passage au plan de travail du croquis.
              const mapped = stabilize(points, smoothing).map((p) => ({ ...toRoughPoint(selectedLayer, p), ...(p.pressure !== undefined ? { pressure: p.pressure } : {}) }));
              actions.updateLayer(selectedLayer.id, (l) => addRoughStroke(l, project.stage, pointsToSmoothPath(mapped), pointsToWidths(mapped), { ...(clip ? { clip } : {}) }));
            },
            roughDraftStyle(selectedLayer),
          );
        }
      } else if (pathToolActive) {
        startFreehandDraw(e, (d) => actions.updateLayer(selectedLayer.id, (l) => setMotionPath(l, d)));
      } else if (cropToolActive) {
        startShapeDraw(e, selectedLayer, (box) => actions.updateLayer(selectedLayer.id, (l) => updateCrop(l, (s) => ({ ...s, ...box }))));
      } else if (selectedLayer.mask?.kind === 'custom') {
        addPolygonPoint(e, selectedLayer);
      } else {
        startShapeDraw(e, selectedLayer, (box) => {
          if (!selectedLayer.mask) actions.updateLayer(selectedLayer.id, (l) => updateMask(l, (m) => m));
          actions.setValues(selectedLayer.id, { maskX0: box.x0, maskY0: box.y0, maskX1: box.x1, maskY1: box.y1 });
        });
      }
      return;
    }
    clock.pause();
    const t = clock.time;
    const handle = (e.target as HTMLElement).dataset['handle'] as Handle | undefined;
    const selected = selectLayer(store.getState());

    if (handle && selected && !selected.locked) {
      // Orientation/échelle EFFECTIVES (groupe compris) pour lire le geste dans le repère du calque ;
      // position/taille PROPRES (relatives au groupe) comme base des nouvelles valeurs.
      const effective = effectiveState(selected, t);
      const s0 = computeLayerState(selected, t);
      const angle = -toRadians(effective.rotation);
      const sx = handle.endsWith('e') ? 1 : -1;
      const sy = handle.startsWith('s') ? 1 : -1;
      gesture(e, (dx, dy, ev) => {
        // Déplacement exprimé dans le repère local du calque (rotation et échelle annulées)
        const factor = zoom * (effective.scale || 1);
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

    // Groupe sélectionné et clic dans son cadre : on déplace le groupe entier (ses calques suivent, alignements conservés).
    const selectedGroup = selectGroup(store.getState());
    if (selectedGroup && groupContainsPoint(selectedGroup, toStage(e), t)) {
      const g0 = computeGroupProps(selectedGroup, t);
      gesture(e, (dx, dy) => {
        actions.setGroupValues(selectedGroup.id, { x: Math.round(g0.x + dx / zoom), y: Math.round(g0.y + dy / zoom) }, { record: false });
      });
      return;
    }

    const hit = hitTest(sequence, toStage(e), t);
    store.selectLayer(hit?.id ?? null);
    if (!hit) return;
    const s0 = computeLayerState(hit, t);
    gesture(e, (dx, dy) => {
      // Converti dans le repère du groupe du calque : glisser un membre d'un groupe pivoté/agrandi suit le pointeur.
      const local = stageDeltaToLayerDelta(sequence, hit, t, dx / zoom, dy / zoom);
      actions.setValues(hit.id, { x: Math.round(s0.x + local.dx), y: Math.round(s0.y + local.dy) }, { record: false });
    });
  };

  const onDrop = (e: DragEvent) => {
    const assetId = e.dataTransfer.getData(ASSET_DRAG_TYPE);
    const asset = findAsset(store.getState().project, assetId);
    if (!asset) return;
    e.preventDefault();
    actions.addAssetLayer(asset, toStage(e));
  };

  /** Désactive les outils propres à la scène (tracés, loupe). */
  const clearLocalTools = () => {
    setLoupeActive(false);
    setPathToolActive(false);
    setRoughToolActive(false);
    setCropToolActive(false);
    setMaskToolActive(false);
    setPanelToolActive(false);
    setPolygonDraft(null);
  };

  /** Désactive tous les outils/la loupe (clic dans le vide, ou avant d'en activer un autre). */
  const clearTools = () => {
    clearLocalTools();
    warp.deactivate();
    rig.deactivate();
  };

  // Déformer et Squelette peuvent aussi être activés depuis l'inspecteur : ils restent exclusifs entre eux et avec les autres outils.
  useEffect(() => {
    if (!warpTool.active) return;
    clearLocalTools();
    rig.deactivate();
  }, [warpTool.active, rig]);
  useEffect(() => {
    if (!rigTool.active) return;
    clearLocalTools();
    warp.deactivate();
  }, [rigTool.active, warp]);

  /**
   * Outil de déformation : à la première activation sur une image, crée son maillage par défaut
   * (proportionné à l'image) — c'est ce qui rend l'image « déformable ».
   */
  const toggleWarpTool = () => {
    const next = !warpTool.active;
    clearTools();
    if (!next || !selectedLayer || !canDeform(selectedLayer)) return;
    if (!selectedLayer.deform) {
      const asset = findAsset(project, selectedLayer.assetId);
      const aspect = asset?.width && asset.height ? asset.width / asset.height : selectedLayer.props.width / Math.max(1, selectedLayer.props.height);
      actions.updateLayer(selectedLayer.id, (l) => enableDeform(l, aspect));
      notify('Maillage créé : l’image est maintenant déformable (réglages dans l’inspecteur, section « Déformation »).');
    }
    warp.set({ active: true });
  };

  /** Outil Squelette : à la première activation sur une image, lui ajoute un squelette vide (et un maillage s'il n'en a pas). */
  const toggleRigTool = () => {
    const next = !rigTool.active;
    clearTools();
    if (!next) return;
    // Groupe sélectionné : squelette du groupe (cas multicouche), ses calques s'y rattachent.
    if (rigGroup) {
      if (!rigGroup.rig) {
        actions.updateGroupAnimation(rigGroup.id, enableGroupRig);
        rig.set({ mode: 'create', selectedBoneId: null });
        notify('Squelette ajouté au groupe : tracez les os sur la scène, puis rattachez chaque calque à ses os (inspecteur du calque, « Rattachement au squelette »).');
      } else if (rigTool.mode === 'weights') rig.set({ mode: 'setup' });
      rig.set({ active: true });
      return;
    }
    if (!selectedLayer || !canDeform(selectedLayer)) return;
    if (!selectedLayer.deform?.skeleton) {
      const asset = findAsset(project, selectedLayer.assetId);
      const aspect = asset?.width && asset.height ? asset.width / asset.height : selectedLayer.props.width / Math.max(1, selectedLayer.props.height);
      actions.updateLayer(selectedLayer.id, (l) => enableRig(l, aspect));
      rig.set({ mode: 'create', selectedBoneId: null });
      notify('Squelette ajouté : glissez sur l’image pour tracer les os (réglages dans l’inspecteur, section « Squelette »).');
    }
    rig.set({ active: true });
  };
  const drawToolActive = pathToolActive || roughToolActive || cropToolActive || maskToolActive || panelToolActive;

  /** Capture simple : une seule image PNG de toute la zone d'affichage, à l'instant courant de la tête de lecture. */
  const captureFrame = async () => {
    const renderer = rendererRef.current;
    if (!renderer) return;
    setCapturing('frame');
    try {
      const blob = await renderer.captureStage();
      downloadBlob(blob, `${folderNameFor(project.title)}-${Math.round(clock.time)}ms.png`);
    } catch (error) {
      notifyError(error, 'Capture de l’image');
    } finally {
      setCapturing(null);
    }
  };

  /** Génère un PNG par calque visible à l'instant courant (zone réduite à son recadrage/masque), empaquetés en zip. */
  const captureVisibleLayers = async () => {
    const renderer = rendererRef.current;
    if (!renderer) return;
    const t = clock.time;
    const visible = sequence.layers.filter((l) => isCapturableKind(l.kind) && computeLayerState(l, t).active);
    if (visible.length === 0) return notify('Aucun calque visible à capturer à cet instant.', 'error');
    setCapturing('layers');
    try {
      const usedNames = new Set<string>();
      const entries: { path: string; data: Blob }[] = [];
      for (const layer of visible) {
        const blob = await renderer.captureLayer(layer.id, t);
        if (!blob) continue;
        const base = layer.name.trim() || layer.kind;
        let path = `${base}.png`;
        for (let n = 2; usedNames.has(path); n++) path = `${base} (${n}).png`;
        usedNames.add(path);
        entries.push({ path, data: blob });
      }
      if (entries.length === 0) {
        return notify('Aucun calque n’a pu être capturé (contenu intégré, ou média d’une autre origine sans autorisation CORS).', 'error');
      }
      const zip = await createZip(entries);
      downloadBlob(zip, `${folderNameFor(project.title)}-calques-${Math.round(t)}ms.zip`);
      if (entries.length < visible.length) notify(`${entries.length}/${visible.length} calque(s) capturé(s) — voir le journal pour les autres.`, 'error');
    } catch (error) {
      notifyError(error, 'Capture des calques');
    } finally {
      setCapturing(null);
    }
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
          setCropToolActive(false);
          setMaskToolActive(false);
          setPanelToolActive(false);
          setPolygonDraft(null);
          warp.deactivate();
          rig.deactivate();
        }}
      >
        <div
          ref={frameRef}
          className={`canvas__frame${loupeActive ? ' canvas__frame--loupe' : ''}${drawToolActive ? ' canvas__frame--path' : ''}`}
          style={{ width: stageWidth * zoom, height: stageHeight * zoom }}
          onPointerDown={onPointerDown}
          onPointerMove={(e) => {
            if (magneticRef.current) magneticPointerMove(toStage(e));
            if (!polygonDraft) return;
            const cursor = toLayerLocal(polygonDraft.state, toStage(e));
            setPolygonDraft((d) => d && { ...d, cursor });
          }}
          onDoubleClick={() => {
            if (magneticRef.current) finishMagnetic();
            else if (polygonDraft) finishPolygon();
          }}
          onDragOver={(e) => e.dataTransfer.types.includes(ASSET_DRAG_TYPE) && e.preventDefault()}
          onDrop={onDrop}
        >
          <div ref={hostRef} className="canvas__host" style={{ transform: `scale(${zoom})` }} />
          <SelectionOverlay zoom={zoom} />
          {selectedLayer?.motionPath && <MotionPathOverlay d={selectedLayer.motionPath.d} zoom={zoom} stageWidth={stageWidth} stageHeight={stageHeight} />}
          {(pathToolActive || roughToolActive || panelToolActive) && (
            <svg className="canvas__path-draft" width={stageWidth * zoom} height={stageHeight * zoom} viewBox={`0 0 ${stageWidth} ${stageHeight}`}>
              <path ref={draftPathRef} />
            </svg>
          )}
          {roughToolActive && sketchToolbox && selectedLayer?.kind === 'rough' && (
            <SketchToolbox
              layer={selectedLayer}
              stage={project.stage}
              update={(fn) => actions.updateLayer(selectedLayer.id, fn)}
              mode={sketchMode}
              onModeChange={setSketchMode}
              bucket={bucket}
              onBucketChange={setBucket}
              referenceLayers={sequence.layers.filter((l) => isCapturableKind(l.kind)).map((l) => ({ id: l.id, name: l.name || l.kind }))}
              hasSelection={sketchSelection !== null}
              {...(selectionSummary ? { selectionSummary } : {})}
              selection={selectionOptions}
              onSelectionOptionsChange={setSelectionOptions}
              magneticDrafting={magneticRef.current !== null}
              onSelectionFill={() => applySelection(false)}
              onSelectionErase={() => applySelection(true)}
              onSelectionClear={() => setSketchSelection(null)}
              onClose={() => toggleSketchToolbox(false)}
            />
          )}
          {roughToolActive && sketchSelection && selectedLayer?.kind === 'rough' && <SketchSelectionOverlay layer={selectedLayer} d={sketchSelection.d} zoom={zoom} />}
          {magneticRef.current && <MagneticDraftOverlay lasso={magneticRef.current.lasso} scale={magneticRef.current.scale} zoom={zoom} stageWidth={stageWidth} stageHeight={stageHeight} />}
          {draftBox && <ShapeDraftOverlay box={draftBox} zoom={zoom} />}
          {polygonDraft && <PolygonDraftOverlay draft={polygonDraft} zoom={zoom} />}
          <WarpOverlay zoom={zoom} stageWidth={stageWidth} stageHeight={stageHeight} />
          <RigOverlay zoom={zoom} stageWidth={stageWidth} stageHeight={stageHeight} />
        </div>
      </div>
      <Loupe active={loupeActive} zoom={zoom} frameRef={frameRef} />
      <ShotCaption />
      <div className="canvas__toolbar">
        <select value={String(zoomChoice)} onChange={(e) => setZoomChoice(e.target.value === 'fit' ? 'fit' : Number(e.target.value))} aria-label="Zoom">
          <option value="fit">Ajuster ({Math.round(fitZoom * 100)} %)</option>
          {zoomChoice !== 'fit' && !ZOOM_LEVELS.includes(zoomChoice) && <option value={String(zoomChoice)}>{Math.round(zoomChoice * 100)} %</option>}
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
            const next = !loupeActive;
            clearTools();
            setLoupeActive(next);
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
            const next = !pathToolActive;
            clearTools();
            setPathToolActive(next);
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
            const next = !roughToolActive;
            clearTools();
            setRoughToolActive(next);
          }}
          title="Croquis : esquissez à la souris ou au doigt sur le calque croquis sélectionné"
        >
          ✏️ Croquis
        </button>
        {roughToolActive && (
          <button
            type="button"
            className={sketchToolbox ? 'active' : ''}
            aria-pressed={sketchToolbox}
            onClick={() => toggleSketchToolbox(!sketchToolbox)}
            title="Afficher ou masquer la boîte à outils du croquis (calques liés, outils, pinceaux)"
          >
            🧰 Outils
          </button>
        )}
        <button
          type="button"
          className={cropToolActive ? 'active' : ''}
          disabled={!selectedLayer || selectedLayer.locked}
          onClick={() => {
            const next = !cropToolActive;
            clearTools();
            setCropToolActive(next);
          }}
          title="Recadrage : dessinez à la souris ou au doigt la boîte de la forme de recadrage (active/ajuste le recadrage du calque sélectionné)"
        >
          ⬚ Recadrage (tracé)
        </button>
        <button
          type="button"
          className={maskToolActive ? 'active' : ''}
          disabled={!selectedLayer || selectedLayer.locked}
          onClick={() => {
            const next = !maskToolActive;
            clearTools();
            setMaskToolActive(next);
          }}
          title="Masque : dessinez à la souris ou au doigt la boîte de la forme du masque — ou, si la forme est « Polygone personnalisé », cliquez chaque sommet puis double-cliquez/Entrée pour terminer"
        >
          🎭 Masque (tracé)
        </button>
        <button
          type="button"
          className={panelToolActive ? 'active' : ''}
          disabled={!selectedLayer || selectedLayer.locked || selectedLayer.kind !== 'panel'}
          onClick={() => {
            const next = !panelToolActive;
            clearTools();
            setPanelToolActive(next);
          }}
          title="Forme du panneau : tracez à main levée le contour du panneau sélectionné — ou, si sa forme est « Polygone personnalisé », cliquez chaque sommet puis double-cliquez/Entrée pour terminer"
        >
          ▱ Forme du panneau
        </button>
        <button
          type="button"
          className={warpTool.active ? 'active' : ''}
          disabled={!selectedLayer || selectedLayer.locked || !canDeform(selectedLayer)}
          onClick={toggleWarpTool}
          title="Déformer : manipulez le maillage de l’image sélectionnée (points du maillage, ou points souples à influence progressive) — Échap pour quitter"
        >
          🕸 Déformer
        </button>
        {warpTool.active && selectedLayer?.deform && (
          <>
            <select value={warpTool.mode} onChange={(e) => warp.setMode(e.target.value as 'direct' | 'soft')} aria-label="Mode de déformation">
              <option value="direct">Points du maillage</option>
              <option value="soft">Points souples</option>
            </select>
            <label className="checkbox" title="Masquer la grille pour juger le résultat">
              <input type="checkbox" checked={warpTool.showMesh} onChange={(e) => warp.set({ showMesh: e.target.checked })} />
              Maillage
            </label>
          </>
        )}
        <button
          type="button"
          className={rigTool.active ? 'active' : ''}
          disabled={rigGroup ? false : !selectedLayer || selectedLayer.locked || !canDeform(selectedLayer)}
          onClick={toggleRigTool}
          title="Squelette : tracez les os de l’image sélectionnée (ou du groupe sélectionné), ajustez-les, posez-les, peignez leur influence, posez des cibles IK — Échap pour quitter"
        >
          🦴 Squelette
        </button>
        {rigTool.active && (selectedLayer?.deform?.skeleton || rigGroup?.rig) && (
          <select value={rigTool.mode} onChange={(e) => rig.set({ mode: e.target.value as RigMode })} aria-label="Mode du squelette">
            {RIG_MODES.filter((m) => !(rigGroup && m === 'weights')).map((m) => (
              <option key={m} value={m}>
                {RIG_MODE_LABELS[m]}
              </option>
            ))}
          </select>
        )}
        {polygonDraft && (
          <>
            <button type="button" disabled={polygonDraft.points.length < 3} onClick={finishPolygon} title="Terminer le polygone (Entrée)">
              ✓ Terminer ({polygonDraft.points.length} pts)
            </button>
            <button type="button" onClick={() => setPolygonDraft(null)} title="Annuler le tracé (Échap)">
              ✕ Annuler le tracé
            </button>
          </>
        )}
        <span className="timeline__sep" />
        <button
          type="button"
          disabled={capturing !== null}
          onClick={() => void captureFrame()}
          title="Capturer toute la zone d'affichage à l'instant courant, en PNG (résolution native du projet)"
        >
          {capturing === 'frame' ? 'Capture…' : '📷 Capturer l’image'}
        </button>
        <button
          type="button"
          disabled={capturing !== null}
          onClick={() => void captureVisibleLayers()}
          title="Générer un PNG par calque visible à l'instant courant (cadré sur sa zone visible — recadrage/masque compris), empaquetés en zip"
        >
          {capturing === 'layers' ? 'Capture…' : '🖼 Capturer les calques'}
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

/**
 * Boîte en cours de tracé (outil recadrage/masque) : même transform que `SelectionOverlay` (le repère
 * du calque, figé au départ du geste), avec un rectangle interne positionné dans ce repère local —
 * reste donc correctement aligné même si le calque est pivoté/mis à l'échelle.
 */
/** Contour magnétique en cours (coordonnées de l'image analysée ÷ `scale` = scène) et ses ancres. */
function MagneticDraftOverlay({ lasso, scale, zoom, stageWidth, stageHeight }: { lasso: MagneticLasso; scale: number; zoom: number; stageWidth: number; stageHeight: number }) {
  const points = lasso.points.map((p) => `${(p.x / scale).toFixed(1)},${(p.y / scale).toFixed(1)}`).join(' ');
  const size = 6 / zoom;
  return (
    <svg className="magnetic-draft" width={stageWidth * zoom} height={stageHeight * zoom} viewBox={`0 0 ${stageWidth} ${stageHeight}`}>
      <polyline points={points} className="magnetic-draft__path" />
      {lasso.anchors.map((a, i) => (
        <rect key={i} x={a.x / scale - size / 2} y={a.y / scale - size / 2} width={size} height={size} className={`magnetic-draft__anchor${i === 0 ? ' magnetic-draft__anchor--start' : ''}`} />
      ))}
    </svg>
  );
}

function ShapeDraftOverlay({ box, zoom }: { box: { state: LayerState; a: Point; b: Point }; zoom: number }) {
  const { state: s, a, b } = box;
  const left = Math.min(a.x, b.x) * zoom;
  const top = Math.min(a.y, b.y) * zoom;
  const width = Math.abs(b.x - a.x) * zoom;
  const height = Math.abs(b.y - a.y) * zoom;
  return (
    <div
      className="shape-draft"
      style={{
        width: s.width * zoom,
        height: s.height * zoom,
        transform: `translate(${s.x * zoom}px, ${s.y * zoom}px) rotate(${s.rotation}deg) scale(${s.scale})`,
      }}
    >
      <div className="shape-draft__box" style={{ left, top, width, height }} />
    </div>
  );
}

/**
 * Polygone personnalisé en cours de tracé (masque « custom ») : les sommets déjà posés, reliés par
 * une ligne brisée, plus le segment courant jusqu'au curseur (aperçu, pas encore un sommet).
 */
function PolygonDraftOverlay({ draft, zoom }: { draft: { state: LayerState; points: Point[]; cursor: Point | null }; zoom: number }) {
  const { state: s, points, cursor } = draft;
  const preview = cursor ? [...points, cursor] : points;
  return (
    <div
      className="shape-draft"
      style={{
        width: s.width * zoom,
        height: s.height * zoom,
        transform: `translate(${s.x * zoom}px, ${s.y * zoom}px) rotate(${s.rotation}deg) scale(${s.scale})`,
      }}
    >
      <svg className="shape-draft__polygon" width={s.width * zoom} height={s.height * zoom} viewBox={`0 0 ${s.width} ${s.height}`} preserveAspectRatio="none">
        <polyline points={preview.map((p) => `${p.x},${p.y}`).join(' ')} />
        {points.map((p, i) => (
          <circle key={i} cx={p.x} cy={p.y} r={4 / zoom} />
        ))}
      </svg>
    </div>
  );
}

/**
 * Guide d'édition : le plan du découpage sous la tête de lecture (titre et description), sous la scène
 * — on lit ce que la scène doit contenir pendant qu'on la compose. Clic : sélectionne le plan pour
 * l'éditer. Rien sans découpage. Composant isolé (re-rendu à chaque image).
 */
function ShotCaption() {
  const { store } = useSession();
  const sequence = useEditor(selectSequence);
  const { time } = useClock();
  if (sequence.shots.length === 0) return null;
  const range = shotAt(sequence, time);
  if (!range) return null;
  return (
    <button type="button" className="canvas__shot" onClick={() => store.selectShot(range.shot.id)} title="Plan du découpage à la tête de lecture — cliquer pour l’éditer">
      <span className="canvas__shot-label">
        🎬 {range.index + 1}/{shotRanges(sequence).length} · {range.shot.framing ? `${SHOT_FRAMING_LABELS[range.shot.framing].short} · ` : ''}
        {shotLabel(range)}
      </span>
      <span className="canvas__shot-text">{[range.shot.goal && `🎯 ${range.shot.goal}`, range.shot.text].filter(Boolean).join(' — ') || 'Pas encore de description.'}</span>
    </button>
  );
}

/**
 * Cadre de sélection : suit la tête de lecture (re-rendu à chaque image, composant isolé). Pour un
 * calque, à sa position réelle (groupe compris) ; pour un groupe sélectionné, son cadre transformé
 * (déplaçable à la souris, voir `onPointerDown`).
 */
function SelectionOverlay({ zoom }: { zoom: number }) {
  const layer = useEditor(selectLayer);
  const group = useEditor(selectGroup);
  const sequence = useEditor(selectSequence);
  const { time } = useClock();
  if (group && !layer) {
    const g = computeGroupProps(group, time);
    return (
      <div
        className="selection selection--group"
        style={{
          width: g.width * zoom,
          height: g.height * zoom,
          transform: `translate(${g.x * zoom}px, ${g.y * zoom}px) rotate(${g.rotation}deg) scale(${g.scale})`,
          outlineColor: group.color,
        }}
      />
    );
  }
  if (!layer || layer.kind === 'audio') return null;
  const s = computeLayerStateInSequence(sequence, layer, time);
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
    // Un canevas cloné est vide : on recopie l'image courante de chaque image déformée.
    const canvases = source.querySelectorAll('canvas');
    clone.querySelectorAll('canvas').forEach((c, i) => {
      const original = canvases[i];
      if (!original || original.width === 0 || original.height === 0) return;
      c.width = original.width;
      c.height = original.height;
      c.getContext('2d')?.drawImage(original, 0, 0);
    });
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
