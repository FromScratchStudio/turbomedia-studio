#!/usr/bin/env node
// @ts-check
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createApp } from './app.js';
import { DEFAULT_PORT } from './constants.js';
import { ProjectRegistry } from './registry.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const { version } = JSON.parse(readFileSync(path.join(here, '..', 'package.json'), 'utf8'));

const { values } = parseArgs({
  options: {
    port: { type: 'string', short: 'p', default: String(process.env.TURBOMEDIA_PORT ?? DEFAULT_PORT) },
    open: { type: 'boolean', short: 'o', default: false },
    data: { type: 'string', default: process.env.TURBOMEDIA_HOME ?? path.join(os.homedir(), '.turbomedia-studio') },
  },
});

const port = Number(values.port);
const editorDist = path.resolve(here, '../../editor/dist');
const staticDir = existsSync(path.join(editorDist, 'index.html')) ? editorDist : null;
const registry = new ProjectRegistry(path.join(values.data, 'projects.json'));

// Écoute uniquement en boucle locale : le serveur donne accès au disque.
const server = createServer(createApp({ registry, staticDir, version }));
server.listen(port, '127.0.0.1', () => {
  const url = `http://127.0.0.1:${port}`;
  console.log(`TurboMédia Studio ${version} — mode serveur local`);
  console.log(`  ➜ ${url}`);
  console.log(`  Registre des projets : ${registry.file}`);
  if (!staticDir) console.warn('  ⚠ Éditeur non compilé : lancez « npm run build » (ou « npm start »).');
  if (values.open) openBrowser(url);
});

server.on('error', (error) => {
  console.error(/** @type {NodeJS.ErrnoException} */ (error).code === 'EADDRINUSE' ? `Port ${port} déjà utilisé (option --port).` : error);
  process.exit(1);
});

/** @param {string} url */
function openBrowser(url) {
  const command = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
  spawn(command, args, { stdio: 'ignore', detached: true }).on('error', () => undefined).unref();
}
