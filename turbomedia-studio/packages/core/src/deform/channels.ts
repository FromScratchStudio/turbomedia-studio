import { sampleTrack } from '../animation';
import type { AnimationClip, BonePose, DeformChannel, IkChain, Keyframe, Skeleton, SoftDeformer } from '../types';

/**
 * Canaux animables d'une déformation (voir `DeformChannel`) : écart de pose des os et décalage des
 * points souples. Les sommets déplacés directement (`offsets`) ne sont pas animables : un canal par
 * sommet alourdirait la timeline sans usage réaliste — on anime des points souples ou des os.
 */
export const BONE_CHANNEL_PROPS = ['rotation', 'x', 'y'] as const;
export type BoneChannelProp = (typeof BONE_CHANNEL_PROPS)[number];
export const SOFT_CHANNEL_PROPS = ['dx', 'dy'] as const;
export type SoftChannelProp = (typeof SOFT_CHANNEL_PROPS)[number];
export const IK_CHANNEL_PROPS = ['x', 'y'] as const;
export type IkChannelProp = (typeof IK_CHANNEL_PROPS)[number];

export type ParsedChannel =
  | { kind: 'bone'; id: string; prop: BoneChannelProp }
  | { kind: 'soft'; id: string; prop: SoftChannelProp }
  | { kind: 'ik'; id: string; prop: IkChannelProp };

/**
 * Porteur de canaux animables : la déformation d'un calque image (`LayerDeform` : os, points souples,
 * cibles IK) ou le squelette d'un groupe (`GroupRig` : os, cibles IK). Mêmes fonctions pour les deux.
 */
export interface ChannelHost {
  skeleton?: Skeleton;
  deformers?: readonly SoftDeformer[];
  tracks?: Record<string, Keyframe[]>;
  clips?: AnimationClip[];
}

export const boneChannel = (id: string, prop: BoneChannelProp): DeformChannel => `bone:${id}:${prop}`;
export const softChannel = (id: string, prop: SoftChannelProp): DeformChannel => `soft:${id}:${prop}`;
export const ikChannel = (id: string, prop: IkChannelProp): DeformChannel => `ik:${id}:${prop}`;

export function parseDeformChannel(channel: DeformChannel): ParsedChannel | null {
  const first = channel.indexOf(':');
  const last = channel.lastIndexOf(':');
  if (first <= 0 || last <= first + 1) return null;
  const kind = channel.slice(0, first);
  const id = channel.slice(first + 1, last);
  const prop = channel.slice(last + 1);
  if (kind === 'bone' && (BONE_CHANNEL_PROPS as readonly string[]).includes(prop)) return { kind, id, prop: prop as BoneChannelProp };
  if (kind === 'soft' && (SOFT_CHANNEL_PROPS as readonly string[]).includes(prop)) return { kind, id, prop: prop as SoftChannelProp };
  if (kind === 'ik' && (IK_CHANNEL_PROPS as readonly string[]).includes(prop)) return { kind, id, prop: prop as IkChannelProp };
  return null;
}

/** Valeur de base d'un canal (hors animation) ; `undefined` si sa cible (os, point souple, chaîne IK) n'existe pas. */
export function channelBaseValue(host: ChannelHost, channel: DeformChannel): number | undefined {
  const c = parseDeformChannel(channel);
  if (!c) return undefined;
  if (c.kind === 'bone') {
    if (!host.skeleton?.bones.some((b) => b.id === c.id)) return undefined;
    return host.skeleton.pose?.[c.id]?.[c.prop] ?? 0;
  }
  if (c.kind === 'ik') return host.skeleton?.ik?.find((k) => k.id === c.id)?.[c.prop];
  const d = host.deformers?.find((x) => x.id === c.id);
  return d ? d[c.prop] : undefined;
}

/** Le canal désigne-t-il un os, un point souple ou une chaîne IK existant ? (sinon ses clés sont orphelines) */
export const channelExists = (host: ChannelHost, channel: DeformChannel): boolean => channelBaseValue(host, channel) !== undefined;

/**
 * Porteur dont les canaux donnés prennent les valeurs données (pose des os, décalage des points
 * souples, cibles IK). Renvoie le porteur d'origine si `values` est vide : un calque non animé garde la
 * même identité d'objet, et rien n'est réévalué ni redessiné.
 */
export function applyChannelValues<H extends ChannelHost>(host: H, values: ReadonlyMap<DeformChannel, number>): H {
  if (values.size === 0) return host;
  let pose: Record<string, BonePose> | undefined;
  let ik: IkChain[] | undefined;
  let deformers: SoftDeformer[] | undefined;
  for (const [channel, value] of values) {
    const c = parseDeformChannel(channel);
    if (!c) continue;
    if (c.kind === 'bone') {
      if (!host.skeleton) continue;
      pose ??= { ...host.skeleton.pose };
      pose[c.id] = { ...pose[c.id], [c.prop]: value };
    } else if (c.kind === 'ik') {
      ik ??= (host.skeleton?.ik ?? []).map((k) => ({ ...k }));
      const k = ik.find((x) => x.id === c.id);
      if (k) k[c.prop] = value;
    } else {
      deformers ??= (host.deformers ?? []).map((d) => ({ ...d }));
      const d = deformers.find((x) => x.id === c.id);
      if (d) d[c.prop] = value;
    }
  }
  const next: H = { ...host };
  if ((pose || ik) && host.skeleton) next.skeleton = { ...host.skeleton, ...(pose ? { pose } : {}), ...(ik ? { ik } : {}) };
  if (deformers) next.deformers = deformers;
  return next;
}

