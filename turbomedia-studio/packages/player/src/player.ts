import { isExternalUrl, parseProject, stepStops, type Cover, type PlayClipOptions, type Project, type ReadingOrientation, type Sequence } from '@turbomedia/core';
import { DEFORM_BACKENDS, type DeformBackend } from './deform';
import { SceneRenderer, type AssetUrlResolver } from './renderer';
import { injectPlayerStyles } from './styles';
import { lightSchemeQuery, resolveTheme, type PlayerTheme, type ResolvedTheme } from './theme';
import { criticalAssets, criticalWindowEnd, ImagePreloader, MediaPreloader, mediaReady, waitForMedia, withTimeout } from './preload';
import { Splash, type SplashContent } from './splash';
import { usedComicFamilies } from './comicFontFamilies';
import { AnnotationLayer, AnnotationToolbar, applyRecordButton, composeScreenshot, saveBlob, screenshotFileName } from './annotate';
import { effectiveOrientation, frameGeometry, needsQuarterTurn, nextOrientation, ORIENTATION_ICONS, ORIENTATION_LABELS } from './orientation';
import { exitNativeFullscreen, nativeFullscreenElement, requestNativeFullscreen, swipeDirection, type TouchPoint } from './touch';
import { formatRecordingTime, recordingFileName, recordingSupported, ScreenRecorder, type RecordingAudio, type RecordingResult } from './record';

export type PlaybackMode = 'step' | 'continuous';

export interface PlayerOptions {
  /** `step` (défaut) : la lecture s'arrête à chaque point d'arrêt. `continuous` : lecture d'une traite. */
  mode?: PlaybackMode;
  /** Séquence de départ (id ou index). */
  sequence?: string | number;
  controls?: boolean;
  /** Écran « lecture » initial : requis par les navigateurs pour autoriser le son. */
  startOverlay?: boolean;
  keyboard?: boolean;
  clickToAdvance?: boolean;
  /**
   * Écran tactile (défaut : `true`) : glisser le doigt horizontalement tourne la page — vers la gauche,
   * étape suivante ; vers la droite, étape précédente. Le défilement vertical de la page reste possible.
   */
  swipe?: boolean;
  loop?: boolean;
  /** Base de résolution des chemins d'assets relatifs (par défaut : URL du JSON ou du document). */
  baseUrl?: string;
  resolveUrl?: AssetUrlResolver;
  /** Rendu des images déformées (`auto` par défaut ; `webgl`/`canvas2d` pour diagnostiquer un appareil). */
  deformBackend?: DeformBackend;
  /**
   * Thème de l'habillage (bandes, contrôles, logo) : `dark` (défaut, comme avant), `light`, ou `auto`
   * (préférence du système). Le spectateur peut le basculer avec le bouton ☀/☾ des contrôles.
   */
  theme?: PlayerTheme;
  /**
   * Chargement optimisé (défaut : `true`) : avant d'afficher une séquence, attend ses ressources du
   * début (jusqu'au premier arrêt en pas à pas), avec un écran de chargement (logo + progression) ;
   * précharge ensuite la séquence suivante en arrière-plan. `false` : affichage immédiat, sans écran.
   */
  preload?: boolean;
  /**
   * Durée minimale (ms) de l'écran de chargement à l'ouverture du player (défaut 2000) : même si tout est
   * déjà prêt, il reste affiché ce temps-là (la barre se remplit en même temps), puis s'efface en fondu.
   * Ne concerne que le démarrage, pas les changements de séquence. `0` : seulement le temps nécessaire.
   */
  splashMinMs?: number;
  /**
   * Bouton « Annoter » des contrôles (défaut : `true`) : le spectateur peut tracer, surligner, encadrer, fléchir
   * ou écrire par-dessus l'écran (la lecture se met en pause), puis capturer l'image. `false` : pas de bouton
   * (les méthodes `startAnnotating`/`captureScreen` restent utilisables). Un projet qui refuse les annotations
   * (`Project.annotations === false`, réglé dans l'éditeur) les désactive entièrement, quelle que soit cette option.
   */
  annotations?: boolean;
  /**
   * Bouton « Enregistrer » des contrôles (défaut : `true`) : le spectateur filme l'écran de lecture (scène et
   * annotations) et obtient une vidéo enregistrée sur son appareil. Le navigateur demande son accord à chaque
   * fois ; absent des navigateurs qui ne savent pas filmer l'écran (mobiles). `false` : pas de bouton (les méthodes
   * `startRecording`/`stopRecording` restent utilisables). Un projet qui refuse l'enregistrement
   * (`Project.recording === false`, réglé dans l'éditeur) le désactive entièrement, quelle que soit cette option.
   */
  recording?: boolean;
  /**
   * Enregistrement vidéo : capter aussi le micro du spectateur s'il en a un de branché (défaut : `true` ; le
   * navigateur demande son autorisation, un refus n'empêche pas d'enregistrer). `false` : jamais de micro.
   */
  recordMicrophone?: boolean;
  /**
   * Orientation de lecture par défaut sur écran tactile (remplace celle du projet, `Project.orientation`) :
   * `landscape`/`portrait` font pivoter l'histoire d'un quart de tour quand l'appareil est tenu dans l'autre
   * sens ; `auto` : jamais. Le spectateur peut la changer (bouton d'orientation, voir `orientationSwitch`).
   */
  orientation?: ReadingOrientation;
  /** Bouton d'orientation de lecture dans les contrôles (défaut : `true`). */
  orientationSwitch?: boolean;
}

/** Durée minimale par défaut de l'écran de chargement à l'ouverture (ms). */
export const SPLASH_MIN_MS = 2000;

/**
 * Avance maximale de l'horloge pour UNE image (ms). Au-delà (pause du ramasse-miettes, image très lente),
 * le temps n'avance que de cette valeur. Elle était de 100 ms : sur une grande fenêtre, des images plus
 * lentes que ça faisaient prendre du retard à l'horloge sur les vidéos/sons (qui, eux, jouent en temps
 * réel) — lecture ralentie puis recalages en boucle. Le retour d'un onglet masqué (rAF suspendu) est
 * traité à part, en repartant de l'instant présent (voir `bindEvents`).
 */
export const MAX_FRAME_STEP_MS = 250;

/** Attente maximale d'une séquence : passé ce délai, elle s'affiche quoi qu'il arrive (le reste continue de charger). */
export const SEQUENCE_LOAD_TIMEOUT_MS = 10_000;
/** Attente maximale d'une vidéo/d'un son : certains navigateurs mobiles ne chargent rien avant un geste. */
export const MEDIA_LOAD_TIMEOUT_MS = 5_000;

export const isDeformBackend = (v: unknown): v is DeformBackend => (DEFORM_BACKENDS as readonly unknown[]).includes(v);

export interface PlayerState {
  sequenceIndex: number;
  sequenceCount: number;
  time: number;
  duration: number;
  playing: boolean;
  step: number;
  stepCount: number;
  /** Pour l'événement `clipend` : le clip non bouclé qui vient de se terminer. */
  clip?: { layerId: string; clipId: string; name: string };
}

export type PlayerEvent = 'play' | 'pause' | 'step' | 'sequencechange' | 'end' | 'timeupdate' | 'clipend' | 'annotatestart' | 'annotateend' | 'recordstart' | 'recordend' | 'orientationchange';

/** État d'un calque animé par des clips (voir `TurboMediaPlayer.clipState`). */
export interface LayerClipState {
  /** Nom du clip qui joue (ou de celui sur lequel on est en pause), `null` : aucun. */
  clip: string | null;
  paused: boolean;
}
type Listener = (state: PlayerState) => void;

/** Écran de chargement provisoire (thème `theme`), affiché le temps de récupérer le JSON du projet. */
function loadingPlaceholder(container: HTMLElement, theme: PlayerTheme): HTMLDivElement {
  const doc = container.ownerDocument;
  injectPlayerStyles(doc);
  const root = doc.createElement('div');
  const light = resolveTheme(theme, lightSchemeQuery(doc.defaultView)?.matches ?? false) === 'light';
  root.className = `tm-player tm-player--placeholder${light ? ' tm-player--light' : ''}`;
  const splash = new Splash(doc, { bare: true }); // on ne sait pas encore quel logo/phrase le projet a choisis
  splash.show(true);
  root.appendChild(splash.el);
  container.appendChild(root);
  return root;
}

/**
 * Projet exporté avant que les polices BD ne sortent du bundle du player : ses textes en police BD ne la
 * trouvent plus (repli sur la police suivante de la pile). Signalé une fois en console — il suffit de
 * réexporter le projet, qui intègre alors ses polices. Rien à signaler dans l'éditeur (catalogue déclaré).
 */
