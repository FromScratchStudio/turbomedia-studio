// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyTheme, currentTheme, hasStoredTheme, initialTheme, THEME_STORAGE_KEY, toggleTheme } from '../src/components/theme';
import { embedSnippet } from '../src/services/exporter';

afterEach(() => {
  localStorage.clear();
  delete document.documentElement.dataset['theme'];
  vi.unstubAllGlobals();
});

const systemPrefers = (light: boolean) => vi.stubGlobal('matchMedia', () => ({ matches: light, addEventListener() {}, removeEventListener() {} }));

describe('Thème de l’éditeur', () => {
  it('sans choix mémorisé : suit la préférence du système', () => {
    systemPrefers(true);
    expect(hasStoredTheme()).toBe(false);
    expect(initialTheme()).toBe('light');
    systemPrefers(false);
    expect(initialTheme()).toBe('dark');
  });

  it('un choix mémorisé l’emporte sur le système', () => {
    systemPrefers(true);
    localStorage.setItem(THEME_STORAGE_KEY, 'dark');
    expect(initialTheme()).toBe('dark');
  });

  it('applyTheme pose data-theme sur <html> ; ne mémorise que sur demande', () => {
    applyTheme('light');
    expect(document.documentElement.dataset['theme']).toBe('light');
    expect(hasStoredTheme()).toBe(false);
    applyTheme('light', true);
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
  });

  it('toggleTheme bascule et mémorise le choix explicite', () => {
    applyTheme('dark');
    toggleTheme();
    expect(currentTheme()).toBe('light');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
    toggleTheme();
    expect(currentTheme()).toBe('dark');
  });

  it('une valeur mémorisée invalide est ignorée', () => {
    systemPrefers(false);
    localStorage.setItem(THEME_STORAGE_KEY, 'violet');
    expect(hasStoredTheme()).toBe(false);
    expect(initialTheme()).toBe('dark');
  });
});

describe('Export — thème du lecteur', () => {
  const base = { mode: 'step' as const, controls: true, startOverlay: true };
  it('data-theme pour clair/auto, omis pour sombre (défaut du player)', () => {
    expect(embedSnippet({ ...base, theme: 'light' })).toContain('data-theme="light"');
    expect(embedSnippet({ ...base, theme: 'auto' })).toContain('data-theme="auto"');
    expect(embedSnippet({ ...base, theme: 'dark' })).not.toContain('data-theme');
    expect(embedSnippet(base)).not.toContain('data-theme');
  });
});
