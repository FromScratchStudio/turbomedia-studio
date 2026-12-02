import { rigHost, type DeformChannel, type RigTarget } from '@turbomedia/core';
import { Field, NumberField } from '../components/fields';
import { useClipEdit, useClock, useSession } from '../state/context';
import { channelKeyState, currentChannelValue, setRigValues, toggleRigKey, type RigRef } from './deformAnimation';

/**
 * Champ d'un canal animable (rotation d'un os, décalage d'un point souple, position d'une cible IK)
 * avec son bouton d'image clé ◇/◆ — même comportement que les propriétés du calque (section Animation) :
 * valeur à la tête de lecture, ou dans le clip en cours d'édition. `unit` : facteur d'affichage (px).
 * `target` : calque image déformé ou groupe riggé (`rigRef` le désigne).
 */
export function AnimatedChannelField({
  target,
  rigRef,
  channel,
  label,
  unit = 1,
  suffix,
  disabled,
}: {
  target: RigTarget;
  rigRef: RigRef;
  channel: DeformChannel;
  label: string;
  unit?: number;
  suffix?: string;
  disabled?: boolean;
}) {
  const session = useSession();
  const { time } = useClock();
  const edit = useClipEdit();
  const host = rigHost(target);
  if (!host) return null;
  const editing = rigRef.kind === 'layer' && edit.layerId === rigRef.id && edit.clipId ? { clipId: edit.clipId, time: edit.time } : null;
  const value = currentChannelValue(host, channel, time, editing);
  const state = channelKeyState(host, channel, time, editing);
  return (
    <div className="animated-field">
      <Field label={label}>
        <NumberField value={value * unit} precision={1} suffix={suffix} disabled={disabled} onCommit={(v) => setRigValues(session, rigRef, { [channel]: v / unit })} />
      </Field>
      <button
        type="button"
        disabled={disabled}
        className={`key-toggle${state === 'key' ? ' key-toggle--on' : state === 'animated' ? ' key-toggle--animated' : ''}`}
        onClick={() => toggleRigKey(session, rigRef, target, channel)}
        title={state === 'key' ? 'Supprimer l’image clé' : editing ? 'Ajouter une clé dans le clip à cet instant' : 'Ajouter une image clé à la tête de lecture'}
        aria-label={`${state === 'key' ? 'Supprimer la clé' : 'Ajouter une clé'} : ${label}`}
      >
        {state === 'key' ? '◆' : '◇'}
      </button>
    </div>
  );
}
