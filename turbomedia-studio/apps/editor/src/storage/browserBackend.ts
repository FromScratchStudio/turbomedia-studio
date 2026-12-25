import { ASSETS_DIR, createId, PROJECT_FILE, type Project } from '@turbomedia/core';
import { projectStore } from './idb';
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
 * Mode 100 % navigateur : API File System Access (Chrome, Edge, Opera).
 * Les poignées de dossier sont conservées dans IndexedDB ; le navigateur redemande
 * l'autorisation d'écriture à la réouverture d'un projet.
 */

interface StoredProject extends ProjectRef {
  handle: FileSystemDirectoryHandle;
}

export function isBrowserModeSupported(): boolean {
  return typeof window !== 'undefined' && window.isSecureContext && typeof window.showDirectoryPicker === 'function';
}

/** Ouvre le sélecteur de dossier natif (doit être appelé depuis un geste utilisateur). */
export async function pickDirectory(): Promise<FileSystemDirectoryHandle | null> {
  try {
    return (await window.showDirectoryPicker?.({ id: 'turbomedia-project', mode: 'readwrite' })) ?? null;
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return null;
    throw error;
  }
}

async function ensurePermission(handle: FileSystemDirectoryHandle): Promise<void> {
  const descriptor = { mode: 'readwrite' } as const;
  if (!handle.queryPermission || (await handle.queryPermission(descriptor)) === 'granted') return;
  if ((await handle.requestPermission?.(descriptor)) !== 'granted') {
    throw new Error(`Accès refusé au dossier « ${handle.name} »`);
  }
}

function splitPath(path: string): { dirs: string[]; name: string } {
  const parts = path.split('/').filter(Boolean);
  if (parts.length === 0 || parts.some((p) => p === '..')) throw new Error(`Chemin invalide : ${path}`);
  const name = parts.pop()!;
  return { dirs: parts, name };
}

async function directoryAt(root: FileSystemDirectoryHandle, dirs: string[], create: boolean): Promise<FileSystemDirectoryHandle> {
  let current = root;
  for (const dir of dirs) current = await current.getDirectoryHandle(dir, { create });
  return current;
}

async function fileExists(dir: FileSystemDirectoryHandle, name: string): Promise<boolean> {
  try {
    await dir.getFileHandle(name);
    return true;
  } catch {
    return false;
  }
}

class HandleProjectFiles implements ProjectFiles {
  private readonly objectUrls = new Map<string, string>();

  constructor(private readonly root: FileSystemDirectoryHandle) {}

  async readBlob(path: string): Promise<Blob> {
    const { dirs, name } = splitPath(path);
    const dir = await directoryAt(this.root, dirs, false);
    return (await dir.getFileHandle(name)).getFile();
  }

  async readText(path: string): Promise<string> {
    return (await this.readBlob(path)).text();
  }

  async writeBlob(path: string, data: Blob): Promise<void> {
    const { dirs, name } = splitPath(path);
    const dir = await directoryAt(this.root, dirs, true);
    const writable = await (await dir.getFileHandle(name, { create: true })).createWritable();
    try {
      await writable.write(data);
    } finally {
      await writable.close();
    }
    this.revoke(path);
  }

  writeText(path: string, text: string): Promise<void> {
    return this.writeBlob(path, new Blob([text], { type: 'application/json' }));
  }

  async deleteBlob(path: string): Promise<void> {
    const { dirs, name } = splitPath(path);
    const dir = await directoryAt(this.root, dirs, false).catch(() => null);
    await dir?.removeEntry(name).catch(() => {});
    this.revoke(path);
  }

