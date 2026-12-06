// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { createProject } from '@turbomedia/core';
import { SamplerDialog } from '../src/editor/SamplerDialog';
import { createActions } from '../src/state/actions';
import { AssetUrlCache } from '../src/state/assetUrls';
import { PlaybackClock } from '../src/state/clock';
import { SessionProvider, type EditorSession } from '../src/state/context';
import { ClipEditStore } from '../src/state/clipEdit';
import { RigToolStore } from '../src/state/rigTool';
import { WarpToolStore } from '../src/state/warpTool';
import { EditorStore } from '../src/state/store';
import { ThumbnailCache } from '../src/state/thumbnails';
import type { ProjectFiles } from '../src/storage/types';

/** Fichiers en mémoire : suffisant pour monter une session complète sans disque ni serveur. */
function fakeFiles(): ProjectFiles {
  const blobs = new Map<string, Blob>();
  return {
    readText: () => Promise.reject(new Error('non utilisé dans ce test')),
    writeText: () => Promise.resolve(),
    readBlob: (path) => {
      const blob = blobs.get(path);
      return blob ? Promise.resolve(blob) : Promise.reject(new Error(`introuvable : ${path}`));
    },
    writeBlob: (path, data) => {
      blobs.set(path, data);
      return Promise.resolve();
    },
    deleteBlob: (path) => {
      blobs.delete(path);
      return Promise.resolve();
    },
    fileUrl: () => Promise.resolve('blob:fake'),
    listFiles: () => Promise.resolve([]),
    dispose: () => undefined,
  };
}

function buildSession(): EditorSession {
  const project = createProject({ title: 'Test sampleur' });
  const store = new EditorStore(project);
  const clock = new PlaybackClock();
  const files = fakeFiles();
  return {
    ref: { id: 'p1', title: project.title, location: 'mémoire', updatedAt: project.updatedAt },
    mode: 'browser',
    files,
    store,
    clock,
    assetUrls: new AssetUrlCache(files),
    thumbnails: new ThumbnailCache(),
    actions: createActions(store, clock),
    warp: new WarpToolStore(),
    rig: new RigToolStore(),
    clipEdit: new ClipEditStore(),
    saveNow: () => Promise.resolve(),
  };
}

