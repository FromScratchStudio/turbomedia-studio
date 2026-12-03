import type { Bone, BonePose, Skeleton } from '../types';

/**
 * Transformation affine 2D en 6 nombres `[a, b, c, d, e, f]` : x' = a·x + c·y + e ; y' = b·x + d·y + f
 * (même convention que `DOMMatrix` et `CanvasRenderingContext2D.setTransform`).
 */
export type Affine = [number, number, number, number, number, number];

export const IDENTITY_AFFINE: Affine = [1, 0, 0, 1, 0, 0];

const DEG = Math.PI / 180;

/** Produit `m × n` (applique d'abord `n`, puis `m`). */
export function multiplyAffine(m: Affine, n: Affine): Affine {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

export function invertAffine(m: Affine): Affine {
  const det = m[0] * m[3] - m[1] * m[2];
  if (det === 0) return [...IDENTITY_AFFINE];
  const a = m[3] / det;
  const b = -m[1] / det;
  const c = -m[2] / det;
  const d = m[0] / det;
  return [a, b, c, d, -(a * m[4] + c * m[5]), -(b * m[4] + d * m[5])];
}

export function applyAffine(m: Affine, x: number, y: number): { x: number; y: number } {
  return { x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] };
}

/** Angle (degrés) de l'axe x d'une transformation. */
export const angleOf = (m: Affine): number => Math.atan2(m[1], m[0]) / DEG;

/** Transformation locale d'un os : translation à son articulation puis rotation — pose de repos, plus l'écart `pose` s'il est donné. */
export function boneLocal(bone: Bone, pose?: BonePose): Affine {
  const r = (bone.rotation + (pose?.rotation ?? 0)) * DEG;
  const cos = Math.cos(r);
  const sin = Math.sin(r);
  return [cos, sin, -sin, cos, bone.x + (pose?.x ?? 0), bone.y + (pose?.y ?? 0)];
}

/**
 * Transformations GLOBALES (repère du squelette) de tous les os, dans l'ordre de `skeleton.bones` —
 * pose de repos, ou pose courante si `posed`. Les os sont rangés parents d'abord (garanti par la
 * lecture du fichier et par les opérations d'édition) : un seul passage suffit.
 */
export function boneWorlds(skeleton: Pick<Skeleton, 'bones' | 'pose'>, posed: boolean): Affine[] {
  const byId = new Map<string, Affine>();
  return skeleton.bones.map((bone) => {
    const local = boneLocal(bone, posed ? skeleton.pose?.[bone.id] : undefined);
    const parent = bone.parentId ? byId.get(bone.parentId) : undefined;
    const world = parent ? multiplyAffine(parent, local) : local;
    byId.set(bone.id, world);
    return world;
  });
}

/** Articulation (tête) et extrémité (queue) d'un os, dans le repère du squelette. */
export function boneEnds(world: Affine, length: number): { head: { x: number; y: number }; tail: { x: number; y: number } } {
  return { head: { x: world[4], y: world[5] }, tail: applyAffine(world, length, 0) };
}

/** Enfants directs d'un os (dans l'ordre du squelette). */
export function boneChildren(skeleton: Pick<Skeleton, 'bones'>, id: string): Bone[] {
  return skeleton.bones.filter((b) => b.parentId === id);
}

/** L'os `id` et tous ses descendants. */
export function boneSubtree(skeleton: Pick<Skeleton, 'bones'>, id: string): Set<string> {
  const result = new Set([id]);
  // Parents avant enfants : un passage suffit.
  for (const b of skeleton.bones) if (b.parentId && result.has(b.parentId)) result.add(b.id);
  return result;
}

/** Profondeur de chaque os dans la hiérarchie (0 = racine), pour l'affichage en arbre. */
export function boneDepths(skeleton: Pick<Skeleton, 'bones'>): Map<string, number> {
  const depth = new Map<string, number>();
  for (const b of skeleton.bones) depth.set(b.id, b.parentId ? (depth.get(b.parentId) ?? -1) + 1 : 0);
  return depth;
}

/** Os rangés en ordre hiérarchique d'affichage (chaque parent suivi de ses descendants). */
export function bonesInTreeOrder(skeleton: Pick<Skeleton, 'bones'>): Bone[] {
  const result: Bone[] = [];
  const visit = (parentId: string | undefined) => {
    for (const b of skeleton.bones) {
      if (b.parentId !== parentId) continue;
      result.push(b);
      visit(b.id);
    }
  };
  visit(undefined);
  return result;
}

/**
 * Remet les os en ordre « parents d'abord », en coupant les liens invalides (parent inconnu, cycle) :
 * l'os concerné devient une racine. Utilisé à la lecture d'un fichier, qui peut avoir été édité à la main.
 */
export function orderBones(bones: readonly Bone[]): Bone[] {
  const byId = new Map(bones.map((b) => [b.id, b]));
  const result: Bone[] = [];
  const placed = new Set<string>();
  const visiting = new Set<string>();
  const place = (bone: Bone): void => {
    if (placed.has(bone.id)) return;
    visiting.add(bone.id);
    let current = bone;
    const parent = bone.parentId ? byId.get(bone.parentId) : undefined;
    if (bone.parentId && (!parent || visiting.has(parent.id))) {
      const { parentId: _drop, ...root } = bone;
      current = root;
    } else if (parent) place(parent);
    visiting.delete(bone.id);
    placed.add(current.id);
    result.push(current);
  };
  for (const b of bones) place(b);
  return result;
}

/** La pose courante est la pose de repos (aucun écart) : le squelette ne déforme rien. */
export function isPoseIdentity(skeleton: Pick<Skeleton, 'pose'>): boolean {
  const pose = skeleton.pose;
  if (!pose) return true;
  for (const id in pose) {
    const p = pose[id]!;
    if ((p.rotation ?? 0) !== 0 || (p.x ?? 0) !== 0 || (p.y ?? 0) !== 0) return false;
  }
  return true;
}

/** Distance d'un point au segment [a, b] (os de longueur nulle : distance à son articulation). */
export function distanceToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const vx = bx - ax;
  const vy = by - ay;
  const len2 = vx * vx + vy * vy;
  const t = len2 > 0 ? Math.min(1, Math.max(0, ((px - ax) * vx + (py - ay) * vy) / len2)) : 0;
  const dx = px - (ax + t * vx);
  const dy = py - (ay + t * vy);
  return Math.sqrt(dx * dx + dy * dy);
}
