import { useState } from 'react';
import { findKeyframe, getAudioEffects, samplePropertyAt, toggleKeyframe, updateAudioEffects, type Layer } from '@turbomedia/core';
import { Dialog } from '../components/Dialog';
import { ASSET_ICONS } from '../components/format';
import { selectSequence, useClock, useEditor, useSession } from '../state/context';
import { AudioEffectsFields } from './AudioEffectsFields';

/**
 * Panneau de mixe global : un canal par calque audio/vidéo de la séquence courante, avec
 * volume et pan réglables (animables dans le temps comme les autres propriétés) et une
 * chaîne d'effets indépendante par piste.
 */
export function MixerPanel({ onClose }: { onClose: () => void }) {
  const sequence = useEditor(selectSequence);
  const channels = sequence.layers.filter((l) => l.kind === 'audio' || l.kind === 'video');

  return (
    <Dialog title="Mixeur audio" onClose={onClose} wide className="mixer-dialog">
      {channels.length === 0 ? (
        <p className="hint">Aucune piste audio ou vidéo dans cette séquence.</p>
      ) : (
        <div className="mixer">
          {channels.map((layer) => (
            <MixerChannel key={layer.id} layer={layer} />
          ))}
        </div>
      )}
    </Dialog>
  );
}

function MixerChannel({ layer }: { layer: Layer }) {
  const { store, actions } = useSession();
  const { time } = useClock();
  const [effectsOpen, setEffectsOpen] = useState(false);
  const update = (fn: (l: Layer) => Layer) => actions.updateLayer(layer.id, fn);

  const startDrag = () => store.checkpoint();
  const commit = (prop: 'volume' | 'pan', percent: number) => actions.setValues(layer.id, { [prop]: percent / 100 }, { record: false });
  const hasKey = (prop: 'volume' | 'pan') => Boolean(findKeyframe(layer.tracks[prop], time));

  return (
    <div className="mixer__channel">
      <div className="mixer__header">
        <span className="tl-kind">{ASSET_ICONS[layer.kind]}</span>
        <span className="mixer__name" title={layer.name}>
          {layer.name}
        </span>
        <button
          type="button"
          className={`icon-button${layer.muted ? ' icon-button--active' : ''}`}
          onClick={() => update((l) => ({ ...l, muted: !l.muted }))}
          title={layer.muted ? 'Réactiver le son' : 'Muet'}
        >
          {layer.muted ? '🔇' : '🔊'}
        </button>
      </div>

      <div className="mixer__fader">
        <span className="mixer__fader-label">Volume</span>
        <input
          type="range"
          min={0}
          max={100}
          value={Math.round(samplePropertyAt(layer, 'volume', time) * 100)}
          onPointerDown={startDrag}
          onChange={(e) => commit('volume', Number(e.target.value))}
        />
        <span className="mixer__fader-value">{Math.round(samplePropertyAt(layer, 'volume', time) * 100)}%</span>
        <button
          type="button"
          className={`key-toggle${hasKey('volume') ? ' key-toggle--on' : ''}`}
          onClick={() => update((l) => toggleKeyframe(l, 'volume', time))}
          title={hasKey('volume') ? 'Supprimer l’image clé' : 'Ajouter une image clé à la tête de lecture (progression dans le temps)'}
        >
          {hasKey('volume') ? '◆' : '◇'}
        </button>
      </div>

      <div className="mixer__fader">
        <span className="mixer__fader-label">Pan</span>
        <input
          type="range"
          min={-100}
          max={100}
          value={Math.round(samplePropertyAt(layer, 'pan', time) * 100)}
          onPointerDown={startDrag}
          onChange={(e) => commit('pan', Number(e.target.value))}
        />
        <span className="mixer__fader-value">{Math.round(samplePropertyAt(layer, 'pan', time) * 100)}%</span>
        <button
          type="button"
          className={`key-toggle${hasKey('pan') ? ' key-toggle--on' : ''}`}
          onClick={() => update((l) => toggleKeyframe(l, 'pan', time))}
          title={hasKey('pan') ? 'Supprimer l’image clé' : 'Ajouter une image clé à la tête de lecture'}
        >
          {hasKey('pan') ? '◆' : '◇'}
        </button>
      </div>

      <button type="button" className="mixer__effects-toggle" onClick={() => setEffectsOpen((o) => !o)}>
        {effectsOpen ? '▾' : '▸'} Effets
      </button>
      {effectsOpen && <AudioEffectsFields effects={getAudioEffects(layer)} onChange={(fn) => update((l) => updateAudioEffects(l, fn))} />}
    </div>
  );
}
