import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent as ReactDragEvent, type PointerEvent as ReactPointerEvent } from 'react';
import {
  ANIMATABLE_PROPS,
  isAnimated,
  KEYFRAME_EPSILON,
  keyframeTimes,
  moveKeyframesAt,
  moveLayerInTime,
  moveLayerKeyframe,
  moveShotStart,
  effectiveShotIds,
  setShotLink,
  shotLabel,
  shotRanges,
  shotSlugline,
  SHOT_FRAMING_LABELS,
  SHOT_STATUS_LABELS,
  reorderGroup,
  reorderLayer,
  removeLayerFromGroup,
  setLayerRange,
  shiftGroupInTime,
  removeGroupAndLayers,
  updateGroup,
  updateGroupLayers,
  updateMarker,
  removeMarker,
  type AnimatableProp,
  type Asset,
  type Group,
  type Layer,
  type Sequence,
  type ShotLinkTarget,
} from '@turbomedia/core';
import { startDrag } from '../components/drag';
import { NumberField } from '../components/fields';
import { notify } from '../components/notify';
import { ASSET_ICONS, formatTime } from '../components/format';
import { PINCH_SLOP, twoFingers } from '../components/touch';
import { selectSequence, useAssetUrlsVersion, useClock, useEditor, useSession, useThumbnailsVersion, type EditorSession } from '../state/context';
import type { Thumbnail } from '../state/thumbnails';

const LABEL_WIDTH = 230;
const MIN_PPS = 10;
const MAX_PPS = 800;
const SNAP_PX = 8;
const TICK_STEPS = [50, 100, 250, 500, 1000, 2000, 5000, 10_000, 30_000, 60_000];
const MIN_ROW_HEIGHT = 20;
const MAX_ROW_HEIGHT = 72;
const DEFAULT_ROW_HEIGHT = 28;

/** Style avec la variable CSS `--tl-row-h` : plus simple qu'un cast à chaque usage. */
type GridStyle = CSSProperties & { '--tl-row-h'?: string };

const PROP_LABELS: Record<AnimatableProp, string> = {
  x: 'Position X',
  y: 'Position Y',
  width: 'Largeur',
  height: 'Hauteur',
  rotation: 'Rotation',
  scale: 'Échelle',
  opacity: 'Opacité',
  volume: 'Volume',
  pan: 'Pan (balance)',
  progress: 'Progression (trajectoire)',
  maskX0: 'Masque — gauche',
  maskY0: 'Masque — haut',
  maskX1: 'Masque — droite',
  maskY1: 'Masque — bas',
  maskFeather: 'Masque — adoucissement',
  shakeIntensity: 'Tremblement — intensité',
  shakeSpeed: 'Tremblement — vitesse',
  blinkAmount: 'Clignotement — intensité',
  blinkSpeed: 'Clignotement — vitesse',
  blinkChaos: 'Clignotement — irrégularité',
  chromaAmount: 'Aberration chromatique',
  hue: 'Teinte',
  saturation: 'Saturation',
  lightness: 'Luminosité (HSL)',
  contrast: 'Contraste',
  exposure: 'Exposition',
};

/** Conversion temps ↔ pixels et magnétisme (tête de lecture, points d'arrêt, bornes). Alt désactive le magnétisme. */
interface Scale {
  toPx: (ms: number) => number;
  toMs: (px: number) => number;
  snap: (ms: number, disabled: boolean) => number;
  /** Début magnétisé d'un intervalle : le début, sinon la fin, accroche un repère. */
  snapRange: (start: number, length: number, disabled: boolean) => number;
}

function createScale(pps: number, sequence: Sequence, playhead: () => number): Scale {
  const toPx = (ms: number) => (ms / 1000) * pps;
  const toMs = (px: number) => (px / pps) * 1000;
  const fixedAnchors = [0, sequence.duration, ...sequence.markers.map((m) => m.t)];
  const round = (ms: number) => Math.max(0, Math.round(ms / 10) * 10);
  const anchorNear = (ms: number): number | null => {
    const closest = [playhead(), ...fixedAnchors].reduce((best, a) => (Math.abs(a - ms) < Math.abs(best - ms) ? a : best), Number.POSITIVE_INFINITY);
    return Math.abs(toPx(closest - ms)) <= SNAP_PX ? closest : null;
  };
  const snap = (ms: number, disabled: boolean) => (disabled ? round(ms) : (anchorNear(ms) ?? round(ms)));
  const snapRange = (start: number, length: number, disabled: boolean) => {
    if (disabled) return round(start);
    const startAnchor = anchorNear(start);
    if (startAnchor !== null) return startAnchor;
    const endAnchor = anchorNear(start + length);
    return endAnchor !== null ? Math.max(0, endAnchor - length) : round(start);
  };
  return { toPx, toMs, snap, snapRange };
}

/** Geste continu : l'historique n'est alimenté qu'au premier mouvement réel. */
function recordedDrag(session: EditorSession, e: ReactPointerEvent, onMove: (dx: number, ev: PointerEvent) => void, onEnd?: (moved: boolean) => void) {
  let recorded = false;
  startDrag(
    e,
    (dx, _dy, ev) => {
      if (!recorded) {
        session.store.checkpoint();
        recorded = true;
      }
      onMove(dx, ev);
    },
    (moved) => onEnd?.(moved),
  );
}

/** Type MIME du glisser-déposer d'un calque/groupe (par son nom) vers un plan de la piste « Découpage », pour l'y lier. */
const SHOT_LINK_MIME = 'application/x-turbomedia-shot-link';

/** Rend le libellé d'une ligne glissable vers un plan (lien au découpage) — souris/stylet, le tactile passe par l'inspecteur. */
function shotLinkDragProps(target: ShotLinkTarget, enabled: boolean) {
  if (!enabled) return {};
  return {
    draggable: true,
    onDragStart: (e: ReactDragEvent) => {
      e.dataTransfer.setData(SHOT_LINK_MIME, JSON.stringify(target));
      e.dataTransfer.effectAllowed = 'link';
    },
  };
}

