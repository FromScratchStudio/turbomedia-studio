import { computeLayerState, findAsset, getAudioEffects, type Border, type CustomFont, type Layer, type LayerState, type Project, type Sequence, type Shape } from '@turbomedia/core';
import { LayerAudioChain } from './audio';
import { blinkMultiplier, nativeGradeFilterParts, shakeOffset } from './effects';
import { panelGeometry } from './panel';
import { roughStrokeGeometry } from './rough';
import { FULL_RECT_SHAPE, shapeClipPath, shapeVertices } from './shape';

/** Résout le chemin d'un `Asset` ou d'une `CustomFont` (les deux n'ont que `src` en commun) vers une URL utilisable. */
export type AssetUrlResolver = (item: { src: string }) => string;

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
  /** Racine SVG interne d'un calque « panel », redessinée dans `render()` quand sa taille change (voir `updatePanel`). */
  panel?: SVGSVGElement;
  /** Taille pour laquelle le panneau a été dessiné ; remis à zéro par `configure()` quand le contenu change. */
  panelKey?: string;
  /** Overlay de bordure (toujours créé, masqué tant qu'aucune bordure n'est définie) : trace la forme de
   *  recadrage (ou le cadre complet) en SVG plutôt qu'un `border` CSS, pour suivre les formes non rectangulaires. */
  borderSvg: SVGSVGElement;
  /** Définition `<mask>` de ce calque (toujours créée, vide tant qu'aucun masque n'est défini). */
  maskEl: SVGMaskElement;
  /** Forme et flou du masque, mis en cache pour la mise à jour par image (géométrie/adoucissement
   *  animables — voir `render()`) sans reconstruire tout le `<mask>` à chaque frame. */
  maskShapeEl?: SVGGraphicsElement;
  maskBlur?: SVGFEGaussianBlurElement;
  /** Overlay de bordure du MASQUE (`Mask.border`, indépendant de `Layer.border`/`borderSvg`) : même
   *  principe, mais sa géométrie est animable (voir `render()`), contrairement au recadrage statique. */
  maskBorderSvg: SVGSVGElement;
  maskBorderShapeEl?: SVGGraphicsElement;
  /** Dernière géométrie/flou appliqués au masque (évite de réécrire les attributs SVG à l'identique à
   *  chaque image — chaque écriture force la recomposition du masque par le navigateur, coûteux et
   *  source de saccades si elle se répète sans raison sur un masque qui n'est en réalité pas animé). */
  maskGeometryKey?: string;
  /**
   * Filtre SVG de réglage (toujours créé, structure statique — voir `createNode`) : décalage additif de
   * luminosité (`gradeLight`, `feColorMatrix`) puis séparation des canaux rouge/bleu pour l'aberration
   * chromatique (`gradeOffsetR`/`gradeOffsetB`, `feOffset`). Seules ces trois valeurs changent par image ;
   * référencé depuis `filter`/`backdrop-filter` (voir `updateGrade`) seulement si l'un des deux effets est
   * actif, comme le filtre d'adoucissement du masque.
   */
  gradeFilter: SVGFilterElement;
  gradeFilterId: string;
  gradeLight: SVGFEColorMatrixElement;
  gradeOffsetR: SVGFEOffsetElement;
  gradeOffsetB: SVGFEOffsetElement;
  /** Dernières valeurs appliquées au filtre de réglage / dernière chaîne `filter` CSS écrite (évite les réécritures identiques, même logique que `maskGeometryKey`). */
  gradeKey?: string;
  filterKey?: string;
}

/** Tag SVG natif le plus précis pour tracer cette forme (rect/ellipse natifs ; polygone sinon). */
function svgTagFor(kind: Shape['kind']): 'rect' | 'ellipse' | 'polygon' {
  if (kind === 'circle' || kind === 'ellipse') return 'ellipse';
  if (kind === 'triangle' || kind === 'diamond' || kind === 'polygon' || kind === 'custom') return 'polygon';
  return 'rect';
}

