import { describe, expect, it } from 'vitest';
import {
  addBone,
  addIkChain,
  addSoftDeformer,
  applyGroupBinding,
  boneChannel,
  boneEnds,
  boneWorlds,
  buildMeshGeometry,
  computeLayerStateInSequence,
  contentRect,
  createLayerForAsset,
  createProject,
  enableDeform,
  enableGroupRig,
  enableRig,
  evaluateDeform,
  groupLayers,
  groupSkinFor,
  ikChannel,
  isIkDriven,
  keyframeTimes,
  parseProject,
  removeBone,
  removeGroupBone,
  removeIkChain,
  removeKeyframesAt,
  requiredFormatVersion,
  resolvePose,
  sampleDeformAt,
  sampleGroupSkeleton,
  setBoneLimits,
  setBonePose,
  setDeformValues,
  setLayerBinding,
  shiftGroupInTime,
  stringifyProject,
  toggleDeformKeyframe,
  ungroupLayers,
  updateGroup,
  updateIkChain,
  updateSoftDeformer,
  type Group,
  type Layer,
  type Project,
  type Sequence,
  type Skeleton,
} from '../src';

const close = (a: number, b: number, eps = 1e-3) => Math.abs(a - b) < eps;

/** Bras horizontal : épaule (0, 0) → coude (1, 0) → poignet (2, 0). */
function arm(extra: Partial<Skeleton> = {}): Skeleton {
  return {
    aspect: 1,
    bones: [
      { id: 'up', name: 'Bras', x: 0, y: 0, rotation: 0, length: 1 },
      { id: 'low', name: 'Avant-bras', parentId: 'up', x: 1, y: 0, rotation: 0, length: 1 },
    ],
    ...extra,
  };
}
const tip = (s: Skeleton) => boneEnds(boneWorlds(s, true)[1]!, s.bones[1]!.length).tail;
const elbow = (s: Skeleton) => boneEnds(boneWorlds(s, true)[1]!, 1).head;
const chain = (x: number, y: number, bend: 1 | -1 = 1) => ({ id: 'ik', name: 'IK main', boneId: 'low', x, y, bend, enabled: true });

