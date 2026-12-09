/**
 * Enregistrement vidéo de l'écran de lecture (scène + annotations), sauvegardé sur l'appareil du spectateur.
 *
 * Le rendu du lecteur est fait de DOM (images, vidéos, SVG, filtres CSS, `<iframe>`) : on ne peut pas le
 * redessiner 30 fois par seconde sur un canevas sans perdre en fidélité et en fluidité. On demande donc au
 * navigateur de filmer l'onglet (`getDisplayMedia`, avec son accord explicite à chaque enregistrement), puis on
 * restreint l'image au lecteur :
 *  - « Element Capture » (`RestrictionTarget` + `track.restrictTo`, Chrome/Edge récents) : seul l'élément visé et
 *    ses descendants sont filmés — ni la barre de contrôles, ni la barre d'annotation, ni ce qui le recouvre ;
 *  - sinon « Region Capture » (`CropTarget` + `track.cropTo`) : l'image est recadrée sur la zone de l'élément
 *    (ce qui s'affiche par-dessus, contrôles compris, est alors filmé) ;
 *  - sinon (Firefox, Safari) : l'onglet ou la fenêtre entière choisie par le spectateur.
 * Le son de l'onglet est inclus si le spectateur coche « partager l'audio » dans la fenêtre du navigateur.
 */

import { fileNameBase } from './annotate';

