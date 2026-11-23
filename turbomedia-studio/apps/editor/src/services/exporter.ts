import { EXPORT_DIR, isExternalUrl, type Project } from '@turbomedia/core';
import type { PlaybackMode } from '@turbomedia/player';
import playerScript from '@turbomedia/player/dist/turbomedia-player.js?raw';
import type { ProjectFiles } from '../storage/types';

export const PLAYER_FILE = 'turbomedia-player.js';
export const SEQUENCE_FILE = 'sequence.json';

export interface ExportOptions {
  mode: PlaybackMode;
  controls: boolean;
  startOverlay: boolean;
}

export interface ExportResult {
  folder: string;
  files: string[];
  missing: string[];
  snippet: string;
}

/** Les `</script>` et séparateurs de ligne Unicode cassent un JSON intégré dans du HTML. */
function jsonForScriptTag(value: unknown): string {
  const LINE_SEPARATOR = String.fromCharCode(0x2028);
  const PARAGRAPH_SEPARATOR = String.fromCharCode(0x2029);
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replaceAll(LINE_SEPARATOR, '\\u2028')
    .replaceAll(PARAGRAPH_SEPARATOR, '\\u2029');
}

const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function dataAttributes(options: ExportOptions): string {
  const attrs = [`data-mode="${options.mode}"`];
  if (!options.controls) attrs.push('data-controls="false"');
  if (!options.startOverlay) attrs.push('data-start-overlay="false"');
  return attrs.join(' ');
}

/** Extrait à coller dans n'importe quelle page HTML (chemins relatifs au dossier exporté). */
export function embedSnippet(options: ExportOptions, basePath = '.'): string {
  return [
    `<div data-turbomedia="${basePath}/${SEQUENCE_FILE}" ${dataAttributes(options)}></div>`,
    `<script src="${basePath}/${PLAYER_FILE}" defer></script>`,
  ].join('\n');
}

function demoPage(project: Project, options: ExportOptions): string {
  const title = escapeHtml(project.title);
  return `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>
  html, body { margin: 0; height: 100%; background: #111; }
  main { height: 100%; display: flex; align-items: center; justify-content: center; }
  .turbomedia { width: 100%; height: 100%; }
</style>
</head>
<body>
<main>
  <!--
    Intégration dans une autre page :
    ${embedSnippet(options).split('\n').join('\n    ')}
    Les données sont aussi intégrées ci-dessous pour que cette page fonctionne en ouverture directe (file://).
  -->
  <div class="turbomedia" data-turbomedia-json="#turbomedia-data" ${dataAttributes(options)}></div>
</main>
<script type="application/json" id="turbomedia-data">${jsonForScriptTag(project)}</script>
<script src="${PLAYER_FILE}"></script>
</body>
</html>
`;
}

/**
 * Exporte le projet dans `export/` : JSON, assets locaux, moteur de rendu et page de démonstration.
 * Les fichiers existants sont remplacés ; les anciens assets devenus inutiles ne sont pas supprimés.
 */
export async function exportProject(project: Project, files: ProjectFiles, options: ExportOptions): Promise<ExportResult> {
  const written: string[] = [];
  const missing: string[] = [];
  const write = async (path: string, data: string | Blob, type = 'text/plain') => {
    await files.writeBlob(`${EXPORT_DIR}/${path}`, typeof data === 'string' ? new Blob([data], { type }) : data);
    written.push(path);
  };

  const usedAssetIds = new Set(project.sequences.flatMap((s) => s.layers.map((l) => l.assetId)));
  const exported: Project = { ...project, assets: project.assets.filter((a) => usedAssetIds.has(a.id)), updatedAt: new Date().toISOString() };

  for (const asset of exported.assets) {
    if (isExternalUrl(asset.src)) continue;
    try {
      await write(asset.src, await files.readBlob(asset.src));
    } catch {
      missing.push(asset.name || asset.src);
    }
  }

  await write(PLAYER_FILE, playerScript, 'text/javascript');
  await write(SEQUENCE_FILE, `${JSON.stringify(exported, null, 2)}\n`, 'application/json');
  await write('index.html', demoPage(exported, options), 'text/html');

  return { folder: EXPORT_DIR, files: written, missing, snippet: embedSnippet(options) };
}
