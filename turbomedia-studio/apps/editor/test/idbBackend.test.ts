import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createProject } from '@turbomedia/core';
import { installFakeIndexedDb } from './helpers/fakeIndexedDb';

/**
 * `idb.ts` garde une connexion IndexedDB en cache au niveau du module (`dbPromise`) : chaque test
 * réinitialise les modules et réimporte dynamiquement pour repartir d'une base vide et isolée,
 * en plus d'un faux `indexedDB` frais (voir `helpers/fakeIndexedDb.ts`).
 */
describe('IndexedDbBackend', () => {
  let uninstall: () => void;

  beforeEach(() => {
    uninstall = installFakeIndexedDb();
    vi.resetModules();
  });

  afterEach(() => uninstall());

  it('détecte la disponibilité du mode (indexedDB présent)', async () => {
    const { isIndexedDbModeSupported } = await import('../src/storage/idbBackend');
    expect(isIndexedDbModeSupported()).toBe(true);
  });

  it('crée un projet, le liste, puis le rouvre avec son contenu', async () => {
    const { IndexedDbBackend } = await import('../src/storage/idbBackend');
    const backend = new IndexedDbBackend();
    const project = createProject({ title: 'Mon projet' });

    const ref = await backend.createProject({ kind: 'none' }, project);
    expect(ref.title).toBe('Mon projet');
    expect(ref.location).toContain('IndexedDB');

    const list = await backend.listProjects();
    expect(list.map((r) => r.id)).toEqual([ref.id]);

    const opened = await backend.openProject(ref);
    expect(opened.project.title).toBe('Mon projet');
    expect(opened.ref.id).toBe(ref.id);
  });

  it('fournit la couverture du projet pour la vignette de l’accueil', async () => {
    const { IndexedDbBackend } = await import('../src/storage/idbBackend');
    const { serializeProject } = await import('../src/storage/types');
    const { addAsset, setProjectCover, defaultCover, PROJECT_FILE } = await import('@turbomedia/core');
    const backend = new IndexedDbBackend();
    const ref = await backend.createProject({ kind: 'none' }, createProject({ title: 'Couv' }));
    expect(await backend.loadCover(ref)).toBeUndefined(); // pas de couverture

    const opened = await backend.openProject(ref);
    await opened.files.writeBlob('assets/c.png', new Blob(['COVER']));
    let project = addAsset(opened.project, { id: 'c', type: 'image', name: 'c', src: 'assets/c.png' });
    project = setProjectCover(project, defaultCover('c'));
    await opened.files.writeText(PROJECT_FILE, serializeProject(project));

    const blob = await backend.loadCover(ref);
    expect(await blob?.text()).toBe('COVER');

    await opened.files.deleteBlob('assets/c.png'); // fichier manquant : pas d'erreur, juste pas de vignette
    expect(await backend.loadCover(ref)).toBeUndefined();
  });

  it('lit et écrit des fichiers quelconques (assets) à travers `ProjectFiles`', async () => {
    const { IndexedDbBackend } = await import('../src/storage/idbBackend');
    const backend = new IndexedDbBackend();
    const ref = await backend.createProject({ kind: 'none' }, createProject({ title: 'Avec asset' }));
    const opened = await backend.openProject(ref);

    await opened.files.writeBlob('assets/a1.png', new Blob(['PNGDATA']));
    const blob = await opened.files.readBlob('assets/a1.png');
    expect(await blob.text()).toBe('PNGDATA');

    await opened.files.deleteBlob('assets/a1.png');
    await expect(opened.files.readBlob('assets/a1.png')).rejects.toThrow();
  });

  it('écrire met à jour le titre et la date dans le registre (comme le mode navigateur)', async () => {
    const { IndexedDbBackend } = await import('../src/storage/idbBackend');
    const { serializeProject } = await import('../src/storage/types');
    const backend = new IndexedDbBackend();
    const project = createProject({ title: 'Avant' });
    const ref = await backend.createProject({ kind: 'none' }, project);
    const opened = await backend.openProject(ref);

    await opened.files.writeText('project.turbomedia.json', serializeProject({ ...project, title: 'Après' }));

    const list = await backend.listProjects();
    expect(list[0]!.title).toBe('Après');
  });

  it('retire un projet et tous ses fichiers, sans toucher aux autres projets', async () => {
    const { IndexedDbBackend } = await import('../src/storage/idbBackend');
    const { idbFileStore } = await import('../src/storage/idb');
    const backend = new IndexedDbBackend();
    const a = await backend.createProject({ kind: 'none' }, createProject({ title: 'A' }));
    const b = await backend.createProject({ kind: 'none' }, createProject({ title: 'B' }));
    const openedA = await backend.openProject(a);
    await openedA.files.writeBlob('assets/x.png', new Blob(['x']));

    await backend.forgetProject(a);

    expect((await backend.listProjects()).map((r) => r.id)).toEqual([b.id]);
    await expect(backend.openProject(a)).rejects.toThrow();
    // le fichier du projet A ne reste pas orphelin dans le magasin de fichiers.
    expect(await idbFileStore.get(`${a.id}/assets/x.png`)).toBeUndefined();

    const openedB = await backend.openProject(b);
    expect(openedB.project.title).toBe('B');
  });

  it('refuse l’import : pas de dossier existant dans ce mode', async () => {
    const { IndexedDbBackend } = await import('../src/storage/idbBackend');
    const backend = new IndexedDbBackend();
    await expect(backend.importProject()).rejects.toThrow();
  });
});
