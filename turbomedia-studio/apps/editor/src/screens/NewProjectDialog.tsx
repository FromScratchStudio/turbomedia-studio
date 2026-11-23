import { useCallback, useState } from 'react';
import { createProject } from '@turbomedia/core';
import { Dialog } from '../components/Dialog';
import { Field, NumberField } from '../components/fields';
import { notifyError } from '../components/notify';
import { pickDirectory } from '../storage/browserBackend';
import { folderApi } from '../storage/serverBackend';
import type { FolderTarget, ProjectRef, StorageBackend } from '../storage/types';
import { FolderBrowser } from './FolderBrowser';

const FORMATS = [
  { label: 'Paysage 16:9 — 1920 × 1080', width: 1920, height: 1080 },
  { label: 'Portrait mobile 9:16 — 1080 × 1920', width: 1080, height: 1920 },
  { label: 'Carré — 1080 × 1080', width: 1080, height: 1080 },
  { label: 'Planche 4:3 — 1600 × 1200', width: 1600, height: 1200 },
] as const;

/** Nom de dossier sûr sur tous les systèmes. */
export function folderNameFor(title: string): string {
  return title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '') || 'projet-turbomedia';
}

const joinPath = (dir: string, name: string) => {
  const separator = dir.includes('\\') && !dir.includes('/') ? '\\' : '/';
  return `${dir.replace(/[\\/]+$/, '')}${separator}${name}`;
};

interface Props {
  backend: StorageBackend;
  onCreated: (ref: ProjectRef) => void;
  onClose: () => void;
}

export function NewProjectDialog({ backend, onCreated, onClose }: Props) {
  const [title, setTitle] = useState('Nouvelle séquence');
  const [size, setSize] = useState({ width: 1920, height: 1080 });
  const [subfolder, setSubfolder] = useState(true);
  const [handle, setHandle] = useState<FileSystemDirectoryHandle | null>(null);
  const [path, setPath] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const onFolderChange = useCallback((p: string) => setPath(p), []);
  const hasFolder = backend.mode === 'browser' ? handle !== null : path !== null;
  const folderName = folderNameFor(title);

  const resolveTarget = async (): Promise<FolderTarget> => {
    if (backend.mode === 'browser') {
      if (!handle) throw new Error('Choisissez un dossier');
      const dir = subfolder ? await handle.getDirectoryHandle(folderName, { create: true }) : handle;
      return { kind: 'handle', handle: dir };
    }
    if (!path) throw new Error('Choisissez un dossier');
    if (!subfolder) return { kind: 'path', path };
    const target = joinPath(path, folderName);
    await folderApi.mkdir(target);
    return { kind: 'path', path: target };
  };

  const create = async () => {
    setBusy(true);
    try {
      const project = createProject({ title, width: size.width, height: size.height });
      onCreated(await backend.createProject(await resolveTarget(), project));
    } catch (error) {
      notifyError(error, 'Création impossible');
    } finally {
      setBusy(false);
    }
  };

  const formatValue = FORMATS.findIndex((f) => f.width === size.width && f.height === size.height);

  return (
    <Dialog
      title="Nouveau projet"
      onClose={onClose}
      wide={backend.mode === 'server'}
      footer={
        <>
          <button type="button" onClick={onClose}>
            Annuler
          </button>
          <button type="button" className="primary" disabled={!hasFolder || !title.trim() || busy} onClick={create}>
            {busy ? 'Création…' : 'Créer le projet'}
          </button>
        </>
      }
    >
      <Field label="Titre">
        <input autoFocus type="text" value={title} onChange={(e) => setTitle(e.target.value)} />
      </Field>
      <Field label="Format de scène">
        <select
          value={formatValue}
          onChange={(e) => {
            const format = FORMATS[Number(e.target.value)];
            if (format) setSize({ width: format.width, height: format.height });
          }}
        >
          {FORMATS.map((f, i) => (
            <option key={f.label} value={i}>
              {f.label}
            </option>
          ))}
          {formatValue < 0 && <option value={-1}>Personnalisé</option>}
        </select>
      </Field>
      <div className="field-row">
        <Field label="Largeur">
          <NumberField value={size.width} min={16} max={8192} precision={0} onCommit={(width) => setSize((s) => ({ ...s, width }))} suffix="px" />
        </Field>
        <Field label="Hauteur">
          <NumberField value={size.height} min={16} max={8192} precision={0} onCommit={(height) => setSize((s) => ({ ...s, height }))} suffix="px" />
        </Field>
      </div>

      <Field label="Répertoire cible">
        {backend.mode === 'browser' ? (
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
              Choisir un dossier…
            </button>
            <span className="muted">{handle ? `📁 ${handle.name}` : 'Aucun dossier choisi'}</span>
          </div>
        ) : (
          <FolderBrowser onChange={onFolderChange} />
        )}
      </Field>
      <label className="checkbox">
        <input type="checkbox" checked={subfolder} onChange={(e) => setSubfolder(e.target.checked)} />
        Créer un sous-dossier « {folderName} »
      </label>
    </Dialog>
  );
}
