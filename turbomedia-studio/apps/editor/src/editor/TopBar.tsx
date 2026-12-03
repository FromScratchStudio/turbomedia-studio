import { useState } from 'react';
import { addSequence, duplicateSequence, removeSequence } from '@turbomedia/core';
import { TextField } from '../components/fields';
import { HinoiaLogo, ThemeToggle } from '../components/Brand';
import { selectSequence, useEditor, useSession } from '../state/context';
import type { SaveStatus } from '../state/store';
import type { StorageMode } from '../storage/types';
import { SHORTCUTS } from './shortcuts';

const SAVE_LABELS: Record<SaveStatus, string> = {
  saved: '✓ Enregistré',
  pending: '● Modifications',
  saving: '… Enregistrement',
  error: '⚠ Échec de sauvegarde',
};

const MODE_LABELS: Record<StorageMode, string> = {
  server: 'serveur local',
  browser: 'navigateur',
  indexeddb: 'cet appareil',
};

interface Props {
  onClose: () => void;
  onPreview: () => void;
  onExport: () => void;
  onMixer: () => void;
  onSampler: () => void;
}

export function TopBar({ onClose, onPreview, onExport, onMixer, onSampler }: Props) {
  const { store, ref, mode, saveNow } = useSession();
  const project = useEditor((s) => s.project);
  const sequence = useEditor(selectSequence);
  const canUndo = useEditor((s) => s.canUndo);
  const canRedo = useEditor((s) => s.canRedo);
  const saveStatus = useEditor((s) => s.saveStatus);
  const [help, setHelp] = useState(false);

  const newSequence = () => {
    let id = '';
    store.updateProject((p) => {
      const result = addSequence(p);
      id = result.sequence.id;
      return result.project;
    });
    store.selectSequence(id);
  };

  const copySequence = () => {
    let id: string | undefined;
    store.updateProject((p) => {
      const result = duplicateSequence(p, sequence.id);
      id = result.sequence?.id;
      return result.project;
    });
    if (id) store.selectSequence(id);
  };

  const deleteSequence = () => {
    if (project.sequences.length <= 1) return;
    if (!confirm(`Supprimer la séquence « ${sequence.name} » ?`)) return;
    store.updateProject((p) => removeSequence(p, sequence.id));
  };

  return (
    <header className="topbar">
      <button type="button" className="icon-button" onClick={onClose} title="Retour à l’accueil">
        ←
      </button>
      <HinoiaLogo className="topbar__logo" />
      <div className="topbar__title" title={`${ref.location} · mode ${MODE_LABELS[mode]}`}>
        <TextField value={project.title} onCommit={(title) => store.updateProject((p) => ({ ...p, title: title.trim() || p.title }))} />
      </div>

      <div className="topbar__group">
        <select value={sequence.id} onChange={(e) => store.selectSequence(e.target.value)} aria-label="Séquence active">
          {project.sequences.map((s, i) => (
            <option key={s.id} value={s.id}>
              {i + 1}. {s.name}
            </option>
          ))}
        </select>
        <button type="button" onClick={newSequence} title="Nouvelle séquence">
          ＋
        </button>
        <button type="button" onClick={copySequence} title="Dupliquer la séquence">
          ⧉
        </button>
        <button type="button" onClick={deleteSequence} disabled={project.sequences.length <= 1} title="Supprimer la séquence">
          🗑
        </button>
      </div>

      <div className="topbar__group">
        <button type="button" className="topbar__history" onClick={() => store.undo()} disabled={!canUndo} title="Annuler (Ctrl+Z, ou double tape à 3 doigts)">
          ↶ Annuler
        </button>
        <button type="button" className="topbar__history" onClick={() => store.redo()} disabled={!canRedo} title="Rétablir (Ctrl+Maj+Z, ou tape à 3 doigts)">
          ↷ Rétablir
        </button>
      </div>

      <div className="spacer" />
      <ThemeToggle />
      <button type="button" className={`save-status save-status--${saveStatus}`} onClick={() => void saveNow()} title="Enregistrer (Ctrl+S)">
        {SAVE_LABELS[saveStatus]}
      </button>
      <div className="topbar__help">
        <button type="button" className="icon-button" onClick={() => setHelp((h) => !h)} title="Raccourcis clavier">
          ?
        </button>
        {help && (
          <div className="popover" onMouseLeave={() => setHelp(false)}>
            <table>
              <tbody>
                {SHORTCUTS.map(([keys, label]) => (
                  <tr key={keys}>
                    <td>
                      <kbd>{keys}</kbd>
                    </td>
                    <td>{label}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <button type="button" onClick={onMixer} title="Mixeur audio : niveaux et effets par piste">
        🎚 Mixeur
      </button>
      <button type="button" onClick={onSampler} title="Sampleur : séquenceur 16 pads (échantillons ou instruments synthétiques)">
        🎹 Sampleur
      </button>
      <button type="button" onClick={onPreview} title="Aperçu (Ctrl+Entrée)">
        ▶ Aperçu
      </button>
      <button type="button" className="primary" onClick={onExport}>
        Exporter
      </button>
    </header>
  );
}
