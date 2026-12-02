import { createId } from '../ids';
import type { Bone, BonePose, Group, IkChain, Layer, LayerDeform, Skeleton } from '../types';
import { pruneDeformChannels, type ChannelHost } from './channels';
import { resolvePose } from './ik';
import { enableDeform } from './edit';
import { buildMeshGeometry } from './mesh';
import { angleOf, boneEnds, boneSubtree, boneWorlds, orderBones } from './skeleton';
import { effectiveSkinWeights, influencesOf, paintSkinWeights, remapSkin, type Influence, type PaintMode } from './skinning';
import { roundOffset } from './warp';

/** Longueur minimale d'un os (hauteurs d'image) : un os de longueur nulle n'a plus de direction lisible. */
export const MIN_BONE_LENGTH = 0.005;
/** Tolérance (hauteurs d'image) sous laquelle la tête d'un os est considérée comme posée sur la queue de son parent (articulation partagée). */
const JOINT_EPSILON = 0.002;

export interface RigPoint {
  x: number;
  y: number;
}

const roundAngle = (deg: number): number => {
  // Ramené dans ]-180, 180] : un os retourné plusieurs fois ne cumule pas des tours inutiles dans le fichier.
  let a = ((((deg + 180) % 360) + 360) % 360) - 180;
  if (a === -180) a = 180;
  return Math.round(a * 100) / 100 || 0;
};

function mapDeform(layer: Layer, fn: (deform: LayerDeform) => LayerDeform): Layer {
  return layer.deform ? { ...layer, deform: fn(layer.deform) } : layer;
}

/**
 * Porteur d'un squelette : un calque image (cas « image unique », `deform.skeleton`) ou un groupe de
 * calques (cas multicouche, `rig.skeleton`). Les opérations d'édition du squelette valent pour les deux.
 */
export type RigTarget = Layer | Group;

const isGroup = (target: RigTarget): target is Group => !('kind' in target);

export function rigSkeleton(target: RigTarget): Skeleton | undefined {
  return isGroup(target) ? target.rig?.skeleton : target.deform?.skeleton;
}

/** Porteur des canaux animés (os, cibles IK…) : la déformation du calque, ou le squelette du groupe. */
export function rigHost(target: RigTarget): ChannelHost | undefined {
  return isGroup(target) ? target.rig : target.deform;
}

/** Applique `fn` au squelette ; renvoie la cible INCHANGÉE (même objet) si `fn` n'a rien modifié — pas d'étape d'annulation inutile. */
function mapSkeleton<T extends RigTarget>(target: T, fn: (skeleton: Skeleton) => Skeleton): T {
  const skeleton = rigSkeleton(target);
  if (!skeleton) return target;
  const next = fn(skeleton);
  if (next === skeleton) return target;
  return isGroup(target) ? ({ ...target, rig: { ...target.rig!, skeleton: next } } as T) : ({ ...target, deform: { ...(target as Layer).deform!, skeleton: next } } as T);
}

/** Oublie les clés des canaux devenus orphelins (os, chaîne IK supprimés), sur la cible. */
function pruneTarget<T extends RigTarget>(target: T): T {
  if (isGroup(target)) return target.rig ? ({ ...target, rig: pruneDeformChannels(target.rig) } as T) : target;
  return mapDeform(target as Layer, pruneDeformChannels) as T;
}

/**
 * Active le rig : l'image devient déformable si elle ne l'était pas (maillage par défaut), et reçoit un
 * squelette vide dont le repère est fixé au rapport largeur/hauteur actuel du contenu (`aspect`).
 */
export function enableRig(layer: Layer, aspect: number): Layer {
  const withMesh = enableDeform(layer, aspect);
  if (!withMesh.deform || withMesh.deform.skeleton) return withMesh;
  const a = Number.isFinite(aspect) && aspect > 0 ? aspect : 1;
  return mapDeform(withMesh, (d) => ({ ...d, skeleton: { aspect: a, bones: [] } }));
}