function warnMissingComicFonts(project: Project, doc: Document): void {
  const provided = new Set(project.customFonts.map((f) => f.fontFamily));
  const missing = usedComicFamilies(project).filter((family) => !provided.has(family));
  if (missing.length === 0 || doc.getElementById('turbomedia-comic-fonts')) return;
  console.warn(`TurboMedia : polices BD non intégrées au projet (${missing.join(', ')}) — réexportez-le avec l'éditeur actuel.`);
}

/** Sources de son d'un enregistrement, en clair pour le spectateur. */
export function describeRecordingAudio(audio: RecordingAudio): string {
  const parts = [audio.tab ? 'son de l’onglet' : audio.media ? 'son du lecteur' : null, audio.microphone ? 'micro' : null].filter(Boolean);
  return parts.length > 0 ? `image + ${parts.join(' + ')}` : 'image seule (sans son)';
}

/** Tolérance (ms) pour considérer qu'on est « sur » un arrêt. */
const EPS = 1;

export class TurboMediaPlayer {
  readonly root: HTMLDivElement;
  /**
   * Cadre qui porte tout le contenu du lecteur (scène, contrôles, annotation, écrans) : il pivote d'un quart
   * de tour quand l'orientation de lecture le demande (voir `layout`), le reste suit.
   */
  private readonly frame: HTMLDivElement;
  private readonly viewport: HTMLDivElement;
  private readonly renderer: SceneRenderer;
  private readonly options: Required<Omit<PlayerOptions, 'sequence' | 'resolveUrl' | 'baseUrl' | 'deformBackend' | 'theme' | 'splashMinMs' | 'orientation'>>;
  private readonly splashMinMs: number;
  /** L'écran d'ouverture (durée minimale) a-t-il déjà été joué ? Seul le premier chargement le subit. */
  private introShown = false;
  private readonly preloader: ImagePreloader;
  private readonly mediaPreloader: MediaPreloader;
  private readonly splash: Splash | null;
  /**
   * Chargement de séquence en cours (voir `prepareSequence`) : la lecture est suspendue, et l'action
   * demandée entre-temps (lancer / reprendre) est mémorisée pour être exécutée une fois prêt.
   */
  private loading: { token: number; resume: 'start' | 'play' | null } | null = null;
  private loadToken = 0;
  private readonly listeners = new Map<PlayerEvent, Set<Listener>>();
  private readonly cleanups: (() => void)[] = [];
  private controls: { bar: HTMLDivElement; play: HTMLButtonElement; counter: HTMLSpanElement; progress: HTMLDivElement; theme: HTMLButtonElement; record: HTMLButtonElement | null; orientation: HTMLButtonElement | null } | null = null;
  /** Orientation par défaut (intégration, sinon projet) ; ne s'applique d'elle-même que sur écran tactile. */
  private readonly preferredOrientation: ReadingOrientation;
  /** Orientation choisie par le spectateur (bouton), `null` tant qu'il n'a rien choisi. */
  private readerOrientation: ReadingOrientation | null = null;
  /** Le cadre pivote-t-il actuellement d'un quart de tour ? */
  private turned = false;
  private themeSetting: PlayerTheme = 'dark';
  /** Préférence « clair » du système, suivie en direct pour le thème `auto` (`null` hors navigateur). */
  private readonly lightScheme: MediaQueryList | null;

  private seqIndex = 0;
  private time = 0;
  private playing = false;
  private started = false;
  private stops: number[] = [];
  private rafId = 0;
  private lastFrame = 0;
  /** Horloge de fond des clips (voir `ensureClipClock`) : 0 = arrêtée. */
  private clipRafId = 0;
  private clipLastFrame = 0;
  /** Temps (ms) passé à attendre au point d'arrêt courant : position des boucles de section (voir `advanceHold`). */
  private holdElapsed = 0;
  /** Le lecteur est-il visible dans la page (IntersectionObserver) ? Hors écran, les clips ne tournent pas. */
  private onScreen = true;
  private readonly resolveUrl: AssetUrlResolver;
  /** Overlay plein cadre de la couverture d'intro (voir `effectiveCover`), créé à la demande. */
  private coverEl: HTMLImageElement | null = null;
  /** Temps restant (ms) avant la fin de la tenue de la couverture d'intro ; 0 = pas en cours. */
  private coverRemaining = 0;
  /** Durée totale et fondus (ms) de la couverture en cours, pour calculer son opacité image par image. */
  private coverDuration = 0;
  private coverFadeIn = 0;
  private coverFadeOut = 0;
  /** Calque et barre d'outils d'annotation, créés à la première utilisation. */
  private annotator: { layer: AnnotationLayer; toolbar: AnnotationToolbar } | null = null;
  /** La lecture tournait au début de l'annotation : elle reprend quand on ferme la barre d'annotation. */
  private resumeAfterAnnotation = false;
  /** Enregistrement vidéo en cours (ou en attente de l'accord du spectateur), `null` sinon. */
  private recorder: ScreenRecorder | null = null;
  /** Pastille « ● 0:12 » affichée pendant l'enregistrement (cliquer l'arrête) et son minuteur. */
  private recordBadge: HTMLButtonElement | null = null;
  private recordTimer = 0;
  /** Message bref en bas du lecteur (vidéo enregistrée, échec…). */
  private noticeEl: HTMLDivElement | null = null;
  private noticeTimer = 0;
  /** Un glissé tactile vient de naviguer : le `click` qui pourrait le suivre ne doit pas avancer une 2ᵉ fois. */
  private suppressClickUntil = 0;
  /** Plein écran simulé (navigateurs sans plein écran d'élément : Safari sur iPhone) : `overflow` d'origine de la page. */
  private pseudoFullscreen: { overflow: string } | null = null;

  /** Charge un projet depuis une URL de JSON, un objet déjà parsé ou un JSON brut, puis monte le player. */
  static async load(container: HTMLElement, source: string | unknown, options: PlayerOptions = {}): Promise<TurboMediaPlayer> {
    if (typeof source === 'string') {
      const url = new URL(source, document.baseURI).href;
      // Pendant le téléchargement du JSON, le player n'existe pas encore : un écran de chargement
      // provisoire (même apparence, progression indéterminée) occupe sa place, puis lui cède la main.
      const placeholder = options.preload === false ? null : loadingPlaceholder(container, options.theme ?? 'dark');
      try {
        const response = await fetch(url);
        if (!response.ok) throw new Error(`TurboMedia : impossible de charger ${url} (${response.status})`);
        const project = parseProject(await response.json());
        placeholder?.remove();
        return new TurboMediaPlayer(container, project, { baseUrl: url, ...options });
      } finally {
        placeholder?.remove();
      }
    }
    return new TurboMediaPlayer(container, parseProject(source), options);
  }

  constructor(
    container: HTMLElement,
    private readonly project: Project,
    options: PlayerOptions = {},
  ) {
    const doc = container.ownerDocument;
    injectPlayerStyles(doc);
    this.options = {
      mode: options.mode ?? 'step',
      controls: options.controls ?? true,
      startOverlay: options.startOverlay ?? true,
      keyboard: options.keyboard ?? true,
      clickToAdvance: options.clickToAdvance ?? true,
      swipe: options.swipe ?? true,
      loop: options.loop ?? false,
      preload: options.preload ?? true,
      annotations: (options.annotations ?? true) && project.annotations !== false,
      recording: (options.recording ?? true) && project.recording !== false && recordingSupported(doc.defaultView),
      recordMicrophone: options.recordMicrophone ?? true,
      orientationSwitch: options.orientationSwitch ?? true,
    };
    this.preferredOrientation = options.orientation ?? project.orientation ?? 'auto';
    this.splashMinMs = Math.max(0, options.splashMinMs ?? SPLASH_MIN_MS);
    const baseUrl = options.baseUrl ?? doc.baseURI;
    const resolveUrl = options.resolveUrl ?? ((asset) => (isExternalUrl(asset.src) ? asset.src : new URL(asset.src, baseUrl).href));
    this.resolveUrl = resolveUrl;

    this.root = doc.createElement('div');
    this.root.className = 'tm-player';
    this.root.tabIndex = 0;
    this.root.style.aspectRatio = `${project.stage.width} / ${project.stage.height}`;
    this.root.setAttribute('role', 'region');
    this.root.setAttribute('aria-label', project.title);

    this.frame = doc.createElement('div');
    this.frame.className = 'tm-frame';
    this.root.appendChild(this.frame);
    this.viewport = doc.createElement('div');
    this.viewport.className = 'tm-viewport';
    this.frame.appendChild(this.viewport);
    this.renderer = new SceneRenderer(this.viewport, { mode: 'player', resolveUrl, deformBackend: options.deformBackend });
    this.preloader = new ImagePreloader(doc);
    this.mediaPreloader = new MediaPreloader(doc);
    this.splash = this.options.preload ? new Splash(doc, this.splashContent()) : null;
    if (this.splash) this.frame.appendChild(this.splash.el);

    this.lightScheme = lightSchemeQuery(doc.defaultView);
    if (this.lightScheme) {
      const onSchemeChange = () => this.themeSetting === 'auto' && this.applyTheme();
      this.lightScheme.addEventListener('change', onSchemeChange);
      this.cleanups.push(() => this.lightScheme?.removeEventListener('change', onSchemeChange));
    }

    if (this.options.controls) this.buildControls();
    this.setTheme(options.theme ?? 'dark');
    container.appendChild(this.root);
    this.bindEvents();
    warnMissingComicFonts(project, doc);

    this.goToSequence(this.resolveSequenceIndex(options.sequence), 0);
    if (this.options.startOverlay) this.buildStartOverlay();
    else this.start();
  }

