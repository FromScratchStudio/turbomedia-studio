// @ts-check
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ASSETS_DIR, CLIENT_HEADER, PROJECT_FILE } from './constants.js';
import { deleteFile, listFilesRecursive, sendFile, writeStreamAtomic } from './files.js';
import { createFolder, homeFolder, listFolders } from './folders.js';
import { HttpError, readJsonBody, sendError, sendJson } from './http.js';
import { requireAbsoluteDir, resolveInside } from './paths.js';

/**
 * @typedef {import('./registry.js').ProjectRegistry} ProjectRegistry
 * @typedef {import('node:http').IncomingMessage} Req
 * @typedef {import('node:http').ServerResponse} Res
 * @typedef {{ req: Req, res: Res, url: URL, params: string[] }} Context
 * @typedef {(ctx: Context) => Promise<void>} Handler
 * @typedef {{ method: string, pattern: RegExp, handler: Handler, protected: boolean }} Route
 */

const LOCAL_HOSTNAMES = new Set(['127.0.0.1', 'localhost', '[::1]']);

/**
 * Construit le gestionnaire de requêtes du serveur local.
 * @param {{ registry: ProjectRegistry, staticDir: string | null, version: string }} deps
 */
export function createApp({ registry, staticDir, version }) {
  /** @type {Route[]} */
  const routes = [];
  /**
   * @param {string} method
   * @param {RegExp} pattern
   * @param {Handler} handler
   * @param {{ protected?: boolean }} [opts]
   */
  const route = (method, pattern, handler, opts = {}) => routes.push({ method, pattern, handler, protected: opts.protected ?? true });

  /** @param {string} id */
  async function projectRoot(id) {
    const ref = await registry.get(id);
    if (!ref) throw new HttpError(404, 'Projet inconnu');
    return ref;
  }

  /** @param {string} dir @returns {Promise<{ title: string, projectType: import('./registry.js').ProjectType }>} */
  async function readProjectInfo(dir) {
    const raw = await readFile(path.join(dir, PROJECT_FILE), 'utf8').catch(() => {
      throw new HttpError(404, `Aucun fichier ${PROJECT_FILE} dans ce dossier`);
    });
    try {
      const doc = JSON.parse(raw);
      /** @type {import('./registry.js').ProjectType} */
      const projectType = doc.projectType === 'storyboard' ? 'storyboard' : 'turbomedia';
      return {
        title: typeof doc.title === 'string' ? doc.title : path.basename(dir),
        projectType,
      };
    } catch {
      throw new HttpError(422, `${PROJECT_FILE} n'est pas un JSON valide`);
    }
  }

  // ─── Santé & dossiers ──────────────────────────────────────────────────────

  route('GET', /^\/api\/health$/, async ({ res }) => sendJson(res, 200, { ok: true, mode: 'server', version }), { protected: false });

  route('GET', /^\/api\/fs\/home$/, async ({ res }) => sendJson(res, 200, { path: homeFolder() }));

  route('GET', /^\/api\/fs\/list$/, async ({ res, url }) => {
    const dir = requireAbsoluteDir(url.searchParams.get('path') ?? homeFolder());
    sendJson(res, 200, await listFolders(dir));
  });

  route('POST', /^\/api\/fs\/mkdir$/, async ({ req, res }) => {
    const { path: dir } = await readJsonBody(req);
    sendJson(res, 201, await createFolder(requireAbsoluteDir(dir)));
  });

  // ─── Projets ───────────────────────────────────────────────────────────────

  route('GET', /^\/api\/projects$/, async ({ res }) => sendJson(res, 200, await registry.list()));

  route('POST', /^\/api\/projects$/, async ({ req, res }) => {
    const body = await readJsonBody(req);
    const dir = requireAbsoluteDir(body.path);
    if (typeof body.document !== 'object' || body.document === null) throw new HttpError(400, 'Document projet attendu');
    const info = await stat(dir).catch(() => null);
    if (!info?.isDirectory()) throw new HttpError(404, `Dossier introuvable : ${dir}`);
    const file = path.join(dir, PROJECT_FILE);
    if (await stat(file).catch(() => null)) {
      throw new HttpError(409, 'Ce dossier contient déjà un projet : utilisez « Ouvrir un dossier existant »');
    }
    await writeFile(file, JSON.stringify(body.document, null, 2));
    await mkdir(path.join(dir, ASSETS_DIR), { recursive: true });
    const title = typeof body.document.title === 'string' ? body.document.title : path.basename(dir);
    /** @type {import('./registry.js').ProjectType} */
    const projectType = body.document.projectType === 'storyboard' ? 'storyboard' : 'turbomedia';
    sendJson(res, 201, await registry.add({ location: dir, title, projectType }));
  });

  route('POST', /^\/api\/projects\/import$/, async ({ req, res }) => {
    const dir = requireAbsoluteDir((await readJsonBody(req)).path);
    sendJson(res, 200, await registry.add({ location: dir, ...(await readProjectInfo(dir)) }));
  });

  route('DELETE', /^\/api\/projects\/([\w-]+)$/, async ({ res, params }) => {
    const removed = await registry.remove(params[0] ?? '');
    if (!removed) throw new HttpError(404, 'Projet inconnu');
    res.writeHead(204).end();
  });

  // ─── Fichiers d'un projet ──────────────────────────────────────────────────
  // Lecture sans en-tête client : <img>, <video> et <iframe> ne peuvent pas en envoyer.
  // Les chemins sont relatifs au dossier projet, ce qui permet aux pages HTML importées
  // de résoudre leurs propres ressources relatives.

  // Liste de tous les fichiers du projet (export/import d'un projet complet). Protégée : contrairement à la lecture d'un fichier, ce n'est pas une ressource d'<img>.
  route('GET', /^\/api\/projects\/([\w-]+)\/file-list$/, async ({ res, params }) => {
    const ref = await projectRoot(params[0] ?? '');
    sendJson(res, 200, await listFilesRecursive(ref.location));
  });

  const filesPattern = /^\/api\/projects\/([\w-]+)\/files\/(.+)$/;

  /** @param {Context} ctx */
  const readFileRoute = async ({ req, res, params }) => {
    const ref = await projectRoot(params[0] ?? '');
    const file = resolveInside(ref.location, decodePath(params[1] ?? ''));
    await sendFile(req, res, file, { 'Cache-Control': 'no-cache' });
  };
  route('GET', filesPattern, readFileRoute, { protected: false });
  route('HEAD', filesPattern, readFileRoute, { protected: false });

  route('PUT', filesPattern, async ({ req, res, params }) => {
    const ref = await projectRoot(params[0] ?? '');
    const relative = decodePath(params[1] ?? '');
    const file = resolveInside(ref.location, relative);
    await writeStreamAtomic(req, file);
    if (relative === PROJECT_FILE) {
      const { title, projectType } = await readProjectInfo(ref.location).catch(() => {
        /** @type {import('./registry.js').ProjectType} */
        const fallbackType = ref.projectType === 'storyboard' ? 'storyboard' : 'turbomedia';
        return { title: ref.title, projectType: fallbackType };
      });
      await registry.update(ref.id, { title, projectType, updatedAt: new Date().toISOString() });
    }
    res.writeHead(204).end();
  });

  route('DELETE', filesPattern, async ({ res, params }) => {
    const ref = await projectRoot(params[0] ?? '');
    const relative = decodePath(params[1] ?? '');
    if (relative === PROJECT_FILE) throw new HttpError(400, 'Le fichier projet ne peut pas être supprimé ainsi');
    await deleteFile(resolveInside(ref.location, relative));
    res.writeHead(204).end();
  });

  // ─── Distribution ──────────────────────────────────────────────────────────

  /** @param {Req} req @param {Res} res */
  async function handle(req, res) {
    try {
      assertLocalHost(req);
      const url = new URL(req.url ?? '/', 'http://localhost');
      const pathname = url.pathname;

      if (pathname.startsWith('/api/')) {
        for (const r of routes) {
          const match = r.method === req.method ? r.pattern.exec(pathname) : null;
          if (!match) continue;
          if (r.protected) assertTrustedClient(req);
          await r.handler({ req, res, url, params: match.slice(1) });
          return;
        }
        throw new HttpError(404, 'Route inconnue');
      }
      await serveStatic(req, res, pathname, staticDir);
    } catch (error) {
      sendError(res, error);
    }
  }

  return handle;
}

