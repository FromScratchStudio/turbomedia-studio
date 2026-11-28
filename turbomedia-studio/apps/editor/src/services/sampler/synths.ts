/**
 * Instruments synthétiques de base (sans fichier), déclenchés sur le graphe Web Audio fourni
 * (contexte temps réel pour l'écoute, `OfflineAudioContext` pour le rendu) — de quoi esquisser une
 * maquette de bande-son cinématographique complète (rythmique, basse, cordes, cuivres, bois,
 * guitare, piano, nappe) sans dépendre d'échantillons. Techniques classiques de synthèse :
 * enveloppes, bruit blanc filtré, bancs d'oscillateurs désaccordés (chorus) et vibrato pour les
 * instruments tenus, légère distorsion pour la guitare électrique.
 *
 * Chaque instrument reçoit un ratio de hauteur (1 = note de référence, voir `services/sampler/notes`)
 * et la durée de la note choisie pour ce pas ; les deux ne sont pertinents que pour certains
 * instruments — un violon ou une nappe tenus plus longtemps sonnent différemment, une grosse
 * caisse non.
 */
export const SYNTH_IDS = [
  'kick',
  'snare',
  'hihat-closed',
  'hihat-open',
  'clap',
  'bass',
  'piano',
  'electric-guitar',
  'violin',
  'saxophone',
  'flute',
  'trumpet',
  'pad',
] as const;
export type SynthId = (typeof SYNTH_IDS)[number];

export const SYNTH_LABELS: Record<SynthId, string> = {
  kick: 'Grosse caisse',
  snare: 'Caisse claire',
  'hihat-closed': 'Charley fermé',
  'hihat-open': 'Charley ouvert',
  clap: 'Clap',
  bass: 'Basse',
  piano: 'Piano',
  'electric-guitar': 'Guitare électrique',
  violin: 'Violon',
  saxophone: 'Saxophone',
  flute: 'Flûte',
  trumpet: 'Trompette',
  pad: 'Nappe cinématique',
};

/** Regroupement pour le sélecteur de pad : couvre une maquette cinématographique de bout en bout. */
export const SYNTH_CATEGORIES: [string, SynthId[]][] = [
  ['Percussions', ['kick', 'snare', 'hihat-closed', 'hihat-open', 'clap']],
  ['Basse', ['bass']],
  ['Cordes, cuivres & bois', ['violin', 'saxophone', 'flute', 'trumpet']],
  ['Guitare & piano', ['electric-guitar', 'piano']],
  ['Ambiance', ['pad']],
];

type Ctx = BaseAudioContext;
/** `(contexte, destination, instant, ratio de hauteur, durée de la note en secondes)`. */
export type SynthFn = (ctx: Ctx, dest: AudioNode, time: number, pitchRatio: number, durationSeconds: number) => void;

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

const distortionCurves = new WeakMap<Ctx, Float32Array>();

/** Courbe de saturation douce (tanh), mise en cache par contexte comme le bruit blanc. */
function distortionCurve(ctx: Ctx): Float32Array {
  let curve = distortionCurves.get(ctx);
  if (curve) return curve;
  curve = new Float32Array(256);
  for (let i = 0; i < curve.length; i++) {
    const x = (i / (curve.length - 1)) * 2 - 1;
    curve[i] = Math.tanh(x * 6);
  }
  distortionCurves.set(ctx, curve);
  return curve;
}

/**
 * Petit banc d'oscillateurs désaccordés (chorus), sommés dans un bus de sortie — la méthode usuelle
 * pour épaissir une onde simple en pupitre de cordes/cuivres/nappe. Vibrato optionnel : une seule
 * LFO modulant le détune de tous les oscillateurs du banc à la fois.
 */
function detunedOscBank(ctx: Ctx, type: OscillatorType, freq: number, detunesCents: number[], time: number, stopTime: number, vibrato?: { depthCents: number; rateHz: number }): GainNode {
  const bus = ctx.createGain();
  bus.gain.value = 1 / detunesCents.length;
  let lfoGain: GainNode | undefined;
  if (vibrato) {
    const lfo = ctx.createOscillator();
    lfo.frequency.value = vibrato.rateHz;
    lfoGain = ctx.createGain();
    lfoGain.gain.value = vibrato.depthCents;
    lfo.connect(lfoGain);
    lfo.start(time);
    lfo.stop(stopTime);
  }
  for (const cents of detunesCents) {
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.value = freq;
    osc.detune.value = cents;
    lfoGain?.connect(osc.detune);
    osc.connect(bus);
    osc.start(time);
    osc.stop(stopTime);
  }
  return bus;
}

