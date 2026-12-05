import { BLEND_MODES, type BlendMode } from './types';
/**
 * Outils et pinceaux du croquis. Données pures, partagées par l'éditeur (boîte à outils) et le lecteur
 * (rendu) : un pinceau ne fait que régler l'aspect d'un trait (épaisseur, opacité, bouts, texture) ;
 * le tracé reste un chemin vectoriel lissé.
 */

/** `pencil` crayon · `ink` encre · `paint` aplat (contour fermé rempli) · `watercolor` aquarelle · `eraser` gomme. */
export const ROUGH_TOOLS = ['pencil', 'ink', 'paint', 'watercolor', 'eraser'] as const;
export type RoughTool = (typeof ROUGH_TOOLS)[number];

/** Un croquis a au moins `ROUGH_MIN_LAYERS` calques liés, et on peut en ajouter jusqu'à `ROUGH_MAX_LAYERS`. */
export const ROUGH_MIN_LAYERS = 5;
export const ROUGH_MAX_LAYERS = 7;

/** Texture appliquée au trait : `grain` crayeux · `wash` lavis irrégulier et fondu · `soft` bord adouci. */
export type RoughTexture = 'none' | 'grain' | 'wash' | 'soft';

export interface RoughBrush {
  id: string;
  label: string;
  tool: RoughTool;
  /** Multiplie l'épaisseur choisie. */
  widthScale: number;
  opacity: number;
  cap: 'round' | 'butt' | 'square';
  texture: RoughTexture;
  /** Les traits se multiplient entre eux (superposition qui fonce, comme l'aquarelle). */
  multiply?: boolean;
}

export const ROUGH_BRUSHES: readonly RoughBrush[] = [
  { id: 'hb', label: 'Crayon HB', tool: 'pencil', widthScale: 0.6, opacity: 0.9, cap: 'round', texture: 'grain' },
  { id: 'soft-pencil', label: 'Crayon gras', tool: 'pencil', widthScale: 1.2, opacity: 0.7, cap: 'round', texture: 'grain' },
  { id: 'charcoal', label: 'Fusain', tool: 'pencil', widthScale: 2, opacity: 0.65, cap: 'round', texture: 'wash' },
  { id: 'pen', label: 'Plume', tool: 'ink', widthScale: 0.7, opacity: 1, cap: 'round', texture: 'none' },
  { id: 'brush-pen', label: 'Pinceau', tool: 'ink', widthScale: 1.4, opacity: 1, cap: 'round', texture: 'none' },
  { id: 'marker', label: 'Feutre', tool: 'ink', widthScale: 1.8, opacity: 0.9, cap: 'square', texture: 'none' },
  { id: 'dry-brush', label: 'Pinceau sec', tool: 'ink', widthScale: 1.6, opacity: 1, cap: 'round', texture: 'grain' },
  { id: 'flat', label: 'Aplat uni', tool: 'paint', widthScale: 1, opacity: 1, cap: 'round', texture: 'none' },
  { id: 'gouache', label: 'Gouache', tool: 'paint', widthScale: 1, opacity: 0.92, cap: 'round', texture: 'grain' },
  { id: 'wash', label: 'Lavis', tool: 'watercolor', widthScale: 2.5, opacity: 0.35, cap: 'round', texture: 'wash', multiply: true },
  { id: 'wet', label: 'Mouillé', tool: 'watercolor', widthScale: 3.5, opacity: 0.22, cap: 'round', texture: 'soft', multiply: true },
  { id: 'hard-eraser', label: 'Gomme dure', tool: 'eraser', widthScale: 1.5, opacity: 1, cap: 'round', texture: 'none' },
  { id: 'soft-eraser', label: 'Gomme douce', tool: 'eraser', widthScale: 2.2, opacity: 1, cap: 'round', texture: 'soft' },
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

export const roughBrushesFor = (tool: RoughTool): RoughBrush[] => ROUGH_BRUSHES.filter((b) => b.tool === tool);

/** Pinceau d'un outil par défaut (le premier de sa famille). */
export const defaultBrushFor = (tool: RoughTool): RoughBrush => roughBrushesFor(tool)[0]!;

/** Pinceau demandé, ou celui par défaut de l'outil si l'identifiant est inconnu ou d'un autre outil. */
export function resolveBrush(tool: RoughTool, brushId: string | undefined): RoughBrush {
  return ROUGH_BRUSHES.find((b) => b.id === brushId && b.tool === tool) ?? defaultBrushFor(tool);
}
