/**
 * Enregistrement vidéo de l'écran de lecture (scène + annotations) avec le son, sauvegardé sur l'appareil du
 * spectateur.
 *
 * Image. Le rendu du lecteur est fait de DOM (images, vidéos, SVG, filtres CSS, `<iframe>`) : on ne peut pas le
 * redessiner 30 fois par seconde sur un canevas sans perdre en fidélité et en fluidité. On demande donc au
 * navigateur de filmer l'onglet (`getDisplayMedia`, avec son accord explicite à chaque enregistrement), puis on
 * restreint l'image au lecteur :
 *  - « Element Capture » (`RestrictionTarget` + `track.restrictTo`, Chrome/Edge récents) : seul l'élément visé et
 *    ses descendants sont filmés — ni la barre de contrôles, ni la barre d'annotation, ni ce qui le recouvre ;
 *  - sinon « Region Capture » (`CropTarget` + `track.cropTo`) : l'image est recadrée sur la zone de l'élément
 *    (ce qui s'affiche par-dessus, contrôles compris, est alors filmé) ;
 *  - sinon (Firefox, Safari) : l'onglet ou la fenêtre entière choisie par le spectateur.
 * Chaque cadrage est vérifié (la piste doit produire des images, voir `probeFrames`) : un élément jugé inéligible
 * par le navigateur ne donnerait sinon qu'une vidéo vide.
 *
 * Son. Une seule piste audio, mélangée (`AudioMixer`) à partir de :
 *  - le son de l'onglet, si le spectateur l'a partagé (Chrome/Edge le proposent dans la fenêtre de partage) ;
 *    à défaut, le son des médias du lecteur, capté directement (`captureStream`, quand le navigateur le permet) ;
 *  - le micro, si un micro est branché et que le spectateur l'autorise (sinon on filme sans).
 */

import { fileNameBase } from './annotate';

/** Sources de son effectivement enregistrées. */
export interface RecordingAudio {
  /** Son de l'onglet partagé par le spectateur (tout ce que joue la page, effets compris). */
  tab: boolean;
  /** Son des médias du lecteur capté directement (le spectateur n'a pas partagé le son de l'onglet). */
  media: boolean;
  /** Micro du spectateur. */
  microphone: boolean;
}

export interface RecordingResult {
  blob: Blob;
  mimeType: string;
  /** Durée filmée (ms). */
  durationMs: number;
  /** Cadrage obtenu : élément seul, zone recadrée, ou surface entière choisie par le spectateur. */
  framing: RecordingFraming;
  audio: RecordingAudio;
}

export type RecordingFraming = 'element' | 'region' | 'surface';

/** Formats tentés dans l'ordre : WebM (Chrome, Edge, Firefox), puis MP4 (Safari, Chrome récent). */
export const RECORDING_MIME_TYPES = [
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm',
  'video/mp4;codecs=avc1,mp4a.40.2',
  'video/mp4',
] as const;

/** Débit vidéo visé (bits/s) : net pour du texte et du dessin au trait, sans fichiers démesurés. */
const VIDEO_BITS_PER_SECOND = 8_000_000;
/** Un morceau de vidéo par seconde : un arrêt brutal (onglet fermé, arrêt de secours) perd au plus une seconde. */
const CHUNK_MS = 1000;
/**
 * Délai maximal entre la demande d'arrêt et l'événement `stop` de l'encodeur (ms). Au-delà, on termine avec les
 * morceaux déjà reçus : certains navigateurs ne livrent jamais `stop` quand la piste vidéo n'a produit aucune image.
 */
export const STOP_TIMEOUT_MS = 2000;
/** Attente maximale de la première image d'une piste cadrée (ms), voir `probeFrames`. */
const PROBE_TIMEOUT_MS = 1500;
/** Fréquence de recherche de nouveaux médias à capter (séquence suivante…) quand l'onglet ne partage pas le son. */
const MEDIA_SCAN_MS = 1000;

type RecorderClass = typeof MediaRecorder;
type View = Window & typeof globalThis;

interface CaptureApis {
  devices: MediaDevices;
  MediaRecorder: RecorderClass;
}

