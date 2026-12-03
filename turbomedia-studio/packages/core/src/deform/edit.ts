import { createId } from '../ids';
import type { Layer, LayerDeform, SoftDeformer } from '../types';
import { clampDivisions, defaultMesh, meshVertexCount } from './mesh';
import { pruneDeformChannels } from './channels';
import { resampleSkin } from './skinning';
import { resampleOffsets, roundOffset } from './warp';

/** Rayon par défaut d'un nouveau point souple, en hauteurs de contenu (voir `SoftDeformer.radius`). */
export const DEFAULT_SOFT_RADIUS = 0.2;
export const MIN_SOFT_RADIUS = 0.01;
export const MAX_SOFT_RADIUS = 2;

/** Seuls les calques image sont déformables (le contenu d'une vidéo, d'un texte ou d'une iframe n'est pas une texture fixe). */
export function canDeform(layer: Pick<Layer, 'kind'>): boolean {
  return layer.kind === 'image';
}

/** Active la déformation avec un maillage par défaut proportionné au contenu (`aspect` = largeur/hauteur). Sans effet si déjà active ou non applicable. */
export function enableDeform(layer: Layer, aspect: number): Layer {
  if (layer.deform || !canDeform(layer)) return layer;
  return { ...layer, deform: { mesh: defaultMesh(aspect), deformers: [] } };
}

export function removeDeform(layer: Layer): Layer {
  if (!layer.deform) return layer;
  const { deform: _deform, ...rest } = layer;
  return rest;
}

function mapDeform(layer: Layer, fn: (deform: LayerDeform) => LayerDeform): Layer {
  return layer.deform ? { ...layer, deform: fn(layer.deform) } : layer;
}

/** Retire les déplacements nuls (absents = aucun) pour garder un JSON léger. */
function withOffsets(deform: LayerDeform, offsets: number[] | undefined): LayerDeform {
  const { offsets: _old, ...rest } = deform;
  return offsets && offsets.some((v) => v !== 0) ? { ...rest, offsets } : rest;
}

/** Annule toute déformation (sommets et points souples) ; garde le maillage. */
export function resetDeform(layer: Layer): Layer {
  return mapDeform(layer, (d) => pruneDeformChannels({ ...withOffsets(d, undefined), deformers: [] }));
}

/**
 * Change la densité de la grille : les déplacements directs et les poids peints sont ré-échantillonnés
 * (la forme sculptée et la peinture sont conservées, à la résolution près) ; le découpage des zones transparentes, propre à l'ancienne
 * grille, est effacé — à recalculer par l'appelant s'il est demandé (`trim`), voir `setMeshCull`.
 */
export function setMeshDensity(layer: Layer, cols: number, rows: number): Layer {
  return mapDeform(layer, (d) => {
    const mesh = { cols: clampDivisions(cols), rows: clampDivisions(rows), trim: d.mesh.trim };
    if (mesh.cols === d.mesh.cols && mesh.rows === d.mesh.rows) return d;
    const next: LayerDeform = { ...withOffsets(d, resampleOffsets(d.offsets, d.mesh, mesh)), mesh };
    // Poids peints : ré-échantillonnés eux aussi (le travail de peinture est conservé, à la résolution près).
    if (d.skeleton?.skin) {
      const { skin: _old, ...skeleton } = d.skeleton;
      const skin = resampleSkin(d.skeleton.skin, d.mesh, mesh);
      next.skeleton = skin ? { ...skeleton, skin } : skeleton;
    }
    return next;
  });
}

/** Mémorise le découpage des cellules transparentes (calculé par l'éditeur à partir des pixels) et l'option `trim`. */
export function setMeshCull(layer: Layer, trim: boolean, cull: readonly number[] | undefined): Layer {
  return mapDeform(layer, (d) => {
    const { cull: _old, ...mesh } = d.mesh;
    return { ...d, mesh: trim && cull && cull.length > 0 ? { ...mesh, trim, cull: [...cull] } : { ...mesh, trim } };
  });
}

/**
 * Déplacement direct de sommets : `base` est l'état des déplacements au DÉBUT du geste (pas l'état
 * courant), et (`du`, `dv`) le déplacement total depuis ce début — un glisser ne cumule donc pas
 * d'erreurs d'arrondi d'une image à l'autre.
 */
export function offsetVertices(layer: Layer, base: readonly number[] | undefined, indices: readonly number[], du: number, dv: number): Layer {
  return mapDeform(layer, (d) => {
    const n = meshVertexCount(d.mesh);
    const offsets = base && base.length === n * 2 ? [...base] : new Array<number>(n * 2).fill(0);
    for (const i of indices) {
      if (i < 0 || i >= n) continue;
      offsets[i * 2] = roundOffset(offsets[i * 2]! + du);
      offsets[i * 2 + 1] = roundOffset(offsets[i * 2 + 1]! + dv);
    }
    return withOffsets(d, offsets);
  });
}

/** Remet au repos les sommets donnés (tous si `indices` est absent). */
export function resetVertices(layer: Layer, indices?: readonly number[]): Layer {
  return mapDeform(layer, (d) => {
    if (!indices || !d.offsets) return withOffsets(d, undefined);
    const offsets = [...d.offsets];
    for (const i of indices) {
      if (i * 2 + 1 < offsets.length) offsets[i * 2] = offsets[i * 2 + 1] = 0;
    }
    return withOffsets(d, offsets);
  });
}

const clampRadius = (r: number) => Math.min(MAX_SOFT_RADIUS, Math.max(MIN_SOFT_RADIUS, r));

/** Ajoute un point souple au repos en (`u`, `v`) ; renvoie aussi son id (pour le sélectionner, puis le tirer). */
export function addSoftDeformer(layer: Layer, u: number, v: number, radius = DEFAULT_SOFT_RADIUS): { layer: Layer; id?: string } {
  if (!layer.deform) return { layer };
  const deformer: SoftDeformer = { kind: 'soft', id: createId(), u: roundOffset(u), v: roundOffset(v), dx: 0, dy: 0, radius: clampRadius(radius) };
  return { layer: mapDeform(layer, (d) => ({ ...d, deformers: [...d.deformers, deformer] })), id: deformer.id };
}

export function updateSoftDeformer(layer: Layer, id: string, patch: Partial<Pick<SoftDeformer, 'u' | 'v' | 'dx' | 'dy' | 'radius'>>): Layer {
  return mapDeform(layer, (d) => ({
    ...d,
    deformers: d.deformers.map((x) => {
      if (x.id !== id) return x;
      const next = { ...x };
      for (const key of ['u', 'v', 'dx', 'dy'] as const) if (patch[key] !== undefined) next[key] = roundOffset(patch[key]!);
      if (patch.radius !== undefined) next.radius = clampRadius(patch.radius);
      return next;
    }),
  }));
}

export function removeDeformer(layer: Layer, id: string): Layer {
  return mapDeform(layer, (d) => pruneDeformChannels({ ...d, deformers: d.deformers.filter((x) => x.id !== id) }));
}