describe('cinématique inverse à 2 segments', () => {
  it('amène l’extrémité de l’avant-bras sur la cible', () => {
    const s = resolvePose(arm({ ik: [chain(1, 1)] }));
    const t = tip(s);
    expect(close(t.x, 1) && close(t.y, 1)).toBe(true);
  });

  it('le sens de pliage choisit le côté du coude', () => {
    const a = elbow(resolvePose(arm({ ik: [chain(1.5, 0, 1)] })));
    const b = elbow(resolvePose(arm({ ik: [chain(1.5, 0, -1)] })));
    expect(Math.sign(a.y)).toBe(-Math.sign(b.y));
    expect(Math.abs(a.y)).toBeGreaterThan(0.1);
  });

  it('cible hors d’atteinte : le bras se tend vers elle', () => {
    const t = tip(resolvePose(arm({ ik: [chain(0, 5)] })));
    expect(t.x).toBeCloseTo(0, 2);
    expect(t.y).toBeCloseTo(2, 2);
  });

  it('respecte les contraintes de rotation (coude qui ne plie que dans un sens)', () => {
    const base = arm({ ik: [chain(1.5, 0, 1)] });
    const free = resolvePose(base).pose!.low!.rotation!;
    expect(Math.abs(free)).toBeGreaterThan(10);
    const limited: Skeleton = { ...base, bones: base.bones.map((b) => (b.id === 'low' ? { ...b, minRotation: 0, maxRotation: 0 } : b)) };
    expect(resolvePose(limited).pose!.low!.rotation).toBe(0);
  });

  it('les contraintes bornent aussi la pose directe', () => {
    const s = resolvePose({ ...arm(), bones: arm().bones.map((b) => (b.id === 'up' ? { ...b, minRotation: -30, maxRotation: 30 } : b)), pose: { up: { rotation: 80 } } });
    expect(s.pose!.up!.rotation).toBe(30);
  });

  it('sans IK ni contrainte, le squelette est rendu tel quel (même objet)', () => {
    const s = arm();
    expect(resolvePose(s)).toBe(s);
    const off = arm({ ik: [{ ...chain(1, 1), enabled: false }] });
    expect(resolvePose(off)).toBe(off);
  });

  it('sur une image : la chaîne naît sur l’extrémité (rien ne bouge), sa cible s’anime et entraîne l’image', () => {
    const project = createProject({ title: 'ik' });
    const asset = { id: 'a', type: 'image' as const, name: 'a', src: 'a.png', width: 400, height: 400 };
    project.assets.push(asset);
    let layer = enableRig(createLayerForAsset(asset, project.stage, { start: 0, end: 5000 }), 1);
    const up = addBone(layer, { x: 0.2, y: 0.5 }, { x: 0.5, y: 0.5 });
    const low = addBone(up.layer, { x: 0.5, y: 0.5 }, { x: 0.8, y: 0.5 }, up.id);
    const ik = addIkChain(low.layer, low.id!);
    layer = ik.layer;
    expect(addIkChain(up.layer, up.id!).id).toBeUndefined(); // os racine : pas de chaîne possible
    expect(isIkDriven(layer.deform!.skeleton!, up.id!)).toBe(true);
    const g = buildMeshGeometry(layer.deform!.mesh);
    expect(Array.from(evaluateDeform(layer.deform!, g, 1))).toEqual(Array.from(g.uvs).map((v) => expect.closeTo(v, 4)) as unknown as number[]);
    // Cible animée : x de 0.8 à 0.6 entre 0 et 1 s → la main remonte vers l'épaule, le coude plie.
    const cx = ikChannel(ik.id!, 'x');
    layer = toggleDeformKeyframe(layer, cx, 0);
    layer = setDeformValues(layer, { [cx]: 0.6 }, 1000);
    const at = sampleDeformAt(layer.deform!, 1000);
    const s = resolvePose(at.skeleton!);
    const hand = tip(s);
    expect(hand.x).toBeCloseTo(0.6, 3);
    expect(hand.y).toBeCloseTo(0.5, 3);
    expect(Array.from(evaluateDeform(at, g, 1))).not.toEqual(Array.from(g.uvs));
    // Supprimer la chaîne oublie les clés de sa cible.
    const without = removeIkChain(layer, ik.id!);
    expect(without.deform!.skeleton!.ik).toBeUndefined();
    expect(without.deform!.tracks).toBeUndefined();
    // Supprimer l'avant-bras supprime la chaîne.
    expect(removeBone(layer, low.id!).deform!.skeleton!.ik).toBeUndefined();
  });

  it('réglages : sens, désactivation, limites (bornes remises dans l’ordre)', () => {
    let layer = enableRig(createLayerForAsset({ id: 'a', type: 'image', name: 'a', src: 'a.png', width: 100, height: 100 }, createProject({ title: 'x' }).stage, { start: 0, end: 1 }), 1);
    const up = addBone(layer, { x: 0, y: 0 }, { x: 0.5, y: 0 });
    const low = addBone(up.layer, { x: 0.5, y: 0 }, { x: 1, y: 0 }, up.id);
    const ik = addIkChain(low.layer, low.id!);
    layer = updateIkChain(ik.layer, ik.id!, { bend: -1, enabled: false });
    expect(layer.deform!.skeleton!.ik![0]).toMatchObject({ bend: -1, enabled: false });
    layer = setBoneLimits(layer, low.id!, 90, -10);
    expect(layer.deform!.skeleton!.bones[1]).toMatchObject({ minRotation: -10, maxRotation: 90 });
    layer = setBoneLimits(layer, low.id!, undefined, undefined);
    expect(layer.deform!.skeleton!.bones[1]!.minRotation).toBeUndefined();
  });
});

/**
 * Pantin en pièces détachées : torse (100,100 → 200×300) et bras (300,150 → 200×50) dans un groupe ;
 * squelette du groupe en pixels de scène : torse (200,400)→(200,150), bras (300,175)→(500,175).
 */