  // ─── API publique ──────────────────────────────────────────────────────────

  /** Contenu de l'écran de chargement : réglages du projet (`Project.splash`), valeurs par défaut sinon. */
  private splashContent(): SplashContent {
    const config = this.project.splash;
    if (!config) return {};
    const logo = config.logoAssetId ? this.project.assets.find((a) => a.id === config.logoAssetId) : undefined;
    const logoUrl = logo ? this.resolveUrl(logo) : undefined;
    return { message: config.message, ...(logoUrl ? { logoUrl, logoTint: config.logoTint } : {}) };
  }

  /** Une séquence est-elle en cours de chargement (écran de chargement affiché, lecture suspendue) ? */
  get loadingSequence(): boolean {
    return this.loading !== null;
  }

  /** Thème demandé (`auto` compris) ; voir `resolvedTheme` pour celui effectivement affiché. */
  get theme(): PlayerTheme {
    return this.themeSetting;
  }

  /** Thème effectivement affiché (`auto` résolu selon la préférence du système). */
  get resolvedTheme(): ResolvedTheme {
    return resolveTheme(this.themeSetting, this.lightScheme?.matches ?? false);
  }

  /** Change le thème de l'habillage (bandes, contrôles, logo) ; la scène n'est jamais affectée. */
  setTheme(theme: PlayerTheme): void {
    this.themeSetting = theme;
    this.applyTheme();
  }

  private applyTheme(): void {
    const resolved = this.resolvedTheme;
    this.root.classList.toggle('tm-player--light', resolved === 'light');
    this.root.dataset['theme'] = resolved;
    if (this.controls) {
      const label = resolved === 'light' ? 'Passer en thème sombre' : 'Passer en thème clair';
      this.controls.theme.textContent = resolved === 'light' ? '☾' : '☀';
      this.controls.theme.title = label;
      this.controls.theme.setAttribute('aria-label', label);
    }
  }

  get state(): PlayerState {
    const step = this.stops.filter((s) => s <= this.time + EPS).length;
    return {
      sequenceIndex: this.seqIndex,
      sequenceCount: this.project.sequences.length,
      time: this.time,
      duration: this.sequence.duration,
      playing: this.playing,
      step,
      stepCount: this.stops.length,
    };
  }

  on(event: PlayerEvent, listener: Listener): () => void {
    const set = this.listeners.get(event) ?? new Set<Listener>();
    set.add(listener);
    this.listeners.set(event, set);
    return () => set.delete(listener);
  }

  play(): void {
    if (this.annotating) this.stopAnnotating({ resume: false }); // reprendre la lecture termine l'annotation de l'image figée
    if (this.loading) {
      this.loading.resume = this.started ? 'play' : 'start';
      return;
    }
    if (this.playing) return;
    if (this.atSequenceEnd() && !this.advanceSequence()) return;
    this.playing = true;
    cancelAnimationFrame(this.clipRafId); // la boucle principale prend le relais pour les clips
    this.clipRafId = 0;
    this.renderer.releaseMediaHold(); // les boucles de section reprennent là où la lecture s'était arrêtée
    this.lastFrame = performance.now();
    this.rafId = requestAnimationFrame(this.tick);
    this.emit('play');
  }

  pause(): void {
    if (this.loading && this.loading.resume === 'play') this.loading.resume = null;
    if (!this.playing) return;
    this.playing = false;
    cancelAnimationFrame(this.rafId);
    this.draw();
    this.emit('pause');
    this.ensureClipClock();
  }

  toggle(): void {
    if (this.playing) this.pause();
    else this.play();
  }

  /** Avance d'une étape : termine la transition en cours ou lance la suivante. */
  next(): void {
    if (this.annotating) this.stopAnnotating({ resume: false });
    if (!this.started) return this.start();
    if (this.coverRemaining > 0) return this.hideCover();
    if (this.playing) {
      const target = this.nextStop(this.time);
      if (target !== undefined) this.landOnStop(target);
      return;
    }
    this.play();
  }

  /** Revient à l'arrêt précédent (sans animation), éventuellement dans la séquence précédente. */
  prev(): void {
    if (this.annotating) this.stopAnnotating({ resume: false });
    this.pause();
    const previous = [0, ...this.stops].filter((s) => s < this.time - EPS).pop();
    if (previous !== undefined) return this.seek(previous);
    if (this.seqIndex > 0) {
      const target = this.seqIndex - 1;
      this.goToSequence(target, this.project.sequences[target]!.duration);
    }
  }

  seek(time: number): void {
    this.time = Math.min(this.sequence.duration, Math.max(0, time));
    this.holdElapsed = 0;
    this.renderer.releaseMediaHold(); // une boucle de section repart de zéro (ou s'arrête) au nouvel endroit
    this.draw();
    this.emit('timeupdate');
    this.ensureClipClock();
  }

  goToSequence(index: number, time = 0): void {
    if (this.annotating) this.stopAnnotating({ resume: false });
    const bounded = Math.min(this.project.sequences.length - 1, Math.max(0, index));
    this.seqIndex = bounded;
    this.stops = this.options.mode === 'continuous' ? [this.sequence.duration] : stepStops(this.sequence);
    this.renderer.releaseMediaHold();
    this.renderer.setScene(this.project, this.sequence);
    this.layout();
    this.syncCover(time);
    this.seek(time);
    this.emit('sequencechange');
    this.ensureClipClock();
    this.prepareSequence();
  }

  setMuted(muted: boolean): void {
    this.renderer.setMuted(muted);
  }

  /** Le player occupe-t-il tout l'écran (plein écran natif, ou simulé là où le navigateur ne le permet pas) ? */
  get fullscreen(): boolean {
    return this.pseudoFullscreen !== null || nativeFullscreenElement(this.root.ownerDocument) === this.root;
  }

  /**
   * Bascule le plein écran. Là où le navigateur ne sait pas mettre un élément en plein écran (Safari sur
   * iPhone) ou le refuse, le player occupe toute la fenêtre à la place (plein écran simulé, sortie par le même
   * bouton ou Échap). Sur mobile, une histoire en paysage demande en plus l'orientation paysage (si permis).
   */
  toggleFullscreen(): void {
    const doc = this.root.ownerDocument;
    if (this.pseudoFullscreen) return this.setPseudoFullscreen(false);
    if (nativeFullscreenElement(doc)) {
      exitNativeFullscreen(doc);
      return;
    }
    const request = requestNativeFullscreen(this.root);
    if (!request) return this.setPseudoFullscreen(true);
    void request.then(
      () => this.lockLandscape(),
      () => this.setPseudoFullscreen(true),
    );
  }

  private setPseudoFullscreen(on: boolean): void {
    const body = this.root.ownerDocument.body;
    if (on && !this.pseudoFullscreen) {
      this.pseudoFullscreen = { overflow: body.style.overflow };
      body.style.overflow = 'hidden'; // la page ne défile plus derrière le player
      this.root.classList.add('tm-player--fullscreen');
      this.lockLandscape();
    } else if (!on && this.pseudoFullscreen) {
      body.style.overflow = this.pseudoFullscreen.overflow;
      this.pseudoFullscreen = null;
      this.root.classList.remove('tm-player--fullscreen');
      this.unlockOrientation();
    }
    this.layout();
  }

  /**
   * Plein écran sur mobile/tablette : demande au système l'orientation de lecture (choisie, sinon celle de
   * l'histoire si elle est en paysage). Ignoré si refusé ou non pris en charge (Safari) : le quart de tour
   * du cadre prend alors le relais (voir `layout`).
   */
  private lockLandscape(): void {
    const { width, height } = this.project.stage;
    const view = this.root.ownerDocument.defaultView;
    const screenOrientation = view?.screen?.orientation as (ScreenOrientation & { lock?: (o: string) => Promise<void> }) | undefined;
    if (!screenOrientation?.lock || !this.touchScreen()) return;
    const wanted = this.orientation !== 'auto' ? this.orientation : width > height ? 'landscape' : null;
    if (wanted) void screenOrientation.lock(wanted).catch(() => undefined);
  }

