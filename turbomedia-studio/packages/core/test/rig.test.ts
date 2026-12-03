import { describe, expect, it } from 'vitest';
import {
  addBone,
  addSoftDeformer,
  applySkinning,
  autoSkinWeights,
  boneEnds,
  boneWorlds,
  buildMeshGeometry,
  canReparent,
  createLayerForAsset,
  createProject,
  duplicateLayer,
  effectiveSkinWeights,
  emptySkin,
  enableRig,
  evaluateDeform,
  influencesOf,
  isDeformIdentity,
  isPoseIdentity,
  MAX_BONE_INFLUENCES,
  moveBoneJoint,
  normalizeInfluences,
  orderBones,
  paintBoneWeights,
  paintSkinWeights,
  parseProject,
  ProjectValidationError,
  removeBone,
  removeRig,
  requiredFormatVersion,
  resetPose,
  resetToAutoWeights,
  setBoneParent,
  setBonePose,
  setMeshDensity,
  updateSoftDeformer,
  withFormatVersion,
  compactNumberArrays,
  stringifyProject,
  type Bone,
  type Layer,
  type Project,
  type Skeleton,
  type SkinWeights,
} from '../src';

const ASSET = { id: 'a1', type: 'image' as const, name: 'perso', src: 'assets/a1.png', width: 400, height: 800 };

function rigged(): { project: Project; layer: Layer } {
  const project = createProject({ title: 'Rig' });
  project.assets.push(ASSET);
  const layer = enableRig(createLayerForAsset(ASSET, project.stage, { start: 0, end: 5000 }), 0.5);
  project.sequences[0]!.layers.push(layer);
  return { project, layer };
}

const roundTrip = (p: Project) => parseProject(JSON.parse(JSON.stringify(withFormatVersion(p))));
const close = (a: number, b: number, eps = 1e-3) => Math.abs(a - b) < eps;
const skeletonOf = (l: Layer): Skeleton => l.deform!.skeleton!;
/** Vecteur du point (x, y) au point le plus proche du segment de l'os. */
function closest(x: number, y: number, { head, tail }: ReturnType<typeof boneEnds>): [number, number] {
  const vx = tail.x - head.x;
  const vy = tail.y - head.y;
  const t = Math.min(1, Math.max(0, ((x - head.x) * vx + (y - head.y) * vy) / (vx * vx + vy * vy)));
  return [x - (head.x + t * vx), y - (head.y + t * vy)];
}

/** Bras : épaule (0.1, 0.2) → coude (0.3, 0.2) → poignet (0.3, 0.4). Repère carré (aspect 1) pour lire les valeurs facilement. */
function arm(): Skeleton {
  return {
    aspect: 1,
    bones: [
      { id: 'up', name: 'Bras', x: 0.1, y: 0.2, rotation: 0, length: 0.2 },
      { id: 'low', name: 'Avant-bras', parentId: 'up', x: 0.2, y: 0, rotation: 90, length: 0.2 },
    ],
  };
}

