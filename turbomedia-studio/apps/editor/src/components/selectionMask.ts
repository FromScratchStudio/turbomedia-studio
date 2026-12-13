/**
 * Sélection d'un croquis sous forme de masque binaire, pour combiner les sélections (remplacer, ajouter,
 * soustraire) et réunir des zones disjointes.
 *
 * Pourquoi un masque plutôt que des polygones : réunir ou retrancher des polygones quelconques (tracés à main
 * levée qui se recoupent, zones à trous de la baguette magique) demande un algorithme d'opérations booléennes
 * délicat à rendre robuste. Sur une grille, c'est un simple « ou » / « et non » pixel à pixel ; le contour
 * vectoriel est ensuite retracé (`traceLoops`) pour couper les traits. Prix : le contour d'une sélection
 * combinée suit la grille (1 px du croquis en général), au lieu du tracé exact — un lasso seul garde son tracé
 * exact (voir `SelectionState.d`).
 *
 * Fonctions pures sur des tableaux : aucune dépendance au DOM, testables telles quelles.
 */

import { loopsToPath, traceLoops, type Raster, type Vertex } from './regionFill';

/** Grille de la sélection, dans le plan du croquis : un pixel couvre `1 / scale` unité du croquis. */
export interface SelectionGrid {
  width: number;
  height: number;
  /** Pixels de grille par unité du croquis (≤ 1). */
  scale: number;
}

/** Côté maximal de la grille : 1 px de grille = 1 px du croquis jusqu'à 2048 px de côté. */
export const SELECTION_GRID_MAX_SIDE = 2048;

export type SelectionOp = 'replace' | 'add' | 'subtract';

export const SELECTION_OP_LABELS: Record<SelectionOp, { icon: string; label: string; hint: string }> = {
  replace: { icon: '▣', label: 'Remplacer', hint: 'La nouvelle sélection remplace la précédente' },
  add: { icon: '⊕', label: 'Ajouter', hint: 'Ajoute la zone à la sélection (zones disjointes possibles) — ou maintenir Maj' },
  subtract: { icon: '⊖', label: 'Soustraire', hint: 'Retire la zone de la sélection — ou maintenir Alt' },
};

/** Opération d'un geste : Maj = ajouter, Alt = soustraire (le temps du geste), sinon celle choisie dans la boîte à outils. */
export function selectionOpFor(modifiers: { shiftKey: boolean; altKey: boolean }, chosen: SelectionOp): SelectionOp {
  return modifiers.shiftKey ? 'add' : modifiers.altKey ? 'subtract' : chosen;
}

/** Sélection courante d'un croquis : chemin de coupe (`evenodd`) et masque pour les combinaisons suivantes. */
export interface SelectionState {
  /** Chemin SVG fermé (règle `evenodd`), en coordonnées du croquis : coupe les traits, s'affiche en pointillés. */
  d: string;
  mask: Uint8Array;
  grid: SelectionGrid;
}

export function selectionGrid(roughWidth: number, roughHeight: number, maxSide = SELECTION_GRID_MAX_SIDE): SelectionGrid {
  const scale = Math.min(1, maxSide / Math.max(1, roughWidth, roughHeight));
  return { width: Math.max(1, Math.round(roughWidth * scale)), height: Math.max(1, Math.round(roughHeight * scale)), scale };
}

const sameGrid = (a: SelectionGrid, b: SelectionGrid) => a.width === b.width && a.height === b.height && a.scale === b.scale;

/**
 * Remplit des polygones (coordonnées du croquis) sur la grille, règle pair-impair sur l'ensemble des contours
 * (un contour intérieur fait un trou, comme le rendu `evenodd` des traits coupés). Un pixel est dans la zone si
 * son centre l'est. Balayage par lignes avec liste d'arêtes actives : coût ∝ hauteur × arêtes croisées.
 */
export function rasterizePolygons(grid: SelectionGrid, loops: readonly (readonly Vertex[])[]): Uint8Array {
  const { width, height, scale } = grid;
  const mask = new Uint8Array(width * height);
  interface Edge {
    x0: number;
    y0: number;
    slope: number;
    rowStart: number;
    rowEnd: number;
  }
  const edges: Edge[] = [];
  for (const loop of loops) {
    for (let i = 0; i < loop.length; i++) {
      const a = loop[i]!;
      const b = loop[(i + 1) % loop.length]!;
      const ay = a.y * scale;
      const by = b.y * scale;
      if (ay === by) continue;
      const [top, bottom] = ay < by ? [a, b] : [b, a];
      const ty = top.y * scale;
      const bty = bottom.y * scale;
      // Lignes dont le centre (y + 0,5) est dans [ty, bty[.
      const rowStart = Math.max(0, Math.ceil(ty - 0.5));
      const rowEnd = Math.min(height - 1, Math.ceil(bty - 0.5) - 1);
      if (rowEnd < rowStart) continue;
      edges.push({ x0: top.x * scale, y0: ty, slope: (bottom.x - top.x) * scale / (bty - ty), rowStart, rowEnd });
    }
  }
  edges.sort((p, q) => p.rowStart - q.rowStart);
  let next = 0;
  let active: Edge[] = [];
  const xs: number[] = [];
  for (let y = 0; y < height; y++) {
    while (next < edges.length && edges[next]!.rowStart <= y) active.push(edges[next++]!);
    if (active.length === 0) {
      if (next >= edges.length) break;
      continue;
    }
    const yc = y + 0.5;
    xs.length = 0;
    for (const e of active) xs.push(e.x0 + (yc - e.y0) * e.slope);
    xs.sort((p, q) => p - q);
    const row = y * width;
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const from = Math.max(0, Math.ceil(xs[i]! - 0.5));
      const to = Math.min(width - 1, Math.ceil(xs[i + 1]! - 0.5) - 1);
      if (to >= from) mask.fill(1, row + from, row + to + 1);
    }
    active = active.filter((e) => e.rowEnd > y);
  }
  return mask;
}

