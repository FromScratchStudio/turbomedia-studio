import { useCallback, useEffect, useRef, useState } from 'react';
import { formatDate } from '../components/format';
import { HinoiaLogo, ThemeToggle } from '../components/Brand';
import { notify, notifyError } from '../components/notify';
import { pickDirectory } from '../storage/browserBackend';
import type { OpenedProject, ProjectRef, StorageBackend, StorageMode } from '../storage/types';
import { downloadBlob } from '../components/download';
import { exportProjects, readProjectArchive, type ArchivedProject } from '../services/projectArchive';
import { ImportArchiveDialog } from './ImportArchiveDialog';
import { ImportProjectDialog } from './ImportProjectDialog';
import { NewProjectDialog } from './NewProjectDialog';

export interface ModeAvailability {
  browser: boolean;
  server: boolean;
  indexeddb: boolean;
}

interface Props {
  backend: StorageBackend | null;
  availability: ModeAvailability;
  onModeChange: (mode: StorageMode) => void;
  onOpen: (opened: OpenedProject) => void;
}

const MODE_LABELS: Record<StorageMode, { title: string; detail: string }> = {
  browser: { title: 'Navigateur', detail: 'File System Access (Chrome, Edge)' },
  server: { title: 'Serveur local', detail: 'Node.js sur 127.0.0.1' },
  indexeddb: { title: 'Cet appareil', detail: 'Stockage interne du navigateur — iPad/Safari, entre autres' },
};

const PROJECT_TYPE_LABELS = {
  turbomedia: 'TurboMédia',
  storyboard: 'Storyboard',
} as const;

/** Vignette de couverture d'un projet ; chargée à la demande, l'accueil n'attend jamais après elle. */
function ProjectThumb({ backend, project }: { backend: StorageBackend; project: ProjectRef }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | null = null;
    setUrl(null);
    backend
      .loadCover(project)
      .then((blob) => {
        if (cancelled || !blob) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
    // `updatedAt` : la couverture a pu changer depuis le dernier enregistrement.
  }, [backend, project.id, project.updatedAt]);
  return (
    <span className={`project-card__thumb${url ? '' : ' project-card__thumb--empty'}`} aria-hidden="true">
      {url ? <img src={url} alt="" draggable={false} /> : <HinoiaLogo className="project-card__placeholder" />}
    </span>
  );
}