describe('squelette : hiérarchie et transformations', () => {
  it('compose les transformations locales en transformations globales', () => {
    const s = arm();
    const worlds = boneWorlds(s, false);
    const low = boneEnds(worlds[1]!, 0.2);
    expect(close(low.head.x, 0.3) && close(low.head.y, 0.2)).toBe(true);
    expect(close(low.tail.x, 0.3) && close(low.tail.y, 0.4)).toBe(true);
  });

  it('la rotation d’un parent entraîne ses enfants (pose courante)', () => {
    const s: Skeleton = { ...arm(), pose: { up: { rotation: 90 } } };
    const worlds = boneWorlds(s, true);
    const low = boneEnds(worlds[1]!, 0.2);
    // Le bras pointe vers le bas : coude en (0.1, 0.4), avant-bras vers la gauche → poignet (−0.1, 0.4).
    expect(close(low.head.x, 0.1) && close(low.head.y, 0.4)).toBe(true);
    expect(close(low.tail.x, -0.1) && close(low.tail.y, 0.4)).toBe(true);
    // La pose de repos, elle, n'a pas changé.
    expect(boneEnds(boneWorlds(s, false)[1]!, 0.2).head.x).toBeCloseTo(0.3);
  });

  it('remet en ordre parents d’abord et coupe les liens invalides (parent inconnu, cycle)', () => {
    const bones: Bone[] = [
      { id: 'c', name: 'c', parentId: 'b', x: 0, y: 0, rotation: 0, length: 0.1 },
      { id: 'b', name: 'b', parentId: 'a', x: 0, y: 0, rotation: 0, length: 0.1 },
      { id: 'a', name: 'a', x: 0, y: 0, rotation: 0, length: 0.1 },
      { id: 'x', name: 'x', parentId: 'ghost', x: 0, y: 0, rotation: 0, length: 0.1 },
      { id: 'p', name: 'p', parentId: 'q', x: 0, y: 0, rotation: 0, length: 0.1 },
      { id: 'q', name: 'q', parentId: 'p', x: 0, y: 0, rotation: 0, length: 0.1 },
    ];
    const ordered = orderBones(bones);
    const at = (id: string) => ordered.findIndex((b) => b.id === id);
    expect(at('a') < at('b') && at('b') < at('c')).toBe(true);
    expect(ordered.find((b) => b.id === 'x')!.parentId).toBeUndefined();
    const cycle = ordered.filter((b) => b.id === 'p' || b.id === 'q');
    expect(cycle.filter((b) => !b.parentId)).toHaveLength(1);
    expect(ordered).toHaveLength(6);
  });

  it('pose nulle = repos', () => {
    expect(isPoseIdentity({})).toBe(true);
    expect(isPoseIdentity({ pose: { a: { rotation: 0 } } })).toBe(true);
    expect(isPoseIdentity({ pose: { a: { x: 0.01 } } })).toBe(false);
  });
});

