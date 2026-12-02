import { applyEasing } from './easing';
import {
  ANIMATABLE_PROPS,
  type AnimatableProp,
  type Animated,
  type Easing,
  type Group,
  type Keyframe,
  type Layer,
  type LayerState,
  type Tracks,
} from './types';

/** Deux images clés à moins d'1 ms d'écart sont considérées au même instant. */
export const KEYFRAME_EPSILON = 1;

/** Valeur d'une piste à l'instant `t` ; `fallback` si la piste est vide. Les clés doivent être triées. */
export function sampleTrack(keys: readonly Keyframe[] | undefined, t: number, fallback: number): number {
  if (!keys || keys.length === 0) return fallback;
  const first = keys[0]!;
  const last = keys[keys.length - 1]!;
  if (t <= first.t) return first.v;
  if (t >= last.t) return last.v;

  let lo = 0;
  let hi = keys.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (keys[mid]!.t <= t) lo = mid;
    else hi = mid;
  }
  const a = keys[lo]!;
  const b = keys[hi]!;
  const span = b.t - a.t;
  const progress = span <= 0 ? 1 : (t - a.t) / span;
  return a.v + (b.v - a.v) * applyEasing(a.ease, progress, a.bezier);
}

export function isLayerActive(layer: Layer, t: number): boolean {
  return layer.visible && t >= layer.start && t < layer.end;
}

export function samplePropertyAt(item: Animated, prop: AnimatableProp, t: number): number {
  return sampleTrack(item.tracks[prop], t, item.props[prop]);
}

export function computeLayerState(layer: Layer, t: number): LayerState {
  const state = { active: isLayerActive(layer, t) } as LayerState;
  for (const prop of ANIMATABLE_PROPS) state[prop] = samplePropertyAt(layer, prop, t);
  return state;
}

export function isAnimated(item: Animated, prop: AnimatableProp): boolean {
  return (item.tracks[prop]?.length ?? 0) > 0;
}

export function findKeyframe(keys: readonly Keyframe[] | undefined, t: number): Keyframe | undefined {
  return keys?.find((k) => Math.abs(k.t - t) < KEYFRAME_EPSILON);
}

const byTime = (a: Keyframe, b: Keyframe) => a.t - b.t;

/** Ajoute ou remplace la clé à l'instant `t` (renvoie un nouveau tableau trié). */
export function upsertKeyframe(keys: readonly Keyframe[] | undefined, t: number, v: number, ease?: Easing): Keyframe[] {
  const time = Math.max(0, Math.round(t));
  const existing = findKeyframe(keys, time);
  const rest = (keys ?? []).filter((k) => k !== existing);
  const keyframe: Keyframe = { t: existing?.t ?? time, v, ease: ease ?? existing?.ease ?? 'ease-in-out' };
  return [...rest, keyframe].sort(byTime);
}

export function removeKeyframe(keys: readonly Keyframe[] | undefined, t: number): Keyframe[] {
  return (keys ?? []).filter((k) => Math.abs(k.t - t) >= KEYFRAME_EPSILON);
}

/** Déplace la clé située à `from` vers `to` ; une clé déjà présente à `to` est écrasée. */
export function moveKeyframe(keys: readonly Keyframe[] | undefined, from: number, to: number): Keyframe[] {
  const moving = findKeyframe(keys, from);
  if (!moving) return [...(keys ?? [])];
  const target = Math.max(0, Math.round(to));
  const rest = (keys ?? []).filter((k) => k !== moving && Math.abs(k.t - target) >= KEYFRAME_EPSILON);
  return [...rest, { ...moving, t: target }].sort(byTime);
}

export function shiftTracks(tracks: Tracks, delta: number): Tracks {
  const shifted: Tracks = {};
  for (const prop of ANIMATABLE_PROPS) {
    const keys = tracks[prop];
    if (keys) shifted[prop] = keys.map((k) => ({ ...k, t: Math.max(0, k.t + delta) }));
  }
  return shifted;
}

/**
 * Instants (triés, uniques) portant au moins une clé, toutes propriétés confondues — y compris, pour un
 * calque image déformé ou un groupe riggé, les clés de ses canaux (os, points souples, cibles IK).
 */
export function keyframeTimes(item: Animated): number[] {
  const times: number[] = [];
  const add = (keys: readonly Keyframe[] | undefined) => {
    for (const k of keys ?? []) if (!times.some((t) => Math.abs(t - k.t) < KEYFRAME_EPSILON)) times.push(k.t);
  };
  for (const prop of ANIMATABLE_PROPS) add(item.tracks[prop]);
  const deformTracks = (item as Partial<Layer>).deform?.tracks ?? (item as Partial<Group>).rig?.tracks;
  for (const channel in deformTracks ?? {}) add(deformTracks![channel]);
  return times.sort((a, b) => a - b);
}
