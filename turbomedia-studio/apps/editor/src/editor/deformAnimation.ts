import {
  applyChannelValues,
  channelValueAt,
  clipChannelValueAt,
  findClip,
  findKeyframe,
  isChannelAnimated,
  sampleClip,
  sampleDeformAt,
  setClipValues,
  setDeformValues,
  toggleClipKeyframe,
  toggleDeformKeyframe,
  type DeformChannel,
  type Layer,
  type ChannelHost,
  type Group,
  type RigTarget,
} from '@turbomedia/core';
import type { UpdateOptions } from '../state/store';
import type { EditorSession } from '../state/context';

/**
 * Point d'entrée unique de l'éditeur pour animer une déformation. Les outils (Squelette, Déformer) et
 * l'inspecteur ne savent pas s'ils agissent sur la timeline de la séquence ou sur un clip en cours
 * d'édition : ces fonctions choisissent, et la scène montre exactement ce qui est édité.
 */

type Editing = { clipId: string; time: number } | null;

/** Déformation montrée sur la scène : timeline à l'instant `t`, puis le clip en cours d'édition à son temps local. */
export function effectiveDeform<H extends ChannelHost>(deform: H, t: number, editing: Editing): H {
  const timeline = sampleDeformAt(deform, t);
  const clip = editing ? findClip(deform, editing.clipId) : undefined;
  return clip ? applyChannelValues(timeline, sampleClip(clip, editing!.time, timeline)) : timeline;
}

/** Valeur courante d'un canal (celle qu'on voit sur la scène). */
export function currentChannelValue(deform: ChannelHost, channel: DeformChannel, t: number, editing: Editing): number {
  const timeline = channelValueAt(deform, channel, t);
  const clip = editing ? findClip(deform, editing.clipId) : undefined;
  return clip ? clipChannelValueAt(clip, deform, channel, editing!.time, timeline) : timeline;
}

/** État de la clé d'un canal pour l'indicateur ◇/◆ : clé à cet instant, canal animé ailleurs, ou valeur fixe. */
export function channelKeyState(deform: ChannelHost, channel: DeformChannel, t: number, editing: Editing): 'key' | 'animated' | 'none' {
  const clip = editing ? findClip(deform, editing.clipId) : undefined;
  const keys = clip ? clip.tracks[channel] : deform.tracks?.[channel];
  if (findKeyframe(keys, clip ? editing!.time : t)) return 'key';
  return (clip ? (keys?.length ?? 0) > 0 : isChannelAnimated(deform, channel)) ? 'animated' : 'none';
}

const editingOf = (session: EditorSession, layerId: string): Editing => session.clipEdit.editing(layerId);

/**
 * Nouvelles valeurs de canaux pour le calque : clé dans le clip en cours d'édition (à son temps local),
 * sinon comme une propriété du calque — clé à la tête de lecture si le canal est animé, valeur de base sinon.
 */
export function setAnimatedValues(session: EditorSession, layerId: string, values: Record<DeformChannel, number>, options?: UpdateOptions): void {
  const editing = editingOf(session, layerId);
  const t = session.clock.time;
  session.actions.updateLayer(layerId, (l) => (editing ? setClipValues(l, editing.clipId, values, editing.time) : setDeformValues(l, values, t)), options);
}

/** Bouton ◇/◆ : ajoute ou retire la clé du canal (dans le clip en cours d'édition, ou sur la timeline). */
export function toggleAnimatedKey(session: EditorSession, layer: Layer, channel: DeformChannel): void {
  const editing = editingOf(session, layer.id);
  const t = session.clock.time;
  session.actions.updateLayer(layer.id, (l) => {
    if (!l.deform) return l;
    return editing ? toggleClipKeyframe(l, editing.clipId, channel, editing.time, currentChannelValue(l.deform, channel, t, editing)) : toggleDeformKeyframe(l, channel, t);
  });
}

/** Cible d'un réglage animé : un calque image (déformation) ou un groupe riggé (squelette du groupe). */
export type RigRef = { kind: 'layer'; id: string } | { kind: 'group'; id: string };

/** Comme `setAnimatedValues`, pour un calque ou un groupe (un groupe n'a pas de clips : timeline seulement). */
export function setRigValues(session: EditorSession, ref: RigRef, values: Record<DeformChannel, number>, options?: UpdateOptions): void {
  if (ref.kind === 'layer') return setAnimatedValues(session, ref.id, values, options);
  const t = session.clock.time;
  session.actions.updateGroupAnimation(ref.id, (g) => setDeformValues(g, values, t), options);
}

/** Comme `toggleAnimatedKey`, pour un calque ou un groupe. */
export function toggleRigKey(session: EditorSession, ref: RigRef, target: RigTarget, channel: DeformChannel): void {
  if (ref.kind === 'layer') return toggleAnimatedKey(session, target as Layer, channel);
  const t = session.clock.time;
  session.actions.updateGroupAnimation(ref.id, (g: Group) => toggleDeformKeyframe(g, channel, t));
}

/** Applique une opération d'édition du squelette (commune aux calques et aux groupes) à la cible. */
export function updateRigTarget(session: EditorSession, ref: RigRef, fn: <T extends RigTarget>(target: T) => T, options?: UpdateOptions): void {
  if (ref.kind === 'layer') session.actions.updateLayer(ref.id, (l) => fn(l), options);
  else session.actions.updateGroupAnimation(ref.id, (g) => fn(g), options);
}
