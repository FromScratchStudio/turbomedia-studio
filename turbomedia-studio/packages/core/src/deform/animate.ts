import { findKeyframe, KEYFRAME_EPSILON, moveKeyframe, removeKeyframe, sampleTrack, upsertKeyframe } from '../animation';
import { createId } from '../ids';
import type { AnimationClip, BezierCurve, DeformChannel, Easing, Group, Keyframe, Layer, LayerDeform } from '../types';
import { updateSoftDeformer } from './edit';
import { rigHost, setBonePose, updateIkChain, type RigTarget } from './rig';
import { channelBaseValue, channelExists, parseDeformChannel, trackTimes, type ChannelHost } from './channels';
import { roundOffset } from './warp';

/**
 * Animation des déformations : images clés des canaux (os, points souples) sur la timeline de la
 * séquence, et clips autonomes. Mêmes règles que les propriétés d'un calque (`setLayerValues`) : tant
 * qu'un canal n'a pas de clé, modifier sa valeur change sa base ; dès qu'il en a une, chaque
 * modification crée ou met à jour la clé à l'instant courant.
 */

type Tracks = Record<string, Keyframe[]>;

/** Arrondi d'une valeur de canal, comme les valeurs de base (1/100 de degré, 1/10 000 de hauteur d'image). */
function roundChannel(channel: DeformChannel, v: number): number {
  return parseDeformChannel(channel)?.prop === 'rotation' ? Math.round(v * 100) / 100 || 0 : roundOffset(v);
}

function mapDeform(layer: Layer, fn: (deform: LayerDeform) => LayerDeform): Layer {
  if (!layer.deform) return layer;
  const next = fn(layer.deform);
  return next === layer.deform ? layer : { ...layer, deform: next };
}

/** Applique `fn` au porteur des canaux de la cible : déformation d'un calque, ou squelette d'un groupe. */
function mapHost<T extends RigTarget>(target: T, fn: <H extends ChannelHost>(host: H) => H): T {
  if ('kind' in target) return mapDeform(target as Layer, fn) as T;
  const group = target as Group;
  if (!group.rig) return target;
  const rig = fn(group.rig);
  return rig === group.rig ? target : ({ ...group, rig } as T);
}

/** Remplace les pistes (retirées si vides : un JSON sans bruit). */
function withTracks<H extends ChannelHost>(host: H, tracks: Tracks): H {
  const { tracks: _old, ...rest } = host;
  return (Object.keys(tracks).length > 0 ? { ...rest, tracks } : rest) as H;
}

function setBase<T extends RigTarget>(target: T, channel: DeformChannel, v: number): T {
  const c = parseDeformChannel(channel);
  if (!c) return target;
  if (c.kind === 'bone') return setBonePose(target, c.id, { [c.prop]: v });
  if (c.kind === 'ik') return updateIkChain(target, c.id, { [c.prop]: v });
  return 'kind' in target ? (updateSoftDeformer(target as Layer, c.id, { [c.prop]: v }) as T) : target;
}

export function isChannelAnimated(host: ChannelHost | undefined, channel: DeformChannel): boolean {
  return (host?.tracks?.[channel]?.length ?? 0) > 0;
}

/** Valeur d'un canal à l'instant `t` de la timeline (base si non animé). */
export function channelValueAt(host: ChannelHost, channel: DeformChannel, t: number): number {
  return sampleTrack(host.tracks?.[channel], t, channelBaseValue(host, channel) ?? 0);
}

/**
 * Valeurs de canaux à l'instant `t` : clé créée/mise à jour pour les canaux animés, base modifiée pour
 * les autres. `target` : calque image déformé, ou groupe riggé.
 */
export function setDeformValues<T extends RigTarget>(target: T, values: Readonly<Record<DeformChannel, number>>, t: number): T {
  let next = target;
  for (const channel in values) {
    const host = rigHost(next);
    if (!host || !channelExists(host, channel)) continue;
    const v = roundChannel(channel, values[channel]!);
    if (isChannelAnimated(host, channel)) {
      next = mapHost(next, (h) => withTracks(h, { ...h.tracks, [channel]: upsertKeyframe(h.tracks![channel], t, v) }));
    } else next = setBase(next, channel, v);
  }
  return next;
}

/**
 * Ajoute une clé à l'instant `t` (valeur courante du canal), ou la retire si elle existe. Retirer la
 * dernière clé d'un canal en fait de nouveau une valeur fixe, égale à sa valeur à cet instant.
 */