/**
 * Contexte « découpage » transmis aux lignes de la timeline : numéro affiché de chaque plan (badges des
 * barres) et plan sélectionné dont on met les éléments liés en évidence (`null` si aucun plan n'est
 * sélectionné ou s'il n'a encore aucun lien — rien n'est alors estompé).
 */
interface ShotContext {
  numbers: ReadonlyMap<string, number>;
  focusShotId: string | null;
}

function ShotBadge({ ids, numbers }: { ids: readonly string[] | undefined; numbers: ReadonlyMap<string, number> }) {
  const shown = (ids ?? []).map((id) => numbers.get(id)).filter((n): n is number => n !== undefined).sort((a, b) => a - b);
  if (shown.length === 0) return null;
  return (
    <span className="tl-bar__shots" title={`Lié au${shown.length > 1 ? 'x' : ''} plan${shown.length > 1 ? 's' : ''} ${shown.join(', ')} du découpage`}>
      🎬 {shown.join(',')}
    </span>
  );
}

/** Un calque seul, ou un bloc de groupe entier (toujours contigu — voir `Group` dans `@turbomedia/core`), dans l'ordre d'affichage (premier plan en tête). */
type TimelineRow = { kind: 'layer'; layer: Layer } | { kind: 'group'; group: Group; members: Layer[] };

function buildTimelineRows(layersFrontFirst: readonly Layer[], groups: readonly Group[]): TimelineRow[] {
  const groupById = new Map(groups.map((g) => [g.id, g]));
  const rows: TimelineRow[] = [];
  let i = 0;
  while (i < layersFrontFirst.length) {
    const layer = layersFrontFirst[i]!;
    const group = layer.groupId ? groupById.get(layer.groupId) : undefined;
    if (!group) {
      rows.push({ kind: 'layer', layer });
      i++;
      continue;
    }
    const members: Layer[] = [];
    while (i < layersFrontFirst.length && layersFrontFirst[i]!.groupId === group.id) {
      members.push(layersFrontFirst[i]!);
      i++;
    }
    rows.push({ kind: 'group', group, members });
  }
  return rows;
}

