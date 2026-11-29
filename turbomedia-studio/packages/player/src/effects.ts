/**
 * Petit hachage déterministe (FNV-1a) : un nombre pseudo-aléatoire stable (0–1) pour une graine et un
 * indice entier donnés. Jamais `Math.random()` ici — le tremblement de caméra et le clignotement
 * irrégulier doivent rendre exactement la même image à un instant `t` donné, à l'export comme pendant
 * le défilement dans l'éditeur.
 */
function hash01(seed: string, n: number): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  // Fusionne `n` puis une finalisation façon MurmurHash3 (`fmix32`) : un simple XOR de `n` (petit,
  // souvent séquentiel — indice de pas ou de cycle) ne diffuserait pas assez vers les bits hauts d'un
  // seul coup de multiplication, laissant des sorties corrélées d'un appel à l'autre.
  h ^= Math.imul(n, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

const smoothstep = (t: number) => t * t * (3 - 2 * t);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export interface ShakeOffset {
  dx: number;
  dy: number;
  /** Degrés. */
  dr: number;
}

const NO_SHAKE: ShakeOffset = { dx: 0, dy: 0, dr: 0 };

/**
 * Décalage de tremblement de caméra à l'instant `t` (ms) : interpolation lissée entre cibles aléatoires
 * tirées toutes les `1000 / speedHz` ms, propre à chaque calque (`seed` = son id, pour que deux calques
 * ne tremblent jamais de façon identique). `intensity` (px) nul ou `speedHz` nul = aucun effet.
 */
export function shakeOffset(seed: string, t: number, intensity: number, speedHz: number): ShakeOffset {
  if (intensity <= 0 || speedHz <= 0) return NO_SHAKE;
  const stepMs = 1000 / speedHz;
  const step = t / stepMs;
  const i0 = Math.floor(step);
  const frac = smoothstep(step - i0);
  const axis = (channel: number) => {
    const a = hash01(seed, i0 * 3 + channel) * 2 - 1;
    const b = hash01(seed, (i0 + 1) * 3 + channel) * 2 - 1;
    return lerp(a, b, frac);
  };
  // Rotation échelonnée à 10 % de l'intensité : un tremblement « caméra à l'épaule » plausible reste surtout
  // une translation, avec juste une pointe de rotation — pas l'inverse.
  return { dx: axis(0) * intensity, dy: axis(1) * intensity, dr: axis(2) * intensity * 0.1 };
}

/**
 * Multiplicateur d'opacité (0–1) du clignotement à l'instant `t` (ms) : motif carré régulier
 * (`chaos` 0, 50/50) à irrégulier (`chaos` 1, le seuil marche/arrêt de chaque cycle devient aléatoire,
 * donnant des phases visibles/invisibles de durées changeantes). `amount` (0–1) règle la profondeur de
 * la phase « arrêt » (0 = toujours visible, 1 = complètement invisible) ; `amount` ou `speedMs` nul =
 * aucun effet.
 */
export function blinkMultiplier(seed: string, t: number, amount: number, speedMs: number, chaos: number): number {
  if (amount <= 0 || speedMs <= 0) return 1;
  const cycle = Math.floor(t / speedMs);
  const phase = t / speedMs - cycle;
  const randomSplit = hash01(seed, cycle);
  const threshold = lerp(0.5, randomSplit, Math.min(1, Math.max(0, chaos)));
  const on = phase < threshold;
  return on ? 1 : 1 - Math.min(1, Math.max(0, amount));
}

/**
 * Fonctions `filter`/`backdrop-filter` CSS natives pour teinte/saturation/contraste/exposition — dans cet
 * ordre, celui dans lequel le navigateur les applique. La luminosité HSL (décalage additif, distincte de
 * l'exposition qui est multiplicative) et l'aberration chromatique n'ont pas d'équivalent CSS natif : elles
 * passent par le filtre SVG dédié construit dans `renderer.ts`, combiné en tête de liste par l'appelant.
 */
export function nativeGradeFilterParts(hue: number, saturation: number, contrast: number, exposure: number): string[] {
  const parts: string[] = [];
  if (hue !== 0) parts.push(`hue-rotate(${hue}deg)`);
  if (saturation !== 1) parts.push(`saturate(${Math.max(0, saturation)})`);
  if (contrast !== 1) parts.push(`contrast(${Math.max(0, contrast)})`);
  if (exposure !== 0) parts.push(`brightness(${2 ** exposure})`);
  return parts;
}
