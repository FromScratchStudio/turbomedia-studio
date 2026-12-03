import { useState } from 'react';
import {
  buildMeshGeometry,
  findAsset,
  MAX_MESH_DIVISIONS,
  MAX_SOFT_RADIUS,
  MIN_SOFT_RADIUS,
  enableDeform,
  removeDeform,
  removeDeformer,
  resetDeform,
  resetVertices,
  setMeshCull,
  setMeshDensity,
  softChannel,
  updateSoftDeformer,
  type Layer,
} from '@turbomedia/core';
import { Field, NumberField, Section } from '../components/fields';
import { notifyError } from '../components/notify';
import { computeTransparentCells } from '../services/meshTrim';
import { useEditor, useSession, useWarpTool } from '../state/context';
import { AnimatedChannelField } from './AnimatedChannelField';
import { setAnimatedValues } from './deformAnimation';

/**
 * Réglages de la déformation d'un calque image : activation, densité du maillage, découpage des zones
 * transparentes, mode d'édition et point sélectionné. La manipulation elle-même se fait sur la scène
 * (outil « 🕸 Déformer », voir `WarpOverlay`).
 */
export function DeformSection({ layer }: { layer: Layer }) {
  const session = useSession();
  const { actions, store, assetUrls, warp } = session;
  const tool = useWarpTool();
  const project = useEditor((s) => s.project);
  const [trimming, setTrimming] = useState(false);
  const asset = findAsset(project, layer.assetId);
  const deform = layer.deform;
  const update = (fn: (l: Layer) => Layer, options?: { record?: boolean }) => actions.updateLayer(layer.id, fn, options);

  if (!deform) {
    return (
      <Section title="Déformation">
        <p className="hint">Rendez l’image déformable pour plier, étirer ou animer localement le dessin à l’aide d’un maillage.</p>
        <button
          type="button"
          disabled={layer.locked}
          onClick={() => {
            const aspect = asset?.width && asset.height ? asset.width / asset.height : layer.props.width / Math.max(1, layer.props.height);
            update((l) => enableDeform(l, aspect));
            warp.set({ active: true });
          }}
        >
          🕸 Rendre déformable
        </button>
      </Section>
    );
  }

  const geometry = buildMeshGeometry(deform.mesh);

  /**
   * Recalcule le découpage des zones transparentes pour la grille courante. `record: false` : rattaché à
   * l'étape d'annulation précédente (changement de densité ou bascule de l'option), dont il est la suite.
   */
  const recomputeCull = async (cols: number, rows: number, record: boolean) => {
    if (!asset) return;
    setTrimming(true);
    try {
      const cull = await computeTransparentCells(assetUrls.resolve(asset), cols, rows);
      // La grille a pu changer pendant le calcul : on n'applique le résultat que s'il la concerne toujours.
      const current = store.getState().project.sequences.flatMap((s) => s.layers).find((l) => l.id === layer.id)?.deform?.mesh;
      if (current?.cols === cols && current.rows === rows) update((l) => setMeshCull(l, true, cull), { record });
    } catch (error) {
      notifyError(error, 'Analyse de la transparence');
    } finally {
      setTrimming(false);
    }
  };

  const setDensity = (cols: number, rows: number) => {
    update((l) => setMeshDensity(l, cols, rows));
    if (deform.mesh.trim) void recomputeCull(Math.round(cols), Math.round(rows), false);
  };

  const selectedSoft = deform.deformers.find((d) => d.id === tool.selectedDeformerId);
  const disabled = layer.locked;

  return (
    <Section title="Déformation">
      <div className="field-row">
        <Field label="Colonnes">
          <NumberField value={deform.mesh.cols} min={1} max={MAX_MESH_DIVISIONS} step={1} precision={0} disabled={disabled} onCommit={(cols) => setDensity(cols, deform.mesh.rows)} />
        </Field>
        <Field label="Lignes">
          <NumberField value={deform.mesh.rows} min={1} max={MAX_MESH_DIVISIONS} step={1} precision={0} disabled={disabled} onCommit={(rows) => setDensity(deform.mesh.cols, rows)} />
        </Field>
      </div>
      <label className="checkbox" title="Retire du maillage les cellules entièrement transparentes : moins de points à manipuler et à dessiner">
        <input
          type="checkbox"
          checked={deform.mesh.trim}
          disabled={disabled || trimming || !asset}
          onChange={(e) => {
            if (e.target.checked) {
              update((l) => setMeshCull(l, true, undefined));
              void recomputeCull(deform.mesh.cols, deform.mesh.rows, false);
            } else update((l) => setMeshCull(l, false, undefined));
          }}
        />
        Ignorer les zones transparentes {trimming && '(analyse…)'}
      </label>
      <p className="hint">
        {geometry.vertexCount} sommets · {geometry.triangleCount} triangles
        {deform.mesh.cull ? ` · ${deform.mesh.cull.length} cellule(s) transparente(s) retirée(s)` : ''}
      </p>

      <div className="button-row">
        <button type="button" className={tool.active ? 'active' : ''} disabled={disabled} onClick={() => (tool.active ? warp.deactivate() : warp.set({ active: true }))}>
          {tool.active ? '✓ Édition sur la scène' : '🕸 Éditer sur la scène'}
        </button>
      </div>
      <Field label="Mode">
        <select value={tool.mode} onChange={(e) => warp.setMode(e.target.value as 'direct' | 'soft')}>
          <option value="direct">Points du maillage (précis)</option>
          <option value="soft">Points souples (organique)</option>
        </select>
      </Field>

      {tool.mode === 'direct' ? (
        <>
          <p className="hint">
            Cliquez un sommet (Maj+clic : plusieurs) puis glissez ; glissez dans le vide pour sélectionner par rectangle. Flèches : déplacement fin (Maj ×10). Suppr : remettre
            la sélection au repos. Échap : désélectionner.
          </p>
          <div className="button-row">
            <button type="button" disabled={disabled || tool.selectedVertices.length === 0} onClick={() => update((l) => resetVertices(l, tool.selectedVertices))}>
              Remettre au repos ({tool.selectedVertices.length})
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="hint">
            Glissez sur l’image pour poser un point et tirer la matière autour ; glissez un point existant pour le reprendre. Alt+clic ou Suppr : retirer le point. {deform.deformers.length}{' '}
            point(s).
          </p>
          <Field label={selectedSoft ? 'Rayon du point sélectionné' : 'Rayon des nouveaux points'}>
            <NumberField
              value={(selectedSoft ? selectedSoft.radius : tool.defaultRadius) * 100}
              min={MIN_SOFT_RADIUS * 100}
              max={MAX_SOFT_RADIUS * 100}
              step={1}
              precision={0}
              suffix="%"
              disabled={disabled}
              title="En pourcentage de la hauteur de l’image"
              onCommit={(pct) => {
                const radius = pct / 100;
                if (selectedSoft) update((l) => updateSoftDeformer(l, selectedSoft.id, { radius }));
                else warp.set({ defaultRadius: Math.min(MAX_SOFT_RADIUS, Math.max(MIN_SOFT_RADIUS, radius)) });
              }}
            />
          </Field>
          {selectedSoft && (
            <>
              <p className="hint">Décalage du point sélectionné (px de l’image) ; ◆ : image clé, comme les os.</p>
              <AnimatedChannelField target={layer} rigRef={{ kind: 'layer', id: layer.id }} channel={softChannel(selectedSoft.id, 'dx')} label="Décalage X" unit={asset?.width || layer.props.width} disabled={disabled} />
              <AnimatedChannelField target={layer} rigRef={{ kind: 'layer', id: layer.id }} channel={softChannel(selectedSoft.id, 'dy')} label="Décalage Y" unit={asset?.height || layer.props.height} disabled={disabled} />
            </>
          )}
          {selectedSoft && (
            <div className="button-row">
              <button type="button" disabled={disabled} onClick={() => setAnimatedValues(session, layer.id, { [softChannel(selectedSoft.id, 'dx')]: 0, [softChannel(selectedSoft.id, 'dy')]: 0 })}>
                Remettre au repos
              </button>
              <button
                type="button"
                disabled={disabled}
                onClick={() => {
                  update((l) => removeDeformer(l, selectedSoft.id));
                  warp.set({ selectedDeformerId: null });
                }}
              >
                Retirer le point
              </button>
            </div>
          )}
        </>
      )}

      <div className="button-row">
        <button type="button" disabled={disabled} onClick={() => update(resetDeform)} title="Annule toute la déformation (sommets et points souples), garde le maillage">
          ⟲ Tout réinitialiser
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={() => {
            warp.deactivate();
            update(removeDeform);
          }}
          title="Retire le maillage : l’image redevient une image simple"
        >
          ✕ Retirer
        </button>
      </div>
    </Section>
  );
}