describe('skinning (Linear Blend Skinning)', () => {
  const twoPoints = new Float32Array([0.3, 0.3, 0.3, 0.2]); // un point sur l'avant-bras, un sur le coude

  it('un sommet attaché à un os suit exactement sa rotation', () => {
    const s: Skeleton = { ...arm(), pose: { low: { rotation: -90 } } };
    const skin = emptySkin(2);
    skin.bones.splice(0, 4, 1, -1, -1, -1);
    skin.weights.splice(0, 4, 1, 0, 0, 0);
    const pos = twoPoints.slice();
    applySkinning(s, skin, pos);
    // Avant-bras ramené à l'horizontale autour du coude (0.3, 0.2) : (0.3, 0.3) → (0.4, 0.2).
    expect(close(pos[0]!, 0.4) && close(pos[1]!, 0.2)).toBe(true);
    // Sommet sans influence : immobile.
    expect([pos[2], pos[3]]).toEqual([twoPoints[2], twoPoints[3]]);
  });

  it('mélange linéairement les transformations selon les poids', () => {
    const s: Skeleton = { ...arm(), pose: { low: { rotation: -90 } } };
    const skin = emptySkin(1);
    skin.bones.splice(0, 4, 0, 1, -1, -1);
    skin.weights.splice(0, 4, 0.5, 0.5, 0, 0);
    const pos = new Float32Array([0.3, 0.3]);
    applySkinning(s, skin, pos);
    // Moitié immobile (0.3, 0.3), moitié tournée (0.4, 0.2) → (0.35, 0.25).
    expect(close(pos[0]!, 0.35) && close(pos[1]!, 0.25)).toBe(true);
  });

  it('respecte le repère isotrope du squelette sur une image non carrée', () => {
    // Image 2 fois plus large que haute : un os horizontal tourné de 90° doit rester de même longueur à l'écran.
    const s: Skeleton = { aspect: 2, bones: [{ id: 'b', name: 'b', x: 1, y: 0.5, rotation: 0, length: 0.4 }], pose: { b: { rotation: 90 } } };
    const skin = emptySkin(1);
    skin.bones.splice(0, 4, 0, -1, -1, -1);
    skin.weights.splice(0, 4, 1, 0, 0, 0);
    const pos = new Float32Array([0.7, 0.5]); // queue de l'os : x = 1.4 / 2
    applySkinning(s, skin, pos);
    expect(close(pos[0]!, 0.5) && close(pos[1]!, 0.9)).toBe(true);
  });

  it('poids automatiques : 4 influences au plus, normalisées, l’os le plus proche domine', () => {
    const s: Skeleton = {
      aspect: 1,
      bones: [
        { id: 'a', name: 'a', x: 0.1, y: 0.1, rotation: 0, length: 0.1 },
        { id: 'b', name: 'b', x: 0.9, y: 0.1, rotation: 0, length: 0.05 },
        { id: 'c', name: 'c', x: 0.1, y: 0.9, rotation: 0, length: 0.05 },
        { id: 'd', name: 'd', x: 0.9, y: 0.9, rotation: 0, length: 0.05 },
        { id: 'e', name: 'e', x: 0.5, y: 0.5, rotation: 0, length: 0.05 },
      ],
    };
    const g = buildMeshGeometry({ cols: 6, rows: 6, trim: false });
    const skin = autoSkinWeights(s, g.uvs);
    for (let v = 0; v < g.vertexCount; v++) {
      const list = influencesOf(skin, v);
      expect(list.length).toBeLessThanOrEqual(MAX_BONE_INFLUENCES);
      expect(list.reduce((sum, i) => sum + i.weight, 0)).toBeCloseTo(1, 2);
    }
    expect(influencesOf(skin, 0)[0]!.bone).toBe(0); // coin haut-gauche → os « a »
    expect(influencesOf(skin, g.vertexCount - 1)[0]!.bone).toBe(3); // coin bas-droit → os « d »
  });

  it('poids automatiques : même résultat que la normalisation générique (chemin optimisé)', () => {
    const s: Skeleton = { aspect: 1.5, bones: Array.from({ length: 12 }, (_, i) => ({ id: `b${i}`, name: `b${i}`, x: 0.1 * i, y: 0.3 + 0.05 * (i % 3), rotation: 30 * i, length: 0.1 })) };
    const g = buildMeshGeometry({ cols: 12, rows: 9, trim: false });
    const skin = autoSkinWeights(s, g.uvs);
    for (let v = 0; v < g.vertexCount; v++) {
      const all = s.bones.map((_, bone) => {
        const ends = boneEnds(boneWorlds(s, false)[bone]!, 0.1);
        const d = Math.hypot(...closest(g.uvs[v * 2]! * 1.5, g.uvs[v * 2 + 1]!, ends));
        return { bone, weight: 1 / (d + 0.02) ** 4 };
      });
      expect(influencesOf(skin, v)).toEqual(normalizeInfluences(all));
    }
  });

  it('poids automatiques : une articulation se partage entre ses deux os', () => {
    const elbow = new Float32Array([0.3, 0.2]);
    const list = influencesOf(autoSkinWeights(arm(), elbow), 0);
    expect(list).toHaveLength(2);
    expect(list[0]!.weight).toBeCloseTo(0.5, 1);
  });

  it('normalise et limite à 4 influences', () => {
    const list = normalizeInfluences([1, 2, 3, 4, 5].map((bone) => ({ bone, weight: bone })));
    expect(list.map((i) => i.bone)).toEqual([5, 4, 3, 2]);
    expect(list.reduce((s, i) => s + i.weight, 0)).toBeCloseTo(1, 2);
  });
});