export interface RecordingResult {
  blob: Blob;
  mimeType: string;
  /** Durée filmée (ms). */
  durationMs: number;
  /** Cadrage obtenu : élément seul, zone recadrée, ou surface entière choisie par le spectateur. */
  framing: RecordingFraming;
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
/** Un morceau de vidéo par seconde : un arrêt brutal (onglet fermé) perd au plus la dernière seconde. */
const CHUNK_MS = 1000;

type RecorderClass = typeof MediaRecorder;

interface CaptureApis {
  getDisplayMedia: (constraints: DisplayMediaStreamOptions & Record<string, unknown>) => Promise<MediaStream>;
  MediaRecorder: RecorderClass;
}

function captureApis(view: (Window & typeof globalThis) | null | undefined): CaptureApis | null {
  const devices = view?.navigator?.mediaDevices;
  const Recorder = (view as unknown as { MediaRecorder?: RecorderClass } | null | undefined)?.MediaRecorder;
  if (!devices || typeof devices.getDisplayMedia !== 'function' || typeof Recorder !== 'function') return null;
  return { getDisplayMedia: (c) => devices.getDisplayMedia(c), MediaRecorder: Recorder };
}

/** Le navigateur sait-il filmer l'écran et encoder une vidéo ? (Faux sur mobile : pas de `getDisplayMedia`.) */
export function recordingSupported(view: (Window & typeof globalThis) | null | undefined): boolean {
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

interface TargetApi {
  fromElement(element: Element): Promise<unknown>;
}

/**
 * Restreint la piste vidéo à `element` : Element Capture si possible, sinon Region Capture, sinon rien. Échoue
 * en silence (piste laissée telle quelle) quand le spectateur a choisi un autre onglet ou une fenêtre : ces deux
 * API ne s'appliquent qu'à l'onglet courant.
 */
export async function frameTrack(view: Window | null, track: MediaStreamTrack, element: Element): Promise<RecordingFraming> {
  const apis = view as unknown as { RestrictionTarget?: TargetApi; CropTarget?: TargetApi } | null;
  const restrictable = track as MediaStreamTrack & { restrictTo?: (target: unknown) => Promise<void>; cropTo?: (target: unknown) => Promise<void> };
  if (apis?.RestrictionTarget && typeof restrictable.restrictTo === 'function') {
    try {
      await restrictable.restrictTo(await apis.RestrictionTarget.fromElement(element));
      return 'element';
    } catch {
      // Autre onglet, élément non éligible (pas de contexte d'empilement…) : on tente le recadrage.
    }
  }
  if (apis?.CropTarget && typeof restrictable.cropTo === 'function') {
    try {
      await restrictable.cropTo(await apis.CropTarget.fromElement(element));
      return 'region';
    } catch {
      // Autre onglet ou fenêtre : on garde la surface entière.
    }
  }
  return 'surface';
}

/**
 * Un enregistrement : `start()` demande l'accord du spectateur et commence à filmer, `stop()` termine et résout
 * avec la vidéo. Si le spectateur arrête le partage depuis le navigateur, l'enregistrement se termine aussi et
 * `onStop` reçoit la vidéo.
 */
export class ScreenRecorder {
  private stream: MediaStream | null = null;
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private startedAt = 0;
  private framingValue: RecordingFraming = 'surface';
  private finished: Promise<RecordingResult> | null = null;
  private cancelled = false;

  constructor(
    private readonly doc: Document,
    /** Élément filmé (le cadre de la scène, annotations comprises). */
    private readonly target: Element,
    /** Appelé une fois, à la fin de l'enregistrement (arrêt demandé ou partage coupé par le navigateur). */
    private readonly onStop: (result: RecordingResult) => void,
  ) {}

  get active(): boolean {
    return this.recorder !== null && this.recorder.state !== 'inactive';
  }

  get elapsedMs(): number {
    return this.active ? performance.now() - this.startedAt : 0;
  }

  get framing(): RecordingFraming {
    return this.framingValue;
  }

  /**
   * Ouvre la fenêtre de partage du navigateur (doit suivre un geste du spectateur : clic, touche), puis filme.
   * Rejette si le spectateur refuse (`NotAllowedError`) ou si le navigateur ne sait pas filmer l'écran.
   */
  async start(): Promise<void> {
    if (this.active) return;
    const view = this.doc.defaultView as (Window & typeof globalThis) | null;
    const apis = captureApis(view);
    if (!apis) throw new Error('Ce navigateur ne permet pas de filmer l’écran (fonction absente sur mobile).');
    const stream = await apis.getDisplayMedia({
      video: { frameRate: { ideal: 30 }, displaySurface: 'browser' },
      audio: true,
      // Chrome/Edge : proposer d'emblée l'onglet courant (celui du lecteur) et son audio, sans l'audio du système.
      preferCurrentTab: true,
      selfBrowserSurface: 'include',
      surfaceSwitching: 'exclude',
      systemAudio: 'exclude',
    });
    const video = stream.getVideoTracks()[0];
    if (!video) {
      for (const t of stream.getTracks()) t.stop();
      throw new Error('Aucune image à filmer.');
    }
    this.framingValue = await frameTrack(view, video, this.target);
    const mimeType = pickRecordingMimeType((type) => apis.MediaRecorder.isTypeSupported(type));
    let recorder: MediaRecorder;
    try {
      recorder = new apis.MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), videoBitsPerSecond: VIDEO_BITS_PER_SECOND });
    } catch (error) {
      for (const t of stream.getTracks()) t.stop();
      throw error;
    }
    this.stream = stream;
    this.recorder = recorder;
    this.chunks = [];
    recorder.addEventListener('dataavailable', (e) => {
      if (e.data.size > 0) this.chunks.push(e.data);
    });
    this.finished = new Promise<RecordingResult>((resolve) => {
      recorder.addEventListener(
        'stop',
        () => {
          if (this.cancelled) return; // lecteur détruit : pas de fichier (la promesse reste en suspens, personne ne l'attend)
          const type = recorder.mimeType || mimeType || 'video/webm';
          const result: RecordingResult = {
            blob: new Blob(this.chunks, { type }),
            mimeType: type,
            durationMs: performance.now() - this.startedAt,
            framing: this.framingValue,
          };
          this.release();
          this.onStop(result);
          resolve(result);
        },
        { once: true },
      );
    });
    // Le spectateur clique « Arrêter le partage » dans le navigateur : on termine proprement.
    video.addEventListener('ended', () => this.stop(), { once: true });
    this.startedAt = performance.now();
    recorder.start(CHUNK_MS);
  }

  /** Termine l'enregistrement ; résout avec la vidéo (`null` si rien n'était en cours). */
  stop(): Promise<RecordingResult | null> {
    if (!this.recorder || !this.finished) return Promise.resolve(null);
    if (this.recorder.state !== 'inactive') this.recorder.stop();
    return this.finished;
  }

  /** Abandonne sans produire de vidéo (destruction du lecteur). */
  cancel(): void {
    this.cancelled = true;
    const recorder = this.recorder;
    this.release();
    if (recorder && recorder.state !== 'inactive') {
      recorder.ondataavailable = null;
      try {
        recorder.stop();
      } catch {
        // déjà arrêté
      }
    }
  }

  private release(): void {
    for (const t of this.stream?.getTracks() ?? []) t.stop();
    this.stream = null;
    this.recorder = null;
    this.finished = null;
  }
}
