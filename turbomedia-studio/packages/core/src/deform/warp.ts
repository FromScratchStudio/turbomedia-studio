import type { Deformer, DeformerKind, DeformMesh, Fit, LayerDeform, SoftDeformer } from '../types';
import { meshVertexCount, type MeshGeometry } from './mesh';
import { applyGroupSkin, isGroupSkinIdentity, type GroupSkin } from './groupSkin';
import { resolvePose } from './ik';
import { isPoseIdentity } from './skeleton';
import { applySkinning, effectiveSkinWeights } from './skinning';

/**
 * Influence d'un point souple sur un sommet à la distance `d` (même unité que `radius`) : 1 au centre,
 * décroissance progressive, exactement 0 à partir de `radius`. Noyau de Wendland `(1 − (d/r)²)²` :
 * continu, à dérivée nulle au bord — pas de « marche » visible à la limite de la zone d'influence.
 */
export function softWeight(d: number, radius: number): number {
  if (radius <= 0 || d >= radius) return 0;
  const q = d / radius;
  const k = 1 - q * q;
  return k * k;
}

/**
 * Évaluateur d'un genre de déformateur : ajoute sa contribution aux positions `out` (normalisées, deux
 * par sommet), à partir des positions de REPOS `rest` (les UV) — chaque déformateur lit le repos, pas le
 * résultat des précédents, si bien que l'ordre n'influe pas sur le résultat des effets additifs.
 * `aspect` = largeur/hauteur du contenu, pour mesurer les distances en pixels plutôt qu'en unités normalisées.
 */
export type DeformerEvaluator<D extends Deformer = Deformer> = (deformer: D, rest: Float32Array, out: Float32Array, aspect: number) => void;

function applySoft(d: SoftDeformer, rest: Float32Array, out: Float32Array, aspect: number): void {
  if (d.dx === 0 && d.dy === 0) return;
  const n = rest.length / 2;
  for (let i = 0; i < n; i++) {
    const du = (rest[i * 2]! - d.u) * aspect;
    const dv = rest[i * 2 + 1]! - d.v;
    const w = softWeight(Math.sqrt(du * du + dv * dv), d.radius);
    if (w === 0) continue;
    out[i * 2] = out[i * 2]! + w * d.dx;
    out[i * 2 + 1] = out[i * 2 + 1]! + w * d.dy;
  }
}

/** Registre des évaluateurs : ajouter un genre de déformation = un type dans `Deformer` + une entrée ici. */
export const DEFORMER_EVALUATORS: { [K in DeformerKind]: DeformerEvaluator<Extract<Deformer, { kind: K }>> } = {
  soft: applySoft,
};

export interface EvaluateOptions {
  /** Pliage du calque entre plusieurs os du squelette de son groupe (cas multicouche), appliqué en dernier. */
  groupSkin?: GroupSkin;
  /**
   * Appliquer la pose du squelette (défaut : oui). `false` montre l'image dans la pose de REPOS, warp
   * compris : c'est la vue des modes d'édition qui travaillent au repos (maillage, squelette, poids).
   */
  pose?: boolean;
}

/**
 * Positions déformées (normalisées 0–1 dans le rectangle du contenu, deux par sommet). Pipeline :
 * repos → déplacements directs → déformateurs (le « warp », au repos) → skinning par le squelette
 * (pose courante). Le warp précède le skinning : une déformation locale (une expression du visage)
 * suit l'os qui porte cette partie du dessin. `out` est réutilisé s'il a la bonne taille (pas
 * d'allocation par image lors d'une animation).
 */
