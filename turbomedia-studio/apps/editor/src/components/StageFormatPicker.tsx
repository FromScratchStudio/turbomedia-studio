import { useState } from 'react';
import { Field } from './fields';
import { ALL_STAGE_FORMATS, findStageFormat, sizeForCustomRatio, STAGE_FORMAT_GROUPS } from './stageFormats';

export interface Size {
  width: number;
  height: number;
}

/**
 * Sélecteur de format de scène : ratios courants, formats papier (A4/A5/B5…), permutation
 * portrait/paysage et ratio personnalisé. Les champs largeur/hauteur restent à la charge de
 * l'appelant pour l'ajustement fin ; ce composant ne fait que proposer des raccourcis.
 */
export function StageFormatPicker({ width, height, onChange }: { width: number; height: number; onChange: (size: Size) => void }) {
  const [ratioInput, setRatioInput] = useState('');
  const current = findStageFormat(width, height);
  const customRatioSize = sizeForCustomRatio(ratioInput, { width, height });

  const applyFormat = (id: string) => {
    const format = ALL_STAGE_FORMATS.find((f) => f.id === id);
    if (format) onChange({ width: format.width, height: format.height });
  };

  return (
    <>
      <Field label="Format">
        <select value={current?.id ?? 'custom'} onChange={(e) => applyFormat(e.target.value)}>
          {!current && <option value="custom">Personnalisé — {width} × {height}</option>}
          {STAGE_FORMAT_GROUPS.map((group) => (
            <optgroup key={group.label} label={group.label}>
              {group.formats.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </Field>
      <div className="button-row">
        <button type="button" onClick={() => onChange({ width: height, height: width })} title="Permuter largeur et hauteur">
          ⇄ Portrait / Paysage
        </button>
      </div>
      <Field label="Ratio personnalisé (ex. 5:4)">
        <div className="field-row">
          <input
            type="text"
            value={ratioInput}
            placeholder="5:4"
            onChange={(e) => setRatioInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && customRatioSize) onChange(customRatioSize);
            }}
          />
          <button type="button" disabled={!customRatioSize} onClick={() => customRatioSize && onChange(customRatioSize)}>
            Appliquer
          </button>
        </div>
      </Field>
    </>
  );
}
