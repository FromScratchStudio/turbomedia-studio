import { stepStops, type Asset, type Project, type Sequence } from '@turbomedia/core';

/** Délai max d'attente d'UNE ressource : au-delà, elle est considérée « prête » (le lecteur ne bloque jamais). */
export const ASSET_TIMEOUT_MS = 10_000;
/** Images préchargées en parallèle : assez pour saturer une connexion HTTP/1.1, sans affamer les médias du moteur. */
export const IMAGE_CONCURRENCY = 4;

/** Ressource à attendre avant d'afficher une séquence, dans l'ordre où elle est utilisée. */
export interface CriticalAsset {
  asset: Asset;
  /** Instant de première apparition (ms) : les ressources du début passent en premier. */
  firstUse: number;
}

/**
 * Fin de la fenêtre « critique » d'une séquence : ce qui doit être prêt avant de la montrer. En pas à pas,
 * c'est le premier arrêt — le spectateur ne voit rien au-delà sans cliquer, et le reste se charge pendant
 * qu'il lit ; en lecture continue, toute la séquence (pas de pause pour rattraper un chargement).
 */
export function criticalWindowEnd(sequence: Sequence, mode: 'step' | 'continuous'): number {
  if (mode === 'continuous') return sequence.duration;
  return stepStops(sequence).find((t) => t > 0) ?? sequence.duration;
}

/**
 * Ressources (image, vidéo, audio) des calques visibles avant `until`, plus l'image de couverture
 * d'intro, dédoublonnées et triées par première apparition. Les iframes (html/embed/code) ne sont
 * pas attendues : leur chargement n'est pas observable de façon fiable et ne doit pas bloquer.
 */
export function criticalAssets(project: Project, sequence: Sequence, until: number, coverAssetId?: string): CriticalAsset[] {
  const byId = new Map<string, CriticalAsset>();
  const add = (assetId: string | undefined, firstUse: number) => {
    const asset = assetId ? project.assets.find((a) => a.id === assetId) : undefined;
    if (!asset || (asset.type !== 'image' && asset.type !== 'video' && asset.type !== 'audio')) return;
    const known = byId.get(asset.id);
    if (!known || firstUse < known.firstUse) byId.set(asset.id, { asset, firstUse });
  };
  add(coverAssetId, -1);
  for (const layer of sequence.layers) {
    if (!layer.visible || layer.start >= until) continue;
    if (layer.kind === 'image' || layer.kind === 'video' || layer.kind === 'audio') add(layer.assetId, layer.start);
  }
  return [...byId.values()].sort((a, b) => a.firstUse - b.firstUse);
}

/** Promesse résolue au plus tard après `ms` (jamais rejetée) : une ressource lente ou cassée ne bloque pas. */
export function withTimeout(promise: Promise<unknown>, ms: number, view: { setTimeout: typeof setTimeout; clearTimeout: typeof clearTimeout } = globalThis): Promise<void> {
  return new Promise<void>((resolve) => {
    const timer = view.setTimeout(resolve, ms);
    promise.then(
      () => (view.clearTimeout(timer), resolve()),
      () => (view.clearTimeout(timer), resolve()),
    );
  });
}

/** Le média a-t-il de quoi afficher sa première image / démarrer le son ? */
export const mediaReady = (media: HTMLMediaElement): boolean => media.readyState >= 2 || Boolean(media.error);

/** Attend qu'un élément média du moteur soit prêt (première image décodée), ou en erreur. */
export function waitForMedia(media: HTMLMediaElement): Promise<void> {
  if (mediaReady(media)) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const done = () => {
      media.removeEventListener('loadeddata', done);
      media.removeEventListener('error', done);
      resolve();
    };
    media.addEventListener('loadeddata', done);
    media.addEventListener('error', done);
  });
}

interface QueuedImage {
  url: string;
  priority: number;
  resolve: () => void;
}

/**
 * Préchargement d'images, partagé par toutes les séquences d'un player : chaque URL n'est chargée
 * qu'une fois (cache des promesses), décodée hors du fil principal (`decode()`), avec un nombre
 * limité de téléchargements simultanés servis par priorité (première apparition). L'`<img>` du
 * moteur qui pointe sur la même URL est ensuite servie par le cache du navigateur, sans second
 * téléchargement. Les objets `Image` décodés de la séquence courante et de la suivante sont gardés
 * (`retain`) pour que le navigateur ne libère pas leur décodage ; les autres sont relâchés.
 */
