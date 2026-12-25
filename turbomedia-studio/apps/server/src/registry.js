// @ts-check
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

/**
 * @typedef {'turbomedia' | 'storyboard'} ProjectType
 * @typedef {{ id: string, title: string, projectType?: ProjectType, location: string, updatedAt: string }} ProjectRef
 */

/**
 * Liste des projets connus du serveur, persistée dans un petit fichier JSON.
 * Les opérations sont sérialisées pour éviter les écritures concurrentes.
 */
export class ProjectRegistry {
  /** @param {string} file */
  constructor(file) {
    this.file = file;
    /** @type {Promise<unknown>} */
    this.queue = Promise.resolve();
  }

  /** @returns {Promise<ProjectRef[]>} */
  async list() {
    const refs = await this.read();
    return refs.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  /** @param {string} id */
  async get(id) {
    return (await this.read()).find((ref) => ref.id === id);
  }

  /**
   * Enregistre un dossier projet ; un dossier déjà connu renvoie la référence existante, mise à jour.
   * @param {{ location: string, title: string, projectType?: ProjectType }} entry
   * @returns {Promise<ProjectRef>}
   */
  add(entry) {
    return this.mutate((refs) => {
      const now = new Date().toISOString();
      const existing = refs.find((ref) => ref.location === entry.location);
      if (existing) {
        Object.assign(existing, { title: entry.title, projectType: entry.projectType, updatedAt: now });
        return existing;
      }
      const ref = { id: randomUUID(), title: entry.title, projectType: entry.projectType, location: entry.location, updatedAt: now };
      refs.push(ref);
      return ref;
    });
  }

  /**
   * @param {string} id
   * @param {Partial<Pick<ProjectRef, 'title' | 'projectType' | 'updatedAt'>>} patch
   */
  update(id, patch) {
    return this.mutate((refs) => {
      const ref = refs.find((r) => r.id === id);
      if (ref) Object.assign(ref, patch);
      return ref;
    });
  }

  /** @param {string} id */
  remove(id) {
    return this.mutate((refs) => {
      const index = refs.findIndex((r) => r.id === id);
      if (index >= 0) refs.splice(index, 1);
      return index >= 0;
    });
  }

  /**
   * @template T
   * @param {(refs: ProjectRef[]) => T} fn
   * @returns {Promise<T>}
   */
  mutate(fn) {
    const run = this.queue.then(async () => {
      const refs = await this.read();
      const result = fn(refs);
      await this.write(refs);
      return result;
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** @returns {Promise<ProjectRef[]>} */
  async read() {
    try {
      const data = JSON.parse(await readFile(this.file, 'utf8'));
      return Array.isArray(data.projects) ? data.projects : [];
    } catch (error) {
      if (/** @type {NodeJS.ErrnoException} */ (error).code === 'ENOENT') return [];
      throw error;
    }
  }

  /** @param {ProjectRef[]} refs */
  async write(refs) {
    await mkdir(path.dirname(this.file), { recursive: true });
    const temp = `${this.file}.tmp`;
    await writeFile(temp, JSON.stringify({ projects: refs }, null, 2));
    await rename(temp, this.file);
  }
}
