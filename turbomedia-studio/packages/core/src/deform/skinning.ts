import { MAX_BONE_INFLUENCES, type DeformMesh, type Skeleton, type SkinWeights } from '../types';
import { meshVertexCount, type MeshGeometry } from './mesh';
import { boneEnds, boneWorlds, distanceToSegment, invertAffine, multiplyAffine, type Affine } from './skeleton';

const K = MAX_BONE_INFLUENCES;

/** Influence d'un os sur un sommet. */
export interface Influence {
  bone: number;
  weight: number;
}

/** Arrondi des poids stockés (1/1 000) : JSON compact, différence invisible. */
export const roundWeight = (w: number): number => Math.round(w * 1000) / 1000;

/** En dessous (après normalisation), une influence est négligée : elle ne ferait qu'alourdir le fichier et le calcul. */
const MIN_WEIGHT = 0.01;

/**
 * Garde les `MAX_BONE_INFLUENCES` plus fortes influences, écarte les négligeables et normalise (somme 1).
 * Une liste vide reste vide : le sommet ne suit aucun os.
 */
export function normalizeInfluences(list: readonly Influence[]): Influence[] {
  const merged = new Map<number, number>();
  for (const { bone, weight } of list) if (bone >= 0 && weight > 0) merged.set(bone, (merged.get(bone) ?? 0) + weight);
  let kept = [...merged].map(([bone, weight]) => ({ bone, weight })).sort((a, b) => b.weight - a.weight || a.bone - b.bone).slice(0, K);
  let sum = kept.reduce((s, i) => s + i.weight, 0);
  if (sum <= 0) return [];
  kept = kept.filter((i) => i.weight / sum >= MIN_WEIGHT);
  sum = kept.reduce((s, i) => s + i.weight, 0);
  return kept.map((i) => ({ bone: i.bone, weight: roundWeight(i.weight / sum) }));
}

/** Influences d'un sommet (emplacements vides exclus). */
export function influencesOf(skin: SkinWeights, vertex: number): Influence[] {
  const result: Influence[] = [];
  for (let k = 0; k < K; k++) {
    const bone = skin.bones[vertex * K + k] ?? -1;
    const weight = skin.weights[vertex * K + k] ?? 0;
    if (bone >= 0 && weight > 0) result.push({ bone, weight });
  }
  return result;
}

function writeInfluences(bones: number[], weights: number[], vertex: number, list: readonly Influence[]): void {
  for (let k = 0; k < K; k++) {
    bones[vertex * K + k] = list[k]?.bone ?? -1;
    weights[vertex * K + k] = list[k]?.weight ?? 0;
  }
}

export function emptySkin(vertexCount: number): SkinWeights {
  return { bones: new Array<number>(vertexCount * K).fill(-1), weights: new Array<number>(vertexCount * K).fill(0) };
}

/** Les poids peints correspondent bien à ce maillage (sinon, ils sont ignorés au profit des poids automatiques). */
export function skinMatches(skin: SkinWeights | undefined, vertexCount: number): skin is SkinWeights {
  return !!skin && skin.bones.length === vertexCount * K && skin.weights.length === vertexCount * K;
}

/** Puissance de la décroissance des poids automatiques avec la distance : élevée = chaque zone suit nettement l'os le plus proche. */
const AUTO_FALLOFF = 4;
/** Distance (hauteurs d'image) sous laquelle tous les os sont jugés « également proches » : évite la division par zéro et adoucit les articulations. */
const AUTO_EPSILON = 0.02;

/**
 * Poids automatiques : chaque sommet est influencé par les os les plus proches de sa position de repos,
 * en proportion inverse de la distance à leur segment (à la puissance `AUTO_FALLOFF`), limités aux 4
 * plus proches puis normalisés. Simple, déterministe et instantané (sommets × os distances) : une
 * articulation, à égale distance de deux os, se plie en douceur. Ses limites — deux membres très
 * proches l'un de l'autre, ou une partie collée au corps, s'influencent mutuellement — se corrigent
 * au pinceau de poids.
 * `uvs` : positions de repos normalisées (deux par sommet), converties dans le repère isotrope du squelette.
 */
