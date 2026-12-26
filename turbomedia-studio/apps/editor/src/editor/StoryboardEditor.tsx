import { useEffect, useMemo, useRef, useState } from 'react';
import {
  addAsset,
  buildSequencesFromStoryboard,
  createStoryboardPlan,
  createStoryboardScene,
  createStoryboardSequence,
  defaultStoryboardScript,
  ensureStoryboardScript,
  SHOT_ANGLE_LABELS,
  SHOT_FRAMING_LABELS,
  SHOT_MOVEMENT_LABELS,
  SHOT_SETTING_LABELS,
  SHOT_STATUS_LABELS,
  SHOT_TIME_OF_DAY_LABELS,
  type Asset,
  type StoryboardPlan,
} from '@turbomedia/core';
import { Dialog } from '../components/Dialog';
import { Field, NumberField, TextField } from '../components/fields';
import { ASSET_ICONS } from '../components/format';
import { notify, notifyError } from '../components/notify';
import { importFiles } from '../services/assetImport';
import { useAssetUrlsVersion, useEditor, useSession, useThumbnailsVersion } from '../state/context';
import type { Thumbnail } from '../state/thumbnails';

const FRAMING_OPTIONS = Object.fromEntries(Object.entries(SHOT_FRAMING_LABELS).map(([k, v]) => [k, `${v.short} — ${v.label}`])) as Record<keyof typeof SHOT_FRAMING_LABELS, string>;
const STATUS_OPTIONS = Object.fromEntries(Object.entries(SHOT_STATUS_LABELS).map(([k, v]) => [k, v.label])) as Record<keyof typeof SHOT_STATUS_LABELS, string>;
const WAVEFORM_BAR_WIDTH = 0.8;

const sceneKey = (sequenceId: string, sceneId: string) => `${sequenceId}:${sceneId}`;

function ChoiceField<K extends string>({ label, value, labels, onChange }: { label: string; value: K | undefined; labels: Record<K, string>; onChange: (value: K | undefined) => void }) {
  return (
    <Field label={label}>
      <select value={value ?? ''} onChange={(e) => onChange((e.target.value || undefined) as K | undefined)}>
        <option value="">—</option>
        {(Object.keys(labels) as K[]).map((key) => (
          <option key={key} value={key}>
            {labels[key]}
          </option>
        ))}
      </select>
    </Field>
  );
}

function csv(value: string[] | undefined): string {
  return (value ?? []).join(', ');
}

function parseCsv(value: string): string[] | undefined {
  const parsed = value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  return parsed.length > 0 ? parsed : undefined;
}

function toggleAsset(list: readonly string[] | undefined, assetId: string): string[] | undefined {
  const next = list?.includes(assetId) ? list.filter((id) => id !== assetId) : [...(list ?? []), assetId];
  return next.length > 0 ? next : undefined;
}

function AssetPicker({
  label,
  assets,
  selectedIds,
  onToggle,
}: {
  label: string;
  assets: Asset[];
  selectedIds: readonly string[] | undefined;
  onToggle: (assetId: string) => void;
}) {
  const { assetUrls } = useSession();
  useAssetUrlsVersion();
  const [previewAsset, setPreviewAsset] = useState<Asset | null>(null);
  const previewUrl = previewAsset ? assetUrls.resolve(previewAsset) : '';
  return (
    <Field label={label}>
      {assets.length === 0 ? (
        <p className="hint">Importez des ressources pour pouvoir les associer.</p>
      ) : (
        <div className="storyboard__assets">
          {assets.map((asset) => (
            <AssetChoice
              key={asset.id}
              asset={asset}
              checked={selectedIds?.includes(asset.id) ?? false}
              onToggle={() => onToggle(asset.id)}
              onPreview={() => setPreviewAsset(asset)}
            />
          ))}
        </div>
      )}
      {previewAsset && (
        <AssetPreviewDialog
          asset={previewAsset}
          url={previewUrl}
          onClose={() => setPreviewAsset(null)}
        />
      )}
    </Field>
  );
}

