import { describe, expect, it } from 'vitest';
import {
  addCustomFont,
  addMarker,
  addRoughStroke,
  applyTransitionPreset,
  clearRoughStrokes,
  createLayerForAsset,
  clearBorder,
  clearCrop,
  clearMask,
  createProject,
  createRoughLayer,
  createTextLayer,
  defaultBorder,
  defaultCover,
  defaultMask,
  defaultShape,
  DEFAULT_AUDIO_EFFECTS,
  duplicateGroup,
  groupLayers,
  moveLayerInTime,
  removeGroupAndLayers,
  removeLayer,
  removeLayerFromGroup,
  reorderGroup,
  reorderLayer,
  removeAsset,
  removeCustomFont,
  replaceAssetRecord,
  setLayerValue,
  setMotionPath,
  setProjectCover,
  setSequenceCover,
  setSequenceCoversEnabled,
  splitLayer,
  stepStops,
  toggleKeyframe,
  undoRoughStroke,
  addLayer,
  copyLayerStyle,
  pasteLayerStyle,
  setMaskPoints,
  updateAudioEffects,
  updateBorder,
  updateCrop,
  updateMask,
  updateRough,
  shiftGroupInTime,
  ungroupLayers,
  updateGroup,
  updateGroupLayers,
  type Asset,
  type Sequence,
} from '../src';

const project = createProject({ title: 'Test', width: 1000, height: 500 });
const baseLayer = createTextLayer(project.stage, { start: 0, end: 4000 });

describe('setLayerValue', () => {
  it('modifie la valeur de base d\'une propriété non animée', () => {
    const next = setLayerValue(baseLayer, 'x', 12, 1000);
    expect(next.props.x).toBe(12);
    expect(next.tracks.x).toBeUndefined();
  });

  it('crée une clé si la propriété est animée', () => {
    const animated = toggleKeyframe(baseLayer, 'x', 0);
    const next = setLayerValue(animated, 'x', 300, 2000);
    expect(next.tracks.x?.map((k) => [k.t, k.v])).toEqual([
      [0, baseLayer.props.x],
      [2000, 300],
    ]);
  });
});

describe('toggleKeyframe', () => {
  it('la suppression de la dernière clé fige la valeur en base', () => {
    let layer = toggleKeyframe(baseLayer, 'opacity', 0);
    layer = setLayerValue(layer, 'opacity', 0.3, 0);
    layer = toggleKeyframe(layer, 'opacity', 0);
    expect(layer.tracks.opacity).toBeUndefined();
    expect(layer.props.opacity).toBe(0.3);
  });
});

describe('moveLayerInTime', () => {
  it('emporte les images clés', () => {
    const layer = toggleKeyframe(baseLayer, 'y', 500);
    const moved = moveLayerInTime(layer, 1000);
    expect([moved.start, moved.end]).toEqual([1000, 5000]);
    expect(moved.tracks.y?.[0]?.t).toBe(1500);
  });
});

describe('séquence', () => {
  const sequence: Sequence = { ...project.sequences[0]!, duration: 5000 };

  it('calcule les arrêts turbomédia', () => {
    let s = addMarker(sequence, 2000).sequence;
    s = addMarker(s, 1000).sequence;
    s = addMarker(s, 0).sequence;
    expect(addMarker(s, 1000).marker).toBeUndefined();
    expect(stepStops(s)).toEqual([1000, 2000, 5000]);
  });

  it('réordonne les calques', () => {
    const a = createTextLayer(project.stage, { start: 0, end: 10 });
    const b = createTextLayer(project.stage, { start: 0, end: 10 });
    const s = addLayer(addLayer(sequence, a), b);
    expect(reorderLayer(s, a.id, 'forward').layers.map((l) => l.id)).toEqual([b.id, a.id]);
    expect(reorderLayer(s, a.id, 'backward')).toBe(s);
  });
});

