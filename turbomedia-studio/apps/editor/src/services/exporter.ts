import { EXPORT_DIR, isExternalUrl, stringifyProject, withFormatVersion, type Asset, type Project } from '@turbomedia/core';
import { usedComicFamilies, type PlaybackMode, type PlayerTheme } from '@turbomedia/player';
import playerScript from '@turbomedia/player/dist/turbomedia-player.js?raw';
import type { ProjectFiles } from '../storage/types';

export const PLAYER_FILE = 'turbomedia-player.js';
export const SEQUENCE_FILE = 'sequence.json';
export const ASSETS_MANIFEST_FILE = 'assets-manifest.json';

/**
 * Jumeau script de `sequence.json`, écrit dans le même dossier. Une page ouverte en `file://` ne peut pas lire
 * un `.json` avec `fetch` ; elle charge alors ce fichier avec une balise `<script>` (catalogue HINOIA).
 */
export const SEQUENCE_SCRIPT_FILE = 'sequence.js';

/**
 * Variable globale que définit `sequence.js`. CONTRAT avec le catalogue HINOIA, qui lit `window.__HINOIA_DATA__` :
 * ne pas la renommer d'un seul côté.
 */
export const SEQUENCE_SCRIPT_GLOBAL = '__HINOIA_DATA__';

/**
 * Contenu de `sequence.js` : une seule affectation (script classique, ni module ni déclaration) de l'objet écrit
 * dans `sequence.json`, sérialisé par `JSON.stringify`. `<` et les séparateurs U+2028/U+2029 sont ensuite réécrits
 * en échappements `\uXXXX` : la valeur décodée est identique, mais le texte ne peut plus fermer une balise
 * `<script>` (un `</script>` dans un texte) si ce contenu est un jour intégré en ligne dans une page.
 */
export function sequenceScript(data: unknown): string {
  const unsafe = new RegExp(`[<${String.fromCharCode(0x2028, 0x2029)}]`, 'g');
  const json = JSON.stringify(data).replace(unsafe, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
  return `window.${SEQUENCE_SCRIPT_GLOBAL} = ${json};\n`;
}

export interface ExportOptions {
  mode: PlaybackMode;
  controls: boolean;
  startOverlay: boolean;
  /** Thème de l'habillage du player ; absent = 'dark' (défaut du player, attribut omis). */
  theme?: PlayerTheme;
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
  if (options.theme && options.theme !== 'dark') attrs.push(`data-theme="${options.theme}"`);
  return attrs.join(' ');
}

/** Extrait à coller dans n'importe quelle page HTML (chemins relatifs au dossier exporté). */
export function embedSnippet(options: ExportOptions, basePath = '.'): string {
  return [
    `<div data-turbomedia="${basePath}/${SEQUENCE_FILE}" ${dataAttributes(options)}></div>`,
    `<script src="${basePath}/${PLAYER_FILE}" defer></script>`,
  ].join('\n');
}

/** Balises de vignette/aperçu (miniature de partage, intégration dans une page tierce…) depuis la couverture du projet, le cas échéant. */
function coverMetaTags(project: Project): string {
  const asset = project.assets.find((a) => a.id === project.cover?.assetId);
  if (!asset) return '';
  const href = escapeHtml(asset.src);
  return `<meta property="og:image" content="${href}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:image" content="${href}">
<link rel="icon" href="${href}">
`;
}

function demoPage(project: Project, options: ExportOptions): string {
  const title = escapeHtml(project.title);
  return `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-capable" content="yes">
<title>${title}</title>
${coverMetaTags(project)}<style>
  html, body { margin: 0; height: 100%; background: #111; }
  /* La page suit le thème du player (clair : choisi, ou automatique sur un système en clair). */
  body:has(.tm-player--light) { background: #e9e8e3; }
  /* 100dvh : hauteur réellement visible sur mobile (barres du navigateur déduites), pas celle de l'écran entier. */
  main { height: 100%; height: 100dvh; display: flex; align-items: center; justify-content: center; }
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
 * Associe chaque asset exporté à son fichier d'origine, pour retrouver la provenance d'un import
 * (y compris après un renommage dans l'éditeur) et pouvoir remplacer plus tard un fichier source
 * par une variante renommée sans perdre le lien avec l'asset.
 */
function assetsManifest(
  project: Project,
): Record<string, { originalName: string | null; name: string; fileName: string; type: string; history: Asset['history'] }> {
  const manifest: Record<string, { originalName: string | null; name: string; fileName: string; type: string; history: Asset['history'] }> = {};
  for (const asset of project.assets) {
    manifest[asset.id] = {
      originalName: asset.originalName ?? null,
      name: asset.name,
      fileName: isExternalUrl(asset.src) ? asset.src : asset.src.slice(asset.src.lastIndexOf('/') + 1),
      type: asset.type,
      history: asset.history,
    };
  }
  return manifest;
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

  const usedAssetIds = new Set(
    [
      ...project.sequences.flatMap((s) => s.layers.map((l) => l.assetId)),
      project.cover?.assetId,
      project.splash?.logoAssetId,
      ...project.sequences.map((s) => s.cover?.assetId),
    ].filter((id): id is string => Boolean(id)),
  );
  const exported: Project = withFormatVersion({ ...project, assets: project.assets.filter((a) => usedAssetIds.has(a.id)), updatedAt: new Date().toISOString() });

  for (const asset of exported.assets) {
    if (isExternalUrl(asset.src)) continue;
    try {
      await write(asset.src, await files.readBlob(asset.src));
    } catch {
      missing.push(asset.name || asset.src);
    }
  }

  // Polices importées : toujours exportées (indépendamment de leur usage courant) — fichiers légers,
  // pas besoin du filtrage « non utilisé » appliqué aux assets média.
  for (const font of exported.customFonts) {
    try {
      await write(font.src, await files.readBlob(font.src));
    } catch {
      missing.push(font.name || font.src);
    }
  }

  // Polices BD du catalogue : le player ne les embarque plus (~500 Ko épargnés à chaque spectateur). Seules
  // celles qu'utilisent les textes du projet sont intégrées au projet exporté, en `data:` (l'export reste
  // autonome, y compris hors ligne et en file://) — sauf si le projet fournit déjà sa propre police du même nom.
  const provided = new Set(exported.customFonts.map((f) => f.fontFamily));
  const families = usedComicFamilies(exported).filter((family) => !provided.has(family));
  if (families.length > 0) {
    const { embeddedComicFonts } = await import('@turbomedia/player/comic-fonts');
    exported.customFonts = [...exported.customFonts, ...embeddedComicFonts(families)];
  }

  await write(PLAYER_FILE, playerScript, 'text/javascript');
  // `sequence.json` puis son jumeau `sequence.js`, tirés du MÊME objet (après réécriture des assets et ajout des
  // polices) : ils ne peuvent pas diverger. Ordre imposé : le catalogue ne garde un `sequence.js` que s'il n'est
  // pas plus ancien que le JSON.
  const sequenceData = withFormatVersion(exported);
  await write(SEQUENCE_FILE, stringifyProject(sequenceData), 'application/json');
  await write(SEQUENCE_SCRIPT_FILE, sequenceScript(sequenceData), 'text/javascript;charset=utf-8');
  await write(ASSETS_MANIFEST_FILE, `${JSON.stringify(assetsManifest(exported), null, 2)}\n`, 'application/json');
  await write('index.html', demoPage(exported, options), 'text/html');

  return { folder: EXPORT_DIR, files: written, missing, snippet: embedSnippet(options) };
}
