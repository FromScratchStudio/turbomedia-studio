import { describe, expect, it } from 'vitest';
import { SYNTH_CATEGORIES, SYNTH_IDS, SYNTH_LABELS, SYNTHS } from '../src/services/sampler/synths';

/**
 * jsdom n'a aucune implémentation Web Audio : on simule juste assez de `BaseAudioContext` pour
 * vérifier que chaque instrument construit un graphe valide (bons types de nœuds, bonnes méthodes
 * appelées) sans lever d'exception — on ne peut pas « l'écouter », mais on peut vérifier le câblage.
 */
class FakeParam {
  value = 0;
  setValueAtTime() {
    return this;
  }
  linearRampToValueAtTime() {
    return this;
  }
  exponentialRampToValueAtTime() {
    return this;
  }
  setTargetAtTime() {
    return this;
  }
}

class FakeNode {
  connect() {
    return this;
  }
  disconnect() {}
}

class FakeOscillator extends FakeNode {
  type = 'sine';
  frequency = new FakeParam();
  detune = new FakeParam();
  start() {}
  stop() {}
}

class FakeGain extends FakeNode {
  gain = new FakeParam();
}

class FakeBiquad extends FakeNode {
  type = 'lowpass';
  frequency = new FakeParam();
  Q = new FakeParam();
}

class FakeBufferSource extends FakeNode {
  buffer: unknown = null;
  playbackRate = new FakeParam();
  start() {}
  stop() {}
}

class FakeWaveShaper extends FakeNode {
  curve: Float32Array | null = null;
}

class FakeAudioContext {
  sampleRate = 44_100;
  destination = new FakeNode();
  createOscillator() {
    return new FakeOscillator();
  }
  createGain() {
    return new FakeGain();
  }
  createBiquadFilter() {
    return new FakeBiquad();
  }
  createBufferSource() {
    return new FakeBufferSource();
  }
  createWaveShaper() {
    return new FakeWaveShaper();
  }
  createBuffer(channels: number, length: number) {
    return { getChannelData: () => new Float32Array(length) };
  }
}

describe('SYNTHS', () => {
  it('couvre tous les SYNTH_IDS, chacun avec un libellé', () => {
    for (const id of SYNTH_IDS) {
      expect(SYNTHS[id]).toBeTypeOf('function');
      expect(SYNTH_LABELS[id]).toBeTypeOf('string');
      expect(SYNTH_LABELS[id].length).toBeGreaterThan(0);
    }
  });

  it('couvre un spectre complet pour une maquette cinématographique : rythmique, basse, cordes, cuivres, bois, guitare, piano, nappe', () => {
    const expected = ['kick', 'snare', 'hihat-closed', 'hihat-open', 'clap', 'bass', 'piano', 'electric-guitar', 'violin', 'saxophone', 'flute', 'trumpet', 'pad'];
    expect([...SYNTH_IDS].sort()).toEqual([...expected].sort());
  });

  it('SYNTH_CATEGORIES classe chaque SYNTH_ID exactement une fois (pas d\'oubli ni de doublon)', () => {
    const fromCategories = SYNTH_CATEGORIES.flatMap(([, ids]) => ids);
    expect([...fromCategories].sort()).toEqual([...SYNTH_IDS].sort());
    expect(new Set(fromCategories).size).toBe(fromCategories.length);
  });

  it.each(SYNTH_IDS)('%s construit un graphe audio valide pour une note courte (1 pas)', (id) => {
    const ctx = new FakeAudioContext() as unknown as BaseAudioContext;
    const dest = ctx.destination;
    expect(() => SYNTHS[id](ctx, dest, 0, 1, 0.125)).not.toThrow();
  });

  it.each(SYNTH_IDS)('%s construit un graphe audio valide pour une note longue (1 mesure) et une hauteur transposée', (id) => {
    const ctx = new FakeAudioContext() as unknown as BaseAudioContext;
    const dest = ctx.destination;
    expect(() => SYNTHS[id](ctx, dest, 0, 2, 2)).not.toThrow(); // ratio 2 = une octave au-dessus
  });
});
