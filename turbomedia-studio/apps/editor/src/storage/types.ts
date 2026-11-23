import { parseProject, PROJECT_FILE, type Project } from '@turbomedia/core';

export type StorageMode = 'browser' | 'server';

export interface ProjectRef {
  id: string;
  title: string;
  /** Description lisible de l'emplacement (chemin complet ou nom du dossier). */
  location: string;
  updatedAt: string;
}

/** Dossier cible choisi par l'utilisateur, selon le mode. */
export type FolderTarget = { kind: 'handle'; handle: FileSystemDirectoryHandle } | { kind: 'path'; path: string };

/** Accès aux fichiers d'un projet ouvert ; chemins relatifs au dossier projet, séparés par `/`. */
export interface ProjectFiles {
  readText(path: string): Promise<string>;
  writeText(path: string, text: string): Promise<void>;
  readBlob(path: string): Promise<Blob>;
  writeBlob(path: string, data: Blob): Promise<void>;
  /** Pas d'erreur si le fichier n'existe déjà plus. */
  deleteBlob(path: string): Promise<void>;
  /** URL affichable dans <img>, <video>, <iframe>… */
  fileUrl(path: string): Promise<string>;
  dispose(): void;
}

export interface OpenedProject {
  ref: ProjectRef;
  files: ProjectFiles;
  project: Project;
}

export interface StorageBackend {
  readonly mode: StorageMode;
  listProjects(): Promise<ProjectRef[]>;
  createProject(target: FolderTarget, project: Project): Promise<ProjectRef>;
  importProject(target: FolderTarget): Promise<ProjectRef>;
  openProject(ref: ProjectRef): Promise<OpenedProject>;
  forgetProject(ref: ProjectRef): Promise<void>;
}

export async function readProjectDocument(files: ProjectFiles): Promise<Project> {
  const text = await files.readText(PROJECT_FILE);
  return parseProject(JSON.parse(text));
}

export function serializeProject(project: Project): string {
  return `${JSON.stringify(project, null, 2)}\n`;
}
