import type { AudioEffects } from '@turbomedia/core';

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const clampPan = (v: number) => Math.min(1, Math.max(-1, v));

/**
 * Chaîne d'effets Web Audio d'un calque audio/vidéo, indépendante des autres pistes :
 * EQ 3 bandes → filtre passe-haut/bas → compresseur → réverbération (mix sec/mouillé) → pan → volume.
 * Un seul `AudioContext` est partagé par toutes les pistes (voir `SceneRenderer`).
 */
export class LayerAudioChain {
  private readonly source: MediaElementAudioSourceNode;
  private readonly low: BiquadFilterNode;
  private readonly mid: BiquadFilterNode;
  private readonly high: BiquadFilterNode;
  private readonly filter: BiquadFilterNode;
  private readonly compressor: DynamicsCompressorNode;
  private readonly dryGain: GainNode;
  private readonly wetGain: GainNode;
  private readonly convolver: ConvolverNode;
  private readonly pan: StereoPannerNode;
  private readonly gain: GainNode;
  private reverbDecay = -1;
  private lastVolume = 1;

  constructor(
    private readonly context: AudioContext,
    media: HTMLMediaElement,
  ) {
    this.source = context.createMediaElementSource(media);
    this.low = context.createBiquadFilter();
    this.low.type = 'lowshelf';
    this.low.frequency.value = 320;
    this.mid = context.createBiquadFilter();
    this.mid.type = 'peaking';
    this.mid.frequency.value = 1000;
    this.mid.Q.value = 0.8;
    this.high = context.createBiquadFilter();
    this.high.type = 'highshelf';
    this.high.frequency.value = 3200;
    this.filter = context.createBiquadFilter();
    this.compressor = context.createDynamicsCompressor();
    this.dryGain = context.createGain();
    this.wetGain = context.createGain();
    this.wetGain.gain.value = 0;
    this.convolver = context.createConvolver();
    this.pan = context.createStereoPanner();
    this.gain = context.createGain();

    this.source.connect(this.low);
    this.low.connect(this.mid);
    this.mid.connect(this.high);
    this.high.connect(this.filter);
    this.filter.connect(this.compressor);
    this.compressor.connect(this.dryGain);
    this.compressor.connect(this.convolver);
    this.convolver.connect(this.wetGain);
    this.dryGain.connect(this.pan);
    this.wetGain.connect(this.pan);
    this.pan.connect(this.gain);
    this.gain.connect(context.destination);
  }

  /** Applique les réglages courants (effets, volume/pan animés, mixeur). Sans effet audible si rien n'a changé. */
  update(effects: AudioEffects, volume: number, pan: number, muted: boolean): void {
    this.low.gain.value = effects.eq.low;
    this.mid.gain.value = effects.eq.mid;
    this.high.gain.value = effects.eq.high;

    if (effects.filter.type === 'none') {
      this.filter.type = 'allpass';
      this.filter.frequency.value = 20_000;
      this.filter.Q.value = 0;
    } else {
      this.filter.type = effects.filter.type;
      this.filter.frequency.value = effects.filter.frequency;
      this.filter.Q.value = effects.filter.resonance;
    }

    if (effects.compressor.enabled) {
      this.compressor.threshold.value = effects.compressor.threshold;
      this.compressor.ratio.value = effects.compressor.ratio;
      this.compressor.attack.value = effects.compressor.attack;
      this.compressor.release.value = effects.compressor.release;
    } else {
      this.compressor.threshold.value = 0;
      this.compressor.ratio.value = 1;
      this.compressor.attack.value = 0.003;
      this.compressor.release.value = 0.25;
    }

    const mix = clamp01(effects.reverb.mix);
    this.dryGain.gain.value = 1 - mix;
    this.wetGain.gain.value = mix;
    if (mix > 0 && this.reverbDecay !== effects.reverb.decay) {
      this.convolver.buffer = createImpulseResponse(this.context, effects.reverb.decay);
      this.reverbDecay = effects.reverb.decay;
    }

    this.pan.pan.value = clampPan(pan);
    this.lastVolume = clamp01(volume);
    this.gain.gain.value = muted ? 0 : this.lastVolume;
  }

  /** Mise en sourdine immédiate (mixeur global), sans attendre le prochain `update`. */
  setMuted(muted: boolean): void {
    this.gain.gain.value = muted ? 0 : this.lastVolume;
  }

  dispose(): void {
    for (const node of [this.source, this.low, this.mid, this.high, this.filter, this.compressor, this.dryGain, this.wetGain, this.convolver, this.pan, this.gain]) {
      node.disconnect();
    }
  }
}

/** Réverbération algorithmique : bruit blanc en décroissance exponentielle, pas de banque d'IR à charger. */
function createImpulseResponse(context: AudioContext, decaySeconds: number): AudioBuffer {
  const duration = Math.min(8, Math.max(0.1, decaySeconds));
  const length = Math.max(1, Math.floor(context.sampleRate * duration));
  const impulse = context.createBuffer(2, length, context.sampleRate);
  for (let channel = 0; channel < impulse.numberOfChannels; channel++) {
    const data = impulse.getChannelData(channel);
    for (let i = 0; i < length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / length) ** 2.5;
  }
  return impulse;
}
