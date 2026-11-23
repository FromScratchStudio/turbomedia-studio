// @ts-check
import path from 'node:path';
import { HttpError } from './http.js';

/**
 * Résout un chemin relatif (séparateurs `/`) à l'intérieur de `root`.
 * Refuse tout ce qui sortirait de la racine : `..`, chemins absolus, octets nuls.
 * @param {string} root dossier racine absolu
 * @param {string} relative chemin relatif fourni par le client
 */
export function resolveInside(root, relative) {
  if (relative.includes('\0') || relative.startsWith('/')) throw new HttpError(400, 'Chemin invalide');
  const segments = relative.split('/').filter((s) => s !== '' && s !== '.');
  if (segments.length === 0) throw new HttpError(400, 'Chemin vide');
  if (segments.some((s) => s === '..' || s.includes('\\') || path.isAbsolute(s) || /^[a-zA-Z]:/.test(s))) {
    throw new HttpError(400, 'Chemin hors du projet refusé');
  }
  const base = path.resolve(root);
  const resolved = path.resolve(base, ...segments);
  if (resolved !== base && !resolved.startsWith(base + path.sep)) {
    throw new HttpError(400, 'Chemin hors du projet refusé');
  }
  return resolved;
}

/**
 * Normalise un chemin absolu de dossier saisi par l'utilisateur (sélecteur de dossier).
 * @param {unknown} value
 */
export function requireAbsoluteDir(value) {
  if (typeof value !== 'string' || value.trim() === '' || value.includes('\0')) {
    throw new HttpError(400, 'Chemin de dossier attendu');
  }
  if (!path.isAbsolute(value)) throw new HttpError(400, 'Chemin absolu attendu');
  return path.resolve(value);
}
