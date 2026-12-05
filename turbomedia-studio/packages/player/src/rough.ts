import { blendModeCss } from './blend';
import { resolveBrush, roughLayers, type RoughBrushParams, type RoughContent, type RoughStroke } from '@turbomedia/core';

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
  /** `true` : `d` est un contour fermé à remplir (largeur variable) ; `false` : tracé central à tracer avec `stroke-width` constant. */
  fill: boolean;
}

/** Ce qui fait varier l'épaisseur d'un trait au-delà de la pression brute : effilage, pointe plate, sensibilité à la pression. */
export interface RoughShape {
  /** Sensibilité à la pression (0–1) ; absent = 1 (pression appliquée telle quelle). */
  pressure?: number;
  taperStart?: number;
  taperEnd?: number;
  nibAngle?: number;
  /** 1 (ou absent) = pointe ronde ; plus bas = pointe plate. */
  nibRoundness?: number;
}

const smoothstep = (t: number) => t * t * (3 - 2 * t);

/**
 * Géométrie à tracer pour un trait de croquis. Sans variation d'épaisseur (ni pression captée, ni effilage, ni
 * pointe plate), le tracé central lissé se trace tel quel, à épaisseur constante. Sinon : ré-échantillonne la
 * courbe, module la largeur point par point (pression × effilage × pointe) et construit un ruban (polygone
 * fermé, deux bords décalés perpendiculairement à la tangente locale) à remplir — la technique usuelle pour un
 * trait à épaisseur variable en SVG, sans dépendance externe.
 */
export function roughStrokeGeometry(stroke: RoughStroke, shape: RoughShape = {}): RoughStrokeGeometry {
  const taperStart = shape.taperStart ?? 0;
  const taperEnd = shape.taperEnd ?? 0;
  const nibRoundness = shape.nibRoundness ?? 1;
  const hasPressure = !!stroke.widths && stroke.widths.length >= 2;
  const shaped = taperStart > 0 || taperEnd > 0 || nibRoundness < 1;
  if (!hasPressure && !shaped) return { d: stroke.d, fill: false };

  const cubics = parseCubics(stroke.d);
  if (cubics.length === 0) return { d: stroke.d, fill: false };
  const widths = hasPressure && stroke.widths!.length === cubics.length + 1 ? stroke.widths! : undefined;
  if (hasPressure && !widths && !shaped) return { d: stroke.d, fill: false };
  const sensitivity = shape.pressure ?? 1;
  const factor = (w: number) => 1 - sensitivity * (1 - w);

  const samples: { x: number; y: number; w: number }[] = [];
  cubics.forEach((c, i) => {
    const w0 = stroke.width * factor(widths ? widths[i]! : 1);
    const w1 = stroke.width * factor(widths ? widths[i + 1]! : 1);
    for (let s = i === 0 ? 0 : 1; s <= STEPS_PER_SEGMENT; s++) {
      const t = s / STEPS_PER_SEGMENT;
      const p = bezierPoint(c, t);
      samples.push({ x: p.x, y: p.y, w: w0 + (w1 - w0) * t });
    }
  });

  // Longueur cumulée : l'effilage se mesure en fraction de la longueur du trait.
  const along: number[] = [0];
  for (let i = 1; i < samples.length; i++) along.push(along[i - 1]! + Math.hypot(samples[i]!.x - samples[i - 1]!.x, samples[i]!.y - samples[i - 1]!.y));
  const total = along[along.length - 1]! || 1;
  const nib = ((shape.nibAngle ?? 0) * Math.PI) / 180;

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
    let w = s.w;
    if (taperStart > 0) w *= smoothstep(Math.min(1, along[i]! / (taperStart * total)));
    if (taperEnd > 0) w *= smoothstep(Math.min(1, (total - along[i]!) / (taperEnd * total)));
    // Pointe plate : le trait est le plus épais en travers de la pointe, le plus fin dans son axe.
    if (nibRoundness < 1) w *= nibRoundness + (1 - nibRoundness) * Math.abs(Math.sin(Math.atan2(dy, dx) - nib));
    const half = Math.max(0.05, w) / 2;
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
  /** Granulosité (0–1), irrégularité du bord (0–1) et flou du bord (unités du croquis) ; 0 = aucun. */
  grain: number;
  wash: number;
  blur: number;
  /** Se multiplie aux traits sous-jacents (aquarelle). */
  multiply: boolean;
  /** Trait de gomme : sert à masquer les traits précédents du même calque lié, il ne se dessine pas. */
  eraser: boolean;
  /** Zone fermée : à remplir en « evenodd » (les trous restent vides). */
  region: boolean;
}

