import { describe, expect, it } from 'vitest';
import { buildSequencesFromStoryboard, createProject, parseProject, stringifyProject, type StoryboardPlan } from '@turbomedia/core';

describe('storyboard project mode', () => {
  it('initialise un script storyboard à la création', () => {
    const project = createProject({ title: 'Storyboard test', projectType: 'storyboard' });
    expect(project.projectType).toBe('storyboard');
    expect(project.storyboard?.sequences.length).toBeGreaterThan(0);
    expect(project.storyboard?.sequences[0]?.scenes[0]?.plans.length).toBeGreaterThan(0);
  });

  it('génère des séquences TurboMédia depuis des scènes storyboard', () => {
    const project = createProject({ title: 'Storyboard conversion', projectType: 'storyboard' });
    const sequence = project.storyboard!.sequences[0]!;
    const scene = sequence.scenes[0]!;
    const seqAssetId = 'asset-seq';
    const sceneAssetId = 'asset-scene';
    const planAssetId = 'asset-plan';
    const plans: StoryboardPlan[] = [
      { ...scene.plans[0]!, title: 'Plan 1', text: 'Intro', durationMs: 1200, framing: 'wide', status: 'todo', assetIds: [planAssetId] },
      { id: 'plan-2', title: 'Plan 2', text: 'Action', durationMs: 1800, framing: 'close-up', status: 'wip' },
    ];
    const custom = {
      ...project,
      assets: [
        { id: seqAssetId, type: 'image' as const, name: 'asset seq', src: 'assets/seq.png' },
        { id: sceneAssetId, type: 'image' as const, name: 'asset scene', src: 'assets/scene.png' },
        { id: planAssetId, type: 'image' as const, name: 'asset plan', src: 'assets/plan.png' },
      ],
      storyboard: { sequences: [{ ...sequence, assetIds: [seqAssetId], scenes: [{ ...scene, title: 'Scène convertie', assetIds: [sceneAssetId], plans }] }] },
    };

    const converted = buildSequencesFromStoryboard(custom, [{ sequenceId: sequence.id, sceneId: scene.id }]);
    expect(converted.sequences).toHaveLength(1);
    expect(converted.sequences[0]?.name).toBe('Scène convertie');
    expect(converted.sequences[0]?.shots).toHaveLength(2);
    expect(converted.sequences[0]?.shots[0]?.start).toBe(0);
    expect(converted.sequences[0]?.shots[1]?.start).toBe(1200);
    expect(converted.sequences[0]?.shots[0]?.framing).toBe('wide');
    expect(converted.sequences[0]?.shots[0]?.assetIds).toEqual([seqAssetId, sceneAssetId, planAssetId]);
    expect(converted.sequences[0]?.shots[1]?.assetIds).toEqual([seqAssetId, sceneAssetId]);
    expect(converted.storyboard?.sequences[0]?.scenes[0]?.plans[0]?.links?.[0]?.shotId).toBe(converted.sequences[0]?.shots[0]?.id);
  });

  it('conserve le storyboard au parsing JSON', () => {
    const project = createProject({ title: 'Persist', projectType: 'storyboard' });
    const parsed = parseProject(JSON.parse(stringifyProject(project)));
    expect(parsed.projectType).toBe('storyboard');
    expect(parsed.storyboard?.sequences[0]?.scenes.length).toBeGreaterThan(0);
  });

  it('ne garde que les assets storyboard connus au parsing', () => {
    const project = createProject({ title: 'Storyboard assets', projectType: 'storyboard' });
    const sequence = project.storyboard!.sequences[0]!;
    const scene = sequence.scenes[0]!;
    const plan = scene.plans[0]!;
    const knownAssetId = 'asset-ok';
    const parsed = parseProject({
      ...project,
      assets: [{ id: knownAssetId, type: 'image', name: 'ok', src: 'assets/ok.png' }],
      storyboard: {
        sequences: [
          {
            ...sequence,
            assetIds: [knownAssetId, 'missing-sequence'],
            scenes: [
              {
                ...scene,
                assetIds: [knownAssetId, 'missing-scene'],
                plans: [{ ...plan, assetIds: [knownAssetId, 'missing-plan'] }],
              },
            ],
          },
        ],
      },
      sequences: [
        {
          ...project.sequences[0]!,
          shots: [{ id: 'shot-1', start: 0, title: 'Plan', text: '', assetIds: [knownAssetId, 'missing-shot'] }],
        },
      ],
    });

    expect(parsed.storyboard?.sequences[0]?.assetIds).toEqual([knownAssetId]);
    expect(parsed.storyboard?.sequences[0]?.scenes[0]?.assetIds).toEqual([knownAssetId]);
    expect(parsed.storyboard?.sequences[0]?.scenes[0]?.plans[0]?.assetIds).toEqual([knownAssetId]);
    expect(parsed.sequences[0]?.shots[0]?.assetIds).toEqual([knownAssetId]);
  });
});
