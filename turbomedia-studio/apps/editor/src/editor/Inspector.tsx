import {
  addCustomFont,
  applyGroupTransitionPreset,
  applyTransitionPreset,
  clearBorder,
  clearCrop,
  clearMask,
  clearRoughStrokes,
  defaultCover,
  EASINGS,
  findAsset,
  findKeyframe,
  FITS,
  getAudioEffects,
  isAnimated,
  keyframeTimes,
  mediaLoopMode,
  withMediaLoopMode,
  moveSequence,
  removeLayerFromGroup,
  removeMarker,
  removeGroupAndLayers,
  samplePropertyAt,
  setKeyframeEase,
  setKeyframesEaseAt,
  channelLabel,
  DEFAULT_BEZIER,
  type BezierCurve,
  setLayerRange,
  setMotionPath,
  setProjectCover,
  setProjectAnnotations,
  setProjectOrientation,
  setProjectRecording,
  setProjectSplash,
  setSequenceCover,
  setSequenceCoversEnabled,
  TEXT_ALIGNS,
  toggleKeyframe,
  TRANSITION_PRESETS,
  undoRoughStroke,
  updateAudioEffects,
  updateBorder,
  updateCrop,
  updateGroupLayers,
  updateMarker,
  updateMask,
  updatePanel,
  updateRough,
  updateShot,
  shotRanges,
  type AnimatableProp,
  type Animated,
  type Asset,
  type BlendMode,
  type Cover,
  type CustomFont,
  type Easing,
  type Group,
  type Layer,
  type MediaLoopMode,
  type ReadingOrientation,
  type RoughContent,
  type SplashConfig,
  type Shot,
  type ShotRange,
  type TextContent,
  type TransitionPreset,
} from '@turbomedia/core';
import { BezierField } from '../components/BezierField';
import { isEmbeddedComicFont, SPLASH_MESSAGE } from '@turbomedia/player';
import { BLEND_MODE_GROUPS } from './blendModes';
import { EASING_LABELS } from '../components/easing';
import { ColorField, Field, FontField, NumberField, Section, TextField } from '../components/fields';
import { ASSET_ICONS, formatTime } from '../components/format';
import { StageFormatPicker } from '../components/StageFormatPicker';
import { notifyError } from '../components/notify';
import { importFont } from '../services/assetImport';
import { selectGroup, selectLayer, selectSequence, useAssetUrlsVersion, useClock, useEditor, useSession } from '../state/context';
import { AudioEffectsFields } from './AudioEffectsFields';
import { DeformSection } from './DeformSection';
import { ClipSection } from './ClipSection';
import { BindingSection } from './BindingSection';
import { isInRiggedGroup, RigSection } from './RigSection';
import { BorderSection, CropSection, MaskSection, PanelSection } from './ShapeFields';

interface PropSpec {
  prop: AnimatableProp;
  label: string;
  step: number;
  precision: number;
  suffix?: string;
  min?: number;
  max?: number;
  scale?: number;
}

const TRANSFORM_PROPS: PropSpec[] = [
  { prop: 'x', label: 'X', step: 1, precision: 1, suffix: 'px' },
  { prop: 'y', label: 'Y', step: 1, precision: 1, suffix: 'px' },
  { prop: 'width', label: 'Largeur', step: 1, precision: 1, suffix: 'px', min: 1 },
  { prop: 'height', label: 'Hauteur', step: 1, precision: 1, suffix: 'px', min: 1 },
  { prop: 'rotation', label: 'Rotation', step: 1, precision: 1, suffix: '°' },
  { prop: 'scale', label: 'Échelle', step: 0.05, precision: 3, suffix: '×', min: 0 },
  { prop: 'opacity', label: 'Opacité', step: 5, precision: 0, suffix: '%', min: 0, max: 1, scale: 100 },
];
const VOLUME_PROP: PropSpec = { prop: 'volume', label: 'Volume', step: 5, precision: 0, suffix: '%', min: 0, max: 1, scale: 100 };
const PAN_PROP: PropSpec = { prop: 'pan', label: 'Pan (balance)', step: 5, precision: 0, suffix: '%', min: -1, max: 1, scale: 100 };
/** Modes de lecture proposés : la boucle de section (aux points d'arrêt) n'existe que pour les sons. */
const MEDIA_LOOP_OPTIONS: { mode: MediaLoopMode; label: string; audioOnly?: boolean }[] = [
  { mode: 'simple', label: 'Simple (une seule fois)' },
  { mode: 'loop', label: 'En boucle (toute la séquence)' },
  { mode: 'section', label: "Boucle de section (aux points d'arrêt)", audioOnly: true },
];
const MEDIA_LOOP_HINT =
  "Simple : lu une seule fois. En boucle : rejoue sans fin tout le long de la séquence. Boucle de section : lu normalement, mais quand la lecture attend un clic à un point d'arrêt, le son rejoue en boucle la section qui vient d'être lue ; à la reprise, il repart de là où la lecture s'était arrêtée.";
const PROGRESS_PROP: PropSpec = { prop: 'progress', label: 'Progression sur la trajectoire', step: 5, precision: 0, suffix: '%', min: 0, max: 1, scale: 100 };
/** Position et adoucissement du masque (voir `Mask`) : animables comme les autres propriétés, affichés seulement si un masque est actif. */
const MASK_PROPS: PropSpec[] = [
  { prop: 'maskX0', label: 'Masque — gauche', step: 1, precision: 0, suffix: '%', min: 0, max: 100 },
  { prop: 'maskY0', label: 'Masque — haut', step: 1, precision: 0, suffix: '%', min: 0, max: 100 },
  { prop: 'maskX1', label: 'Masque — droite', step: 1, precision: 0, suffix: '%', min: 0, max: 100 },
  { prop: 'maskY1', label: 'Masque — bas', step: 1, precision: 0, suffix: '%', min: 0, max: 100 },
  { prop: 'maskFeather', label: 'Masque — adoucissement', step: 5, precision: 0, suffix: 'px', min: 0, max: 300 },
];
/** Tremblement de caméra (voir `shakeOffset`) : déterministe, reproductible à l'export comme au défilement. */
const SHAKE_PROPS: PropSpec[] = [
  { prop: 'shakeIntensity', label: 'Tremblement — intensité', step: 1, precision: 1, suffix: 'px', min: 0, max: 100 },
  { prop: 'shakeSpeed', label: 'Tremblement — vitesse', step: 0.5, precision: 1, suffix: 'Hz', min: 0.5, max: 30 },
];
/** Clignotement en boucle (voir `blinkMultiplier`) : intensité = profondeur de la phase « arrêt », irrégularité = 0 (régulier) à 100 % (aléatoire). */
const BLINK_PROPS: PropSpec[] = [
  { prop: 'blinkAmount', label: 'Clignotement — intensité', step: 5, precision: 0, suffix: '%', min: 0, max: 1, scale: 100 },
  { prop: 'blinkSpeed', label: 'Clignotement — vitesse', step: 10, precision: 0, suffix: 'ms', min: 50, max: 5000 },
  { prop: 'blinkChaos', label: 'Clignotement — irrégularité', step: 5, precision: 0, suffix: '%', min: 0, max: 1, scale: 100 },
];
const CHROMA_PROP: PropSpec = { prop: 'chromaAmount', label: 'Aberration chromatique', step: 1, precision: 1, suffix: 'px', min: 0, max: 30 };
/** Étalonnage : `lightness` est un décalage additif (distinct de `exposure`, multiplicative) — voir `ANIMATABLE_PROPS`. */
const GRADE_PROPS: PropSpec[] = [
  { prop: 'hue', label: 'Teinte', step: 1, precision: 0, suffix: '°', min: -180, max: 180 },
  { prop: 'saturation', label: 'Saturation', step: 5, precision: 0, suffix: '%', min: 0, max: 2, scale: 100 },
  { prop: 'lightness', label: 'Luminosité (HSL)', step: 5, precision: 0, suffix: '%', min: -1, max: 1, scale: 100 },
  { prop: 'contrast', label: 'Contraste', step: 5, precision: 0, suffix: '%', min: 0, max: 2, scale: 100 },
  { prop: 'exposure', label: 'Exposition', step: 0.1, precision: 1, suffix: ' EV', min: -3, max: 3 },
];

