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
import { SELECTION_OP_LABELS, type SelectionOp } from '../components/selectionMask';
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

/** Lasso à main levée, lasso magnétique (suit les bords), baguette magique (zone de couleur). */
export type LassoKind = 'free' | 'magnetic' | 'wand';

export const LASSO_KINDS: readonly { kind: LassoKind; icon: string; label: string; hint: string }[] = [
  { kind: 'free', icon: '⭕', label: 'Main levée', hint: 'Tracez le contour de la zone à main levée' },
  { kind: 'magnetic', icon: '🧲', label: 'Magnétique', hint: 'Cliquez pour commencer, puis longez un bord : le contour s’y accroche. Clic = ancre, Retour arrière = retirer la dernière ancre, double-clic / Entrée / clic sur le départ = fermer, Échap = annuler' },
  { kind: 'wand', icon: '🪄', label: 'Baguette', hint: 'Cliquez dans une zone : sélectionne les pixels de couleur proche' },
];

export interface SelectionOptions {
  kind: LassoKind;
  /** Opération par défaut ; Maj (ajouter) et Alt (soustraire) la remplacent le temps d'un geste. */
  op: SelectionOp;
  /** Baguette : écart de couleur toléré (0–255). */
  tolerance: number;
  /** Baguette : zone d'un seul tenant autour du clic (sinon toute la couleur, partout). */
  contiguous: boolean;
  /** Image analysée (baguette, lasso magnétique) : mêmes choix que le pot de peinture (`BucketOptions.source`). */
  source: BucketOptions['source'];
  /** Lasso magnétique : rayon d'accroche au bord le plus net (px). */
  width: number;
  /** Lasso magnétique : distance entre deux ancres posées automatiquement (px ; 0 = au clic seulement). */
  frequency: number;
}

export const DEFAULT_SELECTION_OPTIONS: SelectionOptions = { kind: 'free', op: 'replace', tolerance: 32, contiguous: true, source: 'sketch', width: 10, frequency: 60 };

/** Liste des images de référence (pot, baguette, lasso magnétique) ; `sublayer` : seulement si l'outil sait l'analyser. */
function SourceSelect({ value, onChange, referenceLayers, sublayer, title }: { value: string; onChange: (v: string) => void; referenceLayers: { id: string; name: string }[]; sublayer: boolean; title: string }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} title={title}>
      {sublayer && <option value="sublayer">Calque lié actif</option>}
      <option value="sketch">{sublayer ? 'Tout le croquis' : 'Ce croquis'}</option>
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
  );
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
  /** Résumé de la sélection (« 2 zones ») ; absent : pas de sélection. */
  selectionSummary?: string;
  selection: SelectionOptions;
  onSelectionOptionsChange: (options: SelectionOptions) => void;
  /** Un contour magnétique est en cours de tracé. */
  magneticDrafting?: boolean;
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
export function SketchToolbox({ layer, stage, update, mode, onModeChange, bucket, onBucketChange, referenceLayers, hasSelection, selectionSummary, selection, onSelectionOptionsChange, magneticDrafting, onSelectionFill, onSelectionErase, onSelectionClear, onClose }: Props) {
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
            ['lasso', '⭕ Sélection', 'Sélectionner une ou plusieurs zones (lasso, lasso magnétique, baguette magique) : ce que vous peignez ensuite reste dans la sélection'],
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
          <strong>Sélection{selectionSummary ? ` · ${selectionSummary}` : ' active'}</strong>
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
      {mode === 'lasso' && (
        <div className="sketch-toolbox__lasso">
          <div className="sketch-toolbox__modes" role="radiogroup" aria-label="Type de sélection">
            {LASSO_KINDS.map(({ kind, icon, label, hint }) => (
              <button
                key={kind}
                type="button"
                role="radio"
                aria-checked={selection.kind === kind}
                className={selection.kind === kind ? 'active' : ''}
                title={hint}
                onClick={() => onSelectionOptionsChange({ ...selection, kind })}
              >
                {icon} {label}
              </button>
            ))}
          </div>
          <div className="sketch-toolbox__modes" role="radiogroup" aria-label="Combinaison avec la sélection précédente">
            {(Object.keys(SELECTION_OP_LABELS) as SelectionOp[]).map((op) => (
              <button
                key={op}
                type="button"
                role="radio"
                aria-checked={selection.op === op}
                className={selection.op === op ? 'active' : ''}
                title={SELECTION_OP_LABELS[op].hint}
                onClick={() => onSelectionOptionsChange({ ...selection, op })}
              >
                {SELECTION_OP_LABELS[op].icon} {SELECTION_OP_LABELS[op].label}
              </button>
            ))}
          </div>
          {selection.kind !== 'free' && (
            <label className="sketch-toolbox__row">
              {selection.kind === 'wand' ? 'Couleurs de' : 'Bords de'}
              <SourceSelect
                value={selection.kind === 'magnetic' && selection.source === 'sublayer' ? 'sketch' : selection.source}
                onChange={(source) => onSelectionOptionsChange({ ...selection, source })}
                referenceLayers={referenceLayers}
                sublayer={selection.kind === 'wand'}
                title={selection.kind === 'wand' ? 'Image dont la baguette compare les couleurs' : 'Image dont le lasso suit les bords'}
              />
            </label>
          )}
          {selection.kind === 'wand' && (
            <>
              <label className="sketch-toolbox__row">
                Tolérance
                <input type="range" min={0} max={160} step={2} value={selection.tolerance} onChange={(e) => onSelectionOptionsChange({ ...selection, tolerance: Number(e.target.value) })} />
                <span className="muted">{selection.tolerance}</span>
              </label>
              <label className="checkbox" title="Décoché : sélectionne cette couleur partout dans l’image, y compris dans des zones séparées">
                <input type="checkbox" checked={selection.contiguous} onChange={(e) => onSelectionOptionsChange({ ...selection, contiguous: e.target.checked })} />
                Zone contiguë seulement
              </label>
            </>
          )}
          {selection.kind === 'magnetic' && (
            <>
              <label className="sketch-toolbox__row">
                Largeur
                <input type="range" min={1} max={40} step={1} value={selection.width} onChange={(e) => onSelectionOptionsChange({ ...selection, width: Number(e.target.value) })} title="Distance à laquelle le contour s’accroche au bord le plus net" />
                <span className="muted">{selection.width} px</span>
              </label>
              <label className="sketch-toolbox__row">
                Fréquence
                <input type="range" min={0} max={150} step={5} value={selection.frequency} onChange={(e) => onSelectionOptionsChange({ ...selection, frequency: Number(e.target.value) })} title="Distance entre deux ancres posées automatiquement (0 : seulement au clic)" />
                <span className="muted">{selection.frequency === 0 ? 'au clic' : `${selection.frequency} px`}</span>
              </label>
            </>
          )}
          <p className="hint">
            {magneticDrafting
              ? 'Clic = ancre · Retour arrière = retirer · double-clic, Entrée ou clic sur le départ = fermer · Échap = annuler'
              : 'Maj : ajouter · Alt : soustraire (le temps d’un geste). Plusieurs zones séparées peuvent être sélectionnées ensemble.'}
          </p>
        </div>
      )}
      {mode === 'bucket' && (
        <div className="sketch-toolbox__bucket">
          <label className="sketch-toolbox__row">
            Zone d’après
            <SourceSelect value={bucket.source} onChange={(source) => onBucketChange({ ...bucket, source })} referenceLayers={referenceLayers} sublayer title="Ce qui sert de murs à la peinture" />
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
