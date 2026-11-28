import { createId } from '@turbomedia/core';
import { DEFAULT_NOTE } from './notes';
import { SYNTH_LABELS, type SynthId } from './synths';

export const PAD_COUNT = 16;
/** Subdivision d'une mesure à 4/4 en doubles-croches — longueur d'une mesure dans le séquenceur. */
export const STEPS_PER_BAR = 16;

export type PadSource = { kind: 'synth'; synth: SynthId } | { kind: 'sample'; assetId: string };

/** Valeurs de durée usuelles, en pas (double-croche = 1 pas) — de la double-croche à la mesure entière. */
export const DURATION_STEPS = [1, 2, 4, 8, 16] as const;
export const DURATION_LABELS: Record<number, string> = { 1: '1/16', 2: '1/8', 4: '1/4', 8: '1/2', 16: '1/1' };
const DEFAULT_DURATION = 1;
/** Durées par défaut plus longues pour les instruments tenus par nature (percussions exceptées). */
const DEFAULT_DURATION_BY_SYNTH: Partial<Record<SynthId, number>> = {
  'hihat-open': 8,
  bass: 4,
  violin: 4,
  saxophone: 4,
  flute: 4,
  trumpet: 2,
  piano: 2,
  'electric-guitar': 2,
  pad: 16,
};

/** Un pas actif : note (avec octave) et durée ; `null` = pas inactif. */
export interface StepNote {
  /** Notation standard, ex. « C4 », « A#3 ». */
  note: string;
  /** En pas (voir `DURATION_STEPS`). */
  duration: number;
}

export interface Pad {
  id: string;
  name: string;
  source: PadSource | null;
  /** 0–1. */
  volume: number;
  /** Longueur = nombre de mesures × `STEPS_PER_BAR`, identique pour tous les pads — voir `addBar`/`removeBar`. */
  steps: (StepNote | null)[];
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
    steps: new Array(STEPS_PER_BAR).fill(null),
  }));
}

/** Nombre de mesures du motif courant (identique pour tous les pads). */
export function barCount(pads: Pad[]): number {
  return Math.max(1, Math.round((pads[0]?.steps.length ?? STEPS_PER_BAR) / STEPS_PER_BAR));
}

/** Ajoute une mesure vide (16 pas) à la fin de tous les pads — aucune limite de longueur. */
export function addBar(pads: Pad[]): Pad[] {
  return pads.map((pad) => ({ ...pad, steps: [...pad.steps, ...new Array(STEPS_PER_BAR).fill(null)] }));
}

/** Retire la dernière mesure de tous les pads ; ignoré s'il n'en reste qu'une (longueur minimale). */
export function removeBar(pads: Pad[]): Pad[] {
  if (barCount(pads) <= 1) return pads;
  return pads.map((pad) => ({ ...pad, steps: pad.steps.slice(0, pad.steps.length - STEPS_PER_BAR) }));
}

/** Active (avec une note/durée par défaut) ou désactive un pas. */
export function toggleStep(pad: Pad, step: number): Pad {
  const steps = [...pad.steps];
  if (steps[step]) {
    steps[step] = null;
  } else {
    const duration = (pad.source?.kind === 'synth' && DEFAULT_DURATION_BY_SYNTH[pad.source.synth]) || DEFAULT_DURATION;
    steps[step] = { note: DEFAULT_NOTE, duration };
  }
  return { ...pad, steps };
}

/** Désactive un pas, quel que soit son état courant (bouton « retirer » de l'éditeur de pas). */
export function clearStep(pad: Pad, step: number): Pad {
  if (!pad.steps[step]) return pad;
  const steps = [...pad.steps];
  steps[step] = null;
  return { ...pad, steps };
}

export function setStepNote(pad: Pad, step: number, note: string): Pad {
  const cell = pad.steps[step];
  if (!cell) return pad;
  const steps = [...pad.steps];
  steps[step] = { ...cell, note };
  return { ...pad, steps };
}

export function setStepDuration(pad: Pad, step: number, duration: number): Pad {
  const cell = pad.steps[step];
  if (!cell) return pad;
  const steps = [...pad.steps];
  steps[step] = { ...cell, duration };
  return { ...pad, steps };
}

/** Vide tous les pas (toutes mesures confondues) sans changer la longueur du motif ni le style des pads. */
export function clearPattern(pads: Pad[]): Pad[] {
  return pads.map((pad) => ({ ...pad, steps: new Array(pad.steps.length).fill(null) }));
}

/** Durée (s) d'un pas de séquenceur (noire divisée en 4, soit des doubles-croches) à ce tempo. */
export function stepDuration(bpm: number): number {
  return 60 / bpm / 4;
}
