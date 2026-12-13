/**
 * Lasso magnétique (« ciseaux intelligents ») : le contour suit les bords de l'image entre deux points d'ancrage.
 *
 * 1. Carte des bords : gradient de Sobel sur la luminosité (alpha compris, composée sur blanc) ; un pixel de bord
 *    franc « coûte » peu à traverser, un aplat coûte cher.
 * 2. Depuis la dernière ancre, plus courts chemins (Dijkstra, 8 voisins) dans une fenêtre autour d'elle, calculés
 *    UNE fois par ancre ; suivre le pointeur revient ensuite à remonter l'arbre (instantané).
 * 3. Le pointeur est attiré par le bord le plus net dans un rayon (« largeur ») ; des ancres sont posées
 *    automatiquement à mesure qu'on avance (« fréquence »), et quand le pointeur sort de la fenêtre.
 *
 * Fonctions pures sur des tableaux : aucune dépendance au DOM. Coordonnées en pixels de l'image analysée.
 */

import type { Raster, Vertex } from './regionFill';

export interface EdgeMap {
  width: number;
  height: number;
  /** Netteté du bord, 0 (aplat) à 1 (bord franc). */
  strength: Float32Array;
  /** Coût de passage d'un pixel (faible sur un bord). */
  cost: Float32Array;
}

/** Écart de luminosité (0–255) à partir duquel un bord est considéré comme franc. */
const FULL_EDGE_CONTRAST = 64;
/** Coût minimal d'un pixel (bord parfait) : jamais nul, sinon le chemin ferait des détours gratuits le long d'un bord. */
const MIN_COST = 0.04;
/** En deçà, pas de bord assez net pour attirer le pointeur. */
const SNAP_MIN_STRENGTH = 0.15;

export function edgeMap(img: Raster): EdgeMap {
  const { width, height, data } = img;
  const n = width * height;
  const lum = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const p = i * 4;
    const a = data[p + 3]! / 255;
    lum[i] = (0.299 * data[p]! + 0.587 * data[p + 1]! + 0.114 * data[p + 2]!) * a + 255 * (1 - a);
  }
  const strength = new Float32Array(n);
  const scale = 1 / (4 * FULL_EDGE_CONTRAST);
  for (let y = 0; y < height; y++) {
    const ym = Math.max(0, y - 1) * width;
    const y0 = y * width;
    const yp = Math.min(height - 1, y + 1) * width;
    for (let x = 0; x < width; x++) {
      const xm = Math.max(0, x - 1);
      const xp = Math.min(width - 1, x + 1);
      const gx = lum[ym + xp]! + 2 * lum[y0 + xp]! + lum[yp + xp]! - lum[ym + xm]! - 2 * lum[y0 + xm]! - lum[yp + xm]!;
      const gy = lum[yp + xm]! + 2 * lum[yp + x]! + lum[yp + xp]! - lum[ym + xm]! - 2 * lum[ym + x]! - lum[ym + xp]!;
      strength[y0 + x] = Math.min(1, Math.hypot(gx, gy) * scale);
    }
  }
  const cost = new Float32Array(n);
  for (let i = 0; i < n; i++) cost[i] = MIN_COST + (1 - MIN_COST) * (1 - strength[i]!);
  return { width, height, strength, cost };
}

/** Point le plus proche sur le bord le plus net dans un rayon `radius` (sinon le point lui-même, arrondi et borné). */
export function snapToEdge(map: EdgeMap, p: Vertex, radius: number): Vertex {
  const cx = Math.min(map.width - 1, Math.max(0, Math.round(p.x)));
  const cy = Math.min(map.height - 1, Math.max(0, Math.round(p.y)));
  const r = Math.max(0, Math.round(radius));
  let best = { x: cx, y: cy };
  let bestStrength = SNAP_MIN_STRENGTH;
  let bestDist = Infinity;
  for (let y = Math.max(0, cy - r); y <= Math.min(map.height - 1, cy + r); y++) {
    for (let x = Math.max(0, cx - r); x <= Math.min(map.width - 1, cx + r); x++) {
      const d2 = (x - cx) ** 2 + (y - cy) ** 2;
      if (d2 > r * r) continue;
      const s = map.strength[y * map.width + x]!;
      // Le plus net d'abord ; à netteté quasi égale, le plus proche.
      if (s > bestStrength + 0.02 || (s >= bestStrength - 0.02 && s >= SNAP_MIN_STRENGTH && d2 < bestDist)) {
        if (s > bestStrength) bestStrength = s;
        bestDist = d2;
        best = { x, y };
      }
    }
  }
  return best;
}

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Arbre des plus courts chemins depuis `anchor`, limité à la fenêtre `box` (bornes incluses). */
export interface PathTree {
  anchor: Vertex;
  box: Box;
  prev: Int32Array;
}