export function evaluateDeform(deform: LayerDeform, geometry: MeshGeometry, aspect: number, out?: Float32Array, options: EvaluateOptions = {}): Float32Array {
  const result = out && out.length === geometry.uvs.length ? out : new Float32Array(geometry.uvs.length);
  result.set(geometry.uvs);
  const offsets = deform.offsets;
  if (offsets && offsets.length === result.length) {
    for (let i = 0; i < result.length; i++) result[i] = result[i]! + offsets[i]!;
  }
  const a = Number.isFinite(aspect) && aspect > 0 ? aspect : 1;
  for (const deformer of deform.deformers) {
    (DEFORMER_EVALUATORS[deformer.kind] as DeformerEvaluator)(deformer, geometry.uvs, result, a);
  }
  // Pose effective : contraintes de rotation et cinématique inverse résolues (voir `resolvePose`).
  const skeleton = deform.skeleton && options.pose !== false ? resolvePose(deform.skeleton) : undefined;
  if (skeleton && !isPoseIdentity(skeleton)) {
    applySkinning(skeleton, effectiveSkinWeights(skeleton, geometry), result);
  }
  if (options.groupSkin && options.pose !== false && !isGroupSkinIdentity(options.groupSkin)) applyGroupSkin(options.groupSkin, geometry.uvs, result);
  return result;
}

/** La déformation ne change rien à l'image (aucun déplacement effectif) : le rendu peut dessiner l'image telle quelle. */
export function isDeformIdentity(deform: LayerDeform, options: EvaluateOptions = {}): boolean {
  if (deform.offsets?.some((v) => v !== 0)) return false;
  if (deform.skeleton && options.pose !== false && !isPoseIdentity(resolvePose(deform.skeleton))) return false;
  if (options.groupSkin && options.pose !== false && !isGroupSkinIdentity(options.groupSkin)) return false;
  return deform.deformers.every((d) => d.dx === 0 && d.dy === 0);
}

/**
 * Ré-échantillonne les déplacements directs sur une nouvelle densité de grille (interpolation
 * bilinéaire du champ de déplacement) : changer la densité du maillage conserve la forme déjà sculptée,
 * au lieu de la perdre.
 */
export function resampleOffsets(offsets: readonly number[] | undefined, from: Pick<DeformMesh, 'cols' | 'rows'>, to: Pick<DeformMesh, 'cols' | 'rows'>): number[] | undefined {
  if (!offsets || offsets.length !== meshVertexCount(from) * 2) return undefined;
  const fs = from.cols + 1;
  const at = (c: number, r: number, k: 0 | 1) => offsets[(r * fs + c) * 2 + k]!;
  const result: number[] = [];
  for (let r = 0; r <= to.rows; r++) {
    for (let c = 0; c <= to.cols; c++) {
      const fx = (c / to.cols) * from.cols;
      const fy = (r / to.rows) * from.rows;
      const c0 = Math.min(from.cols - 1, Math.floor(fx));
      const r0 = Math.min(from.rows - 1, Math.floor(fy));
      const tx = fx - c0;
      const ty = fy - r0;
      for (const k of [0, 1] as const) {
        const top = at(c0, r0, k) * (1 - tx) + at(c0 + 1, r0, k) * tx;
        const bottom = at(c0, r0 + 1, k) * (1 - tx) + at(c0 + 1, r0 + 1, k) * tx;
        result.push(roundOffset(top * (1 - ty) + bottom * ty));
      }
    }
  }
  return result.some((v) => v !== 0) ? result : undefined;
}

/** Arrondi des valeurs stockées (1/10 000 de la taille du contenu, soit 0,4 px sur une image de 4 000 px) : JSON compact, précision invisible. */
export const roundOffset = (v: number): number => Math.round(v * 10_000) / 10_000;

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Rectangle occupé par le contenu de l'image dans la boîte du calque, selon `fit` — même calcul que
 * `object-fit` en CSS (`fill`, `contain`, `cover`), pour que l'image déformée se superpose exactement à
 * l'image non déformée. Sans dimensions intrinsèques connues, le contenu remplit la boîte.
 */
export function contentRect(fit: Fit, boxWidth: number, boxHeight: number, naturalWidth: number, naturalHeight: number): Rect {
  if (fit === 'fill' || !(naturalWidth > 0) || !(naturalHeight > 0)) return { x: 0, y: 0, width: boxWidth, height: boxHeight };
  const sx = boxWidth / naturalWidth;
  const sy = boxHeight / naturalHeight;
  const s = fit === 'contain' ? Math.min(sx, sy) : Math.max(sx, sy);
  const width = naturalWidth * s;
  const height = naturalHeight * s;
  return { x: (boxWidth - width) / 2, y: (boxHeight - height) / 2, width, height };
}
