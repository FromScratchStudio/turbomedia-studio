import { blendModeCss } from './blend';
import { resolveBrush, roughLayers, type RoughContent, type RoughStroke, type RoughTexture } from '@turbomedia/core';

interface Vec {
  x: number;
  y: number;
}

interface Cubic {
  p0: Vec;
  c1: Vec;
  c2: Vec;
  p1: Vec;
}

const fmt = (n: number) => Math.round(n * 10) / 10;

/** `d` est toujours produit par `pointsToSmoothPath` (éditeur) : "M x,y" suivi de 0+ "C c1 c2 x,y". */
function parseCubics(d: string): Cubic[] {
  const parts = d.split(/(?=[MC])/).filter((p) => p.trim().length > 0);
  if (parts.length === 0) return [];
  const [mx, my] = (parts[0]!.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
  let prev: Vec = { x: mx ?? 0, y: my ?? 0 };
  const cubics: Cubic[] = [];
  for (const part of parts.slice(1)) {
    const n = (part.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
    if (n.length < 6) continue;
    const p1 = { x: n[4]!, y: n[5]! };
    cubics.push({ p0: prev, c1: { x: n[0]!, y: n[1]! }, c2: { x: n[2]!, y: n[3]! }, p1 });
    prev = p1;
  }
  return cubics;
}

function bezierPoint(c: Cubic, t: number): Vec {
  const mt = 1 - t;
  return {
    x: mt * mt * mt * c.p0.x + 3 * mt * mt * t * c.c1.x + 3 * mt * t * t * c.c2.x + t * t * t * c.p1.x,
    y: mt * mt * mt * c.p0.y + 3 * mt * mt * t * c.c1.y + 3 * mt * t * t * c.c2.y + t * t * t * c.p1.y,
  };
}

const STEPS_PER_SEGMENT = 8;

export interface RoughStrokeGeometry {
  d: string;
  /** `true` : `d` est un contour fermé à remplir (largeur variable, pression du stylet) ; `false` : tracé central à tracer avec `stroke-width` constant. */
  fill: boolean;
}

/**
 * Géométrie à tracer pour un trait de croquis. Sans pression captée (`widths` absent ou trop
 * court), le tracé central lissé se trace tel quel, à épaisseur constante. Avec pression : ré-
 * échantillonne la courbe (interpolation linéaire de la largeur entre points sources) et construit
 * un ruban (polygone fermé, deux bords décalés perpendiculairement à la tangente locale) à remplir
 * — la technique usuelle pour un trait à épaisseur variable en SVG, sans dépendance externe.
 */
export function roughStrokeGeometry(stroke: RoughStroke): RoughStrokeGeometry {
  const { widths } = stroke;
  if (!widths || widths.length < 2) return { d: stroke.d, fill: false };

  const cubics = parseCubics(stroke.d);
  if (cubics.length === 0 || widths.length !== cubics.length + 1) return { d: stroke.d, fill: false };

  const samples: { x: number; y: number; w: number }[] = [];
  cubics.forEach((c, i) => {
    const w0 = stroke.width * widths[i]!;
    const w1 = stroke.width * widths[i + 1]!;
    for (let s = i === 0 ? 0 : 1; s <= STEPS_PER_SEGMENT; s++) {
      const t = s / STEPS_PER_SEGMENT;
      const p = bezierPoint(c, t);
      samples.push({ x: p.x, y: p.y, w: w0 + (w1 - w0) * t });
    }
  });

  const left: Vec[] = [];
  const right: Vec[] = [];
  for (let i = 0; i < samples.length; i++) {
    const prev = samples[Math.max(0, i - 1)]!;
    const next = samples[Math.min(samples.length - 1, i + 1)]!;
    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    const s = samples[i]!;
    const half = s.w / 2;
    left.push({ x: s.x + nx * half, y: s.y + ny * half });
    right.push({ x: s.x - nx * half, y: s.y - ny * half });
  }

  let d = `M${fmt(left[0]!.x)},${fmt(left[0]!.y)}`;
  for (const p of left.slice(1)) d += ` L${fmt(p.x)},${fmt(p.y)}`;
  for (let i = right.length - 1; i >= 0; i--) d += ` L${fmt(right[i]!.x)},${fmt(right[i]!.y)}`;
  d += ' Z';
  return { d, fill: true };
}

export interface RoughStrokeStyle {
  d: string;
  fill: string;
  stroke: string;
  strokeWidth: string;
  linecap: 'round' | 'butt' | 'square';
  opacity: number;
  texture: RoughTexture;
  /** Se multiplie aux traits sous-jacents (aquarelle). */
  multiply: boolean;
  /** Trait de gomme : sert à masquer les traits précédents du même calque lié, il ne se dessine pas. */
  eraser: boolean;
}

/**
 * Aspect complet d'un trait : géométrie (centrale, ruban à pression, ou contour fermé rempli pour
 * l'aplat), couleur, épaisseur et réglages du pinceau. Un trait sans outil (projets antérieurs aux
 * pinceaux) garde exactement son rendu d'origine. Utilisé par le lecteur ET par l'aperçu en direct
 * de l'éditeur, pour que ce qu'on voit en dessinant soit ce qui sera rendu.
 */
export function roughStrokeStyle(stroke: RoughStroke): RoughStrokeStyle {
  const tool = stroke.tool;
  const brush = tool ? resolveBrush(tool, stroke.brush) : undefined;
  const scaled: RoughStroke = brush ? { ...stroke, width: stroke.width * brush.widthScale } : stroke;
  const common = {
    linecap: brush?.cap ?? 'round',
    opacity: brush?.opacity ?? 1,
    texture: brush?.texture ?? 'none',
    multiply: brush?.multiply ?? false,
    eraser: tool === 'eraser',
  } as const;
  const color = tool === 'eraser' ? '#000000' : stroke.color;
  if (tool === 'paint') {
    // Aplat : le tracé se referme sur lui-même et se remplit.
    return { ...common, d: `${stroke.d} Z`, fill: color, stroke: 'none', strokeWidth: '0' };
  }
  const geometry = roughStrokeGeometry(scaled);
  return geometry.fill
    ? { ...common, d: geometry.d, fill: color, stroke: 'none', strokeWidth: '0' }
    : { ...common, d: geometry.d, fill: 'none', stroke: color, strokeWidth: String(scaled.width) };
}

const SVG_NS = 'http://www.w3.org/2000/svg';
let svgCounter = 0;

/**
 * Reconstruit le contenu SVG d'un croquis : les calques liés (5 à 7) dans l'ordre (le dernier au-dessus),
 * chacun avec sa visibilité et son opacité ; la gomme masque les traits posés AVANT elle sur son calque, jamais
 * ceux d'après ni ceux des autres calques.
 */
export function renderRough(svg: SVGSVGElement, rough: RoughContent): void {
  const doc = svg.ownerDocument;
  const { width, height } = rough;
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svg.style.background = rough.background;
  svg.style.isolation = 'isolate'; // les fusions des calques liés restent entre eux, ce que fait déjà le calque croquis avec la scène
  while (svg.lastChild) svg.lastChild.remove();

  const prefix = `tmr${++svgCounter}`;
  const defs = doc.createElementNS(SVG_NS, 'defs');
  const filters = new Map<RoughTexture, string>();
  const el = (name: string, attrs: Record<string, string> = {}) => {
    const node = doc.createElementNS(SVG_NS, name);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    return node;
  };
  const filterFor = (texture: RoughTexture): string | undefined => {
    if (texture === 'none') return undefined;
    const known = filters.get(texture);
    if (known) return known;
    const id = `${prefix}-${texture}`;
    // Région en coordonnées du croquis : sinon un trait parfaitement horizontal (boîte englobante sans hauteur) disparaîtrait.
    const f = el('filter', { id, filterUnits: 'userSpaceOnUse', x: '0', y: '0', width: String(width), height: String(height) });
    if (texture === 'grain') {
      f.append(
        el('feTurbulence', { type: 'fractalNoise', baseFrequency: '0.85', numOctaves: '2', seed: '3', result: 'noise' }),
        el('feColorMatrix', { in: 'noise', type: 'matrix', values: '0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  2.4 0 0 0 -0.55', result: 'grain' }),
        el('feComposite', { in: 'SourceGraphic', in2: 'grain', operator: 'in' }),
      );
    } else if (texture === 'wash') {
      f.append(
        el('feTurbulence', { type: 'fractalNoise', baseFrequency: '0.018', numOctaves: '3', seed: '7', result: 'noise' }),
        el('feDisplacementMap', { in: 'SourceGraphic', in2: 'noise', scale: '14', xChannelSelector: 'R', yChannelSelector: 'G', result: 'wobble' }),
        el('feGaussianBlur', { in: 'wobble', stdDeviation: '1.6' }),
      );
    } else {
      f.append(el('feGaussianBlur', { in: 'SourceGraphic', stdDeviation: '4' }));
    }
    defs.appendChild(f);
    filters.set(texture, id);
    return id;
  };

  const makePath = (style: RoughStrokeStyle, color?: string) => {
    const path = el('path', { d: style.d });
    path.setAttribute('fill', style.fill);
    path.setAttribute('stroke', color ?? style.stroke);
    if (style.stroke !== 'none') {
      path.setAttribute('stroke-width', style.strokeWidth);
      path.setAttribute('stroke-linecap', style.linecap);
      path.setAttribute('stroke-linejoin', 'round');
    }
    const filter = filterFor(style.texture);
    if (filter) path.setAttribute('filter', `url(#${filter})`);
    return path;
  };

  const sublayers = roughLayers(rough);
  const groups: Element[] = [];
  let maskCount = 0;
  for (let i = 0; i < sublayers.length; i++) {
    const sub = sublayers[i]!;
    if (!sub.visible) continue;
    const group = el('g', { 'data-rough-layer': String(i) });
    if (sub.opacity < 1) group.setAttribute('opacity', String(sub.opacity));
    const blend = blendModeCss(sub.blendMode);
    if (blend) group.setAttribute('style', `mix-blend-mode:${blend}`);
    let nodes: Element[] = [];
    for (const stroke of rough.strokes) {
      if ((stroke.layer ?? 0) !== i) continue;
      const style = roughStrokeStyle(stroke);
      if (style.eraser) {
        const id = `${prefix}-m${maskCount++}`;
        const mask = el('mask', { id, maskUnits: 'userSpaceOnUse', x: '0', y: '0', width: String(width), height: String(height) });
        mask.append(el('rect', { x: '0', y: '0', width: String(width), height: String(height), fill: '#ffffff' }), makePath(style));
        defs.appendChild(mask);
        const wrap = el('g', { mask: `url(#${id})` });
        wrap.append(...nodes);
        nodes = [wrap];
      } else {
        const path = makePath(style);
        if (style.opacity < 1) path.setAttribute('opacity', String(style.opacity));
        if (style.multiply) path.setAttribute('style', 'mix-blend-mode:multiply');
        nodes.push(path);
      }
    }
    group.append(...nodes);
    groups.push(group);
  }
  if (defs.childNodes.length > 0) svg.appendChild(defs);
  svg.append(...groups);
}
