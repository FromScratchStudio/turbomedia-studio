import { addSequence, duplicateSequence, removeSequence } from '@turbomedia/core';
import { TextField } from '../components/fields';
import { HinoiaLogo, ThemeToggle } from '../components/Brand';
import { selectSequence, useEditor, useSession } from '../state/context';
import type { SaveStatus } from '../state/store';
import type { StorageMode } from '../storage/types';
import type { EditorLayout } from '../components/display';
import { DisplaySettingsFields, PopoverButton } from './DisplaySettings';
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

export type SidePanel = 'assets' | 'inspector';

interface Props {
  onClose: () => void;
  /** Disposition de l'éditeur (défaut : `desktop`). En `tablet`, barre condensée + boutons des panneaux latéraux. */
  layout?: EditorLayout;
  /** Tablette : panneaux latéraux ouverts. */
  panels?: Record<SidePanel, boolean>;
  onTogglePanel?: (panel: SidePanel) => void;
  onPreview: () => void;
  onStoryboard?: () => void;
  onExport: () => void;
  onMixer: () => void;
  onSampler: () => void;
}

export function TopBar({ onClose, onPreview, onStoryboard, onExport, onMixer, onSampler, layout = 'desktop', panels, onTogglePanel }: Props) {
  const { store, ref, mode, saveNow } = useSession();
  const project = useEditor((s) => s.project);
  const sequence = useEditor(selectSequence);
  const canUndo = useEditor((s) => s.canUndo);
  const canRedo = useEditor((s) => s.canRedo);
  const saveStatus = useEditor((s) => s.saveStatus);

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

  const back = (
    <button type="button" className="icon-button" onClick={onClose} title="Retour à l’accueil" aria-label="Retour à l’accueil">
      ←
    </button>
  );
  const title = (
    <div className="topbar__title" title={`${ref.location} · mode ${MODE_LABELS[mode]}`}>
      <TextField value={project.title} onCommit={(title) => store.updateProject((p) => ({ ...p, title: title.trim() || p.title }))} />
    </div>
  );
  const sequencePicker = (
    <select value={sequence.id} onChange={(e) => store.selectSequence(e.target.value)} aria-label="Séquence active">
      {project.sequences.map((s, i) => (
        <option key={s.id} value={s.id}>
          {i + 1}. {s.name}
        </option>
      ))}
    </select>
  );
  const saveButton = (
    <button type="button" className={`save-status save-status--${saveStatus}`} onClick={() => void saveNow()} title="Enregistrer (Ctrl+S)">
      {SAVE_LABELS[saveStatus]}
    </button>
  );
  const displayButton = (
    <PopoverButton label="🖥" title="Affichage : disposition ordinateur ou tablette, taille des commandes" className="icon-button">
      {() => <DisplaySettingsFields />}
    </PopoverButton>
  );

  if (layout === 'tablet') {
    // Tablette : l'essentiel reste visible (séquence, annuler/rétablir, panneaux, aperçu, export) ;
    // le reste passe dans le menu « ⋯ ». La barre peut passer sur deux lignes plutôt que de déborder.
    const toggle = (panel: SidePanel, icon: string, label: string, hint: string) => (
      <button type="button" className={`topbar__toggle${panels?.[panel] ? ' active' : ''}`} onClick={() => onTogglePanel?.(panel)} aria-pressed={panels?.[panel] ?? false} title={hint}>
        {icon}
        <span className="topbar__label"> {label}</span>
      </button>
    );
    return (
      <header className="topbar topbar--tablet">
        {back}
        {title}
        <div className="topbar__group">{sequencePicker}</div>
        <div className="topbar__group">
          <button type="button" className="topbar__history" onClick={() => store.undo()} disabled={!canUndo} title="Annuler (double tape à 3 doigts)" aria-label="Annuler">
            ↶
          </button>
          <button type="button" className="topbar__history" onClick={() => store.redo()} disabled={!canRedo} title="Rétablir (tape à 3 doigts)" aria-label="Rétablir">
            ↷
          </button>
        </div>
        <div className="topbar__group">
          {toggle('assets', '🗂', 'Ressources', 'Afficher/masquer les ressources (images, sons, calques à ajouter)')}
          {toggle('inspector', '🛠', 'Propriétés', 'Afficher/masquer les propriétés du calque sélectionné')}
        </div>
        <div className="spacer" />
        <button type="button" onClick={onPreview} title="Aperçu">
          ▶<span className="topbar__label"> Aperçu</span>
        </button>
        {onStoryboard && (
          <button type="button" onClick={onStoryboard} title="Retourner au storyboard">
            🧭<span className="topbar__label"> Storyboard</span>
          </button>
        )}
        <button type="button" className="primary" onClick={onExport}>
          Exporter
        </button>
        <PopoverButton label="⋯" title="Plus d’actions : séquences, mixeur, sampleur, affichage" className="icon-button topbar__more">
          {(close) => (
            <>
              <span className="popover__title">Séquence</span>
              <button type="button" className="menu-item" onClick={() => (newSequence(), close())}>
                ＋ Nouvelle séquence
              </button>
              <button type="button" className="menu-item" onClick={() => (copySequence(), close())}>
                ⧉ Dupliquer la séquence
              </button>
              <button type="button" className="menu-item" onClick={() => (deleteSequence(), close())} disabled={project.sequences.length <= 1}>
                🗑 Supprimer la séquence
              </button>
              <span className="popover__title">Outils</span>
              <button type="button" className="menu-item" onClick={() => (onMixer(), close())}>
                🎚 Mixeur audio
              </button>
              <button type="button" className="menu-item" onClick={() => (onSampler(), close())}>
                🎹 Sampleur
              </button>
              <span className="popover__title">Projet</span>
              {saveButton}
              <div className="menu-row">
                Thème <ThemeToggle />
              </div>
              <span className="popover__title">Affichage</span>
              <DisplaySettingsFields />
            </>
          )}
        </PopoverButton>
      </header>
    );
  }

  return (
    <header className="topbar">
      {back}
      <HinoiaLogo className="topbar__logo" />
      {title}

      <div className="topbar__group">
        {sequencePicker}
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
      {displayButton}
      {saveButton}
      <PopoverButton label="?" title="Raccourcis clavier" className="icon-button">
        {() => (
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
        )}
      </PopoverButton>
      <button type="button" onClick={onMixer} title="Mixeur audio : niveaux et effets par piste">
        🎚 Mixeur
      </button>
      <button type="button" onClick={onSampler} title="Sampleur : séquenceur 16 pads (échantillons ou instruments synthétiques)">
        🎹 Sampleur
      </button>
      <button type="button" onClick={onPreview} title="Aperçu (Ctrl+Entrée)">
        ▶ Aperçu
      </button>
      {onStoryboard && (
        <button type="button" onClick={onStoryboard} title="Retourner au storyboard">
          🧭 Storyboard
        </button>
      )}
      <button type="button" className="primary" onClick={onExport}>
        Exporter
      </button>
    </header>
  );
}
