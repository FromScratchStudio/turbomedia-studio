import { describe, expect, it } from 'vitest';
import {
  addRoughStroke,
  createAdjustLayer,
  createLayerForAsset,
  createProject,
  createRoughLayer,
  createTextLayer,
  defaultCover,
  detectAssetType,
  groupLayers,
  parseProject,
  ProjectValidationError,
} from '../src';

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

  it('accepte les polices importées (aller-retour JSON)', () => {
    const project = createProject({ title: 'Épisode 1' });
    project.customFonts.push({ id: 'f1', name: 'Ma police', fontFamily: 'tm-custom-f1', src: 'fonts/f1.ttf' });
    const parsed = parseProject(JSON.parse(JSON.stringify(project)));
    expect(parsed.customFonts).toEqual(project.customFonts);
  });

  it('un projet sans `customFonts` (ancien format) retombe sur un tableau vide', () => {
    const parsed = parseProject({
      format: 'turbomedia',
      version: 1,
      id: 'p',
      stage: { width: 100, height: 100 },
      sequences: [{ id: 's', duration: 1000, layers: [] }],
    });
    expect(parsed.customFonts).toEqual([]);
  });

  it('rejette une police important sans `fontFamily`', () => {
    expect(() =>
      parseProject({
        format: 'turbomedia',
        version: 1,
        id: 'p',
        stage: { width: 100, height: 100 },
        customFonts: [{ id: 'f1', src: 'fonts/f1.ttf' }],
        sequences: [{ id: 's', duration: 1000, layers: [] }],
      }),
    ).toThrow(ProjectValidationError);
  });

  it('accepte la couverture du projet et d’une séquence, fondus compris (aller-retour JSON)', () => {
    const project = createProject({ title: 'Épisode 1' });
    const asset = { id: 'c1', type: 'image' as const, name: 'Couverture', src: 'assets/c1.png' };
    project.assets.push(asset);
    project.cover = { assetId: 'c1', useAsIntro: true, durationMs: 2500, fadeInMs: 300, fadeOutMs: 400 };
    project.sequenceCoversEnabled = true;
    project.sequences[0]!.cover = defaultCover('c1');
    const parsed = parseProject(JSON.parse(JSON.stringify(project)));
    expect(parsed.cover).toEqual({ assetId: 'c1', useAsIntro: true, durationMs: 2500, fadeInMs: 300, fadeOutMs: 400 });
    expect(parsed.sequenceCoversEnabled).toBe(true);
    expect(parsed.sequences[0]!.cover).toEqual(defaultCover('c1'));
  });

  it('borne les fondus à la durée de l’intro (ne peuvent pas la dépasser)', () => {
    const project = createProject({ title: 'Épisode 1' });
    const asset = { id: 'c1', type: 'image' as const, name: 'Couverture', src: 'assets/c1.png' };
    project.assets.push(asset);
    project.cover = { assetId: 'c1', useAsIntro: true, durationMs: 1000, fadeInMs: 5000, fadeOutMs: 5000 };
    const parsed = parseProject(JSON.parse(JSON.stringify(project)));
    expect(parsed.cover).toEqual({ assetId: 'c1', useAsIntro: true, durationMs: 1000, fadeInMs: 1000, fadeOutMs: 1000 });
  });

  it('un projet sans couverture (ancien format) retombe sur des valeurs par défaut', () => {
    const parsed = parseProject({
      format: 'turbomedia',
      version: 1,
      id: 'p',
      stage: { width: 100, height: 100 },
      sequences: [{ id: 's', duration: 1000, layers: [] }],
    });
    expect(parsed.cover).toBeUndefined();
    expect(parsed.sequenceCoversEnabled).toBe(false);
    expect(parsed.sequences[0]!.cover).toBeUndefined();
  });

  it('ignore une couverture dont l’asset référencé n’existe pas, sans rejeter le projet', () => {
    const parsed = parseProject({
      format: 'turbomedia',
      version: 1,
      id: 'p',
      stage: { width: 100, height: 100 },
      cover: { assetId: 'inconnu', useAsIntro: true },
      sequences: [{ id: 's', duration: 1000, layers: [], cover: { assetId: 'inconnu', useAsIntro: true } }],
    });
    expect(parsed.cover).toBeUndefined();
    expect(parsed.sequences[0]!.cover).toBeUndefined();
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
    layer = addRoughStroke(layer, project.stage, 'M0,0 C1,1 2,2 10,10', [0.3, 1]);
    project.sequences[0]!.layers.push(layer);

    const parsed = parseProject(JSON.parse(JSON.stringify(project)));
    const parsedLayer = parsed.sequences[0]!.layers[0]!;
    expect(parsedLayer.kind).toBe('rough');
    expect(parsedLayer.rough?.strokes).toEqual([
      { d: 'M0,0 C1,1 2,2 10,10', color: layer.rough!.color, width: layer.rough!.strokeWidth, widths: [0.3, 1] },
    ]);
    expect(parsedLayer.rough?.width).toBe(project.stage.width);
  });

  it('accepte l\'ancien format d\'un croquis (traits en simples chaînes, sans style propre)', () => {
    const project = createProject({ title: 'Storyboard' });
    const layer = createRoughLayer(project.stage, { start: 0, end: 3000 });
    project.sequences[0]!.layers.push({ ...layer, rough: { ...layer.rough!, strokes: ['M0,0 L10,10'] } as unknown as typeof layer.rough });

    const parsed = parseProject(JSON.parse(JSON.stringify(project)));
    const parsedLayer = parsed.sequences[0]!.layers[0]!;
    expect(parsedLayer.rough?.strokes).toEqual([{ d: 'M0,0 L10,10', color: layer.rough!.color, width: layer.rough!.strokeWidth }]);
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

  it('accepte un calque « adjust » (réglages), plein cadre par défaut, aller-retour JSON', () => {
    const project = createProject({ title: 'Étalonnage', width: 800, height: 600 });
    let layer = createAdjustLayer(project.stage, { start: 0, end: 3000 });
    layer = { ...layer, props: { ...layer.props, hue: 20, saturation: 1.4, lightness: -0.2, contrast: 1.1, exposure: 0.5 } };
    project.sequences[0]!.layers.push(layer);

    const parsed = parseProject(JSON.parse(JSON.stringify(project)));
    const parsedLayer = parsed.sequences[0]!.layers[0]!;
    expect(parsedLayer.kind).toBe('adjust');
    expect(parsedLayer.props.width).toBe(800);
    expect(parsedLayer.props.height).toBe(600);
    expect(parsedLayer.props.hue).toBe(20);
    expect(parsedLayer.props.saturation).toBe(1.4);
    expect(parsedLayer.props.lightness).toBe(-0.2);
    expect(parsedLayer.props.contrast).toBe(1.1);
    expect(parsedLayer.props.exposure).toBe(0.5);
  });

  it('un calque sans valeurs de réglage reçoit les valeurs neutres (aucun effet)', () => {
    const project = createProject({ title: 'Test' });
    const layer = createAdjustLayer(project.stage, { start: 0, end: 1000 });
    expect(layer.props.shakeIntensity).toBe(0);
    expect(layer.props.blinkAmount).toBe(0);
    expect(layer.props.chromaAmount).toBe(0);
    expect(layer.props.hue).toBe(0);
    expect(layer.props.saturation).toBe(1);
    expect(layer.props.lightness).toBe(0);
    expect(layer.props.contrast).toBe(1);
    expect(layer.props.exposure).toBe(0);
  });

  it('accepte un groupe de calques et ses membres, aller-retour JSON', () => {
    const project = createProject({ title: 'Groupes', width: 800, height: 600 });
    const sequence = project.sequences[0]!;
    sequence.layers.push(createTextLayer(project.stage, { start: 0, end: 1000 }));
    sequence.layers.push(createTextLayer(project.stage, { start: 0, end: 1000 }));
    sequence.layers.push(createTextLayer(project.stage, { start: 0, end: 1000 }));
    const [a, , c] = sequence.layers;
    const { sequence: grouped, group } = groupLayers(sequence, [a!.id, c!.id], 'Mon groupe');
    project.sequences[0] = grouped;

    const parsed = parseProject(JSON.parse(JSON.stringify(project)));
    const parsedSequence = parsed.sequences[0]!;
    expect(parsedSequence.groups).toEqual([group]);
    expect(parsedSequence.layers.map((l) => l.groupId)).toEqual([undefined, group!.id, group!.id]);
  });

  it('ignore un `groupId` qui ne référence plus aucun groupe connu, plutôt que de rejeter le projet', () => {
    const project = createProject({ title: 'Groupes orphelins' });
    const layer = { ...createTextLayer(project.stage, { start: 0, end: 1000 }), groupId: 'groupe-inconnu' };
    project.sequences[0]!.layers.push(layer);

    const parsed = parseProject(JSON.parse(JSON.stringify(project)));
    expect(parsed.sequences[0]!.layers[0]!.groupId).toBeUndefined();
  });

  it('remet en bloc contigu les calques d’un même groupe, même éclatés dans le fichier', () => {
    const project = createProject({ title: 'Groupes éclatés' });
    const sequence = project.sequences[0]!;
    const a = { ...createTextLayer(project.stage, { start: 0, end: 1000 }), id: 'a', name: 'a', groupId: 'g1' };
    const b = { ...createTextLayer(project.stage, { start: 0, end: 1000 }), id: 'b', name: 'b' };
    const c = { ...createTextLayer(project.stage, { start: 0, end: 1000 }), id: 'c', name: 'c', groupId: 'g1' };
    sequence.layers.push(a, b, c); // a et c, membres du même groupe, séparés par b
    // Groupe au format d'avant les groupes animables (sans cadre ni propriétés).
    sequence.groups.push({ id: 'g1', name: 'G1', color: '#e0b84a', collapsed: false } as unknown as (typeof sequence.groups)[number]);

    const parsed = parseProject(JSON.parse(JSON.stringify(project)));
    expect(parsed.sequences[0]!.layers.map((l) => l.name)).toEqual(['a', 'c', 'b']);
  });

  it('un groupe enregistré avant les groupes animables reçoit un cadre (boîte de ses membres) et des valeurs neutres : rendu inchangé', () => {
    const project = createProject({ title: 'Ancien groupe' });
    const sequence = project.sequences[0]!;
    const a = { ...createTextLayer(project.stage, { start: 0, end: 1000 }), id: 'a', groupId: 'g1' };
    const b = { ...createTextLayer(project.stage, { start: 0, end: 1000 }), id: 'b', groupId: 'g1' };
    a.props = { ...a.props, x: 100, y: 50, width: 200, height: 100 };
    b.props = { ...b.props, x: 400, y: 300, width: 100, height: 100 };
    sequence.layers.push(a, b);
    sequence.groups.push({ id: 'g1', name: 'G1', color: '#e0b84a', collapsed: false } as unknown as (typeof sequence.groups)[number]);

    const group = parseProject(JSON.parse(JSON.stringify(project))).sequences[0]!.groups[0]!;
    expect({ originX: group.originX, originY: group.originY }).toEqual({ originX: 100, originY: 50 });
    expect({ x: group.props.x, y: group.props.y, width: group.props.width, height: group.props.height }).toEqual({ x: 100, y: 50, width: 400, height: 350 });
    expect({ rotation: group.props.rotation, scale: group.props.scale, opacity: group.props.opacity }).toEqual({ rotation: 0, scale: 1, opacity: 1 });
    expect(group.tracks).toEqual({});
  });

  it('un groupe animé (propriétés et images clés) fait l’aller-retour JSON', () => {
    const project = createProject({ title: 'Groupe animé' });
    const sequence = project.sequences[0]!;
    sequence.layers.push(createTextLayer(project.stage, { start: 0, end: 1000 }), createTextLayer(project.stage, { start: 0, end: 1000 }));
    const { sequence: grouped, group } = groupLayers(sequence, sequence.layers.map((l) => l.id));
    const animated = { ...group!, props: { ...group!.props, rotation: 15 }, tracks: { opacity: [{ t: 0, v: 0, ease: 'linear' as const }, { t: 500, v: 1, ease: 'linear' as const }] } };
    project.sequences[0] = { ...grouped, groups: [animated] };

    const parsed = parseProject(JSON.parse(JSON.stringify(project))).sequences[0]!.groups[0]!;
    expect(parsed).toEqual(animated);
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

  it('accepte un recadrage, une bordure et un masque (aller-retour JSON)', () => {
    const project = createProject({ title: 'Formes' });
    const asset = { id: 'a1', type: 'image' as const, name: 'logo', src: 'assets/a1.png' };
    project.assets.push(asset);
    const layer = createLayerForAsset(asset, project.stage, { start: 0, end: 3000 });
    layer.crop = { kind: 'circle', x0: 10, y0: 10, x1: 90, y1: 90, corner: 0, sides: 6, rotation: 0 };
    layer.border = { width: 6, color: '#ff0000', style: 'dashed' };
    layer.mask = { kind: 'polygon', corner: 0, sides: 5, rotation: 10, mode: 'subtract' };
    layer.props = { ...layer.props, maskX0: 0, maskY0: 0, maskX1: 100, maskY1: 100, maskFeather: 12 };
    project.sequences[0]!.layers.push(layer);

    const parsed = parseProject(JSON.parse(JSON.stringify(project)));
    const parsedLayer = parsed.sequences[0]!.layers[0]!;
    expect(parsedLayer.crop).toEqual(layer.crop);
    expect(parsedLayer.border).toEqual(layer.border);
    expect(parsedLayer.mask).toEqual(layer.mask);
    expect(parsedLayer.props.maskX0).toBe(0);
    expect(parsedLayer.props.maskFeather).toBe(12);
  });

  it('laisse crop/border/mask absents quand ils ne sont pas définis', () => {
    const parsed = parseProject({
      format: 'turbomedia',
      version: 1,
      id: 'p',
      stage: { width: 100, height: 100 },
      sequences: [{ id: 's', duration: 1000, layers: [{ id: 'l', kind: 'text', end: 500 }] }],
    });
    const layer = parsed.sequences[0]!.layers[0]!;
    expect(layer.crop).toBeUndefined();
    expect(layer.border).toBeUndefined();
    expect(layer.mask).toBeUndefined();
  });

  it('complète un recadrage et une bordure partiels avec les valeurs de départ', () => {
    const parsed = parseProject({
      format: 'turbomedia',
      version: 1,
      id: 'p',
      stage: { width: 100, height: 100 },
      sequences: [
        {
          id: 's',
          duration: 1000,
          layers: [{ id: 'l', kind: 'text', end: 500, crop: { kind: 'triangle', rotation: 45 }, border: { color: '#00ff00' } }],
        },
      ],
    });
    const layer = parsed.sequences[0]!.layers[0]!;
    expect(layer.crop).toEqual({ kind: 'triangle', x0: 10, y0: 10, x1: 90, y1: 90, corner: 0, sides: 6, rotation: 45 });
    expect(layer.border).toEqual({ width: 4, color: '#00ff00', style: 'solid' });
  });

  it('complète un masque partiel avec les valeurs de départ (géométrie lue dans `props`)', () => {
    const parsed = parseProject({
      format: 'turbomedia',
      version: 1,
      id: 'p',
      stage: { width: 100, height: 100 },
      sequences: [{ id: 's', duration: 1000, layers: [{ id: 'l', kind: 'text', end: 500, mask: { mode: 'subtract' }, props: { maskX0: 5 } }] }],
    });
    const layer = parsed.sequences[0]!.layers[0]!;
    expect(layer.mask).toEqual({ kind: 'rect', corner: 0, sides: 6, rotation: 0, mode: 'subtract' });
    expect(layer.props.maskX0).toBe(5);
    expect(layer.props.maskY0).toBe(10);
    expect(layer.props.maskFeather).toBe(0);
  });

  it('accepte un masque « polygone personnalisé » avec ses sommets (aller-retour JSON)', () => {
    const project = createProject({ title: 'Masque personnalisé' });
    const asset = { id: 'a1', type: 'image' as const, name: 'logo', src: 'assets/a1.png' };
    project.assets.push(asset);
    const layer = createLayerForAsset(asset, project.stage, { start: 0, end: 3000 });
    layer.mask = { kind: 'custom', corner: 0, sides: 6, rotation: 0, mode: 'reveal', points: [[0, 0], [100, 20], [50, 100]] };
    project.sequences[0]!.layers.push(layer);

    const parsed = parseProject(JSON.parse(JSON.stringify(project)));
    expect(parsed.sequences[0]!.layers[0]!.mask).toEqual(layer.mask);
  });

  it('accepte une bordure de masque (aller-retour JSON), indépendante de celle du calque', () => {
    const project = createProject({ title: 'Bordure de masque' });
    const asset = { id: 'a1', type: 'image' as const, name: 'logo', src: 'assets/a1.png' };
    project.assets.push(asset);
    const layer = createLayerForAsset(asset, project.stage, { start: 0, end: 3000 });
    layer.mask = { kind: 'circle', corner: 0, sides: 6, rotation: 0, mode: 'reveal', border: { width: 5, color: '#00ffff', style: 'dotted' } };
    layer.border = { width: 2, color: '#ff00ff', style: 'solid' };
    project.sequences[0]!.layers.push(layer);

    const parsed = parseProject(JSON.parse(JSON.stringify(project)));
    const parsedLayer = parsed.sequences[0]!.layers[0]!;
    expect(parsedLayer.mask?.border).toEqual(layer.mask.border);
    expect(parsedLayer.border).toEqual(layer.border);
  });

  it('laisse la bordure de masque absente par défaut (pas de bordure non demandée)', () => {
    const parsed = parseProject({
      format: 'turbomedia',
      version: 1,
      id: 'p',
      stage: { width: 100, height: 100 },
      sequences: [{ id: 's', duration: 1000, layers: [{ id: 'l', kind: 'text', end: 500, mask: { mode: 'reveal' } }] }],
    });
    expect(parsed.sequences[0]!.layers[0]!.mask?.border).toBeUndefined();
  });

  it('ignore des sommets invalides (moins de 3 points, ou un point mal formé)', () => {
    const tooFew = parseProject({
      format: 'turbomedia',
      version: 1,
      id: 'p',
      stage: { width: 100, height: 100 },
      sequences: [{ id: 's', duration: 1000, layers: [{ id: 'l', kind: 'text', end: 500, mask: { kind: 'custom', points: [[0, 0], [1, 1]] } }] }],
    });
    expect(tooFew.sequences[0]!.layers[0]!.mask?.points).toBeUndefined();

    expect(() =>
      parseProject({
        format: 'turbomedia',
        version: 1,
        id: 'p',
        stage: { width: 100, height: 100 },
        sequences: [{ id: 's', duration: 1000, layers: [{ id: 'l', kind: 'text', end: 500, mask: { kind: 'custom', points: [[0, 0], 'nope', [1, 1]] } }] }],
      }),
    ).toThrowError(ProjectValidationError);
  });

  it('borne le nombre de côtés du polygone à [3, 12]', () => {
    const parsed = parseProject({
      format: 'turbomedia',
      version: 1,
      id: 'p',
      stage: { width: 100, height: 100 },
      sequences: [{ id: 's', duration: 1000, layers: [{ id: 'l', kind: 'text', end: 500, crop: { kind: 'polygon', sides: 50 } }] }],
    });
    expect(parsed.sequences[0]!.layers[0]!.crop?.sides).toBe(12);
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
