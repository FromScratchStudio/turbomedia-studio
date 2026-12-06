import { useCallback, useState } from 'react';
import { Dialog } from '../components/Dialog';
import { notify, notifyError } from '../components/notify';
import { pickDirectory } from '../storage/browserBackend';
import { folderApi } from '../storage/serverBackend';
import type { FolderTarget, ProjectRef, StorageBackend } from '../storage/types';
import { FolderTakenError, importProjects, type ArchivedProject } from '../services/projectArchive';
import { FolderBrowser } from './FolderBrowser';

const joinPath = (dir: string, name: string) => {
  const backslash = String.fromCharCode(92);
  const separator = dir.includes(backslash) && !dir.includes('/') ? backslash : '/';
  return `${dir.replace(/[\\/]+$/, '')}${separator}${name}`;
};

interface Props {
  backend: StorageBackend;
  fileName: string;
  projects: ArchivedProject[];
  onDone: (imported: ProjectRef[]) => void;
  onClose: () => void;
}

/**
 * Import d'une archive de projets : on coche ceux à importer, puis (modes navigateur et serveur) on choisit le
 * dossier dans lequel créer un sous-dossier par projet. En mode « cet appareil », rien à choisir.
 */
export function ImportArchiveDialog({ backend, fileName, projects, onDone, onClose }: Props) {
  const [selected, setSelected] = useState<Set<number>>(() => new Set(projects.map((_, i) => i)));
  const [handle, setHandle] = useState<FileSystemDirectoryHandle | null>(null);
  const [path, setPath] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const onFolderChange = useCallback((p: string) => setPath(p), []);
  const hasFolder = backend.mode === 'indexeddb' ? true : backend.mode === 'browser' ? handle !== null : path !== null;
  const toggle = (index: number) =>
    setSelected((s) => {
      const next = new Set(s);
      if (!next.delete(index)) next.add(index);
      return next;
    });

  const makeTarget = async (name: string): Promise<FolderTarget> => {
    if (backend.mode === 'indexeddb') return { kind: 'none' };
    if (backend.mode === 'browser') {
      if (!handle) throw new Error('Choisissez un dossier');
      const exists = await handle.getDirectoryHandle(name).then(() => true, () => false);
      if (exists) throw new FolderTakenError(name);
      return { kind: 'handle', handle: await handle.getDirectoryHandle(name, { create: true }) };
    }
    if (!path) throw new Error('Choisissez un dossier');
    const target = joinPath(path, name);
    const exists = await folderApi.list(target).then(() => true, () => false);
    if (exists) throw new FolderTakenError(name);
    await folderApi.mkdir(target);
    return { kind: 'path', path: target };
  };

  const run = async () => {
    const chosen = projects.filter((_, i) => selected.has(i));
    setBusy('Import…');
    try {
      const result = await importProjects(backend, chosen, makeTarget, (done, total, title) => setBusy(title ? `Import ${done + 1}/${total} : ${title}…` : 'Import terminé'));
      for (const { project, error } of result.failed) notifyError(error, `Import de « ${project.title} »`);
      if (result.imported.length > 0) notify(`${result.imported.length} projet(s) importé(s)`, 'success');
      onDone(result.imported);
    } finally {
      setBusy(null);
    }
  };

  return (
    <Dialog
      title="Importer des projets"
      onClose={onClose}
      wide={backend.mode === 'server'}
      footer={
        <>
          <button type="button" onClick={onClose} disabled={busy !== null}>
            Annuler
          </button>
          <button type="button" className="primary" disabled={selected.size === 0 || !hasFolder || busy !== null} onClick={run}>
            {busy ?? `Importer ${selected.size} projet(s)`}
          </button>
        </>
      }
    >
      <p className="muted">
        Archive « {fileName} » : {projects.length} projet(s). Chaque projet est recréé comme un nouveau projet ; aucun projet existant n’est remplacé.
      </p>
      <div className="archive-select__bar">
        <button type="button" onClick={() => setSelected(new Set(projects.map((_, i) => i)))}>
          Tout sélectionner
        </button>
        <button type="button" onClick={() => setSelected(new Set())}>
          Tout désélectionner
        </button>
      </div>
      <ul className="archive-select">
        {projects.map((project, i) => (
          <li key={i}>
            <label className="checkbox">
              <input type="checkbox" checked={selected.has(i)} onChange={() => toggle(i)} />
              <strong>{project.title}</strong> <span className="muted">· {project.files.length} fichier(s)</span>
            </label>
          </li>
        ))}
      </ul>
      {backend.mode === 'indexeddb' ? (
        <p className="hint">Les projets seront stockés dans ce navigateur (IndexedDB).</p>
      ) : backend.mode === 'browser' ? (
        <div className="folder-pick">
          <button
            type="button"
            onClick={async () => {
              try {
                const picked = await pickDirectory();
                if (picked) setHandle(picked);
              } catch (error) {
                notifyError(error);
              }
            }}
          >
            Choisir le dossier d’accueil…
          </button>
          <span className="muted">{handle ? `📁 ${handle.name} (un sous-dossier par projet)` : 'Aucun dossier choisi'}</span>
        </div>
      ) : (
        <FolderBrowser onChange={onFolderChange} />
      )}
    </Dialog>
  );
}
