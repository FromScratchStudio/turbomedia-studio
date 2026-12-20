import {
  applyChannelValues,
  applyGroupBinding,
  contentRect,
  groupSkinFor,
  channelBaseValue,
  ClipMixer,
  composeGroupState,
  computeGroupProps,
  computeLayerState,
  findAsset,
  findClip,
  getAudioEffects,
  mediaLoopMode,
  sectionLoopPosition,
  sampleClip,
  sampleDeformAt,
  type Border,
  type CustomFont,
  type Group,
  type GroupJitter,
  type Layer,
  type LayerDeform,
  type LayerProps,
  type LayerState,
  type Project,
  type Sequence,
  type GroupSkin,
  type PlayClipOptions,
  type Shape,
} from '@turbomedia/core';
import { LayerAudioChain } from './audio';
import { fontStackFamilies } from './comicFontFamilies';
import { isAutoplayRefusal, needsWebAudio, webAudioCanRead } from './mediaPolicy';
import { blendModeCss, needsInvertSandwich } from './blend';
import { DeformSurface, WebGLMeshRasterizer, type DeformBackend, type DeformStats } from './deform';
import { isCapturableKind, layerCaptureBounds } from './capture';
import { blinkMultiplier, nativeGradeFilterParts, shakeOffset } from './effects';
import { panelGeometry } from './panel';
import { renderRough } from './rough';
import { FULL_RECT_SHAPE, shapeClipPath, shapeVertices } from './shape';
import { PLAYER_CSS } from './styles';

/** Résout le chemin d'un `Asset` ou d'une `CustomFont` (les deux n'ont que `src` en commun) vers une URL utilisable. */
export type AssetUrlResolver = (item: { src: string }) => string;

export interface RendererOptions {
  resolveUrl: AssetUrlResolver;
  /** `editor` : aucun calque ne capte la souris (l'éditeur gère la sélection par-dessus). */
  mode: 'player' | 'editor';
  /** Rendu des images déformées (voir `DeformBackend`) ; `auto` par défaut. */
  deformBackend?: DeformBackend;
  /**
   * Règles `@font-face` à intégrer aux captures PNG pour ces familles (une capture est une image SVG
   * isolée : elle ne voit pas les polices du document). L'éditeur y fournit les polices BD utilisées ;
   * sans cette option, les captures retombent sur les polices de repli.
   */
  captureFontCss?: (families: string[]) => Promise<string> | string;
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
  /**
   * Mode « soustraction » : deux voiles plein cadre `backdrop-filter: invert(1)` qui encadrent le calque
   * dans l'ordre de peinture (même z-index, `before` juste avant lui dans le DOM, `after` juste après —
   * avant ses overlays de bordure, qui restent peints normalement). Voir `needsInvertSandwich`.
   */
  invertVeils?: { before: HTMLDivElement; after: HTMLDivElement };
  /** Calque mobile pendant la lecture (voir `isMovingLayer`) : promu en couche GPU tant que la lecture dure. */
  moving?: boolean;
  /** Lecture avec son refusée (autoplay, pas encore de geste) : le média joue MUET jusqu'au premier geste (`unlockAudio`). */
  autoplayMuted?: boolean;
  /** `play()` en cours (promesse non résolue) : ne pas le redemander à chaque image. */
  playPending?: boolean;
  /** Instant (`performance.now()`) du dernier recalage en lecture (voir `RESYNC_COOLDOWN_MS`). */
  lastResyncAt?: number;
  /** Boucle de section en cours (voir `holdMedia`) : numéro du tour ; absent = le média suit la timeline. */
  holdCycle?: number;
  /** Effets audio demandés mais illisibles par Web Audio (CORS / file://) : signalé une seule fois. */
  webAudioWarned?: boolean;
  gradeFilter: SVGFilterElement;
  gradeFilterId: string;
  gradeLight: SVGFEColorMatrixElement;
  gradeOffsetR: SVGFEOffsetElement;
  gradeOffsetB: SVGFEOffsetElement;
  /** Dernières valeurs appliquées au filtre de réglage / dernière chaîne `filter` CSS écrite (évite les réécritures identiques, même logique que `maskGeometryKey`). */
  gradeKey?: string;
  filterKey?: string;
  /** Calque image déformé (`layer.deform`) : contenu dessiné par un canevas au lieu d'un `<img>` (voir `DeformSurface`). */
  deform?: DeformSurface;
  /** Dernier état calculé du calque (taille, échelle) : permet de redessiner ses clips sans recalculer toute la scène. */
  lastState?: LayerState;
  /** Dernier état propre (avant le groupe), et dernier pliage par le squelette du groupe (voir `groupSkinOf`). */
  lastLocal?: LayerState;
  groupSkin?: { key: string; skin: GroupSkin };
  /** Déformation effective mémorisée (timeline + clips) : rien n'est recalculé tant que ses entrées n'ont pas changé. */
  deformCache?: { timeline: LayerDeform; version: number; preview?: ClipPreview; result: LayerDeform };
}

/** Aperçu d'un clip dans l'éditeur : le calque montre ce clip à son temps local `time`. */
export interface ClipPreview {
  layerId: string;
  clipId: string;
  time: number;
}

/** Fin d'un clip non bouclé, remontée au lecteur (événement `clipend`). */
export interface LayerClipEnd {
  layerId: string;
  clipId: string;
}