export function toggleDeformKeyframe<T extends RigTarget>(target: T, channel: DeformChannel, t: number): T {
  const host = rigHost(target);
  if (!host || !channelExists(host, channel)) return target;
  const keys = host.tracks?.[channel];
  const value = channelValueAt(host, channel, t);
  if (findKeyframe(keys, t)) {
    const remaining = removeKeyframe(keys, t);
    const tracks = { ...host.tracks };
    if (remaining.length > 0) tracks[channel] = remaining;
    else delete tracks[channel];
    const updated = mapHost(target, (h) => withTracks(h, tracks));
    return remaining.length > 0 ? updated : setBase(updated, channel, value);
  }
  return mapHost(target, (h) => withTracks(h, { ...h.tracks, [channel]: upsertKeyframe(keys, t, roundChannel(channel, value)) }));
}

/** Instants portant au moins une clé de déformation (timeline de la séquence). */
export function deformKeyframeTimes(deform: ChannelHost | undefined): number[] {
  return trackTimes(deform?.tracks);
}

function mapTracks(tracks: Tracks | undefined, fn: (keys: Keyframe[], channel: string) => Keyframe[]): Tracks {
  const out: Tracks = {};
  for (const channel in tracks ?? {}) {
    const keys = fn(tracks![channel]!, channel);
    if (keys.length > 0) out[channel] = keys;
  }
  return out;
}

export function removeDeformKeyframesAt<H extends ChannelHost>(deform: H, t: number): H {
  if (!deform.tracks) return deform;
  return withTracks(deform, mapTracks(deform.tracks, (keys) => removeKeyframe(keys, t)));
}

export function moveDeformKeyframesAt<H extends ChannelHost>(deform: H, from: number, to: number): H {
  if (!deform.tracks) return deform;
  return withTracks(deform, mapTracks(deform.tracks, (keys) => (findKeyframe(keys, from) ? moveKeyframe(keys, from, to) : keys)));
}

/** Courbe des clés situées à `t` (tous canaux). */
export function setDeformKeyframesEaseAt<H extends ChannelHost>(deform: H, t: number, ease: Easing, bezier?: BezierCurve): H {
  if (!deform.tracks) return deform;
  return withTracks(deform, mapTracks(deform.tracks, (keys) => keys.map((k) => (Math.abs(k.t - t) < KEYFRAME_EPSILON ? withEase(k, ease, bezier) : k))));
}

/** Clé avec sa nouvelle courbe (la courbe de Bézier n'est gardée que pour `bezier`). */
export function withEase(k: Keyframe, ease: Easing, bezier?: BezierCurve): Keyframe {
  const { bezier: _old, ...rest } = k;
  if (ease !== 'bezier') return { ...rest, ease };
  return { ...rest, ease, bezier: bezier ?? k.bezier ?? [0.25, 0.1, 0.25, 1] };
}

/** Décale toutes les clés de déformation (le calque est déplacé dans le temps). */
export function shiftDeformTracks<H extends ChannelHost>(deform: H, delta: number): H {
  if (!deform.tracks || delta === 0) return deform;
  return withTracks(deform, mapTracks(deform.tracks, (keys) => keys.map((k) => ({ ...k, t: Math.max(0, k.t + delta) }))));
}

// ─── Clips ───────────────────────────────────────────────────────────────────

export const DEFAULT_CLIP_DURATION = 2000;
export const DEFAULT_CLIP_BLEND = 250;
export const MIN_CLIP_SPEED = 0.05;
export const MAX_CLIP_SPEED = 10;

function mapClips(layer: Layer, fn: (clips: AnimationClip[], deform: LayerDeform) => AnimationClip[]): Layer {
  return mapDeform(layer, (d) => {
    const clips = fn(d.clips ?? [], d);
    const { clips: _old, autoplayClipId, ...rest } = d;
    if (clips.length === 0) return rest;
    const next: LayerDeform = { ...rest, clips };
    if (autoplayClipId && clips.some((c) => c.id === autoplayClipId)) next.autoplayClipId = autoplayClipId;
    return next;
  });
}

function updateClipById(layer: Layer, id: string, fn: (clip: AnimationClip, deform: LayerDeform) => AnimationClip): Layer {
  return mapClips(layer, (clips, d) => clips.map((c) => (c.id === id ? fn(c, d) : c)));
}

/** Nouveau clip vide (2 s, en boucle) ; renvoie aussi son id. */
export function addClip(layer: Layer, name?: string): { layer: Layer; id?: string } {
  if (!layer.deform) return { layer };
  const existing = new Set((layer.deform.clips ?? []).map((c) => c.name));
  let label = name?.trim();
  for (let i = (layer.deform.clips?.length ?? 0) + 1; !label || existing.has(label); i++) label = `Clip ${i}`;
  const clip: AnimationClip = { id: createId(), name: label, duration: DEFAULT_CLIP_DURATION, loop: true, speed: 1, blendIn: DEFAULT_CLIP_BLEND, tracks: {} };
  return { layer: mapClips(layer, (clips) => [...clips, clip]), id: clip.id };
}