/**
 * Aspect complet d'un trait : géométrie (centrale, ruban, ou zone fermée remplie pour l'aplat), couleur,
 * épaisseur et réglages du pinceau. Un trait sans outil (projets antérieurs aux pinceaux) garde exactement son
 * rendu d'origine. `custom` : pinceaux personnalisés du croquis, pour les traits qui n'ont pas figé leurs réglages.
 * Utilisé par le lecteur ET par l'aperçu en direct de l'éditeur, pour que ce qu'on voit en dessinant soit ce
 * qui sera rendu.
 */
export function roughStrokeStyle(stroke: RoughStroke, custom: RoughContent['brushes'] = undefined): RoughStrokeStyle {
  const tool = stroke.tool;
  const params: RoughBrushParams | undefined = tool ? (stroke.params ?? resolveBrush(tool, stroke.brush, custom)) : undefined;
  const scaled: RoughStroke = params ? { ...stroke, width: stroke.width * params.widthScale } : stroke;
  const region = tool === 'paint' || stroke.region === true;
  const color = tool === 'eraser' ? '#000000' : stroke.color;
  const common = {
    linecap: params?.cap ?? 'round',
    opacity: params?.opacity ?? 1,
    grain: params?.grain ?? 0,
    wash: params?.wash ?? 0,
    blur: params && params.hardness < 1 ? (1 - params.hardness) * (region ? stroke.width : scaled.width) * 0.6 : 0,
    multiply: params?.multiply ?? false,
    eraser: tool === 'eraser',
    region,
  } as const;
  if (region) {
    // Zone fermée (aplat, pot de peinture, gomme de zone) : chaque contour se referme et se remplit.
    return { ...common, d: stroke.d.includes('Z') ? stroke.d : `${stroke.d} Z`, fill: color, stroke: 'none', strokeWidth: '0' };
  }
  const geometry = roughStrokeGeometry(
    scaled,
    params ? { pressure: params.pressure, taperStart: params.taperStart, taperEnd: params.taperEnd, nibAngle: params.nibAngle, nibRoundness: params.nibRoundness } : {},
  );
  return geometry.fill
    ? { ...common, d: geometry.d, fill: color, stroke: 'none', strokeWidth: '0' }
    : { ...common, d: geometry.d, fill: 'none', stroke: color, strokeWidth: String(scaled.width) };
}

const SVG_NS = 'http://www.w3.org/2000/svg';
let svgCounter = 0;

export interface RenderRoughOptions {
  /** Rendu « de mesure » (détection de zones du pot de peinture) : ni filtre, ni opacité, ni fusion — seulement la forme des traits. */
  plain?: boolean;
  /** Seuls ces calques liés sont dessinés (indices), masquage compris ; absent = tous les visibles. */
  only?: readonly number[];
}

/**
 * Reconstruit le contenu SVG d'un croquis : les calques liés (5 à 7) dans l'ordre (le dernier au-dessus),
 * chacun avec sa visibilité, son opacité et son mode de fusion ; la gomme masque les traits posés AVANT elle
 * sur son calque, jamais ceux d'après ni ceux des autres calques. Un trait peut être coupé à une zone (`clip`).
 */