describe('splitLayer', () => {
  const sequence: Sequence = { ...project.sequences[0]!, duration: 5000 };

  it('coupe un calque image/texte en deux calques indépendants, bord à bord', () => {
    const layer = createTextLayer(project.stage, { start: 0, end: 4000 });
    const s = addLayer(sequence, layer);
    const { sequence: next, layer: second } = splitLayer(s, layer.id, 1500);
    expect(next.layers).toHaveLength(2);
    const [first, resultSecond] = next.layers;
    expect(first!.id).toBe(layer.id);
    expect(first!.end).toBe(1500);
    expect(resultSecond!.id).toBe(second!.id);
    expect(resultSecond!.id).not.toBe(layer.id);
    expect(resultSecond!.start).toBe(1500);
    expect(resultSecond!.end).toBe(4000);
  });

  it('coupe un calque vidéo/audio en reprenant le média exactement où le premier morceau s\'arrête', () => {
    const asset: Asset = { id: 'v1', type: 'video', name: 'clip', src: 'clip.mp4' };
    const layer = { ...createLayerForAsset(asset, project.stage, { start: 0, end: 4000 }), mediaOffset: 500 };
    const s = addLayer(sequence, layer);
    const { sequence: next } = splitLayer(s, layer.id, 1500);
    const [first, second] = next.layers;
    expect(first!.mediaOffset).toBe(500);
    expect(second!.mediaOffset).toBe(2000); // 500 (décalage déjà en place) + 1500 (durée écoulée depuis le début du calque)
  });

  it('ne coupe pas hors de la plage du calque', () => {
    const layer = createTextLayer(project.stage, { start: 1000, end: 4000 });
    const s = addLayer(sequence, layer);
    expect(splitLayer(s, layer.id, 1000).sequence).toBe(s);
    expect(splitLayer(s, layer.id, 4000).sequence).toBe(s);
    expect(splitLayer(s, layer.id, 500).sequence).toBe(s);
  });
});

describe('replaceAssetRecord', () => {
  const asset: Asset = { id: 'a1', type: 'image', name: 'case', src: 'assets/a1.png', originalName: 'Case 01.png' };
  const withAsset = { ...project, assets: [asset] };

  it('conserve l\'id et archive l\'ancien fichier dans l\'historique', () => {
    const next = replaceAssetRecord(withAsset, 'a1', { src: 'assets/a1.jpg', originalName: 'Case 01 v2.jpg', backup: 'assets/.backup/2026-11-23/120000-a1.png' });
    const updated = next.assets[0]!;
    expect(updated.id).toBe('a1');
    expect(updated.src).toBe('assets/a1.jpg');
    expect(updated.originalName).toBe('Case 01 v2.jpg');
    expect(updated.name).toBe('case');
    expect(updated.history).toEqual([
      { originalName: 'Case 01.png', backup: 'assets/.backup/2026-11-23/120000-a1.png', replacedAt: expect.any(String) },
    ]);
  });

  it('empile les remplacements successifs', () => {
    const once = replaceAssetRecord(withAsset, 'a1', { src: 'assets/a1.jpg', originalName: 'v2.jpg', backup: 'b1' });
    const twice = replaceAssetRecord(once, 'a1', { src: 'assets/a1.webp', originalName: 'v3.webp', backup: 'b2' });
    expect(twice.assets[0]!.history?.map((h) => h.originalName)).toEqual(['Case 01.png', 'v2.jpg']);
  });

  it('laisse les autres assets intacts', () => {
    const next = replaceAssetRecord(withAsset, 'nope', { src: 'x', originalName: 'x', backup: 'x' });
    expect(next).toEqual(withAsset);
  });
});

describe('addCustomFont / removeCustomFont', () => {
  const font = { id: 'f1', name: 'Ma police', fontFamily: 'tm-custom-f1', src: 'fonts/f1.ttf' };

  it('ajoute une police importée au projet', () => {
    const next = addCustomFont(project, font);
    expect(next.customFonts).toEqual([font]);
    expect(project.customFonts).toEqual([]); // le projet d'origine n'est pas muté
  });

  it('retire une police importée (les autres restent)', () => {
    const font2 = { ...font, id: 'f2', fontFamily: 'tm-custom-f2' };
    const withFonts = { ...project, customFonts: [font, font2] };
    expect(removeCustomFont(withFonts, 'f1').customFonts).toEqual([font2]);
  });
});

