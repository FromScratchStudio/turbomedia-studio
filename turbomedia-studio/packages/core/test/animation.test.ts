import { describe, expect, it } from 'vitest';
import {
  applyEasing,
  computeLayerState,
  createProject,
  createTextLayer,
  keyframeTimes,
  moveKeyframe,
  sampleTrack,
  upsertKeyframe,
  type Keyframe,
} from '../src';

const keys: Keyframe[] = [
  { t: 1000, v: 0, ease: 'linear' },
  { t: 2000, v: 100, ease: 'hold' },
  { t: 3000, v: 50, ease: 'linear' },
];

describe('sampleTrack', () => {
  it('renvoie la valeur de repli sans clé', () => {
    expect(sampleTrack(undefined, 500, 42)).toBe(42);
    expect(sampleTrack([], 500, 42)).toBe(42);
  });

  it('bloque avant la première et après la dernière clé', () => {
    expect(sampleTrack(keys, 0, 7)).toBe(0);
    expect(sampleTrack(keys, 9999, 7)).toBe(50);
  });

  it('interpole linéairement', () => {
    expect(sampleTrack(keys, 1500, 0)).toBe(50);
    expect(sampleTrack(keys, 1250, 0)).toBe(25);
  });

  it('respecte le maintien (hold)', () => {
    expect(sampleTrack(keys, 2999, 0)).toBe(100);
    expect(sampleTrack(keys, 3000, 0)).toBe(50);
  });
});

describe('applyEasing', () => {
  it.each(['linear', 'ease-in', 'ease-out', 'ease-in-out'] as const)('%s part de 0 et arrive à 1', (ease) => {
    expect(applyEasing(ease, 0)).toBe(0);
    expect(applyEasing(ease, 1)).toBe(1);
  });

  it('borne la progression', () => {
    expect(applyEasing('linear', -1)).toBe(0);
    expect(applyEasing('linear', 2)).toBe(1);
  });
});

describe('opérations sur les clés', () => {
  it('upsert remplace une clé au même instant et garde le tri', () => {
    const next = upsertKeyframe(keys, 2000.4, 7);
    expect(next).toHaveLength(3);
    expect(next[1]).toEqual({ t: 2000, v: 7, ease: 'hold' });
    expect(upsertKeyframe(keys, 500, 1).map((k) => k.t)).toEqual([500, 1000, 2000, 3000]);
  });

  it('move écrase la clé de destination', () => {
    expect(moveKeyframe(keys, 1000, 2000).map((k) => [k.t, k.v])).toEqual([
      [2000, 0],
      [3000, 50],
    ]);
  });
});

describe('computeLayerState', () => {
  const project = createProject({ title: 't', width: 1000, height: 500 });
  const layer = { ...createTextLayer(project.stage, { start: 1000, end: 5000 }) };
  layer.tracks = { opacity: [{ t: 1000, v: 0, ease: 'linear' }, { t: 2000, v: 1, ease: 'linear' }] };

  it('calcule activité et valeurs animées', () => {
    expect(computeLayerState(layer, 500).active).toBe(false);
    const state = computeLayerState(layer, 1500);
    expect(state.active).toBe(true);
    expect(state.opacity).toBeCloseTo(0.5);
    expect(state.width).toBe(layer.props.width);
    expect(computeLayerState(layer, 5000).active).toBe(false);
  });

  it('liste les instants portant des clés', () => {
    expect(keyframeTimes({ ...layer, tracks: { ...layer.tracks, x: [{ t: 2000, v: 1, ease: 'linear' }] } })).toEqual([1000, 2000]);
  });
});
