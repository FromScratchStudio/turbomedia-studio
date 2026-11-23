import { PROJECT_FILE, type Project } from '@turbomedia/core';
import { serializeProject, type ProjectFiles } from '../storage/types';
import type { EditorStore } from './store';

const DEBOUNCE_MS = 700;

/** Sauvegarde automatique du fichier projet après chaque modification (avec anti-rebond). */
export class Autosaver {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private lastSaved: Project;
  private running: Promise<void> = Promise.resolve();

  constructor(
    private readonly store: EditorStore,
    private readonly files: ProjectFiles,
    private readonly onError: (error: unknown) => void,
  ) {
    this.lastSaved = store.getState().project;
  }

  /** Surveille les modifications ; renvoie la fonction d'arrêt (idempotent, compatible StrictMode). */
  attach(): () => void {
    const unsubscribe = this.store.subscribe(() => {
      if (this.store.getState().project !== this.lastSaved) this.schedule();
    });
    return () => {
      unsubscribe();
      if (this.timer) clearTimeout(this.timer);
      this.timer = null;
    };
  }

  get hasPendingChanges(): boolean {
    return this.store.getState().project !== this.lastSaved;
  }

  /** Sauvegarde immédiatement si nécessaire ; les appels concurrents sont sérialisés. */
  flush(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.running = this.running.then(() => this.save());
    return this.running;
  }

  private schedule(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), DEBOUNCE_MS);
  }

  private async save(): Promise<void> {
    const project = this.store.getState().project;
    if (project === this.lastSaved) return;
    this.store.setSaveStatus('saving');
    try {
      await this.files.writeText(PROJECT_FILE, serializeProject({ ...project, updatedAt: new Date().toISOString() }));
      this.lastSaved = project;
      this.store.setSaveStatus(this.hasPendingChanges ? 'pending' : 'saved');
    } catch (error) {
      this.store.setSaveStatus('error');
      this.onError(error);
    }
  }
}
