import { boneEnds, boneWorlds, softWeight, type Group, type LayerProps, type Skeleton } from '@turbomedia/core';
import { meshToStage, stageToMesh, type Point, type WarpFrame } from './warpGeometry';

/**
 * Géométrie de l'outil Squelette sur la scène. Le squelette vit dans un repère isotrope propre à
 * l'image (unité = hauteur du contenu, largeur = `skeleton.aspect`, voir `Skeleton`) ; on passe par les
 * coordonnées normalisées du maillage pour rejoindre la scène, exactement comme le rendu.
 */

export function skeletonToStage(f: WarpFrame, skeleton: Pick<Skeleton, 'aspect'>, p: Point): Point {
  return meshToStage(f, p.x / skeleton.aspect, p.y);
}

export function stageToSkeleton(f: WarpFrame, skeleton: Pick<Skeleton, 'aspect'>, p: Point): Point {
  const m = stageToMesh(f, p);
  return { x: m.x * skeleton.aspect, y: m.y };
}

/**
 * Repère d'un squelette vu de la scène : celui d'une image (coordonnées du contenu, voir
 * `skeletonToStage`) ou celui d'un groupe (pixels du groupe au repos, composés avec la transformation
 * du groupe à l'instant courant, voir `groupSpace`).
 */
export interface RigSpace {
  toStage(p: Point): Point;
  toSkeleton(p: Point): Point;
}

export function layerSpace(f: WarpFrame, skeleton: Pick<Skeleton, 'aspect'>): RigSpace {
  return { toStage: (p) => skeletonToStage(f, skeleton, p), toSkeleton: (p) => stageToSkeleton(f, skeleton, p) };
}

/** Repère du groupe : même transformation que `composeGroupState` (décalage, puis rotation/échelle autour du centre du cadre). */
export function groupSpace(group: Pick<Group, 'originX' | 'originY'>, g: Pick<LayerProps, 'x' | 'y' | 'width' | 'height' | 'rotation' | 'scale'>): RigSpace {
  const pivotX = group.originX + g.width / 2;
  const pivotY = group.originY + g.height / 2;
  const a = (g.rotation * Math.PI) / 180;
  const s = g.scale || 1;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const dx = g.x - group.originX;
  const dy = g.y - group.originY;
  return {
    toStage: (p) => {
      const cx = p.x - pivotX;
      const cy = p.y - pivotY;
      return { x: pivotX + dx + s * (cx * cos - cy * sin), y: pivotY + dy + s * (cx * sin + cy * cos) };
    },
    toSkeleton: (q) => {
      const cx = (q.x - pivotX - dx) / s;
      const cy = (q.y - pivotY - dy) / s;
      return { x: pivotX + cx * cos + cy * sin, y: pivotY - cx * sin + cy * cos };
    },
  };
}

export interface StageBone {
  id: string;
  index: number;
  head: Point;
  tail: Point;
  /** Angle global de l'os (degrés), dans le repère du squelette. */
  angle: number;
}

/** Os en coordonnées de scène, pose de repos ou pose courante (`posed`). */
export function stageBones(space: RigSpace, skeleton: Skeleton, posed: boolean): StageBone[] {
  const worlds = boneWorlds(skeleton, posed);
  return skeleton.bones.map((b, index) => {
    const world = worlds[index]!;
    const ends = boneEnds(world, b.length);
    return {
      id: b.id,
      index,
      head: space.toStage(ends.head),
      tail: space.toStage(ends.tail),
      angle: (Math.atan2(world[1], world[0]) * 180) / Math.PI,
    };
  });
}

export type BonePart = 'head' | 'tail' | 'body';

const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

function distToSegment(p: Point, a: Point, b: Point): number {
  const vx = b.x - a.x;
  const vy = b.y - a.y;
  const len2 = vx * vx + vy * vy;
  const t = len2 > 0 ? Math.min(1, Math.max(0, ((p.x - a.x) * vx + (p.y - a.y) * vy) / len2)) : 0;
  return Math.hypot(p.x - (a.x + t * vx), p.y - (a.y + t * vy));
}

/**
 * Partie d'os sous le pointeur, dans un rayon `radius` (unités de scène). Priorité aux poignées
 * (articulations), d'abord celles de l'os sélectionné ; puis au corps de l'os le plus proche.
 */
export function hitBone(bones: readonly StageBone[], p: Point, radius: number, selectedId: string | null): { id: string; part: BonePart } | null {
  const ordered = selectedId ? [...bones.filter((b) => b.id === selectedId), ...bones.filter((b) => b.id !== selectedId)] : bones;
  for (const b of ordered) {
    if (dist(p, b.tail) <= radius) return { id: b.id, part: 'tail' };
    if (dist(p, b.head) <= radius) return { id: b.id, part: 'head' };
  }
  let best: { id: string; part: BonePart } | null = null;
  let bestD = radius;
  for (const b of bones) {
    const d = distToSegment(p, b.head, b.tail);
    if (d <= bestD) {
      bestD = d;
      best = { id: b.id, part: 'body' };
    }
  }
  return best;
}

/** Os le plus proche dont l'extrémité (queue) est à moins de `radius` de `p` : point d'accroche d'un os chaîné. */
export function tailNear(bones: readonly StageBone[], p: Point, radius: number): StageBone | null {
  let best: StageBone | null = null;
  let bestD = radius;
  for (const b of bones) {
    const d = dist(p, b.tail);
    if (d <= bestD) {
      bestD = d;
      best = b;
    }
  }
  return best;
}

/** Angle (degrés) du vecteur a → b. */
export const angleBetween = (a: Point, b: Point): number => (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;

/** Écart d'angle ramené dans ]-180, 180] (pour suivre une rotation continue sans saut à ±180°). */
export function wrapAngle(deg: number): number {
  const a = ((((deg + 180) % 360) + 360) % 360) - 180;
  return a === -180 ? 180 : a;
}

/**
 * Coup de pinceau de poids : sommets (parmi `candidates`) à moins de `radius` (unités de scène) du
 * centre, avec une intensité qui décroît du centre vers le bord (même profil que les points souples).
 */
export function brushStrokes(stage: Float32Array, center: Point, radius: number, strength: number, candidates: Iterable<number>): [number, number][] {
  const result: [number, number][] = [];
  for (const i of candidates) {
    const w = softWeight(Math.hypot(stage[i * 2]! - center.x, stage[i * 2 + 1]! - center.y), radius);
    if (w > 0) result.push([i, w * strength]);
  }
  return result;
}

/** Couleurs des os (zones d'influence, squelette) : contrastées entre elles et sur une image claire ou sombre. */
const PALETTE = ['#e6194b', '#3cb44b', '#4363d8', '#f58231', '#911eb4', '#42d4f4', '#f032e6', '#bfef45', '#469990', '#9a6324'];
export const boneColor = (index: number): string => PALETTE[index % PALETTE.length]!;