/**
 * Protection contre le DNS rebinding : seul un hôte local est accepté.
 * @param {Req} req
 */
function assertLocalHost(req) {
  const host = req.headers.host ?? '';
  const hostname = host.startsWith('[') ? host.slice(0, host.indexOf(']') + 1) : host.split(':')[0] ?? '';
  if (!LOCAL_HOSTNAMES.has(hostname)) throw new HttpError(403, 'Hôte non autorisé');
}

/**
 * Protection CSRF : un site tiers ne peut pas poser cet en-tête sans pré-vol CORS (jamais accordé),
 * et une origine étrangère éventuelle est refusée.
 * @param {Req} req
 */
function assertTrustedClient(req) {
  if (req.headers[CLIENT_HEADER] !== '1') throw new HttpError(403, 'Client non autorisé');
  const origin = req.headers.origin;
  if (origin && new URL(origin).host !== req.headers.host) throw new HttpError(403, 'Origine non autorisée');
}

/** @param {string} encoded */
function decodePath(encoded) {
  try {
    return encoded.split('/').map(decodeURIComponent).join('/');
  } catch {
    throw new HttpError(400, 'Chemin mal encodé');
  }
}

/**
 * Sert l'éditeur compilé ; les routes inconnues retombent sur index.html (application monopage).
 * @param {Req} req @param {Res} res @param {string} pathname @param {string | null} staticDir
 */
async function serveStatic(req, res, pathname, staticDir) {
  if (!staticDir) throw new HttpError(503, "L'éditeur n'est pas compilé : lancez « npm run build » à la racine du workspace");
  if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Méthode non autorisée');
  const relative = decodePath(pathname).replace(/^\/+/, '');
  if (relative) {
    const file = resolveInside(staticDir, relative);
    const info = await stat(file).catch(() => null);
    if (info?.isFile()) {
      const immutable = relative.startsWith('assets/');
      return sendFile(req, res, file, { 'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache' });
    }
  }
  return sendFile(req, res, path.join(staticDir, 'index.html'), { 'Cache-Control': 'no-cache' });
}