  private unlockOrientation(): void {
    try {
      this.root.ownerDocument.defaultView?.screen?.orientation?.unlock?.();
    } catch {
      // non verrouillée ou non prise en charge
    }
  }

  // ─── Annotations & capture ─────────────────────────────────────────────────

  /** Le projet autorise-t-il les annotations (réglage de l'éditeur, `Project.annotations`) ? Sinon, `startAnnotating` ne fait rien. */
  get annotationsAllowed(): boolean {
    return this.project.annotations !== false;
  }

  /** Le spectateur annote-t-il l'écran (lecture en pause, pointeur capté par le calque d'annotations) ? */
  get annotating(): boolean {
    return this.annotator?.layer.active ?? false;
  }

  /**
   * Passe en mode annotation : la lecture se met en pause et une barre d'outils apparaît (tracer, surligner,
   * encadrer, flèche, texte, couleurs, épaisseurs, annuler, tout effacer, capturer, terminer).
   */
  startAnnotating(): void {
    if (this.annotating || !this.annotationsAllowed) return;
    this.dismissStartOverlay();
    // Lecture en cours (ou demandée pendant un chargement) : elle reprendra à la fermeture de l'annotation.
    this.resumeAfterAnnotation = this.playing || this.loading?.resume === 'play';
    this.pause();
    if (this.loading) this.loading.resume = null;
    const annotator = this.ensureAnnotator();
    annotator.layer.active = true;
    this.root.classList.add('tm-player--annotating');
    this.frame.appendChild(annotator.toolbar.el);
    annotator.toolbar.refresh();
    this.emit('annotatestart');
  }

  /**
   * Quitte le mode annotation ; les annotations sont effacées (capturez l'écran avant pour les garder). Si la
   * lecture tournait quand l'annotation a commencé, elle reprend là où elle s'était arrêtée (`resume: false` :
   * non — c'est le cas quand on quitte en naviguant, la navigation décide alors elle-même).
   */
  stopAnnotating(options: { resume?: boolean } = {}): void {
    if (!this.annotator || !this.annotating) return;
    const resume = (options.resume ?? true) && this.resumeAfterAnnotation;
    this.resumeAfterAnnotation = false;
    this.annotator.layer.active = false;
    this.annotator.layer.clear();
    this.annotator.toolbar.el.remove();
    this.root.classList.remove('tm-player--annotating');
    this.root.focus();
    this.emit('annotateend');
    if (resume) this.play();
    else this.ensureClipClock(); // une boucle de section suspendue pendant l'annotation reprend
  }

  toggleAnnotating(): void {
    if (this.annotating) this.stopAnnotating();
    else this.startAnnotating();
  }

  /**
   * Image PNG de l'écran de lecture tel qu'affiché (scène à sa résolution native), annotations comprises.
   * Échoue si la scène contient un média d'une autre origine sans autorisation CORS (limite du navigateur).
   */
  async captureScreen(): Promise<Blob> {
    const { width, height } = this.project.stage;
    const scene = await this.renderer.captureStage();
    const svg = this.annotator?.layer.annotations.length ? this.annotator.layer.serialize() : null;
    return svg ? composeScreenshot(this.root.ownerDocument, scene, svg, width, height) : scene;
  }

  /** Capture l'écran (voir `captureScreen`) et l'enregistre sur l'appareil ; renvoie le nom du fichier. */
  async saveScreenshot(fileName?: string): Promise<string> {
    const { step, sequenceIndex } = this.state;
    const name = fileName ?? screenshotFileName(this.project.title, sequenceIndex + 1, step);
    saveBlob(this.root.ownerDocument, await this.captureScreen(), name);
    return name;
  }

  private ensureAnnotator(): { layer: AnnotationLayer; toolbar: AnnotationToolbar } {
    if (this.annotator) return this.annotator;
    const doc = this.root.ownerDocument;
    const layer = new AnnotationLayer(doc, this.project.stage, this.viewport, this.frame);
    layer.quarterTurn = this.turned;
    const toolbar = new AnnotationToolbar(doc, layer, {
      capture: () => {
        toolbar.say('Capture…');
        this.saveScreenshot().then(
          (name) => toolbar.say(`Image enregistrée : ${name}`),
          (error: unknown) => {
            console.warn('TurboMedia : capture impossible', error);
            toolbar.say('Capture impossible (média d’une autre origine ?)');
          },
        );
      },
      close: () => this.stopAnnotating(),
      ...(this.options.recording ? { record: () => this.toggleRecording() } : {}),
    });
    toolbar.setRecording(this.recording);
    this.annotator = { layer, toolbar };
    return this.annotator;
  }

  // ─── Enregistrement vidéo ──────────────────────────────────────────────────

  /**
   * Le projet autorise-t-il l'enregistrement vidéo (réglage de l'éditeur, `Project.recording`) et le navigateur
   * sait-il filmer l'écran ? Sinon, `startRecording` ne fait rien.
   */
  get recordingAllowed(): boolean {
    return this.project.recording !== false && recordingSupported(this.root.ownerDocument.defaultView);
  }

  /** Un enregistrement vidéo est-il en cours ? */
  get recording(): boolean {
    return this.recorder?.active ?? false;
  }

  /**
   * Commence à filmer l'écran de lecture (scène et annotations ; la lecture continue normalement), avec le son du
   * lecteur et celui du micro s'il y en a un (option `recordMicrophone`). Le navigateur ouvre sa fenêtre de
   * partage, puis demande l'accès au micro : à appeler depuis un geste du spectateur (clic, touche). Résout une
   * fois la vidéo lancée ; rejette si le spectateur refuse le partage ou si le navigateur échoue. Voir `record.ts`.
   */
  async startRecording(): Promise<void> {
    if (this.recorder || !this.recordingAllowed) return;
    const recorder = new ScreenRecorder(this.root.ownerDocument, this.viewport, (result) => this.onRecordingStopped(recorder, result), {
      microphone: this.options.recordMicrophone,
      mediaElements: () => this.renderer.mediaElements(),
    });
    this.recorder = recorder; // réservé pendant la fenêtre de partage : un second clic ne rouvre pas la fenêtre
    // Cadre de la scène rendu « filmable seul » (Element Capture) avant que le navigateur ne vérifie le cadrage.
    this.root.classList.add('tm-player--capturing');
    try {
      await recorder.start();
    } catch (error) {
      if (this.recorder === recorder) {
        this.recorder = null;
        this.root.classList.remove('tm-player--capturing');
      }
      throw error;
    }
    if (this.recorder !== recorder) {
      recorder.cancel(); // lecteur détruit pendant la fenêtre de partage
      return;
    }
    this.root.classList.add('tm-player--recording');
    this.showRecordBadge();
    this.refreshRecordButtons();
    this.notice(`Enregistrement en cours — ${describeRecordingAudio(recorder.audio)}`);
    this.emit('recordstart');
  }

  /**
   * Arrête l'enregistrement et enregistre la vidéo sur l'appareil ; résout avec le nom du fichier (`null` si
   * rien n'était en cours). L'interface change tout de suite (la vidéo se finalise en arrière-plan).
   */
  async stopRecording(): Promise<string | null> {
    const recorder = this.recorder;
    if (!recorder?.active) return null;
    const pending = recorder.stop();
    this.showRecordingIdle();
    this.notice('Finalisation de la vidéo…');
    const result = await pending;
    return result ? this.lastRecordingName : null;
  }

  toggleRecording(): void {
    if (this.recording) {
      void this.stopRecording();
      return;
    }
    if (this.recorder) return; // fenêtre de partage ouverte, ou vidéo en cours de finalisation
    this.startRecording().catch((error: unknown) => {
      // Refus du spectateur (fenêtre de partage fermée) : rien à signaler.
      if ((error as { name?: string } | null)?.name === 'NotAllowedError') return;
      console.warn('TurboMedia : enregistrement impossible', error);
      this.notice(`Enregistrement impossible : ${error instanceof Error ? error.message : String(error)}`);
    });
  }

  /** Nom du dernier fichier vidéo enregistré (voir `stopRecording`). */
  private lastRecordingName: string | null = null;