export function autoSkinWeights(skeleton: Pick<Skeleton, 'aspect' | 'bones'>, uvs: Float32Array): SkinWeights {
  const n = uvs.length / 2;
  const skin = emptySkin(n);
  const count = skeleton.bones.length;
  if (count === 0) return skin;
  // Sans allocation par sommet : ce calcul est refait après chaque retouche du squelette (sommets × os).
  const worlds = boneWorlds(skeleton, false);
  const seg = new Float64Array(count * 4);
  skeleton.bones.forEach((b, i) => {
    const { head, tail } = boneEnds(worlds[i]!, b.length);
    seg.set([head.x, head.y, tail.x, tail.y], i * 4);
  });
  const a = skeleton.aspect;
  const topBone = new Int32Array(K);
  const topWeight = new Float64Array(K);
  for (let v = 0; v < n; v++) {
    const x = uvs[v * 2]! * a;
    const y = uvs[v * 2 + 1]!;
    topBone.fill(-1);
    topWeight.fill(0);
    for (let i = 0; i < count; i++) {
      const d = distanceToSegment(x, y, seg[i * 4]!, seg[i * 4 + 1]!, seg[i * 4 + 2]!, seg[i * 4 + 3]!);
      const w = 1 / (d + AUTO_EPSILON) ** AUTO_FALLOFF;
      // Insertion dans les K meilleures (à égalité, l'os d'index le plus petit reste devant, comme `normalizeInfluences`).
      if (w <= topWeight[K - 1]!) continue;
      let k = K - 1;
      while (k > 0 && w > topWeight[k - 1]!) {
        topWeight[k] = topWeight[k - 1]!;
        topBone[k] = topBone[k - 1]!;
        k--;
      }
      topWeight[k] = w;
      topBone[k] = i;
    }
    // Même résultat que `normalizeInfluences` (déjà trié) : négligeables écartés, puis normalisation et arrondi.
    let sum = 0;
    for (let k = 0; k < K; k++) sum += topWeight[k]!;
    let kept = 0;
    for (let k = 0; k < K; k++) if (topBone[k]! >= 0 && topWeight[k]! / sum >= MIN_WEIGHT) kept += topWeight[k]!;
    let slot = 0;
    for (let k = 0; k < K; k++) {
      if (topBone[k]! < 0 || topWeight[k]! / sum < MIN_WEIGHT) continue;
      skin.bones[v * K + slot] = topBone[k]!;
      skin.weights[v * K + slot] = roundWeight(topWeight[k]! / kept);
      slot++;
    }
  }
  return skin;
}

/**
 * Poids automatiques mémorisés par squelette de repos (`bones`, remplacé à chaque retouche) et par
 * densité de grille : le rendu d'une pose animée — dans le lecteur comme dans l'éditeur — ne les
 * recalcule pas à chaque image.
 */
const autoCache = new WeakMap<readonly unknown[], Map<string, SkinWeights>>();

/** Poids effectifs : ceux peints s'ils correspondent au maillage, sinon les poids automatiques. */
export function effectiveSkinWeights(skeleton: Skeleton, geometry: Pick<MeshGeometry, 'cols' | 'rows' | 'uvs' | 'vertexCount'>): SkinWeights {
  if (skinMatches(skeleton.skin, geometry.vertexCount)) return skeleton.skin;
  let byMesh = autoCache.get(skeleton.bones);
  if (!byMesh) autoCache.set(skeleton.bones, (byMesh = new Map()));
  const key = `${geometry.cols}x${geometry.rows}@${skeleton.aspect}`;
  let skin = byMesh.get(key);
  if (!skin) byMesh.set(key, (skin = autoSkinWeights(skeleton, geometry.uvs)));
  return skin;
}

/** Inverses des transformations de repos, mémorisées par squelette de repos. */
const bindCache = new WeakMap<readonly unknown[], Affine[]>();

