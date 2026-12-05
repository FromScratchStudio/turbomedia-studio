/**
 * Détection de zone du pot de peinture : remplissage par diffusion sur une image (les traits et les bords des
 * éléments servent de murs), fermeture des petits trous dans les traits, puis contour vectoriel de la zone.
 * Fonctions pures sur un tampon RGBA : aucune dépendance au DOM, donc testables telles quelles.
 */

export interface Raster {
  width: number;
  height: number;
  /** RGBA, 4 octets par pixel. */
  data: Uint8ClampedArray | Uint8Array;
}

export interface FloodOptions {
  /** Écart de couleur (0–255, canal le plus éloigné, alpha compris) en deçà duquel un pixel est « dans la zone ». */
  tolerance: number;
  /** Largeur (px) des trous de trait que la peinture ne doit pas traverser. */
  gap: number;
}

export interface FloodResult {
  /** 1 = pixel de la zone. */
  mask: Uint8Array;
  count: number;
  /** La zone couvre l'essentiel de l'image : le contour est probablement ouvert (la peinture a « fui »). */
  leaked: boolean;
}

/** Les 4 voisins d'un pixel sont-ils tous dans l'image ? Sinon, ce pixel touche un bord. */
function dilate(source: Uint8Array, width: number, height: number, allowed?: Uint8Array): Uint8Array {
  const out = new Uint8Array(source);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (source[i] || allowed?.[i]) continue;
      if ((x > 0 && source[i - 1]) || (x < width - 1 && source[i + 1]) || (y > 0 && source[i - width]) || (y < height - 1 && source[i + width])) out[i] = 1;
    }
  }
  return out;
}

/**
 * Zone connexe autour de `(seedX, seedY)` : pixels proches de la couleur du point cliqué, sans traverser les
 * « murs » (pixels trop différents), eux-mêmes épaissis de `gap` pour boucher les petits trous. La zone est
 * ensuite regonflée de `gap` (jusqu'aux murs réels) puis d'1 px sous les traits, pour qu'il ne reste aucun liseré
 * non peint le long des lignes.
 */
export function floodRegion(img: Raster, seedX: number, seedY: number, options: FloodOptions): FloodResult | null {
  const { width, height, data } = img;
  const sx = Math.floor(seedX);
  const sy = Math.floor(seedY);
  if (sx < 0 || sy < 0 || sx >= width || sy >= height) return null;
  const n = width * height;
  const s = (sy * width + sx) * 4;
  const [sr, sg, sb, sa] = [data[s]!, data[s + 1]!, data[s + 2]!, data[s + 3]!];
  const tolerance = Math.max(0, options.tolerance);

  const wall = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const p = i * 4;
    const diff = Math.max(Math.abs(data[p]! - sr), Math.abs(data[p + 1]! - sg), Math.abs(data[p + 2]! - sb), Math.abs(data[p + 3]! - sa));
    if (diff > tolerance) wall[i] = 1;
  }

  // Murs épaissis ; si le point cliqué est tombé dans l'épaississement (trait très proche), on réduit l'écart.
  let gap = Math.max(0, Math.min(8, Math.round(options.gap)));
  let blocked: Uint8Array = wall;
  const grown: Uint8Array[] = [wall];
  for (let g = 1; g <= gap; g++) grown.push(dilate(grown[g - 1]!, width, height));
  while (gap > 0 && grown[gap]![sy * width + sx]) gap--;
  blocked = grown[gap]!;
  if (blocked[sy * width + sx]) return null;

  const mask = new Uint8Array(n);
  const stack = new Int32Array(n);
  let top = 0;
  stack[top++] = sy * width + sx;
  mask[sy * width + sx] = 1;
  let count = 1;
  while (top > 0) {
    const i = stack[--top]!;
    const x = i % width;
    const visit = (j: number) => {
      if (mask[j] || blocked[j]) return;
      mask[j] = 1;
      count++;
      stack[top++] = j;
    };
    if (x > 0) visit(i - 1);
    if (x < width - 1) visit(i + 1);
    if (i >= width) visit(i - width);
    if (i < n - width) visit(i + width);
  }

  // Regonflement : jusqu'aux vrais murs, puis 1 px sous les traits.
  let region: Uint8Array = mask;
  for (let g = 0; g < gap; g++) region = dilate(region, width, height, wall);
  region = dilate(region, width, height);
  let total = 0;
  for (let i = 0; i < n; i++) total += region[i]!;
  return { mask: region, count: total, leaked: total > n * 0.6 };
}

export interface Vertex {
  x: number;
  y: number;
}