describe('Couverture (projet & séquence)', () => {
  const cover1: Asset = { id: 'c1', type: 'image', name: 'Couverture', src: 'assets/c1.png' };
  const cover2: Asset = { id: 'c2', type: 'image', name: 'Couverture 2', src: 'assets/c2.png' };
  const withCoverAssets = { ...project, assets: [cover1, cover2] };

  it('définit puis retire la couverture du projet', () => {
    const cover = { ...defaultCover('c1'), useAsIntro: true };
    const withCover = setProjectCover(withCoverAssets, cover);
    expect(withCover.cover).toEqual(cover);
    expect(setProjectCover(withCover, undefined).cover).toBeUndefined();
  });

  it('active/désactive l’option « couverture par séquence »', () => {
    expect(setSequenceCoversEnabled(project, true).sequenceCoversEnabled).toBe(true);
    expect(setSequenceCoversEnabled(project, true).sequenceCoversEnabled).not.toBe(project.sequenceCoversEnabled);
  });

  it('définit la couverture d’une séquence précise sans toucher aux autres', () => {
    const seq1 = project.sequences[0]!;
    const seq2 = { ...project.sequences[0]!, id: 'seq2', name: 'Séquence 2' };
    const withTwo = { ...withCoverAssets, sequences: [seq1, seq2] };
    const cover = { ...defaultCover('c1'), useAsIntro: true };
    const next = setSequenceCover(withTwo, seq1.id, cover);
    expect(next.sequences[0]!.cover).toEqual(cover);
    expect(next.sequences[1]!.cover).toBeUndefined();
  });

  it('retire la couverture du projet et des séquences qui référencent un asset supprimé', () => {
    const seq1 = { ...project.sequences[0]!, cover: defaultCover('c1') };
    const withEverything = setProjectCover({ ...withCoverAssets, sequences: [seq1] }, { ...defaultCover('c1'), useAsIntro: true });
    const next = removeAsset(withEverything, 'c1');
    expect(next.cover).toBeUndefined();
    expect(next.sequences[0]!.cover).toBeUndefined();
    expect(next.assets.map((a) => a.id)).toEqual(['c2']);
  });
});

describe('updateAudioEffects', () => {
  it('part des valeurs neutres si le calque n\'a pas encore d\'effets', () => {
    const next = updateAudioEffects(baseLayer, (e) => ({ ...e, eq: { ...e.eq, low: 6 } }));
    expect(next.audioEffects).toEqual({ ...DEFAULT_AUDIO_EFFECTS, eq: { ...DEFAULT_AUDIO_EFFECTS.eq, low: 6 } });
  });

  it('part des effets existants pour les modifications suivantes', () => {
    const once = updateAudioEffects(baseLayer, (e) => ({ ...e, eq: { ...e.eq, low: 6 } }));
    const twice = updateAudioEffects(once, (e) => ({ ...e, reverb: { ...e.reverb, mix: 0.4 } }));
    expect(twice.audioEffects?.eq.low).toBe(6);
    expect(twice.audioEffects?.reverb.mix).toBe(0.4);
  });
});

describe('setMotionPath', () => {
  it('définit la trajectoire sans toucher à x/y ni aux autres propriétés', () => {
    const next = setMotionPath(baseLayer, 'M0,0 L100,0');
    expect(next.motionPath).toEqual({ d: 'M0,0 L100,0' });
    expect(next.props.x).toBe(baseLayer.props.x);
    expect(next.props.y).toBe(baseLayer.props.y);
  });

  it('retire la trajectoire avec `null` ; x/y redeviennent effectifs', () => {
    const withPath = setMotionPath(baseLayer, 'M0,0 L100,0');
    const removed = setMotionPath(withPath, null);
    expect(removed.motionPath).toBeUndefined();
  });
});

describe('updateCrop / clearCrop', () => {
  it('part de la forme de départ si le calque n\'a pas encore de recadrage', () => {
    const next = updateCrop(baseLayer, (s) => ({ ...s, kind: 'circle' }));
    expect(next.crop).toEqual({ ...defaultShape(), kind: 'circle' });
  });

  it('part du recadrage existant pour les modifications suivantes', () => {
    const once = updateCrop(baseLayer, (s) => ({ ...s, kind: 'circle' }));
    const twice = updateCrop(once, (s) => ({ ...s, x0: 20 }));
    expect(twice.crop?.kind).toBe('circle');
    expect(twice.crop?.x0).toBe(20);
  });

  it('retire le recadrage', () => {
    const withCrop = updateCrop(baseLayer, (s) => s);
    expect(clearCrop(withCrop).crop).toBeUndefined();
  });
});

describe('updateBorder / clearBorder', () => {
  it('part des valeurs de départ si le calque n\'a pas encore de bordure', () => {
    const next = updateBorder(baseLayer, (b) => ({ ...b, color: '#ff0000' }));
    expect(next.border).toEqual({ ...defaultBorder(), color: '#ff0000' });
  });

  it('retire la bordure', () => {
    const withBorder = updateBorder(baseLayer, (b) => b);
    expect(clearBorder(withBorder).border).toBeUndefined();
  });
});