/**
 * Matrices de skinning (pose courante × inverse de la pose de repos), une par os : la transformation
 * que chaque os fait subir à un point qui lui serait entièrement attaché.
 */
export function skinningMatrices(skeleton: Skeleton): Affine[] {
  let bind = bindCache.get(skeleton.bones);
  if (!bind) {
    bind = boneWorlds(skeleton, false).map(invertAffine);
    bindCache.set(skeleton.bones, bind);
  }
  const posed = boneWorlds(skeleton, true);
  return posed.map((m, i) => multiplyAffine(m, bind![i]!));
}

/**
 * Linear Blend Skinning, en place : chaque position (normalisée, deux par sommet) devient la moyenne,
 * pondérée par ses poids, des positions que lui donnerait chacun de ses os. Les positions reçues sont
 * celles du maillage déjà « warpé » au repos : une déformation locale (visage) suit ainsi l'os qui la
 * porte. Un sommet sans influence ne bouge pas.
 */
export function applySkinning(skeleton: Skeleton, skin: SkinWeights, positions: Float32Array): void {
  const matrices = skinningMatrices(skeleton);
  if (matrices.length === 0) return;
  const a = skeleton.aspect;
  const n = positions.length / 2;
  for (let v = 0; v < n; v++) {
    let sum = 0;
    let rx = 0;
    let ry = 0;
    const x = positions[v * 2]! * a;
    const y = positions[v * 2 + 1]!;
    for (let k = 0; k < K; k++) {
      const bone = skin.bones[v * K + k]!;
      const w = skin.weights[v * K + k]!;
      if (bone < 0 || w <= 0) continue;
      const m = matrices[bone];
      if (!m) continue;
      rx += w * (m[0] * x + m[2] * y + m[4]);
      ry += w * (m[1] * x + m[3] * y + m[5]);
      sum += w;
    }
    if (sum <= 0) continue;
    positions[v * 2] = rx / sum / a;
    positions[v * 2 + 1] = ry / sum;
  }
}

/** Poids d'un os sur chaque sommet (0–1) : visualisation de sa zone d'influence. */
export function boneWeightMap(skin: SkinWeights, bone: number, vertexCount: number): Float32Array {
  const out = new Float32Array(vertexCount);
  for (let i = 0; i < vertexCount * K; i++) if (skin.bones[i] === bone) out[Math.floor(i / K)] = skin.weights[i]!;
  return out;
}

/** Os dominant de chaque sommet (−1 : aucun) et son poids : visualisation de toutes les zones d'influence à la fois. */
export function dominantBones(skin: SkinWeights, vertexCount: number): { bones: Int16Array; weights: Float32Array } {
  const bones = new Int16Array(vertexCount).fill(-1);
  const weights = new Float32Array(vertexCount);
  for (let i = 0; i < vertexCount * K; i++) {
    const v = Math.floor(i / K);
    if (skin.bones[i]! >= 0 && skin.weights[i]! > weights[v]!) {
      bones[v] = skin.bones[i]!;
      weights[v] = skin.weights[i]!;
    }
  }
  return { bones, weights };
}

export type PaintMode = 'add' | 'remove';

/**
 * Pinceau de poids : pour chaque sommet touché, augmente (`add`) ou diminue (`remove`) le poids de
 * l'os `bone` de `amount` (0–1), en gardant la somme des poids à 1 — le poids gagné est pris aux autres
 * os du sommet, proportionnellement ; le poids retiré leur est rendu. Si le sommet ne dépend que de cet
 * os, le poids retiré va aux os proposés par `fallback(sommet)` (typiquement : ceux que les poids
 * automatiques y placeraient, ou le parent) — un sommet ne se retrouve jamais « orphelin » ; sans
 * proposition, il garde son poids.
 */
