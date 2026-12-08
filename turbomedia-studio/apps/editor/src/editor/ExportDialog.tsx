import { useState } from 'react';
import { EXPORT_DIR, setProjectAnnotations } from '@turbomedia/core';
import type { PlayerTheme } from '@turbomedia/player';
import { Dialog } from '../components/Dialog';
import { downloadBlob } from '../components/download';
import { Field } from '../components/fields';
import { notify, notifyError } from '../components/notify';
import { exportProject, type ExportOptions, type ExportResult } from '../services/exporter';
import { createZip } from '../services/zip';
import { folderNameFor } from '../screens/NewProjectDialog';
import { useEditor, useSession } from '../state/context';
import { AnnotationsToggle } from './Inspector';

export function ExportDialog({ onClose }: { onClose: () => void }) {
  const { store, files, ref, mode, saveNow } = useSession();
  const [options, setOptions] = useState<ExportOptions>({ mode: 'step', controls: true, startOverlay: true, theme: 'dark' });
  const [busy, setBusy] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [result, setResult] = useState<ExportResult | null>(null);
  const set = (patch: Partial<ExportOptions>) => setOptions((o) => ({ ...o, ...patch }));
  const annotations = useEditor((s) => s.project.annotations !== false);

  const run = async () => {
    setBusy(true);
    try {
      await saveNow();
      const exported = await exportProject(store.getState().project, files, options);
      setResult(exported);
      if (exported.missing.length > 0) notify(`Ressources manquantes : ${exported.missing.join(', ')}`, 'error');
      else notify('Export terminé', 'success');
    } catch (error) {
      notifyError(error, 'Export');
    } finally {
      setBusy(false);
    }
  };

  const copySnippet = async () => {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(result.snippet);
      notify('Code d’intégration copié', 'success');
    } catch {
      notify('Copie impossible : sélectionnez le texte manuellement', 'error');
    }
  };

  /** Mode `indexeddb` : les fichiers de l'export vivent dans IndexedDB, sans dossier sur le disque —
   *  seul moyen de les récupérer est de les réempaqueter en zip et de déclencher un téléchargement. */
  const downloadZip = async () => {
    if (!result) return;
    setDownloading(true);
    try {
      const entries = await Promise.all(
        result.files.map(async (path) => ({ path, data: await files.readBlob(`${result.folder}/${path}`) })),
      );
      const zip = await createZip(entries);
      downloadBlob(zip, `${folderNameFor(store.getState().project.title)}.zip`);
    } catch (error) {
      notifyError(error, 'Téléchargement');
    } finally {
      setDownloading(false);
    }
  };

  return (
    <Dialog
      title="Exporter pour le web"
      onClose={onClose}
      wide
      footer={
        <>
          <button type="button" onClick={onClose}>
            Fermer
          </button>
          <button type="button" className="primary" onClick={run} disabled={busy}>
            {busy ? 'Export…' : result ? 'Exporter à nouveau' : 'Exporter'}
          </button>
        </>
      }
    >
      <p>
        L’export est écrit dans le sous-dossier <code>{EXPORT_DIR}/</code> du projet (<code>{ref.location}</code>) : JSON de représentation, ressources utilisées,
        moteur de rendu autonome et page de démonstration.
      </p>
      <div className="field-row">
        <Field label="Lecture par défaut">
          <select value={options.mode} onChange={(e) => set({ mode: e.target.value as ExportOptions['mode'] })}>
            <option value="step">Pas à pas (clic pour avancer)</option>
            <option value="continuous">Continue</option>
          </select>
        </Field>
        <Field label="Thème du lecteur">
          <select
            value={options.theme ?? 'dark'}
            onChange={(e) => set({ theme: e.target.value as PlayerTheme })}
            title="Habillage du lecteur (bandes, contrôles, logo) ; la scène elle-même ne change pas. Le spectateur peut aussi basculer avec ☀/☾."
          >
            <option value="auto">Automatique (thème du système)</option>
            <option value="dark">Sombre</option>
            <option value="light">Clair</option>
          </select>
        </Field>
      </div>
      <label className="checkbox">
        <input type="checkbox" checked={options.controls} onChange={(e) => set({ controls: e.target.checked })} />
        Barre de navigation (précédent / suivant / plein écran)
      </label>
      <label className="checkbox">
        <input type="checkbox" checked={options.startOverlay} onChange={(e) => set({ startOverlay: e.target.checked })} />
        Écran « lecture » initial (nécessaire pour autoriser le son dans les navigateurs)
      </label>
      {/* Réglage du projet (aussi dans l'inspecteur, « Fonctions du lecteur ») : il voyage avec le JSON exporté. */}
      <AnnotationsToggle enabled={annotations} onChange={(enabled) => store.updateProject((p) => setProjectAnnotations(p, enabled))} />

      {result && (
        <div className="export-result">
          <h4>Fichiers produits</h4>
          <ul className="file-list">
            {result.files.map((f) => (
              <li key={f}>
                <code>
                  {result.folder}/{f}
                </code>
              </li>
            ))}
          </ul>
          {mode === 'indexeddb' && (
            <>
              <p className="hint">
                Ce projet est stocké dans ce navigateur (IndexedDB) : il n’y a pas de dossier sur le disque. Téléchargez une archive
                contenant tout le dossier <code>{result.folder}/</code>, à décompresser puis à déposer sur votre hébergeur.
              </p>
              <button type="button" className="primary" onClick={downloadZip} disabled={downloading}>
                {downloading ? 'Préparation du zip…' : '⬇ Télécharger (.zip)'}
              </button>
            </>
          )}

          <h4>Intégration dans une page HTML</h4>
          <p className="hint">Copiez le contenu de <code>{result.folder}/</code> sur votre site, puis collez ce code là où la séquence doit apparaître :</p>
          <pre className="snippet">{result.snippet}</pre>
          <button type="button" onClick={copySnippet}>
            Copier le code
          </button>
          <p className="hint">
            API JavaScript : <code>TurboMedia.mount(element, 'sequence.json', {'{'} mode: 'step' {'}'})</code> renvoie une promesse de player (
            <code>next()</code>, <code>prev()</code>, <code>play()</code>, <code>pause()</code>, <code>on('step', …)</code>).
          </p>
        </div>
      )}
    </Dialog>
  );
}
