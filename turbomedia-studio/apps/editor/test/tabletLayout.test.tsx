// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createProject } from '@turbomedia/core';
import {
  DEFAULT_DISPLAY,
  DISPLAY_STORAGE_KEY,
  displayState,
  parseDisplaySettings,
  refreshDisplayEnvironment,
  resetDisplayForTests,
  resolveDensity,
  resolveLayout,
  setDisplaySettings,
} from '../src/components/display';
import { EditorScreen, tabletColumns, togglePanel } from '../src/editor/EditorScreen';
import { TopBar } from '../src/editor/TopBar';
import { SessionProvider } from '../src/state/context';
import { createTestSession, fakeFiles } from './testSession';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function setViewport(width: number, coarse: boolean) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
  window.matchMedia = ((query: string) => ({
    matches: query.includes('coarse') ? coarse : false,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
}

beforeEach(() => {
  localStorage.clear();
  resetDisplayForTests();
  setViewport(1440, false);
});
afterEach(() => {
  resetDisplayForTests();
  document.body.innerHTML = '';
  delete document.documentElement.dataset['density'];
});

describe('Réglages d’affichage', () => {
  it('auto : tablette sur écran étroit ou tactile (iPad, y compris iPad Pro en paysage), ordinateur sinon', () => {
    expect(resolveLayout('auto', { width: 1440, coarse: false })).toBe('desktop');
    expect(resolveLayout('auto', { width: 1024, coarse: false })).toBe('tablet'); // fenêtre étroite
    expect(resolveLayout('auto', { width: 820, coarse: true })).toBe('tablet'); // iPad Air portrait
    expect(resolveLayout('auto', { width: 1366, coarse: true })).toBe('tablet'); // iPad Pro 12,9″ paysage
    expect(resolveLayout('auto', { width: 1920, coarse: true })).toBe('desktop'); // grand écran tactile
    expect(resolveLayout('desktop', { width: 800, coarse: true })).toBe('desktop'); // choix explicite respecté
    expect(resolveLayout('tablet', { width: 1920, coarse: false })).toBe('tablet');
  });

  it('taille des commandes : agrandie au doigt en auto, sinon selon le choix', () => {
    expect(resolveDensity('auto', { width: 1024, coarse: true })).toBe('comfortable');
    expect(resolveDensity('auto', { width: 1024, coarse: false })).toBe('compact');
    expect(resolveDensity('comfortable', { width: 1440, coarse: false })).toBe('comfortable');
  });

  it('lecture tolérante du réglage mémorisé', () => {
    expect(parseDisplaySettings(null)).toEqual(DEFAULT_DISPLAY);
    expect(parseDisplaySettings('pas du json')).toEqual(DEFAULT_DISPLAY);
    expect(parseDisplaySettings('{"layout":"tablet","density":"géante"}')).toEqual({ layout: 'tablet', density: 'auto' });
  });

  it('mémorisé sur l’appareil, appliqué au document (`data-density`) et suivi au redimensionnement', () => {
    setViewport(1024, true);
    expect(displayState()).toMatchObject({ layout: 'tablet', density: 'comfortable' });
    expect(document.documentElement.dataset['density']).toBe('comfortable');
    setDisplaySettings({ layout: 'desktop', density: 'compact' });
    expect(JSON.parse(localStorage.getItem(DISPLAY_STORAGE_KEY)!)).toEqual({ layout: 'desktop', density: 'compact' });
    expect(displayState()).toMatchObject({ layout: 'desktop', density: 'compact' });
    expect(document.documentElement.dataset['density']).toBe('compact');
    setDisplaySettings({ layout: 'auto' });
    setViewport(1600, false);
    refreshDisplayEnvironment();
    expect(displayState().layout).toBe('desktop');
    resetDisplayForTests();
    expect(displayState().settings).toEqual({ layout: 'auto', density: 'compact' }); // relu depuis le stockage
  });
});

describe('Disposition tablette', () => {
  it('la scène prend toute la largeur ; chaque panneau ouvert ajoute sa colonne', () => {
    expect(tabletColumns({ assets: false, inspector: false })).toBe('minmax(0, 1fr)');
    expect(tabletColumns({ assets: true, inspector: true })).toBe('minmax(220px, 280px) minmax(0, 1fr) minmax(260px, 320px)');
  });

  it('écran étroit (portrait) : ouvrir un panneau ferme l’autre ; large : les deux tiennent', () => {
    expect(togglePanel({ assets: false, inspector: true }, 'assets', 820)).toEqual({ assets: true, inspector: false });
    expect(togglePanel({ assets: false, inspector: true }, 'assets', 1180)).toEqual({ assets: true, inspector: true });
    expect(togglePanel({ assets: true, inspector: true }, 'inspector', 820)).toEqual({ assets: true, inspector: false }); // fermer ne touche pas à l'autre
  });
});

describe('TopBar en tablette', () => {
  let root: Root;
  function render(layout: 'desktop' | 'tablet', onTogglePanel = vi.fn(), handlers: Partial<Record<'onMixer' | 'onExport', () => void>> = {}) {
    const host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    const session = createTestSession(createProject({ title: 'Tablette' }));
    act(() =>
      root.render(
        <SessionProvider session={session}>
          <TopBar
            onClose={() => undefined}
            onPreview={() => undefined}
            onExport={handlers.onExport ?? (() => undefined)}
            onMixer={handlers.onMixer ?? (() => undefined)}
            onSampler={() => undefined}
            layout={layout}
            panels={{ assets: false, inspector: true }}
            onTogglePanel={onTogglePanel}
          />
        </SessionProvider>,
      ),
    );
    return host;
  }
  afterEach(() => act(() => root.unmount()));
  const button = (host: HTMLElement, text: string) => [...host.querySelectorAll('button')].find((b) => b.textContent?.includes(text));

  it('l’essentiel reste dans la barre (panneaux, aperçu, export) ; le reste passe dans le menu « ⋯ »', () => {
    const onToggle = vi.fn();
    const onMixer = vi.fn();
    const onExport = vi.fn();
    const host = render('tablet', onToggle, { onMixer, onExport });
    expect(host.querySelector('.topbar--tablet')).not.toBeNull();
    const props = button(host, 'Propriétés')!;
    expect(props.getAttribute('aria-pressed')).toBe('true');
    expect(button(host, 'Ressources')!.getAttribute('aria-pressed')).toBe('false');
    act(() => button(host, 'Ressources')!.click());
    expect(onToggle).toHaveBeenCalledWith('assets');
    act(() => button(host, 'Exporter')!.click());
    expect(onExport).toHaveBeenCalled();
    expect(button(host, 'Mixeur')).toBeUndefined(); // pas dans la barre…
    act(() => button(host, '⋯')!.click());
    act(() => button(host, 'Mixeur')!.click()); // …mais dans le menu, qui se referme
    expect(onMixer).toHaveBeenCalled();
    expect(button(host, 'Mixeur')).toBeUndefined();
  });

  it('le menu se ferme en touchant ailleurs (pas au survol) et propose les réglages d’affichage', () => {
    const host = render('tablet');
    act(() => button(host, '⋯')!.click());
    expect(host.querySelector('.display-settings')).not.toBeNull();
    act(() => button(host, 'Ordinateur')!.click());
    expect(displayState().settings.layout).toBe('desktop');
    act(() => document.body.dispatchEvent(new Event('pointerdown', { bubbles: true })));
    expect(host.querySelector('.popover')).toBeNull();
  });

  it('disposition ordinateur : barre complète, avec le bouton « Affichage » pour passer en tablette', () => {
    const host = render('desktop');
    expect(host.querySelector('.topbar--tablet')).toBeNull();
    expect(button(host, 'Mixeur')).toBeDefined();
    act(() => host.querySelector<HTMLButtonElement>('button[title^="Affichage"]')!.click());
    act(() => button(host, 'Tablette')!.click());
    expect(displayState().settings.layout).toBe('tablet');
  });
});

describe('EditorScreen en tablette', () => {
  it('scène + propriétés au départ ; ressources à la demande ; timeline repliable', () => {
    setViewport(1024, true); // iPad en paysage : disposition tablette automatique
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    const project = createProject({ title: 'iPad' });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const opened = { ref: { id: 'p', title: project.title, location: 'mémoire', updatedAt: project.updatedAt }, files: fakeFiles(), project };
    act(() => root.render(<EditorScreen opened={opened} mode="browser" onClose={() => undefined} />));
    const editor = host.querySelector<HTMLElement>('.editor')!;
    expect(editor.classList.contains('editor--tablet')).toBe(true);
    expect(host.querySelector('.inspector')).not.toBeNull();
    expect(host.querySelector('.assets')).toBeNull();
    const main = host.querySelector<HTMLElement>('.editor__main')!;
    expect(main.style.gridTemplateColumns).toBe('minmax(0, 1fr) minmax(260px, 320px)');

    const click = (text: string) => act(() => [...host.querySelectorAll('button')].find((b) => b.textContent?.includes(text))!.click());
    click('Ressources');
    expect(host.querySelector('.assets')).not.toBeNull();
    expect(host.querySelector('.inspector')).not.toBeNull(); // 1024 px : les deux tiennent
    click('Propriétés');
    expect(host.querySelector('.inspector')).toBeNull(); // panneau fermé : la scène récupère la place
    expect(main.style.gridTemplateColumns).toBe('minmax(220px, 280px) minmax(0, 1fr)');
    click('Propriétés');
    click('Masquer la timeline');
    expect(editor.classList.contains('editor--timeline-closed')).toBe(true);
    expect(editor.style.gridTemplateRows).toMatch(/ 0px$/);
    click('Afficher la timeline');
    expect(editor.classList.contains('editor--timeline-closed')).toBe(false);

    act(() => setDisplaySettings({ layout: 'desktop' })); // bascule à chaud : retour aux trois colonnes
    expect(editor.classList.contains('editor--tablet')).toBe(false);
    expect(host.querySelector('.assets')).not.toBeNull();
    expect(host.querySelector('.inspector')).not.toBeNull();
    act(() => root.unmount());
    vi.unstubAllGlobals();
  });
});