export function removeRig(layer: Layer): Layer {
  return mapDeform(layer, (d) => {
    const { skeleton: _drop, ...rest } = d;
    return pruneDeformChannels(rest);
  });
}

/** Pose de repos de chaque os, dans le repère du squelette : articulation, angle (degrés), longueur. */
interface WorldBone {
  x: number;
  y: number;
  angle: number;
  length: number;
}

function restWorld(skeleton: Skeleton): Map<string, WorldBone> {
  const worlds = boneWorlds(skeleton, false);
  return new Map(skeleton.bones.map((b, i) => [b.id, { x: worlds[i]![4], y: worlds[i]![5], angle: angleOf(worlds[i]!), length: b.length }]));
}

/** Recalcule les valeurs locales (relatives au parent) de chaque os à partir de sa pose de repos globale. */
function fromWorld(bones: readonly Bone[], world: Map<string, WorldBone>): Bone[] {
  return bones.map((b) => {
    const w = world.get(b.id)!;
    const p = b.parentId ? world.get(b.parentId) : undefined;
    let x = w.x;
    let y = w.y;
    let rotation = w.angle;
    if (p) {
      const r = (-p.angle * Math.PI) / 180;
      const dx = w.x - p.x;
      const dy = w.y - p.y;
      x = dx * Math.cos(r) - dy * Math.sin(r);
      y = dx * Math.sin(r) + dy * Math.cos(r);
      rotation = w.angle - p.angle;
    }
    return { ...b, x: roundOffset(x), y: roundOffset(y), rotation: roundAngle(rotation), length: roundOffset(Math.max(MIN_BONE_LENGTH, w.length)) };
  });
}

/**
 * Remplace la liste des os en gardant les poids peints et la pose cohérents : ré-indexation des poids
 * par id (le poids d'un os disparu passe à son ancien parent s'il était seul), pose des os disparus oubliée.
 */
function withBones(skeleton: Skeleton, bones: Bone[], fallbackParent?: Map<string, string | undefined>): Skeleton {
  const ordered = orderBones(bones);
  const next: Skeleton = { ...skeleton, bones: ordered };
  const newIndex = new Map(ordered.map((b, i) => [b.id, i]));
  if (skeleton.skin) {
    const oldIds = skeleton.bones.map((b) => b.id);
    const sameOrder = oldIds.length === ordered.length && oldIds.every((id, i) => ordered[i]!.id === id);
    if (!sameOrder) {
      const indexOf = (old: number) => newIndex.get(oldIds[old] ?? '') ?? -1;
      next.skin = remapSkin(skeleton.skin, indexOf, (old) => {
        // Remonte la hiérarchie d'origine jusqu'à un ancêtre encore présent.
        let id = fallbackParent?.get(oldIds[old] ?? '');
        while (id && !newIndex.has(id)) id = fallbackParent?.get(id);
        return id ? (newIndex.get(id) ?? -1) : -1;
      });
    }
  }
  if (skeleton.pose) {
    const pose: Record<string, BonePose> = {};
    for (const id in skeleton.pose) if (newIndex.has(id)) pose[id] = skeleton.pose[id]!;
    if (Object.keys(pose).length > 0) next.pose = pose;
    else delete next.pose;
  }
  return next;
}

function uniqueName(bones: readonly Bone[], base: string): string {
  const names = new Set(bones.map((b) => b.name));
  for (let i = bones.length + 1; ; i++) if (!names.has(`${base} ${i}`)) return `${base} ${i}`;
}

/**
 * Ajoute un os de `head` (articulation) à `tail` (extrémité), en coordonnées du squelette, enfant de
 * `parentId` s'il est donné. Renvoie aussi son id. Un os ajouté n'a pas de poids peints : tant que les
 * poids sont automatiques, il en reçoit aussitôt ; s'ils ont été peints, il faut lui en peindre.
 */
