import { semitoneRatio } from './notes';
import { PAD_COUNT, STEPS_PER_BAR, stepDuration, type Pad } from './pads';
import { SYNTHS } from './synths';

const TAIL_SECONDS = 1; // laisse sonner la réverbération/décroissance de la dernière note

/**
 * Rend `repeats` répétitions du motif complet (quelle que soit sa longueur — aucune limite de
 * mesures) dans un `OfflineAudioContext` (rendu hors-temps-réel, la méthode standard pour
 * « bounce » un graphe Web Audio sans dépendre d'une capture en direct). Respecte la note/octave
 * et la durée propres à chaque pas, exactement comme la lecture en direct (`SamplerEngine`).
 * `sampleBuffers` : échantillons déjà décodés (par id d'asset) pour les pads de type « sample ».
 */
export async function renderPattern(pads: Pad[], bpm: number, repeats: number, sampleBuffers: Map<string, AudioBuffer>): Promise<AudioBuffer> {
  const step = stepDuration(bpm);
  const patternSteps = pads[0]?.steps.length ?? STEPS_PER_BAR;
  const totalSteps = patternSteps * Math.max(1, Math.round(repeats));
  const sampleRate = 44_100;
  const length = Math.ceil((totalSteps * step + TAIL_SECONDS) * sampleRate);
  const ctx = new OfflineAudioContext(2, length, sampleRate);

  for (let i = 0; i < totalSteps; i++) {
    const stepIndex = i % patternSteps;
    const time = i * step;
    for (let p = 0; p < Math.min(PAD_COUNT, pads.length); p++) {
      const pad = pads[p]!;
      const cell = pad.steps[stepIndex];
      if (!cell || !pad.source) continue;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(pad.volume, time);
      gain.connect(ctx.destination);
      const ratio = semitoneRatio(cell.note);
      const noteDuration = Math.max(0.02, cell.duration * step);
      if (pad.source.kind === 'synth') {
        SYNTHS[pad.source.synth](ctx, gain, time, ratio, noteDuration);
        gain.gain.setTargetAtTime(0, time + noteDuration, 0.02);
      } else {
        const buffer = sampleBuffers.get(pad.source.assetId);
        if (!buffer) continue;
        const source = ctx.createBufferSource();
        source.buffer = buffer;
        source.playbackRate.value = ratio;
        source.connect(gain);
        source.start(time);
        source.stop(time + noteDuration);
      }
    }
  }

  return ctx.startRendering();
}