function captureApis(view: View | null | undefined): CaptureApis | null {
  const devices = view?.navigator?.mediaDevices;
  const Recorder = (view as unknown as { MediaRecorder?: RecorderClass } | null | undefined)?.MediaRecorder;
  if (!devices || typeof devices.getDisplayMedia !== 'function' || typeof Recorder !== 'function') return null;
  return { devices, MediaRecorder: Recorder };
}

/** Le navigateur sait-il filmer l'écran et encoder une vidéo ? (Faux sur mobile : pas de `getDisplayMedia`.) */
export function recordingSupported(view: View | null | undefined): boolean {
  return captureApis(view) !== null;
}

/** Premier format de `RECORDING_MIME_TYPES` que l'encodeur accepte ; `''` : laisser le navigateur choisir. */
export function pickRecordingMimeType(isTypeSupported: ((type: string) => boolean) | undefined): string {
  if (!isTypeSupported) return '';
  return RECORDING_MIME_TYPES.find((type) => isTypeSupported(type)) ?? '';
}

/** Extension de fichier d'un type MIME vidéo (`webm` par défaut). */
export function recordingExtension(mimeType: string): string {
  return mimeType.startsWith('video/mp4') ? 'mp4' : 'webm';
}

const pad = (n: number) => String(n).padStart(2, '0');

