// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addMarker, createProject, createTextLayer, type Project } from '@turbomedia/core';
import {
  describeRecordingAudio,
  formatRecordingTime,
  frameTrack,
  openMicrophone,
  pickRecordingMimeType,
  readDatasetOptions,
  recordingExtension,
  recordingFileName,
  recordingSupported,
  RECORDING_MIME_TYPES,
  ScreenRecorder,
  STOP_TIMEOUT_MS,
  TurboMediaPlayer,
} from '../src';

/** rAF piloté à la main (comme dans annotate.test.ts). */
function installFakeRaf() {
  let now = 0;
  let queue: FrameRequestCallback[] = [];
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => (queue.push(cb), queue.length));
  vi.stubGlobal('cancelAnimationFrame', () => (queue = []));
  return {
    advance(ms: number) {
      now += ms;
      const callbacks = queue;
      queue = [];
      for (const cb of callbacks) cb(now);
    },
  };
}

function buildProject(): Project {
  const project = createProject({ title: 'Épisode d’été', width: 800, height: 600 });
  const sequence = project.sequences[0]!;
  sequence.duration = 3000;
  sequence.layers.push(createTextLayer(project.stage, { start: 0, end: 3000 }));
  project.sequences[0] = addMarker(sequence, 1000).sequence;
  return project;
}

interface FakeTrack extends EventTarget {
  kind: string;
  id: string;
  stopped: boolean;
  stop(): void;
  restrictTo?: (target: unknown) => Promise<void>;
  cropTo?: (target: unknown) => Promise<void>;
}

let trackIds = 0;
function fakeTrack(kind: string): FakeTrack {
  const track = new EventTarget() as FakeTrack;
  track.kind = kind;
  track.id = `${kind}-${++trackIds}`;
  track.stopped = false;
  track.stop = () => {
    track.stopped = true; // comme un vrai `stop()` : pas d'événement `ended`
  };
  return track;
}

class FakeMediaStream extends EventTarget {
  readonly tracks: FakeTrack[];
  constructor(tracks: FakeTrack[] = []) {
    super();
    this.tracks = [...tracks];
  }
  getTracks() {
    return [...this.tracks];
  }
  getAudioTracks() {
    return this.tracks.filter((t) => t.kind === 'audio');
  }
  getVideoTracks() {
    return this.tracks.filter((t) => t.kind === 'video');
  }
}

/** MediaRecorder factice : comme le vrai, `stop()` livre les données puis `stop` de façon asynchrone. */
class FakeRecorder extends EventTarget {
  static supported = new Set(['video/webm;codecs=vp8,opus', 'video/webm']);
  static isTypeSupported = (type: string) => FakeRecorder.supported.has(type);
  static instances: FakeRecorder[] = [];
  /** Simule l'encodeur qui ne signale jamais sa fin (piste sans image) : cause du bouton d'arrêt « sans effet ». */
  static silentStop = false;
  state: 'inactive' | 'recording' | 'paused' = 'inactive';
  readonly mimeType: string;
  timeslice: number | undefined;
  constructor(
    readonly stream: FakeMediaStream,
    readonly options: { mimeType?: string; videoBitsPerSecond?: number } = {},
  ) {
    super();
    this.mimeType = options.mimeType ?? '';
    FakeRecorder.instances.push(this);
  }
  start(timeslice?: number) {
    this.state = 'recording';
    this.timeslice = timeslice;
  }
  /** Un morceau livré en cours d'enregistrement (toutes les `timeslice` ms dans un vrai navigateur). */
  emitChunk(text = 'images') {
    this.dispatchEvent(Object.assign(new Event('dataavailable'), { data: new Blob([text], { type: this.mimeType }) }));
  }
  stop() {
    if (this.state === 'inactive') throw new Error('InvalidStateError');
    this.state = 'inactive';
    if (FakeRecorder.silentStop) return;
    queueMicrotask(() => {
      this.emitChunk();
      this.dispatchEvent(new Event('stop'));
    });
  }
}

const log: string[] = [];