const TRANSITION_GROUPS: [string, TransitionPreset[]][] = [
  ['Fondus', ['fade-in', 'fade-out', 'cross-fade']],
  ['Glissements', ['slide-in-left', 'slide-in-right', 'slide-in-top', 'slide-in-bottom', 'slide-out-left', 'slide-out-right', 'slide-out-top', 'slide-out-bottom']],
  ['Zoom', ['zoom-in', 'zoom-out', 'zoom-in-pop', 'zoom-out-pop']],
  ['Rotation', ['rotate-in', 'rotate-out']],
];
/** Groupe « Masque », ajouté aux transitions seulement si `layer.mask` est défini (sans effet sinon). */
const MASK_TRANSITION_GROUP: [string, TransitionPreset[]] = [
  'Masque',
  ['mask-iris-in', 'mask-iris-out', 'mask-wipe-left', 'mask-wipe-right', 'mask-wipe-top', 'mask-wipe-bottom', 'mask-feather-in', 'mask-feather-out'],
];

export function Inspector() {
  const layer = useEditor(selectLayer);
  const group = useEditor(selectGroup);
  const multiSelected = useEditor((s) => s.multiSelectedLayerIds);
  const shotId = useEditor((s) => s.selectedShotId);
  // La clé remonte le panneau à chaque changement de sélection (défilement remis en haut).
  const key = multiSelected.length >= 2 ? 'multi' : (shotId ?? group?.id ?? layer?.id ?? 'sequence');
  return (
    <aside key={key} className="panel inspector">
      {multiSelected.length >= 2 ? (
        <MultiSelectInspector layerIds={multiSelected} />
      ) : shotId ? (
        <ShotInspector shotId={shotId} />
      ) : group ? (
        <GroupInspector group={group} />
      ) : layer ? (
        <LayerInspector layer={layer} />
      ) : (
        <SequenceInspector />
      )}
    </aside>
  );
}

/**
 * Plan du découpage : titre et description (le cœur de la piste), bornes temporelles en lecture seule
 * (on les change en coupant/glissant les coupes dans la timeline, ce qui garde le découpage contigu),
 * navigation d'un plan à l'autre et actions de découpe.
 */
function ShotInspector({ shotId }: { shotId: string }) {
  const { actions, clock, store } = useSession();
  const sequence = useEditor(selectSequence);
  const ranges = shotRanges(sequence);
  const range = ranges.find((r) => r.shot.id === shotId);
  if (!range) return null;
  const previous = ranges[range.index - 1];
  const next = ranges[range.index + 1];
  const update = (patch: Partial<Pick<Shot, 'title' | 'text' | 'linkedLayerIds' | 'linkedGroupIds'>>) => actions.updateSequence((s) => updateShot(s, shotId, patch));
  const linkedLayerIds = new Set(range.shot.linkedLayerIds ?? []);
  const linkedGroupIds = new Set(range.shot.linkedGroupIds ?? []);
  const assetLayers = sequence.layers.filter((layer) => layer.assetId);
  const toggleLayerLink = (layerId: string) => {
    const nextLinks = linkedLayerIds.has(layerId) ? [...linkedLayerIds].filter((id) => id !== layerId) : [...linkedLayerIds, layerId];
    update({ linkedLayerIds: nextLinks.length > 0 ? nextLinks : undefined });
  };
  const toggleGroupLink = (groupId: string) => {
    const nextLinks = linkedGroupIds.has(groupId) ? [...linkedGroupIds].filter((id) => id !== groupId) : [...linkedGroupIds, groupId];
    update({ linkedGroupIds: nextLinks.length > 0 ? nextLinks : undefined });
  };
  const goTo = (target: ShotRange) => {
    store.selectShot(target.shot.id);
    clock.seek(target.start);
  };

  return (
    <>
      <header className="panel__header">
        <h3>
          🎬 Plan {range.index + 1} / {ranges.length}
        </h3>
        <div className="panel__header-actions">
          <button type="button" className="icon-button" disabled={!previous} onClick={() => previous && goTo(previous)} title="Plan précédent">
            ◀
          </button>
          <button type="button" className="icon-button" disabled={!next} onClick={() => next && goTo(next)} title="Plan suivant">
            ▶
          </button>
          <button type="button" className="icon-button" onClick={() => actions.deleteSelection()} title="Supprimer ce plan (fusionné avec son voisin, texte conservé — Suppr)">
            🗑
          </button>
        </div>
      </header>

      <Section title="Description">
        <Field label="Titre">
          <TextField value={range.shot.title} placeholder={`Plan ${range.index + 1}`} onCommit={(title) => update({ title: title.trim() })} />
        </Field>
        <Field label="Description du plan / de la scène">
          <TextField
            value={range.shot.text}
            multiline
            placeholder="Cadrage, action, personnages, décor, dialogue, son, intention…"
            onCommit={(text) => update({ text })}
          />
        </Field>
        <p className="hint">Repère d’édition calé sur la timeline : jamais affiché par le lecteur ni exporté à l’écran.</p>
      </Section>

      <Section title="Liens assets ↔ découpage">
        <Field label={`Groupes liés (${linkedGroupIds.size})`}>
          {sequence.groups.length === 0 ? (
            <p className="hint">Aucun groupe dans cette séquence.</p>
          ) : (
            <>
              {sequence.groups.map((group) => (
                <label key={group.id} className="checkbox">
                  <input type="checkbox" checked={linkedGroupIds.has(group.id)} onChange={() => toggleGroupLink(group.id)} />
                  🗂 {group.name}
                </label>
              ))}
            </>
          )}
        </Field>
        <Field label={`Calques assets liés (${linkedLayerIds.size})`}>
          {assetLayers.length === 0 ? (
            <p className="hint">Aucun calque asset dans cette séquence.</p>
          ) : (
            <>
              {assetLayers.map((layer) => (
                <label key={layer.id} className="checkbox">
                  <input type="checkbox" checked={linkedLayerIds.has(layer.id)} onChange={() => toggleLayerLink(layer.id)} />
                  {ASSET_ICONS[layer.kind]} {layer.name}
                </label>
              ))}
            </>
          )}
        </Field>
        <p className="hint">Assignez plusieurs calques et/ou groupes à ce plan pour relier le découpage aux assets de production.</p>
      </Section>

      <Section title="Durée">
        <p className="hint">
          {formatTime(range.start)} → {formatTime(range.end)} ({formatTime(range.end - range.start)})
        </p>
        <div className="button-row">
          <button type="button" onClick={() => clock.seek(range.start)} title="Placer la tête de lecture au début du plan">
            ⇤ Début du plan
          </button>
          <button type="button" onClick={() => actions.splitShotAtPlayhead()} title="Couper le plan à la tête de lecture (K)">
            ✂ Couper ici
          </button>
        </div>
        <p className="hint">Glissez la bordure gauche d’un plan dans la piste « Découpage » pour déplacer la coupe ; l’outil 🪒 Lame coupe aussi sur cette piste.</p>
      </Section>
    </>
  );
}