export function renderRough(svg: SVGSVGElement, rough: RoughContent, options: RenderRoughOptions = {}): void {
  const doc = svg.ownerDocument;
  const { width, height } = rough;
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svg.style.background = options.plain ? 'transparent' : rough.background;
  svg.style.isolation = 'isolate'; // les fusions des calques liés restent entre eux, ce que fait déjà le calque croquis avec la scène
  while (svg.lastChild) svg.lastChild.remove();

  const prefix = `tmr${++svgCounter}`;
  const defs = doc.createElementNS(SVG_NS, 'defs');
  const filters = new Map<string, string>();
  const clips = new Map<string, string>();
  const el = (name: string, attrs: Record<string, string> = {}) => {
    const node = doc.createElementNS(SVG_NS, name);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    return node;
  };
  /** Un filtre par combinaison (valeurs arrondies : quelques filtres au plus, quel que soit le nombre de traits). */
  const filterFor = (grain: number, wash: number, blur: number): string | undefined => {
    const g = Math.round(grain * 4) / 4;
    const w = Math.round(wash * 4) / 4;
    const b = blur < 0.3 ? 0 : Math.min(14, Math.round(blur * 2) / 2);
    if (g === 0 && w === 0 && b === 0) return undefined;
    const key = `${g}-${w}-${b}`;
    const known = filters.get(key);
    if (known) return known;
    const id = `${prefix}-f${filters.size}`;
    // Région en coordonnées du croquis : sinon un trait parfaitement horizontal (boîte englobante sans hauteur) disparaîtrait.
    const f = el('filter', { id, filterUnits: 'userSpaceOnUse', x: '0', y: '0', width: String(width), height: String(height) });
    let last = 'SourceGraphic';
    if (w > 0) {
      f.append(
        el('feTurbulence', { type: 'fractalNoise', baseFrequency: '0.018', numOctaves: '3', seed: '7', result: 'wnoise' }),
        el('feDisplacementMap', { in: last, in2: 'wnoise', scale: String(w * 28), xChannelSelector: 'R', yChannelSelector: 'G', result: 'wobble' }),
      );
      last = 'wobble';
    }
    if (b > 0) {
      f.append(el('feGaussianBlur', { in: last, stdDeviation: String(b), result: 'blurred' }));
      last = 'blurred';
    }
    if (g > 0) {
      f.append(
        el('feTurbulence', { type: 'fractalNoise', baseFrequency: '0.85', numOctaves: '2', seed: '3', result: 'noise' }),
        el('feColorMatrix', { in: 'noise', type: 'matrix', values: `0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  2.4 0 0 0 ${-(0.1 + g * 0.8)}`, result: 'grain' }),
        el('feComposite', { in: last, in2: 'grain', operator: 'in' }),
      );
    }
    defs.appendChild(f);
    filters.set(key, id);
    return id;
  };
  const clipFor = (d: string): string => {
    const known = clips.get(d);
    if (known) return known;
    const id = `${prefix}-c${clips.size}`;
    const clip = el('clipPath', { id });
    clip.appendChild(el('path', { d, 'clip-rule': 'evenodd' }));
    defs.appendChild(clip);
    clips.set(d, id);
    return id;
  };

  /** Le tracé d'un trait, avec filtre et coupe à la zone ; `clip` l'enveloppe dans un groupe (un clip-path et un filtre ne se cumulent pas sur un même élément sans changer l'ordre d'application). */
  const makePath = (style: RoughStrokeStyle, clip: string | undefined, color?: string): Element => {
    const path = el('path', { d: style.d });
    path.setAttribute('fill', style.fill);
    if (style.region) path.setAttribute('fill-rule', 'evenodd');
    path.setAttribute('stroke', color ?? style.stroke);
    if (style.stroke !== 'none') {
      path.setAttribute('stroke-width', style.strokeWidth);
      path.setAttribute('stroke-linecap', style.linecap);
      path.setAttribute('stroke-linejoin', 'round');
    }
    if (!options.plain) {
      const filter = filterFor(style.grain, style.wash, style.blur);
      if (filter) path.setAttribute('filter', `url(#${filter})`);
    }
    if (!clip) return path;
    const group = el('g', { 'clip-path': `url(#${clipFor(clip)})` });
    group.appendChild(path);
    return group;
  };

  const sublayers = roughLayers(rough);
  const groups: Element[] = [];
  let maskCount = 0;
  for (let i = 0; i < sublayers.length; i++) {
    const sub = sublayers[i]!;
    if (options.only ? !options.only.includes(i) : !sub.visible) continue;
    const group = el('g', { 'data-rough-layer': String(i) });
    if (!options.plain) {
      if (sub.opacity < 1) group.setAttribute('opacity', String(sub.opacity));
      const blend = blendModeCss(sub.blendMode);
      if (blend) group.setAttribute('style', `mix-blend-mode:${blend}`);
    }
    let nodes: Element[] = [];
    for (const stroke of rough.strokes) {
      if ((stroke.layer ?? 0) !== i) continue;
      const style = roughStrokeStyle(stroke, rough.brushes);
      if (style.eraser) {
        const id = `${prefix}-m${maskCount++}`;
        const mask = el('mask', { id, maskUnits: 'userSpaceOnUse', x: '0', y: '0', width: String(width), height: String(height) });
        mask.append(el('rect', { x: '0', y: '0', width: String(width), height: String(height), fill: '#ffffff' }), makePath(style, stroke.clip));
        defs.appendChild(mask);
        const wrap = el('g', { mask: `url(#${id})` });
        wrap.append(...nodes);
        nodes = [wrap];
      } else {
        const path = makePath(style, stroke.clip);
        const target = path.tagName === 'g' ? (path.firstElementChild as Element) : path;
        if (!options.plain) {
          if (style.opacity < 1) target.setAttribute('opacity', String(style.opacity));
          if (style.multiply) target.setAttribute('style', 'mix-blend-mode:multiply');
        }
        nodes.push(path);
      }
    }
    group.append(...nodes);
    groups.push(group);
  }
  if (defs.childNodes.length > 0) svg.appendChild(defs);
  svg.append(...groups);
}