/** Valeurs de tous les canaux animés par `tracks` à l'instant `t` (base du porteur comme valeur hors clés). */
export function sampleChannels(tracks: Readonly<Record<string, Keyframe[]>> | undefined, t: number, host: ChannelHost, into = new Map<DeformChannel, number>()): Map<DeformChannel, number> {
  if (!tracks) return into;
  for (const channel in tracks) {
    const base = channelBaseValue(host, channel);
    if (base === undefined) continue;
    into.set(channel, sampleTrack(tracks[channel], t, base));
  }
  return into;
}

const sampleCache = new WeakMap<object, { t: number; result: ChannelHost }>();

/**
 * Porteur à l'instant `t` de la timeline : base + canaux animés (déformation d'un calque, ou squelette
 * d'un groupe). Sans clé, renvoie le porteur lui-même (même objet). Mémorisé pour le dernier instant
 * demandé : redessiner une image immobile ne recalcule rien.
 */
export function sampleDeformAt<H extends ChannelHost>(host: H, t: number): H {
  if (!host.tracks || Object.keys(host.tracks).length === 0) return host;
  const cached = sampleCache.get(host);
  if (cached && cached.t === t) return cached.result as H;
  const result = applyChannelValues(host, sampleChannels(host.tracks, t, host));
  sampleCache.set(host, { t, result });
  return result;
}

/** Temps local d'un clip après `elapsed` ms de lecture (vitesse déjà appliquée) : bouclé, ou borné à sa durée. */
export function clipLocalTime(clip: Pick<AnimationClip, 'duration' | 'loop'>, elapsed: number): number {
  if (clip.duration <= 0) return 0;
  if (!clip.loop) return Math.min(clip.duration, Math.max(0, elapsed));
  const t = elapsed % clip.duration;
  return t < 0 ? t + clip.duration : t;
}

/** Valeurs des canaux animés par un clip à son temps local `time`. */
export function sampleClip(clip: AnimationClip, time: number, deform: ChannelHost): Map<DeformChannel, number> {
  return sampleChannels(clip.tracks, time, deform);
}

/** Instants (triés, uniques) portant au moins une clé dans ces pistes. */
export function trackTimes(tracks: Readonly<Record<string, Keyframe[]>> | undefined): number[] {
  const times: number[] = [];
  for (const channel in tracks ?? {}) for (const k of tracks![channel]!) if (!times.some((t) => Math.abs(t - k.t) < 1)) times.push(k.t);
  return times.sort((a, b) => a - b);
}

/** Libellé lisible d'un canal pour l'interface (« Avant-bras · rotation »). */
export function channelLabel(host: ChannelHost, channel: DeformChannel): string {
  const c = parseDeformChannel(channel);
  if (!c) return channel;
  if (c.kind === 'bone') {
    const name = host.skeleton?.bones.find((b) => b.id === c.id)?.name ?? 'os supprimé';
    return `${name} · ${c.prop === 'rotation' ? 'rotation' : c.prop === 'x' ? 'décalage X' : 'décalage Y'}`;
  }
  if (c.kind === 'ik') return `${host.skeleton?.ik?.find((k) => k.id === c.id)?.name ?? 'cible supprimée'} · ${c.prop.toUpperCase()}`;
  const index = host.deformers?.findIndex((d) => d.id === c.id) ?? -1;
  return `Point souple ${index + 1} · ${c.prop === 'dx' ? 'X' : 'Y'}`;
}

/**
 * Oublie les clés des canaux dont la cible n'existe plus (os, point souple ou chaîne IK supprimé), dans
 * la timeline et dans les clips. Appelé par les opérations qui suppriment des os, des points ou des
 * chaînes. Même objet si rien n'est à oublier.
 */
export function pruneDeformChannels<H extends ChannelHost>(host: H): H {
  const stale = (tracks: Record<string, Keyframe[]> | undefined) => Object.keys(tracks ?? {}).some((ch) => !channelExists(host, ch));
  const prune = (tracks: Record<string, Keyframe[]>) => Object.fromEntries(Object.entries(tracks).filter(([ch]) => channelExists(host, ch)));
  let next = host;
  if (stale(host.tracks)) {
    const { tracks: _old, ...rest } = host;
    const tracks = prune(host.tracks!);
    next = (Object.keys(tracks).length > 0 ? { ...rest, tracks } : rest) as H;
  }
  if (host.clips?.some((c) => stale(c.tracks))) next = { ...next, clips: host.clips.map((c) => (stale(c.tracks) ? { ...c, tracks: prune(c.tracks) } : c)) };
  return next;
}
