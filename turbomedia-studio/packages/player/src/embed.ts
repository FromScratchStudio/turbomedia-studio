import { catalog, type CatalogOptions, type TurboMediaCatalog } from './catalog';
import { isDeformBackend, TurboMediaPlayer, type PlaybackMode, type PlayerOptions } from './player';
import { isReadingOrientation } from './orientation';
import { isPlayerTheme } from './theme';

const READY_ATTR = 'data-turbomedia-ready';
const players = new WeakMap<HTMLElement, TurboMediaPlayer>();
const catalogs = new WeakMap<HTMLElement, TurboMediaCatalog>();

/** Catalogue monté dans un conteneur (utile pour piloter un catalogue initialisé par attributs `data-*`). */
export function getCatalog(container: HTMLElement | string): TurboMediaCatalog | undefined {
  const el = typeof container === 'string' ? document.querySelector<HTMLElement>(container) : container;
  return el ? catalogs.get(el) : undefined;
}

/** Player monté dans un conteneur (utile pour piloter un player initialisé par attributs `data-*`). */
export function getPlayer(container: HTMLElement | string): TurboMediaPlayer | undefined {
  const el = typeof container === 'string' ? document.querySelector<HTMLElement>(container) : container;
  return el ? players.get(el) : undefined;
}

async function mountInto(container: HTMLElement, source: string | unknown, options: PlayerOptions): Promise<TurboMediaPlayer> {
  players.get(container)?.destroy();
  const player = await TurboMediaPlayer.load(container, source, options);
  players.set(container, player);
  return player;
}

/** Monte un player dans `target` (élément ou sélecteur CSS). `source` : URL du JSON ou objet projet. */
export function mount(target: string | HTMLElement, source: string | unknown, options: PlayerOptions = {}): Promise<TurboMediaPlayer> {
  const container = typeof target === 'string' ? document.querySelector<HTMLElement>(target) : target;
  if (!container) return Promise.reject(new Error(`TurboMedia : conteneur introuvable (${String(target)})`));
  return mountInto(container, source, options);
}

const asBoolean = (value: string | undefined): boolean | undefined =>
  value === undefined ? undefined : value !== 'false' && value !== '0';

/** Lit les options `data-*` d'un conteneur (`data-mode`, `data-controls`, `data-sequence`…). */
export function readDatasetOptions(el: HTMLElement): PlayerOptions {
  const { dataset } = el;
  const options: PlayerOptions = {};
  if (dataset['mode'] === 'step' || dataset['mode'] === 'continuous') options.mode = dataset['mode'] as PlaybackMode;
  if (dataset['sequence']) options.sequence = dataset['sequence'];
  if (dataset['baseUrl']) options.baseUrl = dataset['baseUrl'];
  if (isDeformBackend(dataset['deformBackend'])) options.deformBackend = dataset['deformBackend'];
  if (isPlayerTheme(dataset['theme'])) options.theme = dataset['theme'];
  if (isReadingOrientation(dataset['orientation'])) options.orientation = dataset['orientation'];
  if (dataset['splashMinMs'] !== undefined && Number.isFinite(Number(dataset['splashMinMs']))) options.splashMinMs = Number(dataset['splashMinMs']);
  const flags = { controls: 'controls', startOverlay: 'startOverlay', keyboard: 'keyboard', loop: 'loop', clickToAdvance: 'clickToAdvance', swipe: 'swipe', orientationSwitch: 'orientationSwitch', preload: 'preload', annotations: 'annotations', recording: 'recording', recordMicrophone: 'recordMicrophone' } as const;
  for (const [option, key] of Object.entries(flags) as [keyof typeof flags, string][]) {
    const value = asBoolean(dataset[key]);
    if (value !== undefined) options[option] = value;
  }
  return options;
}

async function mountCatalogInto(container: HTMLElement, catalogUrl: string, options: CatalogOptions): Promise<TurboMediaCatalog> {
  catalogs.get(container)?.destroy();
  const instance = await catalog(container, catalogUrl, options);
  catalogs.set(container, instance);
  return instance;
}

/**
 * Initialise tous les conteneurs déclaratifs :
 *   <div data-turbomedia="sequence.json"></div>
 *   <div data-turbomedia-json="#mes-donnees"></div>   (JSON dans un <script type="application/json">, utile en file://)
 *   <div data-turbomedia-catalog="catalog.json"></div> (sélecteur de projets + onglets de séquence, voir `catalog()`)
 */
export function autoInit(root: ParentNode = document): Promise<(TurboMediaPlayer | TurboMediaCatalog)[]> {
  const playerContainers = root.querySelectorAll<HTMLElement>(`[data-turbomedia]:not([${READY_ATTR}]), [data-turbomedia-json]:not([${READY_ATTR}])`);
  const playerMounts = Array.from(playerContainers, async (el) => {
    el.setAttribute(READY_ATTR, '');
    const options = readDatasetOptions(el);
    const inlineSelector = el.dataset['turbomediaJson'];
    try {
      if (inlineSelector) {
        const script = document.querySelector(inlineSelector);
        if (!script?.textContent) throw new Error(`TurboMedia : données introuvables (${inlineSelector})`);
        return await mountInto(el, JSON.parse(script.textContent), options);
      }
      return await mountInto(el, el.dataset['turbomedia'] ?? '', options);
    } catch (error) {
      el.textContent = error instanceof Error ? error.message : String(error);
      throw error;
    }
  });

  const catalogContainers = root.querySelectorAll<HTMLElement>(`[data-turbomedia-catalog]:not([${READY_ATTR}])`);
  const catalogMounts = Array.from(catalogContainers, async (el) => {
    el.setAttribute(READY_ATTR, '');
    const { sequence: _sequence, baseUrl: _baseUrl, ...options } = readDatasetOptions(el);
    const select = el.dataset['select'];
    if (select) (options as CatalogOptions).select = select;
    try {
      return await mountCatalogInto(el, el.dataset['turbomediaCatalog'] ?? '', options);
    } catch (error) {
      el.textContent = error instanceof Error ? error.message : String(error);
      throw error;
    }
  });

  return Promise.all([...playerMounts, ...catalogMounts]);
}