describe('updateMask / clearMask', () => {
  it('part des valeurs de départ (forme imbriquée incluse) si le calque n\'a pas encore de masque', () => {
    const next = updateMask(baseLayer, (m) => ({ ...m, mode: 'subtract' }));
    expect(next.mask).toEqual({ ...defaultMask(), mode: 'subtract' });
  });

  it('modifie le kind sans toucher au mode', () => {
    const once = updateMask(baseLayer, (m) => ({ ...m, mode: 'subtract' }));
    const twice = updateMask(once, (m) => ({ ...m, kind: 'diamond' }));
    expect(twice.mask?.mode).toBe('subtract');
    expect(twice.mask?.kind).toBe('diamond');
  });

  it("la géométrie (maskX0..maskFeather) vit dans les props animables, pas dans `Mask`", () => {
    const withMask = updateMask(baseLayer, (m) => m);
    expect(withMask.mask).not.toHaveProperty('shape');
    expect(withMask.mask).not.toHaveProperty('feather');
    expect(withMask.props.maskX0).toBe(10);
    expect(withMask.props.maskFeather).toBe(0);
  });

  it('retire le masque', () => {
    const withMask = updateMask(baseLayer, (m) => m);
    expect(clearMask(withMask).mask).toBeUndefined();
  });

  it('setMaskPoints : force `kind: "custom"` et pose les sommets, même sans masque existant', () => {
    const points: [number, number][] = [[0, 0], [100, 20], [50, 100]];
    const next = setMaskPoints(baseLayer, points);
    expect(next.mask?.kind).toBe('custom');
    expect(next.mask?.points).toEqual(points);
  });

  it('setMaskPoints : conserve le mode déjà réglé', () => {
    const withMode = updateMask(baseLayer, (m) => ({ ...m, mode: 'subtract' }));
    const next = setMaskPoints(withMode, [[0, 0], [100, 0], [50, 100]]);
    expect(next.mask?.mode).toBe('subtract');
  });
});

describe('copyLayerStyle / pasteLayerStyle', () => {
  const styled = updateMask(updateBorder(updateCrop(baseLayer, (s) => ({ ...s, kind: 'circle' })), (b) => ({ ...b, color: '#ff00ff' })), (m) => m);

  it('copie recadrage/bordure/masque/props/tracks vers un autre calque, sans toucher à son identité ni à sa place dans la timeline', () => {
    const target: typeof baseLayer = { ...createLayerForAsset({ id: 'a1', type: 'image', name: 'img', src: 'x.png' }, project.stage, { start: 500, end: 1500 }), id: 'target', name: 'Cible' };
    const style = copyLayerStyle(styled);
    const pasted = pasteLayerStyle(target, style);

    expect(pasted.id).toBe('target');
    expect(pasted.name).toBe('Cible');
    expect(pasted.start).toBe(500);
    expect(pasted.end).toBe(1500);
    expect(pasted.assetId).toBe('a1');
    expect(pasted.crop?.kind).toBe('circle');
    expect(pasted.border?.color).toBe('#ff00ff');
    expect(pasted.mask).toEqual(styled.mask);
    expect(pasted.props).toEqual(styled.props);
  });

  it('retire crop/bordure/masque de la cible si la source ne les a pas (remplacement complet, pas une fusion)', () => {
    const target = pasteLayerStyle(baseLayer, copyLayerStyle(styled)); // cible avec crop/border/mask
    const bare = pasteLayerStyle(target, copyLayerStyle(baseLayer)); // la source n'en a pas
    expect(bare.crop).toBeUndefined();
    expect(bare.border).toBeUndefined();
    expect(bare.mask).toBeUndefined();
  });

  it('pour un calque texte : copie le style (police, taille, couleur…) sans écraser le texte de la cible', () => {
    const source = createTextLayer(project.stage, { start: 0, end: 1000 });
    source.text = { ...source.text!, fontFamily: 'Bangers, sans-serif', fontSize: 64, color: '#00ffcc' };
    const target = createTextLayer(project.stage, { start: 0, end: 1000 });
    target.text = { ...target.text!, text: 'Mon titre' };

    const pasted = pasteLayerStyle(target, copyLayerStyle(source));
    expect(pasted.text?.text).toBe('Mon titre');
    expect(pasted.text?.fontFamily).toBe('Bangers, sans-serif');
    expect(pasted.text?.fontSize).toBe(64);
    expect(pasted.text?.color).toBe('#00ffcc');
  });
});

