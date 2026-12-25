import { createId } from './ids';
import { cleanShot } from './shots';
import { createSequence } from './factory';
import type { Project, Sequence, Shot, StoryboardPlan, StoryboardScene, StoryboardScript, StoryboardSequence } from './types';

export const DEFAULT_STORYBOARD_PLAN_DURATION = 4_000;
export const MIN_STORYBOARD_PLAN_DURATION = 100;

export interface StoryboardSceneRef {
  sequenceId: string;
  sceneId: string;
}

export function createStoryboardPlan(index = 1): StoryboardPlan {
  return { id: createId(), title: `Plan ${index}`, text: '', durationMs: DEFAULT_STORYBOARD_PLAN_DURATION };
}

export function createStoryboardScene(index = 1): StoryboardScene {
  return { id: createId(), title: `Scène ${index}`, synopsis: '', plans: [createStoryboardPlan()] };
}

export function createStoryboardSequence(index = 1): StoryboardSequence {
  return { id: createId(), title: `Séquence ${index}`, scenes: [createStoryboardScene()] };
}

export function defaultStoryboardScript(): StoryboardScript {
  return { sequences: [createStoryboardSequence()] };
}

export function ensureStoryboardScript(project: Project): StoryboardScript {
  return project.storyboard ?? defaultStoryboardScript();
}

function shotFromPlan(plan: StoryboardPlan, start: number, fallbackIndex: number, inheritedAssetIds: readonly string[]): Shot {
  return cleanShot({
    id: createId(),
    start,
    title: plan.title.trim() || `Plan ${fallbackIndex + 1}`,
    text: plan.text,
    goal: plan.goal,
    mood: plan.mood,
    tone: plan.tone,
    location: plan.location,
    dialogue: plan.dialogue,
    sound: plan.sound,
    framing: plan.framing,
    angle: plan.angle,
    movement: plan.movement,
    setting: plan.setting,
    timeOfDay: plan.timeOfDay,
    status: plan.status,
    characters: plan.characters,
    palette: plan.palette,
    assetIds: [...inheritedAssetIds, ...(plan.assetIds ?? [])],
  });
}

function sequenceFromScene(source: { sequence: StoryboardSequence; scene: StoryboardScene }): { sequence: Sequence; links: { planId: string; sequenceId: string; shotId: string }[] } {
  const { sequence: storyboardSequence, scene } = source;
  const plans = scene.plans.length > 0 ? scene.plans : [createStoryboardPlan()];
  let time = 0;
  const shots: Shot[] = [];
  const links: { planId: string; sequenceId: string; shotId: string }[] = [];
  for (let i = 0; i < plans.length; i += 1) {
    const plan = plans[i]!;
    const shot = shotFromPlan(plan, time, i, [...(storyboardSequence.assetIds ?? []), ...(scene.assetIds ?? [])]);
    shots.push(shot);
    links.push({ planId: plan.id, sequenceId: '', shotId: shot.id });
    time += Math.max(MIN_STORYBOARD_PLAN_DURATION, Math.round(plan.durationMs || DEFAULT_STORYBOARD_PLAN_DURATION));
  }
  const sequence = createSequence(scene.title.trim() || 'Scène', Math.max(MIN_STORYBOARD_PLAN_DURATION, time));
  sequence.shots = shots;
  for (const link of links) link.sequenceId = sequence.id;
  return { sequence, links };
}

export function buildSequencesFromStoryboard(project: Project, selected: readonly StoryboardSceneRef[]): Project {
  const storyboard = ensureStoryboardScript(project);
  const selectedIds = new Set(selected.map((s) => `${s.sequenceId}:${s.sceneId}`));
  const sourceScenes = storyboard.sequences.flatMap((sequence) => sequence.scenes.filter((scene) => selectedIds.has(`${sequence.id}:${scene.id}`)).map((scene) => ({ sequence, scene })));
  if (sourceScenes.length === 0) return project;

  const linksByPlan = new Map<string, { sequenceId: string; shotId: string }[]>();
  const generated = sourceScenes.map((source) => {
    const { sequence, links } = sequenceFromScene(source);
    for (const link of links) {
      const current = linksByPlan.get(link.planId) ?? [];
      current.push({ sequenceId: link.sequenceId, shotId: link.shotId });
      linksByPlan.set(link.planId, current);
    }
    return sequence;
  });

  const updatedStoryboard: StoryboardScript = {
    sequences: storyboard.sequences.map((sequence) => ({
      ...sequence,
      scenes: sequence.scenes.map((scene) => ({
        ...scene,
        plans: scene.plans.map((plan) => ({ ...plan, links: linksByPlan.get(plan.id) ?? plan.links })),
      })),
    })),
  };

  return { ...project, sequences: generated, storyboard: updatedStoryboard };
}
