import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import {
  addBone,
  angleOf,
  boneChannel,
  boneWeightMap,
  boneWorlds,
  buildMeshGeometry,
  computeGroupProps,
  dominantBones,
  effectiveSkinWeights,
  evaluateDeform,
  ikChannel,
  isIkDriven,
  moveBoneJoint,
  paintBoneWeights,
  removeBone,
  removeGroupBone,
  resolvePose,
  rigHost,
  rigSkeleton,
  type Group,
  type Layer,
  type RigTarget,
  type Skeleton,
} from '@turbomedia/core';
import { startDrag } from '../components/drag';
import { notify } from '../components/notify';
import { selectGroup, selectLayer, selectSequence, useClipEdit, useClock, useEditor, useRigTool, useSession } from '../state/context';
import type { EditorState } from '../state/store';
import { currentChannelValue, effectiveDeform, setRigValues, updateRigTarget, type RigRef } from './deformAnimation';
import { angleBetween, boneColor, brushStrokes, groupSpace, hitBone, layerSpace, stageBones, tailNear, wrapAngle, type RigSpace, type StageBone } from './rigGeometry';
import { frameAspect, positionsToStage, usedVertices, type Point } from './warpGeometry';
import { frameFor, GRAB_RADIUS_PX, isTyping, TOUCH_GRAB_RADIUS_PX } from './WarpOverlay';

/** Longueur minimale (px d'écran) d'un os tracé : en dessous, le geste est pris pour un simple clic. */
const MIN_DRAWN_BONE_PX = 6;
/** Niveaux de la carte d'influence (un chemin SVG par niveau : léger même sur un maillage dense). */
const HEAT_LEVELS = 8;

/**
 * Outil Squelette sur la scène : calque image riggé sélectionné (cas « image unique »), ou groupe riggé
 * sélectionné (cas multicouche, repère du groupe ; pas de peinture de poids). Quatre modes, dont deux
 * modifient la pose de REPOS (image ou groupe montrés au repos) et un la pose courante :
 *  - Créer des os : glisser trace un os (articulation → extrémité), enfant de l'os sélectionné ; partir
 *    de l'extrémité d'un os y accroche le nouvel os (chaîne bras → avant-bras → main) ;
 *  - Ajuster le repos : glisser une articulation ou un os pour le placer sur le dessin ;
 *  - Poser : glisser un os le fait pivoter autour de son articulation (Maj : par pas de 15°), glisser
 *    son articulation le déplace ; flèches : rotation fine (Maj ×10) ; glisser une cible IK ◎ oriente
 *    les deux os de sa chaîne (bras/avant-bras, cuisse/tibia) ;
 *  - Peindre les poids : glisser sur l'image renforce l'influence de l'os sélectionné (Alt : la
 *    diminue) ; cliquer une articulation choisit l'os.
 * Suppr : supprime l'os (création/repos) ou le remet au repos (pose). Échap : désélectionne, puis quitte
 * l'outil. Tant que l'outil est actif, il capte les clics sur la scène et Suppr ne supprime jamais le calque.
 */
export function RigOverlay({ zoom, stageWidth, stageHeight }: { zoom: number; stageWidth: number; stageHeight: number }) {
  const tool = useRigTool();
  const layer = useEditor(selectLayer);
  const group = useEditor(selectGroup);
  if (!tool.active) return null;
  // Cible : l'image riggée sélectionnée (cas « image unique »), sinon le groupe riggé sélectionné (cas multicouche).
  if (layer?.kind === 'image' && layer.deform?.skeleton) return <RigEditor target={layer} rigRef={{ kind: 'layer', id: layer.id }} zoom={zoom} stageWidth={stageWidth} stageHeight={stageHeight} />;
  if (!layer && group?.rig) return <RigEditor target={group} rigRef={{ kind: 'group', id: group.id }} zoom={zoom} stageWidth={stageWidth} stageHeight={stageHeight} />;
  return null;
}

/** Cible courante de l'outil d'après la sélection (lue au moment d'un raccourci clavier). */
function currentTarget(state: EditorState): { ref: RigRef; target: RigTarget } | null {
  const layer = selectLayer(state);
  if (layer?.kind === 'image' && layer.deform?.skeleton) return { ref: { kind: 'layer', id: layer.id }, target: layer };
  const group = selectGroup(state);
  return !layer && group?.rig ? { ref: { kind: 'group', id: group.id }, target: group } : null;
}

