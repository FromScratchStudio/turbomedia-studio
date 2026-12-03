/**
 * Thème de l'habillage du player (bandes autour de la scène, barre de contrôles, écran de lancement,
 * logo). N'affecte JAMAIS la scène elle-même : son fond et ses calques sont ceux du projet.
 * `auto` suit la préférence du système (`prefers-color-scheme`) et s'y adapte en direct.
 */
export const PLAYER_THEMES = ['dark', 'light', 'auto'] as const;
export type PlayerTheme = (typeof PLAYER_THEMES)[number];
export type ResolvedTheme = Exclude<PlayerTheme, 'auto'>;

export const isPlayerTheme = (v: unknown): v is PlayerTheme => (PLAYER_THEMES as readonly unknown[]).includes(v);

/** Thème effectivement appliqué : `auto` se résout selon la préférence du système. */
export function resolveTheme(theme: PlayerTheme, prefersLight: boolean): ResolvedTheme {
  if (theme === 'auto') return prefersLight ? 'light' : 'dark';
  return theme;
}

/** Requête média de la préférence « clair » du système ; `null` hors navigateur (tests, rendu serveur). */
export function lightSchemeQuery(view: (Window & typeof globalThis) | null): MediaQueryList | null {
  return typeof view?.matchMedia === 'function' ? view.matchMedia('(prefers-color-scheme: light)') : null;
}
