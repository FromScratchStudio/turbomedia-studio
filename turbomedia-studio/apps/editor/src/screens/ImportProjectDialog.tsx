import { useCallback, useState } from 'react';
import { Dialog } from '../components/Dialog';
import { notifyError } from '../components/notify';
import { FolderBrowser } from './FolderBrowser';
import type { FolderListing } from '../storage/serverBackend';
import type { ProjectRef, StorageBackend } from '../storage/types';

interface Props {
  backend: StorageBackend;
  onImported: (ref: ProjectRef) => void;
  onClose: () => void;
}

/** Mode serveur : choix d'un dossier contenant déjà un projet (le mode navigateur passe par le sélecteur natif). */
export function ImportProjectDialog({ backend, onImported, onClose }: Props) {
  const [current, setCurrent] = useState<FolderListing | null>(null);
  const onChange = useCallback((_: string, listing: FolderListing) => setCurrent(listing), []);

  const importIt = async () => {
    if (!current) return;
    try {
      onImported(await backend.importProject({ kind: 'path', path: current.path }));
    } catch (error) {
      notifyError(error, 'Ouverture impossible');
    }
  };

  return (
    <Dialog
      title="Ouvrir un dossier projet"
      wide
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose}>
            Annuler
          </button>
          <button type="button" className="primary" disabled={!current?.isProject} onClick={importIt}>
            Ouvrir ce projet
          </button>
        </>
      }
    >
      <FolderBrowser onChange={onChange} />
    </Dialog>
  );
}