/**
 * Enveloppe « note tenue » commune aux instruments mélodiques sustentés (basse, cordes, cuivres,
 * bois, nappe) : montée, palier au niveau plein jusque peu avant la fin de la durée demandée, puis
 * relâché — pour que la durée choisie se ressente vraiment, pas seulement comme un pas marqué/non
 * marqué. Renvoie l'instant d'arrêt à utiliser pour `oscillator.stop()`.
 */
function sustainEnvelope(gain: GainNode, time: number, durationSeconds: number, attack: number, releaseFraction: number, maxRelease: number, peak: number): number {
  const release = Math.min(maxRelease, durationSeconds * releaseFraction);
  const sustainEnd = Math.max(time + attack + 0.01, time + durationSeconds - release);
  gain.gain.setValueAtTime(0, time);
  gain.gain.linearRampToValueAtTime(peak, time + attack);
  gain.gain.setValueAtTime(peak, sustainEnd);
  gain.gain.exponentialRampToValueAtTime(0.001, sustainEnd + release);
  return sustainEnd + release;
}

const kick: SynthFn = (ctx, dest, time, ratio) => {
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(150 * ratio, time);
  osc.frequency.exponentialRampToValueAtTime(42 * ratio, time + 0.14);
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(1, time);
  gain.gain.exponentialRampToValueAtTime(0.001, time + 0.28);
  osc.connect(gain);
  gain.connect(dest);
  osc.start(time);
  osc.stop(time + 0.3);
};

const snare: SynthFn = (ctx, dest, time, ratio) => {
  playNoise(ctx, dest, time, 0.18, 'highpass', 1500, 0.9);
  const osc = ctx.createOscillator();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(180 * ratio, time);
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.5, time);
  gain.gain.exponentialRampToValueAtTime(0.001, time + 0.12);
  osc.connect(gain);
  gain.connect(dest);
  osc.start(time);
  osc.stop(time + 0.13);
};

/** Charley : la durée de la note fixe directement la longueur de la fermeture — fermé/ouvert ne
 *  sont plus que les mêmes sons avec une durée par défaut différente (voir `pads.ts`). */
const hihat: SynthFn = (ctx, dest, time, ratio, durationSeconds) => {
  playNoise(ctx, dest, time, Math.max(0.03, durationSeconds), 'highpass', 7500 * ratio, 0.5);
};

const clap: SynthFn = (ctx, dest, time, ratio) => {
  // Trois salves rapprochées, pour approcher le « splat » caractéristique d'un clap synthétique.
  for (const offset of [0, 0.012, 0.024]) playNoise(ctx, dest, time + offset, 0.12, 'bandpass', 1200 * ratio, 0.6);
};

/** Basse : note tenue au registre grave — reste au niveau plein jusqu'à peu avant la fin de la durée. */
const bass: SynthFn = (ctx, dest, time, ratio, durationSeconds) => {
  const freq = 55 * ratio; // La1 à la note de référence
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = 600 * ratio;
  const gain = ctx.createGain();
  gain.connect(dest);
  const stopTime = sustainEnvelope(gain, time, durationSeconds, 0.005, 0.3, 0.15, 0.8);
  const osc = ctx.createOscillator();
  osc.type = 'sawtooth';
  osc.frequency.value = freq;
  osc.connect(filter);
  filter.connect(gain);
  osc.start(time);
  osc.stop(stopTime + 0.02);
};

/** Piano : attaque percussive, décroissance exponentielle naturelle ; léger désaccord harmonique
 *  (cordes frappées) plutôt qu'une onde parfaitement harmonique. Durée ignorée (note frappée, pas tenue). */
const piano: SynthFn = (ctx, dest, time, ratio) => {
  const freq = 261.63 * ratio; // do4
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.9, time);
  gain.gain.exponentialRampToValueAtTime(0.001, time + 1.4);
  gain.connect(dest);
  const fundamental = ctx.createOscillator();
  fundamental.type = 'triangle';
  fundamental.frequency.value = freq;
  fundamental.connect(gain);
  const overtone = ctx.createOscillator();
  overtone.type = 'sine';
  overtone.frequency.value = freq * 2.01;
  const overtoneGain = ctx.createGain();
  overtoneGain.gain.value = 0.25;
  overtone.connect(overtoneGain);
  overtoneGain.connect(gain);
  fundamental.start(time);
  fundamental.stop(time + 1.45);
  overtone.start(time);
  overtone.stop(time + 1.45);
};

/** Guitare électrique : pincée, filtre qui s'assombrit en retombant, légère saturation. */
const electricGuitar: SynthFn = (ctx, dest, time, ratio) => {
  const freq = 220 * ratio; // La3, registre médium de guitare électrique
  const osc = ctx.createOscillator();
  osc.type = 'sawtooth';
  osc.frequency.value = freq;
  const shaper = ctx.createWaveShaper();
  shaper.curve = distortionCurve(ctx) as Float32Array<ArrayBuffer>;
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(2600, time);
  filter.frequency.exponentialRampToValueAtTime(500, time + 0.45);
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.5, time);
  gain.gain.exponentialRampToValueAtTime(0.001, time + 0.5);
  osc.connect(shaper);
  shaper.connect(filter);
  filter.connect(gain);
  gain.connect(dest);
  osc.start(time);
  osc.stop(time + 0.52);
};