function useStoryboardAssetThumbnail(asset: Asset): Thumbnail | undefined {
  const { assetUrls, thumbnails } = useSession();
  useAssetUrlsVersion();
  useThumbnailsVersion();
  const url = assetUrls.resolve(asset);

  useEffect(() => {
    if (url) thumbnails.ensure(asset, url);
  }, [asset, thumbnails, url]);

  return thumbnails.resolve(asset);
}

function AssetChoice({ asset, checked, onToggle, onPreview }: { asset: Asset; checked: boolean; onToggle: () => void; onPreview: () => void }) {
  const { assetUrls } = useSession();
  useAssetUrlsVersion();
  const thumb = useStoryboardAssetThumbnail(asset);
  const url = assetUrls.resolve(asset);
  const previewable = (asset.type === 'image' || asset.type === 'video' || asset.type === 'audio') && !!url;
  return (
    <div className="storyboard-asset">
      <button type="button" className="storyboard-asset__thumb" onClick={previewable ? onPreview : undefined} disabled={!previewable} title={previewable ? 'Prévisualiser' : 'Aperçu indisponible'}>
        {thumb ? (
          thumb.kind === 'audio' ? (
            <svg viewBox={`0 0 ${thumb.peaks.length} 100`} preserveAspectRatio="none" aria-hidden>
              {thumb.peaks.map((peak, i) => (
                <rect key={i} x={i} y={(100 - Math.max(4, peak * 100)) / 2} width={WAVEFORM_BAR_WIDTH} height={Math.max(4, peak * 100)} />
              ))}
            </svg>
          ) : (
            <img src={thumb.url} alt="" />
          )
        ) : (
          <span>{ASSET_ICONS[asset.type]}</span>
        )}
      </button>
      <label className="checkbox storyboard-asset__label">
        <input type="checkbox" checked={checked} onChange={onToggle} />
        <span title={asset.name}>{asset.name}</span>
      </label>
      <button type="button" className="icon-button storyboard-asset__preview" onClick={onPreview} disabled={!previewable} title={previewable ? 'Ouvrir la prévisualisation' : 'Aperçu indisponible'}>
        👁
      </button>
    </div>
  );
}

function AssetPreviewDialog({ asset, url, onClose }: { asset: Asset; url: string; onClose: () => void }) {
  return (
    <Dialog
      title={`Aperçu — ${asset.name}`}
      onClose={onClose}
      footer={
        <button type="button" onClick={onClose}>
          Fermer
        </button>
      }
    >
      <div className="storyboard-preview">
        {(asset.type === 'image' || asset.type === 'video' || asset.type === 'audio') && url ? (
          asset.type === 'image' ? (
            <img src={url} alt={asset.name} className="storyboard-preview__media" />
          ) : asset.type === 'video' ? (
            <video src={url} controls className="storyboard-preview__media" />
          ) : (
            <audio src={url} controls className="storyboard-preview__audio" />
          )
        ) : (
          <p className="hint">Aperçu non disponible pour ce type de ressource.</p>
        )}
      </div>
    </Dialog>
  );
}

interface Props {
  onClose: () => void;
  onSwitchToTurbo: () => void;
}

