import { createId } from '@turbomedia/core';
import { SYNTH_LABELS, type SynthId } from './synths';

export const PAD_COUNT = 16;
/** Subdivision d'une mesure à 4/4 en doubles-croches — longueur d'une mesure dans le séquenceur. */
export const STEPS_PER_BAR = 16;

export type PadSource = { kind: 'synth'; synth: SynthId } | { kind: 'sample'; assetId: string };

export interface Pad {
  id: string;
  name: string;
  source: PadSource | null;
  /** 0–1. */
  volume: number;
  /** Longueur = nombre de mesures × `STEPS_PER_BAR`, identique pour tous les pads — voir `addBar`/`removeBar`. */
  steps: boolean[];
}

const DEFAULT_KIT: (SynthId | null)[] = [
  'kick',
  'snare',
  'hihat-closed',
  'hihat-open',
  'clap',
  'bass',
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
];

function padName(synth: SynthId | null, index: number): string {
  return synth ? SYNTH_LABELS[synth] : `Pad ${index + 1}`;
}

/** 16 pads, une mesure (16 pas) : les 6 premiers préréglés sur un kit synthétique de base, les autres vides. */
export function createDefaultPads(): Pad[] {
  return DEFAULT_KIT.map((synth, index) => ({
    id: createId(),
    name: padName(synth, index),
    source: synth ? { kind: 'synth', synth } : null,
    volume: 0.8,
    steps: new Array(STEPS_PER_BAR).fill(false),
  }));
}

/** Nombre de mesures du motif courant (identique pour tous les pads). */
export function barCount(pads: Pad[]): number {
  return Math.max(1, Math.round((pads[0]?.steps.length ?? STEPS_PER_BAR) / STEPS_PER_BAR));
}

/** Ajoute une mesure vide (16 pas) à la fin de tous les pads — aucune limite de longueur. */
export function addBar(pads: Pad[]): Pad[] {
  return pads.map((pad) => ({ ...pad, steps: [...pad.steps, ...new Array(STEPS_PER_BAR).fill(false)] }));
}

/** Retire la dernière mesure de tous les pads ; ignoré s'il n'en reste qu'une (longueur minimale). */
export function removeBar(pads: Pad[]): Pad[] {
  if (barCount(pads) <= 1) return pads;
  return pads.map((pad) => ({ ...pad, steps: pad.steps.slice(0, pad.steps.length - STEPS_PER_BAR) }));
}

export function toggleStep(pad: Pad, step: number): Pad {
  const steps = [...pad.steps];
  steps[step] = !steps[step];
  return { ...pad, steps };
}

/** Vide tous les pas (toutes mesures confondues) sans changer la longueur du motif ni le style des pads. */
export function clearPattern(pads: Pad[]): Pad[] {
  return pads.map((pad) => ({ ...pad, steps: new Array(pad.steps.length).fill(false) }));
}

/** Durée (s) d'un pas de séquenceur (noire divisée en 4, soit des doubles-croches) à ce tempo. */
export function stepDuration(bpm: number): number {
  return 60 / bpm / 4;
}
