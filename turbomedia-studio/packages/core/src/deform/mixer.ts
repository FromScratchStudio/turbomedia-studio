import type { AnimationClip, DeformChannel, LayerDeform } from '../types';
import { clipLocalTime, sampleClip } from './channels';

/** Un clip en cours de lecture, avec son poids dans le mélange (0 → 1 en fondu d'entrée, → 0 en fondu de sortie). */
interface Playback {
  clip: AnimationClip;
  elapsed: number;
  weight: number;
  /** Variation du poids par ms (positive : entrée ; négative : sortie). */
  rate: number;
  ended: boolean;
}

export interface PlayClipOptions {
  /** Durée du fondu (ms) ; défaut : `blendIn` du clip. 0 = changement immédiat. */
  transition?: number;
}

/** Événement de fin d'un clip non bouclé (pour les déclencheurs de l'étape 6). */
export interface ClipEndEvent {
  clipId: string;
}

/**
 * Lecteur de clips d'un calque : temps propre de chaque clip (indépendant de la timeline de la séquence),
 * vitesse, pause, et fondus enchaînés. Le mélange se fait canal par canal, du plus ancien clip au plus
 * récent : valeur = mélange(valeur de la timeline, clip A, poids A), puis avec le clip B… Un canal qu'un
 * clip n'anime pas garde la valeur de la timeline. Sans DOM : c'est le lecteur qui fait avancer le temps.
 *
 * Un clip non bouclé qui se termine garde sa dernière image, puis cède la place au clip de fond
 * (`fallback`, typiquement la boucle de repos) ou, à défaut, rend la main à la timeline, en fondu.
 */
export class ClipMixer {
  private playbacks: Playback[] = [];
  private paused = false;
  private speed = 1;
  /** Incrémenté à chaque changement de l'état mélangé : le rendu ne recalcule que si la version a changé. */
  version = 0;

  constructor(private fallback?: () => AnimationClip | undefined) {}

  /** Clip le plus récent (celui qui « joue »), s'il y en a un. */
  get current(): AnimationClip | undefined {
    const last = this.playbacks.at(-1);
    return last && last.rate >= 0 ? last.clip : undefined;
  }

  get isPaused(): boolean {
    return this.paused;
  }

  /** Le mélange évolue encore dans le temps (il faut des images) : un clip joue, ou un fondu est en cours. */
  get active(): boolean {
    return !this.paused && this.playbacks.some((p) => !p.ended || p.rate !== 0);
  }

  play(clip: AnimationClip, options: PlayClipOptions = {}): void {
    const transition = Math.max(0, options.transition ?? clip.blendIn);
    if (transition === 0) this.playbacks = [];
    // Les clips en cours restent tels quels, le nouveau entre PAR-DESSUS eux (fondu enchaîné exact, sans
    // repasser par la timeline) ; ils disparaissent quand il est entièrement entré.
    for (const p of this.playbacks) p.rate = 0;
    this.playbacks.push({ clip, elapsed: 0, weight: transition === 0 ? 1 : 0, rate: transition === 0 ? 0 : 1 / transition, ended: false });
    this.paused = false;
    this.version++;
  }

  /** Arrête les clips en rendant la main à la timeline (fondu de `transition` ms, défaut : celui du clip courant). */
  stop(options: PlayClipOptions = {}): void {
    const transition = Math.max(0, options.transition ?? this.current?.blendIn ?? 0);
    if (transition === 0) this.playbacks = [];
    else for (const p of this.playbacks) p.rate = -1 / transition;
    this.version++;
  }

  pause(): void {
    this.paused = true;
  }

  resume(): void {
    this.paused = false;
  }

  /** Multiplicateur de vitesse (s'ajoute à la vitesse propre de chaque clip). */
  setSpeed(speed: number): void {
    this.speed = Math.max(0, speed);
  }

  /** Avance le temps de `dt` ms (réelles). Renvoie les clips terminés pendant ce pas. */
  advance(dt: number): ClipEndEvent[] {
    if (this.paused || dt <= 0 || this.playbacks.length === 0) return [];
    const ended: ClipEndEvent[] = [];
    for (const p of this.playbacks) {
      p.elapsed += dt * p.clip.speed * this.speed;
      if (p.rate !== 0) {
        p.weight = Math.min(1, Math.max(0, p.weight + p.rate * dt));
        if (p.weight === 1 && p.rate > 0) p.rate = 0;
      }
      if (!p.clip.loop && !p.ended && p.elapsed >= p.clip.duration) {
        p.ended = true;
        if (p.rate >= 0) ended.push({ clipId: p.clip.id });
      }
    }
    // Les clips entièrement sortis disparaissent ; un clip entièrement entré efface ceux d'avant lui.
    this.playbacks = this.playbacks.filter((p) => !(p.rate < 0 && p.weight === 0));
    let full = -1;
    for (let i = this.playbacks.length - 1; i >= 0 && full < 0; i--) if (this.playbacks[i]!.weight === 1 && this.playbacks[i]!.rate === 0) full = i;
    if (full > 0) this.playbacks = this.playbacks.slice(full);
    // Fin d'un clip non bouclé : place au clip de fond, ou retour à la timeline.
    const last = this.playbacks.at(-1);
    if (last && last.ended && last.rate >= 0) {
      const next = this.fallback?.();
      if (next && next.id !== last.clip.id) this.play(next);
      else if (!next) this.stop();
    }
    this.version++;
    return ended;
  }

  /** Valeurs mélangées des canaux animés par les clips ; `base(canal)` = valeur de la timeline. */
  values(deform: LayerDeform, base: (channel: DeformChannel) => number): Map<DeformChannel, number> {
    const out = new Map<DeformChannel, number>();
    for (const p of this.playbacks) {
      if (p.weight <= 0) continue;
      for (const [channel, v] of sampleClip(p.clip, clipLocalTime(p.clip, p.elapsed), deform)) {
        const from = out.get(channel) ?? base(channel);
        out.set(channel, from + (v - from) * p.weight);
      }
    }
    return out;
  }
}
