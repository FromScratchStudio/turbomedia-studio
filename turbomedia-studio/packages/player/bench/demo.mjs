#!/usr/bin/env node
/**
 * Démonstrations des étapes 2 (warp), 3 (squelette), 4 (animation) et 5 (hybride) : produit un export autonome (page HTML +
 * turbomedia-player.js + JSON + image, sans aucun outil d'édition — Test G) contenant des images
 * déformées, puis le photographie dans Chrome, servi en http puis ouvert en file://. Vérifie au passage
 * le rendu réellement utilisé pour chaque calque.
 *
 * Prérequis : `npm run build:player` (le lecteur exporté est celui de packages/player/dist).
 * Usage : node packages/player/bench/demo.mjs --demo=warp|rig|anim|hybrid
 *   → packages/player/bench/dist/<demo>-demo/ (+ captures PNG à côté)
 */
import { createServer } from 'node:http';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { encodePng, figurePng, launchChrome, testPng } from '../../../scripts/browser-tools.mjs';

const DEMOS = {
  warp: { module: 'warp-demo-project.ts', builder: 'buildWarpDemoProject', image: () => testPng(512, 32) },
  rig: { module: 'rig-demo-project.ts', builder: 'buildRigDemoProject', image: () => figurePng(512, 32) },
  anim: { module: 'anim-demo-project.ts', builder: 'buildAnimDemoProject', image: () => figurePng(512, 32), probe: animProbe },
  hybrid: { module: 'hybrid-demo-project.ts', builder: 'buildHybridDemoProject', image: hybridImage, probe: hybridProbe },
};

/** Pièces détachées du personnage de la démo hybride (quadrillées, comme le pantin). */
function hybridImage(asset) {
  if (asset.id === 'pantin') return figurePng(512, 32);
  const { width, height } = asset;
  const color = { torse: [60, 140, 220], tete: [250, 205, 160], bras: [235, 150, 60], avantbras: [240, 200, 70] }[asset.id] ?? [200, 200, 200];
  return encodePng(width, height, (x, y) => {
    if (asset.id === 'tete' && (x - width / 2) ** 2 + (y - height / 2) ** 2 > (width / 2 - 1) ** 2) return [0, 0, 0, 0];
    if (x % 16 < 3 || y % 16 < 3) return [20, 20, 28, 255];
    return [...color, 255];
  });
}

/** Démonstration hybride : à 1,5 s, pose de chaque calque (rotation CSS des pièces, déformations actives). */
function hybridProbe() {
  return `(async () => {
    const player = TurboMedia.getPlayer('#demo');
    player.pause();
    player.seek(1500);
    await new Promise((r) => setTimeout(r, 400));
    const layers = player.project.sequences[0].layers;
    const stats = player.renderer.deformStats();
    const rot = (id) => { const m = /rotate[(]([-0-9.e]+)deg[)]/.exec(document.querySelector('[data-layer-id="' + id + '"]').style.transform); return m ? +(+m[1]).toFixed(1) : null; };
    return JSON.stringify(layers.map((l) => ({ calque: l.name, rotation: rot(l.id), rendu: stats.get(l.id)?.path ?? '-' })));
  })()`;
}

/**
 * Démonstration de l'animation : la séquence joue jusqu'au point d'arrêt (2 s) et s'y arrête ; on vérifie
 * alors que l'image continue de changer pendant 1,5 s (clip de fond) sans que la séquence n'avance, puis
 * on lance le clip « Salut » par l'API et on attend sa fin (événement `clipend`).
 */
function animProbe() {
  return `(async () => {
    const player = TurboMedia.getPlayer('#demo');
    for (let i = 0; i < 100 && (player.state.playing || player.state.time < 1990); i++) await new Promise((r) => setTimeout(r, 100));
    const stopped = { time: player.state.time, playing: player.state.playing, duration: player.state.duration, stops: player.stops, step: player.state.step };
    const canvases = [...document.querySelectorAll('.tm-deform-canvas')];
    // Empreinte des pixels ; en file://, le navigateur interdit de les lire (image locale = autre origine) :
    // on suit alors la déformation recalculée par le renderer (nouvel objet à chaque pose différente).
    let readable = true;
    const marks = new Map();
    const print = () => {
      if (readable) {
        try {
          return canvases.map((c) => { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let h = 0; for (let i = 0; i < d.length; i += 4001) h = (h * 31 + d[i]) | 0; return c.width + 'x' + c.height + ':' + h; }).join('|');
        } catch { readable = false; }
      }
      return [...player.renderer.nodes.values()].map((n) => { const r = n.deformCache?.result; if (!marks.has(r)) marks.set(r, marks.size); return marks.get(r); }).join('|');
    };
    let frames = 0, changes = 0, last = print();
    const t0 = performance.now();
    await new Promise((resolve) => { const step = () => { frames++; const p = print(); if (p !== last) changes++; last = p; if (performance.now() - t0 < 1500) requestAnimationFrame(step); else resolve(); }; requestAnimationFrame(step); });
    const elapsed = performance.now() - t0;
    const layers = player.project.sequences[0].layers;
    const ended = new Promise((resolve) => player.on('clipend', (s) => resolve(s.clip.name)));
    const launched = player.playClip(layers[1].id, 'Salut');
    const during = player.clipState(layers[1].id).clip;
    const endName = await Promise.race([ended, new Promise((r) => setTimeout(() => r('délai dépassé'), 4000))]);
    await new Promise((r) => setTimeout(r, 400));
    return JSON.stringify({ pixels: readable, stopped, afterLoop: { time: player.state.time, playing: player.state.playing }, frames, changes, fps: +(frames / (elapsed / 1000)).toFixed(1), launched, during, clipend: endName, after: player.clipState(layers[1].id).clip });
  })()`;
}
const name = process.argv.find((a) => a.startsWith('--demo='))?.slice(7) ?? 'warp';
const demo = DEMOS[name];
if (!demo) {
  console.error(`Démonstration inconnue « ${name} » (attendu : ${Object.keys(DEMOS).join(', ')})`);
  process.exit(1);
}

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, 'dist', `${name}-demo`);
await mkdir(join(out, 'assets'), { recursive: true });