export function Timeline() {
  const session = useSession();
  const { clock, actions, store } = session;
  const sequence = useEditor(selectSequence);
  const multiSelected = useEditor((s) => s.multiSelectedLayerIds);
  const assets = useEditor((s) => s.project.assets);
  const assetById = useMemo(() => new Map(assets.map((a) => [a.id, a])), [assets]);
  const [pps, setPps] = useState(100);
  const [rowHeight, setRowHeight] = useState(DEFAULT_ROW_HEIGHT);
  const [razorActive, setRazorActive] = useState(false);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const scrollRef = useRef<HTMLDivElement>(null);
  const scale = createScale(pps, sequence, () => clock.time);
  const trackWidth = Math.max(scale.toPx(sequence.duration), 200);

  // Ctrl + molette : zoom horizontal (écouteur natif pour pouvoir annuler le défilement).
  useEffect(() => {
    const el = scrollRef.current!;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      setPps((p) => Math.min(MAX_PPS, Math.max(MIN_PPS, p * (e.deltaY < 0 ? 1.15 : 1 / 1.15))));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const ppsRef = useRef(pps);
  ppsRef.current = pps;
  /** Pincement en cours : l'instant `ms` doit rester sous le milieu des doigts (abscisse écran `clientX`). */
  const pinchAnchorRef = useRef<{ ms: number; clientX: number } | null>(null);

  const applyPinchAnchor = () => {
    const anchor = pinchAnchorRef.current;
    const el = scrollRef.current;
    if (!anchor || !el) return;
    pinchAnchorRef.current = null;
    const left = el.getBoundingClientRect().left + el.clientLeft;
    el.scrollLeft = LABEL_WIDTH + (anchor.ms / 1000) * ppsRef.current - (anchor.clientX - left);
  };

  useLayoutEffect(applyPinchAnchor, [pps]);

  // Pincement à deux doigts : zoom horizontal centré sur les doigts ; glisser à deux doigts pour défiler.
  useEffect(() => {
    const el = scrollRef.current!;
    let pinch: { distance: number; pps: number; midX: number; midY: number; ms: number; scrollTop: number; started: boolean } | null = null;
    const onStart = (e: TouchEvent) => {
      if (e.touches.length !== 2) {
        pinch = null;
        return;
      }
      const { mid, distance } = twoFingers(e.touches);
      const left = el.getBoundingClientRect().left + el.clientLeft;
      const ms = ((mid.x - left + el.scrollLeft - LABEL_WIDTH) / ppsRef.current) * 1000;
      pinch = { distance, pps: ppsRef.current, midX: mid.x, midY: mid.y, ms, scrollTop: el.scrollTop, started: false };
    };
    const onMove = (e: TouchEvent) => {
      if (!pinch || e.touches.length !== 2) return;
      e.preventDefault();
      const { mid, distance } = twoFingers(e.touches);
      if (!pinch.started) {
        if (Math.abs(distance - pinch.distance) < PINCH_SLOP && Math.hypot(mid.x - pinch.midX, mid.y - pinch.midY) < PINCH_SLOP) return;
        pinch.started = true;
      }
      el.scrollTop = pinch.scrollTop - (mid.y - pinch.midY);
      const next = Math.min(MAX_PPS, Math.max(MIN_PPS, (pinch.pps * distance) / pinch.distance));
      pinchAnchorRef.current = { ms: pinch.ms, clientX: mid.x };
      if (Math.abs(next - ppsRef.current) < 1e-3) applyPinchAnchor();
      else setPps(next);
    };
    const onEnd = (e: TouchEvent) => {
      if (e.touches.length !== 2) pinch = null;
    };
    el.addEventListener('touchstart', onStart, { passive: true });
    el.addEventListener('touchmove', onMove, { passive: false });
    el.addEventListener('touchend', onEnd);
    el.addEventListener('touchcancel', onEnd);
    return () => {
      el.removeEventListener('touchstart', onStart);
      el.removeEventListener('touchmove', onMove);
      el.removeEventListener('touchend', onEnd);
      el.removeEventListener('touchcancel', onEnd);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const fit = () => {
    const width = (scrollRef.current?.clientWidth ?? 800) - LABEL_WIDTH - 24;
    setPps(Math.min(MAX_PPS, Math.max(MIN_PPS, width / (sequence.duration / 1000))));
  };

  const toggleExpanded = (id: string) =>
    setExpanded((set) => {
      const next = new Set(set);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const layersFrontFirst = [...sequence.layers].reverse();
  const rows = buildTimelineRows(layersFrontFirst, sequence.groups);
  const selectedShotId = useEditor((s) => s.selectedShotId);
  const shotNumbers = useMemo(() => new Map(shotRanges(sequence).map((r) => [r.shot.id, r.index + 1])), [sequence]);
  const focusHasLinks = !!selectedShotId && (sequence.layers.some((l) => l.shotIds?.includes(selectedShotId)) || sequence.groups.some((g) => g.shotIds?.includes(selectedShotId)));
  const shotContext: ShotContext = { numbers: shotNumbers, focusShotId: focusHasLinks ? selectedShotId : null };

  return (
    <section className="timeline">
      <div className="timeline__toolbar">
        <PlayControls />
        <span className="timeline__sep" />
        <label className="inline-field">
          Durée
          <NumberField value={sequence.duration} scale={0.001} precision={3} step={0.5} min={100} suffix="s" onCommit={(d) => actions.updateSequence((s) => ({ ...s, duration: Math.round(d) }))} />
        </label>
        <button type="button" onClick={() => actions.addMarkerAtPlayhead()} title="Point d’arrêt turbomédia à la tête de lecture (M)">
          ⏸ Point d’arrêt
        </button>
        <button
          type="button"
          className={razorActive ? 'active' : ''}
          onClick={() => setRazorActive((v) => !v)}
          title="Outil lame : cliquez (ou touchez) un élément pour le couper en deux à cet endroit"
        >
          🪒 Lame
        </button>
        {multiSelected.length >= 2 && (
          <button type="button" onClick={() => actions.groupSelectedLayers()} title="Grouper les calques sélectionnés (Ctrl+G)">
            🗂 Grouper ({multiSelected.length})
          </button>
        )}
        {multiSelected.length > 0 && (
          <button type="button" onClick={() => store.clearMultiSelect()} title="Vider la sélection multiple">
            ✕ ({multiSelected.length})
          </button>
        )}
        <div className="spacer" />
        <label className="inline-field" title="Ctrl + molette, ou pincement à deux doigts sur la timeline">
          Zoom
          <input type="range" min={MIN_PPS} max={MAX_PPS} value={pps} onChange={(e) => setPps(Number(e.target.value))} />
        </label>
        <button type="button" onClick={fit}>
          Ajuster
        </button>
        <label className="inline-field" title="Hauteur des pistes : agrandit le contenu (miniatures, formes d'onde) sans changer le zoom temporel">
          Hauteur
          <input type="range" min={MIN_ROW_HEIGHT} max={MAX_ROW_HEIGHT} value={rowHeight} onChange={(e) => setRowHeight(Number(e.target.value))} />
        </label>
      </div>

      <div ref={scrollRef} className="timeline__scroll">
        <div className="timeline__grid" style={{ width: LABEL_WIDTH + trackWidth + 24, '--tl-row-h': `${rowHeight}px` } as GridStyle}>
          <Ruler sequence={sequence} scale={scale} />
          {rows.map((row, i) =>
            row.kind === 'group' ? (
              <GroupRows
                key={row.group.id}
                group={row.group}
                members={row.members}
                assetById={assetById}
                scale={scale}
                isFront={i === 0}
                isBack={i === rows.length - 1}
                razorActive={razorActive}
                expandedLayerIds={expanded}
                onToggleLayerExpanded={toggleExpanded}
                shots={shotContext}
              />
            ) : (
              <LayerRows
                key={row.layer.id}
                layer={row.layer}
                asset={row.layer.assetId ? assetById.get(row.layer.assetId) : undefined}
                scale={scale}
                expanded={expanded.has(row.layer.id)}
                onToggleExpanded={() => toggleExpanded(row.layer.id)}
                isFront={i === 0}
                isBack={i === rows.length - 1}
                razorActive={razorActive}
                shots={shotContext}
              />
            ),
          )}
          {sequence.layers.length === 0 && <div className="timeline__empty">Ajoutez une ressource (double-clic) ou un texte pour créer un calque.</div>}
          <ShotTrack sequence={sequence} scale={scale} razorActive={razorActive} />
          {sequence.markers.map((m) => (
            <div key={m.id} className="timeline__marker-line" style={{ left: LABEL_WIDTH + scale.toPx(m.t) }} />
          ))}
          <div className="timeline__end-line" style={{ left: LABEL_WIDTH + scale.toPx(sequence.duration) }} />
          <Playhead scale={scale} />
        </div>
      </div>
    </section>
  );
}

function PlayControls() {
  const { clock } = useSession();
  const { time, playing } = useClock();
  const duration = useEditor((s) => selectSequence(s).duration);
  return (
    <>
      <button type="button" className="icon-button" onClick={() => clock.seek(0)} title="Début (Début)">
        ⏮
      </button>
      <button type="button" className="icon-button play-button" onClick={() => clock.toggle()} title="Lecture / pause (Espace)">
        {playing ? '⏸' : '▶'}
      </button>
      <span className="timecode">
        {formatTime(time)} <span className="muted">/ {formatTime(duration)}</span>
      </span>
    </>
  );
}

function Playhead({ scale }: { scale: Scale }) {
  const { time } = useClock();
  return <div className="timeline__playhead" style={{ left: LABEL_WIDTH + scale.toPx(time) }} />;
}

// ─── Règle & points d'arrêt ───────────────────────────────────────────────────

function Ruler({ sequence, scale }: { sequence: Sequence; scale: Scale }) {
  const session = useSession();
  const { clock, store, actions } = session;
  const selectedMarkerId = useEditor((s) => s.selectedMarkerId);
  const trackRef = useRef<HTMLDivElement>(null);

  const step = TICK_STEPS.find((s) => scale.toPx(s) >= 70) ?? 60_000;
  const ticks: number[] = [];
  for (let t = 0; t <= sequence.duration; t += step) ticks.push(t);

  const timeAt = (clientX: number) => scale.toMs(clientX - trackRef.current!.getBoundingClientRect().left);

  const scrub = (e: ReactPointerEvent) => {
    if (e.button !== 0) return;
    clock.pause();
    clock.seek(timeAt(e.clientX));
    startDrag(e, (_dx, _dy, ev) => clock.seek(timeAt(ev.clientX)));
  };

  const dragMarker = (e: ReactPointerEvent, markerId: string, t0: number) => {
    e.stopPropagation();
    store.selectMarker(markerId);
    recordedDrag(session, e, (dx, ev) => {
      const t = Math.min(sequence.duration, scale.snap(t0 + scale.toMs(dx), ev.altKey));
      actions.updateSequence((s) => updateMarker(s, markerId, { t }), { record: false });
    });
  };

  return (
    <div className="tl-row tl-ruler">
      <div className="tl-label tl-label--ruler">Temps</div>
      <div ref={trackRef} className="tl-track tl-ruler__track" onPointerDown={scrub}>
        {ticks.map((t) => (
          <span key={t} className="tl-tick" style={{ left: scale.toPx(t) }}>
            {t % 1000 === 0 ? `${t / 1000}s` : `${(t / 1000).toFixed(step < 100 ? 2 : 1)}`}
          </span>
        ))}
        {sequence.markers.map((m, i) => (
          <span
            key={m.id}
            className={`tl-marker${m.id === selectedMarkerId ? ' tl-marker--selected' : ''}`}
            style={{ left: scale.toPx(m.t) }}
            title={`Point d’arrêt #${i + 1}${m.label ? ` — ${m.label}` : ''} (double-clic pour supprimer)`}
            onPointerDown={(e) => dragMarker(e, m.id, m.t)}
            onDoubleClick={() => actions.updateSequence((s) => removeMarker(s, m.id))}
          >
            {i + 1}
          </span>
        ))}
      </div>
    </div>
  );
}

// ─── Découpage ────────────────────────────────────────────────────────────────

const SHOT_TRACK_EXPANDED_KEY = 'turbomedia.shotTrackExpanded';

/**
 * Piste « Découpage » (voir `Shot`) : collée en bas de la timeline (`position: sticky`), toujours
 * visible quel que soit le nombre de calques, puisqu'elle sert de repère à toute la séquence. Jamais
 * rendue par le player. Repliée : les plans en bandeau compact (titres) ; dépliée : titres et
 * descriptions. On coupe à la tête de lecture (bouton, touche K) ou avec l'outil lame sur la piste, on
 * glisse la bordure gauche d'un plan pour déplacer la coupe, on supprime un plan (Suppr) pour le
 * fusionner avec son voisin.
 */
function ShotTrack({ sequence, scale, razorActive }: { sequence: Sequence; scale: Scale; razorActive: boolean }) {
  const session = useSession();
  const { store, clock, actions } = session;
  const selectedShotId = useEditor((s) => s.selectedShotId);
  const selectedLayerId = useEditor((s) => s.selectedLayerId);
  const selectedGroupId = useEditor((s) => s.selectedGroupId);
  const [expanded, setExpanded] = useState(() => localStorage.getItem(SHOT_TRACK_EXPANDED_KEY) !== '0');
  const [dropShotId, setDropShotId] = useState<string | null>(null);
  const ranges = shotRanges(sequence);
  // Plans de l'élément sélectionné dans la timeline (liens hérités du groupe compris), mis en évidence.
  const selectedLayer = selectedLayerId ? sequence.layers.find((l) => l.id === selectedLayerId) : undefined;
  const highlighted = new Set(
    selectedGroupId ? (sequence.groups.find((g) => g.id === selectedGroupId)?.shotIds ?? []) : selectedLayer ? effectiveShotIds(sequence, selectedLayer) : [],
  );
  const linkCount = (shotId: string) => {
    const groups = sequence.groups.filter((g) => g.shotIds?.includes(shotId));
    return sequence.layers.filter((l) => l.shotIds?.includes(shotId) || groups.some((g) => g.id === l.groupId)).length;
  };

  const onDragOver = (e: ReactDragEvent, shotId: string) => {
    if (!e.dataTransfer.types.includes(SHOT_LINK_MIME)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'link';
    if (dropShotId !== shotId) setDropShotId(shotId);
  };
  const onDrop = (e: ReactDragEvent, shotId: string, label: string) => {
    setDropShotId(null);
    const raw = e.dataTransfer.getData(SHOT_LINK_MIME);
    if (!raw) return;
    e.preventDefault();
    const target = JSON.parse(raw) as ShotLinkTarget;
    actions.updateSequence((s) => setShotLink(s, target, shotId, true));
    notify(`Lié au plan « ${label} ».`);
  };

  const toggleExpanded = () =>
    setExpanded((value) => {
      localStorage.setItem(SHOT_TRACK_EXPANDED_KEY, value ? '0' : '1');
      return !value;
    });

  const timeAt = (e: ReactPointerEvent) => {
    const track = (e.currentTarget as HTMLElement).closest('.tl-track') as HTMLElement;
    return scale.toMs(e.clientX - track.getBoundingClientRect().left);
  };

  const onShotPointerDown = (e: ReactPointerEvent, shotId: string) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    const t = timeAt(e);
    if (razorActive) return actions.splitShotAtTime(scale.snap(t, e.altKey));
    store.selectShot(shotId);
    clock.pause();
    clock.seek(t);
  };

  /** Bordure gauche d'un plan : déplace la coupe (bornée par `moveShotStart`), magnétisée comme les calques. */
  const dragCut = (e: ReactPointerEvent, shotId: string, start0: number) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    store.selectShot(shotId);
    recordedDrag(session, e, (dx, ev) => {
      actions.updateSequence((s) => moveShotStart(s, shotId, scale.snap(start0 + scale.toMs(dx), ev.altKey)), { record: false });
    });
  };

  return (
    <div className={`tl-row tl-shots${expanded ? ' tl-shots--expanded' : ''}`}>
      <div className="tl-label tl-shots__label">
        <button type="button" className="tl-expand" onClick={toggleExpanded} title={expanded ? 'Replier le découpage' : 'Déplier le découpage (descriptions)'}>
          {expanded ? '▾' : '▸'}
        </button>
        <span className="tl-kind">🎬</span>
        <span className="tl-name">Découpage{ranges.length > 0 ? ` (${ranges.length})` : ''}</span>
        <span className="tl-buttons">
          <button type="button" onClick={() => actions.splitShotAtPlayhead()} title="Couper le plan à la tête de lecture (K)">
            ✂ Couper
          </button>
        </span>
      </div>
      <div className="tl-track" onPointerDown={(e) => e.button === 0 && ranges.length === 0 && actions.startShots()}>
        {ranges.length === 0 && <span className="tl-shots__empty">Cliquez ici pour commencer un découpage de la séquence en plans (repères d’édition, jamais affichés au lecteur)</span>}
        {ranges.map((range) => {
          const { shot } = range;
          const label = shotLabel(range);
          const links = linkCount(shot.id);
          const framing = shot.framing ? SHOT_FRAMING_LABELS[shot.framing] : undefined;
          const status = shot.status ? SHOT_STATUS_LABELS[shot.status] : undefined;
          const slugline = shotSlugline(shot);
          const meta = [slugline, shot.characters?.join(', '), shot.mood].filter(Boolean).join(' · ');
          const tooltip = [
            `${label} — ${formatTime(range.start)} → ${formatTime(range.end)}`,
            [framing?.label, status && `Statut : ${status.label}`].filter(Boolean).join(' · '),
            meta,
            shot.goal && `Objectif : ${shot.goal}`,
            shot.text,
            links ? `🔗 ${links} calque${links > 1 ? 's' : ''} lié${links > 1 ? 's' : ''}` : '',
          ]
            .filter(Boolean)
            .join('\n\n');
          return (
            <div
              key={shot.id}
              className={`tl-shot${shot.id === selectedShotId ? ' tl-shot--selected' : ''}${range.index % 2 ? ' tl-shot--alt' : ''}${razorActive ? ' tl-bar--razor' : ''}${highlighted.has(shot.id) ? ' tl-shot--linked' : ''}${dropShotId === shot.id ? ' tl-shot--drop' : ''}`}
              style={{ left: scale.toPx(range.start), width: Math.max(2, scale.toPx(range.end - range.start)) }}
              onPointerDown={(e) => onShotPointerDown(e, shot.id)}
              onDragOver={(e) => onDragOver(e, shot.id)}
              onDragLeave={() => setDropShotId((id) => (id === shot.id ? null : id))}
              onDrop={(e) => onDrop(e, shot.id, label)}
              title={tooltip}
            >
              {range.index > 0 && <span className="tl-shot__cut" onPointerDown={(e) => dragCut(e, shot.id, range.start)} />}
              <span className="tl-shot__title">
                {status && <span className="tl-shot__status" style={{ background: status.color }} />}
                {framing && <span className="tl-shot__framing">{framing.short}</span>}
                <span className="tl-shot__name">{label}</span>
                {links > 0 && <span className="tl-shot__links">🔗{links}</span>}
              </span>
              {expanded && meta && <span className="tl-shot__meta">{meta}</span>}
              {expanded && shot.text && <span className="tl-shot__text">{shot.text}</span>}
              {shot.palette && (
                <span className="tl-shot__palette">
                  {shot.palette.map((color, i) => (
                    <span key={i} style={{ background: color }} />
                  ))}
                </span>
              )}
            </div>
          );
        })}
        <ShotTrackPlayhead scale={scale} />
      </div>
    </div>
  );
}

/** La tête de lecture de la timeline passe sous cette piste collée en bas : on la redessine dedans. */
function ShotTrackPlayhead({ scale }: { scale: Scale }) {
  const { time } = useClock();
  return <span className="tl-shots__playhead" style={{ left: scale.toPx(time) }} />;
}

// ─── Calques ──────────────────────────────────────────────────────────────────

interface LayerRowsProps {
  layer: Layer;
  asset: Asset | undefined;
  scale: Scale;
  expanded: boolean;
  onToggleExpanded: () => void;
  isFront: boolean;
  isBack: boolean;
  razorActive: boolean;
  /** Présent si ce calque appartient à un groupe (voir `GroupRows`) : remplace les boutons d'avancer/reculer — casseraient la contiguïté du groupe — par un retrait du groupe, et teinte le bord de la ligne. */
  group?: Group;
  shots: ShotContext;
}

/** Classe de mise en évidence d'une ligne vis-à-vis du plan sélectionné (voir `ShotContext`). */
function shotFocusClass(focusShotId: string | null, linked: (shotId: string) => boolean): string {
  if (!focusShotId) return '';
  return linked(focusShotId) ? ' tl-row--shot-linked' : ' tl-row--shot-dim';
}

function LayerRows({ layer, asset, scale, expanded, onToggleExpanded, isFront, isBack, razorActive, group, shots }: LayerRowsProps) {
  const session = useSession();
  const { store, clock, actions } = session;
  const selectedLayerId = useEditor((s) => s.selectedLayerId);
  const selectedKeyframe = useEditor((s) => s.selectedKeyframe);
  const multiSelected = useEditor((s) => s.multiSelectedLayerIds.includes(layer.id));
  const selected = selectedLayerId === layer.id;
  const animatedProps = ANIMATABLE_PROPS.filter((p) => isAnimated(layer, p));
  const update = (fn: (l: Layer) => Layer) => actions.updateLayer(layer.id, fn);
  const thumb = useAssetThumbnail(asset);
  const previewable = thumb?.kind === 'image' || thumb?.kind === 'video';
  const [hover, setHover] = useState<{ x: number; y: number } | null>(null);
  const [razorX, setRazorX] = useState<number | null>(null);

  /** Outil lame : coupe le calque à l'endroit cliqué/touché plutôt que de le déplacer/redimensionner. */
  const cutAt = (e: ReactPointerEvent) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    const track = (e.currentTarget as HTMLElement).closest('.tl-track') as HTMLElement;
    const t = scale.snap(scale.toMs(e.clientX - track.getBoundingClientRect().left), e.altKey);
    actions.splitLayerAt(layer.id, t);
  };

  type BarMode = 'move' | 'start' | 'end';
  const dragBar = (e: ReactPointerEvent, mode: BarMode) => {
    if (razorActive) return cutAt(e);
    e.stopPropagation();
    if (e.button !== 0) return;
    store.selectLayer(layer.id);
    const original = layer;
    recordedDrag(session, e, (dx, ev) => {
      const delta = scale.toMs(dx);
      let next: Layer;
      if (mode === 'move') {
        next = moveLayerInTime(original, scale.snapRange(original.start + delta, original.end - original.start, ev.altKey));
      } else if (mode === 'start') {
        next = setLayerRange(original, Math.min(scale.snap(original.start + delta, ev.altKey), original.end - 10), original.end);
      } else {
        next = setLayerRange(original, original.start, Math.max(scale.snap(original.end + delta, ev.altKey), original.start + 10));
      }
      actions.updateLayer(layer.id, () => next, { record: false });
    });
  };

  const dragKey = (e: ReactPointerEvent, t0: number, prop: AnimatableProp | null) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    clock.pause();
    clock.seek(t0);
    store.selectKeyframe({ layerId: layer.id, prop, t: t0 });
    const original = layer;
    let current = t0;
    recordedDrag(
      session,
      e,
      (dx, ev) => {
        current = scale.snap(t0 + scale.toMs(dx), ev.altKey);
        const moved = prop ? moveLayerKeyframe(original, prop, t0, current) : moveKeyframesAt(original, t0, current);
        actions.updateLayer(layer.id, () => moved, { record: false });
        clock.seek(current);
      },
      (moved) => moved && store.selectKeyframe({ layerId: layer.id, prop, t: current }),
    );
  };

  const isKeySelected = (t: number, prop: AnimatableProp | null) =>
    selectedKeyframe?.layerId === layer.id && selectedKeyframe.prop === prop && Math.abs(selectedKeyframe.t - t) < KEYFRAME_EPSILON;

  const onTrackPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    store.selectLayer(layer.id);
    clock.pause();
    clock.seek(scale.toMs(e.clientX - e.currentTarget.getBoundingClientRect().left));
  };

  const onLabelPointerDown = (e: ReactPointerEvent) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey) store.toggleMultiSelect(layer.id);
    else store.selectLayer(layer.id);
  };

  return (
    <>
      <div
        className={`tl-row tl-layer${selected ? ' tl-layer--selected' : ''}${layer.visible ? '' : ' tl-layer--hidden'}${multiSelected ? ' tl-layer--multi-selected' : ''}${group ? ' tl-layer--grouped' : ''}${shotFocusClass(shots.focusShotId, (id) => !!layer.shotIds?.includes(id) || !!group?.shotIds?.includes(id))}`}
        style={group ? { boxShadow: `inset 3px 0 0 ${group.color}` } : undefined}
      >
        <div
          className="tl-label"
          onPointerDown={onLabelPointerDown}
          title={`Clic : sélectionner — Ctrl/Maj+clic : ajouter à la sélection multiple (pour grouper)${shots.numbers.size ? ' — glisser sur un plan du découpage pour l’y lier' : ''}`}
          {...shotLinkDragProps({ kind: 'layer', id: layer.id }, shots.numbers.size > 0)}
        >
          <button type="button" className="tl-expand" onClick={onToggleExpanded} disabled={animatedProps.length === 0} title="Afficher les pistes animées">
            {animatedProps.length === 0 ? '' : expanded ? '▾' : '▸'}
          </button>
          <span className="tl-kind">{ASSET_ICONS[layer.kind]}</span>
          <span className="tl-name" title={layer.name}>
            {layer.name}
          </span>
          <span className="tl-buttons">
            <button type="button" onClick={() => update((l) => ({ ...l, visible: !l.visible }))} title={layer.visible ? 'Masquer' : 'Afficher'}>
              {layer.visible ? '👁' : '◌'}
            </button>
            <button type="button" onClick={() => update((l) => ({ ...l, locked: !l.locked }))} title={layer.locked ? 'Déverrouiller' : 'Verrouiller'}>
              {layer.locked ? '🔒' : '🔓'}
            </button>
            {group ? (
              <button type="button" onClick={() => actions.updateSequence((s) => removeLayerFromGroup(s, layer.id))} title="Retirer du groupe">
                ➖
              </button>
            ) : (
              <>
                <button type="button" disabled={isFront} onClick={() => actions.updateSequence((s) => reorderLayer(s, layer.id, 'forward'))} title="Avancer d’un plan">
                  ▲
                </button>
                <button type="button" disabled={isBack} onClick={() => actions.updateSequence((s) => reorderLayer(s, layer.id, 'backward'))} title="Reculer d’un plan">
                  ▼
                </button>
              </>
            )}
          </span>
        </div>
        <div className="tl-track" onPointerDown={onTrackPointerDown}>
          <div
            className={`tl-bar tl-bar--${layer.kind}${razorActive ? ' tl-bar--razor' : ''}`}
            style={{ left: scale.toPx(layer.start), width: Math.max(4, scale.toPx(layer.end - layer.start)) }}
            onPointerDown={(e) => dragBar(e, 'move')}
            onPointerEnter={(e) => {
              if (previewable) setHover({ x: e.clientX, y: e.clientY });
              if (razorActive) setRazorX(e.clientX - e.currentTarget.getBoundingClientRect().left);
            }}
            onPointerMove={(e) => {
              if (previewable) setHover({ x: e.clientX, y: e.clientY });
              if (razorActive) setRazorX(e.clientX - e.currentTarget.getBoundingClientRect().left);
            }}
            onPointerLeave={() => {
              setHover(null);
              setRazorX(null);
            }}
          >
            <LayerThumb thumb={thumb} />
            <span className="tl-bar__edge tl-bar__edge--start" onPointerDown={(e) => dragBar(e, 'start')} />
            <ShotBadge ids={layer.shotIds} numbers={shots.numbers} />
            <span className="tl-bar__label">{layer.name}</span>
            <span className="tl-bar__edge tl-bar__edge--end" onPointerDown={(e) => dragBar(e, 'end')} />
            {razorActive && razorX !== null && <span className="tl-bar__razor-line" style={{ left: razorX }} />}
          </div>
          {hover && thumb && (thumb.kind === 'image' || thumb.kind === 'video') && <HoverPreview x={hover.x} y={hover.y} url={thumb.url} />}
          {keyframeTimes(layer).map((t) => (
            <span
              key={t}
              className={`tl-key${isKeySelected(t, null) ? ' tl-key--selected' : ''}`}
              style={{ left: scale.toPx(t) }}
              onPointerDown={(e) => dragKey(e, t, null)}
              title={`${formatTime(t)} — toutes les propriétés`}
            />
          ))}
        </div>
      </div>

      {expanded &&
        animatedProps.map((prop) => (
          <div key={prop} className={`tl-row tl-subrow${selected ? ' tl-layer--selected' : ''}`}>
            <div className="tl-label tl-label--sub">{PROP_LABELS[prop]}</div>
            <div className="tl-track" onPointerDown={onTrackPointerDown}>
              {(layer.tracks[prop] ?? []).map((k) => (
                <span
                  key={k.t}
                  className={`tl-key tl-key--small${isKeySelected(k.t, prop) ? ' tl-key--selected' : ''}`}
                  style={{ left: scale.toPx(k.t) }}
                  onPointerDown={(e) => dragKey(e, k.t, prop)}
                  title={`${formatTime(k.t)} — ${PROP_LABELS[prop]} = ${Number(k.v.toFixed(3))} (${k.ease})`}
                />
              ))}
            </div>
          </div>
        ))}
    </>
  );
}

// ─── Groupes ────────────────────────────────────────────────────────────────────

interface GroupRowsProps {
  group: Group;
  members: Layer[];
  assetById: Map<string, Asset>;
  scale: Scale;
  isFront: boolean;
  isBack: boolean;
  razorActive: boolean;
  expandedLayerIds: ReadonlySet<string>;
  onToggleLayerExpanded: (id: string) => void;
  shots: ShotContext;
}

/**
 * En-tête de groupe (repli, actions en bloc, barre récapitulative glissable) puis, si déplié, chacun
 * de ses calques via `LayerRows` (leurs boutons d'avancer/reculer sont alors remplacés — voir
 * `LayerRowsProps.group` — pour ne jamais casser la contiguïté du groupe dans `Sequence.layers`).
 */
function GroupRows({ group, members, assetById, scale, isFront, isBack, razorActive, expandedLayerIds, onToggleLayerExpanded, shots }: GroupRowsProps) {
  const session = useSession();
  const { store, actions, clock } = session;
  const selectedGroupId = useEditor((s) => s.selectedGroupId);
  const selectedGroupKeyframe = useEditor((s) => s.selectedGroupKeyframe);
  const selected = selectedGroupId === group.id;
  const update = (fn: (s: Sequence) => Sequence) => actions.updateSequence(fn);

  const groupStart = Math.min(...members.map((l) => l.start));
  const groupEnd = Math.max(...members.map((l) => l.end));
  const allVisible = members.every((l) => l.visible);
  const allLocked = members.every((l) => l.locked);

  const dragGroupBar = (e: ReactPointerEvent) => {
    if (razorActive) return; // pas de découpe en bloc : l'outil lame reste réservé à chaque calque pris individuellement
    e.stopPropagation();
    if (e.button !== 0) return;
    store.selectGroup(group.id);
    recordedDrag(session, e, (dx, ev) => {
      const delta = scale.snapRange(groupStart + scale.toMs(dx), groupEnd - groupStart, ev.altKey) - groupStart;
      update((s) => shiftGroupInTime(s, group.id, delta));
    });
  };

  /** Image clé du GROUPE (toutes ses propriétés à cet instant) : sélection + glisser dans le temps, comme celles d'un calque. */
  const dragGroupKey = (e: ReactPointerEvent, t0: number) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    clock.pause();
    clock.seek(t0);
    store.selectGroupKeyframe({ groupId: group.id, prop: null, t: t0 });
    const original = group;
    let current = t0;
    recordedDrag(
      session,
      e,
      (dx, ev) => {
        current = scale.snap(t0 + scale.toMs(dx), ev.altKey);
        const moved = moveKeyframesAt(original, t0, current);
        actions.updateGroupAnimation(group.id, () => moved, { record: false });
        clock.seek(current);
      },
      (moved) => moved && store.selectGroupKeyframe({ groupId: group.id, prop: null, t: current }),
    );
  };

  const isKeySelected = (t: number) =>
    selectedGroupKeyframe?.groupId === group.id && selectedGroupKeyframe.prop === null && Math.abs(selectedGroupKeyframe.t - t) < KEYFRAME_EPSILON;

  const onTrackPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    store.selectGroup(group.id);
    clock.pause();
    clock.seek(scale.toMs(e.clientX - e.currentTarget.getBoundingClientRect().left));
  };

  return (
    <>
      <div
        className={`tl-row tl-group${selected ? ' tl-group--selected' : ''}${shotFocusClass(shots.focusShotId, (id) => !!group.shotIds?.includes(id) || members.some((l) => l.shotIds?.includes(id)))}`}
      >
        <div className="tl-label" onPointerDown={() => store.selectGroup(group.id)} {...shotLinkDragProps({ kind: 'group', id: group.id }, shots.numbers.size > 0)}>
          <button
            type="button"
            className="tl-expand"
            onClick={() => update((s) => updateGroup(s, group.id, (g) => ({ ...g, collapsed: !g.collapsed })))}
            title={group.collapsed ? 'Déplier le groupe' : 'Replier le groupe'}
          >
            {group.collapsed ? '▸' : '▾'}
          </button>
          <span className="tl-group__swatch" style={{ background: group.color }} />
          <span className="tl-name" title={group.name}>
            {group.name} ({members.length})
          </span>
          <span className="tl-buttons">
            <button
              type="button"
              onClick={() => update((s) => updateGroupLayers(s, group.id, (l) => ({ ...l, visible: !allVisible })))}
              title={allVisible ? 'Masquer le groupe' : 'Afficher le groupe'}
            >
              {allVisible ? '👁' : '◌'}
            </button>
            <button
              type="button"
              onClick={() => update((s) => updateGroupLayers(s, group.id, (l) => ({ ...l, locked: !allLocked })))}
              title={allLocked ? 'Déverrouiller le groupe' : 'Verrouiller le groupe'}
            >
              {allLocked ? '🔒' : '🔓'}
            </button>
            <button type="button" disabled={isFront} onClick={() => update((s) => reorderGroup(s, group.id, 'forward'))} title="Avancer le groupe d’un plan">
              ▲
            </button>
            <button type="button" disabled={isBack} onClick={() => update((s) => reorderGroup(s, group.id, 'backward'))} title="Reculer le groupe d’un plan">
              ▼
            </button>
            <button type="button" onClick={() => actions.duplicateGroup(group.id)} title="Dupliquer le groupe et ses calques">
              ⧉
            </button>
            <button type="button" onClick={() => actions.ungroupGroup(group.id)} title="Dissocier le groupe (ses calques restent en place)">
              ✂️
            </button>
            <button type="button" onClick={() => update((s) => removeGroupAndLayers(s, group.id))} title="Supprimer le groupe ET ses calques">
              🗑
            </button>
          </span>
        </div>
        <div className="tl-track" onPointerDown={onTrackPointerDown}>
          <div
            className="tl-bar tl-bar--group"
            style={{ left: scale.toPx(groupStart), width: Math.max(4, scale.toPx(groupEnd - groupStart)), borderColor: group.color }}
            onPointerDown={dragGroupBar}
          >
            <ShotBadge ids={group.shotIds} numbers={shots.numbers} />
            <span className="tl-bar__label">
              🗂 {group.name} ({members.length})
            </span>
          </div>
          {keyframeTimes(group).map((t) => (
            <span
              key={t}
              className={`tl-key tl-key--group${isKeySelected(t) ? ' tl-key--selected' : ''}`}
              style={{ left: scale.toPx(t) }}
              onPointerDown={(e) => dragGroupKey(e, t)}
              title={`${formatTime(t)} — image clé du groupe (toutes ses propriétés)`}
            />
          ))}
        </div>
      </div>

      {!group.collapsed &&
        members.map((layer) => (
          <LayerRows
            key={layer.id}
            layer={layer}
            asset={layer.assetId ? assetById.get(layer.assetId) : undefined}
            scale={scale}
            expanded={expandedLayerIds.has(layer.id)}
            onToggleExpanded={() => onToggleLayerExpanded(layer.id)}
            isFront={false}
            isBack={false}
            razorActive={razorActive}
            group={group}
            shots={shots}
          />
        ))}
    </>
  );
}