/** Valeurs d'un groupe à l'image courante, partagées par tous ses membres (voir `SceneRenderer.withGroup`). */
interface GroupFrame {
  g: LayerProps;
  jitter: GroupJitter;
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
/**
 * Délai minimal entre deux recalages d'un média en lecture (ms). Un recalage (`currentTime = …`) vide le
 * tampon du décodeur : la vidéo cale le temps de le remplir. Sans ce délai, une image lente (grande
 * fenêtre, machine chargée) creusait l'écart, déclenchait un recalage, qui creusait l'écart à son tour…
 * — la vidéo restait figée puis saccadait en boucle.
 */
const RESYNC_COOLDOWN_MS = 1000;
/** Propriétés animées par image d'un calque « mobile » (voir `isMovingLayer`). */
const MOTION_PROPS = ['x', 'y', 'rotation', 'scale', 'opacity', 'shakeIntensity', 'blinkAmount'] as const;

/**
 * Le calque bouge-t-il pendant la lecture (transform/opacité changent d'une image à l'autre) ? Ces calques
 * sont promus en couche GPU le temps de la lecture (`will-change`) : déplacer/zoomer/fondre devient une
 * simple composition, au lieu de repeindre toute la scène à chaque image — coût qui grandit avec la
 * surface affichée (fenêtre agrandie, plein écran, écran haute densité).
 */
function isMovingLayer(layer: Layer, groups: Map<string, Group>): boolean {
  if (layer.motionPath) return true;
  if (MOTION_PROPS.some((p) => (layer.tracks[p]?.length ?? 0) > 1 || (p === 'shakeIntensity' || p === 'blinkAmount' ? layer.props[p] > 0 : false))) return true;
  const group = layer.groupId ? groups.get(layer.groupId) : undefined;
  return Boolean(group && (MOTION_PROPS.some((p) => (group.tracks[p]?.length ?? 0) > 1) || group.props.shakeIntensity > 0 || group.props.blinkAmount > 0));
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** Fréquence max. de relecture de l'échelle d'affichage (`getBoundingClientRect` force un calcul de mise en page). */
const SCREEN_SCALE_REFRESH_MS = 500;

/** `canvas.toBlob` encapsulée en promesse (voir `captureStage`/`captureLayer`). */
function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Rendu PNG impossible (toBlob a renvoyé null — image trop grande, ou contexte indisponible)'))), 'image/png');
  });
}