export function paintSkinWeights(
  skin: SkinWeights,
  strokes: Iterable<readonly [vertex: number, amount: number]>,
  bone: number,
  mode: PaintMode,
  fallback?: (vertex: number) => readonly Influence[],
): SkinWeights {
  const bones = [...skin.bones];
  const weights = [...skin.weights];
  const current: SkinWeights = { bones, weights };
  for (const [vertex, amount] of strokes) {
    if (amount <= 0 || vertex < 0 || vertex * K >= bones.length) continue;
    const list = influencesOf(current, vertex);
    const old = list.find((i) => i.bone === bone)?.weight ?? 0;
    let others = list.filter((i) => i.bone !== bone);
    const next = Math.min(1, Math.max(0, old + (mode === 'add' ? amount : -amount)));
    if (next === old) continue;
    if (others.length === 0 && mode === 'remove') {
      others = (fallback?.(vertex) ?? []).filter((i) => i.bone !== bone && i.weight > 0);
      if (others.length === 0) continue;
    }
    const othersSum = others.reduce((s, i) => s + i.weight, 0);
    const result: Influence[] = [];
    if (next > 0) result.push({ bone, weight: next });
    const rest = 1 - next;
    if (othersSum > 0) for (const o of others) result.push({ bone: o.bone, weight: (o.weight / othersSum) * rest });
    writeInfluences(bones, weights, vertex, normalizeInfluences(result));
  }
  return current;
}

/**
 * Ré-indexe les os référencés (suppression ou réordonnancement d'os) : `map(ancien) → nouvel index`,
 * ou −1 pour un os supprimé — son poids est alors rendu aux autres os du sommet, ou à `fallback(ancien)`
 * (typiquement le parent) s'il était seul.
 */
export function remapSkin(skin: SkinWeights, map: (bone: number) => number, fallback?: (bone: number) => number): SkinWeights {
  const n = skin.bones.length / K;
  const out = emptySkin(n);
  for (let v = 0; v < n; v++) {
    const list = influencesOf(skin, v);
    const kept = list.map((i) => ({ bone: map(i.bone), weight: i.weight })).filter((i) => i.bone >= 0);
    if (kept.length === 0 && list.length > 0 && fallback) {
      const target = fallback(list[0]!.bone);
      if (target >= 0) kept.push({ bone: target, weight: 1 });
    }
    writeInfluences(out.bones, out.weights, v, normalizeInfluences(kept));
  }
  return out;
}

/**
 * Ré-échantillonne les poids peints sur une nouvelle densité de grille (mélange bilinéaire des
 * influences des 4 sommets voisins de l'ancienne grille) : changer la densité du maillage conserve le
 * travail de peinture, à la résolution près.
 */
export function resampleSkin(skin: SkinWeights | undefined, from: Pick<DeformMesh, 'cols' | 'rows'>, to: Pick<DeformMesh, 'cols' | 'rows'>): SkinWeights | undefined {
  if (!skinMatches(skin, meshVertexCount(from))) return undefined;
  const fs = from.cols + 1;
  const out = emptySkin(meshVertexCount(to));
  for (let r = 0; r <= to.rows; r++) {
    for (let c = 0; c <= to.cols; c++) {
      const fx = (c / to.cols) * from.cols;
      const fy = (r / to.rows) * from.rows;
      const c0 = Math.min(from.cols - 1, Math.floor(fx));
      const r0 = Math.min(from.rows - 1, Math.floor(fy));
      const tx = fx - c0;
      const ty = fy - r0;
      const mix: Influence[] = [];
      const add = (cc: number, rr: number, f: number) => {
        if (f > 0) for (const i of influencesOf(skin, rr * fs + cc)) mix.push({ bone: i.bone, weight: i.weight * f });
      };
      add(c0, r0, (1 - tx) * (1 - ty));
      add(c0 + 1, r0, tx * (1 - ty));
      add(c0, r0 + 1, (1 - tx) * ty);
      add(c0 + 1, r0 + 1, tx * ty);
      writeInfluences(out.bones, out.weights, r * (to.cols + 1) + c, normalizeInfluences(mix));
    }
  }
  return out;
}
