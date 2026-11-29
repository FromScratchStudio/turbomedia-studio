import type { RoughStroke } from '@turbomedia/core';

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
