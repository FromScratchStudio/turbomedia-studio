import { describe, expect, it } from 'vitest';
import { addSliceMarker, computePeaks, equalSliceMarkers, extractSlice, MARKER_EPSILON, moveSliceMarker, removeNearestMarker, slicesFromMarkers, toggleSliceMarker } from '../src/services/sampler/slicer';

describe('addSliceMarker / removeNearestMarker / toggleSliceMarker', () => {
  it('ajoute un marqueur trié parmi les autres', () => {
    expect(addSliceMarker([1, 3], 2)).toEqual([1, 2, 3]);
  });

  it("n'ajoute pas de doublon proche d'un marqueur existant", () => {
    expect(addSliceMarker([2], 2 + MARKER_EPSILON / 2)).toEqual([2]);
  });

  it('retire le marqueur le plus proche, sous la tolérance', () => {
    expect(removeNearestMarker([1, 2, 3], 2.01)).toEqual([1, 3]);
  });

  it('ne retire rien si aucun marqueur n\'est assez proche', () => {
    const markers = [1, 2, 3];
    expect(removeNearestMarker(markers, 2.5)).toEqual(markers);
  });

  it('toggle : retire si un marqueur est proche, ajoute sinon', () => {
    const withMarker = toggleSliceMarker([], 1.5);
    expect(withMarker).toEqual([1.5]);
    expect(toggleSliceMarker(withMarker, 1.5)).toEqual([]);
  });

  it("ne mute jamais le tableau d'origine", () => {
    const markers = [1, 2];
    const next = addSliceMarker(markers, 3);
    expect(markers).toEqual([1, 2]);
    expect(next).not.toBe(markers);
  });
});

describe('moveSliceMarker', () => {
  it('déplace le marqueur ciblé vers le nouveau temps', () => {
    expect(moveSliceMarker([3, 7], 0, 2, 10)).toEqual([2, 7]);
    expect(moveSliceMarker([3, 7], 1, 8, 10)).toEqual([3, 8]);
  });

  it('ne franchit jamais son voisin précédent', () => {
    expect(moveSliceMarker([3, 7], 1, 1, 10)[1]).toBeCloseTo(3.005, 3);
  });

  it('ne franchit jamais son voisin suivant', () => {
    expect(moveSliceMarker([3, 7], 0, 9, 10)[0]).toBeCloseTo(6.995, 3);
  });

  it('reste dans [0, durée] pour le premier/dernier marqueur', () => {
    expect(moveSliceMarker([3], 0, -5, 10)[0]).toBeCloseTo(0.005, 3);
    expect(moveSliceMarker([3], 0, 50, 10)[0]).toBeCloseTo(9.995, 3);
  });

  it("ne mute jamais le tableau d'origine et ignore un index invalide", () => {
    const markers = [3, 7];
    const next = moveSliceMarker(markers, 0, 2, 10);
    expect(markers).toEqual([3, 7]);
    expect(next).not.toBe(markers);
    expect(moveSliceMarker(markers, 5, 2, 10)).toEqual(markers);
  });
});

describe('equalSliceMarkers', () => {
  it('place count-1 marqueurs également espacés', () => {
    expect(equalSliceMarkers(10, 4)).toEqual([2.5, 5, 7.5]);
  });

  it('ne place aucun marqueur pour une seule section', () => {
    expect(equalSliceMarkers(10, 1)).toEqual([]);
  });
});

describe('slicesFromMarkers', () => {
  it('sans marqueur : une seule section couvrant tout le signal', () => {
    expect(slicesFromMarkers([], 10)).toEqual([{ index: 0, start: 0, end: 10 }]);
  });

  it('avec des marqueurs : autant de sections que de marqueurs + 1, dans l\'ordre', () => {
    expect(slicesFromMarkers([3, 7], 10)).toEqual([
      { index: 0, start: 0, end: 3 },
      { index: 1, start: 3, end: 7 },
      { index: 2, start: 7, end: 10 },
    ]);
  });

  it('ignore un marqueur hors bornes (0 ou ≥ durée)', () => {
    expect(slicesFromMarkers([0, 5, 10, 12], 10)).toEqual([
      { index: 0, start: 0, end: 5 },
      { index: 1, start: 5, end: 10 },
    ]);
  });

  it('trie les marqueurs même fournis dans le désordre', () => {
    expect(slicesFromMarkers([7, 3], 10).map((s) => s.start)).toEqual([0, 3, 7]);
  });
});

describe('computePeaks', () => {
  function fixture(samples: number[]): { getChannelData: () => Float32Array } {
    return { getChannelData: () => Float32Array.from(samples) };
  }

  it('renvoie `count` valeurs, chacune le pic absolu de son bloc', () => {
    const peaks = computePeaks(fixture([0.1, 0.9, -0.2, 0.3, 0.5, -0.8]), 2);
    expect(peaks).toHaveLength(2);
    expect(peaks[0]).toBeCloseTo(0.9, 5);
    expect(peaks[1]).toBeCloseTo(0.8, 5);
  });

  it('gère un signal plus court que le nombre de points demandé', () => {
    const peaks = computePeaks(fixture([0.4, -0.6]), 5);
    expect(peaks).toHaveLength(5);
  });
});

describe('extractSlice', () => {
  class FakeAudioBuffer {
    constructor(
      public numberOfChannels: number,
      public length: number,
      public sampleRate: number,
      private channels: Float32Array[],
    ) {}
    getChannelData(channel: number) {
      return this.channels[channel]!;
    }
  }
  class FakeCtx {
    createBuffer(numberOfChannels: number, length: number, sampleRate: number) {
      const channels = Array.from({ length: numberOfChannels }, () => new Float32Array(length));
      return new FakeAudioBuffer(numberOfChannels, length, sampleRate, channels);
    }
  }

  it('copie uniquement les échantillons de la plage demandée, sans toucher au tampon source', () => {
    const sampleRate = 10;
    const source = new FakeAudioBuffer(1, 10, sampleRate, [Float32Array.from([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])]);
    const ctx = new FakeCtx() as unknown as BaseAudioContext;

    const slice = extractSlice(ctx, source as unknown as AudioBuffer, 0.2, 0.5); // échantillons [2..5)
    expect(Array.from(slice.getChannelData(0))).toEqual([2, 3, 4]);
    expect(Array.from(source.getChannelData(0))).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]); // source intacte
  });

  it('copie tous les canaux indépendamment', () => {
    const sampleRate = 10;
    const source = new FakeAudioBuffer(2, 10, sampleRate, [Float32Array.from([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]), Float32Array.from([9, 8, 7, 6, 5, 4, 3, 2, 1, 0])]);
    const ctx = new FakeCtx() as unknown as BaseAudioContext;

    const slice = extractSlice(ctx, source as unknown as AudioBuffer, 0, 0.3);
    expect(Array.from(slice.getChannelData(0))).toEqual([0, 1, 2]);
    expect(Array.from(slice.getChannelData(1))).toEqual([9, 8, 7]);
  });

  it('produit toujours au moins un échantillon, même pour une plage de durée nulle', () => {
    const source = new FakeAudioBuffer(1, 10, 10, [new Float32Array(10)]);
    const ctx = new FakeCtx() as unknown as BaseAudioContext;
    const slice = extractSlice(ctx, source as unknown as AudioBuffer, 0.5, 0.5);
    expect(slice.length).toBeGreaterThanOrEqual(1);
  });
});