export class ImagePreloader {
  private readonly done = new Map<string, Promise<void>>();
  /** URLs traitées : chargées, en erreur ou abandonnées après le délai — rien de plus à attendre. */
  private readonly settled = new Set<string>();
  private readonly retained = new Map<string, HTMLImageElement>();
  private readonly queue: QueuedImage[] = [];
  private active = 0;
  private disposed = false;

  constructor(
    private readonly doc: Document,
    private readonly concurrency = IMAGE_CONCURRENCY,
    private readonly timeoutMs = ASSET_TIMEOUT_MS,
  ) {}

  /** Plus rien à attendre pour `url` (chargée, en erreur ou délai dépassé). */
  isSettled(url: string): boolean {
    return this.settled.has(url);
  }

  /** Charge (ou réutilise) l'image `url` ; la promesse est toujours résolue, même en erreur/délai dépassé. */
  load(url: string, priority = 0): Promise<void> {
    const known = this.done.get(url);
    if (known) {
      this.promote(url, priority);
      return known;
    }
    const promise = new Promise<void>((resolve) => {
      this.queue.push({ url, priority, resolve });
      this.pump();
    });
    this.done.set(url, promise);
    return promise;
  }

  /** Garde décodées uniquement les images de `urls` (séquence courante + suivante) ; les autres sont relâchées. */
  retain(urls: Iterable<string>): void {
    const keep = new Set(urls);
    for (const url of this.retained.keys()) if (!keep.has(url)) this.retained.delete(url);
  }

  dispose(): void {
    this.disposed = true;
    this.queue.length = 0;
    this.retained.clear();
  }

  /** Une image redemandée avec une priorité plus haute (ex. préchargée pour « plus tard », puis requise) passe devant. */
  private promote(url: string, priority: number): void {
    const queued = this.queue.find((q) => q.url === url);
    if (queued && priority < queued.priority) queued.priority = priority;
  }

  private pump(): void {
    while (!this.disposed && this.active < this.concurrency && this.queue.length > 0) {
      this.queue.sort((a, b) => a.priority - b.priority);
      const next = this.queue.shift()!;
      this.active++;
      void this.fetchImage(next.url).then(() => {
        this.active--;
        next.resolve();
        this.pump();
      });
    }
  }

  private fetchImage(url: string): Promise<void> {
    const img = this.doc.createElement('img');
    img.decoding = 'async';
    const loaded = new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error(url));
    }).then(() => (typeof img.decode === 'function' ? img.decode() : undefined));
    img.src = url;
    return withTimeout(
      loaded.then(() => void this.retained.set(url, img)),
      this.timeoutMs,
    ).then(() => void this.settled.add(url));
  }
}

/**
 * Préchauffage des sons et vidéos de la séquence suivante : un élément média détaché (muet, jamais
 * affiché) demande au navigateur de télécharger le début du fichier (`preload="auto"`), qui le garde
 * alors en cache HTTP — l'élément du moteur, créé à l'arrivée dans la séquence, démarre sans attendre.
 * Les éléments ne sont gardés que pour la séquence suivante (`retain`) : les autres sont relâchés
 * (la connexion de téléchargement est coupée).
 */
export class MediaPreloader {
  private readonly elements = new Map<string, HTMLMediaElement>();

  constructor(
    private readonly doc: Document,
    private readonly timeoutMs = MEDIA_PRELOAD_TIMEOUT_MS,
  ) {}

  /** Demande le préchargement de `url` ; la promesse se résout toujours (prêt, erreur ou délai dépassé). */
  load(url: string, kind: 'audio' | 'video'): Promise<void> {
    if (this.elements.has(url)) return Promise.resolve();
    const media = this.doc.createElement(kind);
    media.preload = 'auto';
    media.muted = true;
    this.elements.set(url, media);
    const ready = waitForMedia(media);
    media.src = url;
    return withTimeout(ready, this.timeoutMs);
  }

  /** Ne garde que les médias de `urls` ; relâche les autres (arrête leur téléchargement). */
  retain(urls: Iterable<string>): void {
    const keep = new Set(urls);
    for (const [url, media] of this.elements) {
      if (keep.has(url)) continue;
      this.release(media);
      this.elements.delete(url);
    }
  }

  has(url: string): boolean {
    return this.elements.has(url);
  }

  dispose(): void {
    for (const media of this.elements.values()) this.release(media);
    this.elements.clear();
  }

  private release(media: HTMLMediaElement): void {
    media.removeAttribute('src');
    try {
      media.load();
    } catch {
      // environnement sans chargement de média (tests) : rien à relâcher
    }
  }
}

/** Délai max de préchauffage d'un média de la séquence suivante : activité de fond, pas d'urgence. */
export const MEDIA_PRELOAD_TIMEOUT_MS = 30_000;