export function addBone<T extends RigTarget>(layer: T, head: RigPoint, tail: RigPoint, parentId?: string, name?: string): { layer: T; id?: string } {
  const skeleton = rigSkeleton(layer);
  if (!skeleton) return { layer };
  const id = createId();
  const parent = parentId && skeleton.bones.some((b) => b.id === parentId) ? parentId : undefined;
  const world = restWorld(skeleton);
  world.set(id, { x: head.x, y: head.y, angle: (Math.atan2(tail.y - head.y, tail.x - head.x) * 180) / Math.PI, length: Math.hypot(tail.x - head.x, tail.y - head.y) });
  const bone: Bone = { id, name: name?.trim() || uniqueName(skeleton.bones, 'Os'), x: 0, y: 0, rotation: 0, length: 0 };
  if (parent) bone.parentId = parent;
  const bones = fromWorld([...skeleton.bones, bone], world);
  return { layer: mapSkeleton(layer, (s) => withBones(s, bones)), id };
}

/**
 * Supprime un os. Ses enfants sont rattachés à son parent sans bouger (leur pose de repos globale est
 * conservée) ; ses poids peints passent aux autres os de chaque sommet, ou à son parent.
 */
export function removeBone<T extends RigTarget>(layer: T, id: string): T {
  const next = removeBoneOnly(layer, id);
  return next === layer ? layer : pruneTarget(next);
}

function removeBoneOnly<T extends RigTarget>(layer: T, id: string): T {
  return mapSkeleton(layer, (s) => {
    const removed = s.bones.find((b) => b.id === id);
    if (!removed) return s;
    const world = restWorld(s);
    const remaining = s.bones.filter((b) => b.id !== id).map((b) => (b.parentId === id ? reparented(b, removed.parentId) : b));
    const parents = new Map(s.bones.map((b) => [b.id, b.parentId]));
    const next = withBones(s, fromWorld(remaining, world), parents);
    // Une chaîne IK dont l'os terminal disparaît disparaît avec lui.
    if (next.ik?.some((c) => c.boneId === id)) {
      const ik = next.ik.filter((c) => c.boneId !== id);
      if (ik.length > 0) next.ik = ik;
      else delete next.ik;
    }
    // La translation de pose d'un enfant était exprimée dans le repère de l'os supprimé : on la ramène dans celui du nouveau parent.
    if (next.pose) {
      const turn = (((world.get(id)?.angle ?? 0) - (removed.parentId ? (world.get(removed.parentId)?.angle ?? 0) : 0)) * Math.PI) / 180;
      for (const child of s.bones.filter((b) => b.parentId === id)) {
        const p: BonePose | undefined = next.pose[child.id];
        if (!p || (!p.x && !p.y)) continue;
        const x: number = p.x ?? 0;
        const y: number = p.y ?? 0;
        next.pose = { ...next.pose, [child.id]: cleanPose({ ...p, x: x * Math.cos(turn) - y * Math.sin(turn), y: x * Math.sin(turn) + y * Math.cos(turn) }) ?? {} };
      }
    }
    return next;
  });
}

function reparented(bone: Bone, parentId: string | undefined): Bone {
  const { parentId: _old, ...rest } = bone;
  return parentId ? { ...rest, parentId } : rest;
}

export function renameBone<T extends RigTarget>(layer: T, id: string, name: string): T {
  const trimmed = name.trim();
  if (!trimmed) return layer;
  return mapSkeleton(layer, (s) => ({ ...s, bones: s.bones.map((b) => (b.id === id ? { ...b, name: trimmed } : b)) }));
}

/** L'os `id` peut-il devenir enfant de `parentId` (pas lui-même ni l'un de ses descendants) ? */
export function canReparent(skeleton: Skeleton, id: string, parentId: string | undefined): boolean {
  return !parentId || (!boneSubtree(skeleton, id).has(parentId) && skeleton.bones.some((b) => b.id === parentId));
}

