import { PAD_COUNT, stepDuration, STEP_COUNT, type Pad } from './pads';
import { SYNTHS } from './synths';

const LOOKAHEAD_MS = 25;
/** Horizon de planification (s) : les événements sont posés sur l'horloge Web Audio bien avant
 *  d'être entendus, pour ne jamais dépendre de la précision du minuteur JS (qui dérive/gigote). */
const SCHEDULE_AHEAD = 0.1;

/**
 * Séquenceur à 16 pas, planification « lookahead » (la technique de référence pour une rythmique
 * précise en Web Audio : https://web.dev/articles/audio-scheduling — un minuteur approximatif
 * détermine seulement QUAND poser les prochains événements, mais leur horodatage exact est confié
 * à l'horloge audio elle-même via `AudioScheduledSourceNode.start(time)`).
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

  private ensureContext(): AudioContext {
    if (!this.ctx) this.ctx = new AudioContext();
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

  private triggerPad(pad: Pad, time: number): void {
    if (!pad.source) return;
    const ctx = this.ensureContext();
    const gain = ctx.createGain();
    gain.gain.value = pad.volume;
    gain.connect(ctx.destination);
    if (pad.source.kind === 'synth') {
      SYNTHS[pad.source.synth](ctx, gain, time);
      return;
    }
    const buffer = this.sampleBuffers.get(pad.source.assetId);
    if (!buffer) return;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(gain);
    source.start(time);
  }

  /** Joue un pad immédiatement (aperçu au clic, hors séquenceur). */
  preview(pad: Pad): void {
    const ctx = this.ensureContext();
    void ctx.resume();
    this.triggerPad(pad, ctx.currentTime);
  }

  private readonly tick = (): void => {
    const ctx = this.ensureContext();
    while (this.nextStepTime < ctx.currentTime + SCHEDULE_AHEAD) {
      const step = this.currentStep;
      const time = this.nextStepTime;
      const pads = this.getPads();
      for (let p = 0; p < Math.min(PAD_COUNT, pads.length); p++) {
        if (pads[p]!.steps[step]) this.triggerPad(pads[p]!, time);
      }
      const delay = Math.max(0, (time - ctx.currentTime) * 1000);
      setTimeout(() => this.onStep?.(step), delay);
      this.nextStepTime += stepDuration(this.getBpm());
      this.currentStep = (this.currentStep + 1) % STEP_COUNT;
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