describe('pinceau de poids', () => {
  const single = (bone: number): SkinWeights => {
    const skin = emptySkin(1);
    skin.bones[0] = bone;
    skin.weights[0] = 1;
    return skin;
  };

  it('ajouter prend le poids aux autres os ; la somme reste 1', () => {
    const skin = paintSkinWeights(single(0), [[0, 0.3]], 1, 'add');
    const list = influencesOf(skin, 0);
    expect(list.find((i) => i.bone === 1)!.weight).toBeCloseTo(0.3);
    expect(list.find((i) => i.bone === 0)!.weight).toBeCloseTo(0.7);
  });

  it('retirer le poids d’un os seul le donne aux os proposés ; sans proposition, rien ne change', () => {
    const toOthers = influencesOf(paintSkinWeights(single(1), [[0, 0.4]], 1, 'remove', () => [{ bone: 0, weight: 3 }, { bone: 2, weight: 1 }]), 0);
    expect(toOthers.find((i) => i.bone === 0)!.weight).toBeCloseTo(0.3);
    expect(toOthers.find((i) => i.bone === 2)!.weight).toBeCloseTo(0.1);
    expect(toOthers.find((i) => i.bone === 1)!.weight).toBeCloseTo(0.6);
    expect(influencesOf(paintSkinWeights(single(0), [[0, 0.4]], 0, 'remove'), 0)).toEqual([{ bone: 0, weight: 1 }]);
  });

  it('gommer un os racine rend la zone aux os que les poids automatiques y placent', () => {
    let { layer } = rigged();
    const top = addBone(layer, { x: 0.25, y: 0.1 }, { x: 0.25, y: 0.4 });
    layer = addBone(top.layer, { x: 0.25, y: 0.6 }, { x: 0.25, y: 0.9 }, top.id).layer;
    const last = buildMeshGeometry(layer.deform!.mesh).vertexCount - 1; // coin bas : naturellement à l'os du bas
    layer = paintBoneWeights(layer, top.id!, [[last, 1]], 'add');
    expect(influencesOf(skeletonOf(layer).skin!, last)).toEqual([{ bone: 0, weight: 1 }]);
    layer = paintBoneWeights(layer, top.id!, [[last, 1]], 'remove');
    expect(influencesOf(skeletonOf(layer).skin!, last)[0]!.bone).toBe(1);
  });

  it('au premier coup, fige les poids automatiques puis les retouche (opération sur le calque)', () => {
    let { layer } = rigged();
    layer = addBone(layer, { x: 0.25, y: 0.2 }, { x: 0.25, y: 0.5 }).layer;
    const id = skeletonOf(layer).bones[0]!.id;
    layer = addBone(layer, { x: 0.25, y: 0.5 }, { x: 0.25, y: 0.9 }, id).layer;
    expect(skeletonOf(layer).skin).toBeUndefined();
    const second = skeletonOf(layer).bones[1]!.id;
    layer = paintBoneWeights(layer, second, [[0, 1]], 'add');
    const skin = skeletonOf(layer).skin!;
    expect(skin.bones).toHaveLength(buildMeshGeometry(layer.deform!.mesh).vertexCount * MAX_BONE_INFLUENCES);
    expect(influencesOf(skin, 0)).toEqual([{ bone: 1, weight: 1 }]);
    expect(skeletonOf(resetToAutoWeights(layer)).skin).toBeUndefined();
  });
});