function puppet(): { project: Project; sequence: Sequence; torso: Layer; armLayer: Layer; group: Group; torsoBone: string; armBone: string } {
  const project = createProject({ title: 'Pantin', width: 800, height: 600 });
  const asset = { id: 'a', type: 'image' as const, name: 'a', src: 'a.png', width: 200, height: 300 };
  const armAsset = { id: 'b', type: 'image' as const, name: 'b', src: 'b.png', width: 200, height: 50 };
  project.assets.push(asset, armAsset);
  let torso = createLayerForAsset(asset, project.stage, { start: 0, end: 5000 });
  torso = { ...torso, name: 'Torse', props: { ...torso.props, x: 100, y: 100, width: 200, height: 300 } };
  let armLayer = createLayerForAsset(armAsset, project.stage, { start: 0, end: 5000 });
  armLayer = { ...armLayer, name: 'Bras', props: { ...armLayer.props, x: 300, y: 150, width: 200, height: 50 } };
  let sequence: Sequence = { ...project.sequences[0]!, layers: [torso, armLayer] };
  const grouped = groupLayers(sequence, [torso.id, armLayer.id], 'Pantin');
  sequence = grouped.sequence;
  let group = enableGroupRig(grouped.group!);
  const t = addBone(group, { x: 200, y: 400 }, { x: 200, y: 150 }, undefined, 'Torse');
  const a = addBone(t.layer, { x: 300, y: 175 }, { x: 500, y: 175 }, t.id, 'Bras');
  group = a.layer;
  sequence = updateGroup(sequence, group.id, () => group);
  sequence = { ...sequence, layers: sequence.layers.map((l) => (l.id === armLayer.id ? setLayerBinding(l, [a.id!]) : l.id === torso.id ? setLayerBinding(l, [t.id!]) : l)) };
  project.sequences[0] = sequence;
  return { project, sequence, torso: sequence.layers[0]!, armLayer: sequence.layers[1]!, group, torsoBone: t.id!, armBone: a.id! };
}

