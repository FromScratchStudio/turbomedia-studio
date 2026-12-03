// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createProject } from '@turbomedia/core';
import { HINOIA_LOGO_DATA_URI, PLAYER_CSS, readDatasetOptions, resolveTheme, TurboMediaPlayer, type PlayerOptions } from '../src';

/** `matchMedia` factice : préférence « clair » du système pilotable, avec notification des écouteurs. */
function installSystemScheme(prefersLight: boolean) {
  const listeners = new Set<() => void>();
  const query = {
    matches: prefersLight,
    addEventListener: (_: string, cb: () => void) => listeners.add(cb),
    removeEventListener: (_: string, cb: () => void) => listeners.delete(cb),
  };
  vi.stubGlobal('matchMedia', () => query);
  return {
    set(light: boolean) {
      query.matches = light;
      listeners.forEach((cb) => cb());
    },
    listenerCount: () => listeners.size,
  };
}

function mount(options: PlayerOptions = {}) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const project = createProject({ title: 'Thème', width: 800, height: 600 });
  return new TurboMediaPlayer(host, project, { startOverlay: false, ...options });
}

const themeButton = (player: TurboMediaPlayer) =>
  [...player.root.querySelectorAll<HTMLButtonElement>('.tm-controls button')].find((b) => b.textContent === '☀' || b.textContent === '☾')!;

beforeEach(() => {
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('resolveTheme', () => {
  it('auto suit la préférence du système ; dark/light sont fixes', () => {
    expect(resolveTheme('auto', true)).toBe('light');
    expect(resolveTheme('auto', false)).toBe('dark');
    expect(resolveTheme('dark', true)).toBe('dark');
    expect(resolveTheme('light', false)).toBe('light');
  });
});

describe('TurboMediaPlayer — thème clair/sombre', () => {
  it('sombre par défaut (comme avant : intégrations existantes inchangées)', () => {
    const player = mount();
    expect(player.theme).toBe('dark');
    expect(player.root.classList.contains('tm-player--light')).toBe(false);
    expect(player.root.dataset['theme']).toBe('dark');
  });

  it('option light, puis setTheme pour revenir en sombre', () => {
    const player = mount({ theme: 'light' });
    expect(player.root.classList.contains('tm-player--light')).toBe(true);
    player.setTheme('dark');
    expect(player.root.classList.contains('tm-player--light')).toBe(false);
  });

  it('le bouton ☀/☾ des contrôles bascule le thème et met à jour son libellé', () => {
    const player = mount();
    const button = themeButton(player);
    expect(button.textContent).toBe('☀');
    expect(button.title).toBe('Passer en thème clair');
    button.click();
    expect(player.resolvedTheme).toBe('light');
    expect(button.textContent).toBe('☾');
    expect(button.title).toBe('Passer en thème sombre');
    button.click();
    expect(player.resolvedTheme).toBe('dark');
  });

  it('auto suit le système en direct, et cesse d’écouter une fois le player détruit', () => {
    const scheme = installSystemScheme(true);
    const player = mount({ theme: 'auto' });
    expect(player.resolvedTheme).toBe('light');
    scheme.set(false);
    expect(player.root.classList.contains('tm-player--light')).toBe(false);
    scheme.set(true);
    expect(player.root.classList.contains('tm-player--light')).toBe(true);
    player.destroy();
    expect(scheme.listenerCount()).toBe(0);
  });

  it('un thème fixe ignore les changements du système', () => {
    const scheme = installSystemScheme(false);
    const player = mount({ theme: 'dark' });
    scheme.set(true);
    expect(player.resolvedTheme).toBe('dark');
    expect(player.root.classList.contains('tm-player--light')).toBe(false);
  });
});

describe('TurboMediaPlayer — logo HINOIA', () => {
  it('présent dans la barre de contrôles et sur l’écran de lancement', () => {
    const player = mount({ startOverlay: true });
    expect(player.root.querySelector('.tm-controls .tm-brand')?.getAttribute('aria-label')).toBe('HINOIA');
    expect(player.root.querySelector('.tm-start .tm-brand')).not.toBeNull();
  });

  it('masque CSS embarqué (player autonome) et léger, teinté par currentColor (inversé avec le thème)', () => {
    expect(HINOIA_LOGO_DATA_URI.startsWith('data:image/png;base64,')).toBe(true);
    expect(HINOIA_LOGO_DATA_URI.length).toBeLessThan(4096);
    expect(PLAYER_CSS).toContain(`mask:url(${HINOIA_LOGO_DATA_URI})`);
    expect(PLAYER_CSS).toMatch(/\.tm-brand\{[^}]*background:currentColor/);
  });
});

describe('readDatasetOptions — data-theme', () => {
  it('lit un thème valide, ignore une valeur inconnue', () => {
    const el = document.createElement('div');
    el.dataset['theme'] = 'auto';
    expect(readDatasetOptions(el).theme).toBe('auto');
    el.dataset['theme'] = 'violet';
    expect(readDatasetOptions(el).theme).toBeUndefined();
  });
});