/** Change le parent d'un os (ou en fait une racine) sans le déplacer : sa pose de repos globale est conservée. Refusé s'il créerait un cycle. */
export function setBoneParent<T extends RigTarget>(layer: T, id: string, parentId: string | undefined): T {
  return mapSkeleton(layer, (s) => {
    const bone = s.bones.find((b) => b.id === id);
    if (!bone || bone.parentId === parentId || !canReparent(s, id, parentId)) return s;
    const world = restWorld(s);
    const bones = s.bones.map((b) => (b.id === id ? reparented(b, parentId) : b));
    const next = withBones(s, fromWorld(bones, world));
    // L'écart de pose en translation n'a plus de sens dans le nouveau repère : il est remis à zéro (la rotation est conservée).
    const old = next.pose?.[id];
    if (old && (old.x || old.y)) {
      const pose = { ...next.pose };
      const kept = cleanPose({ ...old, x: 0, y: 0 });
      if (kept) pose[id] = kept;
      else delete pose[id];
      if (Object.keys(pose).length > 0) next.pose = pose;
      else delete next.pose;
    }
    return next;
  });
}

/** Modifie la pose de REPOS d'un os en valeurs locales (relatives au parent) ; ses enfants suivent. */
export function setBoneRest<T extends RigTarget>(layer: T, id: string, patch: Partial<Pick<Bone, 'x' | 'y' | 'rotation' | 'length'>>): T {
  return mapSkeleton(layer, (s) => ({
    ...s,
    bones: s.bones.map((b) => {
      if (b.id !== id) return b;
      const next = { ...b };
      if (patch.x !== undefined) next.x = roundOffset(patch.x);
      if (patch.y !== undefined) next.y = roundOffset(patch.y);
      if (patch.rotation !== undefined) next.rotation = roundAngle(patch.rotation);
      if (patch.length !== undefined) next.length = roundOffset(Math.max(MIN_BONE_LENGTH, patch.length));
      return next;
    }),
  }));
}

/**
 * Déplace une articulation de la pose de repos (mode Setup) vers `p` (coordonnées du squelette) :
 *  - `tail` : l'os pivote et s'allonge pour atteindre `p` ; un enfant DIRECTEMENT articulé à cette
 *    extrémité (coude, genou) garde son autre bout en place et suit l'articulation ; les autres os ne
 *    bougent pas ;
 *  - `head` : si l'os est articulé au bout de son parent, c'est l'articulation commune qui se déplace
 *    (comme `tail` sur le parent) ; sinon l'os se déplace avec tous ses descendants.
 * `p` est une position absolue (pas un déplacement) : un glisser n'accumule pas d'erreurs d'arrondi.
 */