export function updateClip(layer: Layer, id: string, patch: Partial<Pick<AnimationClip, 'name' | 'duration' | 'loop' | 'speed' | 'blendIn'>>): Layer {
  return updateClipById(layer, id, (c) => {
    const next = { ...c };
    if (patch.name?.trim()) next.name = patch.name.trim();
    if (patch.duration !== undefined) next.duration = Math.max(1, Math.round(patch.duration));
    if (patch.loop !== undefined) next.loop = patch.loop;
    if (patch.speed !== undefined) next.speed = Math.min(MAX_CLIP_SPEED, Math.max(MIN_CLIP_SPEED, patch.speed));
    if (patch.blendIn !== undefined) next.blendIn = Math.max(0, Math.round(patch.blendIn));
    return next;
  });
}

export function removeClip(layer: Layer, id: string): Layer {
  return mapClips(layer, (clips) => clips.filter((c) => c.id !== id));
}

/** Clip joué automatiquement en boucle de fond par le lecteur (`undefined` : aucun). */
export function setAutoplayClip(layer: Layer, id: string | undefined): Layer {
  return mapDeform(layer, (d) => {
    const { autoplayClipId: _old, ...rest } = d;
    return id && d.clips?.some((c) => c.id === id) ? { ...rest, autoplayClipId: id } : rest;
  });
}

/** Valeurs de canaux au temps local `time` d'un clip : crée ou met à jour une clé (dans un clip, tout réglage est une clé). */
export function setClipValues(layer: Layer, clipId: string, values: Readonly<Record<DeformChannel, number>>, time: number): Layer {
  return updateClipById(layer, clipId, (c, d) => {
    const tracks = { ...c.tracks };
    for (const channel in values) {
      if (!channelExists(d, channel)) continue;
      tracks[channel] = upsertKeyframe(tracks[channel], Math.min(c.duration, time), roundChannel(channel, values[channel]!));
    }
    return { ...c, tracks };
  });
}

/** Valeur d'un canal au temps local `time` d'un clip (valeur hors animation si le clip n'anime pas ce canal). */
export function clipChannelValueAt(clip: AnimationClip, deform: ChannelHost, channel: DeformChannel, time: number, fallback?: number): number {
  return sampleTrack(clip.tracks[channel], time, fallback ?? channelBaseValue(deform, channel) ?? 0);
}

/** Ajoute (valeur courante) ou retire la clé d'un canal au temps local `time` d'un clip. */
export function toggleClipKeyframe(layer: Layer, clipId: string, channel: DeformChannel, time: number, current: number): Layer {
  return updateClipById(layer, clipId, (c, d) => {
    if (!channelExists(d, channel)) return c;
    const keys = c.tracks[channel];
    const tracks = { ...c.tracks };
    if (findKeyframe(keys, time)) {
      const remaining = removeKeyframe(keys, time);
      if (remaining.length > 0) tracks[channel] = remaining;
      else delete tracks[channel];
    } else tracks[channel] = upsertKeyframe(keys, Math.min(c.duration, time), roundChannel(channel, current));
    return { ...c, tracks };
  });
}

export function removeClipKeyframesAt(layer: Layer, clipId: string, time: number): Layer {
  return updateClipById(layer, clipId, (c) => ({ ...c, tracks: mapTracks(c.tracks, (keys) => removeKeyframe(keys, time)) }));
}

export function moveClipKeyframesAt(layer: Layer, clipId: string, from: number, to: number): Layer {
  return updateClipById(layer, clipId, (c) => ({ ...c, tracks: mapTracks(c.tracks, (keys) => (findKeyframe(keys, from) ? moveKeyframe(keys, from, Math.min(c.duration, to)) : keys)) }));
}

export function setClipKeyframesEaseAt(layer: Layer, clipId: string, time: number, ease: Easing, bezier?: BezierCurve): Layer {
  return updateClipById(layer, clipId, (c) => ({
    ...c,
    tracks: mapTracks(c.tracks, (keys) => keys.map((k) => (Math.abs(k.t - time) < KEYFRAME_EPSILON ? withEase(k, ease, bezier) : k))),
  }));
}

export function findClip(deform: Pick<LayerDeform, 'clips'> | undefined, idOrName: string): AnimationClip | undefined {
  return deform?.clips?.find((c) => c.id === idOrName) ?? deform?.clips?.find((c) => c.name === idOrName);
}
