import type { Affine } from './skeleton';
import { angleOf, applyAffine, boneEnds, boneWorlds, multiplyAffine } from './skeleton';
import type { GroupSkin } from './groupSkin';
import { sampleDeformAt } from './channels';
import { resolvePose } from './ik';
import { removeBone, rigSkeleton } from './rig';
import { skinningMatrices } from './skinning';
import { MAX_BONE_INFLUENCES, type Group, type Layer, type LayerState, type Sequence, type Skeleton } from '../types';
import type { Rect } from './warp';

/**
 * Squelette d'un groupe de calques (cas multicouche) : un calque par partie du corps, rattaché à un ou
 * plusieurs os (`Layer.bind`). Repère : celui du groupe au repos — pixels de scène, comme les positions
 * de ses calques. Le squelette s'applique AVANT la transformation du groupe : déplacer, tourner ou
 * redimensionner le groupe emporte le personnage entier, pose comprise.
 */

/** Donne au groupe un squelette vide. Sans effet s'il en a déjà un. */
export function enableGroupRig(group: Group): Group {
  return group.rig ? group : { ...group, rig: { skeleton: { aspect: 1, bones: [] } } };
}

/** Retire le squelette du groupe et les rattachements de ses calques. */
export function removeGroupRig(sequence: Sequence, groupId: string): Sequence {
  return {
    ...sequence,
    groups: sequence.groups.map((g) => {
      if (g.id !== groupId || !g.rig) return g;
      const { rig: _drop, ...rest } = g;
      return rest;
    }),
    layers: sequence.layers.map((l) => (l.groupId === groupId && l.bind ? unbound(l) : l)),
  };
}

function unbound(layer: Layer): Layer {
  const { bind: _drop, ...rest } = layer;
  return rest;
}

/**
 * Rattache le calque à ces os (liste vide : détaché) — au plus `MAX_BONE_INFLUENCES`, comme les
 * influences d'un sommet. Ids inconnus du squelette du groupe : ignorés au rendu (voir `bindingBones`).
 */
export function setLayerBinding(layer: Layer, bones: readonly string[]): Layer {
  const ids = [...new Set(bones)].slice(0, MAX_BONE_INFLUENCES);
  return ids.length > 0 ? { ...layer, bind: { bones: ids } } : unbound(layer);
}

/** Supprime un os du squelette d'un groupe : ses enfants sont rattachés à son parent, les calques qui le suivaient en sont détachés. */
export function removeGroupBone(sequence: Sequence, groupId: string, boneId: string): Sequence {
  return {
    ...sequence,
    groups: sequence.groups.map((g) => (g.id === groupId ? removeBone(g, boneId) : g)),
    layers: sequence.layers.map((l) => (l.groupId === groupId && l.bind?.bones.includes(boneId) ? setLayerBinding(l, l.bind.bones.filter((b) => b !== boneId)) : l)),
  };
}

/** Squelette du groupe à l'instant `t` : base + canaux animés, contraintes et cinématique inverse résolues. */
export function sampleGroupSkeleton(group: Group, t: number): Skeleton | undefined {
  if (!group.rig) return undefined;
  return resolvePose(sampleDeformAt(group.rig, t).skeleton);
}

/**
 * Déplacement de chaque os entre sa pose de repos et sa pose courante (`pose × repos⁻¹`), par id : la
 * transformation que subit un point entièrement attaché à cet os.
 */
export function boneDeltas(skeleton: Skeleton): Map<string, Affine> {
  // Mémorisés par pose résolue : tous les calques d'un groupe les partagent pour une même image.
  let deltas = deltaCache.get(skeleton);
  if (!deltas) {
    const matrices = skinningMatrices(skeleton);
    deltas = new Map(skeleton.bones.map((b, i) => [b.id, matrices[i]!]));
    deltaCache.set(skeleton, deltas);
  }
  return deltas;
}

const deltaCache = new WeakMap<Skeleton, Map<string, Affine>>();

/** Os réellement utilisables du rattachement (ceux qui existent encore dans le squelette). */
export function bindingBones(layer: Pick<Layer, 'bind'>, skeleton: Pick<Skeleton, 'bones'>): string[] {
  return (layer.bind?.bones ?? []).filter((id) => skeleton.bones.some((b) => b.id === id));
}

/** Le calque se plie entre plusieurs os (image avec maillage) plutôt que de suivre un seul os rigidement. */
export function isBendBinding(layer: Pick<Layer, 'kind' | 'deform' | 'bind'>, skeleton: Pick<Skeleton, 'bones'>): boolean {
  return layer.kind === 'image' && !!layer.deform && bindingBones(layer, skeleton).length >= 2;
}

/**
 * État d'un calque rattaché RIGIDEMENT à un os (un seul os, ou calque sans maillage) : son centre et sa
 * rotation suivent l'os — exactement comme une pièce détachée épinglée à l'os. `local` : état propre du
 * calque, dans le repère du groupe (avant la transformation du groupe).
 */
export function rigidBoundState(local: LayerState, delta: Affine): LayerState {
  const c = applyAffine(delta, local.x + local.width / 2, local.y + local.height / 2);
  return { ...local, x: c.x - local.width / 2, y: c.y - local.height / 2, rotation: local.rotation + angleOf(delta) };
}

/** État du calque une fois appliqué le squelette de son groupe (rigide), dans le repère du groupe ; inchangé sinon. */
export function applyGroupBinding(layer: Layer, local: LayerState, group: Group | undefined, t: number): LayerState {
  if (!group?.rig || !layer.bind) return local;
  const skeleton = sampleGroupSkeleton(group, t)!;
  if (isBendBinding(layer, skeleton)) return local; // plié par son maillage, voir `groupSkinFor`
  const id = bindingBones(layer, skeleton)[0];
  return id ? rigidBoundState(local, boneDeltas(skeleton).get(id)!) : local;
}

/**
 * Données de pliage du calque (rattaché à plusieurs os) à l'instant `t`, ou `undefined`. `rect` :
 * rectangle du contenu de l'image dans la boîte du calque (voir `contentRect`).
 */
export function groupSkinFor(layer: Layer, local: LayerState, group: Group | undefined, t: number, rect: Rect): GroupSkin | undefined {
  if (!group?.rig || !layer.bind) return undefined;
  const skeleton = sampleGroupSkeleton(group, t)!;
  if (!isBendBinding(layer, skeleton)) return undefined;
  const ids = bindingBones(layer, skeleton);
  const deltas = boneDeltas(skeleton);
  const rest = boneWorlds(rigSkeleton(group)!, false);
  const segments = new Float64Array(ids.length * 4);
  ids.forEach((id, i) => {
    const index = skeleton.bones.findIndex((b) => b.id === id);
    const ends = boneEnds(rest[index]!, skeleton.bones[index]!.length);
    segments.set([ends.head.x, ends.head.y, ends.tail.x, ends.tail.y], i * 4);
  });
  // uv → boîte du calque (px) → repère du groupe (rotation/échelle du calque autour de son centre).
  const a = (local.rotation * Math.PI) / 180;
  const s = local.scale || 1;
  const cos = Math.cos(a) * s;
  const sin = Math.sin(a) * s;
  const cx = local.x + local.width / 2;
  const cy = local.y + local.height / 2;
  const toBox: Affine = [rect.width, 0, 0, rect.height, rect.x - local.width / 2, rect.y - local.height / 2];
  const boxToGroup: Affine = [cos, sin, -sin, cos, cx, cy];
  return { toGroup: multiplyAffine(boxToGroup, toBox), deltas: ids.map((id) => deltas.get(id)!), segments, scale: Math.max(local.width, local.height) * s };
}

