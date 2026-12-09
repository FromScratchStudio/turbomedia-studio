// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addMarker, createProject, createTextLayer, type Project } from '@turbomedia/core';
import {
  formatRecordingTime,
  frameTrack,
  pickRecordingMimeType,
  readDatasetOptions,
  recordingExtension,
  recordingFileName,
  recordingSupported,
  RECORDING_MIME_TYPES,
  ScreenRecorder,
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
  stopped: boolean;
  stop(): void;
  restrictTo?: (target: unknown) => Promise<void>;
  cropTo?: (target: unknown) => Promise<void>;
}

function fakeTrack(kind: string): FakeTrack {
  const track = new EventTarget() as FakeTrack;
  track.kind = kind;
  track.stopped = false;
  track.stop = () => {
    track.stopped = true; // comme un vrai `stop()` : pas d'événement `ended`
  };
  return track;
}

/** MediaRecorder factice : comme le vrai, `stop()` livre les données puis `stop` de façon asynchrone. */
class FakeRecorder extends EventTarget {
  static supported = new Set(['video/webm;codecs=vp8,opus', 'video/webm']);
  static isTypeSupported = (type: string) => FakeRecorder.supported.has(type);
  static instances: FakeRecorder[] = [];
  state: 'inactive' | 'recording' | 'paused' = 'inactive';
  readonly mimeType: string;
  ondataavailable: unknown = null;
  timeslice: number | undefined;
  constructor(
    readonly stream: unknown,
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
  stop() {
    if (this.state === 'inactive') throw new Error('InvalidStateError');
    this.state = 'inactive';
    queueMicrotask(() => {
      const data = Object.assign(new Event('dataavailable'), { data: new Blob(['images'], { type: this.mimeType }) });
      this.dispatchEvent(data);
      this.dispatchEvent(new Event('stop'));
    });
  }
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/**
 * Installe un `getDisplayMedia`/`MediaRecorder` factices (jsdom n'en a pas). `restrict`/`crop` : API de cadrage
 * présentes ; `refuse` : le spectateur ferme la fenêtre de partage.
 */
function installCapture(opts: { restrict?: boolean; crop?: boolean; refuse?: boolean } = {}) {
  const video = fakeTrack('video');
  const audio = fakeTrack('audio');
  const targets: string[] = [];
  if (opts.restrict) video.restrictTo = vi.fn(async () => undefined);
  if (opts.crop) video.cropTo = vi.fn(async () => undefined);
  const stream = { getVideoTracks: () => [video], getTracks: () => [video, audio] };
  const getDisplayMedia = vi.fn(async (_constraints: unknown) => {
    if (opts.refuse) throw Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' });
    return stream;
  });
  Object.defineProperty(navigator, 'mediaDevices', { value: { getDisplayMedia }, configurable: true });
  const globals: Record<string, unknown> = {
    MediaRecorder: FakeRecorder,
    ...(opts.restrict ? { RestrictionTarget: { fromElement: async (el: Element) => (targets.push(`restrict:${el.className}`), 'restriction') } } : {}),
    ...(opts.crop ? { CropTarget: { fromElement: async (el: Element) => (targets.push(`crop:${el.className}`), 'crop') } } : {}),
  };
  for (const [key, value] of Object.entries(globals)) vi.stubGlobal(key, value);
  FakeRecorder.instances = [];

  const saved: { name: string; blob: Blob }[] = [];
  let lastBlob: Blob | null = null;
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: (b: Blob) => ((lastBlob = b), 'blob:x'), revokeObjectURL: () => undefined }));
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    saved.push({ name: this.download, blob: lastBlob! });
  });
  return { video, audio, getDisplayMedia, saved, targets };
}

function uninstallCapture() {
  delete (navigator as unknown as { mediaDevices?: unknown }).mediaDevices;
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

  it('durée affichée m:ss puis h:mm:ss', () => {
    expect(formatRecordingTime(0)).toBe('0:00');
    expect(formatRecordingTime(65_400)).toBe('1:05');
    expect(formatRecordingTime(3_725_000)).toBe('1:02:05');
    expect(formatRecordingTime(-5)).toBe('0:00');
  });

  it('pris en charge seulement si le navigateur sait filmer l’écran ET encoder', () => {
    expect(recordingSupported(window)).toBe(false); // jsdom : ni l'un ni l'autre
    expect(recordingSupported(null)).toBe(false);
  });

  describe('cadrage sur le lecteur', () => {
    afterEach(() => vi.unstubAllGlobals());
    const el = document.createElement('div');

    it('Element Capture d’abord', async () => {
      const track = fakeTrack('video');
      track.restrictTo = vi.fn(async () => undefined);
      track.cropTo = vi.fn(async () => undefined);
      vi.stubGlobal('RestrictionTarget', { fromElement: async () => 'r' });
      vi.stubGlobal('CropTarget', { fromElement: async () => 'c' });
      expect(await frameTrack(window, track as unknown as MediaStreamTrack, el)).toBe('element');
      expect(track.restrictTo).toHaveBeenCalledWith('r');
      expect(track.cropTo).not.toHaveBeenCalled();
    });

    it('sinon recadrage ; un refus (autre onglet choisi) retombe sur la surface entière', async () => {
      const track = fakeTrack('video');
      track.restrictTo = vi.fn(async () => Promise.reject(new Error('autre onglet')));
      track.cropTo = vi.fn(async () => undefined);
      vi.stubGlobal('RestrictionTarget', { fromElement: async () => 'r' });
      vi.stubGlobal('CropTarget', { fromElement: async () => 'c' });
      expect(await frameTrack(window, track as unknown as MediaStreamTrack, el)).toBe('region');
      track.cropTo = vi.fn(async () => Promise.reject(new Error('fenêtre')));
      expect(await frameTrack(window, track as unknown as MediaStreamTrack, el)).toBe('surface');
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
    expect(capture.getDisplayMedia.mock.calls[0]![0]).toMatchObject({ audio: true, preferCurrentTab: true });
    // Seul le cadre de la scène (annotations comprises) est filmé, pas les contrôles.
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
    expect(capture.video.stopped && capture.audio.stopped).toBe(true); // le navigateur cesse de partager l'onglet
    expect(player.recording).toBe(false);
    expect(events).toEqual(['recordstart', 'recordend']);
    expect(button.textContent).toBe('⏺');
    expect(container.querySelector('.tm-rec-badge')).toBeNull();
    expect(container.querySelector('.tm-player--recording')).toBeNull();
    expect(container.querySelector('.tm-notice')?.textContent).toContain(name!);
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
    await flush();
    expect(player.recording).toBe(false);
    expect(capture.saved).toHaveLength(1);
  });

  it('ScreenRecorder : stop() livre la vidéo une fois ; cancel() n’en livre aucune', async () => {
    const capture = installCapture();
    const onStop = vi.fn();
    const target = document.createElement('div');
    const done = new ScreenRecorder(document, target, onStop);
    await done.start();
    expect(FakeRecorder.instances[0]!.timeslice).toBe(1000);
    const result = await done.stop();
    expect(result?.mimeType).toBe('video/webm;codecs=vp8,opus');
    expect(result?.framing).toBe('surface');
    expect(onStop).toHaveBeenCalledOnce();
    expect(await done.stop()).toBeNull(); // déjà terminé

    const cancelled = vi.fn();
    const aborted = new ScreenRecorder(document, target, cancelled);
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
