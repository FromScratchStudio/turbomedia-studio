import { describe, expect, it } from 'vitest';
import { addBar, barCount, clearPattern, createDefaultPads, PAD_COUNT, removeBar, STEPS_PER_BAR, stepDuration, toggleStep } from '../src/services/sampler/pads';
import { audioBufferToWav, type PcmBuffer } from '../src/services/sampler/wav';

describe('createDefaultPads', () => {
  it('crée 16 pads sur une mesure, les 6 premiers préréglés avec un instrument synthétique, le reste vide', () => {
    const pads = createDefaultPads();
    expect(pads).toHaveLength(PAD_COUNT);
    expect(pads.slice(0, 6).every((p) => p.source?.kind === 'synth')).toBe(true);
    expect(pads.slice(6).every((p) => p.source === null)).toBe(true);
    expect(pads.every((p) => p.steps.length === STEPS_PER_BAR && p.steps.every((s) => s === false))).toBe(true);
    expect(barCount(pads)).toBe(1);
  });

  it('chaque pad a un id unique', () => {
    const pads = createDefaultPads();
    expect(new Set(pads.map((p) => p.id)).size).toBe(PAD_COUNT);
  });
});

describe('addBar / removeBar', () => {
  it('ajoute une mesure vide à tous les pads, sans limite de longueur', () => {
    let pads = createDefaultPads();
    for (let i = 0; i < 5; i++) pads = addBar(pads);
    expect(barCount(pads)).toBe(6);
    expect(pads.every((p) => p.steps.length === 6 * STEPS_PER_BAR)).toBe(true);
  });

  it('conserve les pas déjà posés en ajoutant une mesure', () => {
    const pads = addBar(createDefaultPads().map((p) => toggleStep(p, 2)));
    expect(pads[0]!.steps[2]).toBe(true);
    expect(pads[0]!.steps.slice(STEPS_PER_BAR).every((s) => s === false)).toBe(true);
  });

  it('retire la dernière mesure de tous les pads', () => {
    const withTwoBars = addBar(createDefaultPads());
    const back = removeBar(withTwoBars);
    expect(barCount(back)).toBe(1);
  });

  it('ne retire jamais la dernière mesure restante (longueur minimale : 1 mesure)', () => {
    const pads = createDefaultPads();
    expect(removeBar(pads)).toBe(pads); // inchangé : pas de nouvel objet
    expect(barCount(removeBar(pads))).toBe(1);
  });
});

describe('toggleStep', () => {
  it('bascule uniquement le pas visé, sans muter le pad ni le tableau d\'origine', () => {
    const pads = createDefaultPads();
    const pad = pads[0]!;
    const next = toggleStep(pad, 3);
    expect(next.steps[3]).toBe(true);
    expect(pad.steps[3]).toBe(false); // immuable
    expect(toggleStep(next, 3).steps[3]).toBe(false); // bascule à nouveau
  });
});

describe('clearPattern', () => {
  it('vide tous les pas de tous les pads sans toucher à leur source/volume/nom', () => {
    const pads = createDefaultPads().map((p) => toggleStep(p, 0));
    const cleared = clearPattern(pads);
    expect(cleared.every((p) => p.steps.every((s) => s === false))).toBe(true);
    expect(cleared.map((p) => p.source)).toEqual(pads.map((p) => p.source));
  });

  it('préserve le nombre de mesures (ne raccourcit pas un motif à plusieurs mesures)', () => {
    const pads = addBar(addBar(createDefaultPads()));
    expect(barCount(clearPattern(pads))).toBe(3);
  });
});

describe('stepDuration', () => {
  it('120 BPM → une double-croche de 125 ms', () => {
    expect(stepDuration(120)).toBeCloseTo(0.125, 5);
  });

  it('60 BPM → une double-croche de 250 ms (tempo deux fois plus lent, pas deux fois plus long)', () => {
    expect(stepDuration(60)).toBeCloseTo(0.25, 5);
  });
});

describe('audioBufferToWav', () => {
  function fixture(samples: number[][]): PcmBuffer {
    return {
      numberOfChannels: samples.length,
      sampleRate: 8000,
      length: samples[0]!.length,
      getChannelData: (c) => Float32Array.from(samples[c]!),
    };
  }

  it('produit un en-tête RIFF/WAVE PCM 16 bits cohérent avec le tampon', () => {
    const blob = audioBufferToWav(fixture([[0, 0.5, -0.5, 1, -1]]));
    expect(blob.type).toBe('audio/wav');
    expect(blob.size).toBe(44 + 5 * 2);
  });

  it('encode des échantillons stéréo entrelacés en PCM 16 bits', async () => {
    const blob = audioBufferToWav(fixture([[1, -1], [0.5, -0.5]]));
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const view = new DataView(bytes.buffer);
    expect(view.getUint32(4, true)).toBe(36 + bytes.length - 44);
    expect(new TextDecoder().decode(bytes.slice(0, 4))).toBe('RIFF');
    expect(new TextDecoder().decode(bytes.slice(8, 12))).toBe('WAVE');
    expect(view.getUint16(22, true)).toBe(2); // numChannels
    // Premier échantillon (canal gauche) : 1.0 → 0x7fff (saturation positive).
    expect(view.getInt16(44, true)).toBe(0x7fff);
    // Deuxième échantillon (canal droit) : 0.5 → ~0x3fff.
    expect(view.getInt16(46, true)).toBeGreaterThan(0);
  });

  it('écrête les échantillons hors [-1, 1] plutôt que de déborder en entier 16 bits', async () => {
    const blob = audioBufferToWav(fixture([[2, -2]]));
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const view = new DataView(bytes.buffer);
    expect(view.getInt16(44, true)).toBe(32767); // 2 écrêté à 1 → max positif, pas un débordement négatif
    expect(view.getInt16(46, true)).toBe(-32768); // -2 écrêté à -1 → min négatif
  });
});