function RigEditor({ target, rigRef, zoom, stageWidth, stageHeight }: { target: RigTarget; rigRef: RigRef; zoom: number; stageWidth: number; stageHeight: number }) {
  const session = useSession();
  const { store, actions, rig, clock } = session;
  const tool = useRigTool();
  const clipEdit = useClipEdit();
  const project = useEditor((s) => s.project);
  const sequence = useEditor(selectSequence);
  const { time } = useClock();
  const svgRef = useRef<SVGSVGElement>(null);
  const [draft, setDraft] = useState<{ a: Point; b: Point } | null>(null);
  const [cursor, setCursor] = useState<Point | null>(null);

  const isLayer = rigRef.kind === 'layer';
  const layer = isLayer ? (target as Layer) : null;
  const skeleton = rigSkeleton(target)!;
  const host = rigHost(target)!;
  const locked = layer?.locked ?? false;
  const frame = layer ? frameFor(project, sequence, layer, time) : null;
  const space: RigSpace = frame ? layerSpace(frame, skeleton) : groupSpace(target as Group, computeGroupProps(target as Group, time));
  const posedView = tool.mode === 'pose';
  // Mode Poser : la pose animée à la tête de lecture (ou dans le clip en cours d'édition), contraintes et IK résolues — celle que montre la scène.
  const editing = layer && clipEdit.layerId === layer.id && clipEdit.clipId ? { clipId: clipEdit.clipId, time: clipEdit.time } : null;
  const shownHost = posedView ? effectiveDeform(host, time, editing) : host;
  const posedSkeleton = posedView ? resolvePose(shownHost.skeleton ?? skeleton) : skeleton;
  const bones = stageBones(space, posedSkeleton, posedView);
  const ikTargets = posedView ? (shownHost.skeleton?.ik ?? []).filter((c) => c.enabled).map((c) => ({ chain: c, at: space.toStage(c) })) : [];
  const selectedIndex = skeleton.bones.findIndex((b) => b.id === tool.selectedBoneId);
  const selectedId = selectedIndex >= 0 ? tool.selectedBoneId : null;

  // Peinture (image seulement) : positions de repos (warp compris) des sommets, et poids effectifs (peints, ou automatiques).
  const deform = layer?.deform;
  const geometry = useMemo(() => (deform ? buildMeshGeometry(deform.mesh) : null), [deform?.mesh]); // eslint-disable-line react-hooks/exhaustive-deps
  const used = useMemo(() => (geometry ? usedVertices(geometry.indices) : []), [geometry]);
  const weightsMode = tool.mode === 'weights' && isLayer;
  const aspect = frame ? frameAspect(frame) : 1;
  const rest = useMemo(() => (weightsMode && deform && geometry ? evaluateDeform(deform, geometry, aspect, undefined, { pose: false }) : null), [weightsMode, deform, geometry, aspect]);
  const frameKey = JSON.stringify(frame);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `frame` est recréé à chaque rendu ; sa valeur est résumée par `frameKey`.
  const stagePts = useMemo(() => (rest && frame ? positionsToStage(frame, rest) : null), [rest, frameKey]);
  const heat = useMemo(() => (weightsMode && stagePts && geometry ? heatPaths(skeleton, geometry, stagePts, selectedIndex) : []), [weightsMode, skeleton, geometry, stagePts, selectedIndex]);

  // Clavier : capté AVANT les raccourcis globaux (phase de capture), comme l'outil de déformation.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || isTyping(e.target) || document.querySelector('.dialog-backdrop')) return;
      const current = currentTarget(store.getState());
      const s = current ? rigSkeleton(current.target) : undefined;
      if (!current || !s) return;
      const currentLocked = current.ref.kind === 'layer' && (current.target as Layer).locked;
      const t = rig.getSnapshot();
      const boneId = t.selectedBoneId && s.bones.some((b) => b.id === t.selectedBoneId) ? t.selectedBoneId : null;
      let handled = true;
      if (e.key === 'Escape') {
        if (boneId) rig.clearSelection();
        else rig.deactivate();
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        // Toujours capté : Suppr ne doit jamais supprimer le calque (ou le groupe) pendant qu'on édite son squelette.
        if (boneId && !currentLocked) {
          if (t.mode === 'pose') setRigValues(session, current.ref, { [boneChannel(boneId, 'rotation')]: 0, [boneChannel(boneId, 'x')]: 0, [boneChannel(boneId, 'y')]: 0 });
          else if (t.mode !== 'weights') {
            const ref = current.ref;
            if (ref.kind === 'group') actions.updateSequence((sq) => removeGroupBone(sq, ref.id, boneId));
            else actions.updateLayer(ref.id, (l) => removeBone(l, boneId));
            rig.set({ selectedBoneId: s.bones.find((b) => b.id === boneId)?.parentId ?? null });
          }
        }
      } else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && t.mode === 'pose' && boneId && !currentLocked) {
        const step = (e.shiftKey ? 10 : 1) * (e.key === 'ArrowLeft' ? -1 : 1);
        const channel = boneChannel(boneId, 'rotation');
        const h = rigHost(current.target)!;
        const value = currentChannelValue(h, channel, clock.time, current.ref.kind === 'layer' ? session.clipEdit.editing(current.ref.id) : null);
        setRigValues(session, current.ref, { [channel]: value + step });
      } else handled = false;
      if (handled) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [store, actions, rig, session, clock]);

  const toStage = (e: { clientX: number; clientY: number }): Point => {
    const r = svgRef.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / zoom, y: (e.clientY - r.top) / zoom };
  };

  /** Geste continu : l'état d'origine n'entre dans l'historique qu'au premier mouvement (un simple clic ne crée pas d'étape d'annulation). */
  const gesture = (e: ReactPointerEvent, apply: (p: Point, ev: PointerEvent) => void, onEnd?: (moved: boolean, p: Point) => void) => {
    let recorded = false;
    startDrag(
      e,
      (_dx, _dy, ev) => {
        if (!recorded) {
          store.checkpoint();
          recorded = true;
        }
        apply(toStage(ev), ev);
      },
      (moved, ev) => onEnd?.(moved, toStage(ev)),
    );
  };

  const onPointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation(); // l'outil capte le clic : pas de sélection/déplacement de calque en dessous
    clock.pause();
    if (locked) {
      notify('Calque verrouillé : déverrouillez-le pour modifier son squelette', 'error');
      return;
    }
    const p = toStage(e);
    const grab = (e.pointerType === 'touch' ? TOUCH_GRAB_RADIUS_PX : GRAB_RADIUS_PX) / zoom;
    const s0 = space; // repère figé au début du geste
    const hit = hitBone(bones, p, grab, selectedId);
    const select = (id: string | null) => rig.set({ selectedBoneId: id });

    if (tool.mode === 'create') {
      const anchor = tailNear(bones, p, grab);
      if (!anchor && hit) {
        select(hit.id);
        return;
      }
      // Nouvel os : accroché à l'extrémité visée, sinon enfant de l'os sélectionné (ou racine).
      const head = anchor ? anchor.tail : p;
      const parentId = anchor ? anchor.id : (selectedId ?? undefined);
      setDraft({ a: head, b: head });
      startDrag(
        e,
        (_dx, _dy, ev) => setDraft({ a: head, b: toStage(ev) }),
        (moved, ev) => {
          setDraft(null);
          const end = toStage(ev);
          if (!moved || Math.hypot(end.x - head.x, end.y - head.y) * zoom < MIN_DRAWN_BONE_PX) {
            select(anchor ? anchor.id : null);
            return;
          }
          let created: string | undefined;
          updateRigTarget(session, rigRef, (t) => {
            const result = addBone(t, s0.toSkeleton(head), s0.toSkeleton(end), parentId);
            created = result.id;
            return result.layer;
          });
          if (created) select(created);
        },
      );
      return;
    }

    if (tool.mode === 'weights' && layer) {
      if (hit && hit.part !== 'body') {
        select(hit.id);
        return;
      }
      if (!selectedId) {
        notify('Choisissez d’abord un os : cliquez son articulation, ou choisissez-le dans l’inspecteur', 'error');
        return;
      }
      if (!stagePts) return;
      const mode = e.altKey ? 'remove' : 'add';
      const radius = tool.brushRadius / zoom;
      let recorded = false;
      const dab = (c: Point) => {
        const strokes = brushStrokes(stagePts, c, radius, tool.brushStrength, used);
        if (strokes.length === 0) return;
        if (!recorded) {
          store.checkpoint(); // un coup de pinceau entier = une seule étape d'annulation
          recorded = true;
        }
        actions.updateLayer(layer.id, (l) => paintBoneWeights(l, selectedId, strokes, mode), { record: false });
      };
      dab(p);
      let last = p;
      startDrag(e, (_dx, _dy, ev) => {
        const q = toStage(ev);
        setCursor(q);
        // Un coup tous les quarts de rayon : même dépôt quelle que soit la cadence des événements du pointeur.
        if (Math.hypot(q.x - last.x, q.y - last.y) < radius / 4) return;
        last = q;
        dab(q);
      });
      return;
    }

    // Pose : une cible IK se saisit en priorité (elle oriente bras et avant-bras).
    if (posedView) {
      const target = ikTargets.find((t) => Math.hypot(t.at.x - p.x, t.at.y - p.y) <= grab * 1.4);
      if (target) {
        select(target.chain.boneId);
        const start = { x: target.chain.x, y: target.chain.y };
        const startSk = s0.toSkeleton(p);
        gesture(e, (q) => {
          const now = s0.toSkeleton(q);
          setRigValues(session, rigRef, { [ikChannel(target.chain.id, 'x')]: start.x + now.x - startSk.x, [ikChannel(target.chain.id, 'y')]: start.y + now.y - startSk.y }, { record: false });
        });
        return;
      }
    }

    if (!hit) {
      // Clic dans le vide : désélectionne (rien d'autre à faire en mode repos ou pose).
      startDrag(e, () => undefined, (moved) => !moved && select(null));
      return;
    }
    select(hit.id);
    const bone = skeleton.bones.find((b) => b.id === hit.id)!;
    const sb = bones.find((b) => b.id === hit.id)!;

    if (tool.mode === 'setup' || tool.mode === 'weights') {
      const start = hit.part === 'tail' ? sb.tail : sb.head;
      const part = hit.part === 'tail' ? 'tail' : 'head';
      gesture(e, (q) => {
        const to = s0.toSkeleton({ x: start.x + q.x - p.x, y: start.y + q.y - p.y });
        updateRigTarget(session, rigRef, (t) => moveBoneJoint(t, bone.id, part, to), { record: false });
      });
      return;
    }

    if (isIkDriven(skeleton, bone.id)) {
      notify('Cet os est orienté par une cible IK : déplacez la cible ◎ (ou désactivez la chaîne dans l’inspecteur)');
      return;
    }
    // Pose : calculs dans le repère du squelette (angles exacts même si le calque est étiré).
    const value = (prop: 'rotation' | 'x' | 'y') => currentChannelValue(host, boneChannel(bone.id, prop), time, editing);
    const base = { rotation: value('rotation'), x: value('x'), y: value('y') };
    const startSk = s0.toSkeleton(p);
    const worlds = boneWorlds(posedSkeleton, true);
    if (hit.part === 'head') {
      // Déplacer l'articulation : translation exprimée dans le repère (posé) du parent.
      const parentIndex = bone.parentId ? skeleton.bones.findIndex((b) => b.id === bone.parentId) : -1;
      const theta = parentIndex >= 0 ? (angleOf(worlds[parentIndex]!) * Math.PI) / 180 : 0;
      gesture(e, (q) => {
        const sk = s0.toSkeleton(q);
        const dx = sk.x - startSk.x;
        const dy = sk.y - startSk.y;
        const lx = dx * Math.cos(-theta) - dy * Math.sin(-theta);
        const ly = dx * Math.sin(-theta) + dy * Math.cos(-theta);
        setRigValues(session, rigRef, { [boneChannel(bone.id, 'x')]: base.x + lx, [boneChannel(bone.id, 'y')]: base.y + ly }, { record: false });
      });
      return;
    }
    // Pivoter autour de l'articulation, en suivant la rotation de façon continue (au-delà d'un demi-tour).
    const index = skeleton.bones.findIndex((b) => b.id === bone.id);
    const headSk = { x: worlds[index]![4], y: worlds[index]![5] };
    let previous = angleBetween(headSk, startSk);
    let turned = 0;
    gesture(e, (q, ev) => {
      const a = angleBetween(headSk, s0.toSkeleton(q));
      turned += wrapAngle(a - previous);
      previous = a;
      let rotation = base.rotation + turned;
      if (ev.shiftKey) rotation = Math.round(rotation / 15) * 15;
      setRigValues(session, rigRef, { [boneChannel(bone.id, 'rotation')]: rotation }, { record: false });
    });
  };

  const onPointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (weightsMode) setCursor(toStage(e));
  };

  const handle = 4.5 / zoom;
  return (
    <svg
      ref={svgRef}
      className={`rig-overlay rig-overlay--${tool.mode}${locked ? ' rig-overlay--locked' : ''}`}
      width={stageWidth * zoom}
      height={stageHeight * zoom}
      viewBox={`0 0 ${stageWidth} ${stageHeight}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerLeave={() => setCursor(null)}
    >
      {heat.map((h) => (
        <path key={h.key} className="rig-overlay__heat" d={h.d} fill={h.color} fillOpacity={h.opacity} />
      ))}
      {bones.map((b) => (
        <BoneShape key={b.id} bone={b} selected={b.id === selectedId} handle={handle} zoom={zoom} />
      ))}
      {ikTargets.map(({ chain, at }) => (
        <g key={chain.id} className="rig-overlay__ik" data-ik-id={chain.id}>
          <circle cx={at.x} cy={at.y} r={handle * 2.2} />
          <circle cx={at.x} cy={at.y} r={handle * 0.8} />
        </g>
      ))}
      {draft && <line className="rig-overlay__draft" x1={draft.a.x} y1={draft.a.y} x2={draft.b.x} y2={draft.b.y} />}
      {weightsMode && cursor && <circle className="rig-overlay__brush" cx={cursor.x} cy={cursor.y} r={tool.brushRadius / zoom} />}
    </svg>
  );
}

/** Os dessiné en losange (large près de l'articulation, effilé vers l'extrémité), comme dans les logiciels de rigging. */
function BoneShape({ bone, selected, handle, zoom }: { bone: StageBone; selected: boolean; handle: number; zoom: number }) {
  const { head, tail } = bone;
  const dx = tail.x - head.x;
  const dy = tail.y - head.y;
  const len = Math.hypot(dx, dy) || 1;
  const w = Math.min(len * 0.12, 9 / zoom);
  const nx = (-dy / len) * w;
  const ny = (dx / len) * w;
  const kx = head.x + dx * 0.18;
  const ky = head.y + dy * 0.18;
  const color = boneColor(bone.index);
  return (
    <g className={selected ? 'rig-overlay__bone rig-overlay__bone--selected' : 'rig-overlay__bone'} data-bone-id={bone.id}>
      <polygon points={`${head.x},${head.y} ${kx + nx},${ky + ny} ${tail.x},${tail.y} ${kx - nx},${ky - ny}`} fill={color} />
      <circle className="rig-overlay__joint" cx={head.x} cy={head.y} r={handle} />
      <circle className="rig-overlay__tip" cx={tail.x} cy={tail.y} r={handle * 0.75} />
    </g>
  );
}

interface HeatPath {
  key: string;
  d: string;
  color: string;
  opacity: number;
}

/**
 * Carte d'influence : triangles du maillage regroupés par niveau de poids (un chemin par niveau).
 * Os sélectionné : son poids seul ; sinon, l'os dominant de chaque zone, dans sa couleur.
 */
function heatPaths(skeleton: Skeleton, geometry: ReturnType<typeof buildMeshGeometry>, stage: Float32Array, selected: number): HeatPath[] {
  const skin = effectiveSkinWeights(skeleton, geometry);
  const n = geometry.vertexCount;
  const groups = new Map<string, { parts: string[]; color: string; opacity: number }>();
  const idx = geometry.indices;
  const single = selected >= 0 ? boneWeightMap(skin, selected, n) : null;
  const dominant = single ? null : dominantBones(skin, n);
  for (let k = 0; k < idx.length; k += 3) {
    const a = idx[k]!;
    const b = idx[k + 1]!;
    const c = idx[k + 2]!;
    let key: string;
    let color: string;
    let level: number;
    if (single) {
      level = Math.round(((single[a]! + single[b]! + single[c]!) / 3) * HEAT_LEVELS);
      key = `s${level}`;
      color = '#ff3b30';
    } else {
      const d = dominant!;
      const bone = d.bones[a]! >= 0 ? d.bones[a]! : d.bones[b]! >= 0 ? d.bones[b]! : d.bones[c]!;
      if (bone < 0) continue;
      level = Math.round(((d.weights[a]! + d.weights[b]! + d.weights[c]!) / 3) * HEAT_LEVELS);
      key = `d${bone}-${level}`;
      color = boneColor(bone);
    }
    if (level <= 0) continue;
    let group = groups.get(key);
    if (!group) groups.set(key, (group = { parts: [], color, opacity: (level / HEAT_LEVELS) * (single ? 0.6 : 0.45) }));
    group.parts.push(`M${stage[a * 2]!.toFixed(1)} ${stage[a * 2 + 1]!.toFixed(1)}L${stage[b * 2]!.toFixed(1)} ${stage[b * 2 + 1]!.toFixed(1)}L${stage[c * 2]!.toFixed(1)} ${stage[c * 2 + 1]!.toFixed(1)}Z`);
  }
  return [...groups].map(([key, g]) => ({ key, d: g.parts.join(''), color: g.color, opacity: g.opacity }));
}