describe('SamplerDialog (montage réel)', () => {
  let container: HTMLDivElement | null = null;
  let root: ReturnType<typeof createRoot> | null = null;

  afterEach(() => {
    if (root) act(() => root!.unmount());
    container?.remove();
    container = null;
    root = null;
  });

  it("se monte sans lever d'exception et affiche la grille de 16 pads", () => {
    const session = buildSession();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    expect(() => {
      act(() => {
        root!.render(
          <SessionProvider session={session}>
            <SamplerDialog onClose={() => undefined} />
          </SessionProvider>,
        );
      });
    }).not.toThrow();

    expect(container.querySelector('.sampler__grid')).not.toBeNull();
    expect(container.querySelectorAll('.sampler__row')).toHaveLength(16);
    expect(container.querySelectorAll('.sampler__step')).toHaveLength(16 * 16);

    session.clock.dispose();
  });

  it('basculer un pas, changer le BPM et vider le motif ne lève aucune exception', () => {
    const session = buildSession();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root!.render(
        <SessionProvider session={session}>
          <SamplerDialog onClose={() => undefined} />
        </SessionProvider>,
      );
    });

    const firstStep = container.querySelector<HTMLButtonElement>('.sampler__step')!;
    expect(() => act(() => firstStep.click())).not.toThrow();
    expect(firstStep.className).toContain('sampler__step--on');

    const bpmInput = container.querySelector<HTMLInputElement>('.sampler__transport input[type="text"]')!;
    expect(() =>
      act(() => {
        bpmInput.focus();
        bpmInput.value = '140';
        bpmInput.dispatchEvent(new Event('input', { bubbles: true }));
        bpmInput.blur();
      }),
    ).not.toThrow();

    const clearButton = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('Vider le motif'))!;
    expect(() => act(() => clearButton.click())).not.toThrow();
    expect(firstStep.className).not.toContain('sampler__step--on');

    session.clock.dispose();
  });

  it('« + Mesure »/« − » ajoute et retire 16 pas par pad, sans limite ni passage sous 1 mesure', () => {
    const session = buildSession();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root!.render(
        <SessionProvider session={session}>
          <SamplerDialog onClose={() => undefined} />
        </SessionProvider>,
      );
    });

    const buttons = () => Array.from(container!.querySelectorAll('button'));
    const addBarButton = buttons().find((b) => b.textContent?.includes('+ Mesure'))!;
    const removeBarButton = buttons().find((b) => b.textContent === '−')!;

    expect(container.querySelectorAll('.sampler__step')).toHaveLength(16 * 16);
    expect(removeBarButton.disabled).toBe(true); // une seule mesure : rien à retirer

    expect(() => act(() => addBarButton.click())).not.toThrow();
    expect(container.querySelectorAll('.sampler__step')).toHaveLength(16 * 32);
    expect(removeBarButton.disabled).toBe(false);

    expect(() => act(() => removeBarButton.click())).not.toThrow();
    expect(container.querySelectorAll('.sampler__step')).toHaveLength(16 * 16);

    session.clock.dispose();
  });

  it("l'éditeur de pas permet de régler note, octave et durée pour un pas précis", () => {
    const session = buildSession();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root!.render(
        <SessionProvider session={session}>
          <SamplerDialog onClose={() => undefined} />
        </SessionProvider>,
      );
    });

    expect(container.querySelector('.sampler__step-editor')).toBeNull();

    const firstStep = container.querySelector<HTMLButtonElement>('.sampler__step')!;
    act(() => firstStep.click());
    expect(firstStep.className).toContain('sampler__step--on');
    expect(firstStep.className).toContain('sampler__step--selected');

    const editor = container.querySelector<HTMLElement>('.sampler__step-editor')!;
    expect(editor).not.toBeNull();
    const selects = editor.querySelectorAll<HTMLSelectElement>('select');
    const [noteSelect, octaveSelect, durationSelect] = selects;
    expect(noteSelect).toBeDefined();
    expect(octaveSelect).toBeDefined();
    expect(durationSelect).toBeDefined();

    // Note → D, octave → 5, durée → 1/2 (8 pas) : le pas doit refléter exactement ces changements.
    expect(() =>
      act(() => {
        noteSelect!.value = 'D';
        noteSelect!.dispatchEvent(new Event('change', { bubbles: true }));
      }),
    ).not.toThrow();
    expect(() =>
      act(() => {
        octaveSelect!.value = '5';
        octaveSelect!.dispatchEvent(new Event('change', { bubbles: true }));
      }),
    ).not.toThrow();
    expect(() =>
      act(() => {
        durationSelect!.value = '8';
        durationSelect!.dispatchEvent(new Event('change', { bubbles: true }));
      }),
    ).not.toThrow();
    expect(firstStep.className).toContain('sampler__step--long'); // durée > 4 pas → indice visuel
    expect(firstStep.title).toBe('D5 · 1/2');

    const removeStepButton = Array.from(editor.querySelectorAll('button')).find((b) => b.textContent?.includes('Retirer ce pas'))!;
    expect(() => act(() => removeStepButton.click())).not.toThrow();
    expect(firstStep.className).not.toContain('sampler__step--on');
    expect(container.querySelector('.sampler__step-editor')).toBeNull();

    session.clock.dispose();
  });

  it('la vue MPC affiche 16 pads jouables au clic et au clavier sans lever d\'exception', () => {
    const session = buildSession();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root!.render(
        <SessionProvider session={session}>
          <SamplerDialog onClose={() => undefined} />
        </SessionProvider>,
      );
    });

    const mpcTab = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('MPC'))!;
    act(() => mpcTab.click());

    const pads = container.querySelectorAll<HTMLElement>('.mpc__pad');
    expect(pads).toHaveLength(16);

    // jsdom n'expose pas le constructeur PointerEvent : un Event générique du même type suffit,
    // le gestionnaire React ne lit aucune propriété spécifique à PointerEvent.
    expect(() => act(() => pads[0]!.dispatchEvent(new Event('pointerdown', { bubbles: true })))).not.toThrow();
    expect(() => act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: '2' })))).not.toThrow();

    session.clock.dispose();
  });

  it("la vue Slicer affiche l'état vide puis tente l'import d'un fichier sans planter (le décodage échoue proprement en jsdom, sans Web Audio)", async () => {
    const session = buildSession();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root!.render(
        <SessionProvider session={session}>
          <SamplerDialog onClose={() => undefined} />
        </SessionProvider>,
      );
    });

    const slicerTab = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('Slicer'))!;
    act(() => slicerTab.click());

    expect(container.querySelector('.slicer')).not.toBeNull();
    expect(container.querySelector('.slicer__waveform')).toBeNull(); // pas de source chargée : pas de forme d'onde

    const fileInput = container.querySelector<HTMLInputElement>('.slicer input[type="file"]')!;
    const file = new File([new Uint8Array([1, 2, 3, 4])], 'ambiance.wav', { type: 'audio/wav' });
    Object.defineProperty(fileInput, 'files', { value: [file], configurable: true });

    await act(async () => {
      fileInput.dispatchEvent(new Event('change', { bubbles: true }));
      await Promise.resolve(); // laisse la chaîne de promesses (file.arrayBuffer → decode) se dérouler
    });

    // Le décodage échoue (jsdom n'a pas de Web Audio) : géré par `notifyError`, pas par une exception
    // non rattrapée — toujours pas de forme d'onde affichée, le dialogue reste utilisable.
    expect(container.querySelector('.slicer__waveform')).toBeNull();

    session.clock.dispose();
  });
});
