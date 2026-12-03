import { buildMeshGeometry, contentRect, evaluateDeform, isDeformIdentity, type DeformMesh, type EvaluateOptions, type GroupSkin, type Layer, type LayerDeform, type MeshGeometry } from '@turbomedia/core';
import { drawMeshCanvas2D, type MeshSource } from './canvas2d';
import { WebGLMeshRasterizer } from './webgl';

/**
 * Rendu des images déformées : `auto` (WebGL si disponible et autorisé, Canvas 2D sinon), ou forcé.
 * `webgl` reste une préférence : si la texture est refusée ou le contexte perdu, le calque est quand
 * même dessiné en Canvas 2D plutôt que de disparaître.
 */
export const DEFORM_BACKENDS = ['auto', 'webgl', 'canvas2d'] as const;
export type DeformBackend = (typeof DEFORM_BACKENDS)[number];
/** Chemin effectivement utilisé au dernier dessin (`image` : déformation neutre, image dessinée telle quelle). */
export type DeformRenderPath = 'webgl' | 'canvas2d' | 'image' | 'none';

/** Taille courante du calque (px de scène) et son échelle, telles que calculées par le renderer. */
export interface DeformFrame {
  width: number;
  height: number;
  scale: number;
}

/** Côté maximal du canevas d'un calque : au-delà, la résolution est réduite (mémoire, limites GPU des mobiles). */
const MAX_CANVAS_SIDE = 4096;
/** Pas de quantification de la résolution : un zoom continu (pincement) ne force pas un redessin à chaque image. */
const SCALE_STEP = 0.25;
const MIN_SCALE = 0.25;
const MAX_DISPLAY_SCALE = 3;
/**
 * Budget de pixels du canevas d'un calque déformé (≈ 2048 × 2048). La résolution suit l'affichage : sur
 * une grande fenêtre ou un écran haute densité, un calque plein cadre pouvait atteindre 4096 × 4096 —
 * 16 millions de pixels redessinés à chaque image animée, de quoi figer la lecture.
 */
const MAX_CANVAS_PIXELS = 2048 * 2048;

export interface DeformStats {
  path: DeformRenderPath;
  drawMs: number;
  canvasWidth: number;
  canvasHeight: number;
  vertexCount: number;
  triangleCount: number;
}

/**
 * Contenu d'un calque image déformé : une boîte (`el`, à la taille du calque, transformée/masquée/filtrée
 * par le renderer exactement comme l'était le `<img>`) contenant un canevas qui peut DÉBORDER de cette
 * boîte — une déformation peut tirer l'image hors de son cadre d'origine. Le canevas couvre exactement
 * la zone déformée, à une résolution adaptée à l'affichage (densité d'écran × zoom) sans dépasser celle
 * de l'image elle-même.
 *
 * Rien n'est redessiné tant que ni la déformation, ni la taille du calque, ni la résolution d'affichage
 * ne changent : une image déformée mais immobile ne coûte rien image après image.
 */
export class DeformSurface {
  readonly el: HTMLDivElement;
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly image: HTMLImageElement;
  private readonly gl: WebGLMeshRasterizer | null;
  private readonly unsubscribeRestore?: () => void;
  private loaded = false;
  private geometry?: { mesh: DeformMesh; geom: MeshGeometry };
  private normalized?: Float32Array;
  private normalizedFor?: { deform: LayerDeform; aspect: number; pose: boolean; groupSkin?: GroupSkin };
  private pixels?: Float32Array;
  private drawnFor?: { deform: LayerDeform; pose: boolean; groupSkin?: GroupSkin };
  private key = '';
  private pending: { layer: Layer; frame: DeformFrame; options: EvaluateOptions } | null = null;
  /** Image sans dimensions intrinsèques (SVG sans width/height) rasterisée à la taille du calque, voir `source()`. */
  private rasterized?: { key: string; canvas: HTMLCanvasElement };
  private stats: DeformStats = { path: 'none', drawMs: 0, canvasWidth: 0, canvasHeight: 0, vertexCount: 0, triangleCount: 0 };

