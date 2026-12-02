import type { DeformMesh } from '../types';

/**
 * Densité maximale d'un maillage, par côté. Au-delà, l'édition point par point devient illisible et
 * le coût de rendu (Canvas 2D surtout) augmente sans gain visible pour une illustration légère. Avec
 * 48 × 48 cellules : 2 401 sommets et 4 608 triangles, loin de la limite des index 16 bits de WebGL 1.
 */
export const MAX_MESH_DIVISIONS = 48;
/** Densité par défaut le long du plus grand côté de l'image (voir `defaultMesh`). */
export const DEFAULT_MESH_DIVISIONS = 10;

/** Géométrie calculée d'un maillage : tableaux typés prêts pour le rendu (Canvas 2D ou WebGL). */
export interface MeshGeometry {
  cols: number;
  rows: number;
  vertexCount: number;
  /** Coordonnées de texture/de repos (0–1), deux par sommet ; le sommet (c, r) est à l'index `r * (cols + 1) + c`. */
  uvs: Float32Array;
  /** Trois index de sommet par triangle (cellules retirées par `cull` exclues). */
  indices: Uint16Array;
  triangleCount: number;
}

export const clampDivisions = (n: number): number => Math.min(MAX_MESH_DIVISIONS, Math.max(1, Math.round(n)));

/** Nombre de sommets de la grille (cellules retirées comprises : leurs sommets gardent leur index). */
export function meshVertexCount(mesh: Pick<DeformMesh, 'cols' | 'rows'>): number {
  return (mesh.cols + 1) * (mesh.rows + 1);
}

/**
 * Maillage par défaut : `DEFAULT_MESH_DIVISIONS` cellules le long du plus grand côté, l'autre côté
 * proportionnel (au moins 2) — des cellules à peu près carrées déforment l'image sans étirement visible.
 */
export function defaultMesh(aspect: number): DeformMesh {
  const a = Number.isFinite(aspect) && aspect > 0 ? aspect : 1;
  const long = DEFAULT_MESH_DIVISIONS;
  const short = Math.max(2, Math.round(long / Math.max(a, 1 / a)));
  return a >= 1 ? { cols: long, rows: short, trim: false } : { cols: short, rows: long, trim: false };
}

/** Construit sommets/UV/triangles de la grille. Déterministe : même `mesh` → même géométrie. */
export function buildMeshGeometry(mesh: DeformMesh): MeshGeometry {
  const cols = clampDivisions(mesh.cols);
  const rows = clampDivisions(mesh.rows);
  const stride = cols + 1;
  const vertexCount = stride * (rows + 1);
  const uvs = new Float32Array(vertexCount * 2);
  for (let r = 0; r <= rows; r++) {
    for (let c = 0; c <= cols; c++) {
      const i = (r * stride + c) * 2;
      uvs[i] = c / cols;
      uvs[i + 1] = r / rows;
    }
  }
  const culled = new Set(mesh.cull ?? []);
  const tris: number[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (culled.has(r * cols + c)) continue;
      const a = r * stride + c;
      const b = a + 1;
      const d = a + stride;
      const e = d + 1;
      tris.push(a, b, e, a, e, d);
    }
  }
  return { cols, rows, vertexCount, uvs, indices: Uint16Array.from(tris), triangleCount: tris.length / 3 };
}

/**
 * Cellules entièrement transparentes d'une image, à retirer du maillage (`DeformMesh.cull`) : moins de
 * triangles à dessiner et à manipuler, sans rien changer à l'image (ces zones sont invisibles).
 * `alpha` : canal alpha (un octet par pixel) de l'image réduite à `width` × `height`. Une cellule est
 * gardée si un seul de ses pixels — bordure d'un pixel comprise, pour ne pas rogner un contour
 * antialiasé à cheval sur deux cellules — dépasse `threshold`.
 */
export function transparentCells(alpha: ArrayLike<number>, width: number, height: number, cols: number, rows: number, threshold = 8): number[] {
  const result: number[] = [];
  for (let r = 0; r < rows; r++) {
    const y0 = Math.max(0, Math.floor((r * height) / rows) - 1);
    const y1 = Math.min(height, Math.ceil(((r + 1) * height) / rows) + 1);
    for (let c = 0; c < cols; c++) {
      const x0 = Math.max(0, Math.floor((c * width) / cols) - 1);
      const x1 = Math.min(width, Math.ceil(((c + 1) * width) / cols) + 1);
      let opaque = false;
      for (let y = y0; y < y1 && !opaque; y++) {
        for (let x = x0; x < x1; x++) {
          if ((alpha[y * width + x] ?? 0) > threshold) {
            opaque = true;
            break;
          }
        }
      }
      if (!opaque) result.push(r * cols + c);
    }
  }
  return result;
}
