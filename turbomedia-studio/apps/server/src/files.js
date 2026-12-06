// @ts-check
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { HttpError, mimeTypeOf } from './http.js';

/**
 * Envoie un fichier en flux, avec prise en charge des requêtes `Range`
 * (indispensable pour que les navigateurs puissent se déplacer dans une vidéo ou un audio).
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 * @param {string} filePath
 * @param {Record<string, string>} [extraHeaders]
 */
export async function sendFile(req, res, filePath, extraHeaders = {}) {
  const info = await stat(filePath).catch(() => null);
  if (!info || !info.isFile()) throw new HttpError(404, 'Fichier introuvable');

  const headers = {
    'Content-Type': mimeTypeOf(filePath),
    'Accept-Ranges': 'bytes',
    'Last-Modified': info.mtime.toUTCString(),
    ...extraHeaders,
  };

  const range = parseRange(req.headers.range, info.size);
  if (range === 'invalid') {
    res.writeHead(416, { 'Content-Range': `bytes */${info.size}` });
    res.end();
    return;
  }
  if (range) {
    res.writeHead(206, {
      ...headers,
      'Content-Range': `bytes ${range.start}-${range.end}/${info.size}`,
      'Content-Length': range.end - range.start + 1,
    });
  } else {
    res.writeHead(200, { ...headers, 'Content-Length': info.size });
  }
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  await pipeline(createReadStream(filePath, range ?? undefined), res);
}

/**
 * @param {string | undefined} header
 * @param {number} size
 * @returns {{ start: number, end: number } | 'invalid' | null}
 */
export function parseRange(header, size) {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match) return null;
  const [, rawStart = '', rawEnd = ''] = match;
  let start;
  let end;
  if (rawStart === '') {
    const suffix = Number(rawEnd);
    if (!suffix) return 'invalid';
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(rawStart);
    end = rawEnd === '' ? size - 1 : Math.min(Number(rawEnd), size - 1);
  }
  if (start > end || start >= size) return 'invalid';
  return { start, end };
}

/**
 * Chemins relatifs (séparés par `/`) de tous les fichiers d'un dossier, sous-dossiers compris. Les liens
 * symboliques ne sont pas suivis (pas de sortie du dossier projet, pas de boucle).
 * @param {string} root
 * @returns {Promise<string[]>}
 */
export async function listFilesRecursive(root) {
  /** @type {string[]} */
  const found = [];
  /** @param {string} dir @param {string} prefix */
  const walk = async (dir, prefix) => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) await walk(path.join(dir, entry.name), `${prefix}${entry.name}/`);
      else if (entry.isFile()) found.push(`${prefix}${entry.name}`);
    }
  };
  await walk(root, '');
  return found.sort();
}

/**
 * Supprime un fichier ; silencieux s'il n'existe déjà plus.
 * @param {string} filePath
 */
export async function deleteFile(filePath) {
  await rm(filePath, { force: true });
}

/**
 * Écrit le corps de la requête dans `filePath` de façon atomique (fichier temporaire puis renommage).
 * @param {import('node:stream').Readable} body
 * @param {string} filePath
 */
export async function writeStreamAtomic(body, filePath) {
  await mkdir(path.dirname(filePath), { recursive: true });
  const temp = `${filePath}.${randomUUID()}.tmp`;
  try {
    await pipeline(body, createWriteStream(temp));
    await rename(temp, filePath);
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
  }
}
