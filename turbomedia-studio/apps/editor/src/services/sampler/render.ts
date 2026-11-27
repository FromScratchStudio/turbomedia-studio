import { PAD_COUNT, STEP_COUNT, stepDuration, type Pad } from './pads';
import { SYNTHS } from './synths';

const TAIL_SECONDS = 1; // laisse sonner la réverbération/décroissance de la dernière note

/**
 * Rend `bars` répétitions du motif dans un `OfflineAudioContext` (rendu hors-temps-réel, la
 * méthode standard pour « bounce » un graphe Web Audio sans dépendre d'une capture en direct).
 * `sampleBuffers` : échantillons déjà décodés (par id d'asset) pour les pads de type « sample ».
 */
export async function renderPattern(pads: Pad[], bpm: number, bars: number, sampleBuffers: Map<string, AudioBuffer>): Promise<AudioBuffer> {
  const step = stepDuration(bpm);
  const totalSteps = STEP_COUNT * Math.max(1, bars);
  const sampleRate = 44_100;
  const length = Math.ceil((totalSteps * step + TAIL_SECONDS) * sampleRate);
  const ctx = new OfflineAudioContext(2, length, sampleRate);

  for (let i = 0; i < totalSteps; i++) {
    const stepIndex = i % STEP_COUNT;
    const time = i * step;
    for (let p = 0; p < Math.min(PAD_COUNT, pads.length); p++) {
      const pad = pads[p]!;
      if (!pad.steps[stepIndex] || !pad.source) continue;
      const gain = ctx.createGain();
      gain.gain.value = pad.volume;
      gain.connect(ctx.destination);
      if (pad.source.kind === 'synth') {
        SYNTHS[pad.source.synth](ctx, gain, time);
      } else {
        const buffer = sampleBuffers.get(pad.source.assetId);
        if (!buffer) continue;
        const source = ctx.createBufferSource();
        source.buffer = buffer;
        source.connect(gain);
        source.start(time);
      }
    }
  }

  return ctx.startRendering();
}
