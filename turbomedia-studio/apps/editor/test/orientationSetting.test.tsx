// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import { createProject } from '@turbomedia/core';
import { PlayerFeatureToggles } from '../src/editor/Inspector';
import { SessionProvider } from '../src/state/context';
import { createTestSession } from './testSession';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('Réglage « Orientation de lecture par défaut » (fonctions du lecteur)', () => {
  it('modifie le projet (annulable) et explique l’effet de chaque choix', () => {
    const session = createTestSession(createProject({ title: 'Orientation' }));
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    act(() =>
      root.render(
        <SessionProvider session={session}>
          <PlayerFeatureToggles />
        </SessionProvider>,
      ),
    );
    const select = [...host.querySelectorAll('select')].find((s) => s.closest('.field')?.textContent?.includes('Orientation de lecture'))!;
    expect(select.value).toBe('auto');
    expect(host.textContent).toContain('comme l’appareil est tenu');

    const choose = (value: string) =>
      act(() => {
        select.value = value;
        select.dispatchEvent(new Event('change', { bubbles: true }));
      });
    choose('landscape');
    expect(session.store.getState().project.orientation).toBe('landscape');
    expect(host.textContent).toContain('tenu en portrait, l’histoire pivote');
    choose('portrait');
    expect(session.store.getState().project.orientation).toBe('portrait');
    choose('auto');
    expect('orientation' in session.store.getState().project).toBe(false);
    act(() => session.store.undo());
    expect(session.store.getState().project.orientation).toBe('portrait');
    act(() => root.unmount());
  });
});