// ─── Miniatures ───────────────────────────────────────────────────────────────

const PEAK_BAR_WIDTH = 0.8;
const HOVER_PREVIEW_OFFSET = 14;

/** Résout (et déclenche la génération de) la miniature d'un asset ; `undefined` si pas encore prête. */
function useAssetThumbnail(asset: Asset | undefined): Thumbnail | undefined {
  const { assetUrls, thumbnails } = useSession();
  useAssetUrlsVersion();
  useThumbnailsVersion();
  const url = asset ? assetUrls.resolve(asset) : '';

  useEffect(() => {
    if (asset && url) thumbnails.ensure(asset, url);
  }, [asset, url, thumbnails]);

  return asset ? thumbnails.resolve(asset) : undefined;
}

/** Image pour une image/vidéo (filmstrip tuilé), crêtes pour un son ; rien pour texte/embed/html. */
function LayerThumb({ thumb }: { thumb: Thumbnail | undefined }) {
  if (!thumb) return null;
  if (thumb.kind === 'audio') {
    return (
      <svg className="tl-bar__waveform" viewBox={`0 0 ${thumb.peaks.length} 100`} preserveAspectRatio="none" aria-hidden>
        {thumb.peaks.map((p, i) => (
          <rect key={i} x={i} y={(100 - Math.max(4, p * 100)) / 2} width={PEAK_BAR_WIDTH} height={Math.max(4, p * 100)} />
        ))}
      </svg>
    );
  }
  return <div className="tl-bar__thumb" style={{ backgroundImage: `url(${thumb.url})` }} />;
}

/** Aperçu agrandi suivant le curseur, affiché au survol d'un calque image/vidéo. */
function HoverPreview({ x, y, url }: { x: number; y: number; url: string }) {
  return (
    <div className="tl-hover-preview" style={{ left: x, top: y - HOVER_PREVIEW_OFFSET }}>
      <img src={url} alt="" />
    </div>
  );
}
