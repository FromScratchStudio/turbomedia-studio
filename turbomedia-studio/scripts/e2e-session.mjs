/**
 * Socle des parcours de bout en bout dans l'éditeur RÉEL (build de production servi par le serveur
 * local), pilotés dans Chrome avec de vrais événements souris et clavier : projet de test contenant une
 * illustration, serveur isolé dans un dossier temporaire (registre de projets compris : `--data`, sans
 * toucher à `~/.turbomedia-studio`), ouverture du projet, conversions de coordonnées, vérifications.
 *
 * Prérequis : `npm run build`. Utilisé par `e2e-warp.mjs` et `e2e-rig.mjs`.
 */
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { launchChrome, testPng } from './browser-tools.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Masque de la touche Ctrl (Cmd sur macOS) pour `Input.dispatchKeyEvent`. */
export const MOD = process.platform === 'darwin' ? 4 : 2;

/**
 * Prépare le projet de test et le serveur, puis renvoie les outils du parcours. `name` nomme le
 * dossier temporaire ; l'illustration (grille 512 px) est placée en (390, 110), 500 × 500 px de scène.
 */
export async function startE2E(name, { title = 'E2E', args = process.argv.slice(2), parts } = {}) {
  const headed = args.includes('--headed');
  const work = await mkdtemp(join(tmpdir(), `tm-e2e-${name}-`));
  const out = args.find((a) => a.startsWith('--out='))?.slice(6) ?? join(work, 'captures');
  await mkdir(out, { recursive: true });

  let failures = 0;
  const check = (label, ok, detail = '') => {
    console.log(`${ok ? '✓' : '✗'} ${label}${detail ? ` — ${detail}` : ''}`);
    if (!ok) failures++;
  };

  // Projet de départ : une illustration, SANS déformation ni squelette (l'outil testé doit les créer).
  const projectDir = join(work, 'projet');
  await mkdir(join(projectDir, 'assets'), { recursive: true });
  await writeFile(join(projectDir, 'assets', 'perso.png'), testPng(512, 32));
  const maker = await build({
    stdin: {
      // `parts` : plusieurs calques (même illustration) nommés et placés — cas multicouche ; sinon un seul calque.
      contents: `import { createLayerForAsset, createProject } from '@turbomedia/core';
        const project = createProject({ title: ${JSON.stringify(title)}, width: 1280, height: 720 });
        const asset = { id: 'perso', type: 'image', name: 'perso', src: 'assets/perso.png', width: 512, height: 512 };
        project.assets.push(asset);
        const parts = ${JSON.stringify(parts ?? [{ name: 'perso', x: 390, y: 110, width: 500, height: 500 }])};
        for (const p of parts) {
          const layer = createLayerForAsset(asset, project.stage, { start: 0, end: 10000 });
          layer.name = p.name;
          layer.props = { ...layer.props, x: p.x, y: p.y, width: p.width, height: p.height };
          project.sequences[0].layers.push(layer);
        }
        export default project;`,
      resolveDir: root,
      loader: 'ts',
    },
    bundle: true,
    format: 'esm',
    platform: 'node',
    write: false,
  });
  await writeFile(join(work, 'make.mjs'), maker.outputFiles[0].text);
  const { default: initial } = await import(pathToFileURL(join(work, 'make.mjs')).href);
  const LAYER = initial.sequences[0].layers[0].props;
  await writeFile(join(projectDir, 'project.turbomedia.json'), JSON.stringify(initial, null, 2));
  const readSaved = async () => JSON.parse(await readFile(join(projectDir, 'project.turbomedia.json'), 'utf8'));

  const port = 43000 + Math.floor(Math.random() * 2000);
  const server = spawn(process.execPath, [join(root, 'apps/server/src/index.js'), '--port', String(port), '--data', join(work, 'data')], { stdio: 'ignore' });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 50; i++) {
    if (await fetch(`${base}/api/health`).then((r) => r.ok).catch(() => false)) break;
    await sleep(100);
  }
  const imported = await fetch(`${base}/api/projects/import`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-turbomedia-client': '1' }, body: JSON.stringify({ path: projectDir }) });
  check('projet importé via le serveur local', imported.ok, String(imported.status));

  let chrome;
  const session = {
    initial,
    LAYER,
    readSaved,
    check,
    get chrome() {
      return chrome;
    },
    get failures() {
      return failures;
    },
    fail(error) {
      failures++;
      console.error(`✗ ${error instanceof Error ? error.message : String(error)}`);
    },
    /** Lance un navigateur NEUF (profil vierge : pas de reprise de session) sur l'accueil de l'éditeur. */
    async launch() {
      await chrome?.close();
      chrome = await launchChrome(`${base}/`, { headed, width: 1600, height: 1000 });
      return chrome;
    },
    async waitFor(expression, label, timeout = 15000) {
      const start = Date.now();
      while (Date.now() - start < timeout) {
        const value = await chrome.evaluate(expression).catch(() => undefined);
        if (value) return value;
        await sleep(150);
      }
      throw new Error(`Délai dépassé : ${label}`);
    },
    clickText(selector, text) {
      return chrome.evaluate(`(() => { const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((b) => b.textContent.includes(${JSON.stringify(text)})); if (!el) return false; el.click(); return true; })()`);
    },
    /** Choisit une valeur dans une liste (même mécanisme qu'un choix réel : React reçoit l'événement `change`). */
    selectValue(selector, value) {
      return chrome.evaluate(`(() => { const s = document.querySelector(${JSON.stringify(selector)}); if (!s) return false; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, ${JSON.stringify(value)}); s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
    },
    /** Point de scène → coordonnées fenêtre (le canevas de l'éditeur est zoomé pour tenir dans la vue). */
    async stagePoint(x, y) {
      return JSON.parse(await chrome.evaluate(`(() => { const r = document.querySelector('.canvas__frame').getBoundingClientRect(); const z = r.width / ${initial.stage.width}; return JSON.stringify({ x: r.left + ${x} * z, y: r.top + ${y} * z }); })()`));
    },
    /** Point relatif au calque (0–1 sur sa largeur et sa hauteur) → coordonnées fenêtre. */
    layerPoint(u, v) {
      return session.stagePoint(LAYER.x + LAYER.width * u, LAYER.y + LAYER.height * v);
    },
    async openProject() {
      await session.waitFor(`!!document.querySelector('.project-card__open')`, 'liste des projets');
      await chrome.evaluate(`document.querySelector('.project-card__open').click()`);
      await session.waitFor(`!!document.querySelector('.canvas__frame')`, 'ouverture de l’éditeur');
      await sleep(800); // chargement des fichiers d'assets
    },
    async undo(redo = false) {
      await chrome.call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'z', code: 'KeyZ', modifiers: MOD | (redo ? 8 : 0), windowsVirtualKeyCode: 90 });
      await chrome.call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'z', code: 'KeyZ' });
    },
    async shot(name) {
      const file = join(out, name);
      await writeFile(file, await chrome.screenshot());
      console.log(`  capture : ${file}`);
    },
    /** Ferme navigateur et serveur, affiche le bilan et termine le processus. */
    async finish() {
      await chrome?.close();
      server.kill();
      if (!args.some((a) => a.startsWith('--out='))) console.log(`Dossier de travail conservé pour inspection : ${work}`);
      else await rm(join(work, 'data'), { recursive: true, force: true });
      console.log(failures === 0 ? '\nParcours réussi.' : `\n${failures} vérification(s) en échec.`);
      process.exit(failures === 0 ? 0 : 1);
    },
  };
  return session;
}
