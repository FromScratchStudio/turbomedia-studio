import {
  addRoughSublayer,
  clearRoughSublayer,
  EDITABLE_BRUSH_TOOLS,
  isRoughBlendMode,
  removeRoughSublayer,
  ROUGH_MAX_LAYERS,
  ROUGH_MIN_LAYERS,
  type BlendMode,
  roughBrushesFor,
  roughLayers,
  ROUGH_TOOLS,
  ROUGH_TOOL_LABELS,
  resolveBrush,
  setRoughActiveLayer,
  setRoughBrush,
  setRoughTool,
  updateRough,
  updateRoughSublayer,
  type Layer,
  type RoughTool,
  type Stage,
} from '@turbomedia/core';
import { BLEND_MODE_GROUPS } from './blendModes';
import { BrushEditor } from './BrushEditor';

// « Soustraction » exige un voile sur toute la scène : réservé aux calques normaux.
const SKETCH_BLEND_GROUPS = BLEND_MODE_GROUPS.map((g) => ({ ...g, modes: g.modes.filter((m) => m.mode === 'normal' || isRoughBlendMode(m.mode)) })).filter((g) => g.modes.length > 0);

const TOOL_ICONS: Record<RoughTool, string> = { pencil: '✏️', ink: '🖋', paint: '🪣', watercolor: '💧', eraser: '🧽' };
const TOOL_HINTS: Record<RoughTool, string> = {
  pencil: 'Crayon : trait fin, légèrement granuleux',
  ink: 'Encre : trait net, plein',
  paint: 'Aplat : tracez le contour d’une forme, il est refermé et rempli de la couleur',
  watercolor: 'Aquarelle : lavis translucide aux bords irréguliers, qui fonce quand on repasse',
  eraser: 'Gomme : efface les traits du calque lié actif posés avant elle',
};

/** `draw` : outils de dessin · `lasso` : sélection d'une zone · `bucket` : pot de peinture. */
export type SketchMode = 'draw' | 'lasso' | 'bucket';

export interface BucketOptions {
  /** Écart de couleur toléré (0–255) pour considérer deux pixels comme la même zone. */
  tolerance: number;
  /** Largeur (px) des trous de trait que la peinture ne traverse pas. */
  gap: number;
  /** Ce qui délimite la zone : le calque lié actif, tout le croquis, toute la scène, ou un calque précis du projet (son id). */
  source: 'sublayer' | 'sketch' | 'scene' | (string & {});
}

interface Props {
  layer: Layer;
  stage: Stage;
  update: (fn: (layer: Layer) => Layer) => void;
  mode: SketchMode;
  onModeChange: (mode: SketchMode) => void;
  bucket: BucketOptions;
  onBucketChange: (bucket: BucketOptions) => void;
  /** Calques du projet utilisables comme référence du pot de peinture. */
  referenceLayers: { id: string; name: string }[];
  /** Une sélection au lasso est-elle active ? Les traits et aplats posés sont alors coupés à cette zone. */
  hasSelection: boolean;
  onSelectionFill: () => void;
  onSelectionErase: () => void;
  onSelectionClear: () => void;
  /** Masque la boîte à outils (le réglage courant reste appliqué aux prochains traits). */
  onClose: () => void;
}

/**
 * Boîte à outils du croquis (affichée sur la scène quand l'outil croquis est actif) : calque lié actif parmi
 * les cinq, outil (crayon, encre, aplat, aquarelle, gomme), type de pinceau, couleur et épaisseur.
 */
