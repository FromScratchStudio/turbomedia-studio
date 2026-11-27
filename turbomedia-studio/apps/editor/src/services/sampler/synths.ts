/**
 * Instruments synthétiques de base (sans fichier), déclenchés sur le graphe Web Audio fourni
 * (contexte temps réel pour l'écoute, `OfflineAudioContext` pour le rendu). Techniques classiques
 * de synthèse de percussions : enveloppes exponentielles et bruit blanc filtré.
 */
export const SYNTH_IDS = ['kick', 'snare', 'hihat-closed', 'hihat-open', 'clap', 'bass'] as const;
export type SynthId = (typeof SYNTH_IDS)[number];

export const SYNTH_LABELS: Record<SynthId, string> = {
  kick: 'Grosse caisse',
  snare: 'Caisse claire',
  'hihat-closed': 'Charley fermé',
  'hihat-open': 'Charley ouvert',
  clap: 'Clap',
  bass: 'Basse',
};

type Ctx = BaseAudioContext;

const noiseBuffers = new WeakMap<Ctx, AudioBuffer>();

/** Bruit blanc d'1 s, mis en cache par contexte (un `AudioBuffer` n'est valide que pour le contexte qui l'a créé). */
function noiseBuffer(ctx: Ctx): AudioBuffer {
  let buffer = noiseBuffers.get(ctx);
  if (buffer) return buffer;
  buffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  noiseBuffers.set(ctx, buffer);
  return buffer;
}

function playNoise(ctx: Ctx, dest: AudioNode, time: number, duration: number, filterType: BiquadFilterType, frequency: number, gainPeak: number): void {
  const source = ctx.createBufferSource();
  source.buffer = noiseBuffer(ctx);
  const filter = ctx.createBiquadFilter();
  filter.type = filterType;
  filter.frequency.value = frequency;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0, time);
  gain.gain.linearRampToValueAtTime(gainPeak, time + 0.002);
  gain.gain.exponentialRampToValueAtTime(0.0001, time + duration);
  source.connect(filter);
  filter.connect(gain);
  gain.connect(dest);
  source.start(time);
  source.stop(time + duration + 0.02);
}

function kick(ctx: Ctx, dest: AudioNode, time: number): void {
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(150, time);
  osc.frequency.exponentialRampToValueAtTime(42, time + 0.14);
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(1, time);
  gain.gain.exponentialRampToValueAtTime(0.001, time + 0.28);
  osc.connect(gain);
  gain.connect(dest);
  osc.start(time);
  osc.stop(time + 0.3);
}

function snare(ctx: Ctx, dest: AudioNode, time: number): void {
  playNoise(ctx, dest, time, 0.18, 'highpass', 1500, 0.9);
  const osc = ctx.createOscillator();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(180, time);
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.5, time);
  gain.gain.exponentialRampToValueAtTime(0.001, time + 0.12);
  osc.connect(gain);
  gain.connect(dest);
  osc.start(time);
  osc.stop(time + 0.13);
}

function hihat(ctx: Ctx, dest: AudioNode, time: number, duration: number): void {
  playNoise(ctx, dest, time, duration, 'highpass', 7500, 0.5);
}

function clap(ctx: Ctx, dest: AudioNode, time: number): void {
  // Trois salves rapprochées, pour approcher le « splat » caractéristique d'un clap synthétique.
  for (const offset of [0, 0.012, 0.024]) playNoise(ctx, dest, time + offset, 0.12, 'bandpass', 1200, 0.6);
}

function bass(ctx: Ctx, dest: AudioNode, time: number): void {
  const osc = ctx.createOscillator();
  osc.type = 'sawtooth';
  osc.frequency.value = 55; // La1
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = 600;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.8, time);
  gain.gain.exponentialRampToValueAtTime(0.001, time + 0.35);
  osc.connect(filter);
  filter.connect(gain);
  gain.connect(dest);
  osc.start(time);
  osc.stop(time + 0.36);
}

export const SYNTHS: Record<SynthId, (ctx: Ctx, dest: AudioNode, time: number) => void> = {
  kick,
  snare,
  'hihat-closed': (ctx, dest, time) => hihat(ctx, dest, time, 0.05),
  'hihat-open': (ctx, dest, time) => hihat(ctx, dest, time, 0.3),
  clap,
  bass,
};