  async listFiles(): Promise<string[]> {
    const found: string[] = [];
    const walk = async (dir: FileSystemDirectoryHandle, prefix: string): Promise<void> => {
      // `values()` n'est pas dans lib.dom de toutes les versions de TypeScript.
      const entries = (dir as unknown as { values(): AsyncIterable<FileSystemHandle> }).values();
      for await (const entry of entries) {
        if (entry.kind === 'directory') await walk(entry as FileSystemDirectoryHandle, `${prefix}${entry.name}/`);
        else found.push(`${prefix}${entry.name}`);
      }
    };
    await walk(this.root, '');
    return found.sort();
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

const toRef = ({ id, title, projectType, location, updatedAt }: StoredProject): ProjectRef => ({ id, title, projectType, location, updatedAt });

function requireHandle(target: FolderTarget): FileSystemDirectoryHandle {
  if (target.kind !== 'handle') throw new Error('Le mode navigateur attend un dossier choisi via le sélecteur natif');
  return target.handle;
}

export class BrowserBackend implements StorageBackend {
  readonly mode = 'browser' as const;

  async listProjects(): Promise<ProjectRef[]> {
    const stored = await projectStore.getAll<StoredProject>();
    return stored.map(toRef).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async createProject(target: FolderTarget, project: Project): Promise<ProjectRef> {
    const handle = requireHandle(target);
    await ensurePermission(handle);
    if (await fileExists(handle, PROJECT_FILE)) {
      throw new Error('Ce dossier contient déjà un projet : utilisez « Ouvrir un dossier existant »');
    }
    await handle.getDirectoryHandle(ASSETS_DIR, { create: true });
    await new HandleProjectFiles(handle).writeText(PROJECT_FILE, serializeProject(project));
    return this.remember(handle, project.title, project.projectType);
  }

  async importProject(target: FolderTarget): Promise<ProjectRef> {
    const handle = requireHandle(target);
    await ensurePermission(handle);
    const project = await readProjectDocument(new HandleProjectFiles(handle));
    return this.remember(handle, project.title, project.projectType);
  }

  async openProject(ref: ProjectRef): Promise<OpenedProject> {
    const stored = await projectStore.get<StoredProject>(ref.id);
    if (!stored) throw new Error('Projet introuvable dans ce navigateur');
    await ensurePermission(stored.handle);
    const files = new TrackedFiles(new HandleProjectFiles(stored.handle), stored);
    const project = await readProjectDocument(files);
    if (stored.projectType !== project.projectType) {
      stored.projectType = project.projectType;
      await projectStore.put(stored);
    }
    return { ref: toRef(stored), files, project };
  }

  async loadCover(ref: ProjectRef): Promise<Blob | undefined> {
    const stored = await projectStore.get<StoredProject>(ref.id);
    // Pas de demande de permission ici (pas de geste utilisateur à l'accueil) : sans accès déjà accordé, pas de vignette.
    if (!stored || (await stored.handle.queryPermission?.({ mode: 'readwrite' })) !== 'granted') return undefined;
    return readCoverBlob(new HandleProjectFiles(stored.handle));
  }

  async forgetProject(ref: ProjectRef): Promise<void> {
    await projectStore.delete(ref.id);
  }

  /** Un même dossier (au sens `isSameEntry`) réutilise son entrée existante. */
  private async remember(handle: FileSystemDirectoryHandle, title: string, projectType: Project['projectType']): Promise<ProjectRef> {
    const all = await projectStore.getAll<StoredProject>();
    let existing: StoredProject | undefined;
    for (const p of all) if (await p.handle.isSameEntry(handle)) existing = p;
    const entry: StoredProject = {
      id: existing?.id ?? createId(),
      title,
      projectType,
      location: handle.name,
      updatedAt: new Date().toISOString(),
      handle,
    };
    await projectStore.put(entry);
    return toRef(entry);
  }
}

/** Met à jour le titre et la date du registre local à chaque sauvegarde du fichier projet. */
class TrackedFiles implements ProjectFiles {
  constructor(
    private readonly inner: ProjectFiles,
    private readonly entry: StoredProject,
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
      if (typeof title === 'string') this.entry.title = title;
      if (doc.projectType === 'turbomedia' || doc.projectType === 'storyboard') this.entry.projectType = doc.projectType;
    } catch {
      // le titre reste inchangé
    }
    this.entry.updatedAt = new Date().toISOString();
    await projectStore.put(this.entry);
  }
}