/** File de priorité minimale (tas binaire), entrées périmées ignorées à la sortie. */
class MinHeap {
  private keys = new Float64Array(1024);
  private items = new Int32Array(1024);
  size = 0;
  push(key: number, item: number): void {
    if (this.size === this.keys.length) {
      const keys = new Float64Array(this.size * 2);
      keys.set(this.keys);
      const items = new Int32Array(this.size * 2);
      items.set(this.items);
      this.keys = keys;
      this.items = items;
    }
    let i = this.size++;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.keys[parent]! <= key) break;
      this.keys[i] = this.keys[parent]!;
      this.items[i] = this.items[parent]!;
      i = parent;
    }
    this.keys[i] = key;
    this.items[i] = item;
  }
  /** Retire le minimum : `[clé, élément]`. */
  pop(): [number, number] {
    const key = this.keys[0]!;
    const item = this.items[0]!;
    const lastKey = this.keys[--this.size]!;
    const lastItem = this.items[this.size]!;
    let i = 0;
    for (;;) {
      let child = 2 * i + 1;
      if (child >= this.size) break;
      if (child + 1 < this.size && this.keys[child + 1]! < this.keys[child]!) child++;
      if (this.keys[child]! >= lastKey) break;
      this.keys[i] = this.keys[child]!;
      this.items[i] = this.items[child]!;
      i = child;
    }
    this.keys[i] = lastKey;
    this.items[i] = lastItem;
    return [key, item];
  }
}

export function clampBox(map: EdgeMap, box: Box): Box {
  return {
    x0: Math.max(0, Math.floor(box.x0)),
    y0: Math.max(0, Math.floor(box.y0)),
    x1: Math.min(map.width - 1, Math.ceil(box.x1)),
    y1: Math.min(map.height - 1, Math.ceil(box.y1)),
  };
}

const NEIGHBORS: readonly [number, number, number][] = [
  [1, 0, 1],
  [-1, 0, 1],
  [0, 1, 1],
  [0, -1, 1],
  [1, 1, Math.SQRT2],
  [1, -1, Math.SQRT2],
  [-1, 1, Math.SQRT2],
  [-1, -1, Math.SQRT2],
];

/** Dijkstra depuis `anchor` sur toute la fenêtre : coût d'un pas = coût du pixel d'arrivée × longueur du pas. */
export function pathTree(map: EdgeMap, anchor: Vertex, window: Box): PathTree {
  const box = clampBox(map, window);
  const w = box.x1 - box.x0 + 1;
  const h = box.y1 - box.y0 + 1;
  const dist = new Float64Array(w * h).fill(Infinity);
  const prev = new Int32Array(w * h).fill(-1);
  const done = new Uint8Array(w * h);
  const ax = Math.min(box.x1, Math.max(box.x0, Math.round(anchor.x))) - box.x0;
  const ay = Math.min(box.y1, Math.max(box.y0, Math.round(anchor.y))) - box.y0;
  const start = ay * w + ax;
  dist[start] = 0;
  const heap = new MinHeap();
  heap.push(0, start);
  while (heap.size > 0) {
    const [d, i] = heap.pop();
    if (done[i] || d > dist[i]!) continue;
    done[i] = 1;
    const x = i % w;
    const y = (i - x) / w;
    for (const [dx, dy, len] of NEIGHBORS) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const j = ny * w + nx;
      if (done[j]) continue;
      const nd = d + map.cost[(ny + box.y0) * map.width + nx + box.x0]! * len;
      if (nd < dist[j]!) {
        dist[j] = nd;
        prev[j] = i;
        heap.push(nd, j);
      }
    }
  }
  return { anchor: { x: ax + box.x0, y: ay + box.y0 }, box, prev };
}

const inBox = (box: Box, p: Vertex) => p.x >= box.x0 && p.x <= box.x1 && p.y >= box.y0 && p.y <= box.y1;

/** Chemin de l'ancre jusqu'à `target` (inclus, entiers), `null` hors de la fenêtre. */
export function tracePath(tree: PathTree, target: Vertex): Vertex[] | null {
  const { box, prev } = tree;
  const tx = Math.round(target.x);
  const ty = Math.round(target.y);
  if (!inBox(box, { x: tx, y: ty })) return null;
  const w = box.x1 - box.x0 + 1;
  const path: Vertex[] = [];
  let i = (ty - box.y0) * w + (tx - box.x0);
  const start = (tree.anchor.y - box.y0) * w + (tree.anchor.x - box.x0);
  let guard = prev.length + 1;
  while (i >= 0 && guard-- > 0) {
    const x = i % w;
    path.push({ x: x + box.x0, y: (i - x) / w + box.y0 });
    if (i === start) break;
    i = prev[i]!;
  }
  return path.reverse();
}

export interface MagneticOptions {
  /** Rayon (px de l'image analysée) dans lequel le pointeur est attiré par le bord le plus net. */
  width: number;
  /** Distance (px) entre deux ancres posées automatiquement ; 0 : ancres seulement au clic. */
  frequency: number;
}

