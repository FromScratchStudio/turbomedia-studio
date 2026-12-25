import { useEffect, useMemo, useState } from 'react';
import {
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
  type StoryboardPlan,
} from '@turbomedia/core';
import { Field, NumberField, TextField } from '../components/fields';
import { notify } from '../components/notify';
import { useEditor, useSession } from '../state/context';

const FRAMING_OPTIONS = Object.fromEntries(Object.entries(SHOT_FRAMING_LABELS).map(([k, v]) => [k, `${v.short} — ${v.label}`])) as Record<keyof typeof SHOT_FRAMING_LABELS, string>;
const STATUS_OPTIONS = Object.fromEntries(Object.entries(SHOT_STATUS_LABELS).map(([k, v]) => [k, v.label])) as Record<keyof typeof SHOT_STATUS_LABELS, string>;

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

interface Props {
  onClose: () => void;
  onSwitchToTurbo: () => void;
}

export function StoryboardEditor({ onClose, onSwitchToTurbo }: Props) {
  const { store } = useSession();
  const project = useEditor((state) => state.project);
  const storyboard = useMemo(() => ensureStoryboardScript(project), [project]);
  const [selectedSequenceId, setSelectedSequenceId] = useState<string | null>(null);
  const [selectedSceneId, setSelectedSceneId] = useState<string | null>(null);
  const [selectedPlanId, setSelectedPlanId] = useState<string | null>(null);
  const [selectedScenes, setSelectedScenes] = useState<Set<string>>(new Set());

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
                <TextField value={selectedScene.title} onCommit={(title) => updateStoryboard((script) => ({ sequences: script.sequences.map((sequence) => (sequence.id !== selectedSequence?.id ? sequence : { ...sequence, scenes: sequence.scenes.map((scene) => (scene.id === selectedScene.id ? { ...scene, title } : scene)) })) }))} />
              </Field>
              <Field label="Synopsis de scène">
                <TextField value={selectedScene.synopsis} multiline onCommit={(synopsis) => updateStoryboard((script) => ({ sequences: script.sequences.map((sequence) => (sequence.id !== selectedSequence?.id ? sequence : { ...sequence, scenes: sequence.scenes.map((scene) => (scene.id === selectedScene.id ? { ...scene, synopsis } : scene)) })) }))} />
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
