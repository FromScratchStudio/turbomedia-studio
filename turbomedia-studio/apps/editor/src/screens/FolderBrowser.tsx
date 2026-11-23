import { useCallback, useEffect, useRef, useState } from 'react';
import { folderApi, type FolderListing } from '../storage/serverBackend';
import { notifyError } from '../components/notify';

interface FolderBrowserProps {
  /** Dossier courant sélectionné (chemin absolu). */
  onChange: (path: string, listing: FolderListing) => void;
}

const LAST_FOLDER_KEY = 'tm.lastFolder';

/** Navigateur de dossiers du mode serveur (le navigateur ne peut pas fournir de chemin absolu). */
export function FolderBrowser({ onChange }: FolderBrowserProps) {
  const [listing, setListing] = useState<FolderListing | null>(null);
  const [pathInput, setPathInput] = useState('');
  const [newFolder, setNewFolder] = useState<string | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const navigate = useCallback(
    async (path: string, silent = false): Promise<boolean> => {
      try {
        const next = await folderApi.list(path);
        setListing(next);
        setPathInput(next.path);
        localStorage.setItem(LAST_FOLDER_KEY, next.path);
        onChangeRef.current(next.path, next);
        return true;
      } catch (error) {
        if (!silent) notifyError(error);
        return false;
      }
    },
    [],
  );

  // Ouverture sur le dernier dossier utilisé, sinon sur le dossier personnel.
  useEffect(() => {
    const start = async () => {
      const last = localStorage.getItem(LAST_FOLDER_KEY);
      if (last && (await navigate(last, true))) return;
      try {
        await navigate((await folderApi.home()).path);
      } catch (error) {
        notifyError(error);
      }
    };
    void start();
  }, [navigate]);

  const createFolder = async () => {
    if (!listing || !newFolder?.trim()) return;
    const separator = listing.path.includes('\\') ? '\\' : '/';
    const target = `${listing.path.replace(/[\\/]+$/, '')}${separator}${newFolder.trim()}`;
    try {
      await folderApi.mkdir(target);
      setNewFolder(null);
      await navigate(target);
    } catch (error) {
      notifyError(error, 'Création du dossier');
    }
  };

  return (
    <div className="folder-browser">
      <div className="folder-browser__bar">
        <button type="button" disabled={!listing?.parent} onClick={() => listing?.parent && navigate(listing.parent)} title="Dossier parent">
          ↑
        </button>
        <input
          type="text"
          value={pathInput}
          onChange={(e) => setPathInput(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && navigate(pathInput)}
          aria-label="Chemin du dossier"
        />
        <button type="button" onClick={() => setNewFolder('')} title="Nouveau dossier">
          ＋
        </button>
      </div>
      {newFolder !== null && (
        <div className="folder-browser__new">
          <input autoFocus placeholder="Nom du nouveau dossier" value={newFolder} onChange={(e) => setNewFolder(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && createFolder()} />
          <button type="button" onClick={createFolder}>
            Créer
          </button>
          <button type="button" onClick={() => setNewFolder(null)}>
            Annuler
          </button>
        </div>
      )}
      <ul className="folder-browser__list">
        {listing?.folders.map((f) => (
          <li key={f.path}>
            <button type="button" onDoubleClick={() => navigate(f.path)} onClick={() => navigate(f.path)}>
              📁 {f.name}
            </button>
          </li>
        ))}
        {listing && listing.folders.length === 0 && <li className="muted">Aucun sous-dossier</li>}
      </ul>
      {listing?.isProject && <p className="hint">Ce dossier contient déjà un projet turbomédia.</p>}
    </div>
  );
}
