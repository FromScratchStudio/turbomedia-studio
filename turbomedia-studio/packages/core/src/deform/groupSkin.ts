import { applyAffine, distanceToSegment, invertAffine, type Affine } from './skeleton';

/**
 * Pliage d'un calque image entre plusieurs os du squelette de son groupe : transformation du contenu
 * (coordonnées normalisées du maillage) vers le repère du groupe, déplacements des os concernés et
 * leurs segments de repos (pour les poids automatiques).
 */
export interface GroupSkin {
  toGroup: Affine;
  deltas: Affine[];
  /** Segments de repos des os (repère du groupe) : x0, y0, x1, y1 par os. */
  segments: Float64Array;
  /** Échelle de longueur du calque (px) : adoucissement des poids aux articulations, proportionné au calque. */
  scale: number;
}

/** Le pliage ne déplace rien (os au repos). */
export function isGroupSkinIdentity(skin: GroupSkin): boolean {
  return skin.deltas.every((m) => Math.abs(m[0] - 1) < 1e-9 && Math.abs(m[1]) < 1e-9 && Math.abs(m[2]) < 1e-9 && Math.abs(m[3] - 1) < 1e-9 && Math.abs(m[4]) < 1e-6 && Math.abs(m[5]) < 1e-6);
}

/**
 * Applique le pliage, en place : chaque sommet (positions normalisées, déjà déformées par le warp et le
 * squelette propre de l'image) est porté dans le repère du groupe, déplacé par le mélange des os les
 * plus proches de sa position de REPOS (`uvs`) — mêmes poids automatiques que le cas « image unique » —
 * puis ramené dans le repère du contenu.
 */
export function applyGroupSkin(skin: GroupSkin, uvs: Float32Array, positions: Float32Array): void {
  const toUv = invertAffine(skin.toGroup);
  const n = positions.length / 2;
  const count = skin.deltas.length;
  const eps = 0.02 * skin.scale;
  const w = new Float64Array(count);
  for (let v = 0; v < n; v++) {
    const rest = applyAffine(skin.toGroup, uvs[v * 2]!, uvs[v * 2 + 1]!);
    let sum = 0;
    for (let i = 0; i < count; i++) {
      const d = distanceToSegment(rest.x, rest.y, skin.segments[i * 4]!, skin.segments[i * 4 + 1]!, skin.segments[i * 4 + 2]!, skin.segments[i * 4 + 3]!);
      w[i] = 1 / (d + eps) ** 4;
      sum += w[i]!;
    }
    const g = applyAffine(skin.toGroup, positions[v * 2]!, positions[v * 2 + 1]!);
    let x = 0;
    let y = 0;
    for (let i = 0; i < count; i++) {
      const m = skin.deltas[i]!;
      const k = w[i]! / sum;
      x += k * (m[0] * g.x + m[2] * g.y + m[4]);
      y += k * (m[1] * g.x + m[3] * g.y + m[5]);
    }
    const back = applyAffine(toUv, x, y);
    positions[v * 2] = back.x;
    positions[v * 2 + 1] = back.y;
  }
}