/** Combine `operand` avec la sélection précédente `base` (absente : sélection vide). Renvoie un nouveau masque. */
export function combineMasks(base: Uint8Array | null, operand: Uint8Array, op: SelectionOp): Uint8Array {
  if (op === 'replace' || !base) return op === 'subtract' ? new Uint8Array(operand.length) : operand.slice();
  const out = base.slice();
  if (op === 'add') {
    for (let i = 0; i < out.length; i++) if (operand[i]) out[i] = 1;
  } else {
    for (let i = 0; i < out.length; i++) if (operand[i]) out[i] = 0;
  }
  return out;
}

export function maskIsEmpty(mask: Uint8Array): boolean {
  for (let i = 0; i < mask.length; i++) if (mask[i]) return false;
  return true;
}

/** Contour vectoriel (`evenodd`) d'un masque de sélection, en coordonnées du croquis. */
export function maskToPath(mask: Uint8Array, grid: SelectionGrid): string {
  const loops = traceLoops(mask, grid.width, grid.height, 0.6, 2);
  return loopsToPath(loops, (x, y) => ({ x: x / grid.scale, y: y / grid.scale }));
}

/** Nombre de zones disjointes (composantes 4-connexes) d'un masque — affiché dans la boîte à outils. */
export function countRegions(mask: Uint8Array, width: number, height: number): number {
  const seen = new Uint8Array(mask.length);
  const stack = new Int32Array(mask.length);
  let regions = 0;
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || seen[start]) continue;
    regions++;
    let top = 0;
    stack[top++] = start;
    seen[start] = 1;
    while (top > 0) {
      const i = stack[--top]!;
      const x = i % width;
      const push = (j: number) => {
        if (mask[j] && !seen[j]) {
          seen[j] = 1;
          stack[top++] = j;
        }
      };
      if (x > 0) push(i - 1);
      if (x < width - 1) push(i + 1);
      if (i >= width) push(i - width);
      if (i < (height - 1) * width) push(i + width);
    }
  }
  return regions;
}

/**
 * Applique une opération à la sélection courante. `loops` : la zone de l'opération (polygones en coordonnées du
 * croquis). `exact` : son chemin exact (lasso à main levée ou magnétique), gardé tel quel quand la sélection
 * finale EST cette zone (remplacement, ou ajout à une sélection vide) — pas de passage par la grille.
 * `null` : sélection vide (tout retiré).
 */
export function applySelectionOp(
  current: SelectionState | null,
  grid: SelectionGrid,
  loops: readonly (readonly Vertex[])[],
  op: SelectionOp,
  exact?: string,
): SelectionState | null {
  const base = current && sameGrid(current.grid, grid) ? current.mask : null;
  const operand = rasterizePolygons(grid, loops);
  const mask = combineMasks(base, operand, op);
  if (maskIsEmpty(mask)) return null;
  const alone = op === 'replace' || (op === 'add' && (!base || maskIsEmpty(base)));
  return { d: alone && exact ? exact : maskToPath(mask, grid), mask, grid };
}

export interface WandOptions {
  /** Écart de couleur (0–255, canal le plus éloigné, alpha compris) accepté autour de la couleur cliquée. */
  tolerance: number;
  /** `true` : seulement la zone d'un seul tenant autour du clic ; `false` : tous les pixels de couleur proche. */
  contiguous: boolean;
}

/**
 * Baguette magique : pixels de couleur proche de celle du point cliqué — d'un seul tenant (diffusion, 4-voisins)
 * ou partout dans l'image. Contrairement au pot de peinture, ni fermeture des trous, ni débord sous les traits :
 * la zone est exactement celle de la couleur. `null` si le point est hors de l'image.
 */
export function wandRegion(img: Raster, seedX: number, seedY: number, options: WandOptions): Uint8Array | null {
  const { width, height, data } = img;
  const sx = Math.floor(seedX);
  const sy = Math.floor(seedY);
  if (sx < 0 || sy < 0 || sx >= width || sy >= height) return null;
  const n = width * height;
  const s = (sy * width + sx) * 4;
  const [sr, sg, sb, sa] = [data[s]!, data[s + 1]!, data[s + 2]!, data[s + 3]!];
  const tolerance = Math.max(0, options.tolerance);
  const near = (i: number) => {
    const p = i * 4;
    return Math.max(Math.abs(data[p]! - sr), Math.abs(data[p + 1]! - sg), Math.abs(data[p + 2]! - sb), Math.abs(data[p + 3]! - sa)) <= tolerance;
  };
  const mask = new Uint8Array(n);
  if (!options.contiguous) {
    for (let i = 0; i < n; i++) if (near(i)) mask[i] = 1;
    return mask;
  }
  const stack = new Int32Array(n);
  let top = 0;
  const seed = sy * width + sx;
  stack[top++] = seed;
  mask[seed] = 1;
  while (top > 0) {
    const i = stack[--top]!;
    const x = i % width;
    const visit = (j: number) => {
      if (mask[j] || !near(j)) return;
      mask[j] = 1;
      stack[top++] = j;
    };
    if (x > 0) visit(i - 1);
    if (x < width - 1) visit(i + 1);
    if (i >= width) visit(i - width);
    if (i < n - width) visit(i + width);
  }
  return mask;
}