/** Violon : pupitre de cordes (3 oscillateurs désaccordés), vibrato, attaque à l'archet (progressive). */
const violin: SynthFn = (ctx, dest, time, ratio, durationSeconds) => {
  const freq = 294 * ratio; // Ré4, registre typique de violon pour une maquette
  const gain = ctx.createGain();
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = 3200;
  gain.connect(dest);
  const stopTime = sustainEnvelope(gain, time, durationSeconds, 0.09, 0.3, 0.18, 0.7);
  const bus = detunedOscBank(ctx, 'sawtooth', freq, [-6, 0, 6], time, stopTime, { depthCents: 7, rateHz: 5.5 });
  bus.connect(filter);
  filter.connect(gain);
};

/** Saxophone : anche (carré/dent de scie filtrés en passe-bande), vibrato plus discret que le violon. */
const saxophone: SynthFn = (ctx, dest, time, ratio, durationSeconds) => {
  const freq = 233 * ratio; // Si b3, registre typique sax ténor
  const gain = ctx.createGain();
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = freq * 2.2;
  filter.Q.value = 3;
  gain.connect(dest);
  const stopTime = sustainEnvelope(gain, time, durationSeconds, 0.05, 0.3, 0.15, 0.6);
  const bus = detunedOscBank(ctx, 'sawtooth', freq, [0, 4], time, stopTime, { depthCents: 5, rateHz: 5 });
  bus.connect(filter);
  filter.connect(gain);
};

/** Flûte : ton pur (sinusoïde) avec un soupçon de bruit de souffle filtré, attaque douce. */
const flute: SynthFn = (ctx, dest, time, ratio, durationSeconds) => {
  const freq = 587 * ratio; // Ré5, registre typique de flûte
  const gain = ctx.createGain();
  gain.connect(dest);
  const stopTime = sustainEnvelope(gain, time, durationSeconds, 0.06, 0.3, 0.12, 0.55);
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.value = freq;
  osc.connect(gain);
  osc.start(time);
  osc.stop(stopTime + 0.02);
  const noise = ctx.createBufferSource();
  noise.buffer = noiseBuffer(ctx);
  const noiseFilter = ctx.createBiquadFilter();
  noiseFilter.type = 'bandpass';
  noiseFilter.frequency.value = freq * 2;
  const noiseGain = ctx.createGain();
  noiseGain.gain.value = 0.04;
  noise.connect(noiseFilter);
  noiseFilter.connect(noiseGain);
  noiseGain.connect(gain);
  noise.start(time);
  noise.stop(stopTime + 0.02);
};

/** Trompette : cuivre brillant (passe-bande sur une dent de scie), attaque nette et percutante. */
const trumpet: SynthFn = (ctx, dest, time, ratio, durationSeconds) => {
  const freq = 233 * ratio; // Si b3, cuivre médium
  const gain = ctx.createGain();
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = freq * 3;
  filter.Q.value = 2;
  gain.connect(dest);
  const stopTime = sustainEnvelope(gain, time, durationSeconds, 0.02, 0.3, 0.1, 0.65);
  const osc = ctx.createOscillator();
  osc.type = 'sawtooth';
  osc.frequency.value = freq;
  osc.connect(filter);
  filter.connect(gain);
  osc.start(time);
  osc.stop(stopTime + 0.02);
};

/** Nappe cinématique : pupitre large (5 oscillateurs désaccordés), montée et relâché lents — le
 *  classique « swell » d'ambiance de bande-annonce/score. */
const pad: SynthFn = (ctx, dest, time, ratio, durationSeconds) => {
  const freq = 220 * ratio; // La3, registre de nappe
  const gain = ctx.createGain();
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = 2000;
  gain.connect(dest);
  const attack = Math.max(0.3, Math.min(0.5, durationSeconds * 0.3));
  const stopTime = sustainEnvelope(gain, time, durationSeconds, attack, 0.4, 0.6, 0.5);
  const bus = detunedOscBank(ctx, 'sawtooth', freq, [-8, -3, 0, 3, 8], time, stopTime, { depthCents: 4, rateHz: 3.5 });
  bus.connect(filter);
  filter.connect(gain);
};

export const SYNTHS: Record<SynthId, SynthFn> = {
  kick,
  snare,
  'hihat-closed': hihat,
  'hihat-open': hihat,
  clap,
  bass,
  piano,
  'electric-guitar': electricGuitar,
  violin,
  saxophone,
  flute,
  trumpet,
  pad,
};
