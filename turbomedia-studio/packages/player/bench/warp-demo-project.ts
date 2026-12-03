/**
 * Projet de démonstration de l'étape 2 (warp), construit avec l'API réelle du cœur : la même image
 * trois fois — telle quelle, déformée par sommets (mode direct), déformée par points souples — dans un
 * projet sauvegardé/exporté exactement comme le ferait l'éditeur (version de format comprise).
 */
import {
  addSoftDeformer,
  createLayerForAsset,
  createProject,
  enableDeform,
  offsetVertices,
  setMeshDensity,
  updateSoftDeformer,
  withFormatVersion,
  type Layer,
  type Project,
} from '@turbomedia/core';

export function buildWarpDemoProject(): Project {
  const project = createProject({ title: 'Démo — déformation d’image', width: 1500, height: 560, background: '#1d1f24' });
  const asset = { id: 'perso', type: 'image' as const, name: 'perso', src: 'assets/perso.png', width: 512, height: 512 };
  project.assets.push(asset);
  const place = (layer: Layer, x: number, name: string): Layer => ({ ...layer, name, props: { ...layer.props, x, y: 40, width: 440, height: 440 } });
  const timing = { start: 0, end: 10_000 };

  const reference = place(createLayerForAsset(asset, project.stage, timing), 40, 'Référence');

  // Mode direct : la rangée du haut du maillage est tirée vers la droite, le coin bas-gauche vers l'extérieur.
  let direct = place(createLayerForAsset(asset, project.stage, timing), 530, 'Direct');
  direct = setMeshDensity(enableDeform(direct, 1), 8, 8);
  direct = offsetVertices(direct, undefined, [0, 1, 2, 3, 4, 5, 6, 7, 8], 0.15, 0);
  direct = offsetVertices(direct, direct.deform!.offsets, [72], -0.12, 0.08);

  // Mode souple : un renflement au centre, une « pincée » en haut à droite.
  let soft = place(createLayerForAsset(asset, project.stage, timing), 1020, 'Souple');
  soft = setMeshDensity(enableDeform(soft, 1), 24, 24);
  const a = addSoftDeformer(soft, 0.5, 0.55, 0.35);
  soft = updateSoftDeformer(a.layer, a.id!, { dx: 0, dy: 0.18 });
  const b = addSoftDeformer(soft, 0.75, 0.25, 0.2);
  soft = updateSoftDeformer(b.layer, b.id!, { dx: 0.1, dy: -0.12 });

  project.sequences[0]!.layers.push(reference, direct, soft);
  return withFormatVersion(project);
}