  /** Fin d'enregistrement (demandée, ou partage coupé depuis le navigateur) : on enregistre le fichier. */
  private onRecordingStopped(recorder: ScreenRecorder, result: RecordingResult): void {
    if (this.recorder !== recorder) return;
    this.recorder = null;
    this.showRecordingIdle();
    const doc = this.root.ownerDocument;
    const name = recordingFileName(this.project.title, result.mimeType, new Date());
    this.lastRecordingName = name;
    if (result.blob.size > 0) {
      saveBlob(doc, result.blob, name);
      this.notice(`Vidéo enregistrée : ${name} (${formatRecordingTime(result.durationMs)})`);
    } else {
      this.notice('Enregistrement vide : aucune image reçue du navigateur.');
    }
    this.emit('recordend');
  }

  /** Interface « pas d'enregistrement » : boutons ⏺, pastille retirée (dès la demande d'arrêt). */
  private showRecordingIdle(): void {
    this.root.classList.remove('tm-player--recording', 'tm-player--capturing');
    this.hideRecordBadge();
    this.refreshRecordButtons();
  }

  private refreshRecordButtons(): void {
    const on = this.recording;
    if (this.controls?.record) applyRecordButton(this.controls.record, on);
    this.annotator?.toolbar.setRecording(on);
  }

  private showRecordBadge(): void {
    const doc = this.root.ownerDocument;
    const badge = doc.createElement('button');
    badge.type = 'button';
    badge.className = 'tm-rec-badge';
    badge.title = 'Enregistrement en cours — cliquer pour l’arrêter et enregistrer la vidéo';
    badge.setAttribute('aria-label', badge.title);
    badge.addEventListener('click', (e) => {
      e.stopPropagation();
      void this.stopRecording();
    });
    const mic = this.recorder?.audio.microphone ? ' 🎙' : '';
    const tick = () => {
      badge.textContent = `● ${formatRecordingTime(this.recorder?.elapsedMs ?? 0)}${mic}`;
    };
    tick();
    this.frame.appendChild(badge);
    this.recordBadge = badge;
    this.recordTimer = doc.defaultView?.setInterval(tick, 500) ?? 0;
  }

  private hideRecordBadge(): void {
    this.root.ownerDocument.defaultView?.clearInterval(this.recordTimer);
    this.recordTimer = 0;
    this.recordBadge?.remove();
    this.recordBadge = null;
  }

  /** Message bref en bas du lecteur, effacé au bout de quelques secondes. */
  private notice(message: string): void {
    const doc = this.root.ownerDocument;
    if (!this.noticeEl) {
      this.noticeEl = doc.createElement('div');
      this.noticeEl.className = 'tm-notice';
      this.noticeEl.setAttribute('role', 'status');
    }
    this.noticeEl.textContent = message;
    this.frame.appendChild(this.noticeEl);
    const view = doc.defaultView;
    view?.clearTimeout(this.noticeTimer);
    this.noticeTimer =
      view?.setTimeout(() => {
        this.noticeEl?.remove();
      }, 5000) ?? 0;
  }

  // ─── Clips ──────────────────────────────────────────────────────────────────

  /**
   * Lance le clip `clip` (nom ou id) du calque `layerId`, en fondu depuis l'état courant (`transition`
   * ms, défaut : celui du clip). Fonctionne aussi pendant que la séquence attend un clic à un point
   * d'arrêt. Renvoie `false` si le calque n'est pas dans la séquence courante ou n'a pas ce clip.
   */
  playClip(layerId: string, clip: string, options?: PlayClipOptions): boolean {
    const ok = this.renderer.playClip(layerId, clip, options);
    if (ok) this.ensureClipClock();
    return ok;
  }

  /** Arrête les clips d'un calque, en fondu vers les valeurs de la timeline. */
  stopClip(layerId: string, options?: PlayClipOptions): void {
    this.renderer.clipMixer(layerId)?.stop(options);
    this.ensureClipClock();
  }

  /** Met en pause les clips d'un calque, ou de tous les calques. */
  pauseClips(layerId?: string): void {
    for (const mixer of this.mixers(layerId)) mixer.pause();
  }

  /** Reprend les clips d'un calque, ou de tous les calques. */
  resumeClips(layerId?: string): void {
    for (const mixer of this.mixers(layerId)) mixer.resume();
    this.ensureClipClock();
  }

  /** Vitesse des clips d'un calque (1 = normale), en plus de la vitesse propre de chaque clip. */
  setClipSpeed(layerId: string, speed: number): void {
    this.renderer.clipMixer(layerId)?.setSpeed(speed);
  }

  clipState(layerId: string): LayerClipState {
    const mixer = this.renderer.clipMixer(layerId);
    return { clip: mixer?.current?.name ?? null, paused: mixer?.isPaused ?? false };
  }

  private mixers(layerId?: string) {
    if (layerId) {
      const mixer = this.renderer.clipMixer(layerId);
      return mixer ? [mixer] : [];
    }
    return this.sequence.layers.map((l) => this.renderer.clipMixer(l.id)).filter((m) => m !== undefined);
  }

  /** Fait avancer les clips (appelé à chaque image, par la lecture ou par l'horloge de fond). */
  private advanceClips(dt: number): boolean {
    const { active, ended } = this.renderer.advanceClips(dt);
    for (const e of ended) {
      const name = this.sequence.layers.find((l) => l.id === e.layerId)?.deform?.clips?.find((c) => c.id === e.clipId)?.name ?? '';
      this.emit('clipend', { layerId: e.layerId, clipId: e.clipId, name });
    }
    return active;
  }

  /**
   * Horloge de fond : fait tourner les clips pendant que la séquence est à l'arrêt (point d'arrêt,
   * pause). Ne tourne que s'il y a un clip actif et que le lecteur est visible ; s'arrête d'elle-même
   * sinon. Onglet masqué : le navigateur suspend `requestAnimationFrame`, donc l'horloge aussi (et le
   * temps des clips ne fait pas de bond au retour : un pas est borné à 100 ms). Pendant la lecture de la
   * séquence, c'est la boucle principale (`tick`) qui fait avancer les clips.
   */
  private ensureClipClock(): void {
    if (this.clipRafId || this.playing || !this.onScreen) return;
    this.clipLastFrame = performance.now();
    this.clipRafId = requestAnimationFrame(this.clipTick);
  }

  private readonly clipTick = (now: number): void => {
    this.clipRafId = 0;
    if (this.playing) return;
    if (!this.onScreen) return this.endHold(); // hors écran : pas de son en boucle non plus
    const dt = Math.min(Math.max(0, now - this.clipLastFrame), MAX_FRAME_STEP_MS);
    this.clipLastFrame = now;
    const active = this.advanceClips(dt);
    this.renderer.renderClipLayers(Math.min(this.time, this.sequence.duration - EPS));
    const holding = this.advanceHold(dt);
    if (active || holding) this.clipRafId = requestAnimationFrame(this.clipTick);
  };

  /**
   * La séquence attend-elle un clic à un point d'arrêt ? (Lecteur lancé, en pause pile sur un arrêt, sans
   * annotation, chargement ni couverture d'intro en cours.) C'est là que bouclent les sons en mode `section`.
   */
  private heldAtStop(): boolean {
    if (!this.started || this.playing || this.loading || this.annotating || this.coverRemaining > 0) return false;
    return this.stops.some((s) => Math.abs(s - this.time) <= EPS);
  }

  /**
   * Boucles de section, portées par l'horloge de fond : à chaque image de l'attente au point d'arrêt, les
   * sons en mode `section` rejouent la section qui vient d'être lue (voir `SceneRenderer.holdMedia`).
   * Renvoie `true` tant qu'au moins un son boucle.
   */
  private advanceHold(dt: number): boolean {
    if (!this.heldAtStop()) {
      this.endHold();
      return false;
    }
    const looping = this.renderer.holdMedia(this.time, this.holdElapsed, this.stops);
    this.holdElapsed += dt;
    return looping;
  }

  /** Arrête les boucles de section : les sons se remettent en pause à la position de la timeline. */
  private endHold(): void {
    if (this.renderer.releaseMediaHold()) this.draw();
  }

  destroy(): void {
    this.loading = null;
    this.loadToken++; // un chargement encore en vol ne doit plus rien relancer
    this.splash?.el.remove();
    this.preloader.dispose();
    this.mediaPreloader.dispose();
    cancelAnimationFrame(this.rafId);
    cancelAnimationFrame(this.clipRafId);
    this.playing = false;
    for (const cleanup of this.cleanups) cleanup();
    this.listeners.clear();
    this.annotator?.layer.destroy();
    this.annotator = null;
    this.recorder?.cancel(); // pas de fichier : le lecteur disparaît
    this.recorder = null;
    this.hideRecordBadge();
    this.root.ownerDocument.defaultView?.clearTimeout(this.noticeTimer);
    this.setPseudoFullscreen(false);
    this.renderer.destroy();
    this.root.remove();
  }