  constructor(
    doc: Document,
    private readonly url: string,
    layerId: string,
    private readonly backend: DeformBackend,
    /** Pixels d'écran par pixel de scène (densité d'écran × zoom de l'affichage), fourni par le renderer. */
    private readonly screenScale: () => number,
  ) {
    this.el = doc.createElement('div');
    this.canvas = doc.createElement('canvas');
    this.canvas.className = 'tm-deform-canvas';
    this.canvas.dataset['layerId'] = layerId;
    this.canvas.width = 1;
    this.canvas.height = 1;
    this.el.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d');
    this.gl = backend === 'canvas2d' ? null : WebGLMeshRasterizer.for(doc);
    this.unsubscribeRestore = this.gl?.onRestore(() => this.redraw());

    // Image source jamais insérée dans le DOM : seule la version déformée (le canevas) est affichée.
    // Pas d'attribut `crossOrigin` : il ferait échouer le chargement d'une image d'une autre origine
    // servie sans en-têtes CORS ; WebGL la refusera alors, et le rendu Canvas 2D prendra le relais.
    this.image = doc.createElement('img');
    this.image.decoding = 'async';
    this.image.onload = () => {
      this.loaded = true;
      this.redraw();
    };
    this.image.src = url;
  }

  /** Force un redessin avec les derniers paramètres reçus (image chargée, contexte WebGL restauré). */
  private redraw(): void {
    this.key = '';
    if (this.pending) this.update(this.pending.layer, this.pending.frame, this.pending.options);
  }

  get lastStats(): DeformStats {
    return this.stats;
  }

  private source(frame: DeformFrame): MeshSource {
    const { naturalWidth: w, naturalHeight: h } = this.image;
    if (w > 0 && h > 0) return { image: this.image, width: w, height: h };
    const width = Math.max(1, Math.round(frame.width));
    const height = Math.max(1, Math.round(frame.height));
    const key = `${width}x${height}`;
    if (this.rasterized?.key !== key) {
      if (this.rasterized) this.gl?.release(`${this.url}#${this.rasterized.key}`, this.canvas);
      const canvas = this.el.ownerDocument.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      canvas.getContext('2d')?.drawImage(this.image, 0, 0, width, height);
      this.rasterized = { key, canvas };
    }
    return { image: this.rasterized.canvas, width, height };
  }