class FakeAudioContext {
  static instances: FakeAudioContext[] = [];
  state = 'running';
  closed = false;
  readonly sources: FakeMediaStream[] = [];
  readonly output = fakeTrack('audio');
  constructor() {
    log.push('audiocontext');
    FakeAudioContext.instances.push(this);
  }
  createMediaStreamDestination() {
    return { stream: new FakeMediaStream([this.output]) };
  }
  createMediaStreamSource(stream: FakeMediaStream) {
    if (stream.getAudioTracks().length === 0) throw new Error('InvalidStateError');
    this.sources.push(stream);
    return { connect: () => undefined, disconnect: () => undefined };
  }
  resume() {
    return Promise.resolve();
  }
  close() {
    this.closed = true;
    return Promise.resolve();
  }
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

interface CaptureOptions {
  /** API de cadrage présentes. */
  restrict?: boolean;
  crop?: boolean;
  /** La piste cadrée produit-elle des images ? (défaut : oui) */
  frames?: boolean;
  /** Le spectateur ferme la fenêtre de partage. */
  refuse?: boolean;
  /** Le spectateur partage le son de l'onglet. */
  tabAudio?: boolean;
  /** Micro branché ; `refused` : le spectateur refuse l'accès. */
  microphone?: 'none' | 'granted' | 'refused';
  /** Web Audio disponible (mélange des sources). */
  webAudio?: boolean;
}

/** Installe `getDisplayMedia`, `getUserMedia`, `MediaRecorder`, `MediaStream`… factices (jsdom n'en a aucun). */
function installCapture(opts: CaptureOptions = {}) {
  const video = fakeTrack('video');
  const tab = fakeTrack('audio');
  const mic = fakeTrack('audio');
  const targets: string[] = [];
  if (opts.restrict) video.restrictTo = vi.fn(async (t: unknown) => void targets.push(t === null ? 'restrict:none' : `restrict:${String(t)}`));
  if (opts.crop) video.cropTo = vi.fn(async (t: unknown) => void targets.push(t === undefined ? 'crop:none' : `crop:${String(t)}`));
  const display = new FakeMediaStream(opts.tabAudio ? [video, tab] : [video]);
  const getDisplayMedia = vi.fn(async (_constraints: unknown) => {
    log.push('getDisplayMedia');
    if (opts.refuse) throw Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' });
    return display;
  });
  const micState = opts.microphone ?? 'none';
  const enumerateDevices = vi.fn(async () => (micState === 'none' ? [{ kind: 'videoinput' }] : [{ kind: 'audioinput' }]));
  const getUserMedia = vi.fn(async (_constraints: unknown) => {
    log.push('getUserMedia');
    if (micState === 'refused') throw Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' });
    return new FakeMediaStream([mic]);
  });
  Object.defineProperty(navigator, 'mediaDevices', { value: { getDisplayMedia, getUserMedia, enumerateDevices }, configurable: true });
  vi.stubGlobal('MediaRecorder', FakeRecorder);
  vi.stubGlobal('MediaStream', FakeMediaStream);
  if (opts.webAudio) vi.stubGlobal('AudioContext', FakeAudioContext);
  if (opts.restrict) vi.stubGlobal('RestrictionTarget', { fromElement: async (el: Element) => el.className });
  if (opts.crop) vi.stubGlobal('CropTarget', { fromElement: async (el: Element) => el.className });
  // Vérification des images (`probeFrames`) : une image arrive aussitôt, ou jamais.
  Object.defineProperty(HTMLVideoElement.prototype, 'requestVideoFrameCallback', {
    value: (cb: () => void) => (opts.frames === false ? undefined : queueMicrotask(cb), 1),
    configurable: true,
  });
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
  FakeRecorder.instances = [];
  FakeRecorder.silentStop = false;
  FakeAudioContext.instances = [];
  log.length = 0;

  const saved: { name: string; blob: Blob }[] = [];
  let lastBlob: Blob | null = null;
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: (b: Blob) => ((lastBlob = b), 'blob:x'), revokeObjectURL: () => undefined }));
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    saved.push({ name: this.download, blob: lastBlob! });
  });
  return { video, tab, mic, getDisplayMedia, getUserMedia, enumerateDevices, saved, targets };
}

function uninstallCapture() {
  delete (navigator as unknown as { mediaDevices?: unknown }).mediaDevices;
  delete (HTMLVideoElement.prototype as unknown as { requestVideoFrameCallback?: unknown }).requestVideoFrameCallback;
}