export function HomeScreen({ backend, availability, onModeChange, onOpen }: Props) {
  const [projects, setProjects] = useState<ProjectRef[] | null>(null);
  const [dialog, setDialog] = useState<'new' | 'import' | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  /** Projets cochés pour l'export (identifiants). */
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  /** Libellé de l'export / de la lecture d'archive en cours. */
  const [transfer, setTransfer] = useState<string | null>(null);
  const [archive, setArchive] = useState<{ name: string; projects: ArchivedProject[] } | null>(null);
  const archiveInput = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async () => {
    if (!backend) return;
    try {
      setProjects(await backend.listProjects());
    } catch (error) {
      setProjects([]);
      notifyError(error, 'Liste des projets');
    }
  }, [backend]);

  useEffect(() => {
    setProjects(null);
    setSelected(new Set());
    void refresh();
  }, [refresh]);

  // Un projet retiré de la liste ne reste pas coché.
  useEffect(() => {
    if (!projects) return;
    setSelected((s) => {
      const ids = new Set(projects.map((p) => p.id));
      const next = new Set([...s].filter((id) => ids.has(id)));
      return next.size === s.size ? s : next;
    });
  }, [projects]);

  const toggle = (id: string) =>
    setSelected((s) => {
      const next = new Set(s);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  /** Exporte les projets cochés dans UNE archive ZIP : document + tous les fichiers de chaque projet, quel que soit le mode de stockage. */
  const exportSelection = async () => {
    if (!backend || !projects) return;
    const refs = projects.filter((p) => selected.has(p.id));
    if (refs.length === 0) return;
    setTransfer('Export…');
    try {
      const result = await exportProjects(backend, refs, (done, total, title) => setTransfer(title ? `Export ${done + 1}/${total} : ${title}…` : 'Archive en cours…'));
      for (const { ref, error } of result.failed) notifyError(error, `Export de « ${ref.title} »`);
      if (result.exported.length > 0) {
        downloadBlob(result.archive, `turbomedia-projets-${new Date().toISOString().slice(0, 10)}.zip`);
        notify(`${result.exported.length} projet(s) exporté(s)`, 'success');
      }
    } catch (error) {
      notifyError(error, 'Export des projets');
    } finally {
      setTransfer(null);
    }
  };

  /** Lit l'archive choisie ; la fenêtre d'import propose ensuite de cocher les projets à recréer. */
  const readArchive = async (file: File) => {
    setTransfer('Lecture de l’archive…');
    try {
      const found = await readProjectArchive(file);
      if (found.length === 0) notify('Aucun projet TurboMédia dans cette archive.', 'error');
      else setArchive({ name: file.name, projects: found });
    } catch (error) {
      notifyError(error, 'Lecture de l’archive');
    } finally {
      setTransfer(null);
    }
  };

  const open = async (ref: ProjectRef) => {
    if (!backend) return;
    setOpening(ref.id);
    try {
      onOpen(await backend.openProject(ref));
    } catch (error) {
      notifyError(error, `Ouverture de « ${ref.title} »`);
    } finally {
      setOpening(null);
    }
  };

  const forget = async (ref: ProjectRef) => {
    if (!backend || !confirm(`Retirer « ${ref.title} » de la liste ?\nLes fichiers du projet ne sont pas supprimés.`)) return;
    try {
      await backend.forgetProject(ref);
      await refresh();
    } catch (error) {
      notifyError(error);
    }
  };

  const importExisting = async () => {
    if (!backend) return;
    if (backend.mode === 'server') return setDialog('import');
    if (backend.mode === 'indexeddb') {
      notify('Pas de dossier à importer dans ce mode : créez un nouveau projet.', 'error');
      return;
    }
    try {
      const handle = await pickDirectory();
      if (!handle) return;
      await open(await backend.importProject({ kind: 'handle', handle }));
    } catch (error) {
      notifyError(error, 'Ouverture impossible');
    }
  };

  const afterCreateOrImport = async (ref: ProjectRef) => {
    setDialog(null);
    notify(`Projet « ${ref.title} » prêt`, 'success');
    await open(ref);
  };

  return (
    <div className="home">
      <header className="home__header">
        <div className="brand">
          <HinoiaLogo className="brand__logo" />
          <div>
            <span className="brand__by">HINOIA</span>
            <h1>TurboMédia Studio</h1>
            <p className="muted">Création de séquences turbomédia pour le web</p>
          </div>
        </div>
        <div className="home__actions">
          <div className="mode-switch" role="radiogroup" aria-label="Mode de stockage">
            {(Object.keys(MODE_LABELS) as StorageMode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                role="radio"
                aria-checked={backend?.mode === mode}
                className={backend?.mode === mode ? 'active' : ''}
                disabled={!availability[mode]}
                onClick={() => onModeChange(mode)}
                title={availability[mode] ? MODE_LABELS[mode].detail : `${MODE_LABELS[mode].title} indisponible`}
              >
                {MODE_LABELS[mode].title}
                <small>{availability[mode] ? MODE_LABELS[mode].detail : 'indisponible'}</small>
              </button>
            ))}
          </div>
          <ThemeToggle />
        </div>
      </header>

      {!backend ? (
        <section className="home__empty">
          <h2>Aucun mode de stockage disponible</h2>
          <p>
            Le mode <strong>navigateur</strong> nécessite Chrome, Edge ou Opera sur une page servie en <code>https</code> ou{' '}
            <code>localhost</code>. Le mode <strong>serveur local</strong> nécessite de lancer <code>npm start</code> à la racine du
            workspace.
          </p>
        </section>
      ) : (
        <section className="home__projects">
          <div className="home__toolbar">
            <h2>Projets en cours</h2>
            <div className="spacer" />
            <button type="button" onClick={() => archiveInput.current?.click()} disabled={transfer !== null} title="Importer des projets exportés depuis un autre navigateur ou poste de travail (archive .zip)">
              ⬆ Importer des projets
            </button>
            <input
              ref={archiveInput}
              type="file"
              accept=".zip,application/zip"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = ''; // permet de rechoisir le même fichier
                if (file) void readArchive(file);
              }}
            />
            <button
              type="button"
              onClick={importExisting}
              disabled={backend?.mode === 'indexeddb'}
              title={backend?.mode === 'indexeddb' ? 'Indisponible dans ce mode (pas de dossier)' : undefined}
            >
              Ouvrir un dossier existant
            </button>
            <button type="button" className="primary" onClick={() => setDialog('new')}>
              ＋ Nouveau projet
            </button>
          </div>

          {projects !== null && projects.length > 0 && (
            <div className="home__selection" role="group" aria-label="Sélection des projets">
              <label className="checkbox" title="Cocher ou décocher tous les projets">
                <input
                  type="checkbox"
                  checked={selected.size === projects.length}
                  ref={(el) => {
                    if (el) el.indeterminate = selected.size > 0 && selected.size < projects.length;
                  }}
                  onChange={(e) => setSelected(e.target.checked ? new Set(projects.map((p) => p.id)) : new Set())}
                />
                {selected.size === projects.length ? 'Tout désélectionner' : 'Tout sélectionner'}
              </label>
              <span className="muted">{selected.size} / {projects.length} sélectionné(s)</span>
              <div className="spacer" />
              <button type="button" disabled={selected.size === 0 || transfer !== null} onClick={exportSelection} title="Télécharger les projets cochés dans une archive .zip, pour les ouvrir sur un autre navigateur ou poste de travail">
                {transfer && transfer.startsWith('Export') ? transfer : `⬇ Exporter la sélection (${selected.size})`}
              </button>
            </div>
          )}
          {projects === null && <p className="muted">Chargement…</p>}
          {projects?.length === 0 && (
            <div className="home__empty">
              <p>Aucun projet pour l’instant.</p>
              <button type="button" className="primary" onClick={() => setDialog('new')}>
                Créer un premier projet
              </button>
            </div>
          )}
          <ul className="project-grid">
            {projects?.map((ref) => (
              <li key={ref.id} className={`project-card${selected.has(ref.id) ? ' project-card--selected' : ''}`}>
                <label className="project-card__select" title="Sélectionner pour l’export">
                  <input type="checkbox" checked={selected.has(ref.id)} onChange={() => toggle(ref.id)} aria-label={`Sélectionner « ${ref.title} »`} />
                </label>
                <button type="button" className="project-card__open" onClick={() => open(ref)} disabled={opening !== null}>
                  <ProjectThumb backend={backend} project={ref} />
                  <span className="project-card__body">
                  <span className="project-card__title">{ref.title}</span>
                  <span className="project-card__meta">Type : {PROJECT_TYPE_LABELS[ref.projectType ?? 'turbomedia']}</span>
                  <span className="project-card__meta">📁 {ref.location}</span>
                  <span className="project-card__meta">Modifié le {formatDate(ref.updatedAt)}</span>
                  {opening === ref.id && <span className="project-card__meta">Ouverture…</span>}
                  </span>
                </button>
                <button type="button" className="icon-button project-card__forget" onClick={() => forget(ref)} title="Retirer de la liste">
                  ✕
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {dialog === 'new' && backend && <NewProjectDialog backend={backend} onClose={() => setDialog(null)} onCreated={afterCreateOrImport} />}
      {archive && backend && (
        <ImportArchiveDialog
          backend={backend}
          fileName={archive.name}
          projects={archive.projects}
          onClose={() => setArchive(null)}
          onDone={(imported) => {
            setArchive(null);
            if (imported.length > 0) void refresh();
          }}
        />
      )}
      {dialog === 'import' && backend && <ImportProjectDialog backend={backend} onClose={() => setDialog(null)} onImported={afterCreateOrImport} />}
    </div>
  );
}
