export interface StagePoint {
  x: number;
  y: number;
  /** Pression du stylet (0–1) à ce point ; absente pour un tracé à la souris/au doigt (voir `pointsToWidths`). */
  pressure?: number;
}

/** Distance minimale (px, coordonnées de scène) entre deux points gardés d'un tracé brut. */
const MIN_SAMPLE_DISTANCE = 2;

/** Décime un tracé brut (échantillonné à haute fréquence par `pointermove`) pour éviter un chemin inutilement dense. */
export function decimatePoints(points: readonly StagePoint[], minDistance = MIN_SAMPLE_DISTANCE): StagePoint[] {
  if (points.length <= 2) return [...points];
  const result: StagePoint[] = [points[0]!];
  for (const p of points.slice(1, -1)) {
    const last = result[result.length - 1]!;
    if (Math.hypot(p.x - last.x, p.y - last.y) >= minDistance) result.push(p);
  }
  const lastRaw = points[points.length - 1]!;
  const lastKept = result[result.length - 1]!;
  if (lastKept.x !== lastRaw.x || lastKept.y !== lastRaw.y) result.push(lastRaw);
  return result;
}

const fmt = (n: number) => Math.round(n * 10) / 10;

/**
 * Convertit un tracé à main levée (souris ou doigt) en chemin SVG lisse, via l'approximation
 * standard « Catmull-Rom vers Bézier cubique » (tension 1/6) : la courbe passe exactement par
 * chaque point échantillonné, sans angle vif ni dépassement — la méthode usuelle pour transformer
 * un geste brut en trajectoire douce (utilisée aussi bien par des outils de dessin que par des
 * bibliothèques d'animation le long d'un chemin).
 */
export function pointsToSmoothPath(rawPoints: readonly StagePoint[]): string {
  const points = decimatePoints(rawPoints);
  if (points.length === 0) return '';
  if (points.length === 1) return `M${fmt(points[0]!.x)},${fmt(points[0]!.y)}`;

  let d = `M${fmt(points[0]!.x)},${fmt(points[0]!.y)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)]!;
    const p1 = points[i]!;
    const p2 = points[i + 1]!;
    const p3 = points[Math.min(points.length - 1, i + 2)]!;
    const c1x = p1.x + (p2.x - p0.x) / 6;
    const c1y = p1.y + (p2.y - p0.y) / 6;
    const c2x = p2.x - (p3.x - p1.x) / 6;
    const c2y = p2.y - (p3.y - p1.y) / 6;
    d += ` C${fmt(c1x)},${fmt(c1y)} ${fmt(c2x)},${fmt(c2y)} ${fmt(p2.x)},${fmt(p2.y)}`;
  }
  return d;
}

/** Plancher sous lequel le trait ne s'amincit plus (une pression nulle/fugitive ne doit pas le faire disparaître). */
const MIN_PRESSURE_RATIO = 0.2;

/**
 * Facteur d'épaisseur (0–1) par point du tracé lissé, capté depuis la pression du stylet — même
 * décimation que `pointsToSmoothPath` (déterministe sur les mêmes points bruts), donc aligné avec
 * ses points d'ancrage. `undefined` si le tracé n'a pas de pression (souris/doigt).
 */
export function pointsToWidths(rawPoints: readonly StagePoint[]): number[] | undefined {
  const points = decimatePoints(rawPoints);
  if (points.some((p) => p.pressure === undefined)) return undefined;
  return points.map((p) => Math.max(MIN_PRESSURE_RATIO, p.pressure!));
}
