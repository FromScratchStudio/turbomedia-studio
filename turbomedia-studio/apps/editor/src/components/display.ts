import { useSyncExternalStore } from 'react';

/**
 * Réglages d'affichage de l'éditeur, mémorisés dans le navigateur (par appareil) :
 * - disposition : `desktop` (trois colonnes + timeline, comme avant), `tablet` (scène pleine largeur, panneaux
 *   Ressources/Propriétés ouverts à la demande, barre du haut condensée), ou `auto` (tablette sur écran étroit
 *   ou tactile, voir `resolveLayout`) ;
 * - taille des commandes : `comfortable` (cibles agrandies pour le doigt), `compact` (taille souris), ou `auto`
 *   (agrandies sur écran tactile). Posée en `data-density` sur `<html>` : `styles.css` en dépend.
 */
export type LayoutPreference = 'auto' | 'desktop' | 'tablet';
export type DensityPreference = 'auto' | 'compact' | 'comfortable';
export type EditorLayout = 'desktop' | 'tablet';
export type EditorDensity = 'compact' | 'comfortable';

export interface DisplaySettings {
  layout: LayoutPreference;
  density: DensityPreference;
}

export interface DisplayEnvironment {
  /** Largeur de la fenêtre (px CSS). */
  width: number;
  /** Pointeur principal imprécis (doigt) : `(pointer: coarse)`. */
  coarse: boolean;
}

export const DISPLAY_STORAGE_KEY = 'turbomedia.display';
export const DEFAULT_DISPLAY: DisplaySettings = { layout: 'auto', density: 'auto' };
/** En dessous de cette largeur, la disposition trois colonnes laisse trop peu de place à la scène. */
export const TABLET_MAX_WIDTH = 1180;
/** Écran tactile : disposition tablette jusqu'à cette largeur (iPad Pro 12,9″ en paysage : 1366 px). */
export const TOUCH_TABLET_MAX_WIDTH = 1400;
/** Largeur sous laquelle un seul panneau latéral tient à côté de la scène (ouvrir l'un ferme l'autre). */
export const SINGLE_PANEL_MAX_WIDTH = 900;

export const LAYOUT_LABELS: Record<LayoutPreference, string> = { auto: 'Automatique', desktop: 'Ordinateur', tablet: 'Tablette' };
export const DENSITY_LABELS: Record<DensityPreference, string> = { auto: 'Automatique', compact: 'Standard (souris)', comfortable: 'Grande (tactile)' };

export function resolveLayout(preference: LayoutPreference, env: DisplayEnvironment): EditorLayout {
  if (preference !== 'auto') return preference;
  return env.width < TABLET_MAX_WIDTH || (env.coarse && env.width < TOUCH_TABLET_MAX_WIDTH) ? 'tablet' : 'desktop';
}

export function resolveDensity(preference: DensityPreference, env: DisplayEnvironment): EditorDensity {
  if (preference !== 'auto') return preference;
  return env.coarse ? 'comfortable' : 'compact';
}

const LAYOUTS: readonly LayoutPreference[] = ['auto', 'desktop', 'tablet'];
const DENSITIES: readonly DensityPreference[] = ['auto', 'compact', 'comfortable'];

/** Lecture tolérante (valeur absente, illisible ou d'une autre version : réglage par défaut). */
export function parseDisplaySettings(raw: string | null): DisplaySettings {
  try {
    const value = raw ? (JSON.parse(raw) as Partial<DisplaySettings>) : {};
    return {
      layout: LAYOUTS.includes(value.layout as LayoutPreference) ? (value.layout as LayoutPreference) : DEFAULT_DISPLAY.layout,
      density: DENSITIES.includes(value.density as DensityPreference) ? (value.density as DensityPreference) : DEFAULT_DISPLAY.density,
    };
  } catch {
    return DEFAULT_DISPLAY;
  }
}

// ─── Magasin partagé (réglages + environnement observé) ─────────────────────

export interface DisplayState {
  settings: DisplaySettings;
  env: DisplayEnvironment;
  layout: EditorLayout;
  density: EditorDensity;
}

const listeners = new Set<() => void>();
let state: DisplayState | null = null;
let detach: (() => void) | null = null;

function readEnvironment(): DisplayEnvironment {
  if (typeof window === 'undefined') return { width: 1440, coarse: false };
  return { width: window.innerWidth, coarse: window.matchMedia?.('(pointer: coarse)').matches ?? false };
}

function readSettings(): DisplaySettings {
  try {
    return parseDisplaySettings(localStorage.getItem(DISPLAY_STORAGE_KEY));
  } catch {
    return DEFAULT_DISPLAY; // stockage indisponible : réglages par défaut pour la session
  }
}

function compute(settings: DisplaySettings, env: DisplayEnvironment): DisplayState {
  return { settings, env, layout: resolveLayout(settings.layout, env), density: resolveDensity(settings.density, env) };
}

function publish(next: DisplayState): void {
  const changed = !state || state.layout !== next.layout || state.density !== next.density || state.settings !== next.settings || state.env.width !== next.env.width || state.env.coarse !== next.env.coarse;
  state = next;
  if (typeof document !== 'undefined') document.documentElement.dataset['density'] = next.density;
  if (changed) listeners.forEach((listener) => listener());
}

/** État courant (calculé et appliqué au document au premier appel). */
export function displayState(): DisplayState {
  if (!state) publish(compute(readSettings(), readEnvironment()));
  return state!;
}

/** Change un réglage et le mémorise. */
export function setDisplaySettings(patch: Partial<DisplaySettings>): void {
  const settings = { ...displayState().settings, ...patch };
  try {
    localStorage.setItem(DISPLAY_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // non mémorisé : le réglage vaut pour cette session
  }
  publish(compute(settings, displayState().env));
}

/** Relit la taille de la fenêtre et le type de pointeur (redimensionnement, rotation, clavier/souris branchés). */
export function refreshDisplayEnvironment(): void {
  publish(compute(displayState().settings, readEnvironment()));
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (!detach && typeof window !== 'undefined') {
    const coarse = window.matchMedia?.('(pointer: coarse)');
    window.addEventListener('resize', refreshDisplayEnvironment);
    coarse?.addEventListener?.('change', refreshDisplayEnvironment);
    detach = () => {
      window.removeEventListener('resize', refreshDisplayEnvironment);
      coarse?.removeEventListener?.('change', refreshDisplayEnvironment);
    };
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      detach?.();
      detach = null;
    }
  };
}

/** Réglages et disposition effective, re-rendus à chaque changement (réglage, taille de fenêtre, pointeur). */
export function useDisplay(): DisplayState {
  return useSyncExternalStore(subscribe, displayState, displayState);
}

/** Réinitialise le magasin (tests). */
export function resetDisplayForTests(): void {
  detach?.();
  detach = null;
  listeners.clear();
  state = null;
}
