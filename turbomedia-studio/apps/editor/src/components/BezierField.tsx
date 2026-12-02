import { cubicBezier, type BezierCurve } from '@turbomedia/core';
import { Field, NumberField } from './fields';

/** Courbes de départ proposées (mêmes valeurs que les courbes usuelles en CSS / en animation). */
export const BEZIER_PRESETS: { label: string; curve: BezierCurve }[] = [
  { label: 'Douce (ease)', curve: [0.25, 0.1, 0.25, 1] },
  { label: 'Sinusoïdale', curve: [0.37, 0, 0.63, 1] },
  { label: 'Départ vif', curve: [0.16, 1, 0.3, 1] },
  { label: 'Dépassement', curve: [0.34, 1.56, 0.64, 1] },
  { label: 'Anticipation', curve: [0.36, 0, 0.66, -0.56] },
  { label: 'Élan (anticipation + dépassement)', curve: [0.68, -0.6, 0.32, 1.6] },
];

const SIZE = 120;
const PAD = 28;

/**
 * Réglage d'une courbe de Bézier (`cubic-bezier`) : courbes de départ, quatre valeurs, et tracé de la
 * courbe (temps en abscisse, valeur en ordonnée ; la zone grise est l'intervalle 0–1, la courbe peut en
 * sortir pour un dépassement ou une anticipation).
 */
export function BezierField({ value, onChange, disabled }: { value: BezierCurve; onChange: (curve: BezierCurve) => void; disabled?: boolean }) {
  const preset = BEZIER_PRESETS.find((p) => p.curve.every((v, i) => Math.abs(v - value[i]!) < 1e-6));
  const set = (i: number, v: number) => {
    const next = [...value] as BezierCurve;
    next[i] = i % 2 === 0 ? Math.min(1, Math.max(0, v)) : v;
    onChange(next);
  };
  const px = (x: number) => PAD + x * SIZE;
  const py = (y: number) => PAD + (1 - y) * SIZE;
  const path = Array.from({ length: 41 }, (_, i) => {
    const x = i / 40;
    return `${i === 0 ? 'M' : 'L'}${px(x).toFixed(1)} ${py(cubicBezier(value, x)).toFixed(1)}`;
  }).join('');
  return (
    <div className="bezier-field">
      <Field label="Courbe de départ">
        <select value={preset?.label ?? ''} disabled={disabled} onChange={(e) => onChange(BEZIER_PRESETS.find((p) => p.label === e.target.value)?.curve ?? value)}>
          {!preset && <option value="">Personnalisée</option>}
          {BEZIER_PRESETS.map((p) => (
            <option key={p.label} value={p.label}>
              {p.label}
            </option>
          ))}
        </select>
      </Field>
      <svg className="bezier-field__graph" viewBox={`0 0 ${SIZE + 2 * PAD} ${SIZE + 2 * PAD}`} role="img" aria-label="Tracé de la courbe">
        <rect x={PAD} y={PAD} width={SIZE} height={SIZE} className="bezier-field__box" />
        <line x1={px(0)} y1={py(0)} x2={px(value[0])} y2={py(value[1])} className="bezier-field__handle" />
        <line x1={px(1)} y1={py(1)} x2={px(value[2])} y2={py(value[3])} className="bezier-field__handle" />
        <path d={path} className="bezier-field__curve" />
      </svg>
      <div className="field-row">
        {(['x1', 'y1', 'x2', 'y2'] as const).map((label, i) => (
          <Field key={label} label={label}>
            <NumberField value={value[i]!} step={0.05} precision={2} min={i % 2 === 0 ? 0 : undefined} max={i % 2 === 0 ? 1 : undefined} disabled={disabled} onCommit={(v) => set(i, v)} />
          </Field>
        ))}
      </div>
    </div>
  );
}
