import { DEFAULT_NOTE, semitoneRatio } from './notes';
import { PAD_COUNT, stepDuration, STEPS_PER_BAR, type Pad, type StepNote } from './pads';
import { SYNTHS } from './synths';

/** Note/durée utilisées pour l'aperçu immédiat d'un pad (hors séquenceur) : hauteur neutre, durée
 *  généreuse (une mesure) pour laisser n'importe quel son — y compris une basse tenue — sonner naturellement. */
const PREVIEW_CELL: StepNote = { note: DEFAULT_NOTE, duration: STEPS_PER_BAR };

function getAudioContextClass(): typeof AudioContext | undefined {
  return window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
}

const LOOKAHEAD_MS = 25;
/** Horizon de planification (s) : les événements sont posés sur l'horloge Web Audio bien avant
 *  d'être entendus, pour ne jamais dépendre de la précision du minuteur JS (qui dérive/gigote). */
const SCHEDULE_AHEAD = 0.1;

/**
 * Séquenceur pas-à-pas sans limite de longueur (le nombre de mesures est relu à chaque pas, pas
 * figé au démarrage — ajouter une mesure pendant la lecture est donc sans risque), planification
 * « lookahead » (la technique de référence pour une rythmique précise en Web Audio :
 * https://web.dev/articles/audio-scheduling — un minuteur approximatif détermine seulement QUAND
 * poser les prochains événements, mais leur horodatage exact est confié à l'horloge audio elle-même
 * via `AudioScheduledSourceNode.start(time)`).
 */
export class SamplerEngine {
  private ctx: AudioContext | null = null;
  private timerId: number | null = null;
  private nextStepTime = 0;
  private currentStep = 0;
  private readonly sampleBuffers = new Map<string, AudioBuffer>();

  onStep?: (step: number) => void;

  constructor(
    private getBpm: () => number,
    private getPads: () => Pad[],
  ) {}

  get running(): boolean {
    return this.timerId !== null;
  }

  /** Contexte audio partagé, exposé pour le slicer (`extractSlice` y a besoin de `createBuffer`). */
  get context(): BaseAudioContext {
    return this.ensureContext();
  }

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      const Ctx = getAudioContextClass();
      if (!Ctx) throw new Error('Web Audio indisponible dans ce navigateur');
      this.ctx = new Ctx();
    }
    return this.ctx;
  }

  /** Décode (une fois) l'échantillon d'un pad « sample » à partir de son URL résolue. */
  async loadSample(assetId: string, url: string): Promise<void> {
    if (this.sampleBuffers.has(assetId)) return;
    const ctx = this.ensureContext();
    const response = await fetch(url);
    const bytes = await response.arrayBuffer();
    this.sampleBuffers.set(assetId, await ctx.decodeAudioData(bytes));
  }

  /** Décode un fichier audio arbitraire, indépendamment des pads (pour le slicer). */
  async decode(bytes: ArrayBuffer): Promise<AudioBuffer> {
    return this.ensureContext().decodeAudioData(bytes);
  }

  /** Joue un passage précis d'un tampon déjà décodé (aperçu d'une section du slicer, hors pads). */
  previewRange(buffer: AudioBuffer, startSeconds: number, endSeconds: number, volume = 1): void {
    const ctx = this.ensureContext();
    void ctx.resume();
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const gain = ctx.createGain();
    gain.gain.value = volume;
    source.connect(gain);
    gain.connect(ctx.destination);
    source.start(ctx.currentTime, startSeconds, Math.max(0.01, endSeconds - startSeconds));
  }

  private triggerPad(pad: Pad, time: number, cell: StepNote): void {
    if (!pad.source) return;
    const ctx = this.ensureContext();
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(pad.volume, time);
    gain.connect(ctx.destination);
    const ratio = semitoneRatio(cell.note);
    const noteDuration = Math.max(0.02, cell.duration * stepDuration(this.getBpm()));
    if (pad.source.kind === 'synth') {
      SYNTHS[pad.source.synth](ctx, gain, time, ratio, noteDuration);
      // Garde-fou générique : si le son n'est pas déjà retombé naturellement à cet instant, on le
      // coupe — sans effet s'il s'est déjà tu plus tôt (la note ne peut jamais être allongée
      // au-delà de son enveloppe propre, seulement raccourcie).
      gain.gain.setTargetAtTime(0, time + noteDuration, 0.02);
      return;
    }
    const buffer = this.sampleBuffers.get(pad.source.assetId);
    if (!buffer) return;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = ratio;
    source.connect(gain);
    source.start(time);
    source.stop(time + noteDuration);
  }

  /** Joue un pad immédiatement (aperçu au clic, hors séquenceur), à une note/durée précise si fournie. */
  preview(pad: Pad, cell: StepNote = PREVIEW_CELL): void {
    const ctx = this.ensureContext();
    void ctx.resume();
    this.triggerPad(pad, ctx.currentTime, cell);
  }

  private readonly tick = (): void => {
    const ctx = this.ensureContext();
    while (this.nextStepTime < ctx.currentTime + SCHEDULE_AHEAD) {
      const pads = this.getPads();
      // Relu à chaque pas plutôt que figé au démarrage : une mesure ajoutée/retirée pendant la
      // lecture change la longueur de la boucle sans jamais indexer hors limites (modulo toujours
      // appliqué avec la longueur courante avant toute lecture de `steps`).
      const totalSteps = pads[0]?.steps.length ?? STEPS_PER_BAR;
      const step = this.currentStep % totalSteps;
      const time = this.nextStepTime;
      for (let p = 0; p < Math.min(PAD_COUNT, pads.length); p++) {
        const cell = pads[p]!.steps[step];
        if (cell) this.triggerPad(pads[p]!, time, cell);
      }
      const delay = Math.max(0, (time - ctx.currentTime) * 1000);
      setTimeout(() => this.onStep?.(step), delay);
      this.nextStepTime += stepDuration(this.getBpm());
      this.currentStep = (step + 1) % totalSteps;
    }
  };

  start(): void {
    if (this.running) return;
    const ctx = this.ensureContext();
    void ctx.resume();
    this.currentStep = 0;
    this.nextStepTime = ctx.currentTime + 0.05;
    this.tick();
    this.timerId = window.setInterval(this.tick, LOOKAHEAD_MS);
  }

  stop(): void {
    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
  }

  /** Tampons déjà décodés (réutilisés pour le rendu hors-ligne : pas de second décodage). */
  getSampleBuffers(): Map<string, AudioBuffer> {
    return this.sampleBuffers;
  }

  dispose(): void {
    this.stop();
    if (this.ctx) {
      void this.ctx.close().catch(() => undefined);
      this.ctx = null;
    }
  }
}
