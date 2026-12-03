import { useSyncExternalStore } from 'react';

/**
 * Thème clair/sombre de l'éditeur : posé en `data-theme` sur `<html>` (les variables CSS de
 * `styles.css` en dépendent) et mémorisé dans le navigateur. Sans choix mémorisé, on suit la
 * préférence du système. `index.html` applique la même règle dès le chargement (avant le premier
 * rendu, pour éviter un flash du mauvais thème) : garder les deux en accord (`THEME_STORAGE_KEY`).
 */
export type EditorTheme = 'dark' | 'light';

export const THEME_STORAGE_KEY = 'turbomedia.theme';

const listeners = new Set<() => void>();

function readStored(): EditorTheme | null {
  try {
    const value = localStorage.getItem(THEME_STORAGE_KEY);
    return value === 'light' || value === 'dark' ? value : null;
  } catch {
    return null; // stockage indisponible (navigation privée stricte…) : préférence du système
  }
}

function systemPrefersLight(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: light)').matches;
}

/** L'utilisateur a-t-il fait un choix explicite (sinon : on suit le système) ? */
export function hasStoredTheme(): boolean {
  return readStored() !== null;
}

/** Thème à afficher : celui mémorisé, sinon la préférence du système. */
export function initialTheme(): EditorTheme {
  return readStored() ?? (systemPrefersLight() ? 'light' : 'dark');
}

export function currentTheme(): EditorTheme {
  return document.documentElement.dataset['theme'] === 'light' ? 'light' : 'dark';
}

/** Applique le thème au document ; `remember` le mémorise (choix explicite de l'utilisateur). */
export function applyTheme(theme: EditorTheme, remember = false): void {
  document.documentElement.dataset['theme'] = theme;
  if (remember) {
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // non mémorisé : le thème reste appliqué pour cette session
    }
  }
  listeners.forEach((listener) => listener());
}

export function toggleTheme(): void {
  applyTheme(currentTheme() === 'light' ? 'dark' : 'light', true);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Thème courant, re-rendu à chaque bascule. */
export function useTheme(): EditorTheme {
  return useSyncExternalStore(subscribe, currentTheme, () => 'dark');
}
