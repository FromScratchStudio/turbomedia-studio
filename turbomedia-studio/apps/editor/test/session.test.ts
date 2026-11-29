import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installFakeIndexedDb } from './helpers/fakeIndexedDb';
import type { ProjectRef } from '../src/storage/types';

const ref: ProjectRef = { id: 'p1', title: 'Test', location: 'Cet appareil', updatedAt: '2026-01-01T00:00:00.000Z' };

/** Reprise de session (voir `storage/session.ts`), utilisée par `App.tsx` pour rouvrir automatiquement
 *  le dernier projet si l'application est relancée (onglet déchargé, app relancée sur iPad…). */
describe('session (reprise de la dernière session)', () => {
  let uninstall: () => void;

  beforeEach(() => {
    uninstall = installFakeIndexedDb();
    vi.resetModules();
  });

  afterEach(() => uninstall());

  it('ne renvoie rien tant qu’aucune session n’a été mémorisée', async () => {
    const { getLastSession } = await import('../src/storage/session');
    expect(await getLastSession()).toBeNull();
  });

  it('mémorise puis retrouve la dernière session', async () => {
    const { getLastSession, rememberSession } = await import('../src/storage/session');
    await rememberSession('indexeddb', ref);
    expect(await getLastSession()).toEqual({ mode: 'indexeddb', ref });
  });

  it('oublie la session (retour explicite à l’accueil)', async () => {
    const { forgetSession, getLastSession, rememberSession } = await import('../src/storage/session');
    await rememberSession('browser', ref);
    await forgetSession();
    expect(await getLastSession()).toBeNull();
  });

  it('la dernière mémorisation remplace la précédente', async () => {
    const { getLastSession, rememberSession } = await import('../src/storage/session');
    const ref2: ProjectRef = { ...ref, id: 'p2' };
    await rememberSession('server', ref);
    await rememberSession('indexeddb', ref2);
    expect(await getLastSession()).toEqual({ mode: 'indexeddb', ref: ref2 });
  });
});