describe('édition du squelette', () => {
  function armLayer(): Layer {
    let { layer } = rigged();
    const up = addBone(layer, { x: 0.1, y: 0.2 }, { x: 0.3, y: 0.2 });
    layer = up.layer;
    const low = addBone(layer, { x: 0.3, y: 0.2 }, { x: 0.3, y: 0.4 }, up.id);
    return low.layer;
  }

  it('crée des os enfants exprimés dans le repère de leur parent', () => {
    const s = skeletonOf(armLayer());
    expect(s.bones).toHaveLength(2);
    expect(s.bones[1]).toMatchObject({ parentId: s.bones[0]!.id, x: 0.2, y: 0, rotation: 90, length: 0.2 });
    expect(new Set(s.bones.map((b) => b.name)).size).toBe(2);
  });

  it('déplacer le coude : l’avant-bras garde sa main en place', () => {
    const layer = armLayer();
    const [up, low] = skeletonOf(layer).bones;
    const moved = moveBoneJoint(layer, up!.id, 'tail', { x: 0.3, y: 0.1 });
    const worlds = boneWorlds(skeletonOf(moved), false);
    const lowEnds = boneEnds(worlds[1]!, skeletonOf(moved).bones[1]!.length);
    expect(close(lowEnds.head.x, 0.3) && close(lowEnds.head.y, 0.1)).toBe(true);
    expect(close(lowEnds.tail.x, 0.3) && close(lowEnds.tail.y, 0.4)).toBe(true);
    // Saisir la tête de l'avant-bras revient à déplacer la même articulation.
    const viaHead = moveBoneJoint(layer, low!.id, 'head', { x: 0.3, y: 0.1 });
    expect(skeletonOf(viaHead).bones).toEqual(skeletonOf(moved).bones);
  });

  it('déplacer la tête d’un os racine déplace tout le membre', () => {
    const layer = armLayer();
    const moved = moveBoneJoint(layer, skeletonOf(layer).bones[0]!.id, 'head', { x: 0.2, y: 0.3 });
    const ends = boneEnds(boneWorlds(skeletonOf(moved), false)[1]!, 0.2);
    expect(close(ends.tail.x, 0.4) && close(ends.tail.y, 0.5)).toBe(true);
  });

  it('supprimer un os rattache ses enfants sans les déplacer et transmet ses poids peints au parent', () => {
    let layer = armLayer();
    const [up, low] = skeletonOf(layer).bones;
    layer = addBone(layer, { x: 0.3, y: 0.4 }, { x: 0.3, y: 0.5 }, low!.id).layer; // main
    const hand = skeletonOf(layer).bones[2]!;
    layer = paintBoneWeights(layer, low!.id, [[0, 1]], 'add');
    const before = boneEnds(boneWorlds(skeletonOf(layer), false)[2]!, hand.length);
    layer = removeBone(layer, low!.id);
    const s = skeletonOf(layer);
    expect(s.bones.map((b) => b.id)).toEqual([up!.id, hand.id]);
    expect(s.bones[1]!.parentId).toBe(up!.id);
    const after = boneEnds(boneWorlds(s, false)[1]!, hand.length);
    expect(close(after.head.x, before.head.x) && close(after.head.y, before.head.y)).toBe(true);
    expect(influencesOf(s.skin!, 0)).toEqual([{ bone: 0, weight: 1 }]);
  });

  it('change de parent sans déplacer l’os, et refuse les cycles', () => {
    let layer = armLayer();
    const [up, low] = skeletonOf(layer).bones;
    expect(canReparent(skeletonOf(layer), up!.id, low!.id)).toBe(false);
    expect(setBoneParent(layer, up!.id, low!.id)).toBe(layer);
    layer = setBoneParent(layer, low!.id, undefined);
    const s = skeletonOf(layer);
    expect(s.bones[1]!.parentId).toBeUndefined();
    expect(s.bones[1]).toMatchObject({ x: 0.3, y: 0.2, rotation: 90 });
  });

  it('pose : valeurs arrondies, pose nulle retirée du fichier, remise au repos', () => {
    let layer = armLayer();
    const low = skeletonOf(layer).bones[1]!;
    layer = setBonePose(layer, low.id, { rotation: 30.123456 });
    expect(skeletonOf(layer).pose).toEqual({ [low.id]: { rotation: 30.12 } });
    expect(isDeformIdentity(layer.deform!)).toBe(false);
    expect(isDeformIdentity(layer.deform!, { pose: false })).toBe(true);
    layer = setBonePose(layer, low.id, { rotation: 0 });
    expect(skeletonOf(layer).pose).toBeUndefined();
    layer = resetPose(setBonePose(layer, low.id, { rotation: 10, x: 0.1 }));
    expect(skeletonOf(layer).pose).toBeUndefined();
  });
});

