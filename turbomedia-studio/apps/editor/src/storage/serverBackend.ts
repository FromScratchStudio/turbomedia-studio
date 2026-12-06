import type { Project } from '@turbomedia/core';
import {
  readCoverBlob,
  readProjectDocument,
  type FolderTarget,
  type OpenedProject,
  type ProjectFiles,
  type ProjectRef,
  type StorageBackend,
} from './types';

/** Mode serveur local : toutes les opérations disque passent par l'API de apps/server. */

const CLIENT_HEADERS = { 'x-turbomedia-client': '1' };

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(path, { ...init, headers: { ...CLIENT_HEADERS, ...init.headers } });
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? `Erreur serveur (${response.status})`);
  }
  if (response.status === 204) return undefined as T;
  const type = response.headers.get('content-type') ?? '';
  return (type.includes('application/json') ? response.json() : response.blob()) as Promise<T>;
}

const postJson = <T>(path: string, body: unknown) =>
  request<T>(path, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });

export interface FolderListing {
  path: string;
  parent: string | null;
  isProject: boolean;
  folders: { name: string; path: string }[];
}

export const folderApi = {
  home: () => request<{ path: string }>('/api/fs/home'),
  list: (path: string) => request<FolderListing>(`/api/fs/list?path=${encodeURIComponent(path)}`),
  mkdir: (path: string) => postJson<FolderListing>('/api/fs/mkdir', { path }),
};

/** Détecte le serveur local (même origine) ; délai court pour ne pas bloquer l'accueil. */
export async function isServerAvailable(timeoutMs = 1500): Promise<boolean> {
  try {
    const response = await fetch('/api/health', { signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok) return false;
    const body = (await response.json()) as { mode?: string };
    return body.mode === 'server';
  } catch {
    return false;
  }
}

const encodePath = (path: string) => path.split('/').map(encodeURIComponent).join('/');

class HttpProjectFiles implements ProjectFiles {
  /** Version par fichier : force le rechargement des URL après réécriture. */
  private readonly versions = new Map<string, number>();

  constructor(private readonly projectId: string) {}

  private url(path: string): string {
    return `/api/projects/${this.projectId}/files/${encodePath(path)}`;
  }

  readText(path: string): Promise<string> {
    return this.readBlob(path).then((blob) => blob.text());
  }

  async readBlob(path: string): Promise<Blob> {
    const response = await fetch(this.url(path), { cache: 'no-store' });
    if (!response.ok) throw new Error(`Lecture impossible : ${path} (${response.status})`);
    return response.blob();
  }

  async writeBlob(path: string, data: Blob): Promise<void> {
    await request<void>(this.url(path), { method: 'PUT', body: data });
    this.versions.set(path, (this.versions.get(path) ?? 0) + 1);
  }

  async deleteBlob(path: string): Promise<void> {
    await request<void>(this.url(path), { method: 'DELETE' });
    this.versions.delete(path);
  }

  writeText(path: string, text: string): Promise<void> {
    return this.writeBlob(path, new Blob([text], { type: 'application/json' }));
  }

  listFiles(): Promise<string[]> {
    return request<string[]>(`/api/projects/${this.projectId}/file-list`);
  }

  async fileUrl(path: string): Promise<string> {
    const version = this.versions.get(path);
    return version ? `${this.url(path)}?v=${version}` : this.url(path);
  }

  dispose(): void {}
}

function requirePath(target: FolderTarget): string {
  if (target.kind !== 'path') throw new Error('Le mode serveur attend un chemin de dossier');
  return target.path;
}

export class ServerBackend implements StorageBackend {
  readonly mode = 'server' as const;

  listProjects(): Promise<ProjectRef[]> {
    return request<ProjectRef[]>('/api/projects');
  }

  createProject(target: FolderTarget, project: Project): Promise<ProjectRef> {
    return postJson<ProjectRef>('/api/projects', { path: requirePath(target), document: project });
  }

  importProject(target: FolderTarget): Promise<ProjectRef> {
    return postJson<ProjectRef>('/api/projects/import', { path: requirePath(target) });
  }

  async openProject(ref: ProjectRef): Promise<OpenedProject> {
    const files = new HttpProjectFiles(ref.id);
    return { ref, files, project: await readProjectDocument(files) };
  }

  loadCover(ref: ProjectRef): Promise<Blob | undefined> {
    return readCoverBlob(new HttpProjectFiles(ref.id));
  }

  async forgetProject(ref: ProjectRef): Promise<void> {
    await request<void>(`/api/projects/${ref.id}`, { method: 'DELETE' });
  }
}
