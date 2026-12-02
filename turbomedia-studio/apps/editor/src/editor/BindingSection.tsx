import {
  boneDepths,
  boneEnds,
  bonesInTreeOrder,
  boneWorlds,
  bindingBones,
  computeLayerState,
  distanceToSegment,
  enableDeform,
  findAsset,
  MAX_BONE_INFLUENCES,
  setLayerBinding,
  type Group,
  type Layer,
} from '@turbomedia/core';
import { Section } from '../components/fields';
import { useClock, useEditor, useSession } from '../state/context';
import { boneColor } from './rigGeometry';

/**
 * Rattachement d'un calque aux os du squelette de son groupe (cas multicouche). Un os : le calque le
 * suit comme une pièce rigide. Plusieurs os (image) : son maillage se plie entre eux, comme une
 * articulation souple. La place actuelle du calque est sa place quand les os sont au repos.
 */
export function BindingSection({ layer, group }: { layer: Layer; group: Group }) {
  const { actions } = useSession();
  const { time } = useClock();
  const project = useEditor((s) => s.project);
  const skeleton = group.rig!.skeleton;
  const bound = bindingBones(layer, skeleton);
  const depths = boneDepths(skeleton);
  const disabled = layer.locked;

  const setBones = (ids: string[]) =>
    actions.updateLayer(layer.id, (l) => {
      // Une image pliée entre plusieurs os a besoin d'un maillage : il est créé au besoin.
      let next = l;
      if (ids.length >= 2 && l.kind === 'image' && !l.deform) {
        const asset = findAsset(project, l.assetId);
        next = enableDeform(l, asset?.width && asset.height ? asset.width / asset.height : l.props.width / Math.max(1, l.props.height));
      }
      return setLayerBinding(next, ids);
    });

  /** Os dont le segment (au repos) passe le plus près du centre du calque. */
  const nearest = () => {
    const s = computeLayerState(layer, time);
    const cx = s.x + s.width / 2;
    const cy = s.y + s.height / 2;
    const worlds = boneWorlds(skeleton, false);
    let best: string | undefined;
    let bestD = Number.POSITIVE_INFINITY;
    skeleton.bones.forEach((b, i) => {
      const { head, tail } = boneEnds(worlds[i]!, b.length);
      const d = distanceToSegment(cx, cy, head.x, head.y, tail.x, tail.y);
      if (d < bestD) {
        bestD = d;
        best = b.id;
      }
    });
    return best;
  };

  return (
    <Section title="Rattachement au squelette">
      <p className="hint">
        Membre du groupe riggé « {group.name} ». Un os : le calque le suit comme une pièce rigide (autour de son articulation). Plusieurs os
        {layer.kind === 'image' ? ' : l’image se plie entre eux (un maillage est créé au besoin)' : ' : seul le premier compte pour ce type de calque'}. Sa place actuelle est sa
        place quand les os sont au repos.
      </p>
      {skeleton.bones.length === 0 ? (
        <p className="hint">Le squelette du groupe n’a pas encore d’os : sélectionnez le groupe, puis l’outil 🦴 Squelette.</p>
      ) : (
        <>
          <ul className="bone-list" aria-label="Os du groupe">
            {bonesInTreeOrder(skeleton).map((b) => {
              const checked = bound.includes(b.id);
              return (
                <li key={b.id}>
                  <label className="bone-list__item checkbox" style={{ paddingLeft: 6 + (depths.get(b.id) ?? 0) * 14 }}>
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={disabled || (!checked && bound.length >= MAX_BONE_INFLUENCES)}
                      onChange={() => setBones(checked ? bound.filter((id) => id !== b.id) : [...bound, b.id])}
                    />
                    <span className="bone-list__swatch" style={{ background: boneColor(skeleton.bones.indexOf(b)) }} />
                    {b.name}
                  </label>
                </li>
              );
            })}
          </ul>
          <div className="button-row">
            <button
              type="button"
              disabled={disabled}
              onClick={() => {
                const id = nearest();
                if (id) setBones([id]);
              }}
              title="Rattache le calque au seul os qui passe le plus près de son centre"
            >
              Rattacher à l’os le plus proche
            </button>
            {bound.length > 0 && (
              <button type="button" disabled={disabled} onClick={() => setBones([])}>
                Détacher
              </button>
            )}
          </div>
        </>
      )}
    </Section>
  );
}
