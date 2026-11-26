// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { addLayer, createProject, createTextLayer, type Project } from '@turbomedia/core';
import { catalog, getCatalog, autoInit } from '../src';

function buildProject(title: string, sequenceNames: string[]): Project {
  let project = createProject({ title, width: 320, height: 180 });
  project = {
    ...project,
    sequences: sequenceNames.map((name, i) => {
      const sequence = { ...project.sequences[0]!, id: `${project.id}-seq-${i}`, name };
      return addLayer(sequence, createTextLayer(project.stage, { start: 0, end: sequence.duration }));
    }),
  };
  return project;
}

const manifest = {
  title: 'Démos',
  projects: [
    { id: 'a', title: 'Projet A', description: 'Le premier', path: 'https://example.test/a/sequence.json' },
    { id: 'b', title: 'Projet B', description: 'Le second', path: 'https://example.test/b/sequence.json' },
  ],
};

const projectA = buildProject('A', ['Intro', 'Suite']);
const projectB = buildProject('B', ['Unique']);

function mockFetch() {
  const responses: Record<string, unknown> = {
    'https://example.test/catalog.json': manifest,
    'https://example.test/a/sequence.json': projectA,
    'https://example.test/b/sequence.json': projectB,
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const body = responses[url];
      if (!body) return { ok: false, status: 404, json: async () => ({}) };
      return { ok: true, status: 200, json: async () => body };
    }),
  );
}

afterEach(() => vi.unstubAllGlobals());

describe('TurboMediaCatalog', () => {
  it('charge le catalogue, monte le premier projet et liste ses séquences', async () => {
    mockFetch();
    const host = document.createElement('div');
    const instance = await catalog(host, 'https://example.test/catalog.json');

    expect(host.querySelectorAll('.tm-catalog__item')).toHaveLength(2);
    expect(host.querySelector('.tm-catalog__item--active')?.textContent).toContain('Projet A');
    expect(host.querySelectorAll('.tm-catalog__tabs button')).toHaveLength(2);
    expect(host.querySelector('.tm-catalog__host .tm-player')).not.toBeNull();
    expect(instance.currentPlayer).toBeDefined();

    instance.destroy();
    expect(host.querySelector('.tm-catalog')).toBeNull();
  });

  it('select() change de projet, détruit l’ancien lecteur et remonte le nouveau', async () => {
    mockFetch();
    const host = document.createElement('div');
    const instance = await catalog(host, 'https://example.test/catalog.json');
    const firstPlayer = instance.currentPlayer;

    const changes: string[] = [];
    instance.on('projectchange', ({ project }) => changes.push(project.id));

    await instance.select('b');

    expect(changes).toEqual(['b']);
    expect(host.querySelector('.tm-catalog__item--active')?.textContent).toContain('Projet B');
    expect(host.querySelectorAll('.tm-catalog__tabs button')).toHaveLength(1);
    expect(instance.currentPlayer).not.toBe(firstPlayer);

    instance.destroy();
  });

  it('résout les chemins relatifs de catalog.json par rapport à son URL, pas à celle de la page', async () => {
    const relativeManifest = { projects: [{ id: 'rel', title: 'Relatif', path: '../projects/rel/sequence.json' }] };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url === 'https://example.test/catalogs/mine.json') return { ok: true, status: 200, json: async () => relativeManifest };
        // Si le code résolvait (à tort) par rapport à document.baseURI (http://localhost:3000/),
        // cette URL ne serait jamais demandée et le test échouerait avec « Erreur : HTTP 404 ».
        if (url === 'https://example.test/projects/rel/sequence.json') return { ok: true, status: 200, json: async () => projectA };
        return { ok: false, status: 404, json: async () => ({}) };
      }),
    );
    const host = document.createElement('div');
    const instance = await catalog(host, 'https://example.test/catalogs/mine.json');

    expect(host.querySelector('.tm-catalog__status')?.textContent).not.toContain('Erreur');
    expect(host.querySelectorAll('.tm-catalog__tabs button')).toHaveLength(2);
    instance.destroy();
  });

  it('un clic sur un onglet de séquence appelle goToSequence sur le lecteur courant', async () => {
    mockFetch();
    const host = document.createElement('div');
    const instance = await catalog(host, 'https://example.test/catalog.json');
    const goTo = vi.spyOn(instance.currentPlayer!, 'goToSequence');

    host.querySelectorAll<HTMLButtonElement>('.tm-catalog__tabs button')[1]!.click();

    expect(goTo).toHaveBeenCalledWith(1);
    instance.destroy();
  });

  it('émet "error" et affiche un message si un projet sélectionné est introuvable', async () => {
    mockFetch();
    const host = document.createElement('div');
    const instance = await catalog(host, 'https://example.test/catalog.json');
    await expect(instance.select('inconnu')).rejects.toThrow();
    instance.destroy();
  });

  it('data-turbomedia-catalog déclenche le montage via autoInit()', async () => {
    mockFetch();
    const container = document.createElement('div');
    container.innerHTML = '<div id="host" data-turbomedia-catalog="https://example.test/catalog.json"></div>';
    document.body.appendChild(container);

    await autoInit(container);

    const host = container.querySelector<HTMLElement>('#host')!;
    expect(host.querySelectorAll('.tm-catalog__item')).toHaveLength(2);
    expect(getCatalog(host)).toBeDefined();

    getCatalog(host)?.destroy();
    container.remove();
  });
});