describe('calques « rough » (croquis)', () => {
  const rough = createRoughLayer(project.stage, { start: 0, end: 4000 });

  it('ajoute des traits, dans l\'ordre, avec la couleur/épaisseur courantes figées sur chacun', () => {
    const once = addRoughStroke(rough, project.stage, 'M0,0 L1,1');
    const twice = addRoughStroke(once, project.stage, 'M2,2 L3,3');
    expect(twice.rough?.strokes).toEqual([
      { d: 'M0,0 L1,1', color: rough.rough!.color, width: rough.rough!.strokeWidth },
      { d: 'M2,2 L3,3', color: rough.rough!.color, width: rough.rough!.strokeWidth },
    ]);
  });

  it('changer la couleur/épaisseur courantes n\'affecte que les prochains traits, jamais ceux déjà posés', () => {
    const first = addRoughStroke(rough, project.stage, 'M0,0 L1,1');
    const recolored = updateRough(first, project.stage, (r) => ({ ...r, color: '#ff0000', strokeWidth: 10 }));
    const second = addRoughStroke(recolored, project.stage, 'M2,2 L3,3');
    expect(second.rough?.strokes[0]).toEqual({ d: 'M0,0 L1,1', color: rough.rough!.color, width: rough.rough!.strokeWidth });
    expect(second.rough?.strokes[1]).toEqual({ d: 'M2,2 L3,3', color: '#ff0000', width: 10 });
  });

  it('capture les facteurs de pression du stylet par point, quand fournis', () => {
    const withPressure = addRoughStroke(rough, project.stage, 'M0,0 C1,1 2,2 3,3', [0.2, 0.9]);
    expect(withPressure.rough?.strokes[0]?.widths).toEqual([0.2, 0.9]);
  });

  it('undoRoughStroke retire uniquement le dernier trait', () => {
    const withTwo = addRoughStroke(addRoughStroke(rough, project.stage, 'a'), project.stage, 'b');
    expect(undoRoughStroke(withTwo).rough?.strokes.map((s) => s.d)).toEqual(['a']);
    expect(undoRoughStroke(rough)).toBe(rough); // rien à annuler : pas de nouvel objet
  });

  it('clearRoughStrokes vide les traits en gardant le style', () => {
    const withStrokes = addRoughStroke(rough, project.stage, 'a');
    const cleared = clearRoughStrokes(withStrokes);
    expect(cleared.rough?.strokes).toEqual([]);
    expect(cleared.rough?.color).toBe(rough.rough?.color);
  });
});

describe('transitions prédéfinies', () => {
  it('fondu entrant de 0 à l\'opacité courante', () => {
    const layer = applyTransitionPreset(baseLayer, 'fade-in', project.stage);
    expect(layer.tracks.opacity?.map((k) => [k.t, k.v])).toEqual([
      [0, 0],
      [600, 1],
    ]);
  });

  it('fondu enchaîné : entrée et sortie dans la même piste opacity', () => {
    const layer = applyTransitionPreset(baseLayer, 'cross-fade', project.stage);
    expect(layer.tracks.opacity?.map((k) => [k.t, k.v])).toEqual([
      [0, 0],
      [600, 1],
      [3400, 1],
      [3999, 0],
    ]);
  });

  it('glissement entrant depuis la droite : hors-champ au bord droit de la scène', () => {
    const layer = applyTransitionPreset(baseLayer, 'slide-in-right', project.stage);
    expect(layer.tracks.x?.map((k) => [k.t, k.v])).toEqual([
      [0, 1000],
      [600, 200],
    ]);
  });

  it('glissement sortant vers le bas : hors-champ au bord bas de la scène', () => {
    const layer = applyTransitionPreset(baseLayer, 'slide-out-bottom', project.stage);
    expect(layer.tracks.y?.map((k) => [k.t, k.v])).toEqual([
      [3400, 200],
      [3999, 500],
    ]);
  });

  it('zoom arrière (Ken Burns) : part agrandi puis revient à l\'échelle finale', () => {
    const layer = applyTransitionPreset(baseLayer, 'zoom-out', project.stage);
    expect(layer.tracks.scale?.map((k) => [k.t, k.v])).toEqual([
      [0, 1.15],
      [3999, 1],
    ]);
  });

  it('rotation entrante', () => {
    const layer = applyTransitionPreset(baseLayer, 'rotate-in', project.stage);
    expect(layer.tracks.rotation?.map((k) => [k.t, k.v])).toEqual([
      [0, -20],
      [600, 0],
    ]);
  });

  it('masque : iris ouvrant — part du centre de la forme jusqu’à ses bornes actuelles', () => {
    const layer = applyTransitionPreset(baseLayer, 'mask-iris-in', project.stage);
    expect(layer.tracks.maskX0?.map((k) => [k.t, k.v])).toEqual([[0, 50], [600, 10]]);
    expect(layer.tracks.maskX1?.map((k) => [k.t, k.v])).toEqual([[0, 50], [600, 90]]);
    expect(layer.tracks.maskY0?.map((k) => [k.t, k.v])).toEqual([[0, 50], [600, 10]]);
    expect(layer.tracks.maskY1?.map((k) => [k.t, k.v])).toEqual([[0, 50], [600, 90]]);
  });

  it('masque : balayage depuis la gauche — seule la limite droite est animée', () => {
    const layer = applyTransitionPreset(baseLayer, 'mask-wipe-left', project.stage);
    expect(layer.tracks.maskX1?.map((k) => [k.t, k.v])).toEqual([[0, 10], [600, 90]]);
    expect(layer.tracks.maskX0).toBeUndefined();
  });

  it('masque : contour qui s’adoucit — part net, rejoint un adoucissement visible même si feather était à 0', () => {
    const layer = applyTransitionPreset(baseLayer, 'mask-feather-in', project.stage);
    expect(layer.tracks.maskFeather?.map((k) => [k.t, k.v])).toEqual([[0, 0], [600, 40]]);
  });
});