/** Sélection multiple (Ctrl/Maj+clic dans la timeline) : rien à éditer ici, juste l'action qui la justifie. */
function MultiSelectInspector({ layerIds }: { layerIds: readonly string[] }) {
  const { actions, store } = useSession();
  return (
    <>
      <header className="panel__header">
        <h3>🗂 {layerIds.length} calques sélectionnés</h3>
      </header>
      <Section title="Groupement">
        <p className="hint">Regroupez ces calques pour les organiser et les manipuler ensemble dans la timeline.</p>
        <div className="button-row">
          <button type="button" className="primary" onClick={() => actions.groupSelectedLayers()} title="Ctrl+G">
            🗂 Grouper ({layerIds.length})
          </button>
          <button type="button" onClick={() => store.clearMultiSelect()}>
            ✕ Vider la sélection
          </button>
        </div>
      </Section>
    </>
  );
}

// ─── Groupe ───────────────────────────────────────────────────────────────────

/**
 * Propriétés animables d'un groupe : celles d'un calque, sauf la taille (son cadre est la boîte de ses
 * membres, voir `Group` — l'agrandir passe par l'échelle, uniforme, qui préserve leurs proportions), le
 * son et la géométrie de masque (sans objet pour un groupe).
 */
const GROUP_PROPS: PropSpec[] = [
  ...TRANSFORM_PROPS.filter((spec) => spec.prop !== 'width' && spec.prop !== 'height'),
  ...SHAKE_PROPS,
  ...BLINK_PROPS,
  CHROMA_PROP,
  ...GRADE_PROPS,
];

function GroupInspector({ group }: { group: Group }) {
  const { actions, store, clock } = useSession();
  const project = useEditor((s) => s.project);
  const sequence = useEditor(selectSequence);
  const selectedGroupKeyframe = useEditor((s) => s.selectedGroupKeyframe);
  const members = sequence.layers.filter((l) => l.groupId === group.id);
  const update = (fn: (g: Group) => Group) => actions.updateGroupAnimation(group.id, fn);

  return (
    <>
      <header className="panel__header">
        <h3>🗂 Groupe</h3>
        <div className="panel__header-actions">
          <button type="button" className="icon-button" onClick={() => actions.duplicateGroup(group.id)} title="Dupliquer le groupe et ses calques">
            ⧉
          </button>
          <button type="button" className="icon-button" onClick={() => actions.ungroupGroup(group.id)} title="Dissocier le groupe (ses calques restent en place)">
            ✂️
          </button>
          <button
            type="button"
            className="icon-button"
            onClick={() => actions.updateSequence((s) => removeGroupAndLayers(s, group.id))}
            title="Supprimer le groupe ET ses calques"
          >
            🗑
          </button>
        </div>
      </header>

      <Section title="Général">
        <Field label="Nom">
          <TextField value={group.name} onCommit={(name) => update((g) => ({ ...g, name: name.trim() || g.name }))} />
        </Field>
        <Field label="Couleur">
          <ColorField value={group.color} onCommit={(color) => update((g) => ({ ...g, color }))} />
        </Field>
        <label className="checkbox">
          <input type="checkbox" checked={group.collapsed} onChange={(e) => update((g) => ({ ...g, collapsed: e.target.checked }))} />
          Replié dans la timeline
        </label>
        <p className="hint">{members.length} calque(s) : {members.map((l) => l.name).join(', ')}.</p>
      </Section>

      <RigSection target={group} rigRef={{ kind: 'group', id: group.id }} />

      <AnimationSection
        target={group}
        specs={GROUP_PROPS}
        onSetValue={(prop, v) => actions.setGroupValues(group.id, { [prop]: v })}
        onToggleKey={(prop) => update((g) => toggleKeyframe(g, prop, clock.time))}
        hint="Ces valeurs s’appliquent au groupe comme un tout : ses calques gardent les leurs (relatives au groupe), donc leurs alignements respectifs. Rotation et échelle pivotent autour du centre du groupe. Dès qu’une propriété a une image clé (◆), chaque modification crée ou met à jour la clé à la tête de lecture."
      />

      {selectedGroupKeyframe && selectedGroupKeyframe.groupId === group.id && (
        <KeyframeSection
          target={group}
          t={selectedGroupKeyframe.t}
          prop={selectedGroupKeyframe.prop}
          onSetEase={(props, ease, bezier) =>
            update((g) => (selectedGroupKeyframe.prop ? setKeyframeEase(g, selectedGroupKeyframe.prop, selectedGroupKeyframe.t, ease, bezier) : setKeyframesEaseAt(g, selectedGroupKeyframe.t, ease, bezier)))
          }
          onDeselect={() => store.selectGroupKeyframe(null)}
        />
      )}

      <Section title="Transitions rapides">
        {TRANSITION_GROUPS.map(([groupLabel, presets]) => (
          <div key={groupLabel} className="button-grid-group">
            <p className="button-grid-group__label">{groupLabel}</p>
            <div className="button-grid">
              {presets.map((preset) => (
                <button key={preset} type="button" onClick={() => actions.updateSequence((s) => applyGroupTransitionPreset(s, group.id, preset, project.stage))}>
                  {TRANSITION_PRESETS[preset]}
                </button>
              ))}
            </div>
          </div>
        ))}
        <p className="hint">Calées sur le début/la fin de l’ensemble des calques du groupe.</p>
      </Section>

      <Section title="Actions en bloc">
        <p className="hint">Ces actions s’appliquent à tous les calques du groupe, en une seule fois.</p>
        <div className="button-row">
          <button
            type="button"
            onClick={() => {
              const allVisible = members.every((l) => l.visible);
              actions.updateSequence((s) => updateGroupLayers(s, group.id, (l) => ({ ...l, visible: !allVisible })));
            }}
          >
            👁 Afficher/masquer
          </button>
          <button
            type="button"
            onClick={() => {
              const allLocked = members.every((l) => l.locked);
              actions.updateSequence((s) => updateGroupLayers(s, group.id, (l) => ({ ...l, locked: !allLocked })));
            }}
          >
            🔒 (Dé)verrouiller
          </button>
          <button
            type="button"
            onClick={() => {
              const allMuted = members.every((l) => l.muted);
              actions.updateSequence((s) => updateGroupLayers(s, group.id, (l) => ({ ...l, muted: !allMuted })));
            }}
          >
            🔇 Couper/rétablir le son
          </button>
        </div>
      </Section>

      <Section title="Calques du groupe">
        {members.map((l) => (
          <div key={l.id} className="button-row">
            <button type="button" onClick={() => store.selectLayer(l.id)} title="Sélectionner ce calque">
              {ASSET_ICONS[l.kind]} {l.name}
            </button>
            <button type="button" onClick={() => actions.updateSequence((s) => removeLayerFromGroup(s, l.id))} title="Retirer du groupe">
              ➖
            </button>
          </div>
        ))}
      </Section>
    </>
  );
}

