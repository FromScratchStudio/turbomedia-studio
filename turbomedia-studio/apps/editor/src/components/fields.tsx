import { useEffect, useRef, useState, type ReactNode } from 'react';
import { findFont, FONT_GROUPS } from './fonts';

interface NumberFieldProps {
  value: number;
  onCommit: (value: number) => void;
  step?: number;
  min?: number;
  max?: number;
  /** Nombre de décimales affichées. */
  precision?: number;
  /** Facteur d'affichage (ex. 0.001 pour afficher des ms en secondes). */
  scale?: number;
  suffix?: string;
  disabled?: boolean;
  title?: string;
}

const format = (value: number, precision: number) => String(Number(value.toFixed(precision)));

/**
 * Champ numérique validé à la sortie ou sur Entrée (une seule entrée d'historique par saisie).
 * Échap annule la saisie en cours.
 */
export function NumberField({ value, onCommit, step = 1, min, max, precision = 2, scale = 1, suffix, disabled, title }: NumberFieldProps) {
  const [draft, setDraft] = useState(() => format(value * scale, precision));
  const editing = useRef(false);

  useEffect(() => {
    if (!editing.current) setDraft(format(value * scale, precision));
  }, [value, scale, precision]);

  const commit = () => {
    editing.current = false;
    const parsed = Number(draft.replace(',', '.'));
    if (!Number.isFinite(parsed)) return setDraft(format(value * scale, precision));
    let next = parsed / scale;
    if (min !== undefined) next = Math.max(min, next);
    if (max !== undefined) next = Math.min(max, next);
    setDraft(format(next * scale, precision));
    if (Math.abs(next - value) > 1e-9) onCommit(next);
  };

  return (
    <span className="number-field" title={title}>
      <input
        type="text"
        inputMode="decimal"
        value={draft}
        disabled={disabled}
        onFocus={() => (editing.current = true)}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
          else if (e.key === 'Escape') {
            editing.current = false;
            setDraft(format(value * scale, precision));
            e.currentTarget.blur();
          } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            const delta = (e.key === 'ArrowUp' ? 1 : -1) * step * (e.shiftKey ? 10 : 1);
            setDraft(format(Number(draft.replace(',', '.')) + delta, precision));
          }
        }}
      />
      {suffix && <span className="number-field__suffix">{suffix}</span>}
    </span>
  );
}

interface TextFieldProps {
  value: string;
  onCommit: (value: string) => void;
  multiline?: boolean;
  placeholder?: string;
}

export function TextField({ value, onCommit, multiline, placeholder }: TextFieldProps) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => draft !== value && onCommit(draft);
  const common = {
    value: draft,
    placeholder,
    onChange: (e: { target: { value: string } }) => setDraft(e.target.value),
    onBlur: commit,
  };
  return multiline ? (
    <textarea rows={3} {...common} />
  ) : (
    <input type="text" {...common} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="field">
      <span className="field__label">{label}</span>
      {children}
    </label>
  );
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="inspector__section">
      <h4>{title}</h4>
      {children}
    </section>
  );
}

const CUSTOM_FONT = '__custom__';
const IMPORT_FONT = '__import__';
const FONT_FILE_ACCEPT = '.ttf,.otf,.woff,.woff2';

/**
 * Sélecteur de police : liste groupée de polices « web-safe » (voir `./fonts`) + les polices importées
 * par l'utilisateur pour ce projet (`customFonts`, le cas échéant) + une option « Importer… » qui ouvre
 * un fichier `.ttf/.otf/.woff/.woff2` local (chargé à la demande, pas embarqué dans le logiciel — voir
 * `CustomFont`) + une option « Personnalisée » qui révèle un champ CSS libre (le format reste une chaîne
 * `font-family` CSS quelconque). Zone d'aperçu intégrée, rendue dans la police sélectionnée.
 */
export function FontField({
  value,
  onCommit,
  customFonts = [],
  onImportFile,
}: {
  value: string;
  onCommit: (v: string) => void;
  customFonts?: { id: string; name: string; fontFamily: string }[];
  onImportFile?: (file: File) => void;
}) {
  const isKnown = (v: string) => Boolean(findFont(v)) || customFonts.some((f) => f.fontFamily === v);
  const [custom, setCustom] = useState(() => !isKnown(value));
  useEffect(() => setCustom(!isKnown(value)), [value, customFonts]);
  const fileInput = useRef<HTMLInputElement>(null);

  return (
    <div className="font-field">
      <select
        value={custom ? CUSTOM_FONT : value}
        onChange={(e) => {
          if (e.target.value === IMPORT_FONT) {
            fileInput.current?.click();
            return;
          }
          if (e.target.value === CUSTOM_FONT) {
            setCustom(true);
            return;
          }
          onCommit(e.target.value);
        }}
      >
        {FONT_GROUPS.map((group) => (
          <optgroup key={group.label} label={group.label}>
            {group.fonts.map((f) => (
              <option key={f.value} value={f.value}>
                {f.label}
              </option>
            ))}
          </optgroup>
        ))}
        {customFonts.length > 0 && (
          <optgroup label="Polices importées (ce projet)">
            {customFonts.map((f) => (
              <option key={f.id} value={f.fontFamily}>
                {f.name}
              </option>
            ))}
          </optgroup>
        )}
        {onImportFile && <option value={IMPORT_FONT}>⤒ Importer une police ({FONT_FILE_ACCEPT})…</option>}
        <option value={CUSTOM_FONT}>Personnalisée (CSS)…</option>
      </select>
      {onImportFile && (
        <input
          ref={fileInput}
          type="file"
          accept={FONT_FILE_ACCEPT}
          style={{ display: 'none' }}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) onImportFile(file);
          }}
        />
      )}
      {custom && <TextField value={value} onCommit={onCommit} placeholder="ex. &quot;Mon Font&quot;, sans-serif" />}
      <p className="font-field__preview" style={{ fontFamily: value }}>
        Aa Bb Cc 0123
      </p>
    </div>
  );
}

export function ColorField({ value, onCommit }: { value: string; onCommit: (v: string) => void }) {
  const transparent = value === 'transparent';
  return (
    <span className="color-field">
      <input type="color" value={transparent ? '#000000' : value.slice(0, 7)} onChange={(e) => onCommit(e.target.value)} />
      <button type="button" className={`chip${transparent ? ' chip--active' : ''}`} onClick={() => onCommit('transparent')} title="Transparent">
        ∅
      </button>
    </span>
  );
}