describe('squelette sur un groupe de calques (cas multicouche)', () => {
  it('au repos, les calques rattachés ne bougent pas', () => {
    const { sequence, armLayer } = puppet();
    const s = computeLayerStateInSequence(sequence, armLayer, 0);
    expect([s.x, s.y, s.rotation]).toEqual([300, 150, 0]);
  });

  it('un calque rattaché à un os le suit comme une pièce rigide (autour de l’articulation)', () => {
    let { sequence, armLayer, group, armBone } = puppet();
    sequence = updateGroup(sequence, group.id, (g) => setBonePose(g, armBone, { rotation: 90 }));
    const s = computeLayerStateInSequence(sequence, armLayer, 0);
    // Centre du bras (400,175) tourné de 90° autour de l'épaule (300,175) → (300,275).
    expect(s.x + s.width / 2).toBeCloseTo(300);
    expect(s.y + s.height / 2).toBeCloseTo(275);
    expect(s.rotation).toBeCloseTo(90);
  });

  it('les enfants suivent leur parent : tourner le torse emporte le bras', () => {
    let { sequence, armLayer, group, torsoBone } = puppet();
    sequence = updateGroup(sequence, group.id, (g) => setBonePose(g, torsoBone, { rotation: 10 }));
    const s = computeLayerStateInSequence(sequence, armLayer, 0);
    expect(s.rotation).toBeCloseTo(10);
    expect(s.x).not.toBeCloseTo(300);
  });

  it('la transformation du groupe s’applique APRÈS le squelette (déplacer le groupe emporte la pose)', () => {
    let { sequence, armLayer, group, armBone } = puppet();
    sequence = updateGroup(sequence, group.id, (g) => ({ ...setBonePose(g, armBone, { rotation: 90 }), props: { ...g.props, x: g.props.x + 100 } }));
    const s = computeLayerStateInSequence(sequence, armLayer, 0);
    expect(s.x + s.width / 2).toBeCloseTo(400);
    expect(s.rotation).toBeCloseTo(90);
  });

  it('cible IK sur un groupe (en pixels) ; pose animée sur la timeline du groupe', () => {
    let { sequence, group, armBone, torsoBone } = puppet();
    const ik = addIkChain(group, armBone);
    expect(ik.layer.rig!.skeleton.ik![0]).toMatchObject({ x: 500, y: 175 }); // cible posée au bout du bras, en px
    const rot = boneChannel(torsoBone, 'rotation');
    group = toggleDeformKeyframe(group, rot, 0);
    group = setDeformValues(group, { [rot]: 20 }, 2000);
    expect(keyframeTimes(group)).toEqual([0, 2000]);
    expect(sampleGroupSkeleton(group, 1000)!.pose![torsoBone]!.rotation).toBeGreaterThan(0);
    sequence = updateGroup(sequence, group.id, () => group);
    const shifted = shiftGroupInTime(sequence, group.id, 500);
    expect(keyframeTimes(shifted.groups[0]!)).toEqual([500, 2500]);
    expect(keyframeTimes(removeKeyframesAt(group, 2000))).toEqual([0]);
  });

  it('pliage entre deux os : la partie proche de l’os qui tourne bouge, l’autre non', () => {
    const { sequence, armLayer, group, torsoBone, armBone } = puppet();
    // Le bras (image avec maillage) est rattaché aux DEUX os : il se plie à l'épaule.
    const bent = setLayerBinding(enableDeform(armLayer, 4), [torsoBone, armBone]);
    const posed = setBonePose(group, armBone, { rotation: 45 });
    const local = { ...computeLayerStateInSequence({ ...sequence, groups: [] }, bent, 0), active: true };
    expect(applyGroupBinding(bent, local, posed, 0)).toBe(local); // plié par son maillage, pas déplacé en bloc
    const skin = groupSkinFor(bent, local, posed, 0, contentRect(bent.fit, local.width, local.height, 200, 50))!;
    expect(skin.deltas).toHaveLength(2);
    const g = buildMeshGeometry(bent.deform!.mesh);
    const out = evaluateDeform(bent.deform!, g, 4, undefined, { groupSkin: skin });
    const last = g.vertexCount - 1; // coin bas-droit, au bout du bras : il tourne
    expect(Math.hypot(out[last * 2]! - g.uvs[last * 2]!, out[last * 2 + 1]! - g.uvs[last * 2 + 1]!)).toBeGreaterThan(0.2);
    // Os au repos : aucun pliage.
    const restSkin = groupSkinFor(bent, local, group, 0, contentRect(bent.fit, local.width, local.height, 200, 50))!;
    expect(Array.from(evaluateDeform(bent.deform!, g, 4, undefined, { groupSkin: restSkin }))).toEqual(Array.from(g.uvs));
  });

  it('test D : un visage déformé (warp) suit l’os de la tête', () => {
    let { sequence, armLayer, group, armBone } = puppet();
    // Le « visage » (ici le calque du bras) porte un point souple : son warp est dans SON repère, l'os le transporte.
    let face = enableDeform(armLayer, 4);
    const smile = addSoftDeformer(face, 0.5, 0.5, 0.3);
    face = updateSoftDeformer(smile.layer, smile.id!, { dy: 0.2 });
    sequence = { ...sequence, layers: sequence.layers.map((l) => (l.id === face.id ? face : l)) };
    sequence = updateGroup(sequence, group.id, (g) => setBonePose(g, armBone, { rotation: 30 }));
    const s = computeLayerStateInSequence(sequence, face, 0);
    expect(s.rotation).toBeCloseTo(30);
    const g = buildMeshGeometry(face.deform!.mesh);
    expect(Array.from(evaluateDeform(face.deform!, g, 4))).not.toEqual(Array.from(g.uvs)); // l'expression est conservée
  });

  it('supprimer un os détache les calques qui le suivaient', () => {
    const { sequence, group, armBone, armLayer } = puppet();
    const next = removeGroupBone(sequence, group.id, armBone);
    expect(next.layers.find((l) => l.id === armLayer.id)!.bind).toBeUndefined();
    expect(next.groups[0]!.rig!.skeleton.bones).toHaveLength(1);
  });

  it('dissocier le groupe reporte la position donnée par l’os et retire le rattachement', () => {
    let { sequence, group, armBone, armLayer } = puppet();
    sequence = updateGroup(sequence, group.id, (g) => setBonePose(g, armBone, { rotation: 90 }));
    const out = ungroupLayers(sequence, group.id).layers.find((l) => l.id === armLayer.id)!;
    expect(out.bind).toBeUndefined();
    expect(out.props.rotation).toBeCloseTo(90);
    expect(out.props.x + out.props.width / 2).toBeCloseTo(300);
  });

  it('persistance : squelette de groupe, IK, contraintes et rattachements relus à l’identique (v2)', () => {
    let { project, group, armBone, torsoBone } = puppet();
    group = setBoneLimits(addIkChain(group, armBone).layer, armBone, -45, 120);
    group = setDeformValues(toggleDeformKeyframe(group, boneChannel(torsoBone, 'rotation'), 0), { [boneChannel(torsoBone, 'rotation')]: 5 }, 900);
    project.sequences[0] = updateGroup(project.sequences[0]!, group.id, () => group);
    expect(requiredFormatVersion(project)).toBe(2);
    const back = parseProject(JSON.parse(stringifyProject(project)));
    expect(back.sequences[0]!.groups[0]!.rig).toEqual(group.rig);
    expect(back.sequences[0]!.layers.map((l) => l.bind)).toEqual(project.sequences[0]!.layers.map((l) => l.bind));
    // Os inconnu dans un rattachement (fichier édité à la main) : ignoré.
    const json = JSON.parse(stringifyProject(project));
    json.sequences[0].layers[1].bind.bones.push('fantome');
    expect(parseProject(json).sequences[0]!.layers[1]!.bind).toEqual({ bones: [armBone] });
  });
});
