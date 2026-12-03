#!/usr/bin/env node
/**
 * Lance le banc de mesure des images déformées dans Chrome (pilotage par le protocole DevTools, sans
 * dépendance) et affiche les résultats. Deux passes :
 *  1. page servie en http://127.0.0.1 (cas normal) : toutes les combinaisons rendu × densité × calques ;
 *  2. page ouverte en file:// (export ouvert directement depuis le disque) : vérifie quel rendu est
 *     réellement utilisé — WebGL refuse en principe les images locales dans ce cas.
 *
 * Usage : npm run bench:deform [-- --quick] [-- --headed] [-- --build-only] [-- --chrome=/chemin/vers/chrome]
 * Résultats JSON : packages/player/bench/dist/results-<date>.json
 */
import { createServer } from 'node:http';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { launchChrome, testPng } from '../../../scripts/browser-tools.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, 'dist');
const args = new Set(process.argv.slice(2));
const quick = args.has('--quick');
/** Paramètres d'URL supplémentaires passés à la page (ex. `--query=webglonly=1&batch=0`). */
const extraQuery = process.argv.find((a) => a.startsWith('--query='))?.slice('--query='.length) ?? '';
const chromeArg = process.argv.find((a) => a.startsWith('--chrome='))?.slice('--chrome='.length);
const CHROME = chromeArg ?? process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

async function buildBench() {
  await mkdir(out, { recursive: true });
  await build({ entryPoints: [join(here, 'deform-bench.ts')], bundle: true, format: 'iife', target: 'es2019', outfile: join(out, 'deform-bench.js'), logLevel: 'warning' });
  await copyFile(join(here, 'deform-bench.html'), join(out, 'deform-bench.html'));
  await writeFile(join(out, 'bench-image.png'), testPng(512));
}

function serve(root) {
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.png': 'image/png' };
  const server = createServer(async (req, res) => {
    try {
      const path = new URL(req.url, 'http://x').pathname.replace(/^\/+/, '') || 'deform-bench.html';
      if (path.includes('..')) throw new Error('chemin refusé');
      const body = await readFile(join(root, path));
      res.writeHead(200, { 'Content-Type': types[extname(path)] ?? 'application/octet-stream' });
      res.end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

/** Ouvre `url` dans un Chrome neuf, attend `window.__benchResult` en relayant le journal de la page, renvoie le résultat. */
async function runInChrome(url) {
  const chrome = await launchChrome(url, { headed: args.has('--headed'), chromePath: CHROME });
  try {
    const timeoutMs = 20 * 60 * 1000;
    const started = Date.now();
    let lastLog = '';
    while (Date.now() - started < timeoutMs) {
      const raw = await chrome.evaluate('JSON.stringify({ r: window.__benchResult ?? null, log: document.getElementById("log")?.textContent ?? "" })');
      const value = JSON.parse(raw ?? '{"r":null,"log":""}');
      if (value.log !== lastLog) {
        process.stdout.write(value.log.slice(lastLog.length));
        lastLog = value.log;
      }
      if (value.r) return value.r;
      await new Promise((r) => setTimeout(r, 500));
    }
    throw new Error('délai dépassé');
  } finally {
    await chrome.close();
  }
}

await buildBench();
if (args.has('--build-only')) {
  console.log(`Banc construit : ${join(out, 'deform-bench.html')} (à servir en http, ou à ouvrir tel quel pour la passe file://)`);
  process.exit(0);
}

const server = await serve(out);
const { port } = server.address();
console.log('— Passe 1 : page servie en http —');
const query = [quick ? 'quick=1' : '', extraQuery].filter(Boolean).join('&');
const http = await runInChrome(`http://127.0.0.1:${port}/deform-bench.html${query ? `?${query}` : ''}`);
server.close();
console.log('\n— Passe 2 : page ouverte en file:// —');
const file = await runInChrome(`${pathToFileURL(join(out, 'deform-bench.html')).href}?filecheck=1&image=bench-image.png`);

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const target = join(out, `results-${stamp}.json`);
await writeFile(target, JSON.stringify({ http, file }, null, 2));
console.log(`\nRésultats : ${target}`);
