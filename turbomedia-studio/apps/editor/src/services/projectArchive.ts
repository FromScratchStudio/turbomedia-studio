import { createId, parseProject, PROJECT_FILE, type Project } from '@turbomedia/core';
import type { FolderTarget, ProjectRef, StorageBackend } from '../storage/types';
import { serializeProject } from '../storage/types';
import { createZip, readZip, type ZipEntryInput, type ZipEntryOutput } from './zip';

/** Identifie l'archive dans son fichier d'information (`turbomedia-projets.json`). */
export const ARCHIVE_FORMAT = 'turbomedia-projects';
export const ARCHIVE_INFO_FILE = 'turbomedia-projets.json';

/** Nom de dossier sûr sur tous les systèmes (même règle que la création d'un projet). */
export function safeFolderName(title: string): string {
  return title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '') || 'projet-turbomedia';
}

/**
 * Fichiers du dossier projet qui ne partent pas dans l'archive : le dossier `export/` (reproduit à volonté
 * depuis le projet), les dossiers de dépendances/versionnement et les fichiers cachés à la racine.
 */
export function isArchivable(path: string): boolean {
  const first = path.split('/')[0] ?? '';
  return first !== 'export' && first !== 'node_modules' && !first.startsWith('.');
}

/** Un nom par titre, tous distincts (« Titre », « Titre (2) »…), sans tenir compte de la casse. */
export function uniqueFolderNames(titles: readonly string[]): string[] {
  const used = new Set<string>();
  return titles.map((title) => {
    const base = safeFolderName(title);
    let name = base;
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base} (${n})`;
    used.add(name.toLowerCase());
    return name;
  });
}

export interface ExportResult {
  archive: Blob;
  exported: ProjectRef[];
  failed: { ref: ProjectRef; error: unknown }[];
}

/**
 * Archive intégrale (un seul `.zip`) des projets donnés, quel que soit le mode de stockage : le document projet
 * ET tous les fichiers de son dossier (images, sons, vidéos, polices, sauvegardes de remplacement…). Un projet
 * illisible (accès au dossier refusé, fichier manquant) est signalé sans interrompre les autres.
 */
export async function exportProjects(backend: StorageBackend, refs: readonly ProjectRef[], onProgress?: (done: number, total: number, title: string) => void): Promise<ExportResult> {
  const folders = uniqueFolderNames(refs.map((r) => r.title));
  const entries: ZipEntryInput[] = [];
  const exported: ProjectRef[] = [];
  const failed: ExportResult['failed'] = [];

  for (const [index, ref] of refs.entries()) {
    onProgress?.(index, refs.length, ref.title);
    const folder = folders[index]!;
    let opened;
    try {
      opened = await backend.openProject(ref);
      const paths = (await opened.files.listFiles()).filter(isArchivable);
      if (!paths.includes(PROJECT_FILE)) paths.push(PROJECT_FILE);
      const mine: ZipEntryInput[] = [];
      for (const path of paths) {
        // Le document est écrit tel que l'éditeur le sauvegarderait ; les autres fichiers sont recopiés octet pour octet.
        const data = path === PROJECT_FILE ? new Blob([serializeProject(opened.project)], { type: 'application/json' }) : await opened.files.readBlob(path);
        mine.push({ path: `${folder}/${path}`, data });
      }
      entries.push(...mine);
      exported.push(ref);
    } catch (error) {
      failed.push({ ref, error });
    } finally {
      opened?.files.dispose();
    }
  }
  onProgress?.(refs.length, refs.length, '');

  const info = { format: ARCHIVE_FORMAT, version: 1, exportedAt: new Date().toISOString(), projects: exported.map((ref, i) => ({ folder: folders[refs.indexOf(ref)] ?? folders[i], title: ref.title })) };
  entries.push({ path: ARCHIVE_INFO_FILE, data: new Blob([JSON.stringify(info, null, 2)], { type: 'application/json' }) });
  return { archive: await createZip(entries), exported, failed };
}

/** Un projet trouvé dans une archive, prêt à être importé. */
export interface ArchivedProject {
  /** Dossier de l'archive qui le contient (`''` : à la racine). */
  folder: string;
  title: string;
  document: Project;
  /** Autres fichiers du projet, chemins relatifs au dossier projet. */
  files: { path: string; entry: ZipEntryOutput }[];
}

/**
 * Projets contenus dans une archive : chaque dossier qui contient un fichier projet, qu'elle vienne de cette
 * fonction ou d'un zip fait à la main (un seul projet à la racine, ou un dossier par projet).
 */
export async function readProjectArchive(archive: Blob): Promise<ArchivedProject[]> {
  const entries = await readZip(archive);
  const roots = entries
    .filter((e) => e.path === PROJECT_FILE || e.path.endsWith(`/${PROJECT_FILE}`))
    .map((e) => e.path.slice(0, e.path.length - PROJECT_FILE.length))
    // Un projet n'est pas imbriqué dans un autre : on garde le dossier le moins profond d'une branche.
    .filter((root, _, all) => !all.some((other) => other !== root && root.startsWith(other)));
  const projects: ArchivedProject[] = [];
  for (const root of roots) {
    const mine = entries.filter((e) => e.path.startsWith(root));
    const projectEntry = mine.find((e) => e.path === `${root}${PROJECT_FILE}`)!;
    const document = parseProject(JSON.parse(await (await projectEntry.read()).text()));
    projects.push({
      folder: root.replace(/\/$/, ''),
      title: document.title,
      document,
      files: mine.filter((e) => e !== projectEntry).map((e) => ({ path: e.path.slice(root.length), entry: e })),
    });
  }
  return projects;
}

/** Le dossier cible existe déjà : l'import essaie le nom suivant. */
export class FolderTakenError extends Error {}

export interface ImportResult {
  imported: ProjectRef[];
  failed: { project: ArchivedProject; error: unknown }[];
}

/**
 * Recrée chaque projet dans le mode de stockage courant (nouveau projet, nouvel identifiant : un import ne
 * remplace jamais un projet existant). `makeTarget(nom)` fournit le dossier cible, ou lève `FolderTakenError`
 * s'il est déjà pris — l'import essaie alors « nom (2) », « nom (3) »…
 */
export async function importProjects(
  backend: StorageBackend,
  projects: readonly ArchivedProject[],
  makeTarget: (folderName: string) => Promise<FolderTarget>,
  onProgress?: (done: number, total: number, title: string) => void,
): Promise<ImportResult> {
  const imported: ProjectRef[] = [];
  const failed: ImportResult['failed'] = [];
  for (const [index, project] of projects.entries()) {
    onProgress?.(index, projects.length, project.title);
    try {
      const base = safeFolderName(project.title);
      let target: FolderTarget | undefined;
      for (let n = 1; !target && n <= 99; n++) {
        try {
          target = await makeTarget(n === 1 ? base : `${base} (${n})`);
        } catch (error) {
          if (!(error instanceof FolderTakenError)) throw error;
        }
      }
      if (!target) throw new Error('Aucun nom de dossier libre');
      // Nouvel identifiant : le mode « cet appareil » s'en sert comme clé de stockage, un import écraserait sinon le projet d'origine.
      const ref = await backend.createProject(target, { ...project.document, id: createId() });
      const opened = await backend.openProject(ref);
      try {
        for (const { path, entry } of project.files) {
          if (!isArchivable(path)) continue;
          await opened.files.writeBlob(path, await entry.read());
        }
      } finally {
        opened.files.dispose();
      }
      imported.push(ref);
    } catch (error) {
      failed.push({ project, error });
    }
  }
  onProgress?.(projects.length, projects.length, '');
  return { imported, failed };
}
