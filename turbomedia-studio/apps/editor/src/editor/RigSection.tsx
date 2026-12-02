import {
  addIkChain,
  boneChannel,
  boneDepths,
  bonesInTreeOrder,
  buildMeshGeometry,
  canReparent,
  enableGroupRig,
  enableRig,
  findAsset,
  ikChannel,
  removeBone,
  removeGroupBone,
  removeGroupRig,
  removeIkChain,
  removeRig,
  renameBone,
  resetPose,
  resetToAutoWeights,
  rigSkeleton,
  setBoneLimits,
  setBoneParent,
  setBoneRest,
  updateIkChain,
  type Group,
  type Layer,
  type RigTarget,
} from '@turbomedia/core';
import { Field, NumberField, Section, TextField } from '../components/fields';
import { formatTime } from '../components/format';
import { useClipEdit, useClock, useEditor, useRigTool, useSession } from '../state/context';
import { isRestMode, MAX_BRUSH_RADIUS, MIN_BRUSH_RADIUS, RIG_MODE_LABELS, RIG_MODES, type RigMode } from '../state/rigTool';
import { AnimatedChannelField } from './AnimatedChannelField';
import { setRigValues, updateRigTarget, type RigRef } from './deformAnimation';
import { boneColor } from './rigGeometry';

const MODE_HINTS: Record<RigMode, string> = {
  create:
    'Glissez sur la scène pour tracer un os, de l’articulation vers l’extrémité. Le nouvel os est l’enfant de l’os sélectionné ; partez de l’extrémité d’un os pour y accrocher le suivant (bras → avant-bras → main). Cliquez un os pour le sélectionner.',
  setup:
    'Pose de repos : glissez une articulation ou un os pour le placer sur le dessin. Déplacer un coude ou un genou garde la main ou le pied en place. Le dessin est montré au repos.',
  pose: 'Glissez un os pour le faire pivoter autour de son articulation (Maj : par pas de 15°) ; glissez son articulation pour la déplacer ; glissez une cible IK ◎ pour orienter bras et avant-bras ensemble. Flèches ← → : rotation fine (Maj ×10). Suppr : remettre l’os au repos.',
  weights:
    'Choisissez un os (cliquez son articulation ou dans la liste), puis peignez sur l’image pour renforcer son influence ; Alt : la diminuer. Le rouge montre la zone que l’os entraîne ; sans os choisi, chaque couleur montre l’os qui domine.',
};

/**
 * Réglages d'un squelette : celui d'un calque image (cas « image unique ») ou d'un groupe de calques
 * (cas multicouche, `rigRef.kind === 'group'`). Activation, mode d'édition, hiérarchie des os, valeurs
 * de l'os sélectionné (repos ou pose selon le mode), contraintes de rotation, chaînes de cinématique
 * inverse ; poids et pinceau pour une image. La manipulation directe se fait sur la scène (outil
 * « 🦴 Squelette », voir `RigOverlay`).
 */