describe('outils d’enregistrement', () => {
  it('format : le premier accepté dans l’ordre (WebM puis MP4) ; aucun → choix du navigateur', () => {
    expect(pickRecordingMimeType((t) => t === 'video/webm' || t === 'video/mp4')).toBe('video/webm');
    expect(pickRecordingMimeType((t) => t.startsWith('video/mp4'))).toBe(RECORDING_MIME_TYPES.find((t) => t.startsWith('video/mp4')));
    expect(pickRecordingMimeType(() => false)).toBe('');
    expect(pickRecordingMimeType(undefined)).toBe('');
  });

  it('extension et nom de fichier parlant (titre sans accents, date et heure)', () => {
    expect(recordingExtension('video/mp4;codecs=avc1')).toBe('mp4');
    expect(recordingExtension('video/webm;codecs=vp9')).toBe('webm');
    expect(recordingExtension('')).toBe('webm');
    const name = recordingFileName('Épisode d’été !', 'video/webm', new Date(2026, 11, 9, 14, 5, 3));
    expect(name).toBe('episode-d-ete-video-2026-12-09-14h05m03.webm');
    expect(recordingFileName('', 'video/mp4', new Date(2026, 0, 1, 0, 0, 0))).toBe('turbomedia-video-2026-01-01-00h00m00.mp4');
  });

  it('durée affichée m:ss puis h:mm:ss ; sources de son en clair', () => {
    expect(formatRecordingTime(0)).toBe('0:00');
    expect(formatRecordingTime(65_400)).toBe('1:05');
    expect(formatRecordingTime(3_725_000)).toBe('1:02:05');
    expect(formatRecordingTime(-5)).toBe('0:00');
    expect(describeRecordingAudio({ tab: true, media: false, microphone: true })).toBe('image + son de l’onglet + micro');
    expect(describeRecordingAudio({ tab: false, media: true, microphone: false })).toBe('image + son du lecteur');
    expect(describeRecordingAudio({ tab: false, media: false, microphone: false })).toBe('image seule (sans son)');
  });

  it('pris en charge seulement si le navigateur sait filmer l’écran ET encoder', () => {
    expect(recordingSupported(window)).toBe(false); // jsdom : ni l'un ni l'autre
    expect(recordingSupported(null)).toBe(false);
  });

  describe('micro', () => {
    afterEach(() => {
      uninstallCapture();
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    });

    it('aucun micro branché : aucune demande d’autorisation', async () => {
      const capture = installCapture({ microphone: 'none' });
      expect(await openMicrophone(navigator.mediaDevices)).toBeNull();
      expect(capture.getUserMedia).not.toHaveBeenCalled();
    });

    it('micro branché : ouvert avec annulation d’écho ; refus → null, sans erreur', async () => {
      const capture = installCapture({ microphone: 'granted' });
      expect(await openMicrophone(navigator.mediaDevices)).not.toBeNull();
      expect(capture.getUserMedia.mock.calls[0]![0]).toMatchObject({ audio: { echoCancellation: true }, video: false });
      uninstallCapture();
      installCapture({ microphone: 'refused' });
      expect(await openMicrophone(navigator.mediaDevices)).toBeNull();
    });
  });

  describe('cadrage sur le lecteur', () => {
    afterEach(() => vi.unstubAllGlobals());
    const el = document.createElement('div');
    const yes = async () => true;
    const no = async () => false;

    it('Element Capture d’abord, s’il produit des images', async () => {
      const track = fakeTrack('video');
      track.restrictTo = vi.fn(async () => undefined);
      track.cropTo = vi.fn(async () => undefined);
      vi.stubGlobal('RestrictionTarget', { fromElement: async () => 'r' });
      vi.stubGlobal('CropTarget', { fromElement: async () => 'c' });
      expect(await frameTrack(window, track as unknown as MediaStreamTrack, el, yes)).toBe('element');
      expect(track.restrictTo).toHaveBeenCalledWith('r');
      expect(track.cropTo).not.toHaveBeenCalled();
    });

    it('élément inéligible (aucune image) : restriction levée, recadrage ; sans image non plus → surface entière', async () => {
      const track = fakeTrack('video');
      track.restrictTo = vi.fn(async () => undefined);
      track.cropTo = vi.fn(async () => undefined);
      vi.stubGlobal('RestrictionTarget', { fromElement: async () => 'r' });
      vi.stubGlobal('CropTarget', { fromElement: async () => 'c' });
      const probe = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
      expect(await frameTrack(window, track as unknown as MediaStreamTrack, el, probe)).toBe('region');
      expect(track.restrictTo).toHaveBeenLastCalledWith(null);
      expect(await frameTrack(window, track as unknown as MediaStreamTrack, el, no)).toBe('surface');
      expect(track.cropTo).toHaveBeenLastCalledWith(undefined);
    });

    it('refus (autre onglet choisi) : recadrage, puis surface entière', async () => {
      const track = fakeTrack('video');
      track.restrictTo = vi.fn(async () => Promise.reject(new Error('autre onglet')));
      track.cropTo = vi.fn(async () => undefined);
      vi.stubGlobal('RestrictionTarget', { fromElement: async () => 'r' });
      vi.stubGlobal('CropTarget', { fromElement: async () => 'c' });
      expect(await frameTrack(window, track as unknown as MediaStreamTrack, el, yes)).toBe('region');
      track.cropTo = vi.fn(async () => Promise.reject(new Error('fenêtre')));
      expect(await frameTrack(window, track as unknown as MediaStreamTrack, el, yes)).toBe('surface');
    });

    it('aucune API de cadrage (Firefox, Safari) : surface entière', async () => {
      expect(await frameTrack(window, fakeTrack('video') as unknown as MediaStreamTrack, el)).toBe('surface');
    });
  });
});

