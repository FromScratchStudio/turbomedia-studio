// @ts-check
import { mkdir, readdir, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { HttpError } from './http.js';
import { PROJECT_FILE } from './constants.js';

/**
 * Contenu d'un dossier (sous-dossiers uniquement) pour le sélecteur de dossier de l'éditeur.
 * @param {string} dir chemin absolu
 */
export async function listFolders(dir) {
  const info = await stat(dir).catch(() => null);
  if (!info?.isDirectory()) throw new HttpError(404, `Dossier introuvable : ${dir}`);

  const entries = await readdir(dir, { withFileTypes: true }).catch(() => {
    throw new HttpError(403, `Lecture refusée : ${dir}`);
  });
  const folders = entries
    .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
    .map((e) => ({ name: e.name, path: path.join(dir, e.name) }))
    .sort((a, b) => a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' }));

  const parent = path.dirname(dir);
  return {
    path: dir,
    parent: parent === dir ? null : parent,
    isProject: entries.some((e) => e.isFile() && e.name === PROJECT_FILE),
    folders,
  };
}

/** @param {string} dir */
export async function createFolder(dir) {
  await mkdir(dir, { recursive: true });
  return listFolders(dir);
}

export function homeFolder() {
  return os.homedir();
}
