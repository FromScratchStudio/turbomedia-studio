import { describe, expect, it } from 'vitest';
import { createLayerForAsset, createProject, detectAssetType, parseProject, ProjectValidationError } from '../src';

describe('parseProject', () => {
  it('accepte un projet créé par la fabrique (aller-retour JSON)', () => {
    const project = createProject({ title: 'Épisode 1' });
    const asset = { id: 'a1', type: 'image' as const, name: 'case', src: 'assets/a1.png', width: 800, height: 600, originalName: 'Case 01.png' };
    project.assets.push(asset);
    project.sequences[0]!.layers.push(createLayerForAsset(asset, project.stage, { start: 0, end: 3000 }));
    const parsed = parseProject(JSON.parse(JSON.stringify(project)));
    expect(parsed).toEqual(project);
    expect(parsed.assets[0]!.originalName).toBe('Case 01.png');
  });

  it('complète les champs optionnels', () => {
    const parsed = parseProject({
      format: 'turbomedia',
      version: 1,
      id: 'p',
      stage: { width: 100, height: 100 },
      sequences: [{ id: 's', duration: 1000, layers: [{ id: 'l', kind: 'text', end: 500 }] }],
    });
    const layer = parsed.sequences[0]!.layers[0]!;
    expect(layer.visible).toBe(true);
    expect(layer.text?.text).toBe('Texte');
    expect(layer.props.width).toBe(100);
  });

  it('situe précisément l\'erreur', () => {
    const bad = {
      format: 'turbomedia',
      version: 1,
      id: 'p',
      stage: { width: 100, height: 100 },
      sequences: [{ id: 's', duration: 1000, layers: [{ id: 'l', kind: 'image', assetId: 'nope', end: 10 }] }],
    };
    expect(() => parseProject(bad)).toThrowError(ProjectValidationError);
    expect(() => parseProject(bad)).toThrowError('$.sequences[0].layers[0].assetId');
  });

  it('refuse une version future', () => {
    expect(() => parseProject({ format: 'turbomedia', version: 99 })).toThrowError('$.version');
  });
});

describe('detectAssetType', () => {
  it.each([
    ['a.PNG', '', 'image'],
    ['a.webm', '', 'video'],
    ['a.bin', 'audio/mpeg', 'audio'],
    ['page.html', '', 'html'],
    ['a.zip', '', null],
  ])('%s (%s) → %s', (name, mime, expected) => {
    expect(detectAssetType(name, mime)).toBe(expected);
  });
});