// ─── Projet & séquence ────────────────────────────────────────────────────────

function SequenceInspector() {
  const { store, actions, clock, assetUrls } = useSession();
  const project = useEditor((s) => s.project);
  const sequence = useEditor(selectSequence);
  const selectedMarkerId = useEditor((s) => s.selectedMarkerId);
  const index = project.sequences.findIndex((s) => s.id === sequence.id);
  const setStage = (patch: Partial<typeof project.stage>) => store.updateProject((p) => ({ ...p, stage: { ...p.stage, ...patch } }));
  useAssetUrlsVersion();

  return (
    <>
      <header className="panel__header">
        <h3>Séquence</h3>
      </header>
      <Section title="Séquence active">
        <Field label="Nom">
          <TextField value={sequence.name} onCommit={(name) => actions.updateSequence((s) => ({ ...s, name: name.trim() || s.name }))} />
        </Field>
        <Field label="Durée">
          <NumberField value={sequence.duration} scale={0.001} precision={3} step={0.5} min={100} suffix="s" onCommit={(duration) => actions.updateSequence((s) => ({ ...s, duration: Math.round(duration) }))} />
        </Field>
        <Field label="Fond">
          <ColorField value={sequence.background} onCommit={(background) => actions.updateSequence((s) => ({ ...s, background }))} />
        </Field>
        <div className="button-row">
          <button type="button" disabled={index <= 0} onClick={() => store.updateProject((p) => moveSequence(p, sequence.id, -1))}>
            ← Déplacer avant
          </button>
          <button type="button" disabled={index >= project.sequences.length - 1} onClick={() => store.updateProject((p) => moveSequence(p, sequence.id, 1))}>
            Déplacer après →
          </button>
        </div>
      </Section>

      {project.sequenceCoversEnabled && (
        <Section title="Couverture de cette séquence">
          <CoverPicker
            assets={project.assets}
            cover={sequence.cover}
            assetUrls={assetUrls}
            onChange={(cover) => store.updateProject((p) => setSequenceCover(p, sequence.id, cover))}
          />
          <p className="hint">Utile pour un projet multi-chapitres/épisodes : chaque séquence peut avoir sa propre image de couverture.</p>
        </Section>
      )}

      <Section title="Couverture du projet">
        <CoverPicker
          assets={project.assets}
          cover={project.cover}
          assetUrls={assetUrls}
          introLabel="Utiliser comme intro de la première séquence (1 s avant la lecture)"
          onChange={(cover) => store.updateProject((p) => setProjectCover(p, cover))}
        />
        <p className="hint">Sert de vignette (éditeur, intégration dans une page HTML) pour l’ensemble du projet.</p>
        <label className="checkbox" title="Permet de définir en plus une couverture propre à chaque séquence (projets multi-chapitres/épisodes)">
          <input
            type="checkbox"
            checked={project.sequenceCoversEnabled}
            onChange={(e) => store.updateProject((p) => setSequenceCoversEnabled(p, e.target.checked))}
          />
          Activer une couverture par séquence
        </label>
      </Section>

      <Section title="Écran de chargement du lecteur">
        <SplashPicker
          assets={project.assets}
          splash={project.splash}
          assetUrls={assetUrls}
          onChange={(splash) => store.updateProject((p) => setProjectSplash(p, splash))}
        />
      </Section>

      <Section title="Fonctions du lecteur">
        <PlayerFeatureToggles />
      </Section>

      <Section title="Points d’arrêt (clics du lecteur)">
        {sequence.markers.length === 0 && <p className="hint">Ajoutez des points d’arrêt (touche M) : la lecture s’y suspend jusqu’au clic suivant.</p>}
        <ul className="marker-list">
          {sequence.markers.map((m, i) => (
            <li key={m.id} className={m.id === selectedMarkerId ? 'selected' : ''}>
              <button
                type="button"
                className="link"
                onClick={() => {
                  store.selectMarker(m.id);
                  clock.seek(m.t);
                }}
              >
                #{i + 1} · {formatTime(m.t)}
              </button>
              <TextField value={m.label} placeholder="Libellé" onCommit={(label) => actions.updateSequence((s) => updateMarker(s, m.id, { label }))} />
              <button type="button" className="icon-button" onClick={() => actions.updateSequence((s) => removeMarker(s, m.id))} title="Supprimer">
                ✕
              </button>
            </li>
          ))}
        </ul>
        <button type="button" onClick={() => actions.addMarkerAtPlayhead()}>
          ＋ Point d’arrêt à {formatTime(clock.time)}
        </button>
      </Section>

      <Section title="Scène (tout le projet)">
        <StageFormatPicker width={project.stage.width} height={project.stage.height} onChange={setStage} />
        <div className="field-row">
          <Field label="Largeur">
            <NumberField value={project.stage.width} precision={0} min={16} max={8192} suffix="px" onCommit={(width) => setStage({ width: Math.round(width) })} />
          </Field>
          <Field label="Hauteur">
            <NumberField value={project.stage.height} precision={0} min={16} max={8192} suffix="px" onCommit={(height) => setStage({ height: Math.round(height) })} />
          </Field>
        </div>
        <Field label="Fond de scène">
          <ColorField value={project.stage.background} onCommit={(background) => setStage({ background })} />
        </Field>
      </Section>
    </>
  );
}

/** Sélection d'une image comme couverture (projet ou séquence), avec aperçu et option « intro ». */
/**
 * Logo et phrase de l'écran de chargement du lecteur pour ce projet. Sans réglage : logo HINOIA et phrase
 * habituelle. Phrase vide = valeur par défaut ; la case « Aucune phrase » la supprime.
 */