  // ─── Lecture ───────────────────────────────────────────────────────────────

  private get sequence(): Sequence {
    return this.project.sequences[this.seqIndex]!;
  }

  /** Couverture à utiliser comme intro de la séquence courante, le cas échéant (voir `Cover.useAsIntro`) :
   *  celle de la séquence si l'option est activée pour le projet, sinon celle du projet mais seulement
   *  pour la toute première séquence. */
  private effectiveCover(index = this.seqIndex): Cover | undefined {
    const sequence = this.project.sequences[index];
    if (this.project.sequenceCoversEnabled && sequence?.cover?.useAsIntro) return sequence.cover;
    if (index === 0 && this.project.cover?.useAsIntro) return this.project.cover;
    return undefined;
  }

  /** N'affiche la couverture d'intro qu'en entrant au tout début de la séquence (pas en y revenant par la fin, ni en y sautant ailleurs). */
  private syncCover(time: number): void {
    const cover = time <= 0 ? this.effectiveCover() : undefined;
    const asset = cover && this.project.assets.find((a) => a.id === cover.assetId);
    if (asset && cover) {
      this.coverDuration = Math.max(1, cover.durationMs);
      this.coverFadeIn = Math.min(cover.fadeInMs, this.coverDuration);
      this.coverFadeOut = Math.min(cover.fadeOutMs, this.coverDuration);
      this.coverRemaining = this.coverDuration;
      this.showCover(asset);
    } else {
      this.coverRemaining = 0;
      this.hideCover();
    }
  }

  private showCover(asset: { src: string }): void {
    if (!this.coverEl) {
      this.coverEl = this.root.ownerDocument.createElement('img');
      this.coverEl.className = 'tm-cover';
      this.coverEl.alt = '';
      this.viewport.appendChild(this.coverEl);
    }
    const { width, height } = this.project.stage;
    Object.assign(this.coverEl.style, { width: `${width}px`, height: `${height}px` });
    this.coverEl.src = this.resolveUrl(asset);
    this.coverEl.hidden = false;
    this.updateCoverOpacity();
  }

  private hideCover(): void {
    this.coverRemaining = 0;
    if (this.coverEl) this.coverEl.hidden = true;
  }

  /** Opacité de la couverture à l'instant `elapsed` (ms) depuis son apparition : rampe de `coverFadeIn` à
   *  l'entrée, puis de `coverFadeOut` en sortie (les deux chevauchent `coverDuration`, sans l'allonger). */
  private coverOpacity(elapsed: number): number {
    if (this.coverFadeIn > 0 && elapsed < this.coverFadeIn) return elapsed / this.coverFadeIn;
    const fadeOutStart = this.coverDuration - this.coverFadeOut;
    if (this.coverFadeOut > 0 && elapsed > fadeOutStart) return Math.max(0, (this.coverDuration - elapsed) / this.coverFadeOut);
    return 1;
  }

  private updateCoverOpacity(): void {
    if (!this.coverEl) return;
    const elapsed = this.coverDuration - this.coverRemaining;
    this.coverEl.style.opacity = String(this.coverOpacity(elapsed));
  }

  private readonly tick = (now: number): void => {
    if (!this.playing) return;
    // L'horodatage rAF peut précéder le performance.now() pris au lancement : on borne à [0, MAX_FRAME_STEP_MS]
    // (sinon le temps reculerait sous l'arrêt courant ; la borne haute évite un saut après une longue pause).
    const elapsed = Math.min(Math.max(0, now - this.lastFrame), MAX_FRAME_STEP_MS);
    this.lastFrame = now;
    this.advanceClips(elapsed);
    if (this.coverRemaining > 0) {
      this.coverRemaining -= elapsed;
      if (this.coverRemaining <= 0) this.hideCover();
      else this.updateCoverOpacity();
      this.rafId = requestAnimationFrame(this.tick);
      return;
    }
    // Comparaison STRICTE (pas la tolérance de `nextStop`) : une image qui tombe à moins d'1 ms avant un
    // arrêt ne doit pas le faire sauter — sinon la lecture le dépassait, puis dépassait la fin de la
    // séquence sans jamais s'arrêter. L'arrivée se fait toujours exactement sur l'arrêt (`landOnStop`).
    const target = this.stops.find((s) => s > this.time);
    const next = this.time + elapsed;
    if (target !== undefined && next >= target) {
      this.landOnStop(target);
      if (!this.playing) return;
    } else {
      this.time = next;
      this.draw();
      this.emit('timeupdate');
    }
    this.rafId = requestAnimationFrame(this.tick);
  };

  private landOnStop(stop: number): void {
    this.time = stop;
    this.holdElapsed = 0;
    this.draw();
    const isEnd = stop >= this.sequence.duration - EPS;
    if (isEnd && this.options.mode === 'continuous' && this.advanceSequence()) return;
    this.pause();
    this.emit(isEnd && this.isLastSequence() ? 'end' : 'step');
  }

  /** Passe à la séquence suivante (ou boucle). Renvoie `false` s'il n'y en a pas. */
  private advanceSequence(): boolean {
    if (!this.isLastSequence()) this.goToSequence(this.seqIndex + 1, 0);
    else if (this.options.loop) this.goToSequence(0, 0);
    else return false;
    return true;
  }

  private nextStop(t: number): number | undefined {
    return this.stops.find((s) => s > t + EPS);
  }

  private atSequenceEnd(): boolean {
    return this.time >= this.sequence.duration - EPS;
  }

  private isLastSequence(): boolean {
    return this.seqIndex >= this.project.sequences.length - 1;
  }

  private draw(): void {
    // À la fin exacte d'une séquence, on montre la dernière image plutôt qu'un écran vide.
    const renderTime = Math.min(this.time, this.sequence.duration - EPS);
    this.renderer.render(renderTime, this.playing);
    this.updateControls();
  }

  private start(): void {
    if (this.loading) {
      this.loading.resume = 'start';
      return;
    }
    this.dismissStartOverlay();
    this.play();
  }

  // ─── Chargement des séquences ─────────────────────────────────────────────

  /**
   * Attend que le début de la séquence courante soit prêt avant de la montrer (voir `criticalAssets`) :
   * images préchargées et décodées, première image des vidéos, sons prêts à démarrer, polices des
   * textes. Si tout est déjà là (cache), rien ne change : pas d'écran, pas d'attente. Sinon : écran de
   * chargement avec progression, lecture suspendue puis reprise (ou lancée) une fois prêt — ou après
   * `SEQUENCE_LOAD_TIMEOUT_MS` au pire, pour ne jamais rester bloqué. Prête, la séquence suivante est
   * préchargée en arrière-plan : y passer est alors instantané.
   */
  private prepareSequence(): void {
    const token = ++this.loadToken;
    if (!this.splash) return;
    // Ouverture du player : l'écran reste au moins `splashMinMs`, même sans rien à charger.
    const minMs = this.introShown ? 0 : this.splashMinMs;
    this.introShown = true;
    const tasks = this.pendingLoads();
    if (tasks.length === 0 && minMs === 0) {
      this.finishLoading(token);
      return;
    }
    const wasPlaying = this.playing;
    if (wasPlaying) this.pause();
    this.loading = { token, resume: wasPlaying ? 'play' : null };
    this.splash.show();
    const startedAt = performance.now();
    let settled = 0;
    // Barre = le plus lent de deux avancements : ressources chargées, temps écoulé sur la durée minimale
    // (elle se remplit donc régulièrement et n'atteint 100 % que lorsque tout est prêt).
    const refresh = () => {
      if (this.loading?.token !== token) return;
      const loaded = tasks.length > 0 ? settled / tasks.length : 1;
      const timed = minMs > 0 ? Math.min(1, (performance.now() - startedAt) / minMs) : 1;
      this.splash?.setProgress(Math.min(loaded, timed));
    };
    const ticker = minMs > 0 ? setInterval(refresh, 100) : undefined;
    const all = Promise.all(
      tasks.map((task) =>
        task().then(() => {
          settled++;
          refresh();
        }),
      ),
    );
    const minimum = minMs > 0 ? new Promise<void>((resolve) => setTimeout(resolve, minMs)) : Promise.resolve();
    void Promise.all([withTimeout(all, SEQUENCE_LOAD_TIMEOUT_MS), minimum]).then(() => {
      clearInterval(ticker);
      this.finishLoading(token);
    });
  }

  /** Fin du chargement de la séquence `token` (ignorée si une autre séquence a été demandée entre-temps). */
  private finishLoading(token: number): void {
    if (token !== this.loadToken) return;
    const resume = this.loading?.resume ?? null;
    this.loading = null;
    this.splash?.hide();
    this.prefetchNextSequence();
    if (resume === 'start') this.start();
    else if (resume === 'play') this.play();
  }