export function StoryboardEditor({ onClose, onSwitchToTurbo }: Props) {
  const { store, files, assetUrls } = useSession();
  const project = useEditor((state) => state.project);
  const storyboard = useMemo(() => ensureStoryboardScript(project), [project]);
  const assetInput = useRef<HTMLInputElement>(null);
  const [selectedSequenceId, setSelectedSequenceId] = useState<string | null>(null);
  const [selectedSceneId, setSelectedSceneId] = useState<string | null>(null);
  const [selectedPlanId, setSelectedPlanId] = useState<string | null>(null);
  const [selectedScenes, setSelectedScenes] = useState<Set<string>>(new Set());
  const [importing, setImporting] = useState(false);

  useEffect(() => {
    if (!project.storyboard) {
      store.updateProject((current) => ({ ...current, storyboard: defaultStoryboardScript(), projectType: 'storyboard' }), { record: false });
    }
  }, [project.storyboard, store]);

  const selectedSequence = storyboard.sequences.find((sequence) => sequence.id === selectedSequenceId) ?? storyboard.sequences[0];
  const selectedScene = selectedSequence?.scenes.find((scene) => scene.id === selectedSceneId) ?? selectedSequence?.scenes[0];
  const selectedPlan = selectedScene?.plans.find((plan) => plan.id === selectedPlanId) ?? selectedScene?.plans[0];

  useEffect(() => {
    if (!selectedSequence && storyboard.sequences[0]) setSelectedSequenceId(storyboard.sequences[0].id);
  }, [selectedSequence, storyboard]);
  useEffect(() => {
    if (!selectedScene && selectedSequence?.scenes[0]) setSelectedSceneId(selectedSequence.scenes[0].id);
  }, [selectedScene, selectedSequence]);
  useEffect(() => {
    if (!selectedPlan && selectedScene?.plans[0]) setSelectedPlanId(selectedScene.plans[0].id);
  }, [selectedPlan, selectedScene]);

  const updateStoryboard = (recipe: (script: NonNullable<typeof project.storyboard>) => NonNullable<typeof project.storyboard>) => {
    store.updateProject((current) => {
      const script = ensureStoryboardScript(current);
      return { ...current, storyboard: recipe(script), projectType: 'storyboard' };
    });
  };

  const updatePlan = (patch: Partial<StoryboardPlan>) => {
    if (!selectedSequence || !selectedScene || !selectedPlan) return;
    updateStoryboard((script) => ({
      sequences: script.sequences.map((sequence) =>
        sequence.id !== selectedSequence.id
          ? sequence
          : {
              ...sequence,
              scenes: sequence.scenes.map((scene) =>
                scene.id !== selectedScene.id
                  ? scene
                  : {
                      ...scene,
                      plans: scene.plans.map((plan) => (plan.id === selectedPlan.id ? { ...plan, ...patch } : plan)),
                    },
              ),
            },
      ),
    }));
  };

  const updateSequence = (recipe: (sequence: NonNullable<typeof selectedSequence>) => NonNullable<typeof selectedSequence>) => {
    if (!selectedSequence) return;
    updateStoryboard((script) => ({
      sequences: script.sequences.map((sequence) => (sequence.id === selectedSequence.id ? recipe(sequence) : sequence)),
    }));
  };

  const updateScene = (recipe: (scene: NonNullable<typeof selectedScene>) => NonNullable<typeof selectedScene>) => {
    if (!selectedSequence || !selectedScene) return;
    updateStoryboard((script) => ({
      sequences: script.sequences.map((sequence) =>
        sequence.id !== selectedSequence.id
          ? sequence
          : {
              ...sequence,
              scenes: sequence.scenes.map((scene) => (scene.id === selectedScene.id ? recipe(scene) : scene)),
            },
      ),
    }));
  };

  const importList = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setImporting(true);
    try {
      const { assets, rejected } = await importFiles(Array.from(fileList), files);
      if (assets.length > 0) {
        store.updateProject((current) => assets.reduce(addAsset, current));
        await assetUrls.load(assets);
        notify(`${assets.length} ressource(s) importée(s)`, 'success');
      }
      if (rejected.length > 0) notify(`Format non pris en charge : ${rejected.join(', ')}`, 'error');
    } catch (error) {
      notifyError(error, 'Import');
    } finally {
      setImporting(false);
    }
  };

  const generateTurbo = () => {
    const refs = [...selectedScenes].map((key) => {
      const [sequenceId, sceneId] = key.split(':');
      return { sequenceId: sequenceId ?? '', sceneId: sceneId ?? '' };
    });
    store.updateProject((current) => buildSequencesFromStoryboard(current, refs));
    notify(`${refs.length} scène(s) convertie(s) en séquences TurboMédia.`, 'success');
    onSwitchToTurbo();
  };

  return (
    <div className="storyboard">
      <header className="topbar">
        <button type="button" className="icon-button" onClick={onClose} title="Retour à l’accueil" aria-label="Retour à l’accueil">
          ←
        </button>
        <div className="topbar__title">
          <TextField value={project.title} onCommit={(title) => store.updateProject((current) => ({ ...current, title: title.trim() || current.title }))} />
        </div>
        <span className="muted">Mode storyboard</span>
        <div className="spacer" />
        <button type="button" onClick={() => assetInput.current?.click()} disabled={importing}>
          {importing ? 'Import…' : 'Importer des ressources'}
        </button>
        <input ref={assetInput} type="file" multiple accept="image/*,video/*,audio/*,.html,.htm" hidden onChange={(e) => void importList(e.target.files).finally(() => (e.target.value = ''))} />
        <button type="button" onClick={onSwitchToTurbo}>
          Ouvrir le mode TurboMédia
        </button>
        <button type="button" className="primary" onClick={generateTurbo} disabled={selectedScenes.size === 0}>
          Générer le découpage TurboMédia ({selectedScenes.size})
        </button>
      </header>

      <div className="storyboard__layout">
        <aside className="panel storyboard__script">
          <header className="panel__header">
            <h3>Script narratif</h3>
            <button type="button" onClick={() => updateStoryboard((script) => ({ sequences: [...script.sequences, createStoryboardSequence(script.sequences.length + 1)] }))}>
              ＋ Séquence
            </button>
          </header>
          <div className="storyboard__sections">
            {storyboard.sequences.map((sequence) => (
              <section key={sequence.id} className="storyboard__sequence">
                <button type="button" className={`storyboard__sequence-title${selectedSequence?.id === sequence.id ? ' active' : ''}`} onClick={() => setSelectedSequenceId(sequence.id)}>
                  {sequence.title}
                </button>
                <ul>
                  {sequence.scenes.map((scene) => {
                    const key = sceneKey(sequence.id, scene.id);
                    return (
                      <li key={scene.id}>
                        <label className="checkbox">
                          <input
                            type="checkbox"
                            checked={selectedScenes.has(key)}
                            onChange={(e) =>
                              setSelectedScenes((current) => {
                                const next = new Set(current);
                                if (e.target.checked) next.add(key);
                                else next.delete(key);
                                return next;
                              })
                            }
                          />
                          <button
                            type="button"
                            className={`storyboard__scene-title${selectedScene?.id === scene.id ? ' active' : ''}`}
                            onClick={() => {
                              setSelectedSequenceId(sequence.id);
                              setSelectedSceneId(scene.id);
                            }}
                          >
                            {scene.title}
                          </button>
                        </label>
                        {selectedScene?.id === scene.id && (
                          <ul className="storyboard__plans">
                            {scene.plans.map((plan) => (
                              <li key={plan.id}>
                                <button type="button" className={selectedPlan?.id === plan.id ? 'active' : ''} onClick={() => setSelectedPlanId(plan.id)}>
                                  {plan.title || 'Plan sans titre'}
                                </button>
                              </li>
                            ))}
                            <li>
                              <button type="button" onClick={() => updateStoryboard((script) => ({ sequences: script.sequences.map((candidate) => (candidate.id !== sequence.id ? candidate : { ...candidate, scenes: candidate.scenes.map((candidateScene) => (candidateScene.id !== scene.id ? candidateScene : { ...candidateScene, plans: [...candidateScene.plans, createStoryboardPlan(candidateScene.plans.length + 1)] })) })) }))}>
                                ＋ Plan
                              </button>
                            </li>
                          </ul>
                        )}
                      </li>
                    );
                  })}
                  <li>
                    <button type="button" onClick={() => updateStoryboard((script) => ({ sequences: script.sequences.map((candidate) => (candidate.id !== sequence.id ? candidate : { ...candidate, scenes: [...candidate.scenes, createStoryboardScene(candidate.scenes.length + 1)] })) }))}>
                      ＋ Scène
                    </button>
                  </li>
                </ul>
              </section>
            ))}
          </div>
        </aside>

        <section className="panel storyboard__editor">
          <header className="panel__header">
            <h3>Édition de plan</h3>
          </header>
          {!selectedScene || !selectedPlan ? (
            <p className="hint">Ajoutez une scène et un plan pour commencer.</p>
          ) : (
            <div className="storyboard__fields">
              <Field label="Titre de la scène">
                <TextField value={selectedScene.title} onCommit={(title) => updateScene((scene) => ({ ...scene, title }))} />
              </Field>
              <Field label="Synopsis de scène">
                <TextField value={selectedScene.synopsis} multiline onCommit={(synopsis) => updateScene((scene) => ({ ...scene, synopsis }))} />
              </Field>
              <Field label="Titre du plan">
                <TextField value={selectedPlan.title} onCommit={(title) => updatePlan({ title })} />
              </Field>
              <Field label="Description du plan">
                <TextField value={selectedPlan.text} multiline onCommit={(text) => updatePlan({ text })} />
              </Field>
              <Field label="Durée estimée">
                <NumberField value={selectedPlan.durationMs} min={100} max={60_000} precision={0} suffix="ms" onCommit={(durationMs) => updatePlan({ durationMs })} />
              </Field>

              <div className="field-row">
                <ChoiceField label="Valeur de plan" value={selectedPlan.framing} labels={FRAMING_OPTIONS} onChange={(framing) => updatePlan({ framing })} />
                <ChoiceField label="Angle" value={selectedPlan.angle} labels={SHOT_ANGLE_LABELS} onChange={(angle) => updatePlan({ angle })} />
              </div>
              <ChoiceField label="Mouvement caméra" value={selectedPlan.movement} labels={SHOT_MOVEMENT_LABELS} onChange={(movement) => updatePlan({ movement })} />
              <div className="field-row">
                <ChoiceField label="Int./Ext." value={selectedPlan.setting} labels={SHOT_SETTING_LABELS} onChange={(setting) => updatePlan({ setting })} />
                <ChoiceField label="Moment" value={selectedPlan.timeOfDay} labels={SHOT_TIME_OF_DAY_LABELS} onChange={(timeOfDay) => updatePlan({ timeOfDay })} />
              </div>
              <ChoiceField label="Statut" value={selectedPlan.status} labels={STATUS_OPTIONS} onChange={(status) => updatePlan({ status })} />

              <Field label="Objectif">
                <TextField value={selectedPlan.goal ?? ''} multiline onCommit={(goal) => updatePlan({ goal })} />
              </Field>
              <div className="field-row">
                <Field label="Ambiance">
                  <TextField value={selectedPlan.mood ?? ''} onCommit={(mood) => updatePlan({ mood })} />
                </Field>
                <Field label="Ton">
                  <TextField value={selectedPlan.tone ?? ''} onCommit={(tone) => updatePlan({ tone })} />
                </Field>
              </div>
              <Field label="Lieu">
                <TextField value={selectedPlan.location ?? ''} onCommit={(location) => updatePlan({ location })} />
              </Field>
              <Field label="Dialogues">
                <TextField value={selectedPlan.dialogue ?? ''} multiline onCommit={(dialogue) => updatePlan({ dialogue })} />
              </Field>
              <Field label="Son">
                <TextField value={selectedPlan.sound ?? ''} onCommit={(sound) => updatePlan({ sound })} />
              </Field>
              <Field label="Personnages (séparés par des virgules)">
                <TextField value={csv(selectedPlan.characters)} onCommit={(value) => updatePlan({ characters: parseCsv(value) })} />
              </Field>
              <Field label="Palette (#rrggbb, séparés par des virgules)">
                <TextField value={csv(selectedPlan.palette)} onCommit={(value) => updatePlan({ palette: parseCsv(value) })} />
              </Field>
              <AssetPicker label="Assets de séquence" assets={project.assets} selectedIds={selectedSequence?.assetIds} onToggle={(assetId) => updateSequence((sequence) => ({ ...sequence, assetIds: toggleAsset(sequence.assetIds, assetId) }))} />
              <AssetPicker label="Assets de scène" assets={project.assets} selectedIds={selectedScene.assetIds} onToggle={(assetId) => updateScene((scene) => ({ ...scene, assetIds: toggleAsset(scene.assetIds, assetId) }))} />
              <AssetPicker label="Assets du plan" assets={project.assets} selectedIds={selectedPlan.assetIds} onToggle={(assetId) => updatePlan({ assetIds: toggleAsset(selectedPlan.assetIds, assetId) })} />

              {selectedPlan.links && selectedPlan.links.length > 0 && (
                <p className="hint">
                  Liens TurboMédia : {selectedPlan.links.map((link) => `${link.sequenceId.slice(0, 6)}→${link.shotId.slice(0, 6)}`).join(', ')}
                </p>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
