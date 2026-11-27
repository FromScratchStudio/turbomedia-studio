import { computeLayerState, findAsset, getAudioEffects, type Asset, type Layer, type LayerState, type Project, type Sequence } from '@turbomedia/core';
import { LayerAudioChain } from './audio';

export type AssetUrlResolver = (asset: Asset) => string;

export interface RendererOptions {
  resolveUrl: AssetUrlResolver;
  /** `editor` : aucun calque ne capte la souris (l'éditeur gère la sélection par-dessus). */
  mode: 'player' | 'editor';
}

interface LayerNode {
  signature: string;
  el: HTMLElement;
  media: HTMLMediaElement | null;
  layer: Layer;
  /** Géométrie mise en cache de `layer.motionPath` (invalidée quand son `d` change). */
  path?: { d: string; el: SVGPathElement; length: number } | null;
  /** Racine SVG interne d'un calque « rough » (croquis), synchronisée dans `configure()`. */
  rough?: SVGSVGElement;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Tolérances de resynchronisation des médias (secondes). */
const DRIFT_WHILE_PLAYING = 0.3;
const DRIFT_WHILE_PAUSED = 0.04;

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

function getAudioContextClass(): typeof AudioContext | undefined {
  return window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
}

/** Décode le `data:text/html;charset=utf-8,<...>` d'un asset `code` (voir `createCodeAsset`) en HTML brut. */
function decodeCodeHtml(dataUri: string): string {
  const comma = dataUri.indexOf(',');
  if (comma < 0) return '';
  try {
    return decodeURIComponent(dataUri.slice(comma + 1));
  } catch {
    return '';
  }
}

/**
 * Les codes « Intégrer » collés (YouTube, Vimeo…) fixent une taille en dur sur leur `<iframe>`
 * (ex. `width="560" height="315"`) : sans correction, elle ignore la taille du calque et laisse un
 * vide autour. On l'étire pour remplir le calque, comme les autres types de calque en mode « fill ».
 */
function wrapCodeHtml(html: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: transparent; }
iframe, embed, object, video { display: block; width: 100% !important; height: 100% !important; border: 0; }
</style></head><body>${html}</body></html>`;
}

/**
 * Rend une séquence dans le DOM à un instant donné.
 * Sans état temporel : l'appelant (player ou éditeur) pilote le temps via `render(t, playing)`.
 */
export class SceneRenderer {
  readonly stage: HTMLDivElement;
  private readonly nodes = new Map<string, LayerNode>();
  private readonly audioChains = new Map<string, LayerAudioChain>();
  private readonly pathHost: SVGSVGElement;
  private audioContext: AudioContext | null = null;
  private muted = false;

  constructor(
    host: HTMLElement,
    private readonly options: RendererOptions,
  ) {
    this.stage = host.ownerDocument.createElement('div');
    this.stage.className = 'tm-stage';
    host.appendChild(this.stage);

    // Hôte invisible (géométrie pure, jamais peint) pour les requêtes `getPointAtLength` des
    // trajectoires de mouvement — technique standard pour échantillonner un point le long d'une
    // courbe SVG sans dépendre d'une mise en page visible.
    this.pathHost = host.ownerDocument.createElementNS(SVG_NS, 'svg');
    Object.assign(this.pathHost.style, { position: 'absolute', width: '0', height: '0', overflow: 'hidden' });
    this.stage.appendChild(this.pathHost);
  }

  /** Synchronise les éléments DOM avec les calques (création, mise à jour, suppression). */
  setScene(project: Project, sequence: Sequence): void {
    const background = sequence.background && sequence.background !== 'transparent' ? sequence.background : project.stage.background;
    Object.assign(this.stage.style, {
      width: `${project.stage.width}px`,
      height: `${project.stage.height}px`,
      background,
    });

    const seen = new Set<string>();
    sequence.layers.forEach((layer, index) => {
      const asset = findAsset(project, layer.assetId);
      const url = asset ? this.options.resolveUrl(asset) : '';
      const signature = `${layer.kind}|${layer.assetId ?? ''}|${url}`;

      let node = this.nodes.get(layer.id);
      if (node && node.signature !== signature) {
        this.dispose(node);
        node = undefined;
      }
      if (!node) {
        node = this.createNode(layer, url, signature);
        this.stage.appendChild(node.el);
        this.nodes.set(layer.id, node);
      }
      node.layer = layer;
      // L'ordre passe par z-index : déplacer une iframe dans le DOM la rechargerait.
      this.configure(node, index);
      seen.add(layer.id);
    });

    for (const [id, node] of this.nodes) {
      if (!seen.has(id)) {
        this.dispose(node);
        this.nodes.delete(id);
      }
    }
  }

  render(t: number, playing: boolean): void {
    if (playing && this.audioContext?.state === 'suspended') void this.audioContext.resume().catch(() => undefined);
    for (const node of this.nodes.values()) {
      const state = computeLayerState(node.layer, t);
      const { style } = node.el;
      if (!state.active) {
        style.display = 'none';
        if (node.media && !node.media.paused) node.media.pause();
        continue;
      }
      style.display = '';
      style.width = `${state.width}px`;
      style.height = `${state.height}px`;
      style.opacity = String(clamp01(state.opacity));
      const point = node.layer.motionPath ? this.pointOnPath(node, node.layer.motionPath.d, state.progress) : null;
      const x = point?.x ?? state.x;
      const y = point?.y ?? state.y;
      style.transform = `translate(${x}px, ${y}px) rotate(${state.rotation}deg) scale(${state.scale})`;
      if (node.media) this.syncMedia(node, t, playing, state);
    }
  }

  /** Coupe le son de toutes les pistes (indépendamment du mixeur par calque). */
  setMuted(muted: boolean): void {
    this.muted = muted;
    for (const node of this.nodes.values()) {
      if (!node.media) continue;
      const effective = muted || node.layer.muted;
      const chain = this.audioChains.get(node.layer.id);
      if (chain) chain.setMuted(effective);
      else node.media.muted = effective;
    }
  }

  /** Met en pause tous les médias (ex. fermeture de l'aperçu). */
  pauseAll(): void {
    for (const node of this.nodes.values()) node.media?.pause();
  }

  destroy(): void {
    for (const node of this.nodes.values()) this.dispose(node);
    this.nodes.clear();
    this.stage.remove();
    if (this.audioContext) {
      void this.audioContext.close().catch(() => undefined);
      this.audioContext = null;
    }
  }

  private createNode(layer: Layer, url: string, signature: string): LayerNode {
    const doc = this.stage.ownerDocument;
    let el: HTMLElement;
    let media: HTMLMediaElement | null = null;
    let rough: SVGSVGElement | undefined;

    switch (layer.kind) {
      case 'image': {
        const img = doc.createElement('img');
        img.alt = '';
        img.draggable = false;
        img.decoding = 'async';
        img.src = url;
        el = img;
        break;
      }
      case 'video':
      case 'audio': {
        media = doc.createElement(layer.kind);
        media.src = url;
        media.preload = 'auto';
        if (media instanceof HTMLVideoElement) media.playsInline = true;
        el = media;
        this.attachAudioChain(layer.id, media);
        break;
      }
      case 'html':
      case 'embed': {
        const frame = doc.createElement('iframe');
        frame.src = url;
        frame.allow = 'autoplay; fullscreen; encrypted-media; picture-in-picture';
        frame.referrerPolicy = 'strict-origin-when-cross-origin';
        frame.setAttribute('frameborder', '0');
        el = frame;
        break;
      }
      case 'code': {
        // `srcdoc` (plutôt que `src="data:...”`) : l'origine est celle de la page hôte, pas une origine
        // opaque. De nombreux lecteurs intégrés (YouTube, Vimeo…) vérifient l'origine via postMessage et
        // refusent de jouer (ex. « Erreur 153 » YouTube) quand elle est opaque, comme c'est le cas pour
        // une data: URI chargée directement en `src`.
        const frame = doc.createElement('iframe');
        frame.srcdoc = wrapCodeHtml(decodeCodeHtml(url));
        frame.allow = 'accelerometer; autoplay; clipboard-write; encrypted-media; fullscreen; gyroscope; picture-in-picture; web-share';
        frame.referrerPolicy = 'strict-origin-when-cross-origin';
        frame.setAttribute('frameborder', '0');
        el = frame;
        break;
      }
      case 'text':
        el = doc.createElement('div');
        break;
      case 'rough': {
        el = doc.createElement('div');
        rough = doc.createElementNS(SVG_NS, 'svg') as SVGSVGElement;
        rough.setAttribute('preserveAspectRatio', 'none');
        el.appendChild(rough);
        break;
      }
    }

    el.classList.add('tm-layer', `tm-layer--${layer.kind}`);
    el.dataset['layerId'] = layer.id;
    return { signature, el, media, layer, rough };
  }

  private configure(node: LayerNode, index: number): void {
    const { el, layer } = node;
    el.style.zIndex = String(index + 1);
    const interactive = this.options.mode === 'player' && layer.interactive;
    el.classList.toggle('tm-layer--interactive', interactive);
    el.style.pointerEvents = interactive ? 'auto' : 'none';

    if (layer.kind === 'image' || layer.kind === 'video') el.style.objectFit = layer.fit;
    if (node.media) {
      node.media.loop = false; // la boucle est calculée dans syncMedia
      if (!this.audioChains.has(layer.id)) node.media.muted = this.muted || layer.muted;
      if (node.media instanceof HTMLVideoElement) node.media.controls = interactive;
    }
    if (layer.kind === 'text' && layer.text) {
      const { text, fontFamily, fontSize, color, background, align } = layer.text;
      if (el.textContent !== text) el.textContent = text;
      Object.assign(el.style, {
        fontFamily,
        fontSize: `${fontSize}px`,
        color,
        background,
        textAlign: align,
        justifyContent: align === 'left' ? 'flex-start' : align === 'right' ? 'flex-end' : 'center',
      });
    }
    if (layer.kind === 'rough' && layer.rough && node.rough) this.configureRough(node.rough, layer.rough);
  }

  /** Reconstruit le contenu SVG d'un calque « rough » à partir de ses traits (peu coûteux : quelques traits). */
  private configureRough(svg: SVGSVGElement, rough: NonNullable<Layer['rough']>): void {
    const doc = svg.ownerDocument;
    const { width, height, strokes, color, strokeWidth, background } = rough;
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    svg.style.background = background;
    while (svg.lastChild) svg.lastChild.remove();
    for (const d of strokes) {
      const path = doc.createElementNS(SVG_NS, 'path');
      path.setAttribute('d', d);
      path.setAttribute('fill', 'none');
      path.setAttribute('stroke', color);
      path.setAttribute('stroke-width', String(strokeWidth));
      path.setAttribute('stroke-linecap', 'round');
      path.setAttribute('stroke-linejoin', 'round');
      svg.appendChild(path);
    }
  }

  private syncMedia(node: LayerNode, t: number, playing: boolean, state: LayerState): void {
    const { media, layer } = node;
    if (!media) return;
    let target = Math.max(0, (t - layer.start + layer.mediaOffset) / 1000);
    const duration = media.duration;
    const known = Number.isFinite(duration) && duration > 0;
    if (known) target = layer.loop ? target % duration : Math.min(target, duration);

    const chain = this.audioChains.get(layer.id);
    const effectiveMuted = this.muted || layer.muted;
    if (chain) chain.update(getAudioEffects(layer), state.volume, state.pan, effectiveMuted);
    else {
      media.volume = clamp01(state.volume);
      media.muted = effectiveMuted;
    }

    const drift = Math.abs(media.currentTime - target);
    try {
      if (playing) {
        if (drift > DRIFT_WHILE_PLAYING) media.currentTime = target;
        const finished = known && !layer.loop && target >= duration - 0.05;
        if (media.paused && !finished) void media.play().catch(() => undefined);
      } else {
        if (!media.paused) media.pause();
        if (drift > DRIFT_WHILE_PAUSED) media.currentTime = target;
      }
    } catch {
      // Média pas encore prêt : la prochaine image réessaiera.
    }
  }

  private dispose(node: LayerNode): void {
    this.audioChains.get(node.layer.id)?.dispose();
    this.audioChains.delete(node.layer.id);
    if (node.media) {
      node.media.pause();
      node.media.removeAttribute('src');
      node.media.load();
    }
    node.path?.el.remove();
    node.el.remove();
  }

  /**
   * Point à `progress` (0–1) le long de `d`, mis en cache par calque. Repli silencieux sur `null`
   * (position normale x/y) si l'environnement ne supporte pas la géométrie SVG (ex. jsdom en test).
   */
  private pointOnPath(node: LayerNode, d: string, progress: number): { x: number; y: number } | null {
    try {
      if (!node.path || node.path.d !== d) {
        node.path?.el.remove();
        const el = this.pathHost.ownerDocument.createElementNS(SVG_NS, 'path');
        el.setAttribute('d', d);
        this.pathHost.appendChild(el);
        node.path = { d, el, length: el.getTotalLength() };
      }
      const point = node.path.el.getPointAtLength(clamp01(progress) * node.path.length);
      return { x: point.x, y: point.y };
    } catch {
      node.path = null;
      return null;
    }
  }

  /** Relie le média au graphe Web Audio partagé ; repli silencieux sur le volume natif si indisponible. */
  private attachAudioChain(layerId: string, media: HTMLMediaElement): void {
    try {
      if (!this.audioContext) {
        const Ctx = getAudioContextClass();
        if (!Ctx) return;
        this.audioContext = new Ctx();
      }
      this.audioChains.set(layerId, new LayerAudioChain(this.audioContext, media));
    } catch {
      // Web Audio indisponible ou média déjà relié : syncMedia utilisera le volume natif de l'élément.
    }
  }
}