/** Position/dimensionne un élément SVG (`rect`/`ellipse`/`polygon`) sur cette forme, à l'échelle `scale` (1 = %, 0.01 = fraction 0–1). */
function setShapeGeometry(el: SVGElement, shape: Shape, scale: number): void {
  const { kind, x0, y0, x1, y1, corner } = shape;
  const v = (n: number) => String(n * scale);
  if (kind === 'rect' || kind === 'square') {
    el.setAttribute('x', v(x0));
    el.setAttribute('y', v(y0));
    el.setAttribute('width', v(x1 - x0));
    el.setAttribute('height', v(y1 - y0));
    el.setAttribute('rx', v(corner));
  } else if (kind === 'circle' || kind === 'ellipse') {
    el.setAttribute('cx', v((x0 + x1) / 2));
    el.setAttribute('cy', v((y0 + y1) / 2));
    el.setAttribute('rx', v((x1 - x0) / 2));
    el.setAttribute('ry', v((y1 - y0) / 2));
  } else {
    el.setAttribute(
      'points',
      shapeVertices(shape)
        .map(([x, y]) => `${x * scale},${y * scale}`)
        .join(' '),
    );
  }
}

/** Motif de tirets (unités non mises à l'échelle, voir `vector-effect: non-scaling-stroke`) ; `undefined` pour un trait plein. */
function dashArrayFor(style: Border['style'], width: number): string | undefined {
  if (style === 'dashed') return `${width * 2.2} ${width * 1.6}`;
  if (style === 'dotted') return `0.01 ${width * 2}`; // avec stroke-linecap:round → pointillés ronds
  return undefined;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * Préfixe unique par instance de `SceneRenderer` pour les `id` SVG du masque (`<mask>`/`<filter>`).
 * Deux instances peuvent coexister dans le même document (ex. le canevas d'édition ET l'aperçu, ouvert
 * par-dessus) et rendre la même séquence — donc les mêmes `layer.id` : sans ce préfixe, les `id` (globaux
 * au document, pas scopés au sous-arbre SVG) entreraient en collision, et `url(#tm-mask-<id>)` résoudrait
 * vers la définition de l'AUTRE instance (géométrie différente, voire masque vide ou lecture saccadée).
 */
let rendererInstanceCounter = 0;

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
  /** Définitions `<mask>`/`<filter>` des calques masqués, logées dans `pathHost` (jamais peintes, juste référencées par `mask-image: url(#...)`). */
  private readonly defs: SVGDefsElement;
  private audioContext: AudioContext | null = null;
  private muted = false;
  private readonly instanceId = `r${++rendererInstanceCounter}`;
  /** Polices importées déjà enregistrées (`CustomFont.id` → signature `fontFamily|src` posée), pour ne
   *  charger/décoder chaque police qu'une fois (voir `syncCustomFonts`), à la demande plutôt qu'au démarrage. */
  private readonly loadedFonts = new Map<string, string>();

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

    this.defs = host.ownerDocument.createElementNS(SVG_NS, 'defs') as SVGDefsElement;
    this.pathHost.appendChild(this.defs);
  }

  /** Synchronise les éléments DOM avec les calques (création, mise à jour, suppression). */
  setScene(project: Project, sequence: Sequence): void {
    const background = sequence.background && sequence.background !== 'transparent' ? sequence.background : project.stage.background;
    Object.assign(this.stage.style, {
      width: `${project.stage.width}px`,
      height: `${project.stage.height}px`,
      background,
    });

    this.syncCustomFonts(project.customFonts);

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
        this.stage.appendChild(node.borderSvg);
        this.stage.appendChild(node.maskBorderSvg);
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

  /**
   * Charge et enregistre (`document.fonts`) les polices importées par l'utilisateur référencées par ce
   * projet — à la demande, uniquement celles réellement présentes dans `project.customFonts`, jamais au
   * démarrage du player : contrairement au catalogue intégré (embarqué dans le bundle, voir
   * `comicFonts.ts`), ces polices sont le fichier propre de l'utilisateur et vivent avec le projet.
   */
  private syncCustomFonts(customFonts: CustomFont[]): void {
    const doc = this.stage.ownerDocument;
    const view = doc.defaultView as (Window & { FontFace?: typeof FontFace }) | null;
    if (!view?.FontFace || !doc.fonts) return; // ex. jsdom en test : pas de FontFace Loading API
    for (const font of customFonts) {
      const signature = `${font.fontFamily}|${font.src}`;
      if (this.loadedFonts.get(font.id) === signature) continue;
      this.loadedFonts.set(font.id, signature);
      const url = this.options.resolveUrl(font);
      if (!url) continue;
      try {
        const face = new view.FontFace(font.fontFamily, `url("${url}")`);
        doc.fonts.add(face);
        void face.load().catch(() => undefined); // police invalide/introuvable : repli silencieux sur la pile CSS
      } catch {
        // Idem : navigateur/environnement sans support complet de la Font Loading API.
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
        node.borderSvg.style.display = 'none';
        node.maskBorderSvg.style.display = 'none';
        if (node.media && !node.media.paused) node.media.pause();
        continue;
      }
      style.display = '';
      style.width = `${state.width}px`;
      style.height = `${state.height}px`;
      style.opacity = String(clamp01(state.opacity) * blinkMultiplier(node.layer.id, t, state.blinkAmount, state.blinkSpeed, state.blinkChaos));
      const point = node.layer.motionPath ? this.pointOnPath(node, node.layer.motionPath.d, state.progress) : null;
      const shake = shakeOffset(node.layer.id, t, state.shakeIntensity, state.shakeSpeed);
      const x = (point?.x ?? state.x) + shake.dx;
      const y = (point?.y ?? state.y) + shake.dy;
      style.transform = `translate(${x}px, ${y}px) rotate(${state.rotation + shake.dr}deg) scale(${state.scale})`;
      // Les bordures (recadrage et masque) sont des overlays SVG distincts (voir `configureBorder`/
      // `configureMaskBorder`) : ils mime exactement la position/taille/transform/opacité du calque.
      this.mirrorOverlayStyle(node.borderSvg, style, Boolean(node.layer.border && node.layer.border.width > 0));
      this.mirrorOverlayStyle(node.maskBorderSvg, style, Boolean(node.layer.mask?.border && node.layer.mask.border.width > 0));
      this.updateMaskGeometry(node, state);
      this.updatePanel(node, state);
      this.updateGrade(node, state);
      if (node.media) this.syncMedia(node, t, playing, state);
    }
  }

  /**
   * Étalonnage (teinte/saturation/luminosité/contraste/exposition) et aberration chromatique à
   * l'instant courant. Un calque `adjust` n'a pas de contenu propre : ses réglages s'appliquent via
   * `backdrop-filter` à ce qui est peint derrière lui (les calques inférieurs), plutôt qu'à lui-même
   * via `filter` comme pour tout autre calque. N'écrit rien dans le DOM si rien n'a changé depuis la
   * dernière image (`gradeKey`/`filterKey`), même logique que `updateMaskGeometry`.
   */
  private updateGrade(node: LayerNode, state: LayerState): void {
    const useChroma = state.chromaAmount > 0;
    const useLight = Math.abs(state.lightness) > 0.001;
    const geometryKey = `${state.lightness}|${state.chromaAmount}`;
    if (node.gradeKey !== geometryKey) {
      node.gradeKey = geometryKey;
      node.gradeLight.setAttribute('values', `1 0 0 0 ${state.lightness} 0 1 0 0 ${state.lightness} 0 0 1 0 ${state.lightness} 0 0 0 1 0`);
      node.gradeOffsetR.setAttribute('dx', String(-state.chromaAmount));
      node.gradeOffsetB.setAttribute('dx', String(state.chromaAmount));
    }

    const parts = useChroma || useLight ? [`url(#${node.gradeFilterId})`] : [];
    parts.push(...nativeGradeFilterParts(state.hue, state.saturation, state.contrast, state.exposure));
    const css = parts.join(' ');
    const backdrop = node.layer.kind === 'adjust';
    const filterKey = `${backdrop ? 'backdrop' : 'filter'}|${css}`;
    if (node.filterKey === filterKey) return;
    node.filterKey = filterKey;
    node.el.style.filter = backdrop ? '' : css;
    node.el.style.backdropFilter = backdrop ? css : '';
    node.el.style.setProperty('-webkit-backdrop-filter', backdrop ? css : '');
  }

  /**
   * Affiche/masque un overlay de bordure et copie la position/taille/transform/opacité du calque.
   * `display:'block'` explicite quand visible : `.tm-border-overlay` est masqué par défaut via sa
   * règle CSS (`display:none`, pas juste l'absence de règle) — lui redonner `''` retomberait sur
   * cette règle, toujours masquée.
   */
  private mirrorOverlayStyle(overlay: SVGSVGElement, layerStyle: CSSStyleDeclaration, visible: boolean): void {
    const o = overlay.style;
    if (!visible) {
      o.display = 'none';
      return;
    }
    o.display = 'block';
    o.width = layerStyle.width;
    o.height = layerStyle.height;
    o.opacity = layerStyle.opacity;
    o.transform = layerStyle.transform;
    o.zIndex = layerStyle.zIndex;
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
    let panel: SVGSVGElement | undefined;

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
      case 'adjust':
        el = doc.createElement('div');
        break;
      case 'rough': {
        el = doc.createElement('div');
        rough = doc.createElementNS(SVG_NS, 'svg') as SVGSVGElement;
        rough.setAttribute('preserveAspectRatio', 'none');
        el.appendChild(rough);
        break;
      }
      case 'panel': {
        el = doc.createElement('div');
        panel = doc.createElementNS(SVG_NS, 'svg') as SVGSVGElement;
        el.appendChild(panel);
        break;
      }
    }

    el.classList.add('tm-layer', `tm-layer--${layer.kind}`);
    el.dataset['layerId'] = layer.id;

    const makeBorderOverlay = (): SVGSVGElement => {
      const svg = doc.createElementNS(SVG_NS, 'svg') as SVGSVGElement;
      svg.classList.add('tm-border-overlay');
      svg.setAttribute('viewBox', '0 0 100 100');
      svg.setAttribute('preserveAspectRatio', 'none');
      svg.style.display = 'none';
      return svg;
    };
    const borderSvg = makeBorderOverlay();
    const maskBorderSvg = makeBorderOverlay();

    const maskEl = doc.createElementNS(SVG_NS, 'mask') as SVGMaskElement;
    maskEl.id = `tm-mask-${this.instanceId}-${layer.id}`;
    maskEl.setAttribute('maskContentUnits', 'objectBoundingBox');
    this.defs.appendChild(maskEl);

    const grade = this.buildGradeFilter(doc, layer.id);

    return { signature, el, media, layer, rough, panel, borderSvg, maskEl, maskBorderSvg, ...grade };
  }

  /**
   * Filtre de réglage d'un calque (luminosité HSL additive + aberration chromatique) : structure
   * statique construite une seule fois (voir `LayerNode.gradeFilter`), recombinée canal par canal
   * (`feColorMatrix` isole rouge/vert/bleu, `feBlend` « screen » les refusionne) — la technique usuelle
   * pour une aberration chromatique en SVG pur, sans dépendance externe. Avec un décalage nul (`dx=0`,
   * cas le plus courant), la séparation/refusion reconstruit l'image inchangée : coût négligeable même
   * quand l'effet n'est pas référencé par `filter`/`backdrop-filter` (voir `updateGrade`).
   */
  private buildGradeFilter(
    doc: Document,
    layerId: string,
  ): Pick<LayerNode, 'gradeFilter' | 'gradeFilterId' | 'gradeLight' | 'gradeOffsetR' | 'gradeOffsetB'> {
    const id = `tm-grade-${this.instanceId}-${layerId}`;
    const filter = doc.createElementNS(SVG_NS, 'filter') as SVGFilterElement;
    filter.id = id;
    filter.setAttribute('x', '-0.3');
    filter.setAttribute('y', '-0.3');
    filter.setAttribute('width', '1.6');
    filter.setAttribute('height', '1.6');
    filter.setAttribute('color-interpolation-filters', 'sRGB');

    const fe = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string>): SVGElementTagNameMap[K] => {
      const el = doc.createElementNS(SVG_NS, tag) as SVGElementTagNameMap[K];
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
      filter.appendChild(el);
      return el;
    };

    const light = fe('feColorMatrix', { in: 'SourceGraphic', type: 'matrix', values: '1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0 1 0', result: 'lit' });
    const offsetR = fe('feOffset', { in: 'lit', dx: '0', dy: '0', result: 'rShift' });
    fe('feColorMatrix', { in: 'rShift', type: 'matrix', values: '1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0', result: 'rOnly' });
    const offsetB = fe('feOffset', { in: 'lit', dx: '0', dy: '0', result: 'bShift' });
    fe('feColorMatrix', { in: 'bShift', type: 'matrix', values: '0 0 0 0 0 0 0 0 0 0 0 0 1 0 0 0 0 0 1 0', result: 'bOnly' });
    fe('feColorMatrix', { in: 'lit', type: 'matrix', values: '0 0 0 0 0 0 1 0 0 0 0 0 0 0 0 0 0 0 1 0', result: 'gOnly' });
    fe('feBlend', { in: 'rOnly', in2: 'gOnly', mode: 'screen', result: 'rg' });
    fe('feBlend', { in: 'rg', in2: 'bOnly', mode: 'screen' });

    this.defs.appendChild(filter);
    return { gradeFilter: filter, gradeFilterId: id, gradeLight: light, gradeOffsetR: offsetR, gradeOffsetB: offsetB };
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
    node.panelKey = undefined; // contenu du panneau peut-être modifié : redessiné au prochain render()

    this.configureCrop(node);
    this.configureBorder(node);
    this.configureMask(node);
    this.configureMaskBorder(node);
  }

  /** Recadrage CSS (`clip-path`) à la forme du calque ; sans effet si `layer.crop` est absent. */
  private configureCrop(node: LayerNode): void {
    const clip = node.layer.crop ? shapeClipPath(node.layer.crop) : '';
    node.el.style.clipPath = clip;
    node.el.style.setProperty('-webkit-clip-path', clip);
  }

  /**
   * Construit un élément SVG natif (`rect`/`ellipse`/`polygon` selon la forme) tracé en pointillé non
   * mis à l'échelle (`vector-effect: non-scaling-stroke`), pour que l'épaisseur reste constante quel
   * que soit l'étirement du calque — partagé par la bordure de recadrage et celle du masque.
   */
  private buildBorderShapeEl(doc: Document, shape: Shape, border: Border): SVGGraphicsElement {
    const el = doc.createElementNS(SVG_NS, svgTagFor(shape.kind));
    setShapeGeometry(el, shape, 1);
    el.setAttribute('fill', 'none');
    el.setAttribute('stroke', border.color);
    el.setAttribute('stroke-width', String(border.width));
    el.setAttribute('vector-effect', 'non-scaling-stroke');
    el.setAttribute('stroke-linecap', 'round');
    el.setAttribute('stroke-linejoin', 'round');
    const dash = dashArrayFor(border.style, border.width);
    if (dash) el.setAttribute('stroke-dasharray', dash);
    return el;
  }

  /**
   * Reconstruit l'overlay de bordure du RECADRAGE (`Layer.border`). Suit `layer.crop` s'il est défini,
   * sinon le cadre complet (`FULL_RECT_SHAPE`) — un `border` CSS classique ne suivrait pas une forme
   * non rectangulaire (il resterait un rectangle, visuellement incohérent avec le recadrage).
   */
  private configureBorder(node: LayerNode): void {
    const { borderSvg, layer } = node;
    while (borderSvg.lastChild) borderSvg.lastChild.remove();
    const border = layer.border;
    if (!border || border.width <= 0) return; // l'affichage/masquage de l'overlay se fait dans render(), selon l'état actif
    const shape = layer.crop ?? FULL_RECT_SHAPE;
    borderSvg.appendChild(this.buildBorderShapeEl(borderSvg.ownerDocument, shape, border));
  }

  /**
   * Reconstruit l'overlay de bordure du MASQUE (`Mask.border`), indépendante de celle du recadrage.
   * Contrairement au recadrage, la géométrie du masque est animable : la boîte posée ici (0–100,
   * repli neutre) est immédiatement remplacée au premier `render()` par `updateMaskGeometry`, qui
   * garde la référence via `node.maskBorderShapeEl`.
   */
  private configureMaskBorder(node: LayerNode): void {
    const { maskBorderSvg, layer } = node;
    while (maskBorderSvg.lastChild) maskBorderSvg.lastChild.remove();
    node.maskBorderShapeEl = undefined;
    const mask = layer.mask;
    const border = mask?.border;
    if (!mask || !border || border.width <= 0) return;
    const shape: Shape = { kind: mask.kind, x0: 0, y0: 0, x1: 100, y1: 100, corner: mask.corner, sides: mask.sides, rotation: mask.rotation, points: mask.points };
    const el = this.buildBorderShapeEl(maskBorderSvg.ownerDocument, shape, border);
    maskBorderSvg.appendChild(el);
    node.maskBorderShapeEl = el;
  }

  /**
   * (Re)construit le squelette statique de la définition `<mask>` du calque (fond + forme + filtre de
   * flou) et la référence via `mask-image`. `kind`/`mode` ne sont pas animables (`Layer.mask`) : rebâtir
   * ici, une fois par `setScene()`, suffit. La géométrie de la forme et l'intensité du flou, elles, SONT
   * animables (`maskX0..maskY1`/`maskFeather`, voir `ANIMATABLE_PROPS`) — `render()` les met à jour à
   * chaque image via les références `node.maskShapeEl`/`node.maskBlur` conservées ici.
   * `maskContentUnits="objectBoundingBox"` : la géométrie (fractions 0–1 de la boîte du calque) suit
   * automatiquement sa taille réelle, même si elle change d'une image à l'autre.
   *
   * Le filtre de flou n'est référencé (`filter="url(#...)"`) sur la forme QUE si `maskFeather > 0` à
   * l'instant courant (voir `updateMaskGeometry`) : lui laisser une référence `filter` permanente, même
   * avec `stdDeviation="0 0"`, s'est avéré produire un masque qui ne révèle rien dans certains
   * navigateurs — la région de filtre (`objectBoundingBox`) se calcule mal combinée à la géométrie,
   * elle-même en `objectBoundingBox` (`maskContentUnits`), de la forme masquée. Un contour net (le cas
   * le plus courant, « masque classique » sans adoucissement) ne passe donc par aucun filtre.
   */
  private configureMask(node: LayerNode): void {
    const { maskEl, el, layer } = node;
    while (maskEl.lastChild) maskEl.lastChild.remove();
    node.maskShapeEl = undefined;
    node.maskBlur = undefined;
    node.maskGeometryKey = undefined;
    const mask = layer.mask;
    if (!mask) {
      el.style.maskImage = '';
      el.style.setProperty('-webkit-mask-image', '');
      return;
    }
    el.style.maskImage = `url(#${maskEl.id})`;
    el.style.setProperty('-webkit-mask-image', `url(#${maskEl.id})`);
    const doc = maskEl.ownerDocument;

    // « subtract » : fond révélé (blanc) partout, la forme (noire) découpe l'intérieur.
    // « reveal » (classique) : rien à poser — hors de la forme est déjà transparent/masqué par défaut.
    if (mask.mode === 'subtract') {
      const bg = doc.createElementNS(SVG_NS, 'rect');
      bg.setAttribute('x', '0');
      bg.setAttribute('y', '0');
      bg.setAttribute('width', '1');
      bg.setAttribute('height', '1');
      bg.setAttribute('fill', 'white');
      maskEl.appendChild(bg);
    }

    const filter = doc.createElementNS(SVG_NS, 'filter');
    filter.id = `tm-feather-${this.instanceId}-${layer.id}`;
    filter.setAttribute('x', '-0.5');
    filter.setAttribute('y', '-0.5');
    filter.setAttribute('width', '2');
    filter.setAttribute('height', '2');
    const blur = doc.createElementNS(SVG_NS, 'feGaussianBlur');
    blur.setAttribute('stdDeviation', '0 0');
    filter.appendChild(blur);
    maskEl.appendChild(filter);

    const shapeEl = doc.createElementNS(SVG_NS, svgTagFor(mask.kind));
    shapeEl.setAttribute('fill', mask.mode === 'subtract' ? 'black' : 'white');
    maskEl.appendChild(shapeEl);

    node.maskShapeEl = shapeEl;
    node.maskBlur = blur;
  }

  /**
   * Géométrie/flou du masque à l'instant courant (propriétés animables échantillonnées dans `state`) —
   * met aussi à jour sa bordure (`maskBorderShapeEl`), qui partage exactement la même forme/boîte.
   * N'écrit rien dans le DOM si rien n'a changé depuis la dernière image (`maskGeometryKey`) : un
   * masque statique (l'immense majorité des cas) ne doit coûter qu'une seule recomposition, pas une
   * par image — la réécrire inutilement à l'identique provoque des saccades visibles à la lecture.
   */
  private updateMaskGeometry(node: LayerNode, state: LayerState): void {
    const { layer, maskShapeEl, maskBlur, maskBorderShapeEl } = node;
    if (!layer.mask) return;
    const { kind, corner, sides, rotation } = layer.mask;
    const key = `${kind}|${state.maskX0}|${state.maskY0}|${state.maskX1}|${state.maskY1}|${corner}|${sides}|${rotation}|${state.maskFeather}|${state.width}|${state.height}`;
    if (node.maskGeometryKey === key) return;
    node.maskGeometryKey = key;

    const shape: Shape = { kind, x0: state.maskX0, y0: state.maskY0, x1: state.maskX1, y1: state.maskY1, corner, sides, rotation, points: layer.mask.points };
    if (maskBorderShapeEl) setShapeGeometry(maskBorderShapeEl, shape, 1);
    if (!maskShapeEl) return;
    setShapeGeometry(maskShapeEl, shape, 0.01);
    if (maskBlur) {
      // Référence le filtre seulement si un adoucissement est réellement demandé (voir `configureMask`) :
      // un masque net (le cas courant) ne passe par aucun filtre.
      const filterId = maskBlur.parentElement?.id;
      if (state.maskFeather > 0 && filterId) {
        const width = Math.max(1, state.width);
        const height = Math.max(1, state.height);
        maskBlur.setAttribute('stdDeviation', `${state.maskFeather / width} ${state.maskFeather / height}`);
        maskShapeEl.setAttribute('filter', `url(#${filterId})`);
      } else {
        maskShapeEl.removeAttribute('filter');
      }
    }
  }

  /**
   * Dessine le panneau en pixels du calque (pas en `viewBox` étirée) : un carré/cercle reste un
   * carré/cercle et le bord garde son épaisseur quand la boîte change de proportions. Taille animable,
   * donc vérifiée à chaque image ; le DOM n'est réécrit que si elle (ou le contenu) a changé.
   */
  private updatePanel(node: LayerNode, state: LayerState): void {
    const { panel: svg, layer } = node;
    if (!svg || !layer.panel) return;
    const width = Math.max(0, state.width);
    const height = Math.max(0, state.height);
    const key = `${width}|${height}`;
    if (node.panelKey === key) return;
    node.panelKey = key;
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    while (svg.lastChild) svg.lastChild.remove();
    const { tag, attrs } = panelGeometry(layer.panel, width, height);
    const el = svg.ownerDocument.createElementNS(SVG_NS, tag);
    for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, value);
    el.setAttribute('fill', layer.panel.fill);
    const border = layer.panel.border;
    if (border && border.width > 0) {
      el.setAttribute('stroke', border.color);
      el.setAttribute('stroke-width', String(border.width));
      el.setAttribute('stroke-linejoin', 'round');
      el.setAttribute('stroke-linecap', 'round');
      const dash = dashArrayFor(border.style, border.width);
      if (dash) el.setAttribute('stroke-dasharray', dash);
    }
    svg.appendChild(el);
  }

  /** Reconstruit le contenu SVG d'un calque « rough » à partir de ses traits (peu coûteux : quelques traits). */
  private configureRough(svg: SVGSVGElement, rough: NonNullable<Layer['rough']>): void {
    const doc = svg.ownerDocument;
    const { width, height, strokes, background } = rough;
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    svg.style.background = background;
    while (svg.lastChild) svg.lastChild.remove();
    for (const stroke of strokes) {
      const { d, fill } = roughStrokeGeometry(stroke);
      const path = doc.createElementNS(SVG_NS, 'path');
      path.setAttribute('d', d);
      if (fill) {
        path.setAttribute('fill', stroke.color);
        path.setAttribute('stroke', 'none');
      } else {
        path.setAttribute('fill', 'none');
        path.setAttribute('stroke', stroke.color);
        path.setAttribute('stroke-width', String(stroke.width));
        path.setAttribute('stroke-linecap', 'round');
        path.setAttribute('stroke-linejoin', 'round');
      }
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
    node.borderSvg.remove();
    node.maskBorderSvg.remove();
    node.maskEl.remove();
    node.gradeFilter.remove();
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