const projectModule = join(here, 'dist', `${name}-demo-project.mjs`);
await build({ entryPoints: [join(here, demo.module)], bundle: true, format: 'esm', platform: 'node', outfile: projectModule, logLevel: 'warning' });
const project = (await import(pathToFileURL(projectModule).href))[demo.builder]();

const json = JSON.stringify(project, null, 2);
await writeFile(join(out, 'sequence.json'), `${json}\n`);
for (const asset of project.assets) await writeFile(join(out, asset.src), demo.image(asset));
await copyFile(join(here, '..', 'dist', 'turbomedia-player.js'), join(out, 'turbomedia-player.js'));
// Même principe que l'export de l'éditeur : JSON intégré à la page, pour fonctionner aussi en file://.
const inline = JSON.stringify(project).replace(/</g, '\\u003c');
await writeFile(
  join(out, 'index.html'),
  `<!doctype html>
<html lang="fr">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${project.title}</title>
<style>html,body{margin:0;height:100%;background:#111}main{height:100%;display:flex;align-items:center;justify-content:center}.turbomedia{width:100%}</style>
</head>
<body>
<main><div id="demo" class="turbomedia" data-turbomedia-json="#turbomedia-data" data-controls="false" data-start-overlay="false"></div></main>
<script type="application/json" id="turbomedia-data">${inline}</script>
<script src="turbomedia-player.js"></script>
</body>
</html>
`,
);
const deformed = project.sequences[0].layers.filter((l) => l.deform).length;
console.log(`Export de démonstration : ${join(out, 'index.html')} (version de format ${project.version}, ${deformed} calque(s) déformable(s))`);

const PROBE = `(async () => {
  for (let i = 0; i < 100; i++) {
    const player = window.TurboMedia && TurboMedia.getPlayer('#demo');
    const stats = player && [...player.renderer.deformStats().values()];
    if (stats && stats.length === ${deformed} && stats.every((s) => s.path !== 'none')) return JSON.stringify(stats.map((s) => ({ path: s.path, triangles: s.triangleCount, canvas: s.canvasWidth + '×' + s.canvasHeight, drawMs: +s.drawMs.toFixed(2) })));
    await new Promise((r) => setTimeout(r, 100));
  }
  return 'délai dépassé';
})()`;

async function shoot(url, label) {
  const chrome = await launchChrome(url, { width: 1500, height: 600 });
  try {
    // La première évaluation peut tomber pendant la navigation initiale (contexte détruit) : on relance.
    let stats;
    for (let i = 0; i < 20 && stats === undefined; i++) {
      stats = await chrome.evaluate(PROBE).catch(() => undefined);
      if (stats === undefined) await new Promise((r) => setTimeout(r, 200));
    }
    await new Promise((r) => setTimeout(r, 300));
    if (demo.probe) console.log(`${label.padEnd(5)} : ${await chrome.evaluate(demo.probe())}`);
    const file = join(here, 'dist', `${name}-demo-${label}.png`);
    await writeFile(file, await chrome.screenshot());
    console.log(`${label.padEnd(5)} : ${stats}\n        capture : ${file}`);
  } finally {
    await chrome.close();
  }
}

const types = { '.html': 'text/html', '.js': 'text/javascript', '.png': 'image/png', '.json': 'application/json' };
const server = createServer(async (req, res) => {
  try {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '') || 'index.html';
    if (path.includes('..')) throw new Error('chemin refusé');
    const body = await readFile(join(out, path));
    res.writeHead(200, { 'Content-Type': types[extname(path)] ?? 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
await shoot(`http://127.0.0.1:${server.address().port}/index.html`, 'http');
server.close();
await shoot(pathToFileURL(join(out, 'index.html')).href, 'file');