describe('groupes de calques', () => {
  /** 5 calques nommés a..e, dans cet ordre (a = arrière-plan, e = premier plan). */
  function fiveLayers(): Sequence {
    let sequence = createProject({ title: 'Groupes', width: 800, height: 600 }).sequences[0]!;
    for (const name of ['a', 'b', 'c', 'd', 'e']) {
      const layer = { ...createTextLayer(project.stage, { start: 0, end: 1000 }), name };
      sequence = addLayer(sequence, layer);
    }
    return sequence;
  }
  const idOf = (s: Sequence, name: string) => s.layers.find((l) => l.name === name)!.id;
  const namesOf = (s: Sequence) => s.layers.map((l) => l.name);

  it('regroupe les calques choisis à la place du plus au premier plan, sans toucher à l’ordre des autres', () => {
    const sequence = fiveLayers();
    const { sequence: grouped, group } = groupLayers(sequence, [idOf(sequence, 'a'), idOf(sequence, 'c')], 'Mon groupe');
    expect(namesOf(grouped)).toEqual(['b', 'a', 'c', 'd', 'e']);
    expect(group?.name).toBe('Mon groupe');
    expect(grouped.groups).toEqual([group]);
    expect(grouped.layers.find((l) => l.name === 'a')?.groupId).toBe(group?.id);
    expect(grouped.layers.find((l) => l.name === 'c')?.groupId).toBe(group?.id);
    expect(grouped.layers.find((l) => l.name === 'b')?.groupId).toBeUndefined();
  });

  it('sans effet avec moins de 2 calques sélectionnés', () => {
    const sequence = fiveLayers();
    const { sequence: unchanged, group } = groupLayers(sequence, [idOf(sequence, 'a')]);
    expect(unchanged).toBe(sequence);
    expect(group).toBeUndefined();
  });

  it('un calque déjà dans un groupe en sort pour rejoindre le nouveau ; l’ancien groupe, vidé, disparaît', () => {
    const sequence = fiveLayers();
    const first = groupLayers(sequence, [idOf(sequence, 'a'), idOf(sequence, 'b')]).sequence;
    const firstGroupId = first.layers.find((l) => l.name === 'a')!.groupId!;
    const second = groupLayers(first, [idOf(first, 'a'), idOf(first, 'c')]).sequence;
    expect(second.layers.find((l) => l.name === 'a')?.groupId).not.toBe(firstGroupId);
    expect(second.groups.some((g) => g.id === firstGroupId)).toBe(false); // ancien groupe vidé (b seul) retiré
    expect(second.layers.find((l) => l.name === 'b')?.groupId).toBeUndefined(); // reste hors groupe, pas supprimé
  });

  it('ungroupLayers : détache les calques (gardent leur place), supprime le groupe', () => {
    const sequence = fiveLayers();
    const { sequence: grouped, group } = groupLayers(sequence, [idOf(sequence, 'b'), idOf(sequence, 'd')]);
    const order = namesOf(grouped);
    const ungrouped = ungroupLayers(grouped, group!.id);
    expect(namesOf(ungrouped)).toEqual(order);
    expect(ungrouped.groups).toEqual([]);
    expect(ungrouped.layers.every((l) => l.groupId === undefined)).toBe(true);
  });

  it('removeLayerFromGroup : détache un seul membre, replacé juste après le reste du groupe (qui reste contigu)', () => {
    const sequence = fiveLayers();
    const { sequence: grouped, group } = groupLayers(sequence, [idOf(sequence, 'a'), idOf(sequence, 'b'), idOf(sequence, 'c')]);
    // bloc de groupe : [a, b, c] (voir le test de placement ci-dessus) — on détache le membre du milieu (b).
    const result = removeLayerFromGroup(grouped, idOf(grouped, 'b'));
    expect(namesOf(result)).toEqual(['a', 'c', 'b', 'd', 'e']);
    expect(result.layers.find((l) => l.name === 'b')?.groupId).toBeUndefined();
    expect(result.layers.find((l) => l.name === 'a')?.groupId).toBe(group?.id);
    expect(result.layers.find((l) => l.name === 'c')?.groupId).toBe(group?.id);
    expect(result.groups).toHaveLength(1); // le groupe a toujours 2 membres, il reste
  });

  it('removeLayer fait tomber un groupe à 1 membre : il est dissous (son dernier membre redevient un calque normal)', () => {
    const sequence = fiveLayers();
    const { sequence: grouped } = groupLayers(sequence, [idOf(sequence, 'a'), idOf(sequence, 'b'), idOf(sequence, 'c')]);
    const withoutA = removeLayer(grouped, idOf(grouped, 'a')); // 3 → 2 membres : le groupe survit
    expect(withoutA.groups).toHaveLength(1);
    const withoutB = removeLayer(withoutA, idOf(withoutA, 'b')); // 2 → 1 : dissous
    expect(withoutB.groups).toEqual([]);
    expect(withoutB.layers.find((l) => l.name === 'c')?.groupId).toBeUndefined();
  });

  it('removeGroupAndLayers : supprime le groupe ET tous ses calques', () => {
    const sequence = fiveLayers();
    const { sequence: grouped, group } = groupLayers(sequence, [idOf(sequence, 'a'), idOf(sequence, 'c')]);
    const result = removeGroupAndLayers(grouped, group!.id);
    expect(namesOf(result)).toEqual(['b', 'd', 'e']);
    expect(result.groups).toEqual([]);
  });

  it('duplicateGroup : copie le groupe et ses calques (nouveaux id), juste après le groupe source', () => {
    const sequence = fiveLayers();
    const { sequence: grouped, group } = groupLayers(sequence, [idOf(sequence, 'a'), idOf(sequence, 'c')]);
    const { sequence: duplicated, group: copyGroup } = duplicateGroup(grouped, group!.id);
    expect(copyGroup?.id).not.toBe(group?.id);
    expect(copyGroup?.name).toBe(`${group?.name} (copie)`);
    expect(duplicated.groups.map((g) => g.id)).toEqual([group?.id, copyGroup?.id]);
    const copyMembers = duplicated.layers.filter((l) => l.groupId === copyGroup?.id);
    expect(copyMembers).toHaveLength(2);
    // Seul le groupe est renommé « (copie) » ; ses calques gardent leur propre nom (déjà distingués par leur groupe).
    expect(copyMembers.map((l) => l.name)).toEqual(['a', 'c']);
    // Les copies suivent immédiatement le groupe source, avant les calques déjà présents après lui.
    expect(namesOf(duplicated)).toEqual(['b', 'a', 'c', 'a', 'c', 'd', 'e']);
  });

  it('reorderGroup (forward) : échange le bloc entier avec le calque simple immédiatement suivant', () => {
    const sequence = fiveLayers();
    // a,b déjà adjacents et déjà dans l’ordre : les regrouper ne déplace rien — bloc [a, b] en tête.
    const { sequence: grouped, group } = groupLayers(sequence, [idOf(sequence, 'a'), idOf(sequence, 'b')]);
    expect(namesOf(grouped)).toEqual(['a', 'b', 'c', 'd', 'e']);
    const moved = reorderGroup(grouped, group!.id, 'forward');
    expect(namesOf(moved)).toEqual(['c', 'a', 'b', 'd', 'e']);
  });

  it('reorderGroup (backward) : échange le bloc entier avec le calque simple immédiatement précédent', () => {
    const sequence = fiveLayers();
    const { sequence: grouped, group } = groupLayers(sequence, [idOf(sequence, 'c'), idOf(sequence, 'd')]);
    expect(namesOf(grouped)).toEqual(['a', 'b', 'c', 'd', 'e']); // déjà adjacents et dans l’ordre : rien ne change au regroupement
    const moved = reorderGroup(grouped, group!.id, 'backward');
    expect(namesOf(moved)).toEqual(['a', 'c', 'd', 'b', 'e']);
  });

  it('reorderGroup : au contact d’un AUTRE groupe, échange les deux blocs entiers (jamais un calque isolé de l’autre groupe)', () => {
    const sequence = fiveLayers();
    const afterFirst = groupLayers(sequence, [idOf(sequence, 'a'), idOf(sequence, 'b')]).sequence; // bloc [a, b] en tête
    const afterSecond = groupLayers(afterFirst, [idOf(afterFirst, 'd'), idOf(afterFirst, 'e')]); // bloc [d, e] en queue ; c reste seul entre les deux
    const groupA = afterFirst.layers.find((l) => l.name === 'a')!.groupId!;
    expect(namesOf(afterSecond.sequence)).toEqual(['a', 'b', 'c', 'd', 'e']); // les deux regroupements n’ont rien déplacé (déjà bien placés)
    // avance le groupe A (a,b) : doit sauter directement par-dessus c (calque seul), pas le groupe D.
    const movedPastSingle = reorderGroup(afterSecond.sequence, groupA, 'forward');
    expect(namesOf(movedPastSingle)).toEqual(['c', 'a', 'b', 'd', 'e']);
    // depuis là, avancer encore doit sauter le groupe D (d,e) en entier, pas juste son calque le plus proche.
    const movedPastGroup = reorderGroup(movedPastSingle, groupA, 'forward');
    expect(namesOf(movedPastGroup)).toEqual(['c', 'd', 'e', 'a', 'b']);
  });

  it('reorderGroup : sans effet en butée (premier/dernier plan)', () => {
    const sequence = fiveLayers();
    const { sequence: grouped, group } = groupLayers(sequence, [idOf(sequence, 'd'), idOf(sequence, 'e')]); // déjà au premier plan
    const unchanged = reorderGroup(grouped, group!.id, 'forward');
    expect(unchanged).toBe(grouped);
  });

  it('updateGroupLayers : applique la fonction à chaque membre, laisse les autres calques intacts', () => {
    const sequence = fiveLayers();
    const { sequence: grouped, group } = groupLayers(sequence, [idOf(sequence, 'a'), idOf(sequence, 'c')]);
    const hidden = updateGroupLayers(grouped, group!.id, (l) => ({ ...l, visible: false }));
    expect(hidden.layers.find((l) => l.name === 'a')?.visible).toBe(false);
    expect(hidden.layers.find((l) => l.name === 'c')?.visible).toBe(false);
    expect(hidden.layers.find((l) => l.name === 'b')?.visible).toBe(true);
  });

  it('shiftGroupInTime : décale tous les membres du même delta, en préservant leur espacement relatif', () => {
    const sequence = fiveLayers();
    let grouped = groupLayers(sequence, [idOf(sequence, 'a'), idOf(sequence, 'c')]).sequence;
    const group = grouped.groups[0]!;
    grouped = { ...grouped, layers: grouped.layers.map((l) => (l.name === 'c' ? { ...l, start: 500, end: 1500 } : l)) };
    const shifted = shiftGroupInTime(grouped, group.id, 200);
    expect(shifted.layers.find((l) => l.name === 'a')?.start).toBe(200);
    expect(shifted.layers.find((l) => l.name === 'c')?.start).toBe(700);
  });

  it('shiftGroupInTime : le delta est borné une seule fois sur le membre le plus précoce (pas de compression inégale)', () => {
    const sequence = fiveLayers();
    let grouped = groupLayers(sequence, [idOf(sequence, 'a'), idOf(sequence, 'c')]).sequence;
    const group = grouped.groups[0]!;
    grouped = { ...grouped, layers: grouped.layers.map((l) => (l.name === 'c' ? { ...l, start: 300, end: 1300 } : l)) };
    // a commence à 0 : un delta de -200 serait négatif pour lui, donc borné à 0 pour TOUS (pas juste `a`).
    const shifted = shiftGroupInTime(grouped, group.id, -200);
    expect(shifted.layers.find((l) => l.name === 'a')?.start).toBe(0);
    expect(shifted.layers.find((l) => l.name === 'c')?.start).toBe(300); // écart préservé (300), pas comprimé à 100
  });

  it('updateGroup : modifie le groupe (ex. repli, renommage), laisse les calques intacts', () => {
    const sequence = fiveLayers();
    const { sequence: grouped, group } = groupLayers(sequence, [idOf(sequence, 'a'), idOf(sequence, 'c')]);
    const renamed = updateGroup(grouped, group!.id, (g) => ({ ...g, name: 'Nouveau nom', collapsed: true }));
    expect(renamed.groups[0]).toEqual({ ...group, name: 'Nouveau nom', collapsed: true });
  });
});
