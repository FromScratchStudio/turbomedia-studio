import { useEffect } from 'react';
import {
  addClip,
  DEFAULT_BEZIER,
  EASINGS,
  findClip,
  findKeyframe,
  MAX_CLIP_SPEED,
  MIN_CLIP_SPEED,
  removeClip,
  removeClipKeyframesAt,
  setAutoplayClip,
  setClipKeyframesEaseAt,
  trackTimes,
  updateClip,
  type Easing,
  type Layer,
} from '@turbomedia/core';
import { BezierField } from '../components/BezierField';
import { EASING_LABELS } from '../components/easing';
import { Field, NumberField, Section, TextField } from '../components/fields';
import { formatTime } from '../components/format';
import { useClipEdit, useSession } from '../state/context';

/**
 * Clips d'une image déformée : animations autonomes des os et des points souples (respiration,
 * salut…), jouées par le lecteur indépendamment de la timeline — y compris quand la séquence attend un
 * clic. Pendant l'édition d'un clip, la scène le montre à son temps local et chaque réglage d'un os
 * (outil 🦴, mode Poser) ou d'un point souple (outil 🕸) crée une clé dans le clip.
 */
export function ClipSection({ layer }: { layer: Layer }) {
  const session = useSession();
  const { actions, clipEdit, rig, warp } = session;
  const edit = useClipEdit();
  const deform = layer.deform!;
  const clips = deform.clips ?? [];
  const editing = edit.layerId === layer.id ? findClip(deform, edit.clipId ?? '') : undefined;
  const update = (fn: (l: Layer) => Layer, options?: { record?: boolean }) => actions.updateLayer(layer.id, fn, options);
  const disabled = layer.locked;

  // Aperçu en lecture : le temps local avance à la vitesse du clip, en boucle ou jusqu'à la fin.
  useEffect(() => {
    if (!edit.playing || !editing) return;
    let last = performance.now();
    let id = requestAnimationFrame(function frame(now) {
      const dt = Math.min(100, now - last);
      last = now;
      const s = clipEdit.getSnapshot();
      let time = s.time + dt * editing.speed;
      if (time >= editing.duration) {
        if (editing.loop) time %= editing.duration;
        else {
          clipEdit.set({ time: editing.duration, playing: false });
          return;
        }
      }
      clipEdit.set({ time });
      id = requestAnimationFrame(frame);
    });
    return () => cancelAnimationFrame(id);
  }, [edit.playing, editing, clipEdit]);

  const times = editing ? trackTimes(editing.tracks) : [];
  const keyAtTime = editing ? Object.values(editing.tracks).map((keys) => findKeyframe(keys, edit.time)).find(Boolean) : undefined;

  return (
    <Section title="Clips d’animation">
      <p className="hint">
        Animations autonomes des os et des points souples, jouées par le lecteur indépendamment de la timeline — même quand la séquence attend un clic. Le clip de fond
        tourne en boucle dès que l’image est à l’écran ; les autres se lancent par programme (<code>player.playClip(…)</code>) en attendant les déclencheurs (clic,
        survol…) de l’étape suivante.
      </p>
      {clips.length > 0 && (
        <ul className="bone-list" aria-label="Clips">
          {clips.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                className={c.id === editing?.id ? 'bone-list__item active' : 'bone-list__item'}
                onClick={() => (c.id === editing?.id ? clipEdit.close() : clipEdit.open(layer.id, c.id))}
                title={c.id === editing?.id ? 'Terminer l’édition de ce clip' : 'Éditer ce clip'}
              >
                {c.id === editing?.id ? '✎ ' : ''}
                {c.name}
                <span className="muted">
                  {' '}
                  · {formatTime(c.duration)}
                  {c.loop ? ' · boucle' : ''}
                </span>
                {deform.autoplayClipId === c.id && <span className="bone-list__posed" title="Clip de fond">● fond</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="button-row">
        <button
          type="button"
          disabled={disabled}
          onClick={() => {
            let id: string | undefined;
            update((l) => {
              const added = addClip(l);
              id = added.id;
              return added.layer;
            });
            if (id) clipEdit.open(layer.id, id);
          }}
        >
          ＋ Nouveau clip
        </button>
      </div>

      {editing && (
        <div className="bone-props">
          <Field label="Nom">
            <TextField value={editing.name} onCommit={(name) => update((l) => updateClip(l, editing.id, { name }))} />
          </Field>
          <div className="field-row">
            <Field label="Durée">
              <NumberField value={editing.duration} scale={0.001} precision={2} step={0.1} min={0.01} suffix="s" disabled={disabled} onCommit={(v) => update((l) => updateClip(l, editing.id, { duration: v * 1000 }))} />
            </Field>
            <Field label="Vitesse">
              <NumberField value={editing.speed} precision={2} step={0.1} min={MIN_CLIP_SPEED} max={MAX_CLIP_SPEED} suffix="×" disabled={disabled} onCommit={(v) => update((l) => updateClip(l, editing.id, { speed: v }))} />
            </Field>
          </div>
          <Field label="Transition d’entrée">
            <NumberField
              value={editing.blendIn}
              scale={0.001}
              precision={2}
              step={0.05}
              min={0}
              suffix="s"
              disabled={disabled}
              title="Fondu depuis l’état précédent (timeline ou autre clip) quand ce clip démarre"
              onCommit={(v) => update((l) => updateClip(l, editing.id, { blendIn: v * 1000 }))}
            />
          </Field>
          <label className="checkbox">
            <input type="checkbox" checked={editing.loop} disabled={disabled} onChange={(e) => update((l) => updateClip(l, editing.id, { loop: e.target.checked }))} />
            En boucle
          </label>
          <label className="checkbox" title="Joué automatiquement, en boucle de fond, dès que l’image est à l’écran ; un clip lancé par programme lui rend la main à sa fin">
            <input
              type="checkbox"
              checked={deform.autoplayClipId === editing.id}
              disabled={disabled}
              onChange={(e) => update((l) => setAutoplayClip(l, e.target.checked ? editing.id : undefined))}
            />
            Clip de fond (lecture automatique)
          </label>

          <div className="clip-scrubber">
            <button type="button" onClick={() => clipEdit.set({ playing: !edit.playing, time: !edit.playing && edit.time >= editing.duration ? 0 : edit.time })} title="Aperçu du clip sur la scène">
              {edit.playing ? '⏸' : '▶'}
            </button>
            <input
              type="range"
              aria-label="Temps du clip"
              min={0}
              max={editing.duration}
              step={10}
              value={Math.min(edit.time, editing.duration)}
              onChange={(e) => clipEdit.set({ time: Number(e.target.value), playing: false })}
            />
            <span className="muted">{formatTime(edit.time)}</span>
          </div>
          <div className="clip-keys" aria-label="Clés du clip">
            {times.map((t) => (
              <button key={t} type="button" className={Math.abs(t - edit.time) < 1 ? 'key-toggle key-toggle--on' : 'key-toggle'} onClick={() => clipEdit.set({ time: t, playing: false })} title={`Aller à la clé ${formatTime(t)}`}>
                ◆ {formatTime(t)}
              </button>
            ))}
            {times.length === 0 && <span className="hint">Aucune clé : posez un os ou tirez un point souple pour en créer une à cet instant.</span>}
          </div>
          <div className="button-row">
            <button type="button" onClick={() => rig.set({ active: true, mode: 'pose' })} disabled={disabled || !deform.skeleton} title="Outil Squelette, mode Poser">
              🦴 Poser les os
            </button>
            <button type="button" onClick={() => warp.set({ active: true, mode: 'soft' })} disabled={disabled} title="Outil Déformer, points souples">
              🕸 Points souples
            </button>
          </div>
          {keyAtTime && (
            <>
              <Field label="Courbe vers la clé suivante">
                <select value={keyAtTime.ease} disabled={disabled} onChange={(e) => update((l) => setClipKeyframesEaseAt(l, editing.id, edit.time, e.target.value as Easing))}>
                  {EASINGS.map((e) => (
                    <option key={e} value={e}>
                      {EASING_LABELS[e]}
                    </option>
                  ))}
                </select>
              </Field>
              {keyAtTime.ease === 'bezier' && (
                <BezierField value={keyAtTime.bezier ?? DEFAULT_BEZIER} disabled={disabled} onChange={(curve) => update((l) => setClipKeyframesEaseAt(l, editing.id, edit.time, 'bezier', curve))} />
              )}
              <div className="button-row">
                <button type="button" disabled={disabled} onClick={() => update((l) => removeClipKeyframesAt(l, editing.id, edit.time))}>
                  Supprimer les clés à {formatTime(edit.time)}
                </button>
              </div>
            </>
          )}
          <div className="button-row">
            <button type="button" onClick={() => clipEdit.close()}>
              ✓ Terminer l’édition
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={() => {
                clipEdit.close();
                update((l) => removeClip(l, editing.id));
              }}
            >
              ✕ Supprimer le clip
            </button>
          </div>
        </div>
      )}
    </Section>
  );
}
