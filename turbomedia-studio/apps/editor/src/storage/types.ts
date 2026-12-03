import { parseProject, PROJECT_FILE, stringifyProject, type Project } from '@turbomedia/core';

/** `indexeddb` : stockage interne du navigateur (IndexedDB), sans dossier sur disque — seul mode
 *  possible sur un navigateur sans API d'accès aux fichiers (Safari/iPadOS notamment). */
export type StorageMode = 'browser' | 'server' | 'indexeddb';

export interface ProjectRef {
  id: string;
  title: string;
  /** Description lisible de l'emplacement (chemin complet, nom du dossier, ou libellé fixe en mode `indexeddb`). */
  location: string;
  updatedAt: string;
}

/** Dossier cible choisi par l'utilisateur, selon le mode ; `none` pour un mode sans dossier (`indexeddb`). */
export type FolderTarget = { kind: 'handle'; handle: FileSystemDirectoryHandle } | { kind: 'path'; path: string } | { kind: 'none' };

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

/** Document à écrire sur disque, `version` alignée sur son contenu (v2 seulement s'il utilise des déformations) ; voir `stringifyProject`. */
export function serializeProject(project: Project): string {
  return stringifyProject(project);
}
