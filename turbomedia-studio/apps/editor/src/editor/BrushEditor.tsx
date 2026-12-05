import { useEffect, useRef } from 'react';
import {
  brushParams,
  deleteRoughBrush,
  EDITABLE_BRUSH_TOOLS,
  isCustomBrushId,
  resolveBrush,
  saveRoughBrush,
  type Layer,
  type RoughBrushParams,
  type RoughContent,
  type RoughTool,
  type Stage,
} from '@turbomedia/core';
import { renderRough } from '@turbomedia/player';

/** Aperçu d'un pinceau : un trait en « S » rendu par le lecteur lui-même, donc fidèle à ce qui sera dessiné. */
function BrushPreview({ tool, params, color }: { tool: RoughTool; params: RoughBrushParams; color: string }) {
  const ref = useRef<SVGSVGElement>(null);
  useEffect(() => {
    if (!ref.current) return;
    const d = 'M12,42 C40,6 70,6 100,30 C130,54 160,54 188,18';
    const rough: RoughContent = {
      strokes: [{ d, color: tool === 'eraser' ? '#e63946' : color, width: 6, tool, params, layer: 0, widths: [0.3, 1, 0.8, 0.4] }],
      width: 200,
      height: 60,
      color,
      strokeWidth: 6,
      background: 'transparent',
    };
    renderRough(ref.current, rough);
  }, [tool, params, color]);
  return <svg ref={ref} className="brush-editor__preview" viewBox="0 0 200 60" width="100%" height="60" aria-label="Aperçu du pinceau" />;
}

interface SliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  format?: (v: number) => string;
  onChange: (v: number) => void;
  title?: string;
}

function Slider({ label, value, min, max, step, format = (v) => `${Math.round(v * 100)} %`, onChange, title }: SliderProps) {
  return (
    <label className="brush-editor__slider" title={title}>
      <span>{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      <output>{format(value)}</output>
    </label>
  );
}

interface Props {
  layer: Layer;
  stage: Stage;
  update: (fn: (layer: Layer) => Layer) => void;
}

/**
 * Éditeur de pinceau (crayon, encre, aquarelle, gomme) : les réglages dynamiques classiques — taille, opacité,
 * dureté, grain, irrégularité, sensibilité à la pression, effilage, stabilisation, pointe plate. Modifier un pinceau
 * du catalogue en crée aussitôt une copie personnalisée (le catalogue ne change jamais) ; un pinceau personnalisé se
 * règle, se renomme et se supprime. Les traits déjà posés gardent les réglages du moment.
 */
export function BrushEditor({ layer, stage, update }: Props) {
  const rough = layer.rough;
  if (!rough) return null;
  const tool = rough.tool ?? 'pencil';
  if (!EDITABLE_BRUSH_TOOLS.includes(tool)) {
    return <p className="hint">L’aplat n’a pas de pinceau à régler : choisissez Crayon, Encre, Aquarelle ou Gomme.</p>;
  }
  const brush = resolveBrush(tool, rough.brush, rough.brushes);
  const params = brushParams(brush);
  const custom = isCustomBrushId(brush.id);

  /** Applique un réglage : sur le pinceau personnalisé actif, ou sur une copie personnalisée du pinceau du catalogue. */
  const change = (patch: Partial<RoughBrushParams>) =>
    update((l) =>
      saveRoughBrush(l, stage, custom ? { id: brush.id, name: brush.label, tool, params: { ...params, ...patch } } : { name: `${brush.label} (perso)`, tool, params: { ...params, ...patch } }),
    );

  return (
    <div className="brush-editor">
      <BrushPreview tool={tool} params={params} color={rough.color} />
      {custom && (
        <label className="sketch-toolbox__row">
          Nom
          <input
            type="text"
            value={brush.label}
            maxLength={40}
            onChange={(e) => update((l) => saveRoughBrush(l, stage, { id: brush.id, name: e.target.value, tool, params }))}
          />
        </label>
      )}
      <Slider label="Taille ×" value={params.widthScale} min={0.1} max={6} step={0.1} format={(v) => `×${v.toFixed(1)}`} onChange={(widthScale) => change({ widthScale })} title="Multiplie l’épaisseur choisie" />
      <Slider label="Opacité" value={params.opacity} min={0.05} max={1} step={0.05} onChange={(opacity) => change({ opacity })} />
      <Slider label="Dureté" value={params.hardness} min={0} max={1} step={0.05} onChange={(hardness) => change({ hardness })} title="Bas = bord doux et flou" />
      <Slider label="Grain" value={params.grain} min={0} max={1} step={0.05} onChange={(grain) => change({ grain })} title="Granulosité du papier" />
      <Slider label="Irrégularité" value={params.wash} min={0} max={1} step={0.05} onChange={(wash) => change({ wash })} title="Bord irrégulier, comme un lavis" />
      <Slider label="Pression" value={params.pressure} min={0} max={1} step={0.05} onChange={(pressure) => change({ pressure })} title="Sensibilité de l’épaisseur à la pression du stylet" />
      <Slider label="Effilage début" value={params.taperStart} min={0} max={0.5} step={0.01} onChange={(taperStart) => change({ taperStart })} title="Longueur de la pointe d’attaque, en fraction du trait" />
      <Slider label="Effilage fin" value={params.taperEnd} min={0} max={0.5} step={0.01} onChange={(taperEnd) => change({ taperEnd })} title="Longueur de la pointe de sortie, en fraction du trait" />
      <Slider label="Stabilisation" value={params.smoothing} min={0} max={1} step={0.05} onChange={(smoothing) => change({ smoothing })} title="Lisse les tremblements du geste" />
      <Slider label="Angle de pointe" value={params.nibAngle} min={-180} max={180} step={5} format={(v) => `${v}°`} onChange={(nibAngle) => change({ nibAngle })} title="Pointe plate (calligraphie) : angle" />
      <Slider label="Rondeur" value={params.nibRoundness} min={0.1} max={1} step={0.05} onChange={(nibRoundness) => change({ nibRoundness })} title="1 = pointe ronde, bas = pointe plate" />
      <label className="sketch-toolbox__row">
        Bouts
        <select value={params.cap} onChange={(e) => change({ cap: e.target.value as RoughBrushParams['cap'] })}>
          <option value="round">Ronds</option>
          <option value="butt">Plats</option>
          <option value="square">Carrés</option>
        </select>
      </label>
      <label className="checkbox">
        <input type="checkbox" checked={params.multiply} onChange={(e) => change({ multiply: e.target.checked })} />
        Les traits se multiplient (superposition qui fonce)
      </label>
      {custom ? (
        <button type="button" onClick={() => update((l) => deleteRoughBrush(l, stage, brush.id))} title="Supprimer ce pinceau personnalisé (les traits déjà posés ne changent pas)">
          🗑 Supprimer ce pinceau
        </button>
      ) : (
        <p className="hint">Réglez un curseur : une copie personnalisée de « {brush.label} » est créée.</p>
      )}
    </div>
  );
}