describe('TurboMediaPlayer — enregistrement vidéo', () => {
  let raf: ReturnType<typeof installFakeRaf>;
  beforeEach(() => {
    raf = installFakeRaf();
    document.body.innerHTML = '';
  });
  afterEach(() => {
    vi.useRealTimers();
    uninstallCapture();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function mountPlayer(options = {}, project = buildProject()) {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const player = new TurboMediaPlayer(container, project, { startOverlay: false, preload: false, ...options });
    return { container, player };
  }
  const recordButton = (c: HTMLElement, scope = '.tm-controls') => c.querySelector<HTMLButtonElement>(`${scope} button.tm-record`);
  const pressKey = (c: HTMLElement, key: string) => c.querySelector<HTMLElement>('.tm-player')!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  const recordedTracks = () => FakeRecorder.instances[0]!.stream.getTracks();

  it('navigateur sans capture d’écran (mobile) : pas de bouton, l’API ne fait rien', async () => {
    const { container, player } = mountPlayer();
    expect(recordButton(container)).toBeNull();
    expect(player.recordingAllowed).toBe(false);
    await player.startRecording();
    expect(player.recording).toBe(false);
  });

  it('filme sans toucher à la lecture, puis enregistre la vidéo sur l’appareil', async () => {
    const capture = installCapture({ restrict: true, crop: true });
    const { container, player } = mountPlayer();
    raf.advance(16);
    expect(player.state.playing).toBe(true);
    const button = recordButton(container)!;
    expect(button.textContent).toBe('⏺');
    const events: string[] = [];
    player.on('recordstart', () => events.push('recordstart'));
    player.on('recordend', () => events.push('recordend'));

    await player.startRecording();
    expect(player.recording).toBe(true);
    expect(player.state.playing).toBe(true); // la lecture continue
    expect(events).toEqual(['recordstart']);
    expect(capture.getDisplayMedia).toHaveBeenCalledOnce();
    expect(capture.getDisplayMedia.mock.calls[0]![0]).toMatchObject({ preferCurrentTab: true });
    // Seul le cadre de la scène (annotations comprises) est filmé, pas les contrôles ; il produit bien des images.
    expect(capture.targets).toEqual(['restrict:tm-viewport']);
    const recorder = FakeRecorder.instances[0]!;
    expect(recorder.mimeType).toBe('video/webm;codecs=vp8,opus');
    expect(recorder.state).toBe('recording');
    expect(button.textContent).toBe('⏹');
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(container.querySelector('.tm-player--recording')).not.toBeNull();
    raf.advance(12_000);
    expect(container.querySelector('.tm-rec-badge')).not.toBeNull();

    const name = await player.stopRecording();
    expect(name).toMatch(/^episode-d-ete-video-\d{4}-\d\d-\d\d-\d\dh\d\dm\d\d\.webm$/);
    expect(capture.saved.map((s) => s.name)).toEqual([name]);
    expect(capture.saved[0]!.blob.size).toBeGreaterThan(0);
    expect(capture.saved[0]!.blob.type).toBe('video/webm;codecs=vp8,opus');
    expect(capture.video.stopped).toBe(true); // le navigateur cesse de partager l'onglet
    expect(player.recording).toBe(false);
    expect(events).toEqual(['recordstart', 'recordend']);
    expect(button.textContent).toBe('⏺');
    expect(container.querySelector('.tm-rec-badge')).toBeNull();
    expect(container.querySelector('.tm-player--recording, .tm-player--capturing')).toBeNull();
    expect(container.querySelector('.tm-notice')?.textContent).toContain(name!);
  });

  it('BUG « l’arrêt n’a pas d’effet » : l’encodeur ne signale jamais sa fin → l’interface change aussitôt, la vidéo est enregistrée après le délai de secours', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    const capture = installCapture();
    const { container, player } = mountPlayer();
    await player.startRecording();
    FakeRecorder.instances[0]!.emitChunk('1re seconde');
    FakeRecorder.silentStop = true;

    recordButton(container)!.click(); // ⏹
    expect(player.recording).toBe(false); // effet immédiat du clic
    expect(recordButton(container)!.textContent).toBe('⏺');
    expect(container.querySelector('.tm-rec-badge')).toBeNull();
    expect(container.querySelector('.tm-notice')?.textContent).toBe('Finalisation de la vidéo…');
    recordButton(container)!.click(); // pendant la finalisation : ne relance pas d'enregistrement
    expect(capture.getDisplayMedia).toHaveBeenCalledOnce();
    expect(capture.saved).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(STOP_TIMEOUT_MS);
    expect(capture.saved).toHaveLength(1);
    expect(capture.saved[0]!.blob.size).toBe(new Blob(['1re seconde']).size); // morceaux reçus avant l'arrêt
    expect(capture.video.stopped).toBe(true);
    expect(container.querySelector('.tm-notice')?.textContent).toContain('Vidéo enregistrée');
  });

  it('erreur de l’encodeur pendant l’enregistrement : terminé proprement, morceaux reçus enregistrés', async () => {
    const capture = installCapture();
    const { player } = mountPlayer();
    await player.startRecording();
    const recorder = FakeRecorder.instances[0]!;
    recorder.emitChunk();
    recorder.state = 'inactive';
    recorder.dispatchEvent(new Event('error'));
    expect(player.recording).toBe(false);
    expect(capture.saved).toHaveLength(1);
  });

  it('bouton ⏺ des contrôles, pastille et touche R : démarrer puis arrêter', async () => {
    const capture = installCapture();
    const { container, player } = mountPlayer();
    recordButton(container)!.click();
    await flush();
    expect(player.recording).toBe(true);
    container.querySelector<HTMLButtonElement>('.tm-rec-badge')!.click(); // la pastille arrête
    await flush();
    expect(player.recording).toBe(false);
    expect(capture.saved).toHaveLength(1);
    expect(player.state.playing).toBe(true); // le clic sur la pastille ne fait pas avancer/pause

    pressKey(container, 'r');
    await flush();
    expect(player.recording).toBe(true);
    pressKey(container, 'R');
    await flush();
    expect(player.recording).toBe(false);
    expect(capture.saved).toHaveLength(2);
  });

  it('« Arrêter le partage » dans le navigateur termine l’enregistrement et enregistre le fichier', async () => {
    const capture = installCapture();
    const { player } = mountPlayer();
    await player.startRecording();
    capture.video.dispatchEvent(new Event('ended'));
    await flush();
    expect(player.recording).toBe(false);
    expect(capture.saved).toHaveLength(1);
  });

  it('refus du spectateur : rien d’enregistré, aucun message, on peut réessayer', async () => {
    installCapture({ refuse: true });
    const { container, player } = mountPlayer();
    await expect(player.startRecording()).rejects.toMatchObject({ name: 'NotAllowedError' });
    expect(player.recording).toBe(false);
    expect(container.querySelector('.tm-player--capturing')).toBeNull();
    recordButton(container)!.click();
    await flush();
    expect(container.querySelector('.tm-notice')).toBeNull();
    expect(recordButton(container)!.textContent).toBe('⏺');
  });

  it('un second clic pendant la fenêtre de partage ne la rouvre pas', async () => {
    const capture = installCapture();
    const { player } = mountPlayer();
    player.toggleRecording();
    player.toggleRecording();
    await flush();
    expect(capture.getDisplayMedia).toHaveBeenCalledOnce();
    expect(player.recording).toBe(true);
  });

  describe('son : onglet, médias du lecteur, micro', () => {
    it('son de l’onglet + micro mélangés en UNE piste ; contexte audio créé pendant le geste ; micro coupé à la fin', async () => {
      const capture = installCapture({ webAudio: true, tabAudio: true, microphone: 'granted' });
      const { container, player } = mountPlayer();
      await player.startRecording();
      expect(log).toEqual(['audiocontext', 'getDisplayMedia', 'getUserMedia']);
      const mixer = FakeAudioContext.instances[0]!;
      expect(mixer.sources.map((s) => s.getAudioTracks()[0])).toEqual([capture.tab, capture.mic]);
      expect(recordedTracks()).toEqual([capture.video, mixer.output]);
      expect(container.querySelector('.tm-rec-badge')!.textContent).toContain('🎙');
      expect(container.querySelector('.tm-notice')!.textContent).toContain('image + son de l’onglet + micro');
      await player.stopRecording();
      expect(capture.mic.stopped && capture.tab.stopped && capture.video.stopped).toBe(true);
      expect(mixer.closed).toBe(true);
    });

    it('onglet sans son partagé : capte le son des médias du lecteur, y compris ceux qui arrivent ensuite', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
      installCapture({ webAudio: true, microphone: 'none' });
      const { player } = mountPlayer();
      const media = (withAudio: boolean) => {
        const el = document.createElement('audio');
        const stream = new FakeMediaStream(withAudio ? [fakeTrack('audio')] : []);
        Object.assign(el, { captureStream: vi.fn(() => stream) });
        return { el, stream };
      };
      const first = media(true);
      const late = media(false); // pas encore chargé : sa piste audio apparaîtra plus tard
      const elements = [first.el, late.el];
      const renderer = (player as unknown as { renderer: { mediaElements: () => HTMLMediaElement[] } }).renderer;
      renderer.mediaElements = () => elements;
      await player.startRecording();
      const mixer = FakeAudioContext.instances[0]!;
      expect(mixer.sources).toEqual([first.stream]);
      late.stream.tracks.push(fakeTrack('audio'));
      late.stream.dispatchEvent(new Event('addtrack'));
      expect(mixer.sources).toEqual([first.stream, late.stream]);
      const next = media(true); // séquence suivante
      elements.push(next.el);
      await vi.advanceTimersByTimeAsync(1000);
      expect(mixer.sources).toEqual([first.stream, late.stream, next.stream]);
      await vi.advanceTimersByTimeAsync(1000);
      expect((first.el as unknown as { captureStream: () => unknown }).captureStream).toHaveBeenCalledOnce(); // chaque média n'est capté qu'une fois
      expect((player as unknown as { recorder: ScreenRecorder }).recorder.audio).toEqual({ tab: false, media: true, microphone: false });
    });

    it('micro refusé : on filme quand même, sans micro', async () => {
      const capture = installCapture({ webAudio: true, tabAudio: true, microphone: 'refused' });
      const { container, player } = mountPlayer();
      await player.startRecording();
      expect(player.recording).toBe(true);
      expect(FakeAudioContext.instances[0]!.sources.map((s) => s.getAudioTracks()[0])).toEqual([capture.tab]);
      expect(container.querySelector('.tm-rec-badge')!.textContent).not.toContain('🎙');
    });

    it('recordMicrophone: false (et data-record-microphone="false") : le micro n’est jamais demandé', async () => {
      const capture = installCapture({ webAudio: true, microphone: 'granted' });
      const { player } = mountPlayer({ recordMicrophone: false });
      await player.startRecording();
      expect(capture.enumerateDevices).not.toHaveBeenCalled();
      expect(capture.getUserMedia).not.toHaveBeenCalled();
      const el = document.createElement('div');
      el.dataset['recordMicrophone'] = 'false';
      expect(readDatasetOptions(el).recordMicrophone).toBe(false);
    });

    it('sans Web Audio : le son de l’onglet est enregistré tel quel', async () => {
      const capture = installCapture({ tabAudio: true, microphone: 'granted' });
      const { player } = mountPlayer();
      await player.startRecording();
      expect(recordedTracks()).toEqual([capture.video, capture.tab]);
      await player.stopRecording();
      expect(capture.mic.stopped).toBe(true);
    });
  });

  it('pendant l’annotation : bouton ⏺ dans la barre d’outils ; les annotations restent filmées (même cadre)', async () => {
    const capture = installCapture();
    const { container, player } = mountPlayer();
    player.startAnnotating();
    const toolbarButton = recordButton(container, '.tm-annotate-bar')!;
    expect(toolbarButton.textContent).toBe('⏺');
    toolbarButton.click();
    await flush();
    expect(player.recording).toBe(true);
    expect(player.annotating).toBe(true); // filmer ne ferme pas l'annotation
    expect(toolbarButton.textContent).toBe('⏹');
    expect(recordButton(container)!.textContent).toBe('⏹'); // les deux boutons suivent le même état
    expect(container.querySelector('.tm-viewport .tm-annotations')).not.toBeNull();
    toolbarButton.click();
    expect(toolbarButton.textContent).toBe('⏺');
    await flush();
    expect(player.recording).toBe(false);
    expect(capture.saved).toHaveLength(1);
  });

  it('ScreenRecorder : stop() livre la vidéo une fois ; cancel() n’en livre aucune', async () => {
    const capture = installCapture();
    const onStop = vi.fn();
    const target = document.createElement('div');
    const done = new ScreenRecorder(document, target, onStop, { microphone: false });
    await done.start();
    expect(FakeRecorder.instances[0]!.timeslice).toBe(1000);
    const result = await done.stop();
    expect(result?.mimeType).toBe('video/webm;codecs=vp8,opus');
    expect(result?.framing).toBe('surface');
    expect(onStop).toHaveBeenCalledOnce();
    expect(await done.stop()).toBeNull(); // déjà terminé

    const cancelled = vi.fn();
    const aborted = new ScreenRecorder(document, target, cancelled, { microphone: false });
    await aborted.start();
    aborted.cancel();
    await flush();
    expect(cancelled).not.toHaveBeenCalled();
    expect(aborted.active).toBe(false);
    expect(capture.video.stopped).toBe(true);
  });

  it('détruire le lecteur pendant l’enregistrement : partage coupé, aucun fichier', async () => {
    const capture = installCapture();
    const { container, player } = mountPlayer();
    await player.startRecording();
    player.destroy();
    await flush();
    expect(capture.video.stopped).toBe(true);
    expect(capture.saved).toHaveLength(0);
    expect(container.querySelector('.tm-rec-badge')).toBeNull();
  });

  describe('réglage du projet (éditeur)', () => {
    it('projet qui refuse : ni bouton (contrôles ni barre d’annotation), ni touche R, ni API — même avec recording: true', async () => {
      const capture = installCapture();
      const project = buildProject();
      project.recording = false;
      const { container, player } = mountPlayer({ recording: true }, project);
      expect(player.recordingAllowed).toBe(false);
      expect(recordButton(container)).toBeNull();
      pressKey(container, 'r');
      await player.startRecording();
      await flush();
      expect(capture.getDisplayMedia).not.toHaveBeenCalled();
      expect(player.recording).toBe(false);
      player.startAnnotating(); // les annotations, elles, restent permises
      expect(recordButton(container, '.tm-annotate-bar')).toBeNull();
    });

    it('projet qui autorise : la page peut masquer le bouton (recording: false, data-recording="false") ; l’API reste', async () => {
      installCapture();
      const { container, player } = mountPlayer({ recording: false });
      expect(recordButton(container)).toBeNull();
      pressKey(container, 'r');
      await flush();
      expect(player.recording).toBe(false);
      await player.startRecording();
      expect(player.recording).toBe(true);
      const el = document.createElement('div');
      el.dataset['recording'] = 'false';
      expect(readDatasetOptions(el).recording).toBe(false);
    });

    it('annotations refusées mais enregistrement permis : seul le bouton ⏺ apparaît', () => {
      installCapture();
      const project = buildProject();
      project.annotations = false;
      const { container } = mountPlayer({}, project);
      const labels = [...container.querySelectorAll('.tm-controls button')].map((b) => b.textContent);
      expect(labels).toContain('⏺');
      expect(labels).not.toContain('✎');
    });
  });
});
