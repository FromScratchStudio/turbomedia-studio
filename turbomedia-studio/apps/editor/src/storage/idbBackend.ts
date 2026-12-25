import { PROJECT_FILE, type Project } from '@turbomedia/core';
import { idbFileStore, idbProjectStore, type IdbFileEntry } from './idb';
import {
  readCoverBlob,
  readProjectDocument,
  serializeProject,
  type FolderTarget,
  type OpenedProject,
  type ProjectFiles,
  type ProjectRef,
  type StorageBackend,
} from './types';

/**
 * Mode `indexeddb` : les fichiers du projet (JSON, assets, polices) vivent dans IndexedDB plutôt que
 * sur disque — pas de dossier à choisir, pas de permission à redemander. Seul mode de stockage local
 * disponible sur un navigateur sans API d'accès aux fichiers (Safari/iPadOS notamment) ; utilisable
 * aussi ailleurs comme option plus simple que le mode navigateur. Pas d'import de dossier existant
 * (aucun dossier n'existe dans ce mode) : seule la création d'un nouveau projet est proposée.
 */

export function isIndexedDbModeSupported(): boolean {
  return typeof indexedDB !== 'undefined';
}

class IdbProjectFiles implements ProjectFiles {
  private readonly objectUrls = new Map<string, string>();

  constructor(private readonly projectId: string) {}

  private key(path: string): string {
    return `${this.projectId}/${path}`;
  }

  async readBlob(path: string): Promise<Blob> {
    const entry = await idbFileStore.get(this.key(path));
    if (!entry) throw new Error(`Fichier introuvable : ${path}`);
    return entry.blob;
  }

  async readText(path: string): Promise<string> {
    return (await this.readBlob(path)).text();
  }

  async writeBlob(path: string, data: Blob): Promise<void> {
    const entry: IdbFileEntry = { key: this.key(path), projectId: this.projectId, path, blob: data };
    await idbFileStore.put(entry);
    this.revoke(path);
  }

  writeText(path: string, text: string): Promise<void> {
    return this.writeBlob(path, new Blob([text], { type: 'application/json' }));
  }

  async deleteBlob(path: string): Promise<void> {
    await idbFileStore.delete(this.key(path));
    this.revoke(path);
  }

  listFiles(): Promise<string[]> {
    return idbFileStore.listPaths(this.projectId);
  }

  async fileUrl(path: string): Promise<string> {
    const cached = this.objectUrls.get(path);
    if (cached) return cached;
    const url = URL.createObjectURL(await this.readBlob(path));
    this.objectUrls.set(path, url);
    return url;
  }

  dispose(): void {
    for (const url of this.objectUrls.values()) URL.revokeObjectURL(url);
    this.objectUrls.clear();
  }

  private revoke(path: string): void {
    const url = this.objectUrls.get(path);
    if (url) URL.revokeObjectURL(url);
    this.objectUrls.delete(path);
  }
}

/** Met à jour le titre et la date du registre à chaque sauvegarde du fichier projet (même principe qu'en mode navigateur). */
class TrackedIdbFiles implements ProjectFiles {
  constructor(
    private readonly inner: ProjectFiles,
    private readonly ref: ProjectRef,
  ) {}

  readText = (path: string) => this.inner.readText(path);
  readBlob = (path: string) => this.inner.readBlob(path);
  writeBlob = (path: string, data: Blob) => this.inner.writeBlob(path, data);
  deleteBlob = (path: string) => this.inner.deleteBlob(path);
  fileUrl = (path: string) => this.inner.fileUrl(path);
  listFiles = () => this.inner.listFiles();
  dispose = () => this.inner.dispose();

  async writeText(path: string, text: string): Promise<void> {
    await this.inner.writeText(path, text);
    if (path !== PROJECT_FILE) return;
    try {
      const doc = JSON.parse(text) as { title?: unknown; projectType?: unknown };
      const title = doc.title;
      if (typeof title === 'string') this.ref.title = title;
      if (doc.projectType === 'turbomedia' || doc.projectType === 'storyboard') this.ref.projectType = doc.projectType;
    } catch {
      // le titre reste inchangé
    }
    this.ref.updatedAt = new Date().toISOString();
    await idbProjectStore.put(this.ref);
  }
}

export class IndexedDbBackend implements StorageBackend {
  readonly mode = 'indexeddb' as const;

  async listProjects(): Promise<ProjectRef[]> {
    const stored = await idbProjectStore.getAll<ProjectRef>();
    return stored.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async createProject(_target: FolderTarget, project: Project): Promise<ProjectRef> {
    const ref: ProjectRef = { id: project.id, title: project.title, projectType: project.projectType, location: 'Cet appareil (IndexedDB)', updatedAt: project.updatedAt };
    await new IdbProjectFiles(ref.id).writeText(PROJECT_FILE, serializeProject(project));
    await idbProjectStore.put(ref);
    return ref;
  }

  async importProject(): Promise<ProjectRef> {
    throw new Error('Importer un dossier existant n’est pas possible en mode « Cet appareil » : créez un nouveau projet, ou utilisez un autre mode pour importer un dossier.');
  }

  async openProject(ref: ProjectRef): Promise<OpenedProject> {
    const stored = await idbProjectStore.get<ProjectRef>(ref.id);
    if (!stored) throw new Error('Projet introuvable dans ce navigateur');
    const files = new TrackedIdbFiles(new IdbProjectFiles(stored.id), stored);
    const project = await readProjectDocument(files);
    if (stored.projectType !== project.projectType) {
      stored.projectType = project.projectType;
      await idbProjectStore.put(stored);
    }
    return { ref: stored, files, project };
  }

  loadCover(ref: ProjectRef): Promise<Blob | undefined> {
    return readCoverBlob(new IdbProjectFiles(ref.id));
  }

  async forgetProject(ref: ProjectRef): Promise<void> {
    await idbFileStore.deleteByProject(ref.id);
    await idbProjectStore.delete(ref.id);
  }
}