export function moveBoneJoint<T extends RigTarget>(layer: T, id: string, end: 'head' | 'tail', p: RigPoint): T {
  return mapSkeleton(layer, (s) => {
    const bone = s.bones.find((b) => b.id === id);
    if (!bone) return s;
    const world = restWorld(s);
    const tailOf = (w: WorldBone) => ({ x: w.x + w.length * Math.cos((w.angle * Math.PI) / 180), y: w.y + w.length * Math.sin((w.angle * Math.PI) / 180) });
    const moveTail = (boneId: string) => {
      const w = world.get(boneId)!;
      const oldTail = tailOf(w);
      const length = Math.hypot(p.x - w.x, p.y - w.y);
      world.set(boneId, { ...w, angle: length > 1e-9 ? (Math.atan2(p.y - w.y, p.x - w.x) * 180) / Math.PI : w.angle, length: Math.max(MIN_BONE_LENGTH, length) });
      for (const child of s.bones.filter((b) => b.parentId === boneId)) {
        const c = world.get(child.id)!;
        if (Math.hypot(c.x - oldTail.x, c.y - oldTail.y) > JOINT_EPSILON) continue;
        const tail = tailOf(c);
        const len = Math.hypot(tail.x - p.x, tail.y - p.y);
        world.set(child.id, { x: p.x, y: p.y, angle: len > 1e-9 ? (Math.atan2(tail.y - p.y, tail.x - p.x) * 180) / Math.PI : c.angle, length: Math.max(MIN_BONE_LENGTH, len) });
      }
    };
    if (end === 'tail') moveTail(id);
    else {
      const w = world.get(id)!;
      const parent = bone.parentId ? world.get(bone.parentId) : undefined;
      if (parent && bone.parentId) {
        const pt = tailOf(parent);
        if (Math.hypot(pt.x - w.x, pt.y - w.y) <= JOINT_EPSILON) {
          moveTail(bone.parentId);
          return { ...s, bones: fromWorld(s.bones, world) };
        }
      }
      const dx = p.x - w.x;
      const dy = p.y - w.y;
      for (const sid of boneSubtree(s, id)) {
        const sw = world.get(sid)!;
        world.set(sid, { ...sw, x: sw.x + dx, y: sw.y + dy });
      }
    }
    return { ...s, bones: fromWorld(s.bones, world) };
  });
}

function cleanPose(p: BonePose): BonePose | undefined {
  const out: BonePose = {};
  if (p.rotation) out.rotation = roundAngle(p.rotation);
  if (p.x) out.x = roundOffset(p.x);
  if (p.y) out.y = roundOffset(p.y);
  return out.rotation || out.x || out.y ? out : undefined;
}

/** Pose courante d'un os (écart au repos), valeurs absolues — champs absents inchangés. Une pose nulle est retirée du fichier. */
export function setBonePose<T extends RigTarget>(layer: T, id: string, patch: BonePose): T {
  return mapSkeleton(layer, (s) => {
    if (!s.bones.some((b) => b.id === id)) return s;
    const pose = { ...s.pose };
    const next = cleanPose({ ...pose[id], ...patch });
    if (next) pose[id] = next;
    else delete pose[id];
    const { pose: _old, ...rest } = s;
    return Object.keys(pose).length > 0 ? { ...rest, pose } : rest;
  });
}

/** Remet au repos les os donnés (tous si `ids` est absent). */
export function resetPose<T extends RigTarget>(layer: T, ids?: readonly string[]): T {
  return mapSkeleton(layer, (s) => {
    if (!s.pose) return s;
    const { pose: _old, ...rest } = s;
    if (!ids) return rest;
    const pose = { ...s.pose };
    for (const id of ids) delete pose[id];
    return Object.keys(pose).length > 0 ? { ...rest, pose } : rest;
  });
}

/**
 * Pinceau de poids : `strokes` = (sommet, intensité 0–1) touchés par un coup de pinceau. Au premier
 * coup, les poids automatiques courants sont figés en poids peints (ce qu'on voit est ce qu'on
 * retouche). Le poids retiré à un sommet qui ne dépendait que de cet os revient aux autres os selon
 * leurs poids automatiques à cet endroit, à défaut à son parent.
 */
export function paintBoneWeights(layer: Layer, boneId: string, strokes: Iterable<readonly [number, number]>, mode: PaintMode): Layer {
  return mapDeform(layer, (d) => {
    const s = d.skeleton;
    const index = s?.bones.findIndex((b) => b.id === boneId) ?? -1;
    if (!s || index < 0) return d;
    const geometry = buildMeshGeometry(d.mesh);
    const base = effectiveSkinWeights(s, geometry);
    const { skin: _painted, ...unpainted } = s;
    const parentId = s.bones[index]!.parentId;
    const parent = parentId ? s.bones.findIndex((b) => b.id === parentId) : -1;
    const fallback = (vertex: number): Influence[] => {
      const auto = influencesOf(effectiveSkinWeights(unpainted, geometry), vertex).filter((i) => i.bone !== index);
      return auto.length > 0 ? auto : parent >= 0 ? [{ bone: parent, weight: 1 }] : [];
    };
    return { ...d, skeleton: { ...s, skin: paintSkinWeights(base, strokes, index, mode, fallback) } };
  });
}

