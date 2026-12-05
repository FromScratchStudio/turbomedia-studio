import { BLEND_MODES, type BlendMode } from './types';

/**
 * Outils et pinceaux du croquis. Données pures, partagées par l'éditeur (boîte à outils, éditeur de pinceau)
 * et le lecteur (rendu) : un pinceau règle l'aspect d'un trait (épaisseur, opacité, dureté, grain, réponse à
 * la pression, effilage, pointe plate…) ; le tracé reste un chemin vectoriel lissé.
 */

/** `pencil` crayon · `ink` encre · `paint` aplat (contour fermé rempli) · `watercolor` aquarelle · `eraser` gomme. */
export const ROUGH_TOOLS = ['pencil', 'ink', 'paint', 'watercolor', 'eraser'] as const;
export type RoughTool = (typeof ROUGH_TOOLS)[number];

/** Outils dont on peut régler et enregistrer les pinceaux (l'aplat n'a pas de trait à régler). */
export const EDITABLE_BRUSH_TOOLS: readonly RoughTool[] = ['pencil', 'ink', 'watercolor', 'eraser'];

/** Un croquis a au moins `ROUGH_MIN_LAYERS` calques liés, et on peut en ajouter jusqu'à `ROUGH_MAX_LAYERS`. */
export const ROUGH_MIN_LAYERS = 5;
export const ROUGH_MAX_LAYERS = 7;

/** Réglages dynamiques d'un pinceau. */
export interface RoughBrushParams {
  /** Multiplie l'épaisseur choisie. */
  widthScale: number;
  opacity: number;
  cap: 'round' | 'butt' | 'square';
  /** 1 = bord net ; plus bas = bord de plus en plus doux (flou proportionnel à l'épaisseur). */
  hardness: number;
  /** Granulosité du papier (0 = trait plein). */
  grain: number;
  /** Irrégularité du bord, comme un lavis (0 = bord régulier). */
  wash: number;
  /** Sensibilité de l'épaisseur à la pression du stylet (0 = aucune, 1 = totale). */
  pressure: number;
  /** Effilage au début / à la fin du trait, en fraction de sa longueur (0 = aucun). */
  taperStart: number;
  taperEnd: number;
  /** Stabilisation du geste : lisse les tremblements (0 = trait brut). */
  smoothing: number;
  /** Pointe plate (calligraphie) : angle en degrés et rondeur (1 = ronde, 0,1 = très plate). */
  nibAngle: number;
  nibRoundness: number;
  /** Les traits se multiplient entre eux (superposition qui fonce, comme l'aquarelle). */
  multiply: boolean;
}

export interface RoughBrush extends RoughBrushParams {
  id: string;
  label: string;
  tool: RoughTool;
}

/** Pinceau enregistré dans le croquis (réglages personnalisés, à partir d'un pinceau de base). */
export interface RoughCustomBrush {
  id: string;
  name: string;
  tool: RoughTool;
  params: RoughBrushParams;
}

const BASE: RoughBrushParams = {
  widthScale: 1,
  opacity: 1,
  cap: 'round',
  hardness: 1,
  grain: 0,
  wash: 0,
  pressure: 1,
  taperStart: 0,
  taperEnd: 0,
  smoothing: 0,
  nibAngle: 45,
  nibRoundness: 1,
  multiply: false,
};

const brush = (id: string, label: string, tool: RoughTool, over: Partial<RoughBrushParams>): RoughBrush => ({ ...BASE, ...over, id, label, tool });

export const ROUGH_BRUSHES: readonly RoughBrush[] = [
  brush('hb', 'Crayon HB', 'pencil', { widthScale: 0.6, opacity: 0.9, hardness: 0.9, grain: 0.55, taperEnd: 0.12 }),
  brush('soft-pencil', 'Crayon gras', 'pencil', { widthScale: 1.2, opacity: 0.7, hardness: 0.8, grain: 0.55 }),
  brush('charcoal', 'Fusain', 'pencil', { widthScale: 2, opacity: 0.65, hardness: 0.6, grain: 0.2, wash: 0.5 }),
  brush('pen', 'Plume', 'ink', { widthScale: 0.7, taperStart: 0.05, taperEnd: 0.1, smoothing: 0.3 }),
  brush('brush-pen', 'Pinceau', 'ink', { widthScale: 1.4, taperStart: 0.1, taperEnd: 0.25, smoothing: 0.35 }),
  brush('marker', 'Feutre', 'ink', { widthScale: 1.8, opacity: 0.9, cap: 'square', pressure: 0 }),
  brush('calligraphy', 'Plume plate', 'ink', { widthScale: 1.6, nibAngle: 40, nibRoundness: 0.25, pressure: 0.3, smoothing: 0.4 }),
  brush('dry-brush', 'Pinceau sec', 'ink', { widthScale: 1.6, grain: 0.55, hardness: 0.9 }),
  brush('flat', 'Aplat uni', 'paint', {}),
  brush('gouache', 'Gouache', 'paint', { opacity: 0.92, grain: 0.55 }),
  brush('wash', 'Lavis', 'watercolor', { widthScale: 2.5, opacity: 0.35, hardness: 0.75, wash: 0.5, multiply: true }),
  brush('wet', 'Mouillé', 'watercolor', { widthScale: 3.5, opacity: 0.22, hardness: 0.5, multiply: true }),
  brush('hard-eraser', 'Gomme dure', 'eraser', { widthScale: 1.5 }),
  brush('soft-eraser', 'Gomme douce', 'eraser', { widthScale: 2.2, hardness: 0.5 }),
];

