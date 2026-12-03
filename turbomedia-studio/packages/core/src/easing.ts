import { DEFAULT_BEZIER, type BezierCurve, type Easing } from './types';

/**
 * Courbe de Bézier cubique évaluée comme `cubic-bezier()` en CSS : on cherche le paramètre `s` dont
 * l'abscisse vaut `x` (Newton, puis dichotomie si la pente est trop faible), et on renvoie l'ordonnée.
 */
export function cubicBezier([x1, y1, x2, y2]: BezierCurve, x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;
  const sampleX = (s: number) => ((ax * s + bx) * s + cx) * s;
  const slopeX = (s: number) => (3 * ax * s + 2 * bx) * s + cx;
  let s = x;
  for (let i = 0; i < 8; i++) {
    const err = sampleX(s) - x;
    if (Math.abs(err) < 1e-7) return ((ay * s + by) * s + cy) * s;
    const d = slopeX(s);
    if (Math.abs(d) < 1e-6) break;
    s -= err / d;
  }
  let lo = 0;
  let hi = 1;
  s = x;
  for (let i = 0; i < 40; i++) {
    const v = sampleX(s);
    if (Math.abs(v - x) < 1e-7) break;
    if (v < x) lo = s;
    else hi = s;
    s = (lo + hi) / 2;
  }
  return ((ay * s + by) * s + cy) * s;
}

/** Applique une courbe d'accélération à une progression `p` dans [0, 1] (`bezier` : courbe de la clé). */
export function applyEasing(ease: Easing, p: number, bezier?: BezierCurve): number {
  const x = Math.min(1, Math.max(0, p));
  switch (ease) {
    case 'linear':
      return x;
    case 'ease-in':
      return x * x * x;
    case 'ease-out':
      return 1 - (1 - x) ** 3;
    case 'ease-in-out':
      return x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2;
    case 'hold':
      return x >= 1 ? 1 : 0;
    case 'bezier':
      return cubicBezier(bezier ?? DEFAULT_BEZIER, x);
  }
}
