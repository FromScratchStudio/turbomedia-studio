import type { Bone, BonePose, IkChain, Skeleton } from '../types';
import { angleOf, applyAffine, boneLocal, multiplyAffine, type Affine } from './skeleton';

const DEG = Math.PI / 180;

/** Angle ramené dans ]-180, 180]. */
export function normalizeAngle(deg: number): number {
  const a = ((((deg + 180) % 360) + 360) % 360) - 180;
  return a === -180 ? 180 : a;
}

/** Rotation de pose bornée par la contrainte de l'os (`minRotation`/`maxRotation`), s'il en a une. */
export function clampRotation(bone: Pick<Bone, 'minRotation' | 'maxRotation'>, rotation: number): number {
  let r = rotation;
  if (bone.minRotation !== undefined && r < bone.minRotation) r = bone.minRotation;
  if (bone.maxRotation !== undefined && r > bone.maxRotation) r = bone.maxRotation;
  return r;
}

/** Os d'une chaîne IK : l'os terminal et son parent, si la chaîne est utilisable. */
export function ikBones(skeleton: { bones: readonly Bone[] }, chain: Pick<IkChain, 'boneId'>): { upper: Bone; lower: Bone } | null {
  const lower = skeleton.bones.find((b) => b.id === chain.boneId);
  const upper = lower?.parentId ? skeleton.bones.find((b) => b.id === lower.parentId) : undefined;
  return lower && upper ? { upper, lower } : null;
}

/** Transformations globales posées (pose donnée), indexées par id. */
function worldsById(bones: readonly Bone[], pose: Record<string, BonePose>): Map<string, Affine> {
  const byId = new Map<string, Affine>();
  for (const bone of bones) {
    const local = boneLocal(bone, pose[bone.id]);
    const parent = bone.parentId ? byId.get(bone.parentId) : undefined;
    byId.set(bone.id, parent ? multiplyAffine(parent, local) : local);
  }
  return byId;
}

/**
 * Résolution analytique d'une chaîne à deux segments (loi des cosinus), dans le repère du squelette.
 * Renvoie les rotations de pose de l'os parent (`upper`) et de l'os terminal (`lower`) qui amènent
 * l'extrémité du second sur la cible — ou au plus près si elle est hors d'atteinte (bras tendu vers
 * elle). Les contraintes de rotation sont ensuite appliquées.
 */
export function solveTwoBoneIk(bones: readonly Bone[], pose: Record<string, BonePose>, chain: IkChain): { upper: number; lower: number } | null {
  const pair = ikBones({ bones }, chain);
  if (!pair) return null;
  const { upper, lower } = pair;
  const worlds = worldsById(bones, pose);
  const upperWorld = worlds.get(upper.id)!;
  const parentAngle = upper.parentId ? angleOf(worlds.get(upper.parentId)!) : 0;
  // Épaule (tête du bras), coude (tête de l'avant-bras) dans la pose courante ; longueurs des deux segments.
  const shoulder = { x: upperWorld[4], y: upperWorld[5] };
  const elbowLocal = { x: lower.x + (pose[lower.id]?.x ?? 0), y: lower.y + (pose[lower.id]?.y ?? 0) };
  const elbow = applyAffine(upperWorld, elbowLocal.x, elbowLocal.y);
  const a = Math.hypot(elbow.x - shoulder.x, elbow.y - shoulder.y);
  const b = lower.length;
  if (a <= 1e-9 || b <= 1e-9) return null;
  const dx = chain.x - shoulder.x;
  const dy = chain.y - shoulder.y;
  // Distance bornée à ce que la chaîne peut atteindre ; bras exactement tendu : angle nul (pas de marge qui le plierait).
  const d = Math.max(1e-9, Math.min(a + b, Math.max(Math.abs(a - b), Math.hypot(dx, dy))));
  const base = Math.atan2(dy, dx);
  const cosAlpha = Math.min(1, Math.max(-1, (a * a + d * d - b * b) / (2 * a * d)));
  const theta1 = base - chain.bend * Math.acos(cosAlpha);
  const joint = { x: shoulder.x + a * Math.cos(theta1), y: shoulder.y + a * Math.sin(theta1) };
  const theta2 = Math.atan2(chain.y - joint.y, chain.x - joint.x);
  // Angle du coude vu de l'épaule, dans le repère du bras : la rotation du bras doit l'aligner sur theta1.
  const phi = Math.atan2(elbowLocal.y, elbowLocal.x) / DEG;
  const upperWorldAngle = theta1 / DEG - phi;
  const upperRotation = clampRotation(upper, normalizeAngle(upperWorldAngle - parentAngle - upper.rotation));
  const realUpperAngle = parentAngle + upper.rotation + upperRotation;
  const lowerRotation = clampRotation(lower, normalizeAngle(theta2 / DEG - realUpperAngle - lower.rotation));
  return { upper: upperRotation, lower: lowerRotation };
}

const resolved = new WeakMap<object, Skeleton>();

/**
 * Pose effective : pose courante, contraintes de rotation appliquées, puis chaînes IK actives résolues
 * dans l'ordre (une chaîne peut dépendre d'une autre plus proche de la racine). Renvoie le squelette
 * lui-même s'il n'a ni contrainte ni IK active (même objet : rien à recalculer) ; mémorisée sinon.
 */
export function resolvePose(skeleton: Skeleton): Skeleton {
  const chains = skeleton.ik?.filter((c) => c.enabled) ?? [];
  const limited = skeleton.bones.some((b) => b.minRotation !== undefined || b.maxRotation !== undefined);
  if (chains.length === 0 && !limited) return skeleton;
  const cached = resolved.get(skeleton);
  if (cached) return cached;
  const pose: Record<string, BonePose> = { ...skeleton.pose };
  if (limited) {
    for (const bone of skeleton.bones) {
      const r = pose[bone.id]?.rotation ?? 0;
      const c = clampRotation(bone, r);
      if (c !== r) pose[bone.id] = { ...pose[bone.id], rotation: c };
    }
  }
  // Ordre : chaînes dont l'os parent est le moins profond d'abord.
  const depth = (id: string): number => {
    let d = 0;
    for (let b = skeleton.bones.find((x) => x.id === id); b?.parentId; b = skeleton.bones.find((x) => x.id === b!.parentId)) d++;
    return d;
  };
  for (const chain of [...chains].sort((p, q) => depth(p.boneId) - depth(q.boneId))) {
    const solution = solveTwoBoneIk(skeleton.bones, pose, chain);
    const pair = ikBones(skeleton, chain);
    if (!solution || !pair) continue;
    pose[pair.upper.id] = { ...pose[pair.upper.id], rotation: solution.upper };
    pose[pair.lower.id] = { ...pose[pair.lower.id], rotation: solution.lower };
  }
  const result: Skeleton = { ...skeleton, pose };
  resolved.set(skeleton, result);
  return result;
}

/** Une chaîne IK active pilote-t-elle cet os (bras ou avant-bras d'une chaîne) ? */
export function isIkDriven(skeleton: Pick<Skeleton, 'bones' | 'ik'>, boneId: string): boolean {
  return (skeleton.ik ?? []).some((c) => {
    if (!c.enabled) return false;
    const pair = ikBones(skeleton, c);
    return pair?.lower.id === boneId || pair?.upper.id === boneId;
  });
}