/** Nom de fichier sûr : « titre-video-2026-12-09-14h05m33.webm ». */
export function recordingFileName(title: string, mimeType: string, date: Date): string {
  const stamp = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}-${pad(date.getHours())}h${pad(date.getMinutes())}m${pad(date.getSeconds())}`;
  return `${fileNameBase(title)}-video-${stamp}.${recordingExtension(mimeType)}`;
}

/** Durée lisible « m:ss » (ou « h:mm:ss »). */
export function formatRecordingTime(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

/** La piste produit-elle des images ? (Injecté dans les tests ; voir `probeFrames`.) */
export type FrameProbe = (track: MediaStreamTrack) => Promise<boolean>;

/**
 * Attend la première image de `track` (au plus `timeoutMs`). Une piste restreinte à un élément que le navigateur
 * juge inéligible (Element Capture) n'en produit aucune : sans cette vérification, on filmerait du vide.
 */
export function probeFrames(doc: Document, track: MediaStreamTrack, timeoutMs = PROBE_TIMEOUT_MS): Promise<boolean> {
  const view = doc.defaultView as (View & { MediaStream?: typeof MediaStream }) | null;
  if (!view?.MediaStream) return Promise.resolve(true); // rien pour vérifier : on fait confiance au cadrage
  const video = doc.createElement('video') as HTMLVideoElement & { requestVideoFrameCallback?: (cb: () => void) => number };
  video.muted = true;
  video.playsInline = true;
  video.srcObject = new view.MediaStream([track]);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      view.clearTimeout(timer);
      video.pause();
      video.srcObject = null;
      resolve(ok);
    };
    const timer = view.setTimeout(() => finish(false), timeoutMs);
    if (typeof video.requestVideoFrameCallback === 'function') video.requestVideoFrameCallback(() => finish(true));
    else video.addEventListener('loadeddata', () => finish(true), { once: true });
    video.play().catch(() => undefined);
  });
}

interface TargetApi {
  fromElement(element: Element): Promise<unknown>;
}

type FramableTrack = MediaStreamTrack & {
  restrictTo?: (target: unknown) => Promise<void>;
  cropTo?: (target: unknown) => Promise<void>;
};

/**
 * Restreint la piste vidéo à `element` : Element Capture si possible, sinon Region Capture, sinon rien. Chaque
 * cadrage qui ne produit pas d'image (élément inéligible) est annulé au profit du suivant. Les refus (spectateur
 * qui a choisi un autre onglet ou une fenêtre : ces API ne s'appliquent qu'à l'onglet courant) laissent la piste
 * telle quelle.
 */
export async function frameTrack(view: Window | null, track: MediaStreamTrack, element: Element, probe: FrameProbe = async () => true): Promise<RecordingFraming> {
  const apis = view as unknown as { RestrictionTarget?: TargetApi; CropTarget?: TargetApi } | null;
  const framable = track as FramableTrack;
  if (apis?.RestrictionTarget && typeof framable.restrictTo === 'function') {
    try {
      await framable.restrictTo(await apis.RestrictionTarget.fromElement(element));
      if (await probe(track)) return 'element';
      await framable.restrictTo(null); // aucune image : élément inéligible, on lève la restriction
    } catch {
      // Autre onglet, ou API refusée : on tente le recadrage.
    }
  }
  if (apis?.CropTarget && typeof framable.cropTo === 'function') {
    try {
      await framable.cropTo(await apis.CropTarget.fromElement(element));
      if (await probe(track)) return 'region';
      await framable.cropTo(undefined);
    } catch {
      // Autre onglet ou fenêtre : on garde la surface entière.
    }
  }
  return 'surface';
}

/**
 * Mélange plusieurs sources de son en UNE piste : l'encodeur exige un ensemble de pistes fixé dès le départ, alors
 * que des sources peuvent s'ajouter en cours de route (médias de la séquence suivante).
 */
export class AudioMixer {
  readonly track: MediaStreamTrack;
  private readonly destination: MediaStreamAudioDestinationNode;
  private readonly nodes: AudioNode[] = [];
  private readonly tapped = new WeakSet<HTMLMediaElement>();

  /** À créer pendant le geste du spectateur : un contexte audio créé plus tard démarrerait suspendu (muet). */
  static create(view: Window | null): AudioMixer | null {
    const w = view as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext } | null;
    const Ctx = w?.AudioContext ?? w?.webkitAudioContext;
    if (!Ctx) return null;
    try {
      return new AudioMixer(new Ctx());
    } catch {
      return null;
    }
  }

  private constructor(private readonly context: AudioContext) {
    this.destination = context.createMediaStreamDestination();
    const track = this.destination.stream.getAudioTracks()[0];
    if (!track) throw new Error('Piste de mixage indisponible');
    this.track = track;
  }

  /** Ajoute les pistes audio de `stream` au mélange ; `false` s'il n'en a pas (encore). */
  add(stream: MediaStream): boolean {
    if (stream.getAudioTracks().length === 0) return false;
    try {
      const node = this.context.createMediaStreamSource(stream);
      node.connect(this.destination);
      this.nodes.push(node);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Capte le son d'un média du lecteur (`captureStream` : la lecture n'est pas modifiée). Un média sans piste audio
   * pour l'instant (pas encore chargé) est ajouté dès qu'elle apparaît. Média d'une autre origine sans CORS : le
   * navigateur ne livre que du silence, ou refuse.
   */
  tapElement(media: HTMLMediaElement): void {
    if (this.tapped.has(media)) return;
    const capture = (media as HTMLMediaElement & { captureStream?: () => MediaStream }).captureStream;
    if (typeof capture !== 'function') return;
    this.tapped.add(media);
    try {
      const stream = capture.call(media);
      if (!this.add(stream)) stream.addEventListener('addtrack', () => this.add(stream), { once: true });
    } catch {
      // Média d'une autre origine : rien à capter.
    }
  }

  resume(): void {
    if (this.context.state === 'suspended') void this.context.resume().catch(() => undefined);
  }

  close(): void {
    for (const node of this.nodes) node.disconnect();
    this.nodes.length = 0;
    this.track.stop();
    void this.context.close().catch(() => undefined);
  }
}

/**
 * Ouvre le micro s'il y en a un de branché (sinon aucune demande d'autorisation n'est affichée). `null` : pas de
 * micro, refus du spectateur, ou micro occupé — on filme alors sans.
 */
export async function openMicrophone(devices: MediaDevices): Promise<MediaStream | null> {
  if (typeof devices.getUserMedia !== 'function') return null;
  try {
    if (typeof devices.enumerateDevices === 'function') {
      const list = await devices.enumerateDevices();
      if (!list.some((d) => d.kind === 'audioinput')) return null;
    }
    // Annulation d'écho : le micro capte aussi les haut-parleurs, déjà enregistrés par ailleurs.
    return await devices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false });
  } catch {
    return null;
  }
}

export interface ScreenRecorderOptions {
  /** Enregistrer aussi le micro s'il y en a un (défaut : `true` ; le navigateur demande l'autorisation). */
  microphone?: boolean;
  /** Médias du lecteur, captés quand le spectateur ne partage pas le son de l'onglet. */
  mediaElements?: () => HTMLMediaElement[];
  /** Vérification des images d'une piste cadrée (défaut : `probeFrames`). */
  probe?: FrameProbe;
}

interface Session {
  recorder: MediaRecorder;
  /** Pistes à couper en fin d'enregistrement (partage d'écran, micro). */
  tracks: MediaStreamTrack[];
  mixer: AudioMixer | null;
  scanTimer: number;
  chunks: Blob[];
  mimeType: string;
  startedAt: number;
  framing: RecordingFraming;
  audio: RecordingAudio;
  stopping: boolean;
  stopTimer: number;
  done: boolean;
  resolve: (result: RecordingResult) => void;
  finished: Promise<RecordingResult>;
}

/**
 * Un enregistrement : `start()` demande l'accord du spectateur et commence à filmer, `stop()` termine et résout
 * avec la vidéo — toujours, même si l'encodeur ne signale jamais sa fin (`STOP_TIMEOUT_MS`). Si le spectateur
 * arrête le partage depuis le navigateur, l'enregistrement se termine aussi et `onStop` reçoit la vidéo.
 */
export class ScreenRecorder {
  private session: Session | null = null;
  private starting = false;
  private cancelled = false;

  constructor(
    private readonly doc: Document,
    /** Élément filmé (le cadre de la scène, annotations comprises). */
    private readonly target: Element,
    /** Appelé une fois, à la fin de l'enregistrement (arrêt demandé ou partage coupé par le navigateur). */
    private readonly onStop: (result: RecordingResult) => void,
    private readonly options: ScreenRecorderOptions = {},
  ) {}

  /** Enregistrement en cours, arrêt non demandé. */
  get active(): boolean {
    return this.session !== null && !this.session.stopping;
  }

  /** Arrêt demandé, vidéo en cours de finalisation. */
  get stopping(): boolean {
    return this.session?.stopping ?? false;
  }

  get elapsedMs(): number {
    return this.session ? performance.now() - this.session.startedAt : 0;
  }

  get framing(): RecordingFraming {
    return this.session?.framing ?? 'surface';
  }

  /** Sources de son de l'enregistrement en cours. */
  get audio(): RecordingAudio {
    return this.session?.audio ?? { tab: false, media: false, microphone: false };
  }

  /**
   * Ouvre la fenêtre de partage du navigateur (doit suivre un geste du spectateur : clic, touche), puis le micro
   * s'il y en a un, puis filme. Rejette si le spectateur refuse le partage (`NotAllowedError`) ou si le navigateur
   * ne sait pas filmer l'écran ; un refus du micro n'empêche pas l'enregistrement.
   */
  async start(): Promise<void> {
    if (this.session || this.starting) return;
    const view = this.doc.defaultView as View | null;
    const apis = captureApis(view);
    if (!apis) throw new Error('Ce navigateur ne permet pas de filmer l’écran (fonction absente sur mobile).');
    this.starting = true;
    // Créé tout de suite, pendant le geste : plus tard, le contexte audio démarrerait suspendu (silence).
    const mixer = AudioMixer.create(view);
    const opened: MediaStreamTrack[] = [];
    try {
      const display = await apis.devices.getDisplayMedia({
        video: { frameRate: { ideal: 30 }, displaySurface: 'browser' },
        audio: { suppressLocalAudioPlayback: false } as MediaTrackConstraints,
        // Chrome/Edge : proposer d'emblée l'onglet courant (celui du lecteur) et son audio, sans l'audio du système.
        preferCurrentTab: true,
        selfBrowserSurface: 'include',
        surfaceSwitching: 'exclude',
        systemAudio: 'exclude',
      } as DisplayMediaStreamOptions);
      opened.push(...display.getTracks());
      const video = display.getVideoTracks()[0];
      if (!video) throw new Error('Aucune image à filmer.');
      const framing = await frameTrack(view, video, this.target, this.options.probe ?? ((t) => probeFrames(this.doc, t)));

      const tabAudio = display.getAudioTracks()[0] ?? null;
      const mic = this.options.microphone === false ? null : await openMicrophone(apis.devices);
      opened.push(...(mic?.getTracks() ?? []));
      if (this.cancelled) throw new Error('Lecteur fermé');

      const audio: RecordingAudio = { tab: tabAudio !== null, media: false, microphone: mic !== null };
      let audioTracks: MediaStreamTrack[] = [];
      let scan: (() => void) | null = null;
      if (mixer) {
        mixer.resume();
        if (tabAudio) mixer.add(new (view as View).MediaStream([tabAudio]));
        if (mic) mixer.add(mic);
        const elements = this.options.mediaElements;
        if (!tabAudio && elements) {
          audio.media = true;
          scan = () => {
            for (const media of elements()) mixer.tapElement(media);
          };
          scan();
        }
        audioTracks = [mixer.track];
      } else {
        // Pas de Web Audio : une seule source possible, le son de l'onglet en priorité.
        const single = tabAudio ?? mic?.getAudioTracks()[0];
        if (single) audioTracks = [single];
        if (!tabAudio) audio.microphone = Boolean(single);
      }

      const mimeType = pickRecordingMimeType((type) => apis.MediaRecorder.isTypeSupported(type));
      const recorder = new apis.MediaRecorder(new (view as View).MediaStream([video, ...audioTracks]), {
        ...(mimeType ? { mimeType } : {}),
        videoBitsPerSecond: VIDEO_BITS_PER_SECOND,
      });
      let resolve!: (result: RecordingResult) => void;
      const finished = new Promise<RecordingResult>((r) => (resolve = r));
      const session: Session = {
        recorder,
        tracks: opened,
        mixer,
        scanTimer: scan ? (view?.setInterval(scan, MEDIA_SCAN_MS) ?? 0) : 0,
        chunks: [],
        mimeType,
        startedAt: performance.now(),
        framing,
        audio,
        stopping: false,
        stopTimer: 0,
        done: false,
        resolve,
        finished,
      };
      recorder.addEventListener('dataavailable', (e) => {
        if (e.data && e.data.size > 0) session.chunks.push(e.data);
      });
      recorder.addEventListener('stop', () => this.finish(session));
      recorder.addEventListener('error', () => this.finish(session));
      // Le spectateur clique « Arrêter le partage » dans le navigateur : on termine proprement.
      video.addEventListener('ended', () => void this.stop(), { once: true });
      this.session = session;
      recorder.start(CHUNK_MS);
    } catch (error) {
      for (const t of opened) t.stop();
      mixer?.close();
      throw error;
    } finally {
      this.starting = false;
    }
  }

  /**
   * Termine l'enregistrement ; résout avec la vidéo (`null` si rien n'était en cours). Résout dans tous les cas :
   * si l'encodeur ne signale pas sa fin avant `STOP_TIMEOUT_MS`, la vidéo est faite des morceaux déjà reçus.
   */
  stop(): Promise<RecordingResult | null> {
    const session = this.session;
    if (!session) return Promise.resolve(null);
    if (!session.stopping) {
      session.stopping = true;
      const view = this.doc.defaultView;
      session.stopTimer = view?.setTimeout(() => this.finish(session), STOP_TIMEOUT_MS) ?? 0;
      try {
        if (session.recorder.state !== 'inactive') session.recorder.stop();
        else this.finish(session);
      } catch {
        this.finish(session);
      }
    }
    return session.finished;
  }

  /** Abandonne sans produire de vidéo (destruction du lecteur). */
  cancel(): void {
    this.cancelled = true;
    const session = this.session;
    if (!session) return;
    session.done = true;
    this.release(session);
    try {
      if (session.recorder.state !== 'inactive') session.recorder.stop();
    } catch {
      // déjà arrêté
    }
  }

  /** Fin effective (événement `stop`, erreur de l'encodeur ou délai de secours) : une seule fois. */
  private finish(session: Session): void {
    if (session.done) return;
    session.done = true;
    session.stopping = true;
    const type = session.recorder.mimeType || session.mimeType || 'video/webm';
    const result: RecordingResult = {
      blob: new Blob(session.chunks, { type }),
      mimeType: type,
      durationMs: performance.now() - session.startedAt,
      framing: session.framing,
      audio: session.audio,
    };
    this.release(session);
    if (this.cancelled) return;
    this.onStop(result);
    session.resolve(result);
  }

  private release(session: Session): void {
    const view = this.doc.defaultView;
    view?.clearTimeout(session.stopTimer);
    view?.clearInterval(session.scanTimer);
    for (const t of session.tracks) t.stop(); // le navigateur cesse de partager l'onglet et le micro
    session.mixer?.close();
    if (this.session === session) this.session = null;
  }
}
