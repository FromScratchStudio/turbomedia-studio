import { AUDIO_FILTER_TYPES, type AudioEffects, type AudioFilterType } from '@turbomedia/core';
import { Field, NumberField, Section } from '../components/fields';

const FILTER_LABELS: Record<AudioFilterType, string> = {
  none: 'Aucun',
  lowpass: 'Passe-bas',
  highpass: 'Passe-haut',
};

/**
 * Réglages d'effets d'une chaîne audio (égaliseur, filtre, compresseur, réverbération).
 * Partagé par l'inspecteur de calque et le mixeur global : même état, deux points d'entrée.
 */
export function AudioEffectsFields({ effects, onChange }: { effects: AudioEffects; onChange: (fn: (e: AudioEffects) => AudioEffects) => void }) {
  return (
    <>
      <Section title="Égaliseur">
        <div className="field-row">
          <Field label="Graves">
            <NumberField value={effects.eq.low} step={1} precision={0} min={-24} max={24} suffix="dB" onCommit={(low) => onChange((e) => ({ ...e, eq: { ...e.eq, low } }))} />
          </Field>
          <Field label="Médiums">
            <NumberField value={effects.eq.mid} step={1} precision={0} min={-24} max={24} suffix="dB" onCommit={(mid) => onChange((e) => ({ ...e, eq: { ...e.eq, mid } }))} />
          </Field>
          <Field label="Aigus">
            <NumberField value={effects.eq.high} step={1} precision={0} min={-24} max={24} suffix="dB" onCommit={(high) => onChange((e) => ({ ...e, eq: { ...e.eq, high } }))} />
          </Field>
        </div>
      </Section>

      <Section title="Filtre">
        <Field label="Type">
          <select
            value={effects.filter.type}
            onChange={(ev) => onChange((e) => ({ ...e, filter: { ...e.filter, type: ev.target.value as AudioFilterType } }))}
          >
            {AUDIO_FILTER_TYPES.map((type) => (
              <option key={type} value={type}>
                {FILTER_LABELS[type]}
              </option>
            ))}
          </select>
        </Field>
        {effects.filter.type !== 'none' && (
          <div className="field-row">
            <Field label="Fréquence de coupure">
              <NumberField
                value={effects.filter.frequency}
                step={50}
                precision={0}
                min={20}
                max={20_000}
                suffix="Hz"
                onCommit={(frequency) => onChange((e) => ({ ...e, filter: { ...e.filter, frequency } }))}
              />
            </Field>
            <Field label="Résonance (Q)">
              <NumberField
                value={effects.filter.resonance}
                step={0.1}
                precision={1}
                min={0.1}
                max={20}
                onCommit={(resonance) => onChange((e) => ({ ...e, filter: { ...e.filter, resonance } }))}
              />
            </Field>
          </div>
        )}
      </Section>

      <Section title="Compresseur">
        <label className="checkbox">
          <input
            type="checkbox"
            checked={effects.compressor.enabled}
            onChange={(ev) => onChange((e) => ({ ...e, compressor: { ...e.compressor, enabled: ev.target.checked } }))}
          />
          Activé
        </label>
        {effects.compressor.enabled && (
          <>
            <div className="field-row">
              <Field label="Seuil">
                <NumberField
                  value={effects.compressor.threshold}
                  step={1}
                  precision={0}
                  min={-60}
                  max={0}
                  suffix="dB"
                  onCommit={(threshold) => onChange((e) => ({ ...e, compressor: { ...e.compressor, threshold } }))}
                />
              </Field>
              <Field label="Ratio">
                <NumberField
                  value={effects.compressor.ratio}
                  step={0.5}
                  precision={1}
                  min={1}
                  max={20}
                  suffix=":1"
                  onCommit={(ratio) => onChange((e) => ({ ...e, compressor: { ...e.compressor, ratio } }))}
                />
              </Field>
            </div>
            <div className="field-row">
              <Field label="Attaque">
                <NumberField
                  value={effects.compressor.attack}
                  scale={1000}
                  step={1}
                  precision={0}
                  min={0}
                  max={1}
                  suffix="ms"
                  onCommit={(attack) => onChange((e) => ({ ...e, compressor: { ...e.compressor, attack } }))}
                />
              </Field>
              <Field label="Relâchement">
                <NumberField
                  value={effects.compressor.release}
                  scale={1000}
                  step={10}
                  precision={0}
                  min={0}
                  max={2}
                  suffix="ms"
                  onCommit={(release) => onChange((e) => ({ ...e, compressor: { ...e.compressor, release } }))}
                />
              </Field>
            </div>
          </>
        )}
      </Section>

      <Section title="Réverbération">
        <div className="field-row">
          <Field label="Mix">
            <NumberField
              value={effects.reverb.mix}
              scale={100}
              step={5}
              precision={0}
              min={0}
              max={1}
              suffix="%"
              onCommit={(mix) => onChange((e) => ({ ...e, reverb: { ...e.reverb, mix } }))}
            />
          </Field>
          <Field label="Durée">
            <NumberField
              value={effects.reverb.decay}
              step={0.1}
              precision={1}
              min={0.1}
              max={8}
              suffix="s"
              onCommit={(decay) => onChange((e) => ({ ...e, reverb: { ...e.reverb, decay } }))}
            />
          </Field>
        </div>
      </Section>
    </>
  );
}