export function RigSection({ target, rigRef }: { target: RigTarget; rigRef: RigRef }) {
  const session = useSession();
  const { actions, rig } = session;
  const edit = useClipEdit();
  const { time } = useClock();
  const tool = useRigTool();
  const project = useEditor((s) => s.project);
  const isGroup = rigRef.kind === 'group';
  const layer = isGroup ? null : (target as Layer);
  const asset = layer ? findAsset(project, layer.assetId) : undefined;
  const skeleton = rigSkeleton(target);
  const update = (fn: <T extends RigTarget>(t: T) => T, options?: { record?: boolean }) => updateRigTarget(session, rigRef, fn, options);
  const disabled = layer?.locked ?? false;
  const title = isGroup ? 'Squelette du groupe' : 'Squelette';

  if (!skeleton) {
    return (
      <Section title={title}>
        <p className="hint">
          {isGroup
            ? 'Ajoutez un squelette au groupe pour articuler ses calques (tête, torse, bras… dessinés séparément) : chaque calque se rattache à un os et le suit.'
            : 'Ajoutez un squelette pour articuler l’image (bras, jambes, tête…) : les os entraînent le dessin autour d’eux.'}
        </p>
        <button
          type="button"
          disabled={disabled}
          onClick={() => {
            if (isGroup) actions.updateGroupAnimation(rigRef.id, enableGroupRig);
            else {
              const aspect = asset?.width && asset.height ? asset.width / asset.height : layer!.props.width / Math.max(1, layer!.props.height);
              actions.updateLayer(rigRef.id, (l) => enableRig(l, aspect));
            }
            rig.set({ active: true, mode: 'create', selectedBoneId: null });
          }}
        >
          🦴 Ajouter un squelette{isGroup ? ' au groupe' : ''}
        </button>
      </Section>
    );
  }

  // Valeurs affichées en pixels : de l'image d'origine (unité du squelette d'une image = hauteur du contenu), de la scène pour un groupe.
  const unit = isGroup ? 1 : asset?.height && asset.height > 0 ? asset.height : layer!.props.height;
  const depths = boneDepths(skeleton);
  const tree = bonesInTreeOrder(skeleton);
  const bone = skeleton.bones.find((b) => b.id === tool.selectedBoneId);
  const mode: RigMode = isGroup && tool.mode === 'weights' ? 'setup' : tool.mode;
  const restMode = isRestMode(mode);
  const vertexCount = layer?.deform ? buildMeshGeometry(layer.deform.mesh).vertexCount : 0;
  const chain = bone ? skeleton.ik?.find((c) => c.boneId === bone.id) : undefined;
  const editingClip = !isGroup && edit.layerId === rigRef.id && edit.clipId;
  const removeSelectedBone = (id: string) => {
    if (isGroup) actions.updateSequence((s) => removeGroupBone(s, rigRef.id, id));
    else actions.updateLayer(rigRef.id, (l) => removeBone(l, id));
  };

  return (
    <Section title={title}>
      <div className="button-row">
        <button type="button" className={tool.active ? 'active' : ''} disabled={disabled} onClick={() => (tool.active ? rig.deactivate() : rig.set({ active: true }))}>
          {tool.active ? '✓ Édition sur la scène' : '🦴 Éditer sur la scène'}
        </button>
      </div>
      <Field label="Mode">
        <select value={mode} onChange={(e) => rig.set({ mode: e.target.value as RigMode })}>
          {RIG_MODES.filter((m) => !(isGroup && m === 'weights')).map((m) => (
            <option key={m} value={m}>
              {RIG_MODE_LABELS[m]}
              {m === 'pose' ? '' : ' (repos)'}
            </option>
          ))}
        </select>
      </Field>
      <p className="hint">{MODE_HINTS[mode]}</p>

      {tree.length > 0 ? (
        <ul className="bone-list" aria-label="Os du squelette">
          {tree.map((b) => {
            const index = skeleton.bones.indexOf(b);
            const posed = skeleton.pose?.[b.id];
            return (
              <li key={b.id}>
                <button
                  type="button"
                  className={b.id === tool.selectedBoneId ? 'bone-list__item active' : 'bone-list__item'}
                  style={{ paddingLeft: 6 + (depths.get(b.id) ?? 0) * 14 }}
                  onClick={() => rig.set({ selectedBoneId: b.id === tool.selectedBoneId ? null : b.id })}
                >
                  <span className="bone-list__swatch" style={{ background: boneColor(index) }} />
                  {b.name}
                  {skeleton.ik?.some((c) => c.boneId === b.id && c.enabled) && <span title="Orienté par une cible IK"> ◎</span>}
                  {posed && <span className="bone-list__posed" title="Écarté de sa pose de repos">●</span>}
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="hint">Aucun os pour l’instant.</p>
      )}

      {bone && (
        <div className="bone-props">
          <Field label="Nom">
            <TextField value={bone.name} onCommit={(name) => update((t) => renameBone(t, bone.id, name))} />
          </Field>
          <Field label="Parent">
            <select value={bone.parentId ?? ''} disabled={disabled} onChange={(e) => update((t) => setBoneParent(t, bone.id, e.target.value || undefined))} title="Changer de parent ne déplace pas l’os">
              <option value="">— aucun (racine) —</option>
              {skeleton.bones
                .filter((b) => canReparent(skeleton, bone.id, b.id))
                .map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
            </select>
          </Field>
          {restMode ? (
            <>
              <p className="hint">Pose de repos, relative au parent ({isGroup ? 'px de la scène' : 'px de l’image'}).</p>
              <div className="field-row">
                <Field label="X">
                  <NumberField value={bone.x * unit} precision={1} disabled={disabled} onCommit={(v) => update((t) => setBoneRest(t, bone.id, { x: v / unit }))} />
                </Field>
                <Field label="Y">
                  <NumberField value={bone.y * unit} precision={1} disabled={disabled} onCommit={(v) => update((t) => setBoneRest(t, bone.id, { y: v / unit }))} />
                </Field>
              </div>
              <div className="field-row">
                <Field label="Rotation">
                  <NumberField value={bone.rotation} precision={1} suffix="°" disabled={disabled} onCommit={(v) => update((t) => setBoneRest(t, bone.id, { rotation: v }))} />
                </Field>
                <Field label="Longueur">
                  <NumberField value={bone.length * unit} min={1} precision={1} disabled={disabled} onCommit={(v) => update((t) => setBoneRest(t, bone.id, { length: v / unit }))} />
                </Field>
              </div>
              <label className="checkbox" title="Bornes de la rotation de pose (articulation qui ne plie que dans un sens), respectées aussi par l’IK">
                <input
                  type="checkbox"
                  checked={bone.minRotation !== undefined || bone.maxRotation !== undefined}
                  disabled={disabled}
                  onChange={(e) => update((t) => (e.target.checked ? setBoneLimits(t, bone.id, -90, 90) : setBoneLimits(t, bone.id, undefined, undefined)))}
                />
                Limiter la rotation
              </label>
              {(bone.minRotation !== undefined || bone.maxRotation !== undefined) && (
                <div className="field-row">
                  <Field label="Min">
                    <NumberField value={bone.minRotation ?? -180} precision={0} suffix="°" disabled={disabled} onCommit={(v) => update((t) => setBoneLimits(t, bone.id, v, bone.maxRotation))} />
                  </Field>
                  <Field label="Max">
                    <NumberField value={bone.maxRotation ?? 180} precision={0} suffix="°" disabled={disabled} onCommit={(v) => update((t) => setBoneLimits(t, bone.id, bone.minRotation, v))} />
                  </Field>
                </div>
              )}
            </>
          ) : (
            <>
              <p className="hint">
                Écart à la pose de repos{editingClip ? ', dans le clip en cours d’édition' : ` à ${formatTime(time)}`}. ◆ : image clé (dès qu’un réglage a une clé, chaque modification crée
                ou met à jour la clé à cet instant).
              </p>
              {(['rotation', 'x', 'y'] as const).map((prop) => (
                <AnimatedChannelField
                  key={prop}
                  target={target}
                  rigRef={rigRef}
                  channel={boneChannel(bone.id, prop)}
                  label={prop === 'rotation' ? 'Rotation' : prop === 'x' ? 'Décalage X' : 'Décalage Y'}
                  unit={prop === 'rotation' ? 1 : unit}
                  suffix={prop === 'rotation' ? '°' : undefined}
                  disabled={disabled}
                />
              ))}
            </>
          )}

          {/* Cinématique inverse : sur l'os terminal d'un membre (il faut un parent). */}
          {chain ? (
            <div className="ik-chain">
              <p className="hint">
                ◎ {chain.name} : la cible oriente {bone.name} et son parent. {chain.enabled ? 'Glissez la cible sur la scène (mode Poser).' : 'Désactivée : pose directe.'}
              </p>
              <label className="checkbox">
                <input type="checkbox" checked={chain.enabled} disabled={disabled} onChange={(e) => update((t) => updateIkChain(t, chain.id, { enabled: e.target.checked }))} />
                Cible IK active
              </label>
              <div className="button-row">
                <button type="button" disabled={disabled} onClick={() => update((t) => updateIkChain(t, chain.id, { bend: chain.bend === 1 ? -1 : 1 }))} title="Plier l’articulation (coude, genou) de l’autre côté">
                  ⇄ Plier de l’autre côté
                </button>
                <button type="button" disabled={disabled} onClick={() => update((t) => removeIkChain(t, chain.id))}>
                  Retirer la cible
                </button>
              </div>
              {mode === 'pose' &&
                (['x', 'y'] as const).map((prop) => (
                  <AnimatedChannelField key={prop} target={target} rigRef={rigRef} channel={ikChannel(chain.id, prop)} label={`Cible ${prop.toUpperCase()}`} unit={unit} disabled={disabled} />
                ))}
            </div>
          ) : (
            bone.parentId && (
              <div className="button-row">
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => update((t) => addIkChain(t, bone.id).layer)}
                  title="Cinématique inverse : une cible à l’extrémité de cet os oriente cet os et son parent (bras/avant-bras, cuisse/tibia)"
                >
                  ◎ Ajouter une cible IK
                </button>
              </div>
            )
          )}

          <div className="button-row">
            {mode === 'pose' ? (
              <button
                type="button"
                disabled={disabled}
                onClick={() => setRigValues(session, rigRef, { [boneChannel(bone.id, 'rotation')]: 0, [boneChannel(bone.id, 'x')]: 0, [boneChannel(bone.id, 'y')]: 0 })}
                title="Rotation et décalage à zéro (crée des clés si l’os est animé)"
              >
                Remettre l’os au repos
              </button>
            ) : (
              <button
                type="button"
                disabled={disabled}
                onClick={() => {
                  removeSelectedBone(bone.id);
                  rig.set({ selectedBoneId: bone.parentId ?? null });
                }}
                title={isGroup ? 'Ses enfants sont rattachés à son parent, sans bouger ; les calques qui le suivaient en sont détachés' : 'Ses enfants sont rattachés à son parent, sans bouger'}
              >
                Supprimer l’os
              </button>
            )}
          </div>
        </div>
      )}

      {mode === 'weights' && (
        <div className="field-row">
          <Field label="Pinceau">
            <NumberField
              value={tool.brushRadius}
              min={MIN_BRUSH_RADIUS}
              max={MAX_BRUSH_RADIUS}
              step={5}
              precision={0}
              suffix=" px"
              title="Rayon du pinceau, en pixels d’écran"
              onCommit={(v) => rig.set({ brushRadius: Math.min(MAX_BRUSH_RADIUS, Math.max(MIN_BRUSH_RADIUS, v)) })}
            />
          </Field>
          <Field label="Intensité">
            <NumberField value={tool.brushStrength * 100} min={1} max={100} step={5} precision={0} suffix="%" onCommit={(v) => rig.set({ brushStrength: Math.min(1, Math.max(0.01, v / 100)) })} />
          </Field>
        </div>
      )}
      <p className="hint">
        {skeleton.bones.length} os
        {skeleton.ik?.length ? ` · ${skeleton.ik.length} cible(s) IK` : ''}
        {isGroup ? ' · rattachez chaque calque à ses os dans sa section « Rattachement au squelette »' : ` · ${vertexCount} sommets · ${skeleton.skin ? 'poids peints' : 'poids automatiques (ils suivent les retouches du squelette tant qu’on ne les peint pas)'}`}
      </p>
      <div className="button-row">
        {layer && skeleton.skin && (
          <button type="button" disabled={disabled} onClick={() => actions.updateLayer(layer.id, resetToAutoWeights)} title="Abandonne les poids peints au profit des poids automatiques">
            ⟲ Poids automatiques
          </button>
        )}
        <button type="button" disabled={disabled || !skeleton.pose} onClick={() => update((t) => resetPose(t))} title="Remet la pose de base de tous les os au repos (les images clés et les clips restent)">
          ⟲ Tout au repos
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={() => {
            rig.deactivate();
            rig.set({ selectedBoneId: null });
            if (isGroup) actions.updateSequence((s) => removeGroupRig(s, rigRef.id));
            else actions.updateLayer(rigRef.id, removeRig);
          }}
          title={isGroup ? 'Retire le squelette du groupe (ses calques reviennent à leur place)' : 'Retire le squelette (le maillage et la déformation restent)'}
        >
          ✕ Retirer le squelette
        </button>
      </div>
    </Section>
  );
}

/** Le calque est-il membre d'un groupe riggé (section « Rattachement au squelette ») ? */
export const isInRiggedGroup = (layer: Layer, groups: readonly Group[]): Group | undefined => groups.find((g) => g.id === layer.groupId && g.rig);