  /** Chargements encore à attendre pour le début de la séquence courante (vide si tout est prêt). */
  private pendingLoads(): (() => Promise<void>)[] {
    const sequence = this.sequence;
    const until = criticalWindowEnd(sequence, this.options.mode);
    const tasks: (() => Promise<void>)[] = [];
    const coverId = this.time <= 0 ? this.effectiveCover()?.assetId : undefined;
    for (const { asset, firstUse } of criticalAssets(this.project, sequence, until, coverId)) {
      if (asset.type === 'image') {
        const url = this.resolveUrl(asset);
        if (!this.preloader.isSettled(url)) tasks.push(() => this.preloader.load(url, firstUse));
        continue;
      }
      // Vidéo/son : on attend l'élément du moteur lui-même (aucun second téléchargement).
      for (const layer of sequence.layers) {
        if (layer.assetId !== asset.id) continue;
        const media = this.renderer.mediaElement(layer.id);
        if (media && !mediaReady(media)) tasks.push(() => withTimeout(waitForMedia(media), MEDIA_LOAD_TIMEOUT_MS));
      }
    }
    // Polices des textes affichés au début (polices BD intégrées, polices importées) : sans elles, le texte
    // apparaîtrait d'abord dans une police de secours puis « sauterait ».
    const fonts = this.root.ownerDocument.fonts as FontFaceSet | undefined;
    if (fonts && typeof fonts.check === 'function') {
      const families = new Set(sequence.layers.filter((l) => l.kind === 'text' && l.text && l.visible && l.start < until).map((l) => l.text!.fontFamily));
      for (const family of families) {
        const font = `16px ${family}`;
        try {
          if (!fonts.check(font)) tasks.push(() => withTimeout(fonts.load(font), MEDIA_LOAD_TIMEOUT_MS));
        } catch {
          // famille CSS invalide : rien à attendre
        }
      }
    }
    return tasks;
  }

  /**
   * Précharge en arrière-plan (priorité basse) les images de la séquence suivante — celle où mènera le
   * prochain « suivant » —, et ne garde décodées que celles de la séquence courante et de la suivante.
   */
  private prefetchNextSequence(): void {
    const current = this.sequence;
    const nextIndex = this.isLastSequence() ? (this.options.loop ? 0 : -1) : this.seqIndex + 1;
    const next = nextIndex >= 0 && nextIndex !== this.seqIndex ? this.project.sequences[nextIndex] : undefined;
    const imageUrls = (sequence: Sequence, index: number) =>
      criticalAssets(this.project, sequence, sequence.duration, this.effectiveCover(index)?.assetId)
        .filter(({ asset }) => asset.type === 'image')
        .map(({ asset, firstUse }) => ({ url: this.resolveUrl(asset), firstUse }));
    const currentUrls = imageUrls(current, this.seqIndex);
    const nextUrls = next ? imageUrls(next, nextIndex) : [];
    this.preloader.retain([...currentUrls, ...nextUrls].map((i) => i.url));
    // Après tout ce que la séquence courante pourrait encore demander (priorités < 1e6).
    for (const { url, firstUse } of nextUrls) void this.preloader.load(url, 1e6 + firstUse);

    // Sons et vidéos du début de la séquence suivante (même fenêtre que celle attendue à l'arrivée) : leur
    // début est téléchargé d'avance, donc « suivant » ne ramène pas l'écran de chargement.
    const nextMedia =
      next && nextIndex >= 0
        ? criticalAssets(this.project, next, criticalWindowEnd(next, this.options.mode)).filter(
            (c): c is typeof c & { asset: { type: 'audio' | 'video' } } => c.asset.type === 'audio' || c.asset.type === 'video',
          )
        : [];
    const mediaUrls = nextMedia.map(({ asset }) => ({ url: this.resolveUrl(asset), kind: asset.type }));
    this.mediaPreloader.retain(mediaUrls.map((m) => m.url));
    for (const { url, kind } of mediaUrls) void this.mediaPreloader.load(url, kind);
  }

  private dismissStartOverlay(): void {
    this.started = true;
    this.root.querySelector('.tm-start')?.remove();
  }

  private resolveSequenceIndex(sequence: string | number | undefined): number {
    if (typeof sequence === 'number') return sequence;
    if (typeof sequence === 'string') {
      const byId = this.project.sequences.findIndex((s) => s.id === sequence);
      if (byId >= 0) return byId;
      const asIndex = Number(sequence);
      if (Number.isInteger(asIndex)) return asIndex;
    }
    return 0;
  }

  private emit(event: PlayerEvent, clip?: PlayerState['clip']): void {
    const listeners = this.listeners.get(event);
    if (!listeners || listeners.size === 0) return;
    const state = clip ? { ...this.state, clip } : this.state;
    for (const listener of listeners) listener(state);
  }

  // ─── Mise en page & interface ──────────────────────────────────────────────