  /**
   * Appelé à chaque image par le renderer ; ne redessine que si nécessaire. `options.pose: false` :
   * image montrée dans la pose de repos de son squelette (vue d'édition, voir `SceneRenderer.setRestPoseLayer`).
   */
  update(layer: Layer, frame: DeformFrame, options: EvaluateOptions = {}): void {
    this.pending = { layer, frame, options };
    const pose = options.pose !== false;
    const deform = layer.deform;
    if (!this.loaded || !this.ctx || !deform || frame.width <= 0 || frame.height <= 0) return;

    const source = this.source(frame);
    const intrinsic = this.image.naturalWidth > 0;
    const rect = contentRect(layer.fit, frame.width, frame.height, intrinsic ? source.width : 0, intrinsic ? source.height : 0);
    if (rect.width <= 0 || rect.height <= 0) return;
    const aspect = rect.width / rect.height;

    if (this.geometry?.mesh !== deform.mesh) {
      this.geometry = { mesh: deform.mesh, geom: buildMeshGeometry(deform.mesh) };
      this.normalizedFor = undefined;
    }
    const geom = this.geometry.geom;
    const groupSkin = options.groupSkin;
    if (this.normalizedFor?.deform !== deform || this.normalizedFor.aspect !== aspect || this.normalizedFor.pose !== pose || this.normalizedFor.groupSkin !== groupSkin) {
      this.normalized = evaluateDeform(deform, geom, aspect, this.normalized, { pose, groupSkin });
      this.normalizedFor = { deform, aspect, pose, groupSkin };
    }
    const normalized = this.normalized!;
    const identity = isDeformIdentity(deform, { pose, groupSkin });

    // Zone occupée (px du calque) : le contenu déformé, éventuellement hors du cadre ; rognée au cadre en `cover` (comme object-fit).
    let minX = rect.x;
    let minY = rect.y;
    let maxX = rect.x + rect.width;
    let maxY = rect.y + rect.height;
    if (!identity) {
      minX = minY = Number.POSITIVE_INFINITY;
      maxX = maxY = Number.NEGATIVE_INFINITY;
      for (let i = 0; i < geom.indices.length; i++) {
        const v = geom.indices[i]! * 2;
        const x = rect.x + normalized[v]! * rect.width;
        const y = rect.y + normalized[v + 1]! * rect.height;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      if (!Number.isFinite(minX)) return; // maillage entièrement découpé : rien à dessiner
    }
    if (layer.fit === 'cover') {
      minX = Math.max(minX, 0);
      minY = Math.max(minY, 0);
      maxX = Math.min(maxX, frame.width);
      maxY = Math.min(maxY, frame.height);
    }
    const left = Math.floor(minX);
    const top = Math.floor(minY);
    const boxW = Math.max(1, Math.ceil(maxX) - left);
    const boxH = Math.max(1, Math.ceil(maxY) - top);

    // Résolution : celle de l'affichage, sans dépasser celle de l'image (inutile d'inventer des pixels).
    const native = Math.max(source.width / rect.width, source.height / rect.height);
    const display = Math.min(MAX_DISPLAY_SCALE, this.screenScale() * Math.max(1, frame.scale));
    let ps = Math.max(MIN_SCALE, Math.round(Math.min(display, Math.max(native, MIN_SCALE)) / SCALE_STEP) * SCALE_STEP);
    ps = Math.min(ps, MAX_CANVAS_SIDE / boxW, MAX_CANVAS_SIDE / boxH, Math.sqrt(MAX_CANVAS_PIXELS / (boxW * boxH)));
    const cw = Math.max(1, Math.round(boxW * ps));
    const ch = Math.max(1, Math.round(boxH * ps));

    const key = `${ps}|${left}|${top}|${boxW}|${boxH}|${rect.x}|${rect.y}|${rect.width}|${rect.height}|${source.width}x${source.height}`;
    if (this.drawnFor?.deform === deform && this.drawnFor.pose === pose && this.drawnFor.groupSkin === groupSkin && this.key === key) return;
    this.drawnFor = { deform, pose, groupSkin };
    this.key = key;

    const started = performance.now();
    if (this.canvas.width !== cw || this.canvas.height !== ch) {
      this.canvas.width = cw;
      this.canvas.height = ch;
    }
    Object.assign(this.canvas.style, { left: `${left}px`, top: `${top}px`, width: `${boxW}px`, height: `${boxH}px` });
    const ctx = this.ctx;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    let path: DeformRenderPath;
    if (identity) {
      ctx.setTransform(ps, 0, 0, ps, -left * ps, -top * ps);
      ctx.clearRect(left, top, boxW, boxH);
      ctx.drawImage(source.image, rect.x, rect.y, rect.width, rect.height);
      path = 'image';
    } else {
      if (this.pixels?.length !== normalized.length) this.pixels = new Float32Array(normalized.length);
      const px = this.pixels;
      for (let i = 0; i < normalized.length; i += 2) {
        px[i] = (rect.x + normalized[i]! * rect.width - left) * ps;
        px[i + 1] = (rect.y + normalized[i + 1]! * rect.height - top) * ps;
      }
      if (this.gl && this.gl.draw(ctx, source, this.textureKey(source), geom.uvs, px, geom.indices, cw, ch)) {
        path = 'webgl';
      } else {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, cw, ch);
        drawMeshCanvas2D(ctx, source, geom.uvs, px, geom.indices);
        path = 'canvas2d';
      }
    }
    this.stats = { path, drawMs: performance.now() - started, canvasWidth: cw, canvasHeight: ch, vertexCount: geom.vertexCount, triangleCount: geom.triangleCount };
  }

  private textureKey(source: MeshSource): string {
    return source.image === this.image ? this.url : `${this.url}#${source.width}x${source.height}`;
  }

  /** Image courante du canevas en `data:` URL (capture PNG) ; `null` si illisible (image d'une autre origine, `file://`). */
  snapshot(): string | null {
    try {
      return this.canvas.toDataURL('image/png');
    } catch {
      return null;
    }
  }

  dispose(): void {
    this.unsubscribeRestore?.();
    this.gl?.release(this.url, this.canvas);
    if (this.rasterized) this.gl?.release(`${this.url}#${this.rasterized.key}`, this.canvas);
    this.image.onload = null;
    this.image.removeAttribute('src');
    // Libère la mémoire du canevas immédiatement (Safari la garde sinon jusqu'au ramasse-miettes).
    this.canvas.width = 0;
    this.canvas.height = 0;
    this.pending = null;
    this.el.remove();
  }
}