export const ROUGH_TOOL_LABELS: Record<RoughTool, string> = {
  pencil: 'Crayon',
  ink: 'Encre',
  paint: 'Aplat',
  watercolor: 'Aquarelle',
  eraser: 'Gomme',
};

/** Modes de fusion offerts aux calques liés : tous sauf « soustraction », qui exige un voile sur la scène entière (calques normaux seulement). */
export const isRoughBlendMode = (mode: unknown): mode is BlendMode => typeof mode === 'string' && mode !== 'normal' && mode !== 'subtract' && (BLEND_MODES as readonly string[]).includes(mode);

export const isRoughTool = (v: unknown): v is RoughTool => typeof v === 'string' && (ROUGH_TOOLS as readonly string[]).includes(v);

/** Pinceaux d'un outil : ceux du catalogue, puis ceux de l'utilisateur. */
export function roughBrushesFor(tool: RoughTool, custom: readonly RoughCustomBrush[] = []): RoughBrush[] {
  return [
    ...ROUGH_BRUSHES.filter((b) => b.tool === tool),
    ...custom.filter((b) => b.tool === tool).map((b) => ({ ...b.params, id: b.id, label: b.name, tool })),
  ];
}

/** Pinceau d'un outil par défaut (le premier de sa famille). */
export const defaultBrushFor = (tool: RoughTool): RoughBrush => ROUGH_BRUSHES.find((b) => b.tool === tool)!;

/** Pinceau demandé, ou celui par défaut de l'outil si l'identifiant est inconnu ou d'un autre outil. */
export function resolveBrush(tool: RoughTool, brushId: string | undefined, custom: readonly RoughCustomBrush[] = []): RoughBrush {
  return roughBrushesFor(tool, custom).find((b) => b.id === brushId) ?? defaultBrushFor(tool);
}

const clamp = (v: unknown, min: number, max: number, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback);

/** Réglages valides : toute valeur absente ou hors bornes est ramenée à `base` ou à la borne. */
export function normalizeBrushParams(input: Partial<RoughBrushParams> | undefined, base: RoughBrushParams = BASE): RoughBrushParams {
  const p = input ?? {};
  return {
    widthScale: clamp(p.widthScale, 0.1, 6, base.widthScale),
    opacity: clamp(p.opacity, 0.05, 1, base.opacity),
    cap: p.cap === 'butt' || p.cap === 'square' || p.cap === 'round' ? p.cap : base.cap,
    hardness: clamp(p.hardness, 0, 1, base.hardness),
    grain: clamp(p.grain, 0, 1, base.grain),
    wash: clamp(p.wash, 0, 1, base.wash),
    pressure: clamp(p.pressure, 0, 1, base.pressure),
    taperStart: clamp(p.taperStart, 0, 0.5, base.taperStart),
    taperEnd: clamp(p.taperEnd, 0, 0.5, base.taperEnd),
    smoothing: clamp(p.smoothing, 0, 1, base.smoothing),
    nibAngle: clamp(p.nibAngle, -180, 180, base.nibAngle),
    nibRoundness: clamp(p.nibRoundness, 0.1, 1, base.nibRoundness),
    multiply: typeof p.multiply === 'boolean' ? p.multiply : base.multiply,
  };
}

/** Les seuls réglages d'un pinceau (sans identité), pour le copier ou le figer sur un trait. */
export function brushParams(brush: RoughBrushParams): RoughBrushParams {
  return normalizeBrushParams(brush);
}

/** `true` si l'identifiant est celui d'un pinceau personnalisé (créé par l'utilisateur). */
export const isCustomBrushId = (id: string | undefined): boolean => typeof id === 'string' && id.startsWith('custom-');