describe('pipeline warp → skinning', () => {
  it('le squelette au repos ne change rien ; « pose: false » montre le repos', () => {
    let { layer } = rigged();
    layer = addBone(layer, { x: 0.25, y: 0.3 }, { x: 0.25, y: 0.7 }).layer;
    const g = buildMeshGeometry(layer.deform!.mesh);
    expect(Array.from(evaluateDeform(layer.deform!, g, 0.5))).toEqual(Array.from(g.uvs));
    layer = setBonePose(layer, skeletonOf(layer).bones[0]!.id, { rotation: 20 });
    const posed = evaluateDeform(layer.deform!, g, 0.5);
    expect(Array.from(posed)).not.toEqual(Array.from(g.uvs));
    expect(Array.from(evaluateDeform(layer.deform!, g, 0.5, undefined, { pose: false }))).toEqual(Array.from(g.uvs));
  });

  it('une déformation locale (warp) suit l’os qui la porte', () => {
    let { layer } = rigged();
    // Un seul os, tout le dessin lui est attaché ; un point souple bombe la « joue » en (0.5, 0.2).
    layer = addBone(layer, { x: 0.25, y: 0.5 }, { x: 0.25, y: 0.8 }).layer;
    const added = addSoftDeformer(layer, 0.5, 0.2, 0.1);
    layer = updateSoftDeformer(added.layer, added.id!, { dx: 0.1 });
    const g = buildMeshGeometry(layer.deform!.mesh);
    const warped = evaluateDeform(layer.deform!, g, 0.5);
    // Translation de l'os : chaque sommet (déformation comprise) se décale d'autant.
    layer = setBonePose(layer, skeletonOf(layer).bones[0]!.id, { x: 0.05, y: 0.02 });
    const moved = evaluateDeform(layer.deform!, g, 0.5);
    for (let i = 0; i < moved.length; i += 2) {
      expect(moved[i]! - warped[i]!).toBeCloseTo(0.05 / 0.5, 4);
      expect(moved[i + 1]! - warped[i + 1]!).toBeCloseTo(0.02, 4);
    }
  });

  it('les poids automatiques sont mémorisés (pas de recalcul à chaque image d’une animation)', () => {
    let { layer } = rigged();
    layer = addBone(layer, { x: 0.25, y: 0.3 }, { x: 0.25, y: 0.7 }).layer;
    const g = buildMeshGeometry(layer.deform!.mesh);
    const posed = setBonePose(layer, skeletonOf(layer).bones[0]!.id, { rotation: 5 });
    expect(effectiveSkinWeights(skeletonOf(posed), g)).toBe(effectiveSkinWeights(skeletonOf(layer), g));
  });

  it('changer la densité du maillage ré-échantillonne les poids peints', () => {
    let { layer } = rigged();
    layer = addBone(layer, { x: 0.25, y: 0.1 }, { x: 0.25, y: 0.5 }).layer;
    const first = skeletonOf(layer).bones[0]!.id;
    layer = addBone(layer, { x: 0.25, y: 0.5 }, { x: 0.25, y: 0.9 }, first).layer;
    layer = paintBoneWeights(layer, first, [[0, 0.1]], 'add');
    const dense = setMeshDensity(layer, 10, 20);
    const vertexCount = buildMeshGeometry(dense.deform!.mesh).vertexCount;
    expect(skeletonOf(dense).skin!.bones).toHaveLength(vertexCount * MAX_BONE_INFLUENCES);
    expect(influencesOf(skeletonOf(dense).skin!, 0)[0]!.bone).toBe(0); // haut de l'image : os du haut
    expect(influencesOf(skeletonOf(dense).skin!, vertexCount - 1)[0]!.bone).toBe(1); // bas : os du bas
  });
});