/** Fenêtre de calcul autour d'une ancre : assez grande pour suivre le pointeur entre deux ancres automatiques. */
const windowRadius = (o: MagneticOptions) => Math.max(120, o.frequency * 2, o.width * 4);
/** Au-delà de cette surface, la fermeture se fait en ligne droite (calcul trop long pour un geste). */
const MAX_CLOSING_AREA = 1_500_000;

/** Session de tracé d'un lasso magnétique. */
export class MagneticLasso {
  /** Chemins figés, chacun d'une ancre à la suivante (bornes incluses). */
  private readonly segments: Vertex[][] = [];
  private readonly anchorList: Vertex[];
  private tree: PathTree;
  private live: Vertex[] = [];

  constructor(
    private readonly map: EdgeMap,
    start: Vertex,
    private readonly options: MagneticOptions,
  ) {
    const anchor = snapToEdge(map, start, options.width);
    this.anchorList = [anchor];
    this.tree = this.treeFrom(anchor);
  }

  get anchors(): Vertex[] {
    return [...this.anchorList];
  }

  /** Contour en cours : segments figés puis fil « vivant » jusqu'au pointeur. */
  get points(): Vertex[] {
    const out: Vertex[] = [this.anchorList[0]!];
    for (const segment of [...this.segments, this.live]) for (const p of segment.slice(1)) out.push(p);
    return out;
  }

  private treeFrom(anchor: Vertex): PathTree {
    const r = windowRadius(this.options);
    return pathTree(this.map, anchor, { x0: anchor.x - r, y0: anchor.y - r, x1: anchor.x + r, y1: anchor.y + r });
  }

  private commit(path: Vertex[]): void {
    if (path.length < 2) return;
    this.segments.push(path);
    const anchor = path[path.length - 1]!;
    this.anchorList.push(anchor);
    this.tree = this.treeFrom(anchor);
    this.live = [];
  }

  /** Le pointeur bouge : le fil suit le bord jusqu'à lui ; des ancres se posent d'elles-mêmes en chemin. */
  move(cursor: Vertex): void {
    let target = snapToEdge(this.map, cursor, this.options.width);
    for (let guard = 0; guard < 8; guard++) {
      const path = tracePath(this.tree, target);
      if (path) {
        this.live = path;
        break;
      }
      // Pointeur sorti de la fenêtre : ancre sur le bord de la fenêtre, en direction du pointeur, puis on continue.
      const { box } = this.tree;
      const edge = { x: Math.min(box.x1 - 1, Math.max(box.x0 + 1, target.x)), y: Math.min(box.y1 - 1, Math.max(box.y0 + 1, target.y)) };
      const toEdge = tracePath(this.tree, edge);
      if (!toEdge || toEdge.length < 2) {
        this.live = [];
        return;
      }
      this.commit(toEdge);
      target = snapToEdge(this.map, cursor, this.options.width);
    }
    const f = Math.round(this.options.frequency);
    if (f > 0 && this.live.length > f) {
      const cut = this.live.length - 1 - Math.floor(f / 2);
      const kept = this.live;
      this.commit(kept.slice(0, cut + 1));
      this.live = tracePath(this.tree, kept[kept.length - 1]!) ?? [];
    }
  }

  /** Clic : ancre au pointeur (le fil courant est figé). */
  addAnchor(cursor?: Vertex): void {
    if (cursor) this.move(cursor);
    this.commit(this.live);
  }

  /** Retire la dernière ancre (et son segment) ; `false` s'il ne reste que le point de départ. */
  undo(): boolean {
    if (this.segments.length === 0) return false;
    this.segments.pop();
    this.anchorList.pop();
    this.tree = this.treeFrom(this.anchorList[this.anchorList.length - 1]!);
    this.live = [];
    return true;
  }

  /** Le point est-il assez près du départ pour fermer le contour ? */
  isNearStart(p: Vertex, tolerance: number): boolean {
    const s = this.anchorList[0]!;
    return this.segments.length > 0 && Math.hypot(p.x - s.x, p.y - s.y) <= tolerance;
  }

  /** Ferme le contour (fil courant compris, puis retour au départ en suivant les bords) : polygone fermé. */
  close(): Vertex[] {
    this.commit(this.live);
    const last = this.anchorList[this.anchorList.length - 1]!;
    const first = this.anchorList[0]!;
    const margin = Math.max(30, this.options.width * 2);
    const box = clampBox(this.map, { x0: Math.min(last.x, first.x) - margin, y0: Math.min(last.y, first.y) - margin, x1: Math.max(last.x, first.x) + margin, y1: Math.max(last.y, first.y) + margin });
    const area = (box.x1 - box.x0 + 1) * (box.y1 - box.y0 + 1);
    const back = area <= MAX_CLOSING_AREA ? (tracePath(pathTree(this.map, last, box), first) ?? [last, first]) : [last, first];
    const out = this.points;
    for (const p of back.slice(1, -1)) out.push(p);
    return out.filter((p, i) => i === 0 || p.x !== out[i - 1]!.x || p.y !== out[i - 1]!.y);
  }
}
