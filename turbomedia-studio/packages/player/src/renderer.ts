import { computeLayerState, findAsset, type Asset, type Layer, type Project, type Sequence } from '@turbomedia/core';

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
}

/** Tolérances de resynchronisation des médias (secondes). */
const DRIFT_WHILE_PLAYING = 0.3;
const DRIFT_WHILE_PAUSED = 0.04;

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/**
 * Rend une séquence dans le DOM à un instant donné.
 * Sans état temporel : l'appelant (player ou éditeur) pilote le temps via `render(t, playing)`.
 */
export class SceneRenderer {
  readonly stage: HTMLDivElement;
  private readonly nodes = new Map<string, LayerNode>();
  private muted = false;

  constructor(
    host: HTMLElement,
    private readonly options: RendererOptions,
  ) {
    this.stage = host.ownerDocument.createElement('div');
    this.stage.className = 'tm-stage';
    host.appendChild(this.stage);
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
      style.transform = `translate(${state.x}px, ${state.y}px) rotate(${state.rotation}deg) scale(${state.scale})`;
      if (node.media) this.syncMedia(node.media, node.layer, t, playing, state.volume);
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    for (const node of this.nodes.values()) if (node.media) node.media.muted = muted;
  }

  /** Met en pause tous les médias (ex. fermeture de l'aperçu). */
  pauseAll(): void {
    for (const node of this.nodes.values()) node.media?.pause();
  }

  destroy(): void {
    for (const node of this.nodes.values()) this.dispose(node);
    this.nodes.clear();
    this.stage.remove();
  }

  private createNode(layer: Layer, url: string, signature: string): LayerNode {
    const doc = this.stage.ownerDocument;
    let el: HTMLElement;
    let media: HTMLMediaElement | null = null;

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
      case 'text':
        el = doc.createElement('div');
        break;
    }

    el.classList.add('tm-layer', `tm-layer--${layer.kind}`);
    el.dataset['layerId'] = layer.id;
    return { signature, el, media, layer };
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
      node.media.muted = this.muted;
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
  }

  private syncMedia(media: HTMLMediaElement, layer: Layer, t: number, playing: boolean, volume: number): void {
    let target = Math.max(0, (t - layer.start + layer.mediaOffset) / 1000);
    const duration = media.duration;
    const known = Number.isFinite(duration) && duration > 0;
    if (known) target = layer.loop ? target % duration : Math.min(target, duration);
    media.volume = clamp01(volume);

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
    if (node.media) {
      node.media.pause();
      node.media.removeAttribute('src');
      node.media.load();
    }
    node.el.remove();
  }
}