describe('persistance du squelette', () => {
  function riggedProject(): Project {
    const { project } = rigged();
    let layer = project.sequences[0]!.layers[0]!;
    const up = addBone(layer, { x: 0.25, y: 0.2 }, { x: 0.25, y: 0.5 }, undefined, 'Torse');
    layer = addBone(up.layer, { x: 0.25, y: 0.5 }, { x: 0.25, y: 0.9 }, up.id, 'Jambe').layer;
    layer = paintBoneWeights(layer, up.id!, [[3, 0.5]], 'add');
    layer = setBonePose(layer, skeletonOf(layer).bones[1]!.id, { rotation: 25 });
    project.sequences[0]!.layers[0] = layer;
    return project;
  }

  it('sauvegarde et relit squelette, hiérarchie, pose et poids à l’identique (format v2)', () => {
    const project = riggedProject();
    expect(requiredFormatVersion(project)).toBe(2);
    const back = roundTrip(project);
    expect(back.version).toBe(2);
    expect(back.sequences[0]!.layers[0]!.deform).toEqual(project.sequences[0]!.layers[0]!.deform);
  });

  it('remet les os en ordre et ré-indexe les poids en conséquence', () => {
    const project = riggedProject();
    const json = JSON.parse(JSON.stringify(withFormatVersion(project)));
    const s = json.sequences[0].layers[0].deform.skeleton;
    s.bones.reverse(); // enfant avant parent (fichier édité à la main)
    s.skin.bones = s.skin.bones.map((b: number) => (b < 0 ? b : 1 - b));
    const back = parseProject(json).sequences[0]!.layers[0]!.deform!.skeleton!;
    expect(back).toEqual(skeletonOf(project.sequences[0]!.layers[0]!));
  });

  it('erreur localisée si les poids ne correspondent pas au maillage, ou si un id d’os est en double', () => {
    const json = JSON.parse(JSON.stringify(withFormatVersion(riggedProject())));
    const s = json.sequences[0].layers[0].deform.skeleton;
    const broken = structuredClone(json);
    broken.sequences[0].layers[0].deform.skeleton.skin.weights.pop();
    expect(() => parseProject(broken)).toThrow(/deform\.skeleton\.skin\.weights/);
    const dup = structuredClone(json);
    dup.sequences[0].layers[0].deform.skeleton.bones[1].id = s.bones[0].id;
    expect(() => parseProject(dup)).toThrow(ProjectValidationError);
  });

  it('duplication indépendante ; retirer le rig garde le maillage', () => {
    const sequence = riggedProject().sequences[0]!;
    const layer = sequence.layers[0]!;
    const copy = duplicateLayer(sequence, layer.id).layer!;
    expect(copy.deform!.skeleton).toEqual(layer.deform!.skeleton);
    expect(copy.deform!.skeleton).not.toBe(layer.deform!.skeleton);
    const plain = removeRig(layer);
    expect(plain.deform!.skeleton).toBeUndefined();
    expect(plain.deform!.mesh).toBe(layer.deform!.mesh);
  });
});

describe('écriture du fichier projet', () => {
  it('tableaux de nombres sur une ligne, reste indenté ; relecture identique ; fichier bien plus léger', () => {
    const { project } = rigged();
    let layer = project.sequences[0]!.layers[0]!;
    layer = setMeshDensity(layer, 24, 24);
    const torso = addBone(layer, { x: 0.25, y: 0.2 }, { x: 0.25, y: 0.5 });
    layer = paintBoneWeights(torso.layer, torso.id!, [[0, 0.5]], 'add');
    project.sequences[0]!.layers[0] = layer;
    const text = stringifyProject(project);
    expect(text).toContain('"weights": [1, ');
    expect(text).toContain('\n  "version": 2,');
    expect(parseProject(JSON.parse(text))).toEqual(roundTrip(project));
    expect(text.length).toBeLessThan(JSON.stringify(withFormatVersion(project), null, 2).length / 2);
  });

  it('ne touche qu’aux tableaux de nombres (chaînes, objets, tableaux mixtes intacts)', () => {
    const json = JSON.stringify({ a: [1, -2.5, 3e-7], b: ['x', 'y'], c: [[0, 1], [2, 3]], d: 'a,\n[1]', e: [] }, null, 2);
    const compact = compactNumberArrays(json);
    expect(JSON.parse(compact)).toEqual(JSON.parse(json));
    expect(compact).toContain('"a": [1, -2.5, 3e-7]');
    expect(compact).toContain('[0, 1]');
    expect(compact).toContain('"b": [\n');
  });
});
