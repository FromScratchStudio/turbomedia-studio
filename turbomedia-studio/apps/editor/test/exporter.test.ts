import { describe, expect, it } from 'vitest';
import { createProject, createTextLayer, defaultCover, type Asset, type Project } from '@turbomedia/core';
import { exportProject } from '../src/services/exporter';
import type { ProjectFiles } from '../src/storage/types';

/** `ProjectFiles` en mémoire, suffisant pour exercer l'export sans backend réel. */
function memoryFiles(seed: Record<string, string> = {}): ProjectFiles & { written: Record<string, string> } {
  const written: Record<string, string> = { ...seed };
  return {
    written,
    async readText(path) {
      return written[path] ?? '';
    },
    async writeText(path, text) {
      written[path] = text;
    },
    async readBlob(path) {
      if (!(path in written)) throw new Error(`absent : ${path}`);
      return new Blob([written[path]!]);
    },
    async writeBlob(path, data) {
      written[path] = await data.text();
    },
    async deleteBlob(path) {
      delete written[path];
    },
    async fileUrl(path) {
      return path;
    },
    async listFiles() {
      return Object.keys(written);
    },
    dispose() {},
  };
}

function buildProject(): Project {
  const project = createProject({ title: 'Démo couverture' });
  const asset: Asset = { id: 'cov', type: 'image', name: 'Couverture', src: 'assets/cov.png' };
  project.assets.push(asset);
  project.cover = { ...defaultCover('cov'), useAsIntro: true };
  return project;
}

describe('exportProject — couverture', () => {
  it('exporte l\'asset de couverture même s\'il n\'est utilisé par aucun calque', async () => {
    const project = buildProject();
    const files = memoryFiles({ 'assets/cov.png': 'PNGDATA' });
    const result = await exportProject(project, files, { mode: 'step', controls: true, startOverlay: true });
    expect(result.missing).toEqual([]);
    expect(files.written['export/assets/cov.png']).toBe('PNGDATA');
  });

  it('insère les balises og:image/twitter:image/icon vers la couverture dans la page exportée', async () => {
    const project = buildProject();
    const files = memoryFiles({ 'assets/cov.png': 'PNGDATA' });
    await exportProject(project, files, { mode: 'step', controls: true, startOverlay: true });
    const html = files.written['export/index.html']!;
    expect(html).toContain('<meta property="og:image" content="assets/cov.png">');
    expect(html).toContain('<meta name="twitter:image" content="assets/cov.png">');
    expect(html).toContain('<link rel="icon" href="assets/cov.png">');
  });

  it('n\'ajoute aucune balise de couverture si le projet n\'en a pas', async () => {
    const project = createProject({ title: 'Sans couverture' });
    const layer = createTextLayer(project.stage, { start: 0, end: 1000 });
    project.sequences[0]!.layers.push(layer);
    const files = memoryFiles();
    await exportProject(project, files, { mode: 'step', controls: true, startOverlay: true });
    const html = files.written['export/index.html']!;
    expect(html).not.toContain('og:image');
  });
});

describe('exportProject — polices BD', () => {
  function projectWithFont(fontFamily: string): Project {
    const project = createProject({ title: 'Polices' });
    const layer = createTextLayer(project.stage, { start: 0, end: 1000 });
    project.sequences[0]!.layers.push({ ...layer, text: { ...layer.text!, fontFamily } });
    return project;
  }
  const exportedFonts = async (project: Project) => {
    const files = memoryFiles();
    await exportProject(project, files, { mode: 'step', controls: true, startOverlay: true });
    return (JSON.parse(files.written['export/sequence.json']!) as Project).customFonts;
  };

  it('intègre au projet exporté les seules polices du catalogue utilisées, en data:', async () => {
    const fonts = await exportedFonts(projectWithFont("'Bangers', Impact, sans-serif"));
    expect(fonts.map((f) => f.fontFamily)).toEqual(['Bangers']);
    expect(fonts[0]!.src.startsWith('data:font/woff2;base64,')).toBe(true);
  });

  it('aucune police intégrée si les textes n’utilisent que des polices système', async () => {
    expect(await exportedFonts(projectWithFont('Arial, sans-serif'))).toEqual([]);
  });

  it('une police importée du même nom par l’utilisateur prime : pas de doublon', async () => {
    const project = projectWithFont("'Bangers', Impact");
    project.customFonts.push({ id: 'f1', name: 'Ma Bangers', fontFamily: 'Bangers', src: 'fonts/bangers.woff2' });
    const files = memoryFiles({ 'fonts/bangers.woff2': 'FONT' });
    await exportProject(project, files, { mode: 'step', controls: true, startOverlay: true });
    const fonts = (JSON.parse(files.written['export/sequence.json']!) as Project).customFonts;
    expect(fonts.map((f) => f.id)).toEqual(['f1']);
  });
});

describe('exportProject — logo de l’écran de chargement', () => {
  it('exporte l’image du logo personnalisé même si aucun calque ne l’utilise', async () => {
    const project = createProject({ title: 'Splash' });
    project.assets.push({ id: 'logo', type: 'image', name: 'Logo', src: 'assets/logo.png' }, { id: 'inutile', type: 'image', name: 'Inutile', src: 'assets/x.png' });
    project.splash = { logoAssetId: 'logo', message: 'Patience.' };
    const files = memoryFiles({ 'assets/logo.png': 'PNG', 'assets/x.png': 'PNG' });
    await exportProject(project, files, { mode: 'step', controls: true, startOverlay: true });
    expect(files.written['export/assets/logo.png']).toBe('PNG');
    expect(files.written['export/assets/x.png']).toBeUndefined();
    expect((JSON.parse(files.written['export/sequence.json']!) as Project).splash).toEqual({ logoAssetId: 'logo', message: 'Patience.' });
  });
});
