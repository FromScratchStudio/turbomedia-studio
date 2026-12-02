/**
 * Projet de démonstration de l'étape 3 (squelette), construit avec l'API réelle du cœur : un pantin
 * (tronc, tête, bras) trois fois — au repos, posé avec les poids automatiques, posé avec des poids
 * peints — dans un projet sauvegardé/exporté exactement comme le ferait l'éditeur.
 */
import { addBone, buildMeshGeometry, createLayerForAsset, createProject, enableRig, paintBoneWeights, setBonePose, setMeshDensity, withFormatVersion, type Layer, type Project } from '@turbomedia/core';

/** Squelette du pantin (repère du squelette : image carrée, unité = hauteur de l'image). Réutilisé par la démo d'animation. */
export function rig(layer: Layer): { layer: Layer; ids: Record<'torso' | 'head' | 'arm' | 'forearm', string> } {
  let l = setMeshDensity(enableRig(layer, 1), 16, 16);
  const torso = addBone(l, { x: 0.47, y: 0.9 }, { x: 0.47, y: 0.3 }, undefined, 'Tronc');
  const head = addBone(torso.layer, { x: 0.47, y: 0.3 }, { x: 0.47, y: 0.08 }, torso.id, 'Tête');
  const arm = addBone(head.layer, { x: 0.58, y: 0.44 }, { x: 0.76, y: 0.44 }, torso.id, 'Bras');
  const forearm = addBone(arm.layer, { x: 0.76, y: 0.44 }, { x: 0.95, y: 0.44 }, arm.id, 'Avant-bras');
  l = forearm.layer;
  return { layer: l, ids: { torso: torso.id!, head: head.id!, arm: arm.id!, forearm: forearm.id! } };
}

function pose(layer: Layer, ids: ReturnType<typeof rig>['ids']): Layer {
  let l = setBonePose(layer, ids.arm, { rotation: -55 });
  l = setBonePose(l, ids.forearm, { rotation: -50 });
  return setBonePose(l, ids.head, { rotation: 12 });
}

export function buildRigDemoProject(): Project {
  const project = createProject({ title: 'Démo — squelette', width: 1500, height: 560, background: '#1d1f24' });
  const asset = { id: 'pantin', type: 'image' as const, name: 'pantin', src: 'assets/pantin.png', width: 512, height: 512 };
  project.assets.push(asset);
  const place = (layer: Layer, x: number, name: string): Layer => ({ ...layer, name, props: { ...layer.props, x, y: 40, width: 440, height: 440 } });
  const timing = { start: 0, end: 10_000 };

  const rest = rig(place(createLayerForAsset(asset, project.stage, timing), 40, 'Repos'));
  const auto = rig(place(createLayerForAsset(asset, project.stage, timing), 530, 'Poids automatiques'));
  const painted = rig(place(createLayerForAsset(asset, project.stage, timing), 1020, 'Poids peints'));

  // Poids peints : le corps sous le cou ne suit que le tronc (la tête garde son os) — le bras plie sans entraîner le corps.
  const g = buildMeshGeometry(painted.layer.deform!.mesh);
  const body: [number, number][] = [];
  for (let v = 0; v < g.vertexCount; v++) if (g.uvs[v * 2]! < 0.6 && g.uvs[v * 2 + 1]! > 0.32) body.push([v, 1]);
  let paintedLayer = paintBoneWeights(painted.layer, painted.ids.torso, body, 'add');
  paintedLayer = pose(paintedLayer, painted.ids);

  project.sequences[0]!.layers.push(rest.layer, pose(auto.layer, auto.ids), paintedLayer);
  return withFormatVersion(project);
}
