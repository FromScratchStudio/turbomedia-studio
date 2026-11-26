import { TurboMediaPlayer, type PlayerOptions, type PlayerState } from './player';
import { injectCatalogStyles } from './styles';

export interface CatalogProject {
  id: string;
  title: string;
  description?: string;
  /** URL (relative ou absolue) du `sequence.json` de ce projet. */
  path: string;
}

export interface CatalogManifest {
  title?: string;
  projects: CatalogProject[];
}

export interface CatalogOptions extends Omit<PlayerOptions, 'sequence' | 'baseUrl'> {
  /** Projet sélectionné au chargement (id ou index). Par défaut : le premier du catalogue. */
  select?: string | number;
}

export type CatalogEvent = 'catalogload' | 'projectchange' | 'error';

interface CatalogEventDetail {
  catalogload: CatalogManifest;
  projectchange: { project: CatalogProject; player: TurboMediaPlayer };
  error: Error;
}

type Listener<E extends CatalogEvent> = (detail: CatalogEventDetail[E]) => void;

/**
 * Widget auto-suffisant : liste de projets + onglets de séquence + lecteur + barre d'état.
 * Ne récupère que les métadonnées du catalogue au départ ; le contenu de chaque projet n'est
 * chargé qu'au moment où l'utilisateur le sélectionne (`fetch` unique par projet, réutilisé à la
 * fois pour construire les onglets de séquence et pour monter le lecteur).
 */
export class TurboMediaCatalog {
  readonly root: HTMLDivElement;
  private readonly sidebar: HTMLDivElement;
  private readonly title: HTMLHeadingElement;
  private readonly tabs: HTMLDivElement;
  private readonly host: HTMLDivElement;
  private readonly status: HTMLParagraphElement;
  private readonly listeners = new Map<CatalogEvent, Set<Listener<CatalogEvent>>>();

  private player: TurboMediaPlayer | null = null;
  private manifest: CatalogManifest | null = null;
  private projectData: { sequences: { name?: string }[] } | null = null;
  private currentProjectId: string | null = null;
  /** URL résolue du catalogue lui-même : base de résolution des chemins relatifs de `project.path`. */
  private catalogUrl: string | null = null;
  private destroyed = false;

  /** Charge le catalogue (URL de `catalog.json`) puis monte le widget dans `container`. */
  static async load(container: HTMLElement | string, catalogUrl: string, options: CatalogOptions = {}): Promise<TurboMediaCatalog> {
    const el = typeof container === 'string' ? document.querySelector<HTMLElement>(container) : container;
    if (!el) throw new Error(`TurboMedia.catalog : conteneur introuvable (${String(container)})`);
    const instance = new TurboMediaCatalog(el, options);
    await instance.loadManifest(catalogUrl);
    return instance;
  }

  private constructor(
    container: HTMLElement,
    private readonly options: CatalogOptions,
  ) {
    const doc = container.ownerDocument;
    injectCatalogStyles(doc);

    this.root = doc.createElement('div');
    this.root.className = 'tm-catalog';

    this.sidebar = doc.createElement('div');
    this.sidebar.className = 'tm-catalog__sidebar';

    const main = doc.createElement('div');
    main.className = 'tm-catalog__main';

    this.title = doc.createElement('h3');
    this.tabs = doc.createElement('div');
    this.tabs.className = 'tm-catalog__tabs';
    this.host = doc.createElement('div');
    this.host.className = 'tm-catalog__host';
    this.status = doc.createElement('p');
    this.status.className = 'tm-catalog__status';

    main.append(this.title, this.tabs, this.host, this.status);
    this.root.append(this.sidebar, main);
    container.innerHTML = '';
    container.appendChild(this.root);
    this.setStatus('Chargement du catalogue…');
  }

  on<E extends CatalogEvent>(event: E, listener: Listener<E>): () => void {
    const set = this.listeners.get(event) ?? new Set<Listener<CatalogEvent>>();
    set.add(listener as Listener<CatalogEvent>);
    this.listeners.set(event, set);
    return () => set.delete(listener as Listener<CatalogEvent>);
  }

  /** Sélectionne un projet du catalogue par id ou par index. */
  async select(idOrIndex: string | number): Promise<void> {
    const projects = this.manifest?.projects ?? [];
    const project = typeof idOrIndex === 'number' ? projects[idOrIndex] : projects.find((p) => p.id === idOrIndex);
    if (!project) throw new Error(`TurboMedia.catalog : projet introuvable (${String(idOrIndex)})`);
    await this.openProject(project);
  }

  /** Le lecteur actuellement monté (ou `undefined` avant toute sélection / après destruction). */
  get currentPlayer(): TurboMediaPlayer | undefined {
    return this.player ?? undefined;
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.player?.destroy();
    this.player = null;
    this.listeners.clear();
    this.root.remove();
  }

  // ─── Chargement ────────────────────────────────────────────────────────────

