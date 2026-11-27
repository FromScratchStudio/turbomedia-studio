import { createId } from '@turbomedia/core';
import { SYNTH_LABELS, type SynthId } from './synths';

export const PAD_COUNT = 16;
export const STEP_COUNT = 16;

export type PadSource = { kind: 'synth'; synth: SynthId } | { kind: 'sample'; assetId: string };

export interface Pad {
  id: string;
  name: string;
  source: PadSource | null;
  /** 0–1. */
  volume: number;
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

/** 16 pads : les 6 premiers préréglés sur un kit synthétique de base, les autres vides. */
export function createDefaultPads(): Pad[] {
  return DEFAULT_KIT.map((synth, index) => ({
    id: createId(),
    name: padName(synth, index),
    source: synth ? { kind: 'synth', synth } : null,
    volume: 0.8,
    steps: new Array(STEP_COUNT).fill(false),
  }));
}

export function toggleStep(pad: Pad, step: number): Pad {
  const steps = [...pad.steps];
  steps[step] = !steps[step];
  return { ...pad, steps };
}

export function clearPattern(pads: Pad[]): Pad[] {
  return pads.map((pad) => ({ ...pad, steps: new Array(STEP_COUNT).fill(false) }));
}

/** Durée (s) d'un pas de séquenceur (noire divisée en 4, soit des doubles-croches) à ce tempo. */
export function stepDuration(bpm: number): number {
  return 60 / bpm / 4;
}
