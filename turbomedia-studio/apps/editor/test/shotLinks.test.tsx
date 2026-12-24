// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addLayer, createProject, createTextLayer, splitShotAt, type Sequence } from '@turbomedia/core';
import { ShotInspector, ShotLinksSection } from '../src/editor/ShotInspector';
import { SessionProvider, selectSequence, type EditorSession } from '../src/state/context';
import { createTestSession } from './testSession';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Séquence de 10 s, plans [0, 4000[ et [4000, 10000[ ; calques « Décor » [0, 3000[ et « Héros » [5000, 9000[. */
describe('liens timeline ↔ découpage dans l’inspecteur', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let session: EditorSession;
  let decorId: string;
  let heroId: string;
  const sequence = (): Sequence => selectSequence(session.store.getState());

  beforeEach(() => {
    const project = createProject({ title: 'Liens' });
    let seq = splitShotAt({ ...project.sequences[0]!, duration: 10_000 }, 4000).sequence;
    const decor = { ...createTextLayer(project.stage, { start: 0, end: 3000 }), name: 'Décor' };
    const hero = { ...createTextLayer(project.stage, { start: 5000, end: 9000 }), name: 'Héros' };
    seq = addLayer(addLayer(seq, decor), hero);
    project.sequences[0] = seq;
    decorId = decor.id;
    heroId = hero.id;
    session = createTestSession(project);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    session.clock.dispose();
  });

  const render = (node: ReactNode) => act(() => root.render(<SessionProvider session={session}>{node}</SessionProvider>));
  const button = (text: string) => [...container.querySelectorAll('button')].find((b) => b.textContent?.includes(text))!;

  it('« Lier les éléments présents » lie ce qui recouvre le plan, et seulement cela', () => {
    const shotId = sequence().shots[1]!.id;
    render(<ShotInspector shotId={shotId} />);
    act(() => button('Lier les éléments présents').click());
    expect(sequence().layers.find((l) => l.id === heroId)!.shotIds).toEqual([shotId]);
    expect(sequence().layers.find((l) => l.id === decorId)!.shotIds).toBeUndefined();
  });

  it('la fiche du plan enregistre valeur de plan et statut ; « — » efface', () => {
    const shotId = sequence().shots[0]!.id;
    render(<ShotInspector shotId={shotId} />);
    const selects = [...container.querySelectorAll('select')];
    const framing = selects.find((s) => [...s.options].some((o) => o.value === 'close-up'))!;
    act(() => {
      framing.value = 'close-up';
      framing.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(sequence().shots[0]!.framing).toBe('close-up');
    act(() => {
      framing.value = '';
      framing.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect('framing' in sequence().shots[0]!).toBe(false);
  });

  it('section « Découpage » d’un calque : cocher un plan l’y lie', () => {
    render(<ShotLinksSection target={{ kind: 'layer', id: decorId }} />);
    const boxes = container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    expect(boxes).toHaveLength(2);
    act(() => boxes[1]!.click());
    expect(sequence().layers.find((l) => l.id === decorId)!.shotIds).toEqual([sequence().shots[1]!.id]);
  });
});