/** Contours (polygones fermés, en coins de pixels) des composantes du masque ; trous compris. */
export function traceLoops(mask: Uint8Array, width: number, height: number, epsilon = 0.9, minArea = 6): Vertex[][] {
  const W = width + 1;
  const vertexCount = W * (height + 1);
  // Chaque sommet a au plus deux arêtes sortantes (deux zones qui se touchent par un coin).
  const outA = new Int32Array(vertexCount).fill(-1);
  const outB = new Int32Array(vertexCount).fill(-1);
  const add = (from: number, to: number) => {
    if (outA[from]! < 0) outA[from] = to;
    else outB[from] = to;
  };
  const filled = (x: number, y: number) => x >= 0 && y >= 0 && x < width && y < height && mask[y * width + x] === 1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!mask[y * width + x]) continue;
      const tl = y * W + x;
      if (!filled(x, y - 1)) add(tl, tl + 1);
      if (!filled(x + 1, y)) add(tl + 1, tl + 1 + W);
      if (!filled(x, y + 1)) add(tl + 1 + W, tl + W);
      if (!filled(x - 1, y)) add(tl + W, tl);
    }
  }

  const loops: Vertex[][] = [];
  for (let start = 0; start < vertexCount; start++) {
    while (outA[start]! >= 0 || outB[start]! >= 0) {
      const points: Vertex[] = [];
      let v = start;
      let dirX = 0;
      let dirY = 0;
      do {
        // Prend une arête sortante (la première libre), la consomme.
        let next: number;
        if (outA[v]! >= 0) {
          next = outA[v]!;
          outA[v] = -1;
        } else {
          next = outB[v]!;
          outB[v] = -1;
        }
        const nx = (next % W) - (v % W);
        const ny = Math.floor(next / W) - Math.floor(v / W);
        if (nx !== dirX || ny !== dirY) points.push({ x: v % W, y: Math.floor(v / W) }); // seuls les coins comptent
        dirX = nx;
        dirY = ny;
        v = next;
      } while (v !== start && (outA[v]! >= 0 || outB[v]! >= 0));
      const simplified = simplifyClosed(points, epsilon);
      if (simplified.length >= 3 && Math.abs(area(simplified)) >= minArea) loops.push(simplified);
    }
  }
  return loops;
}

function area(points: Vertex[]): number {
  let a = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i]!;
    const q = points[(i + 1) % points.length]!;
    a += p.x * q.y - q.x * p.y;
  }
  return a / 2;
}

function distanceToSegment(p: Vertex, a: Vertex, b: Vertex): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function simplifyChain(points: Vertex[], epsilon: number): Vertex[] {
  if (points.length <= 2) return points;
  const a = points[0]!;
  const b = points[points.length - 1]!;
  let worst = 0;
  let index = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const d = distanceToSegment(points[i]!, a, b);
    if (d > worst) {
      worst = d;
      index = i;
    }
  }
  if (worst <= epsilon) return [a, b];
  return [...simplifyChain(points.slice(0, index + 1), epsilon).slice(0, -1), ...simplifyChain(points.slice(index), epsilon)];
}

/** Douglas–Peucker sur un contour fermé : coupé en deux chaînes au point le plus éloigné du premier. */
function simplifyClosed(points: Vertex[], epsilon: number): Vertex[] {
  if (points.length <= 3) return points;
  let far = 0;
  let best = -1;
  for (let i = 1; i < points.length; i++) {
    const d = Math.hypot(points[i]!.x - points[0]!.x, points[i]!.y - points[0]!.y);
    if (d > best) {
      best = d;
      far = i;
    }
  }
  const first = simplifyChain(points.slice(0, far + 1), epsilon);
  const second = simplifyChain([...points.slice(far), points[0]!], epsilon);
  return [...first.slice(0, -1), ...second.slice(0, -1)];
}

const fmt = (n: number) => Math.round(n * 10) / 10;

/** Chemin SVG (`M … L … Z` par contour) ; `map` convertit les coins de pixels vers les coordonnées du croquis. */
export function loopsToPath(loops: readonly Vertex[][], map: (x: number, y: number) => Vertex = (x, y) => ({ x, y })): string {
  return loops
    .map((loop) =>
      loop
        .map((v, i) => {
          const p = map(v.x, v.y);
          return `${i === 0 ? 'M' : 'L'}${fmt(p.x)},${fmt(p.y)}`;
        })
        .join(' ') + ' Z',
    )
    .join(' ');
}

/** Contour d'un tracé à main levée refermé sur lui-même (lasso), `M … L … Z`. */
export function polygonPath(points: readonly Vertex[]): string {
  return loopsToPath([points.map((p) => ({ x: p.x, y: p.y }))]);
}

/** Moyenne mobile des points d'un geste (stabilisation du pinceau) ; `amount` 0 = intact. Les extrémités restent en place. */
export function stabilize<T extends { x: number; y: number; pressure?: number | undefined }>(points: readonly T[], amount: number): T[] {
  const radius = Math.round(Math.max(0, Math.min(1, amount)) * 6);
  if (radius === 0 || points.length < 3) return [...points];
  return points.map((p, i) => {
    if (i === 0 || i === points.length - 1) return p;
    const lo = Math.max(0, i - radius);
    const hi = Math.min(points.length - 1, i + radius);
    let x = 0;
    let y = 0;
    let pr = 0;
    let prCount = 0;
    for (let j = lo; j <= hi; j++) {
      x += points[j]!.x;
      y += points[j]!.y;
      if (points[j]!.pressure !== undefined) {
        pr += points[j]!.pressure!;
        prCount++;
      }
    }
    const k = hi - lo + 1;
    return { ...p, x: x / k, y: y / k, ...(p.pressure !== undefined && prCount > 0 ? { pressure: pr / prCount } : {}) };
  });
}
