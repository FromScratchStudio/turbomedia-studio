import {
  addRoughSublayer,
  clearRoughSublayer,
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

interface Props {
  layer: Layer;
  stage: Stage;
  update: (fn: (layer: Layer) => Layer) => void;
  /** Masque la boîte à outils (le réglage courant reste appliqué aux prochains traits). */
  onClose: () => void;
}

/**
 * Boîte à outils du croquis (affichée sur la scène quand l'outil croquis est actif) : calque lié actif parmi
 * les cinq, outil (crayon, encre, aplat, aquarelle, gomme), type de pinceau, couleur et épaisseur.
 */
export function SketchToolbox({ layer, stage, update, onClose }: Props) {
  const rough = layer.rough;
  if (!rough) return null;
  const tool = rough.tool ?? 'pencil';
  const brush = resolveBrush(tool, rough.brush);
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
      <div className="sketch-toolbox__tools" role="radiogroup" aria-label="Outil">
        {ROUGH_TOOLS.map((t) => (
          <button
            key={t}
            type="button"
            role="radio"
            aria-checked={t === tool}
            className={t === tool ? 'active' : ''}
            title={TOOL_HINTS[t]}
            onClick={() => update((l) => setRoughTool(l, stage, t))}
          >
            <span aria-hidden="true">{TOOL_ICONS[t]}</span> {ROUGH_TOOL_LABELS[t]}
          </button>
        ))}
      </div>
      <label className="sketch-toolbox__row">
        Pinceau
        <select value={brush.id} onChange={(e) => update((l) => setRoughBrush(l, stage, e.target.value))}>
          {roughBrushesFor(tool).map((b) => (
            <option key={b.id} value={b.id}>
              {b.label}
            </option>
          ))}
        </select>
      </label>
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