/** Abandonne les poids peints : retour aux poids automatiques (qui suivent ensuite toute retouche du squelette). */
export function resetToAutoWeights(layer: Layer): Layer {
  return mapSkeleton(layer, (s) => {
    if (!s.skin) return s;
    const { skin: _drop, ...rest } = s;
    return rest;
  });
}

// ─── Contraintes et cinématique inverse ──────────────────────────────────────

/** Bornes de la rotation de pose d'un os (degrés) ; `undefined` retire la borne. min > max : bornes échangées. */
export function setBoneLimits<T extends RigTarget>(target: T, id: string, min: number | undefined, max: number | undefined): T {
  return mapSkeleton(target, (s) => ({
    ...s,
    bones: s.bones.map((b) => {
      if (b.id !== id) return b;
      const { minRotation: _a, maxRotation: _b, ...rest } = b;
      let lo = min === undefined ? undefined : Math.round(min * 100) / 100;
      let hi = max === undefined ? undefined : Math.round(max * 100) / 100;
      if (lo !== undefined && hi !== undefined && lo > hi) [lo, hi] = [hi, lo];
      return { ...rest, ...(lo !== undefined ? { minRotation: lo } : {}), ...(hi !== undefined ? { maxRotation: hi } : {}) };
    }),
  }));
}

/**
 * Ajoute une chaîne IK terminée par l'os `boneId` (qui doit avoir un parent : avant-bras → bras), avec
 * sa cible posée sur l'extrémité actuelle de l'os (rien ne bouge à la création). Renvoie aussi son id.
 */
export function addIkChain<T extends RigTarget>(target: T, boneId: string, name?: string): { layer: T; id?: string } {
  const skeleton = rigSkeleton(target);
  const bone = skeleton?.bones.find((b) => b.id === boneId);
  if (!skeleton || !bone?.parentId || skeleton.ik?.some((c) => c.boneId === boneId)) return { layer: target };
  const posed = resolvePose(skeleton);
  const index = skeleton.bones.indexOf(bone);
  const tail = boneEnds(boneWorlds(posed, true)[index]!, bone.length).tail;
  const chain: IkChain = { id: createId(), name: name?.trim() || `IK ${bone.name}`, boneId, x: roundOffset(tail.x), y: roundOffset(tail.y), bend: 1, enabled: true };
  return { layer: mapSkeleton(target, (s) => ({ ...s, ik: [...(s.ik ?? []), chain] })), id: chain.id };
}

export function updateIkChain<T extends RigTarget>(target: T, id: string, patch: Partial<Pick<IkChain, 'name' | 'x' | 'y' | 'bend' | 'enabled'>>): T {
  return mapSkeleton(target, (s) => ({
    ...s,
    ik: (s.ik ?? []).map((c) => {
      if (c.id !== id) return c;
      const next = { ...c };
      if (patch.name?.trim()) next.name = patch.name.trim();
      if (patch.x !== undefined) next.x = roundOffset(patch.x);
      if (patch.y !== undefined) next.y = roundOffset(patch.y);
      if (patch.bend !== undefined) next.bend = patch.bend;
      if (patch.enabled !== undefined) next.enabled = patch.enabled;
      return next;
    }),
  }));
}

export function removeIkChain<T extends RigTarget>(target: T, id: string): T {
  const next = mapSkeleton(target, (s) => {
    if (!s.ik?.some((c) => c.id === id)) return s;
    const ik = s.ik.filter((c) => c.id !== id);
    const { ik: _old, ...rest } = s;
    return ik.length > 0 ? { ...rest, ik } : rest;
  });
  return next === target ? target : pruneTarget(next);
}

