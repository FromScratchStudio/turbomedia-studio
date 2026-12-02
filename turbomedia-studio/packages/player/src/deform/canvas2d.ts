/**
 * Rendu d'un maillage texturé en Canvas 2D : chaque triangle de l'image source est reporté sur son
 * triangle de destination par une transformation affine (`setTransform`), limitée au triangle par un
 * `clip`. Fonctionne partout, y compris quand WebGL est indisponible ou refuse la texture (image d'une
 * autre origine, page ouverte en `file://`) — c'est le rendu de repli de `WebGLMeshRasterizer`.
 *
 * Limite connue : les triangles sont élargis de `SEAM_PADDING` px pour masquer les fines lignes que
 * l'antialiasing du `clip` laisserait entre eux ; dans les zones SEMI-transparentes de l'image (bords
 * antialiasés, ombres douces), ce chevauchement peut laisser une ligne à peine plus opaque. Le rendu
 * WebGL n'a pas ce défaut.
 */

export interface Affine {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
}

/**
 * Transformation affine (convention `CanvasRenderingContext2D.setTransform` : x' = a·x + c·y + e,
 * y' = b·x + d·y + f) qui envoie le triangle source (s0, s1, s2) sur le triangle (d0, d1, d2).
 * `null` si le triangle source est dégénéré (aplati : pas de transformation inverse).
 */
export function triangleAffine(
  s0x: number, s0y: number, s1x: number, s1y: number, s2x: number, s2y: number,
  d0x: number, d0y: number, d1x: number, d1y: number, d2x: number, d2y: number,
): Affine | null {
  const ux = s1x - s0x;
  const uy = s1y - s0y;
  const vx = s2x - s0x;
  const vy = s2y - s0y;
  const det = ux * vy - vx * uy;
  if (Math.abs(det) < 1e-12) return null;
  const px = d1x - d0x;
  const py = d1y - d0y;
  const qx = d2x - d0x;
  const qy = d2y - d0y;
  const a = (px * vy - qx * uy) / det;
  const c = (qx * ux - px * vx) / det;
  const b = (py * vy - qy * uy) / det;
  const d = (qy * ux - py * vx) / det;
  return { a, b, c, d, e: d0x - a * s0x - c * s0y, f: d0y - b * s0x - d * s0y };
}

/** Élargissement des triangles (px de destination), voir l'en-tête du fichier. */
export const SEAM_PADDING = 0.6;

/** Source dessinable et sa taille en pixels (celle de `drawImage`, pas forcément celle affichée). */
export interface MeshSource {
  image: CanvasImageSource;
  width: number;
  height: number;
}

/**
 * Dessine le maillage dans `ctx` (transformation de départ ignorée : `positions` sont en pixels du
 * canevas). `uvs` (0–1) désignent le point correspondant de la source.
 */
export function drawMeshCanvas2D(ctx: CanvasRenderingContext2D, source: MeshSource, uvs: Float32Array, positions: Float32Array, indices: Uint16Array): void {
  const { image, width: sw, height: sh } = source;
  for (let t = 0; t < indices.length; t += 3) {
    const i0 = indices[t]! * 2;
    const i1 = indices[t + 1]! * 2;
    const i2 = indices[t + 2]! * 2;
    const s0x = uvs[i0]! * sw;
    const s0y = uvs[i0 + 1]! * sh;
    const s1x = uvs[i1]! * sw;
    const s1y = uvs[i1 + 1]! * sh;
    const s2x = uvs[i2]! * sw;
    const s2y = uvs[i2 + 1]! * sh;
    const d0x = positions[i0]!;
    const d0y = positions[i0 + 1]!;
    const d1x = positions[i1]!;
    const d1y = positions[i1 + 1]!;
    const d2x = positions[i2]!;
    const d2y = positions[i2 + 1]!;
    const m = triangleAffine(s0x, s0y, s1x, s1y, s2x, s2y, d0x, d0y, d1x, d1y, d2x, d2y);
    if (!m) continue;
    // Triangle de destination aplati (déformation extrême) : rien de visible à dessiner.
    if (Math.abs((d1x - d0x) * (d2y - d0y) - (d2x - d0x) * (d1y - d0y)) < 1e-6) continue;

    const cx = (d0x + d1x + d2x) / 3;
    const cy = (d0y + d1y + d2y) / 3;
    const grow = (x: number, y: number): [number, number] => {
      const dx = x - cx;
      const dy = y - cy;
      const len = Math.hypot(dx, dy) || 1;
      return [x + (dx / len) * SEAM_PADDING, y + (dy / len) * SEAM_PADDING];
    };
    const [p0x, p0y] = grow(d0x, d0y);
    const [p1x, p1y] = grow(d1x, d1y);
    const [p2x, p2y] = grow(d2x, d2y);

    // Seule la partie utile de la source (boîte du triangle + marge) est lue : beaucoup moins de pixels
    // traités qu'en redessinant toute l'image à chaque triangle.
    const minX = Math.max(0, Math.floor(Math.min(s0x, s1x, s2x)) - 1);
    const minY = Math.max(0, Math.floor(Math.min(s0y, s1y, s2y)) - 1);
    const maxX = Math.min(sw, Math.ceil(Math.max(s0x, s1x, s2x)) + 1);
    const maxY = Math.min(sh, Math.ceil(Math.max(s0y, s1y, s2y)) + 1);
    if (maxX <= minX || maxY <= minY) continue;

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.beginPath();
    ctx.moveTo(p0x, p0y);
    ctx.lineTo(p1x, p1y);
    ctx.lineTo(p2x, p2y);
    ctx.closePath();
    ctx.clip();
    ctx.setTransform(m.a, m.b, m.c, m.d, m.e, m.f);
    ctx.drawImage(image, minX, minY, maxX - minX, maxY - minY, minX, minY, maxX - minX, maxY - minY);
    ctx.restore();
  }
}
