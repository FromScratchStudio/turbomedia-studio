import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { createProject, createTextLayer, defaultCover, setProjectAnnotations, setProjectRecording, type Asset, type Project } from '@turbomedia/core';
import { exportProject, SEQUENCE_SCRIPT_GLOBAL, sequenceScript } from '../src/services/exporter';
import { createZip, readZip } from '../src/services/zip';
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

  it('page exportée adaptée au mobile : encoche (viewport-fit), écran d’accueil, hauteur réellement visible (100dvh)', async () => {
    const project = createProject({ title: 'Mobile' });
    const files = memoryFiles();
    await exportProject(project, files, { mode: 'step', controls: true, startOverlay: true });
    const html = files.written['export/index.html']!;
    expect(html).toContain('<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">');
    expect(html).toContain('<meta name="apple-mobile-web-app-capable" content="yes">');
    expect(html).toMatch(/main \{[^}]*height: 100dvh;/);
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

describe('exportProject — sequence.js (jumeau script de sequence.json, catalogue HINOIA en file://)', () => {
  /** Exécute `sequence.js` comme un navigateur le ferait avec une balise <script>, dans un bac à sable. */
  function runSequenceScript(code: string): unknown {
    const sandbox = { window: {} as Record<string, unknown> };
    runInNewContext(code, sandbox);
    return sandbox.window[SEQUENCE_SCRIPT_GLOBAL];
  }

  /** Projet dont les textes contiennent ce qui casse un script mal échappé. */
  function trickyProject(): Project {
    const project = createProject({ title: 'Épisode « 1 » — l’été 🌞' });
    const layer = createTextLayer(project.stage, { start: 0, end: 1000 });
    const content = `Il dit : "fin</script><script>alert(1)</script>" puis 'ça' ${String.fromCharCode(92)} ok — ñ, 漢字, 👩‍🚀, ${String.fromCharCode(0x2028)} et ${String.fromCharCode(0x2029)}.`;
    project.sequences[0]!.layers.push({ ...layer, name: '</script>', text: { ...layer.text!, text: content, fontFamily: "'Bangers', Impact, sans-serif" } }); // police BD : ajoutée au JSON pendant l'export
    const asset: Asset = { id: 'img', type: 'image', name: 'Héros', src: 'assets/héros.png' };
    project.assets.push(asset);
    project.sequences[0]!.layers.push({ ...createTextLayer(project.stage, { start: 0, end: 1000 }), kind: 'image', assetId: 'img' });
    return project;
  }

  it('écrit sequence.js à côté de sequence.json, juste après lui', async () => {
    const files = memoryFiles({ 'assets/héros.png': 'PNG' });
    const result = await exportProject(trickyProject(), files, { mode: 'step', controls: true, startOverlay: true });
    expect(files.written['export/sequence.js']).toBeDefined();
    expect(result.files).toContain('sequence.js');
    expect(result.files.indexOf('sequence.js')).toBe(result.files.indexOf('sequence.json') + 1);
  });

  it('définit window.__HINOIA_DATA__ avec exactement le contenu de sequence.json', async () => {
    const files = memoryFiles({ 'assets/héros.png': 'PNG' });
    await exportProject(trickyProject(), files, { mode: 'step', controls: true, startOverlay: true });
    const json = JSON.parse(files.written['export/sequence.json']!) as Project;
    const data = runSequenceScript(files.written['export/sequence.js']!);
    expect(JSON.parse(JSON.stringify(data))).toEqual(json);
    // Les textes piégés ont bien traversé intacts, et les chemins d'assets sont ceux du JSON (relatifs).
    const text = (data as Project).sequences[0]!.layers[0]!.text!.text;
    expect(text).toContain('</script><script>alert(1)</script>');
    expect(text).toContain('"fin');
    expect(text).toContain('👩‍🚀');
    expect(text).toContain(String.fromCharCode(0x2028));
    expect((data as Project).title).toBe('Épisode « 1 » — l’été 🌞');
    expect((data as Project).assets.map((a) => a.src)).toEqual(['assets/héros.png']);
    expect((data as Project).customFonts.map((f) => f.fontFamily)).toEqual(['Bangers']); // le script reflète l'objet final, polices intégrées comprises
  });

  it('format : une seule affectation, script classique, terminé par « ; » et un retour à la ligne, sans « </script> » littéral', async () => {
    const files = memoryFiles({ 'assets/héros.png': 'PNG' });
    await exportProject(trickyProject(), files, { mode: 'step', controls: true, startOverlay: true });
    const code = files.written['export/sequence.js']!;
    expect(code.startsWith('window.__HINOIA_DATA__ = {')).toBe(true);
    expect(code.endsWith('};\n')).toBe(true);
    expect(code.split('\n')).toHaveLength(2); // une ligne + le retour final
    expect(code).not.toMatch(/\b(export|import|const|let|var|function)\b\s/);
    expect(code).not.toContain('</script>');
    expect(code).not.toContain(String.fromCharCode(0x2028));
  });

  it('sequenceScript : valeur relue identique quel que soit le contenu', () => {
    const data = { a: '</script>', b: `"'${String.fromCharCode(92)}`, c: `é 🌞 ${String.fromCharCode(0x2028)}`, n: [1, 2.5, -3], nested: { ok: true, nil: null } };
    expect(JSON.parse(JSON.stringify(runSequenceScript(sequenceScript(data))))).toEqual(data);
  });

  it('figure dans l’archive ZIP de l’export (téléchargement du mode « cet appareil »)', async () => {
    const files = memoryFiles({ 'assets/héros.png': 'PNG' });
    const result = await exportProject(trickyProject(), files, { mode: 'step', controls: true, startOverlay: true });
    // Même construction que le bouton de téléchargement de la fenêtre d'export.
    const zip = await createZip(await Promise.all(result.files.map(async (path) => ({ path, data: await files.readBlob(`${result.folder}/${path}`) }))));
    const entries = await readZip(zip);
    const script = entries.find((e) => e.path === 'sequence.js')!;
    const json = entries.find((e) => e.path === 'sequence.json')!;
    expect(script).toBeDefined();
    expect(JSON.parse(JSON.stringify(runSequenceScript(await (await script.read()).text())))).toEqual(JSON.parse(await (await json.read()).text()));
  });
});

describe('exportProject — annotations du spectateur', () => {
  it('le réglage du projet part dans sequence.json et sequence.js', async () => {
    const files = memoryFiles();
    await exportProject(setProjectAnnotations(createProject({ title: 'Fermé' }), false), files, { mode: 'step', controls: true, startOverlay: true });
    expect((JSON.parse(files.written['export/sequence.json']!) as Project).annotations).toBe(false);
    expect(files.written['export/sequence.js']).toContain('"annotations":false');
  });

  it('autorisé (par défaut) : rien n’est écrit, le lecteur garde son comportement', async () => {
    const files = memoryFiles();
    await exportProject(createProject({ title: 'Ouvert' }), files, { mode: 'step', controls: true, startOverlay: true });
    expect('annotations' in JSON.parse(files.written['export/sequence.json']!)).toBe(false);
  });
});

describe('exportProject — enregistrement vidéo du spectateur', () => {
  it('le réglage du projet part dans sequence.json, sequence.js et la page de démonstration', async () => {
    const files = memoryFiles();
    await exportProject(setProjectRecording(createProject({ title: 'Sans vidéo' }), false), files, { mode: 'step', controls: true, startOverlay: true });
    expect((JSON.parse(files.written['export/sequence.json']!) as Project).recording).toBe(false);
    expect(files.written['export/sequence.js']).toContain('"recording":false');
    expect(files.written['export/index.html']).toContain('"recording":false');
  });

  it('autorisé (par défaut) : rien n’est écrit', async () => {
    const files = memoryFiles();
    await exportProject(createProject({ title: 'Avec vidéo' }), files, { mode: 'step', controls: true, startOverlay: true });
    expect('recording' in JSON.parse(files.written['export/sequence.json']!)).toBe(false);
  });
});