  private async loadManifest(catalogUrl: string): Promise<void> {
    try {
      const url = new URL(catalogUrl, document.baseURI).href;
      this.catalogUrl = url;
      const response = await fetch(url);
      if (!response.ok) throw new Error(`TurboMedia.catalog : impossible de charger ${url} (${response.status})`);
      this.manifest = await response.json();
      this.renderProjectList();
      this.emit('catalogload', this.manifest!);
      this.setStatus(this.manifest!.projects.length > 0 ? 'Choisissez un projet.' : 'Catalogue vide.');
      const initial = this.options.select ?? 0;
      if (this.manifest!.projects.length > 0) await this.select(initial);
    } catch (error) {
      this.fail(error);
    }
  }

  /**
   * Un seul `fetch` par projet, réutilisé à la fois pour construire les onglets de séquence
   * (métadonnées) et pour monter le lecteur (contenu) — rien n'est chargé avant la sélection.
   */
  private async openProject(project: CatalogProject): Promise<void> {
    if (this.currentProjectId === project.id) return;
    this.currentProjectId = project.id;
    this.markActiveProject(project.id);
    this.title.textContent = project.title;
    this.tabs.innerHTML = '';
    this.setStatus(`Chargement de « ${project.title} »…`);

    try {
      // Résolu par rapport à l'URL du catalogue lui-même, pas à celle de la page qui l'embarque :
      // un chemin relatif dans catalog.json désigne un fichier à côté de catalog.json.
      const projectUrl = new URL(project.path, this.catalogUrl ?? document.baseURI).href;
      const response = await fetch(projectUrl);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      this.projectData = data;

      this.player?.destroy();
      this.player = await TurboMediaPlayer.load(this.host, data, {
        // Les chemins d'assets relatifs du projet se résolvent depuis son propre dossier,
        // pas depuis celui de la page qui embarque le catalogue.
        ...this.options,
        baseUrl: projectUrl,
      });
      this.renderSequenceTabs(data.sequences ?? []);
      this.bindPlayerStatus(project);
      this.emit('projectchange', { project, player: this.player });
    } catch (error) {
      this.currentProjectId = null;
      this.fail(error);
    }
  }

  // ─── Rendu ──────────────────────────────────────────────────────────────────

  private renderProjectList(): void {
    this.sidebar.innerHTML = '';
    for (const project of this.manifest?.projects ?? []) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'tm-catalog__item';
      button.dataset['projectId'] = project.id;
      const strong = document.createElement('strong');
      strong.textContent = project.title;
      button.appendChild(strong);
      if (project.description) {
        const small = document.createElement('small');
        small.textContent = project.description;
        button.appendChild(small);
      }
      button.addEventListener('click', () => void this.select(project.id).catch((error) => this.fail(error)));
      this.sidebar.appendChild(button);
    }
  }

  private markActiveProject(id: string): void {
    for (const button of this.sidebar.querySelectorAll<HTMLButtonElement>('.tm-catalog__item')) {
      button.classList.toggle('tm-catalog__item--active', button.dataset['projectId'] === id);
    }
  }

  private renderSequenceTabs(sequences: { name?: string }[]): void {
    this.tabs.innerHTML = '';
    sequences.forEach((sequence, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset['index'] = String(index);
      button.textContent = sequence.name || `Séquence ${index + 1}`;
      button.addEventListener('click', () => this.player?.goToSequence(index));
      this.tabs.appendChild(button);
    });
    this.markActiveSequence(0);
  }

  private markActiveSequence(index: number): void {
    for (const button of this.tabs.querySelectorAll<HTMLButtonElement>('button')) {
      button.classList.toggle('tm-catalog__tab--active', Number(button.dataset['index']) === index);
    }
  }

  private bindPlayerStatus(project: CatalogProject): void {
    const player = this.player;
    if (!player) return;
    const update = (state: PlayerState) => {
      this.markActiveSequence(state.sequenceIndex);
      const name = this.projectData?.sequences[state.sequenceIndex]?.name ?? `#${state.sequenceIndex + 1}`;
      this.setStatus(
        `« ${project.title} » — séquence « ${name} » (${state.sequenceIndex + 1}/${state.sequenceCount}) · étape ${state.step}/${state.stepCount} · ${state.playing ? 'lecture' : 'pause'}`,
      );
    };
    for (const event of ['play', 'pause', 'step', 'sequencechange', 'end'] as const) player.on(event, update);
    update(player.state);
  }

  private setStatus(text: string): void {
    this.status.textContent = text;
  }

  private fail(error: unknown): void {
    const err = error instanceof Error ? error : new Error(String(error));
    this.setStatus(`Erreur : ${err.message}`);
    this.emit('error', err);
  }

  private emit<E extends CatalogEvent>(event: E, detail: CatalogEventDetail[E]): void {
    const listeners = this.listeners.get(event);
    if (!listeners || listeners.size === 0) return;
    for (const listener of listeners) listener(detail);
  }
}

/** Monte un catalogue multi-projets dans `container` (élément ou sélecteur CSS). */
export function catalog(container: HTMLElement | string, catalogUrl: string, options: CatalogOptions = {}): Promise<TurboMediaCatalog> {
  return TurboMediaCatalog.load(container, catalogUrl, options);
}
