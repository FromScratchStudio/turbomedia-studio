import { computeLayerStateInSequence, type Layer } from '@turbomedia/core';
import { selectSequence, useClock, useEditor } from '../state/context';

/**
 * Contour (« fourmis marchantes ») de la sélection au lasso d'un croquis, posé sur le cadre du calque comme la
 * sélection ordinaire : il suit le calque s'il bouge, tourne ou change d'échelle. `d` est en coordonnées du croquis.
 */
export function SketchSelectionOverlay({ layer, d, zoom }: { layer: Layer; d: string; zoom: number }) {
  const sequence = useEditor(selectSequence);
  const { time } = useClock();
  const rough = layer.rough;
  if (!rough) return null;
  const s = computeLayerStateInSequence(sequence, layer, time);
  if (!s.active) return null;
  return (
    <div
      className="sketch-selection"
      style={{ width: s.width * zoom, height: s.height * zoom, transform: `translate(${s.x * zoom}px, ${s.y * zoom}px) rotate(${s.rotation}deg) scale(${s.scale})` }}
    >
      <svg viewBox={`0 0 ${rough.width} ${rough.height}`} preserveAspectRatio="none" width="100%" height="100%">
        <path d={d} fillRule="evenodd" className="sketch-selection__fill" />
        <path d={d} fillRule="evenodd" className="sketch-selection__ants" />
      </svg>
    </div>
  );
}