  private layout(): void {
    const { width, height } = this.project.stage;
    const turned = needsQuarterTurn(this.orientation, this.screenPortrait());
    if (turned !== this.turned) {
      this.turned = turned;
      this.root.classList.toggle('tm-player--turned', turned);
      if (this.annotator) this.annotator.layer.quarterTurn = turned;
    }
    // Pivoté, le lecteur prend la forme de l'histoire couchée (haut et étroit pour une histoire en paysage).
    this.root.style.aspectRatio = turned ? `${height} / ${width}` : `${width} / ${height}`;
    const box = this.root.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) return;
    Object.assign(this.frame.style, frameGeometry(box.width, box.height, turned));
    const frameWidth = turned ? box.height : box.width;
    const frameHeight = turned ? box.width : box.height;
    const scale = Math.min(frameWidth / width, frameHeight / height);
    const dx = (frameWidth - width * scale) / 2;
    const dy = (frameHeight - height * scale) / 2;
    this.viewport.style.transform = `translate(${dx}px, ${dy}px) scale(${scale})`;
  }

  /** Orientation de lecture appliquée (choix du spectateur, sinon celle du projet sur écran tactile, voir `effectiveOrientation`). */
  get orientation(): ReadingOrientation {
    return effectiveOrientation(this.readerOrientation, this.preferredOrientation, this.touchScreen());
  }

  /** L'histoire est-elle affichée pivotée d'un quart de tour (orientation imposée, appareil tenu dans l'autre sens) ? */
  get rotated(): boolean {
    return this.turned;
  }

  /** Choix du spectateur : `landscape`/`portrait` (l'histoire pivote si l'appareil est tenu dans l'autre sens) ou `auto`. */
  setOrientation(orientation: ReadingOrientation): void {
    this.readerOrientation = orientation;
    this.layout();
    this.updateOrientationButton();
    this.emit('orientationchange');
  }

  private touchScreen(): boolean {
    return this.root.ownerDocument.defaultView?.matchMedia?.('(pointer: coarse)').matches ?? false;
  }

  /** Écran (fenêtre) tenu en portrait ? */
  private screenPortrait(): boolean {
    const view = this.root.ownerDocument.defaultView;
    if (!view) return false;
    const query = view.matchMedia?.('(orientation: portrait)');
    return query ? query.matches : view.innerHeight > view.innerWidth;
  }

  private updateOrientationButton(): void {
    const button = this.controls?.orientation;
    if (!button) return;
    const current = this.orientation;
    const label = `Orientation de lecture : ${ORIENTATION_LABELS[current]} — toucher pour passer en ${ORIENTATION_LABELS[nextOrientation(current)]}`;
    button.textContent = ORIENTATION_ICONS[current];
    button.title = label;
    button.setAttribute('aria-label', label);
    button.dataset['orientation'] = current;
  }

  private bindEvents(): void {
    const view = this.root.ownerDocument.defaultView;
    if (view && 'ResizeObserver' in view) {
      const observer = new view.ResizeObserver(() => this.layout());
      observer.observe(this.root);
      this.cleanups.push(() => observer.disconnect());
    }
    // Hors de l'écran (page qui défile), les clips ne tournent pas : pas de calcul ni de dessin inutiles.
    if (view && 'IntersectionObserver' in view) {
      const observer = new view.IntersectionObserver((entries) => {
        const visible = entries.some((e) => e.isIntersecting);
        if (visible === this.onScreen) return;
        this.onScreen = visible;
        if (visible) this.ensureClipClock();
      });
      observer.observe(this.root);
      this.cleanups.push(() => observer.disconnect());
    }

    // Onglet masqué puis réaffiché : rAF était suspendu ; on repart de maintenant plutôt que de « rattraper »
    // tout le temps passé ailleurs (ce que faisait implicitement l'ancienne borne de 100 ms).
    const doc = this.root.ownerDocument;
    const onVisibility = () => {
      if (doc.visibilityState !== 'visible') return;
      this.lastFrame = performance.now();
      this.clipLastFrame = this.lastFrame;
    };
    doc.addEventListener('visibilitychange', onVisibility);
    this.cleanups.push(() => doc.removeEventListener('visibilitychange', onVisibility));

    const onClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement;
      if (performance.now() < this.suppressClickUntil) return;
      if (this.annotating || !this.options.clickToAdvance || target.closest('.tm-controls, .tm-start, .tm-layer--interactive, .tm-annotate-bar, .tm-rec-badge, .tm-notice')) return;
      this.next();
    };
    this.root.addEventListener('click', onClick);
    this.cleanups.push(() => this.root.removeEventListener('click', onClick));

    // Plein écran natif quitté par le système (geste, touche Échap du navigateur) : orientation libérée.
    const onFullscreenChange = () => {
      if (!nativeFullscreenElement(doc)) this.unlockOrientation();
    };
    for (const type of ['fullscreenchange', 'webkitfullscreenchange']) {
      doc.addEventListener(type, onFullscreenChange);
      this.cleanups.push(() => doc.removeEventListener(type, onFullscreenChange));
    }

    if (this.options.swipe) this.bindSwipe();

    // Appareil tourné (ou rotation automatique activée/désactivée) : le cadre pivote ou se redresse.
    const orientationQuery = view?.matchMedia?.('(orientation: portrait)');
    if (orientationQuery?.addEventListener) {
      const onOrientation = () => this.layout();
      orientationQuery.addEventListener('change', onOrientation);
      this.cleanups.push(() => orientationQuery.removeEventListener('change', onOrientation));
    }

    if (this.options.keyboard) {
      const onKey = (event: KeyboardEvent) => {
        if (event.key === 'Escape' && this.pseudoFullscreen && !this.annotating) {
          event.preventDefault();
          return this.setPseudoFullscreen(false);
        }
        if (this.annotating) {
          // Pendant l'annotation, les touches de navigation ne font rien (l'image doit rester figée).
          if (event.key === 'Escape') this.stopAnnotating();
          else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') this.annotator?.layer.undo();
          else return;
          event.preventDefault();
          return;
        }
        if (this.options.annotations && (event.key === 'a' || event.key === 'A') && !event.ctrlKey && !event.metaKey) {
          event.preventDefault();
          return this.startAnnotating();
        }
        if (this.options.recording && (event.key === 'r' || event.key === 'R') && !event.ctrlKey && !event.metaKey) {
          event.preventDefault();
          return this.toggleRecording();
        }
        const forward = ['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter'];
        const backward = ['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace'];
        if (forward.includes(event.key)) this.next();
        else if (backward.includes(event.key)) this.prev();
        else if (event.key === 'f' || event.key === 'F') this.toggleFullscreen();
        else return;
        event.preventDefault();
      };
      this.root.addEventListener('keydown', onKey);
      this.cleanups.push(() => this.root.removeEventListener('keydown', onKey));
    }
  }

  /**
   * Glisser un doigt horizontalement sur la scène tourne la page (voir `swipeDirection`). Événements
   * `touch*` (pas `pointer*`) : le navigateur ne les annule pas quand la page défile verticalement.
   */
  private bindSwipe(): void {
    this.root.classList.add('tm-player--swipe');
    let start: TouchPoint | null = null;
    const ignored = (target: EventTarget | null) =>
      target instanceof Element && target.closest('.tm-controls, .tm-start, .tm-layer--interactive, .tm-annotate-bar, .tm-rec-badge') !== null;
    const onStart = (event: TouchEvent) => {
      const touch = event.touches[0];
      start = event.touches.length === 1 && touch && !ignored(event.target) ? { ...this.readerPoint(touch.clientX, touch.clientY), t: performance.now() } : null;
    };
    const onEnd = (event: TouchEvent) => {
      const touch = event.changedTouches[0];
      const from = start;
      start = null;
      if (!from || !touch || this.annotating || event.touches.length > 0) return;
      const now = performance.now();
      const direction = swipeDirection(from, { ...this.readerPoint(touch.clientX, touch.clientY), t: now });
      if (!direction) return;
      this.suppressClickUntil = now + 500;
      this.dismissStartOverlay();
      if (direction === 'next') this.next();
      else this.prev();
    };
    const onCancel = () => (start = null);
    this.root.addEventListener('touchstart', onStart, { passive: true });
    this.root.addEventListener('touchend', onEnd, { passive: true });
    this.root.addEventListener('touchcancel', onCancel, { passive: true });
    this.cleanups.push(() => {
      this.root.removeEventListener('touchstart', onStart);
      this.root.removeEventListener('touchend', onEnd);
      this.root.removeEventListener('touchcancel', onCancel);
    });
  }

  /** Point d'écran vu par le spectateur : cadre pivoté, son « horizontal » est la verticale de l'écran. */
  private readerPoint(clientX: number, clientY: number): { x: number; y: number } {
    return this.turned ? { x: clientY, y: -clientX } : { x: clientX, y: clientY };
  }

  private buildStartOverlay(): void {
    const doc = this.root.ownerDocument;
    const button = doc.createElement('button');
    button.className = 'tm-start';
    button.type = 'button';
    button.setAttribute('aria-label', 'Lancer la lecture');
    button.addEventListener('click', () => {
      this.root.focus();
      this.start();
    });
    button.appendChild(this.brandMark());
    this.frame.appendChild(button);
  }

  private buildControls(): void {
    const doc = this.root.ownerDocument;
    const bar = doc.createElement('div');
    bar.className = 'tm-controls';
    const button = (label: string, title: string, action: () => void, role?: string) => {
      const b = doc.createElement('button');
      b.type = 'button';
      // Rôle lu par la feuille de style : sur un player étroit (mobile), les boutons secondaires se masquent.
      if (role) b.dataset['tmRole'] = role;
      b.textContent = label;
      b.title = title;
      b.setAttribute('aria-label', title);
      b.addEventListener('click', () => {
        this.dismissStartOverlay();
        action();
      });
      bar.appendChild(b);
      return b;
    };
    button('⏮', 'Précédent', () => this.prev(), 'prev');
    const play = button('▶', 'Lecture / pause', () => this.toggle(), 'play');
    button('⏭', 'Suivant', () => this.next(), 'next');
    const counter = doc.createElement('span');
    counter.className = 'tm-counter';
    bar.appendChild(counter);
    // Libellé/infobulle posés par `applyTheme` (dépendent du thème affiché).
    const theme = button('☀', 'Thème clair / sombre', () => this.setTheme(this.resolvedTheme === 'light' ? 'dark' : 'light'), 'theme');
    if (this.options.annotations) button('✎', 'Annoter l’écran : tracer, surligner, encadrer, capturer (met en pause) — touche A', () => this.toggleAnnotating(), 'annotate');
    let record: HTMLButtonElement | null = null;
    if (this.options.recording) {
      record = button('⏺', '', () => this.toggleRecording(), 'record');
      record.classList.add('tm-record');
      applyRecordButton(record, false);
    }
    // Libellé posé par `updateOrientationButton` (dépend de l'orientation courante).
    const orientation = this.options.orientationSwitch ? button('', '', () => this.setOrientation(nextOrientation(this.orientation)), 'orientation') : null;
    button('⛶', 'Plein écran', () => this.toggleFullscreen(), 'fullscreen');
    bar.appendChild(this.brandMark());

    const progress = doc.createElement('div');
    progress.className = 'tm-progress';
    this.frame.append(bar, progress);
    this.controls = { bar, play, counter, progress, theme, record, orientation };
    this.updateOrientationButton();
  }

  /** Logo HINOIA (masque CSS teinté par `currentColor` : inversé avec le thème, voir `HINOIA_LOGO_DATA_URI`). */
  private brandMark(): HTMLSpanElement {
    const mark = this.root.ownerDocument.createElement('span');
    mark.className = 'tm-brand';
    mark.setAttribute('role', 'img');
    mark.setAttribute('aria-label', 'HINOIA');
    mark.title = 'HINOIA';
    return mark;
  }

  private updateControls(): void {
    if (!this.controls) return;
    const { step, stepCount, sequenceIndex, sequenceCount, time, duration } = this.state;
    this.controls.play.textContent = this.playing ? '⏸' : '▶';
    const seqLabel = sequenceCount > 1 ? ` · séquence ${sequenceIndex + 1}/${sequenceCount}` : '';
    this.controls.counter.textContent = `${step}/${stepCount}${seqLabel}`;
    this.controls.progress.style.width = `${(time / duration) * 100}%`;
  }
}