export function SketchToolbox({ layer, stage, update, mode, onModeChange, bucket, onBucketChange, referenceLayers, hasSelection, onSelectionFill, onSelectionErase, onSelectionClear, onClose }: Props) {
  const rough = layer.rough;
  if (!rough) return null;
  const tool = rough.tool ?? 'pencil';
  const brush = resolveBrush(tool, rough.brush, rough.brushes);
  const active = rough.activeLayer ?? 0;
  const sublayers = roughLayers(rough);
  const count = (i: number) => rough.strokes.filter((s) => (s.layer ?? 0) === i).length;

  return (
    <div className="sketch-toolbox" role="group" aria-label="Boîte à outils du croquis" onPointerDown={(e) => e.stopPropagation()}>
      <div className="sketch-toolbox__title">
        <span>
          Croquis · {sublayers.length} calques liés
        </span>
        <button type="button" className="icon-button" onClick={onClose} title="Masquer la boîte à outils (bouton « 🧰 Outils » de la barre de la scène pour la rouvrir)" aria-label="Masquer la boîte à outils">
          ✕
        </button>
      </div>
      <ol className="sketch-toolbox__layers">
        {sublayers
          .map((sub, i) => ({ sub, i }))
          .reverse() // le calque 5 est dessiné au-dessus : il se lit en haut de la liste, comme dans un logiciel de dessin
          .map(({ sub, i }) => (
            <li key={i} className={i === active ? 'active' : ''}>
              <button
                type="button"
                className="sketch-toolbox__eye"
                aria-pressed={sub.visible}
                title={sub.visible ? 'Masquer ce calque' : 'Afficher ce calque'}
                onClick={() => update((l) => updateRoughSublayer(l, stage, i, { visible: !sub.visible }))}
              >
                {sub.visible ? '👁' : '—'}
              </button>
              <button
                type="button"
                className="sketch-toolbox__layer"
                aria-pressed={i === active}
                onClick={() => update((l) => setRoughActiveLayer(l, stage, i))}
                title={`Dessiner sur « ${sub.name} »`}
              >
                {i + 1}. {sub.name} <small>{count(i) > 0 ? `${count(i)}` : ''}</small>
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={sub.opacity}
                aria-label={`Opacité de « ${sub.name} »`}
                title={`Opacité ${Math.round(sub.opacity * 100)} %`}
                onChange={(e) => update((l) => updateRoughSublayer(l, stage, i, { opacity: Number(e.target.value) }))}
              />
              <button
                type="button"
                className="sketch-toolbox__clear"
                disabled={count(i) === 0}
                title="Vider ce calque"
                onClick={() => update((l) => clearRoughSublayer(l, i))}
              >
                🗑
              </button>
            </li>
          ))}
      </ol>
      <div className="sketch-toolbox__layer-actions">
        <button
          type="button"
          disabled={sublayers.length >= ROUGH_MAX_LAYERS}
          onClick={() => update((l) => addRoughSublayer(l, stage))}
          title={`Ajouter un calque lié au-dessus des autres (${sublayers.length}/${ROUGH_MAX_LAYERS})`}
        >
          ＋ Calque ({sublayers.length}/{ROUGH_MAX_LAYERS})
        </button>
        <button
          type="button"
          disabled={sublayers.length <= ROUGH_MIN_LAYERS}
          onClick={() => update((l) => removeRoughSublayer(l, stage))}
          title="Retirer le dernier calque ajouté, avec ses traits"
        >
          − Dernier calque
        </button>
      </div>
      <label className="sketch-toolbox__row">
        Fusion
        <select
          value={sublayers[active]?.blendMode ?? 'normal'}
          aria-label="Mode de fusion du calque actif"
          onChange={(e) => update((l) => updateRoughSublayer(l, stage, active, { blendMode: e.target.value as BlendMode }))}
        >
          {SKETCH_BLEND_GROUPS.map((g) => (
            <optgroup key={g.label} label={g.label}>
              {g.modes.map((m) => (
                <option key={m.mode} value={m.mode}>
                  {m.label}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </label>
      <div className="sketch-toolbox__modes" role="radiogroup" aria-label="Mode">
        {(
          [
            ['draw', '🖌 Dessin', 'Dessiner avec l’outil et le pinceau choisis'],
            ['lasso', '⭕ Lasso', 'Sélectionner une zone à main levée : ce que vous peignez ensuite reste dans cette zone'],
            ['bucket', '🪣 Pot', 'Pot de peinture : cliquez dans une zone fermée pour la remplir d’un aplat'],
          ] as const
        ).map(([m, label, hint]) => (
          <button key={m} type="button" role="radio" aria-checked={mode === m} className={mode === m ? 'active' : ''} title={hint} onClick={() => onModeChange(m)}>
            {label}
          </button>
        ))}
      </div>
      {hasSelection && (
        <div className="sketch-toolbox__selection">
          <strong>Sélection active</strong>
          <button type="button" onClick={onSelectionFill} title="Remplir la sélection de la couleur courante, sur le calque lié actif">
            Remplir
          </button>
          <button type="button" onClick={onSelectionErase} title="Effacer, sur le calque lié actif, ce qui est dans la sélection">
            Effacer
          </button>
          <button type="button" onClick={onSelectionClear} title="Désélectionner (Échap)">
            ✕
          </button>
        </div>
      )}
      {mode === 'bucket' && (
        <div className="sketch-toolbox__bucket">
          <label className="sketch-toolbox__row">
            Zone d’après
            <select value={bucket.source} onChange={(e) => onBucketChange({ ...bucket, source: e.target.value })} title="Ce qui sert de murs à la peinture">
              <option value="sublayer">Calque lié actif</option>
              <option value="sketch">Tout le croquis</option>
              <option value="scene">Toute la scène</option>
              {referenceLayers.length > 0 && (
                <optgroup label="Un calque du projet">
                  {referenceLayers.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </label>
          <label className="sketch-toolbox__row">
            Tolérance
            <input type="range" min={0} max={160} step={5} value={bucket.tolerance} onChange={(e) => onBucketChange({ ...bucket, tolerance: Number(e.target.value) })} />
            <span className="muted">{bucket.tolerance}</span>
          </label>
          <label className="sketch-toolbox__row">
            Fermeture
            <input type="range" min={0} max={8} step={1} value={bucket.gap} onChange={(e) => onBucketChange({ ...bucket, gap: Number(e.target.value) })} title="Largeur des trous de trait que la peinture ne traverse pas" />
            <span className="muted">{bucket.gap} px</span>
          </label>
          <p className="hint">La peinture va sur le calque lié actif : choisissez un calque sous vos traits pour peindre « sous » le dessin.</p>
        </div>
      )}
      <div className={`sketch-toolbox__tools${mode !== 'draw' && mode !== 'bucket' ? ' sketch-toolbox__tools--off' : ''}`} role="radiogroup" aria-label="Outil">
        {ROUGH_TOOLS.map((t) => (
          <button
            key={t}
            type="button"
            role="radio"
            aria-checked={t === tool}
            className={t === tool ? 'active' : ''}
            title={TOOL_HINTS[t]}
            onClick={() => {
              if (mode === 'lasso' || (mode === 'bucket' && t !== 'paint')) onModeChange('draw');
              update((l) => setRoughTool(l, stage, t));
            }}
          >
            <span aria-hidden="true">{TOOL_ICONS[t]}</span> {ROUGH_TOOL_LABELS[t]}
          </button>
        ))}
      </div>
      <label className="sketch-toolbox__row">
        Pinceau
        <select value={brush.id} onChange={(e) => update((l) => setRoughBrush(l, stage, e.target.value))}>
          {roughBrushesFor(tool, rough.brushes).map((b) => (
            <option key={b.id} value={b.id}>
              {b.label}
            </option>
          ))}
        </select>
      </label>
      {EDITABLE_BRUSH_TOOLS.includes(tool) && (
        <details className="sketch-toolbox__brush-editor">
          <summary>⚙ Éditeur de pinceau</summary>
          <BrushEditor layer={layer} stage={stage} update={update} />
        </details>
      )}
      {tool !== 'eraser' && (
        <label className="sketch-toolbox__row">
          Couleur
          <input type="color" value={rough.color.slice(0, 7)} onChange={(e) => update((l) => updateRough(l, stage, (r) => ({ ...r, color: e.target.value })))} />
        </label>
      )}
      {tool !== 'paint' && (
        <label className="sketch-toolbox__row">
          Taille
          <input
            type="range"
            min={1}
            max={40}
            value={rough.strokeWidth}
            onChange={(e) => update((l) => updateRough(l, stage, (r) => ({ ...r, strokeWidth: Number(e.target.value) })))}
          />
          <span className="muted">{rough.strokeWidth} px</span>
        </label>
      )}
      <p className="hint">{TOOL_HINTS[tool]}</p>
    </div>
  );
}