/** `media.play()` toujours sous forme de promesse (anciens navigateurs : pas de valeur de retour, ou exception synchrone). */
function attemptPlay(media: HTMLMediaElement): Promise<void> {
  try {
    return Promise.resolve(media.play());
  } catch (error) {
    return Promise.reject(error);
  }
}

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
  /** Groupes de la séquence courante (voir `withGroup`), remplacés à chaque `setScene()`. */
  private groups = new Map<string, Group>();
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
  /** Pixels d'écran par pixel de scène, mis en cache (voir `screenScale`). */
  private screenScaleCache = { value: 1, at: Number.NEGATIVE_INFINITY };
  /** Calque riggé montré dans la pose de REPOS de son squelette (édition du squelette ou des poids dans l'éditeur) ; `null` : aucun. */
  private restPoseLayerId: string | null = null;
  /** Lecteurs de clips par calque (mode `player` seulement : l'éditeur montre la timeline, et les clips en aperçu). */
  private readonly clipMixers = new Map<string, ClipMixer>();
  private clipPreview: ClipPreview | null = null;
  /** Groupe riggé montré au repos (édition de son squelette dans l'éditeur) ; `null` : aucun. */
  private restPoseGroupId: string | null = null;
  /** Dimensions intrinsèques des assets (rectangle du contenu d'une image pliée par le squelette de son groupe). */
  private assetSizes = new Map<string, { width: number; height: number }>();

  /** Retrait des écouteurs de geste posés sur le document (voir `unlockAudio`). */
  private readonly removeGestureListeners: () => void;

  constructor(
    host: HTMLElement,
    private readonly options: RendererOptions,
  ) {
    this.stage = host.ownerDocument.createElement('div');
    this.stage.className = 'tm-stage';
    host.appendChild(this.stage);

    // Le son n'est autorisé qu'à partir d'un geste de l'utilisateur, et certains navigateurs (Safari/iOS)
    // exigent que le contexte audio soit relancé PENDANT ce geste : on l'écoute sur tout le document
    // (contrôles du player, mais aussi boutons de la page hôte qui pilotent le player par son API).
    const doc = host.ownerDocument;
    const unlock = () => this.unlockAudio();
    const gestures = ['pointerdown', 'keydown', 'touchend'] as const;
    for (const type of gestures) doc.addEventListener(type, unlock, { capture: true, passive: true });
    this.removeGestureListeners = () => gestures.forEach((type) => doc.removeEventListener(type, unlock, { capture: true }));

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
    this.groups = new Map(sequence.groups.map((g) => [g.id, g]));
    this.assetSizes = new Map(project.assets.map((a) => [a.id, { width: a.width ?? 0, height: a.height ?? 0 }]));

    const seen = new Set<string>();
    sequence.layers.forEach((layer, index) => {
      const asset = findAsset(project, layer.assetId);
      const url = asset ? this.options.resolveUrl(asset) : '';
      // Activer/retirer la déformation change la nature du contenu (`<img>` ↔ canevas) : nœud reconstruit.
      const signature = `${layer.kind}|${layer.assetId ?? ''}|${url}|${layer.kind === 'image' && layer.deform ? 'deform' : ''}`;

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
    this.syncClipMixers();
  }

  // ─── Clips (animations autonomes des déformations) ─────────────────────────

  /**
   * Un lecteur de clips par calque qui en a (mode `player`) ; le clip de fond (`autoplayClipId`) démarre
   * dès que le calque entre en scène. Les lecteurs des calques qui quittent la scène sont oubliés.
   */
  private syncClipMixers(): void {
    if (this.options.mode !== 'player') return;
    for (const [id] of this.clipMixers) if (!this.nodes.get(id)?.layer.deform?.clips) this.clipMixers.delete(id);
    for (const [id, node] of this.nodes) {
      const deform = node.layer.deform;
      if (!deform?.clips || this.clipMixers.has(id)) continue;
      const mixer = new ClipMixer(() => findClip(this.nodes.get(id)?.layer.deform, this.nodes.get(id)?.layer.deform?.autoplayClipId ?? ''));
      this.clipMixers.set(id, mixer);
      const idle = findClip(deform, deform.autoplayClipId ?? '');
      if (idle) mixer.play(idle, { transition: 0 });
    }
  }

  /** Lecteur de clips d'un calque (`undefined` : calque absent de la scène, sans clip, ou mode éditeur). */
  clipMixer(layerId: string): ClipMixer | undefined {
    return this.clipMixers.get(layerId);
  }

  /** Lance un clip (id ou nom) sur un calque. Renvoie `false` si le calque ou le clip est introuvable. */
  playClip(layerId: string, clip: string, options?: PlayClipOptions): boolean {
    const mixer = this.clipMixers.get(layerId);
    const found = findClip(this.nodes.get(layerId)?.layer.deform, clip);
    if (!mixer || !found) return false;
    mixer.play(found, options);
    return true;
  }

  /**
   * Fait avancer les clips de `dt` ms réelles. Renvoie s'il en reste d'actifs (il faut encore des images)
   * et les clips terminés pendant ce pas.
   */
  advanceClips(dt: number): { active: boolean; ended: LayerClipEnd[] } {
    let active = false;
    const ended: LayerClipEnd[] = [];
    for (const [layerId, mixer] of this.clipMixers) {
      for (const e of mixer.advance(dt)) ended.push({ layerId, clipId: e.clipId });
      active ||= mixer.active;
    }
    return { active, ended };
  }

  /**
   * Redessine seulement les calques dont les clips ont changé, avec leur dernier état (horloge de fond :
   * la séquence est à l'arrêt, inutile de recalculer toute la scène).
   */
  renderClipLayers(t: number): void {
    const batch = this.options.deformBackend !== 'canvas2d' ? WebGLMeshRasterizer.for(this.stage.ownerDocument) : null;
    batch?.beginBatch();
    try {
      for (const [layerId] of this.clipMixers) {
        const node = this.nodes.get(layerId);
        if (node?.deform && node.lastState?.active) {
          const groupSkin = node.lastLocal ? this.groupSkinOf(node, node.lastLocal, t) : undefined;
          node.deform.update(this.layerForDeform(node, t), node.lastState, { pose: node.layer.id !== this.restPoseLayerId, groupSkin });
        }
      }
    } finally {
      batch?.endBatch();
    }
  }

  /** Éditeur : montre un clip à un temps local donné sur son calque (`null` : retour à la timeline). Prend effet au prochain rendu. */
  setClipPreview(preview: ClipPreview | null): void {
    this.clipPreview = preview;
  }

  /** Calque avec sa déformation effective à l'instant `t` : timeline, puis clips (lecteur) ou aperçu de clip (éditeur). */
  private layerForDeform(node: LayerNode, t: number): Layer {
    const deform = node.layer.deform!;
    const timeline = sampleDeformAt(deform, t);
    const mixer = this.clipMixers.get(node.layer.id);
    const preview = this.clipPreview?.layerId === node.layer.id ? this.clipPreview : undefined;
    const version = mixer?.version ?? 0;
    const cache = node.deformCache;
    if (cache && cache.timeline === timeline && cache.version === version && cache.preview === preview) return { ...node.layer, deform: cache.result };
    let result = timeline;
    if (preview) {
      const clip = findClip(deform, preview.clipId);
      if (clip) result = applyChannelValues(timeline, sampleClip(clip, preview.time, timeline));
    } else if (mixer) {
      result = applyChannelValues(timeline, mixer.values(timeline, (channel) => channelBaseValue(timeline, channel) ?? 0));
    }
    node.deformCache = { timeline, version, preview, result };
    return { ...node.layer, deform: result };
  }

  /**
   * Charge et enregistre (`document.fonts`) les polices importées par l'utilisateur référencées par ce
   * projet — à la demande, uniquement celles réellement présentes dans `project.customFonts`, jamais au
   * démarrage du player. C'est aussi par ce chemin que le player reçoit les polices du catalogue BD
   * utilisées par un projet exporté (intégrées en `data:` à l'export, voir `embeddedComicFonts`).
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
    const groupFrames = new Map<string, GroupFrame>();
    // Images déformées dessinées en WebGL : regroupées en un seul lot par image (voir `WebGLMeshRasterizer.beginBatch`).
    const batch = this.options.deformBackend !== 'canvas2d' && [...this.nodes.values()].some((n) => n.deform) ? WebGLMeshRasterizer.for(this.stage.ownerDocument) : null;
    batch?.beginBatch();
    try {
      this.renderNodes(t, playing, groupFrames);
    } finally {
      batch?.endBatch();
    }
  }

  private renderNodes(t: number, playing: boolean, groupFrames: Map<string, GroupFrame>): void {
    for (const node of this.nodes.values()) {
      const local = computeLayerState(node.layer, t);
      const { style } = node.el;
      if (!local.active) {
        style.display = 'none';
        node.borderSvg.style.display = 'none';
        node.maskBorderSvg.style.display = 'none';
        this.showInvertVeils(node, false);
        // Un son qui finit pile sur le point d'arrêt continue sa boucle de section (voir `holdMedia`).
        if (node.media && !node.media.paused && node.holdCycle === undefined) node.media.pause();
        continue;
      }
      // La trajectoire place le calque dans SON repère (celui du groupe s'il en a un) : elle est donc
      // appliquée avant la composition avec le groupe, pas après.
      const point = node.layer.motionPath ? this.pointOnPath(node, node.layer.motionPath.d, local.progress) : null;
      const positioned = point ? { ...local, x: point.x, y: point.y } : local;
      const state = this.withGroup(node.layer, positioned, t, groupFrames, true);
      node.lastLocal = positioned;
      style.display = '';
      const willChange = playing && node.moving ? 'transform, opacity' : '';
      if (style.willChange !== willChange) style.willChange = willChange;
      style.width = `${state.width}px`;
      style.height = `${state.height}px`;
      style.opacity = String(clamp01(state.opacity) * blinkMultiplier(node.layer.id, t, state.blinkAmount, state.blinkSpeed, state.blinkChaos));
      const shake = shakeOffset(node.layer.id, t, state.shakeIntensity, state.shakeSpeed);
      const x = state.x + shake.dx;
      const y = state.y + shake.dy;
      style.transform = `translate(${x}px, ${y}px) rotate(${state.rotation + shake.dr}deg) scale(${state.scale})`;
      // Les bordures (recadrage et masque) sont des overlays SVG distincts (voir `configureBorder`/
      // `configureMaskBorder`) : ils mime exactement la position/taille/transform/opacité du calque.
      this.mirrorOverlayStyle(node.borderSvg, style, Boolean(node.layer.border && node.layer.border.width > 0));
      this.mirrorOverlayStyle(node.maskBorderSvg, style, Boolean(node.layer.mask?.border && node.layer.mask.border.width > 0));
      this.showInvertVeils(node, true);
      this.updateMaskGeometry(node, state);
      this.updatePanel(node, state);
      this.updateGrade(node, state);
      node.lastState = state;
      if (node.deform) node.deform.update(this.layerForDeform(node, t), state, { pose: node.layer.id !== this.restPoseLayerId, groupSkin: this.groupSkinOf(node, positioned, t) });
      if (node.media) this.syncMedia(node, t, playing, state);
    }
  }

  /**
   * Pixels d'écran par pixel de scène : densité de l'écran × zoom courant de l'affichage (mise à
   * l'échelle du player dans sa page, zoom du canevas de l'éditeur…). Sert à dessiner les images
   * déformées à la bonne résolution. Relu au plus toutes les `SCREEN_SCALE_REFRESH_MS`.
   */
  private readonly screenScale = (): number => {
    const now = performance.now();
    if (now - this.screenScaleCache.at < SCREEN_SCALE_REFRESH_MS) return this.screenScaleCache.value;
    const view = this.stage.ownerDocument.defaultView;
    const dpr = view?.devicePixelRatio || 1;
    const width = parseFloat(this.stage.style.width) || 0;
    const shown = this.stage.getBoundingClientRect().width;
    const zoom = width > 0 && shown > 0 ? shown / width : 1;
    this.screenScaleCache = { value: dpr * zoom, at: now };
    return this.screenScaleCache.value;
  };

  /**
   * Éditeur : montre le calque `layerId` dans la pose de repos de son squelette (modes qui travaillent
   * au repos : maillage, squelette, poids), ou rétablit la pose courante (`null`). Sans effet sur le
   * projet ; prend effet au prochain `render`. Le lecteur ne l'utilise jamais.
   */
  setRestPoseLayer(layerId: string | null): void {
    this.restPoseLayerId = layerId;
  }

  /** État du dernier dessin de chaque image déformée (mesures de performance, tests). */
  deformStats(): Map<string, DeformStats> {
    const stats = new Map<string, DeformStats>();
    for (const [id, node] of this.nodes) if (node.deform) stats.set(id, node.deform.lastStats);
    return stats;
  }

  /**
   * État effectif d'un calque membre d'un groupe (voir `composeGroupState`) ; inchangé hors groupe.
   * Les valeurs du groupe et, si `withJitter`, son tremblement/clignotement d'ensemble (graine = id du
   * GROUPE, pour que tous ses membres tremblent et clignotent à l'unisson plutôt que chacun pour son
   * compte) sont calculés une seule fois par image et par groupe (`frames`).
   */
  private withGroup(layer: Layer, local: LayerState, t: number, frames: Map<string, GroupFrame>, withJitter: boolean): LayerState {
    const group = layer.groupId ? this.groups.get(layer.groupId) : undefined;
    if (!group) return local;
    let frame = frames.get(group.id);
    if (!frame) {
      const g = computeGroupProps(group, t);
      const shake = withJitter ? shakeOffset(group.id, t, g.shakeIntensity, g.shakeSpeed) : { dx: 0, dy: 0, dr: 0 };
      const blink = withJitter ? blinkMultiplier(group.id, t, g.blinkAmount, g.blinkSpeed, g.blinkChaos) : 1;
      frame = { g, jitter: { ...shake, opacity: blink } };
      frames.set(group.id, frame);
    }
    // Squelette du groupe (cas multicouche) : un calque rattaché à un os le suit, AVANT la transformation du groupe.
    const bound = group.id === this.restPoseGroupId ? local : applyGroupBinding(layer, local, group, t);
    return composeGroupState(bound, group, frame.g, frame.jitter);
  }

  /** Éditeur : montre le groupe `groupId` dans la pose de repos de son squelette (édition du squelette), ou rétablit la pose (`null`). */
  setRestPoseGroup(groupId: string | null): void {
    this.restPoseGroupId = groupId;
  }

  /**
   * Pliage d'une image rattachée à plusieurs os du squelette de son groupe, à l'instant `t` (`undefined`
   * sinon). Le même objet est renvoyé tant que rien ne change : la surface ne redessine pas.
   */
  private groupSkinOf(node: LayerNode, local: LayerState, t: number): GroupSkin | undefined {
    const layer = node.layer;
    const group = layer.groupId ? this.groups.get(layer.groupId) : undefined;
    if (!group?.rig || !layer.bind || group.id === this.restPoseGroupId) return undefined;
    const size = this.assetSizes.get(layer.assetId ?? '');
    const rect = contentRect(layer.fit, local.width, local.height, size?.width ?? 0, size?.height ?? 0);
    const skin = groupSkinFor(layer, local, group, t, rect);
    if (!skin) return undefined;
    const key = [...skin.toGroup, ...skin.deltas.flat(), ...skin.segments].map((v) => v.toFixed(5)).join(',');
    if (node.groupSkin?.key === key) return node.groupSkin.skin;
    node.groupSkin = { key, skin };
    return skin;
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
      else node.media.muted = effective || Boolean(node.autoplayMuted);
    }
  }

  /** Met en pause tous les médias (ex. fermeture de l'aperçu). */
  pauseAll(): void {
    for (const node of this.nodes.values()) node.media?.pause();
  }

  /**
   * Capture toute la scène, telle que rendue à l'instant courant (dernier appel à `render()`), en PNG —
   * à la résolution native du projet (`project.stage.width/height`), pas celle, éventuellement zoomée,
   * d'un aperçu éditeur. Voir `rasterizeStage` pour la technique et ses limites (origine croisée,
   * `<iframe>`).
   */
  async captureStage(): Promise<Blob> {
    const canvas = await this.rasterizeStage();
    return canvasToBlob(canvas);
  }

  /**
   * Pixels de la scène (ou d'un seul calque, isolé des autres, si `onlyLayerId`) à l'instant courant, ramenés à
   * `maxSide` px sur leur plus grand côté : de quoi détecter des zones (pot de peinture) sans manipuler une
   * image pleine résolution. `scale` = rapport pixels échantillonnés / pixels de la scène. Même technique et
   * mêmes limites que `captureStage` (média d'une autre origine sans CORS : la lecture des pixels échoue).
   */
  async sampleStage(onlyLayerId?: string, maxSide = 1024): Promise<{ image: ImageData; scale: number }> {
    const full = await this.rasterizeStage(onlyLayerId);
    const scale = Math.min(1, maxSide / Math.max(full.width, full.height));
    const canvas = this.stage.ownerDocument.createElement('canvas');
    canvas.width = Math.max(1, Math.round(full.width * scale));
    canvas.height = Math.max(1, Math.round(full.height * scale));
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Contexte canevas 2D indisponible');
    ctx.drawImage(full, 0, 0, canvas.width, canvas.height);
    return { image: ctx.getImageData(0, 0, canvas.width, canvas.height), scale };
  }

  /**
   * Capture UN SEUL calque, isolé des autres (masqués dans le clone rasterisé — voir `rasterizeStage`),
   * cadré sur sa zone visible à l'instant `t` (réduite par son recadrage/masque, voir
   * `layerCaptureBounds`) plutôt que sur tout son cadre. `null` si le calque est introuvable, inactif
   * à `t`, ou d'un genre non capturable (`isCapturableKind` — audio, réglages, ou contenu `<iframe>`,
   * jamais visible dans une capture quelle que soit la technique).
   */
  async captureLayer(layerId: string, t: number): Promise<Blob | null> {
    const node = this.nodes.get(layerId);
    if (!node || !isCapturableKind(node.layer.kind)) return null;
    const local = computeLayerState(node.layer, t);
    if (!local.active) return null;
    // Position réelle à l'écran (composée avec le groupe, sans son tremblement — un cadrage n'a pas à trembler).
    const state = this.withGroup(node.layer, local, t, new Map(), false);
    const bounds = layerCaptureBounds(state, node.layer.crop, node.layer.mask);
    const full = await this.rasterizeStage(layerId);
    const canvas = this.stage.ownerDocument.createElement('canvas');
    canvas.width = bounds.width;
    canvas.height = bounds.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Contexte canevas 2D indisponible');
    ctx.drawImage(full, bounds.x, bounds.y, bounds.width, bounds.height, 0, 0, bounds.width, bounds.height);
    return canvasToBlob(canvas);
  }

  /**
   * Instantané (image décodée courante) de chaque calque vidéo, en `data:` URL — un clone du DOM
   * (`cloneNode`) ne préserve pas l'image décodée d'une `<video>` (seule la source, pas l'état de
   * lecture) : sans ce remplacement, `rasterizeStage` produirait une vidéo vide ou figée sur sa
   * première image. Capture manquante (vidéo pas encore prête, ou d'une autre origine sans CORS —
   * canevas « souillé ») : simplement absente de la map, pas d'erreur bloquante.
   */
  private snapshotVideoFrames(): Map<string, string> {
    const doc = this.stage.ownerDocument;
    const snapshots = new Map<string, string>();
    for (const node of this.nodes.values()) {
      if (!(node.media instanceof HTMLVideoElement) || node.media.readyState < 2) continue;
      const canvas = doc.createElement('canvas');
      canvas.width = node.media.videoWidth || 1;
      canvas.height = node.media.videoHeight || 1;
      const ctx = canvas.getContext('2d');
      if (!ctx) continue;
      try {
        ctx.drawImage(node.media, 0, 0, canvas.width, canvas.height);
        snapshots.set(node.layer.id, canvas.toDataURL('image/png'));
      } catch {
        // Vidéo d'une autre origine sans CORS : canevas « souillé », capture impossible pour ce calque.
      }
    }
    return snapshots;
  }

  /**
   * Rasterise la scène (ou un seul calque, si `onlyLayerId`) sur un canevas à sa résolution native —
   * technique `<foreignObject>` : un clone du DOM de la scène (styles dynamiques déjà en ligne sur
   * chaque calque, voir `render()`/`configure()` — et les `<defs>` de masque/filtre, déjà inclus dans
   * le clone puisqu'ils vivent dans `pathHost`, lui-même un enfant de `this.stage`) est sérialisé dans
   * un document SVG autonome avec son propre `<style>` (`PLAYER_CSS` : les règles de classe, elles,
   * NE sont PAS en ligne), chargé comme une image, puis dessiné sur un `<canvas>` — le moteur de rendu
   * du navigateur applique donc lui-même filtres/masques/recadrages/transformations, fidèlement à ce
   * qui est affiché. Les vidéos sont remplacées par leur image courante (voir `snapshotVideoFrames`) ;
   * le contenu d'une `<iframe>` (html/embed/code) n'apparaît jamais, capturé ou non — restriction du
   * navigateur (origine distincte), pas de cette implémentation. Une image/vidéo d'une autre origine
   * sans CORS fait échouer `canvas.toBlob` (canevas « souillé ») — l'appelant verra l'erreur levée par
   * `rejected` plutôt qu'un résultat silencieusement incorrect.
   */
  private async rasterizeStage(onlyLayerId?: string): Promise<HTMLCanvasElement> {
    const doc = this.stage.ownerDocument;
    const width = Math.round(parseFloat(this.stage.style.width)) || 1;
    const height = Math.round(parseFloat(this.stage.style.height)) || 1;
    const videoSnapshots = this.snapshotVideoFrames();

    const clone = this.stage.cloneNode(true) as HTMLDivElement;
    if (onlyLayerId) {
      clone.querySelectorAll<HTMLElement>('.tm-layer, .tm-border-overlay').forEach((el) => {
        if (el.dataset['layerId'] !== onlyLayerId) el.remove();
        // Calque exporté seul : ses propres pixels, sans fusion avec un fond qui n'est plus là.
        else el.style.mixBlendMode = '';
      });
      clone.querySelectorAll('.tm-blend-veil').forEach((el) => el.remove());
    }
    // Un canevas cloné est vide (seul l'élément est copié, pas son contenu) : remplacé par son image courante, comme une vidéo.
    clone.querySelectorAll<HTMLCanvasElement>('canvas.tm-deform-canvas').forEach((canvasEl) => {
      const surface = this.nodes.get(canvasEl.dataset['layerId'] ?? '')?.deform;
      const dataUrl = surface?.snapshot();
      const img = doc.createElement('img');
      img.className = canvasEl.className;
      img.style.cssText = canvasEl.style.cssText;
      if (dataUrl) img.src = dataUrl;
      canvasEl.replaceWith(img);
    });
    clone.querySelectorAll<HTMLVideoElement>('video').forEach((videoEl) => {
      const img = doc.createElement('img');
      img.className = videoEl.className;
      img.style.cssText = videoEl.style.cssText;
      const dataUrl = videoSnapshots.get(videoEl.dataset['layerId'] ?? '');
      if (dataUrl) img.src = dataUrl;
      videoEl.replaceWith(img);
    });
    // Un navigateur chargeant ce SVG comme une simple IMAGE (voir plus bas) refuse d'y aller chercher
    // des ressources externes (`blob:`, `http:`…) — restriction de sécurité systématique, quelle que
    // soit leur origine réelle : sans ceci, chaque `<img>` d'un calque image resterait vide, ne laissant
    // voir que le fond de la scène (c'était la cause des captures entièrement noires). On les remplace
    // donc par leur contenu réel encodé en `data:`, la seule forme de source qu'un tel contexte accepte.
    await this.inlineExternalImages(clone);

    // Posé comme PREMIER ENFANT du clone (même espace de noms XHTML que lui), pas comme enfant direct
    // de `<foreignObject>` : son contenu doit former un seul arbre XHTML cohérent, pas des enfants
    // d'espaces de noms mélangés — la plupart des moteurs de rendu l'acceptent mal sinon.
    const style = doc.createElement('style');
    style.textContent = PLAYER_CSS + (await this.captureFonts(onlyLayerId));
    clone.insertBefore(style, clone.firstChild);
    // Le document XML qui enveloppe ce clone est, lui, dans l'espace de noms SVG : sans cette déclaration
    // explicite, un sérialiseur strict peut laisser son contenu être interprété comme SVG plutôt que
    // XHTML (balises HTML non reconnues, donc invisibles) une fois reparsé depuis la chaîne `data:`.
    clone.setAttribute('xmlns', 'http://www.w3.org/1999/xhtml');

    const svg = doc.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('xmlns', SVG_NS);
    svg.setAttribute('width', String(width));
    svg.setAttribute('height', String(height));
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    const foreignObject = doc.createElementNS(SVG_NS, 'foreignObject');
    foreignObject.setAttribute('x', '0');
    foreignObject.setAttribute('y', '0');
    foreignObject.setAttribute('width', String(width));
    foreignObject.setAttribute('height', String(height));
    foreignObject.appendChild(clone);
    svg.appendChild(foreignObject);

    const svgText = new XMLSerializer().serializeToString(svg);
    const svgUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgText)}`;

    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = doc.createElement('img');
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Rendu SVG intermédiaire illisible (balisage ou ressource invalide)'));
      img.src = svgUrl;
    });

    const canvas = doc.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Contexte canevas 2D indisponible');
    ctx.drawImage(image, 0, 0, width, height);
    return canvas;
  }

  /**
   * Remplace la source de chaque `<img>` qui n'est pas déjà une `data:` URI (nos instantanés vidéo en
   * sont déjà, voir `snapshotVideoFrames`) par son contenu réel encodé en `data:` — `fetch` fonctionne
   * ici (contrairement au chargement direct dans l'image SVG) puisqu'il s'exécute dans le document
   * normal, pas dans le contexte restreint d'une image. Une ressource introuvable ou d'une origine
   * distante sans CORS reste simplement vide dans la capture (celle-là seulement), sans faire échouer
   * toute l'opération.
   */
  private async inlineExternalImages(root: HTMLElement): Promise<void> {
    const images = Array.from(root.querySelectorAll('img')).filter((img) => !img.getAttribute('src')?.startsWith('data:'));
    await Promise.all(
      images.map(async (img) => {
        try {
          const response = await fetch(img.src);
          const blob = await response.blob();
          img.src = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result as string);
            reader.onerror = () => reject(reader.error ?? new Error('Lecture du fichier image impossible'));
            reader.readAsDataURL(blob);
          });
        } catch {
          img.removeAttribute('src');
        }
      }),
    );
  }

  /** Polices des textes capturés (tous, ou le seul calque `onlyLayerId`), via `captureFontCss`. */
  private async captureFonts(onlyLayerId?: string): Promise<string> {
    if (!this.options.captureFontCss) return '';
    const families = new Set<string>();
    for (const node of this.nodes.values()) {
      if (onlyLayerId && node.layer.id !== onlyLayerId) continue;
      if (node.layer.text) for (const family of fontStackFamilies(node.layer.text.fontFamily)) families.add(family);
    }
    if (families.size === 0) return '';
    try {
      return `