function SplashPicker({
  assets,
  splash,
  assetUrls,
  onChange,
}: {
  assets: Asset[];
  splash: SplashConfig | undefined;
  assetUrls: { resolve: (item: { src: string }) => string };
  onChange: (splash: SplashConfig | undefined) => void;
}) {
  const images = assets.filter((a) => a.type === 'image');
  const logo = splash?.logoAssetId ? images.find((a) => a.id === splash.logoAssetId) : undefined;
  const thumb = logo ? assetUrls.resolve(logo) : '';
  const noMessage = splash?.message === '';
  const patch = (changes: Partial<SplashConfig>) => onChange({ ...splash, ...changes });

  return (
    <>
      <Field label="Logo">
        <select value={logo?.id ?? ''} onChange={(e) => patch({ logoAssetId: e.target.value || undefined, logoTint: e.target.value ? splash?.logoTint : undefined })}>
          <option value="">Logo HINOIA (par défaut)</option>
          {images.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      </Field>
      {images.length === 0 && <p className="hint">Importez une image (PNG/SVG à fond transparent de préférence) dans les ressources pour remplacer le logo.</p>}
      {logo && (
        <>
          {thumb && <img className="cover-preview" src={thumb} alt="" />}
          <label className="checkbox" title="Affiche le logo en silhouette, blanche en thème sombre et noire en thème clair, comme le logo HINOIA">
            <input type="checkbox" checked={splash?.logoTint ?? false} onChange={(e) => patch({ logoTint: e.target.checked })} />
            Teinter selon le thème (silhouette)
          </label>
        </>
      )}
      <Field label="Phrase">
        <TextField
          multiline
          value={noMessage ? '' : (splash?.message ?? '')}
          placeholder={SPLASH_MESSAGE}
          onCommit={(message) => patch({ message: message.trim() === '' ? undefined : message })}
        />
      </Field>
      <label className="checkbox">
        <input type="checkbox" checked={noMessage} onChange={(e) => patch({ message: e.target.checked ? '' : undefined })} />
        Aucune phrase
      </label>
      <p className="hint">Affiché pendant le chargement de chaque séquence, sous la barre de progression. Laissez vide pour garder la phrase par défaut.</p>
      {splash && (
        <button type="button" onClick={() => onChange(undefined)}>
          Rétablir logo et phrase par défaut
        </button>
      )}
    </>
  );
}

function CoverPicker({
  assets,
  cover,
  assetUrls,
  introLabel = 'Utiliser comme intro (avant la lecture)',
  onChange,
}: {
  assets: Asset[];
  cover: Cover | undefined;
  assetUrls: { resolve: (item: { src: string }) => string };
  introLabel?: string;
  onChange: (cover: Cover | undefined) => void;
}) {
  const images = assets.filter((a) => a.type === 'image');
  const selected = cover ? images.find((a) => a.id === cover.assetId) : undefined;
  const thumb = selected ? assetUrls.resolve(selected) : '';
  const patch = (fn: (c: Cover) => Cover) => cover && onChange(fn(cover));

  return (
    <>
      <Field label="Image">
        <select
          value={cover?.assetId ?? ''}
          onChange={(e) => onChange(e.target.value ? { ...defaultCover(e.target.value), useAsIntro: cover?.useAsIntro ?? false } : undefined)}
        >
          <option value="">Aucune</option>
          {images.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      </Field>
      {images.length === 0 && <p className="hint">Importez une image dans les ressources pour pouvoir la choisir comme couverture.</p>}
      {selected && cover && (
        <>
          {thumb && <img className="cover-preview" src={thumb} alt="" />}
          <label className="checkbox">
            <input type="checkbox" checked={cover.useAsIntro} onChange={(e) => patch((c) => ({ ...c, useAsIntro: e.target.checked }))} />
            {introLabel}
          </label>
          {cover.useAsIntro && (
            <>
              <Field label="Durée de l’intro">
                <NumberField
                  value={cover.durationMs}
                  scale={0.001}
                  precision={2}
                  step={0.1}
                  min={100}
                  max={60000}
                  suffix="s"
                  onCommit={(durationMs) =>
                    patch((c) => ({
                      ...c,
                      durationMs: Math.round(durationMs),
                      fadeInMs: Math.min(c.fadeInMs, Math.round(durationMs)),
                      fadeOutMs: Math.min(c.fadeOutMs, Math.round(durationMs)),
                    }))
                  }
                />
              </Field>
              <div className="field-row">
                <Field label="Fondu d’entrée">
                  <NumberField
                    value={cover.fadeInMs}
                    scale={0.001}
                    precision={2}
                    step={0.1}
                    min={0}
                    max={cover.durationMs}
                    suffix="s"
                    onCommit={(fadeInMs) => patch((c) => ({ ...c, fadeInMs: Math.round(fadeInMs) }))}
                  />
                </Field>
                <Field label="Fondu de sortie">
                  <NumberField
                    value={cover.fadeOutMs}
                    scale={0.001}
                    precision={2}
                    step={0.1}
                    min={0}
                    max={cover.durationMs}
                    suffix="s"
                    onCommit={(fadeOutMs) => patch((c) => ({ ...c, fadeOutMs: Math.round(fadeOutMs) }))}
                  />
                </Field>
              </div>
            </>
          )}
        </>
      )}
    </>
  );
}

// ─── Calque ───────────────────────────────────────────────────────────────────

function LayerInspector({ layer }: { layer: Layer }) {
  const riggedGroup = isInRiggedGroup(layer, useEditor(selectSequence).groups);
  const { actions, clock, store, files, assetUrls } = useSession();
  const project = useEditor((s) => s.project);
  const selectedKeyframe = useEditor((s) => s.selectedKeyframe);
  const asset = findAsset(project, layer.assetId);
  const update = (fn: (l: Layer) => Layer) => actions.updateLayer(layer.id, fn);
  const isMedia = layer.kind === 'video' || layer.kind === 'audio';
  const hasVisualEffects = layer.kind !== 'audio' && layer.kind !== 'adjust';
  const props = [
    ...(layer.kind === 'audio' ? [VOLUME_PROP, PAN_PROP] : isMedia ? [...TRANSFORM_PROPS, VOLUME_PROP, PAN_PROP] : TRANSFORM_PROPS),
    ...(layer.motionPath ? [PROGRESS_PROP] : []),
    ...(layer.mask ? MASK_PROPS : []),
    ...(hasVisualEffects ? [...SHAKE_PROPS, ...BLINK_PROPS, CHROMA_PROP] : []),
    ...(layer.kind !== 'audio' ? GRADE_PROPS : []),
  ];
  return (
    <>
      <header className="panel__header">
        <h3>
          {ASSET_ICONS[layer.kind]} Calque
        </h3>
        <div className="panel__header-actions">
          <button type="button" className="icon-button" onClick={() => update((l) => ({ ...l, visible: !l.visible }))} title={layer.visible ? 'Masquer' : 'Afficher'}>
            {layer.visible ? '👁' : '◌'}
          </button>
          <button type="button" className="icon-button" onClick={() => update((l) => ({ ...l, locked: !l.locked }))} title={layer.locked ? 'Déverrouiller' : 'Verrouiller'}>
            {layer.locked ? '🔒' : '🔓'}
          </button>
          <button type="button" className="icon-button" onClick={() => actions.duplicateSelectedLayer()} title="Dupliquer (Ctrl+D)">
            ⧉
          </button>
          <button type="button" className="icon-button" onClick={() => actions.copySelectedLayerStyle()} title="Copier la mise en page (recadrage, bordure, masque, animations, style de texte… — Ctrl+Alt+C)">
            📋
          </button>
          <button
            type="button"
            className="icon-button"
            onClick={() => actions.pasteStyleToSelectedLayer()}
            title="Coller la mise en page copiée sur ce calque, en remplaçant la sienne (Ctrl+Alt+V)"
          >
            📌
          </button>
          <button type="button" className="icon-button" onClick={() => actions.deleteLayer(layer.id)} title="Supprimer le calque">
            🗑
          </button>
        </div>
      </header>

      <Section title="Général">
        <Field label="Nom">
          <TextField value={layer.name} onCommit={(name) => update((l) => ({ ...l, name: name.trim() || l.name }))} />
        </Field>
        {asset && (
          <p className="hint" title={asset.src}>
            Ressource : {asset.name}
          </p>
        )}
        <div className="field-row">
          <Field label="Début">
            <NumberField value={layer.start} scale={0.001} precision={3} step={0.1} min={0} suffix="s" onCommit={(start) => update((l) => setLayerRange(l, start, l.end))} />
          </Field>
          <Field label="Fin">
            <NumberField value={layer.end} scale={0.001} precision={3} step={0.1} min={0} suffix="s" onCommit={(end) => update((l) => setLayerRange(l, l.start, end))} />
          </Field>
        </div>
        <div className="button-row">
          <button type="button" onClick={() => update((l) => setLayerRange(l, clock.time, l.end))} title="Début = tête de lecture">
            ⇤ Début ici
          </button>
          <button type="button" onClick={() => update((l) => setLayerRange(l, l.start, clock.time))} title="Fin = tête de lecture">
            Fin ici ⇥
          </button>
        </div>
        {layer.kind !== 'audio' && layer.kind !== 'adjust' && (
          <Field label="Mode de fusion">
            <select
              value={layer.blendMode ?? 'normal'}
              title="Comment ce calque se mélange aux calques situés en dessous de lui (et au fond de la scène)"
              onChange={(e) => {
                const mode = e.target.value as BlendMode;
                update((l) => {
                  const { blendMode: _previous, ...rest } = l;
                  return mode === 'normal' ? rest : { ...rest, blendMode: mode };
                });
              }}
            >
              {BLEND_MODE_GROUPS.map((group) => (
                <optgroup key={group.label} label={group.label}>
                  {group.modes.map(({ mode, label }) => (
                    <option key={mode} value={mode}>
                      {label}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </Field>
        )}
      </Section>

      <AnimationSection
        target={layer}
        specs={props}
        onSetValue={(prop, v) => actions.setValues(layer.id, { [prop]: v })}
        onToggleKey={(prop) => update((l) => toggleKeyframe(l, prop, clock.time))}
      />

      {selectedKeyframe && selectedKeyframe.layerId === layer.id && (
        <KeyframeSection
          target={layer}
          t={selectedKeyframe.t}
          prop={selectedKeyframe.prop}
          onSetEase={(_props, ease, bezier) =>
            update((l) => (selectedKeyframe.prop ? setKeyframeEase(l, selectedKeyframe.prop, selectedKeyframe.t, ease, bezier) : setKeyframesEaseAt(l, selectedKeyframe.t, ease, bezier)))
          }
          onDeselect={() => store.selectKeyframe(null)}
        />
      )}

      {layer.kind === 'adjust' && (
        <Section title="Calque de réglages">
          <p className="hint">
            Sans contenu propre : la Teinte/Saturation/Luminosité/Contraste/Exposition ci-dessus (section Animation) s’appliquent à tous les calques situés en dessous
            de lui dans la liste, tant qu’il est actif — pas à lui-même. Son Opacité sert d’intensité de mélange (0 % = aucun effet, 100 % = plein effet). Sa
            position/taille délimitent la zone affectée (plein cadre par défaut).
          </p>
        </Section>
      )}

      {layer.kind !== 'audio' && (
        <Section title="Trajectoire">
          {layer.motionPath ? (
            <>
              <p className="hint">
                Trajectoire personnalisée définie. Réglez « Progression sur la trajectoire » ci-dessus (section Animation, avec images clés) pour l’animer dans le temps —
                rotation, échelle et opacité restent animées séparément.
              </p>
              <button type="button" onClick={() => update((l) => setMotionPath(l, null))}>
                Effacer la trajectoire
              </button>
            </>
          ) : (
            <p className="hint">Activez l’outil « 🛤 Trajectoire » dans la barre d’outils de la scène, puis dessinez à la souris ou au doigt avec ce calque sélectionné.</p>
          )}
        </Section>
      )}

      {layer.kind === 'image' && <DeformSection layer={layer} />}
      {layer.kind === 'image' && <RigSection target={layer} rigRef={{ kind: 'layer', id: layer.id }} />}
      {riggedGroup && <BindingSection layer={layer} group={riggedGroup} />}
      {layer.kind === 'image' && layer.deform && <ClipSection layer={layer} />}

      {layer.kind !== 'audio' && (
        <>
          <CropSection crop={layer.crop} onChange={(fn) => update((l) => updateCrop(l, fn))} onClear={() => update(clearCrop)} />
          <BorderSection border={layer.border} onChange={(fn) => update((l) => updateBorder(l, fn))} onClear={() => update(clearBorder)} />
          <MaskSection mask={layer.mask} onChange={(fn) => update((l) => updateMask(l, fn))} onClear={() => update(clearMask)} />
        </>
      )}

      <Section title="Transitions rapides">
        {[...TRANSITION_GROUPS, ...(layer.mask ? [MASK_TRANSITION_GROUP] : [])].map(([groupLabel, presets]) => (
          <div key={groupLabel} className="button-grid-group">
            <p className="button-grid-group__label">{groupLabel}</p>
            <div className="button-grid">
              {presets.map((preset) => (
                <button key={preset} type="button" onClick={() => update((l) => applyTransitionPreset(l, preset, project.stage))}>
                  {TRANSITION_PRESETS[preset]}
                </button>
              ))}
            </div>
          </div>
        ))}
      </Section>

      {layer.kind === 'text' && layer.text && (
        <TextSection
          text={layer.text}
          onChange={(patch) => update((l) => ({ ...l, text: { ...l.text!, ...patch } }))}
          customFonts={project.customFonts.filter((f) => !isEmbeddedComicFont(f))}
          onImportFont={async (file) => {
            try {
              const font = await importFont(file, files);
              store.updateProject((p) => addCustomFont(p, font));
              await assetUrls.load([font]);
              update((l) => ({ ...l, text: { ...l.text!, fontFamily: font.fontFamily } }));
            } catch (error) {
              notifyError(error);
            }
          }}
        />
      )}

      {layer.kind === 'panel' && layer.panel && <PanelSection panel={layer.panel} onChange={(fn) => update((l) => updatePanel(l, fn))} />}

      {layer.kind === 'rough' && layer.rough && (
        <RoughSection
          rough={layer.rough}
          onChange={(patch) => update((l) => updateRough(l, project.stage, (r) => ({ ...r, ...patch })))}
          onUndo={() => update(undoRoughStroke)}
          onClear={() => update(clearRoughStrokes)}
        />
      )}

      <Section title="Comportement">
        {(layer.kind === 'image' || layer.kind === 'video') && (
          <Field label="Ajustement">
            <select value={layer.fit} onChange={(e) => update((l) => ({ ...l, fit: e.target.value as Layer['fit'] }))}>
              {FITS.map((f) => (
                <option key={f} value={f}>
                  {{ fill: 'Étirer', contain: 'Contenir', cover: 'Couvrir' }[f]}
                </option>
              ))}
            </select>
          </Field>
        )}
        {layer.kind !== 'audio' && layer.kind !== 'adjust' && (
          <label className="checkbox" title="Le calque reçoit les clics dans le lecteur (iframe, vidéo avec contrôles…) au lieu de faire avancer la séquence">
            <input type="checkbox" checked={layer.interactive} onChange={(e) => update((l) => ({ ...l, interactive: e.target.checked }))} />
            Interactif dans le lecteur
          </label>
        )}
        {isMedia && (
          <>
            <Field label="Lecture">
              <select title={MEDIA_LOOP_HINT} value={mediaLoopMode(layer)} onChange={(e) => update((l) => withMediaLoopMode(l, e.target.value as MediaLoopMode))}>
                {MEDIA_LOOP_OPTIONS.filter((o) => !o.audioOnly || layer.kind === 'audio' || mediaLoopMode(layer) === o.mode).map((o) => (
                  <option key={o.mode} value={o.mode}>
                    {o.label}
                  </option>
                ))}
              </select>
            </Field>
            <label className="checkbox">
              <input type="checkbox" checked={layer.muted} onChange={(e) => update((l) => ({ ...l, muted: e.target.checked }))} />
              Muet (mixeur)
            </label>
            <Field label="Décalage de lecture">
              <NumberField value={layer.mediaOffset} scale={0.001} precision={3} step={0.1} min={0} suffix="s" onCommit={(mediaOffset) => update((l) => ({ ...l, mediaOffset: Math.round(mediaOffset) }))} />
            </Field>
          </>
        )}
      </Section>

      {isMedia && (
        <AudioEffectsFields effects={getAudioEffects(layer)} onChange={(fn) => update((l) => updateAudioEffects(l, fn))} />
      )}
    </>
  );
}

/**
 * Tableau des propriétés animables à la tête de lecture, avec bascule d'image clé et navigation entre
 * instants clés — partagé par un calque et un groupe (même modèle `Animated`, mêmes règles).
 */
function AnimationSection({
  target,
  specs,
  onSetValue,
  onToggleKey,
  hint,
}: {
  target: Animated;
  specs: PropSpec[];
  onSetValue: (prop: AnimatableProp, value: number) => void;
  onToggleKey: (prop: AnimatableProp) => void;
  hint?: string;
}) {
  const { clock } = useSession();
  const { time } = useClock();
  const times = keyframeTimes(target);
  const prevKey = [...times].reverse().find((t) => t < time - 0.5);
  const nextKey = times.find((t) => t > time + 0.5);
  return (
    <Section title={`Animation à ${formatTime(time)}`}>
      <div className="keyframe-nav">
        <button type="button" disabled={prevKey === undefined} onClick={() => prevKey !== undefined && clock.seek(prevKey)} title="Image clé précédente">
          ◀◆
        </button>
        <span className="muted">{times.length} instant(s) clé</span>
        <button type="button" disabled={nextKey === undefined} onClick={() => nextKey !== undefined && clock.seek(nextKey)} title="Image clé suivante">
          ◆▶
        </button>
      </div>
      <table className="props-table">
        <tbody>
          {specs.map((spec) => {
            const animated = isAnimated(target, spec.prop);
            const hasKey = Boolean(findKeyframe(target.tracks[spec.prop], time));
            return (
              <tr key={spec.prop}>
                <th>{spec.label}</th>
                <td>
                  <NumberField
                    value={samplePropertyAt(target, spec.prop, time)}
                    step={spec.step}
                    precision={spec.precision}
                    min={spec.min}
                    max={spec.max}
                    scale={spec.scale}
                    suffix={spec.suffix}
                    onCommit={(v) => onSetValue(spec.prop, v)}
                  />
                </td>
                <td>
                  <button
                    type="button"
                    className={`key-toggle${hasKey ? ' key-toggle--on' : animated ? ' key-toggle--animated' : ''}`}
                    onClick={() => onToggleKey(spec.prop)}
                    title={hasKey ? 'Supprimer l’image clé' : 'Ajouter une image clé à la tête de lecture'}
                  >
                    {hasKey ? '◆' : '◇'}
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="hint">{hint ?? 'Dès qu’une propriété a une image clé (◆), chaque modification crée ou met à jour la clé à la tête de lecture.'}</p>
    </Section>
  );
}

/**
 * Courbe d'une image clé sélectionnée (de calque ou de groupe) : `prop` null = toutes les propriétés ayant
 * une clé à `t`, canaux de déformation (os, points souples) compris.
 */
function KeyframeSection({
  target,
  t,
  prop,
  onSetEase,
  onDeselect,
}: {
  target: Animated;
  t: number;
  prop: AnimatableProp | null;
  onSetEase: (props: AnimatableProp[], ease: Easing, bezier?: BezierCurve) => void;
  onDeselect: () => void;
}) {
  const { actions } = useSession();
  const props = prop ? [prop] : (Object.keys(target.tracks) as AnimatableProp[]).filter((p) => findKeyframe(target.tracks[p], t));
  const deform = (target as Partial<Layer>).deform;
  const channels = prop ? [] : Object.keys(deform?.tracks ?? {}).filter((c) => findKeyframe(deform!.tracks![c], t));
  const first = [...props.map((p) => findKeyframe(target.tracks[p], t)), ...channels.map((c) => findKeyframe(deform!.tracks![c], t))].find(Boolean);
  if (!first) return null;
  const count = props.length + channels.length;

  return (
    <Section title={`Image clé ${formatTime(t)}${prop ? ` · ${prop}` : ` · ${count} propriété(s)`}`}>
      {channels.length > 0 && <p className="hint">Dont {channels.map((c) => channelLabel(deform!, c)).join(', ')}.</p>}
      <Field label="Courbe vers la clé suivante">
        <select value={first.ease} onChange={(e) => onSetEase(props, e.target.value as Easing)}>
          {EASINGS.map((e) => (
            <option key={e} value={e}>
              {EASING_LABELS[e]}
            </option>
          ))}
        </select>
      </Field>
      {first.ease === 'bezier' && <BezierField value={first.bezier ?? DEFAULT_BEZIER} onChange={(curve) => onSetEase(props, 'bezier', curve)} />}
      <div className="button-row">
        <button type="button" onClick={() => actions.deleteSelection()}>
          Supprimer
        </button>
        <button type="button" onClick={onDeselect}>
          Désélectionner
        </button>
      </div>
    </Section>
  );
}

function RoughSection({
  rough,
  onChange,
  onUndo,
  onClear,
}: {
  rough: RoughContent;
  onChange: (patch: Partial<RoughContent>) => void;
  onUndo: () => void;
  onClear: () => void;
}) {
  return (
    <Section title="Croquis">
      <div className="field-row">
        <Field label="Couleur du prochain trait">
          <ColorField value={rough.color} onCommit={(color) => onChange({ color })} />
        </Field>
        <Field label="Épaisseur du prochain trait">
          <NumberField value={rough.strokeWidth} precision={0} min={1} max={40} suffix="px" onCommit={(strokeWidth) => onChange({ strokeWidth })} />
        </Field>
      </div>
      <Field label="Fond">
        <ColorField value={rough.background} onCommit={(background) => onChange({ background })} />
      </Field>
      <div className="button-row">
        <button type="button" disabled={rough.strokes.length === 0} onClick={onUndo} title="Retirer le dernier trait">
          ↩ Annuler le trait
        </button>
        <button type="button" disabled={rough.strokes.length === 0} onClick={onClear} title="Effacer tous les traits">
          🗑 Effacer le croquis
        </button>
      </div>
      <p className="hint">
        Activez l’outil « ✏️ Croquis » dans la barre d’outils de la scène, puis dessinez à la souris, au doigt ou au stylet. Changer la couleur/l’épaisseur
        ci-dessus ne modifie que les prochains traits, jamais ceux déjà posés. Au stylet (Apple Pencil…), l’épaisseur varie automatiquement avec la pression.{' '}
        {rough.strokes.length} trait(s).
      </p>
    </Section>
  );
}

function TextSection({
  text,
  onChange,
  customFonts,
  onImportFont,
}: {
  text: TextContent;
  onChange: (patch: Partial<TextContent>) => void;
  customFonts: CustomFont[];
  onImportFont: (file: File) => void;
}) {
  return (
    <Section title="Texte">
      <TextField multiline value={text.text} onCommit={(value) => onChange({ text: value })} />
      <div className="field-row">
        <Field label="Taille">
          <NumberField value={text.fontSize} precision={0} min={4} max={1000} suffix="px" onCommit={(fontSize) => onChange({ fontSize })} />
        </Field>
        <Field label="Alignement">
          <select value={text.align} onChange={(e) => onChange({ align: e.target.value as TextContent['align'] })}>
            {TEXT_ALIGNS.map((a) => (
              <option key={a} value={a}>
                {{ left: 'Gauche', center: 'Centre', right: 'Droite' }[a]}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <Field label="Police">
        <FontField value={text.fontFamily} onCommit={(fontFamily) => onChange({ fontFamily })} customFonts={customFonts} onImportFile={onImportFont} />
      </Field>
      <div className="field-row">
        <Field label="Couleur">
          <ColorField value={text.color} onCommit={(color) => onChange({ color })} />
        </Field>
        <Field label="Fond">
          <ColorField value={text.background} onCommit={(background) => onChange({ background })} />
        </Field>
      </div>
    </Section>
  );
}

/**
 * Autorise ou non le spectateur à annoter l'écran du lecteur (tracer, surligner, encadrer, capturer). Réglage du
 * PROJET : il part dans l'export (`sequence.json`) et le lecteur le respecte quelle que soit la page d'intégration.
 */
export function AnnotationsToggle({ enabled, onChange }: { enabled: boolean; onChange: (enabled: boolean) => void }) {
  return (
    <>
      <label className="checkbox" title="Bouton ✎ et touche A du lecteur : le spectateur dessine par-dessus l’image (la lecture se met en pause) et peut capturer l’écran">
        <input type="checkbox" checked={enabled} onChange={(e) => onChange(e.target.checked)} />
        Le spectateur peut annoter et capturer l’écran
      </label>
      <p className="hint">
        {enabled
          ? 'Le lecteur exporté affiche le bouton ✎ (tracer, surligner, encadrer, écrire, capturer).'
          : 'Désactivé : le lecteur exporté n’expose pas cette fonction, quelle que soit la page qui l’intègre. Réexportez pour l’appliquer.'}
      </p>
    </>
  );
}

/**
 * Autorise ou non le spectateur à filmer l'écran du lecteur (lecture et annotations) et à enregistrer la vidéo.
 * Réglage du PROJET, comme `AnnotationsToggle` : il part dans l'export et le lecteur le respecte partout.
 */
export function RecordingToggle({ enabled, onChange }: { enabled: boolean; onChange: (enabled: boolean) => void }) {
  return (
    <>
      <label className="checkbox" title="Bouton ⏺ et touche R du lecteur : le navigateur demande l’accord du spectateur, puis filme la lecture et les annotations">
        <input type="checkbox" checked={enabled} onChange={(e) => onChange(e.target.checked)} />
        Le spectateur peut enregistrer une vidéo de l’écran
      </label>
      <p className="hint">
        {enabled
          ? 'Le lecteur exporté affiche le bouton ⏺ (vidéo de la lecture et des annotations, enregistrée sur l’appareil du spectateur ; navigateurs d’ordinateur).'
          : 'Désactivé : le lecteur exporté n’expose pas cette fonction, quelle que soit la page qui l’intègre. Réexportez pour l’appliquer.'}
      </p>
    </>
  );
}

const ORIENTATION_OPTIONS: { value: ReadingOrientation; label: string; hint: string }[] = [
  { value: 'auto', label: 'Automatique (suit l’appareil)', hint: 'L’histoire s’affiche droite, comme l’appareil est tenu (comportement d’avant). Le spectateur peut imposer une orientation avec le bouton ⟲ du lecteur.' },
  {
    value: 'landscape',
    label: 'Paysage',
    hint: 'Sur un téléphone ou une tablette tenu en portrait, l’histoire pivote d’un quart de tour pour remplir l’écran : le spectateur tourne son appareil pour lire. Il peut changer d’orientation avec le bouton du lecteur.',
  },
  {
    value: 'portrait',
    label: 'Portrait',
    hint: 'Sur un téléphone ou une tablette tenu en paysage, l’histoire pivote d’un quart de tour : le spectateur tourne son appareil pour lire. Il peut changer d’orientation avec le bouton du lecteur.',
  },
];

/**
 * Orientation de lecture par défaut du projet (`Project.orientation`) : elle part dans l'export et s'applique
 * sur mobile/tablette (jamais sur ordinateur, qui ne se tourne pas) ; le spectateur garde le dernier mot.
 */
export function OrientationSetting({ value, onChange }: { value: ReadingOrientation; onChange: (orientation: ReadingOrientation) => void }) {
  const current = ORIENTATION_OPTIONS.find((o) => o.value === value) ?? ORIENTATION_OPTIONS[0]!;
  return (
    <>
      <Field label="Orientation de lecture par défaut (mobile, tablette)">
        <select value={value} onChange={(e) => onChange(e.target.value as ReadingOrientation)}>
          {ORIENTATION_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </Field>
      <p className="hint">{current.hint}</p>
    </>
  );
}

/** Réglages « Fonctions du lecteur » du projet (inspecteur et fenêtre d'export) : annotations, enregistrement vidéo, orientation. */
export function PlayerFeatureToggles() {
  const { store } = useSession();
  const annotations = useEditor((s) => s.project.annotations !== false);
  const recording = useEditor((s) => s.project.recording !== false);
  const orientation = useEditor((s) => s.project.orientation ?? 'auto');
  return (
    <>
      <AnnotationsToggle enabled={annotations} onChange={(enabled) => store.updateProject((p) => setProjectAnnotations(p, enabled))} />
      <RecordingToggle enabled={recording} onChange={(enabled) => store.updateProject((p) => setProjectRecording(p, enabled))} />
      <OrientationSetting value={orientation} onChange={(value) => store.updateProject((p) => setProjectOrientation(p, value))} />
    </>
  );
}
