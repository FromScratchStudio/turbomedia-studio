import { describe, expect, it } from 'vitest';
import { addRoughStroke, createLayerForAsset, createProject, createRoughLayer, detectAssetType, parseProject, ProjectValidationError } from '../src';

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

  it('complète les effets audio partiels avec les valeurs neutres', () => {
    const parsed = parseProject({
      format: 'turbomedia',
      version: 1,
      id: 'p',
      stage: { width: 100, height: 100 },
      assets: [{ id: 'a1', type: 'audio', name: 'son', src: 'assets/a1.mp3' }],
      sequences: [
        {
          id: 's',
          duration: 1000,
          layers: [
            {
              id: 'l',
              kind: 'audio',
              assetId: 'a1',
              end: 500,
              muted: true,
              props: { pan: -0.5 },
              audioEffects: { eq: { low: 6 }, reverb: { mix: 0.3 } },
            },
          ],
        },
      ],
    });
    const layer = parsed.sequences[0]!.layers[0]!;
    expect(layer.muted).toBe(true);
    expect(layer.props.pan).toBe(-0.5);
    expect(layer.audioEffects).toEqual({
      eq: { low: 6, mid: 0, high: 0 },
      filter: { type: 'none', frequency: 1000, resonance: 1 },
      compressor: { enabled: false, threshold: -24, ratio: 4, attack: 0.02, release: 0.25 },
      reverb: { mix: 0.3, decay: 1.5 },
    });
  });

  it('accepte une trajectoire de mouvement et la progression le long de la courbe (aller-retour)', () => {
    const project = createProject({ title: 'Trajectoire' });
    const asset = { id: 'a1', type: 'image' as const, name: 'logo', src: 'assets/a1.png' };
    project.assets.push(asset);
    const layer = createLayerForAsset(asset, project.stage, { start: 0, end: 3000 });
    layer.motionPath = { d: 'M0,0 C10,0 20,10 30,10' };
    layer.props.progress = 0.4;
    project.sequences[0]!.layers.push(layer);

    const parsed = parseProject(JSON.parse(JSON.stringify(project)));
    const parsedLayer = parsed.sequences[0]!.layers[0]!;
    expect(parsedLayer.motionPath).toEqual({ d: 'M0,0 C10,0 20,10 30,10' });
    expect(parsedLayer.props.progress).toBe(0.4);
  });

  it('ignore une trajectoire vide et complète `progress` à 0 par défaut', () => {
    const parsed = parseProject({
      format: 'turbomedia',
      version: 1,
      id: 'p',
      stage: { width: 100, height: 100 },
      sequences: [{ id: 's', duration: 1000, layers: [{ id: 'l', kind: 'text', end: 500, motionPath: { d: '' } }] }],
    });
    const layer = parsed.sequences[0]!.layers[0]!;
    expect(layer.motionPath).toBeUndefined();
    expect(layer.props.progress).toBe(0);
  });

  it('accepte un calque « rough » (croquis) et ses traits, aller-retour JSON', () => {
    const project = createProject({ title: 'Storyboard' });
    let layer = createRoughLayer(project.stage, { start: 0, end: 3000 });
    layer = addRoughStroke(layer, project.stage, 'M0,0 L10,10');
    project.sequences[0]!.layers.push(layer);

    const parsed = parseProject(JSON.parse(JSON.stringify(project)));
    const parsedLayer = parsed.sequences[0]!.layers[0]!;
    expect(parsedLayer.kind).toBe('rough');
    expect(parsedLayer.rough?.strokes).toEqual(['M0,0 L10,10']);
    expect(parsedLayer.rough?.width).toBe(project.stage.width);
  });

  it('complète un calque « rough » sans contenu avec un croquis vide calé sur la scène', () => {
    const parsed = parseProject({
      format: 'turbomedia',
      version: 1,
      id: 'p',
      stage: { width: 200, height: 100 },
      sequences: [{ id: 's', duration: 1000, layers: [{ id: 'l', kind: 'rough', end: 500 }] }],
    });
    const layer = parsed.sequences[0]!.layers[0]!;
    expect(layer.rough).toEqual({ strokes: [], width: 200, height: 100, color: '#ffe066', strokeWidth: 4, background: 'transparent' });
  });

  it('accepte un asset « code » (extrait HTML collé, sans fichier)', () => {
    const project = createProject({ title: 'Épisode 1' });
    const asset = { id: 'a1', type: 'code' as const, name: 'Vidéo YouTube', src: 'data:text/html;charset=utf-8,%3Ciframe%3E%3C%2Fiframe%3E', width: 1280, height: 720 };
    project.assets.push(asset);
    const layer = createLayerForAsset(asset, project.stage, { start: 0, end: 3000 });
    expect(layer.interactive).toBe(true);
    project.sequences[0]!.layers.push(layer);
    const parsed = parseProject(JSON.parse(JSON.stringify(project)));
    expect(parsed.assets[0]).toEqual(asset);
    expect(parsed.sequences[0]!.layers[0]!.kind).toBe('code');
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