${await this.options.captureFontCss([...families])}`;
    } catch {
      return ''; // polices indisponibles : la capture se fait quand même, en police de repli
    }
  }

  /** Tous les médias (vidéo, son) de la séquence affichée — l'enregistrement vidéo en capte le son. */
  mediaElements(): HTMLMediaElement[] {
    return [...this.nodes.values()].flatMap((node) => (node.media ? [node.media] : []));
  }

  /**
   * Boucle de section (voir `sectionLoopPosition`) : pendant que la séquence attend un clic au point
   * d'arrêt `stop` depuis `heldMs`, les calques en mode `section` rejouent en boucle la section qui vient
   * d'être lue ; les autres médias restent en pause. À appeler à chaque image de l'attente ; renvoie
   * `true` si au moins un calque boucle (sinon inutile de rappeler). `releaseMediaHold` y met fin.
   */
  holdMedia(stop: number, heldMs: number, stops: readonly number[]): boolean {
    let looping = false;
    for (const node of this.nodes.values()) {
      const media = node.media;
      const position = media ? sectionLoopPosition(node.layer, stops, stop, heldMs) : null;
      if (!media || !position) {
        if (node.holdCycle !== undefined) {
          node.holdCycle = undefined;
          media?.pause();
        }
        continue;
      }
      looping = true;
      if (this.audioContext?.state === 'suspended') void this.audioContext.resume().catch(() => undefined);
      if (node.holdCycle !== position.cycle) {
        // Début de l'attente ou nouveau tour : retour immédiat au début de la section, sans attendre le
        // délai entre deux recalages (`RESYNC_COOLDOWN_MS`).
        node.holdCycle = position.cycle;
        try {
          media.currentTime = this.mediaTarget(node.layer, media, position.t);
          node.lastResyncAt = performance.now();
        } catch {
          // Média pas encore prêt : la prochaine image réessaiera.
        }
      }
      this.syncMedia(node, position.t, true, computeLayerState(node.layer, position.t));
    }
    return looping;
  }

  /**
   * Fin de l'attente au point d'arrêt : les médias en boucle de section rendent la main à la timeline,
   * qui les recale aussitôt là où la lecture s'était arrêtée. Renvoie `true` si un média bouclait.
   */
  releaseMediaHold(): boolean {
    let released = false;
    for (const node of this.nodes.values()) {
      if (node.holdCycle === undefined) continue;
      node.holdCycle = undefined;
      node.lastResyncAt = undefined; // recalage immédiat à la reprise, sans délai
      released = true;
    }
    return released;
  }

  /** Élément `<video>`/`<audio>` du calque dans la scène courante (pour attendre son chargement), ou `null`. */
  mediaElement(layerId: string): HTMLMediaElement | null {
    return this.nodes.get(layerId)?.media ?? null;
  }

  /**
   * À appeler pendant un geste de l'utilisateur (fait automatiquement, voir le constructeur) : relance le
   * contexte Web Audio suspendu et rend le son aux médias lancés muets faute d'autorisation.
   */
  unlockAudio(): void {
    if (this.audioContext?.state === 'suspended') void this.audioContext.resume().catch(() => undefined);
    for (const node of this.nodes.values()) {
      if (!node.media || !node.autoplayMuted) continue;
      node.autoplayMuted = false;
      node.media.muted = this.audioChains.has(node.layer.id) ? false : this.muted || node.layer.muted;
    }
  }

  destroy(): void {
    this.removeGestureListeners();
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
    let deform: DeformSurface | undefined;

    switch (layer.kind) {
      case 'image': {
        if (layer.deform) {
          deform = new DeformSurface(doc, url, layer.id, this.options.deformBackend ?? 'auto', this.screenScale);
          el = deform.el;
          el.classList.add('tm-layer--deform');
          break;
        }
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
        // Pas de graphe Web Audio d'office : seulement si le calque a des effets/panoramique (voir `syncMedia`).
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
      // Identifie le calque propriétaire (comme `el.dataset['layerId']` ci-dessus) : nécessaire pour isoler
      // un seul calque — lui et ses overlays — dans un clone du DOM, voir `captureLayer`.
      svg.dataset['layerId'] = layer.id;
      return svg;
    };
    const borderSvg = makeBorderOverlay();
    const maskBorderSvg = makeBorderOverlay();

    const maskEl = doc.createElementNS(SVG_NS, 'mask') as SVGMaskElement;
    maskEl.id = `tm-mask-${this.instanceId}-${layer.id}`;
    maskEl.setAttribute('maskContentUnits', 'objectBoundingBox');
    this.defs.appendChild(maskEl);

    const grade = this.buildGradeFilter(doc, layer.id);

    return { signature, el, media, layer, rough, panel, deform, borderSvg, maskEl, maskBorderSvg, ...grade };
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
    node.moving = isMovingLayer(layer, this.groups);
    this.configureBlend(node);
    const interactive = this.options.mode === 'player' && layer.interactive;
    el.classList.toggle('tm-layer--interactive', interactive);
    el.style.pointerEvents = interactive ? 'auto' : 'none';

    if (layer.kind === 'image' || layer.kind === 'video') el.style.objectFit = layer.fit;
    // Image déformée : peut déborder de son cadre, sauf en « couvrir » (rognée au cadre, comme object-fit: cover).
    if (node.deform) el.style.overflow = layer.fit === 'cover' ? 'hidden' : 'visible';
    if (node.media) {
      node.media.loop = false; // la boucle est calculée dans syncMedia
      if (!this.audioChains.has(layer.id)) node.media.muted = this.muted || layer.muted || Boolean(node.autoplayMuted);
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

  /**
   * Mode de fusion : `mix-blend-mode` sur le calque et ses overlays de bordure (qui font partie de son
   * apparence), plus les voiles d'inversion du mode soustraction, créés/retirés selon le mode. La scène
   * est isolée (`isolation: isolate`, voir `PLAYER_CSS`) : la fusion porte sur les calques inférieurs et
   * le fond de la scène, jamais sur la page qui l'entoure.
   */
  private configureBlend(node: LayerNode): void {
    const { el, layer } = node;
    // Calque de réglages : sans contenu propre (il agit par `backdrop-filter`), un mode de fusion n'a pas de sens.
    const mode = layer.kind === 'adjust' ? undefined : layer.blendMode;
    const css = blendModeCss(mode);
    el.style.mixBlendMode = css;
    // Soustraction : bordures peintes APRÈS le second voile, donc hors de l'espace inversé — fusion normale.
    const overlayCss = needsInvertSandwich(mode) ? '' : css;
    node.borderSvg.style.mixBlendMode = overlayCss;
    node.maskBorderSvg.style.mixBlendMode = overlayCss;

    if (!needsInvertSandwich(mode)) {
      node.invertVeils?.before.remove();
      node.invertVeils?.after.remove();
      node.invertVeils = undefined;
      return;
    }
    if (!node.invertVeils) {
      const makeVeil = (): HTMLDivElement => {
        const veil = el.ownerDocument.createElement('div');
        veil.className = 'tm-blend-veil';
        veil.dataset['layerId'] = layer.id;
        return veil;
      };
      node.invertVeils = { before: makeVeil(), after: makeVeil() };
    }
    const { before, after } = node.invertVeils;
    // Toujours (re)placés autour du calque : ordre de peinture à z-index égal = ordre du DOM.
    el.before(before);
    el.after(after);
    before.style.zIndex = el.style.zIndex;
    after.style.zIndex = el.style.zIndex;
  }

  /** Affiche/masque les voiles du mode soustraction avec le calque (inutile de filtrer quand il est inactif). */
  private showInvertVeils(node: LayerNode, visible: boolean): void {
    if (!node.invertVeils) return;
    const display = visible ? '' : 'none';
    node.invertVeils.before.style.display = display;
    node.invertVeils.after.style.display = display;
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
    renderRough(svg, rough);
  }

  private syncMedia(node: LayerNode, t: number, playing: boolean, state: LayerState): void {
    const { media, layer } = node;
    if (!media) return;
    const target = this.mediaTarget(layer, media, t);
    const duration = media.duration;
    const known = Number.isFinite(duration) && duration > 0;
    const looping = mediaLoopMode(layer) === 'loop';

    const effects = getAudioEffects(layer);
    let chain = this.audioChains.get(layer.id);
    if (!chain && needsWebAudio(effects, state.pan)) chain = this.attachAudioChainIfReadable(node, media);
    const effectiveMuted = this.muted || layer.muted;
    if (chain) chain.update(effects, state.volume, state.pan, effectiveMuted);
    else {
      media.volume = clamp01(state.volume);
      media.muted = effectiveMuted || Boolean(node.autoplayMuted);
    }

    const drift = Math.abs(media.currentTime - target);
    try {
      if (playing) {
        // Recalage seulement si l'écart est net, pas pendant un recalage en cours, et pas plus d'une fois
        // par `RESYNC_COOLDOWN_MS` (voir sa description : évite la boucle « figé puis saccadé »).
        const now = performance.now();
        if (drift > DRIFT_WHILE_PLAYING && !media.seeking && now - (node.lastResyncAt ?? Number.NEGATIVE_INFINITY) >= RESYNC_COOLDOWN_MS) {
          media.currentTime = target;
          node.lastResyncAt = now;
        }
        const finished = known && !looping && target >= duration - 0.05;
        if (media.paused && !finished) this.playMedia(node, media);
      } else if (node.holdCycle === undefined) {
        // (En boucle de section, c'est `holdMedia` qui pilote le média pendant l'attente.)
        if (!media.paused) media.pause();
        if (drift > DRIFT_WHILE_PAUSED) media.currentTime = target;
      }
    } catch {
      // Média pas encore prêt : la prochaine image réessaiera.
    }
  }

  /** Position (s) du média à l'instant `t` de la séquence : décalage, puis boucle (mode `loop`) ou butée en fin de fichier. */
  private mediaTarget(layer: Layer, media: HTMLMediaElement, t: number): number {
    const target = Math.max(0, (t - layer.start + layer.mediaOffset) / 1000);
    const duration = media.duration;
    if (!Number.isFinite(duration) || duration <= 0) return target;
    return mediaLoopMode(layer) === 'loop' ? target % duration : Math.min(target, duration);
  }

  private dispose(node: LayerNode): void {
    node.deform?.dispose();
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
    node.invertVeils?.before.remove();
    node.invertVeils?.after.remove();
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

  /**
   * Lance la lecture d'un média. Si le navigateur refuse le son (politique d'autoplay : aucun geste de
   * l'utilisateur encore), relance MUET plutôt que de laisser la vidéo figée ; le son revient au premier
   * geste (`unlockAudio`).
   */
  private playMedia(node: LayerNode, media: HTMLMediaElement): void {
    if (node.playPending) return;
    node.playPending = true;
    const settle = () => (node.playPending = false);
    void attemptPlay(media).then(settle, (error: unknown) => {
      settle();
      if (!isAutoplayRefusal(error) || media.muted) return;
      node.autoplayMuted = true;
      media.muted = true;
      void attemptPlay(media).catch(() => undefined);
    });
  }

  /**
   * Relie le média au graphe Web Audio partagé (effets/panoramique demandés), seulement si Web Audio
   * peut le lire — sinon il n'en sortirait que du silence (voir `webAudioCanRead`) : on garde alors le
   * son natif, sans les effets, et on le signale une fois en console.
   */
  private attachAudioChainIfReadable(node: LayerNode, media: HTMLMediaElement): LayerAudioChain | undefined {
    const view = this.stage.ownerDocument.defaultView;
    if (!webAudioCanRead(media.currentSrc || media.src, view?.location?.origin ?? null)) {
      if (!node.webAudioWarned) {
        node.webAudioWarned = true;
        console.info(`TurboMedia : effets audio de « ${node.layer.name} » ignorés — média d'une autre origine sans CORS, ou page ouverte en file:// (le son est joué sans effets).`);
      }
      return undefined;
    }
    try {
      if (!this.audioContext) {
        const Ctx = getAudioContextClass();
        if (!Ctx) return undefined;
        this.audioContext = new Ctx();
      }
      const chain = new LayerAudioChain(this.audioContext, media);
      this.audioChains.set(node.layer.id, chain);
      // Le son passe désormais par le contexte : l'élément lui-même ne doit plus être muet.
      media.muted = Boolean(node.autoplayMuted);
      return chain;
    } catch {
      return undefined; // Web Audio indisponible ou média déjà relié : volume natif de l'élément
    }
  }
}
