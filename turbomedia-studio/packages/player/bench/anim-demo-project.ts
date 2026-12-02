/**
 * Projet de démonstration de l'étape 4 (animation), construit avec l'API réelle du cœur : le pantin
 * riggé lève le bras sur la timeline (images clés, courbe de Bézier à dépassement), puis la séquence
 * s'arrête (point d'arrêt à 2 s) et attend un clic — pendant ce temps, un clip de fond « Respiration »
 * fait osciller la tête et l'avant-bras en boucle (horloge de fond). Un second pantin a un clip « Salut »
 * non bouclé, lancé par programme (`player.playClip`), qui rend ensuite la main à sa boucle de fond.
 */
import {
  addClip,
  addMarker,
  boneChannel,
  createLayerForAsset,
  createProject,
  setAutoplayClip,
  setClipValues,
  setDeformValues,
  setKeyframesEaseAt,
  toggleDeformKeyframe,
  updateClip,
  withFormatVersion,
  type Layer,
  type Project,
} from '@turbomedia/core';
import { rig } from './rig-demo-project';

function breathing(layer: Layer, ids: ReturnType<typeof rig>['ids']): Layer {
  const clip = addClip(layer, 'Respiration');
  let l = updateClip(clip.layer, clip.id!, { duration: 1600, loop: true, blendIn: 300 });
  const head = boneChannel(ids.head, 'rotation');
  const forearm = boneChannel(ids.forearm, 'rotation');
  l = setClipValues(l, clip.id!, { [head]: -6, [forearm]: -35 }, 0);
  l = setClipValues(l, clip.id!, { [head]: 6, [forearm]: -55 }, 800);
  l = setClipValues(l, clip.id!, { [head]: -6, [forearm]: -35 }, 1600);
  return setAutoplayClip(l, clip.id);
}

export function buildAnimDemoProject(): Project {
  const project = createProject({ title: 'Démo — animation', width: 1500, height: 560, background: '#1d1f24' });
  const asset = { id: 'pantin', type: 'image' as const, name: 'pantin', src: 'assets/pantin.png', width: 512, height: 512 };
  project.assets.push(asset);
  const place = (layer: Layer, x: number, name: string): Layer => ({ ...layer, name, props: { ...layer.props, x, y: 40, width: 440, height: 440 } });
  const timing = { start: 0, end: 4000 };

  // Pantin 1 : bras levé sur la timeline (0 → 2 s), puis respiration en boucle de fond.
  const a = rig(place(createLayerForAsset(asset, project.stage, timing), 240, 'Timeline + respiration'));
  const arm = boneChannel(a.ids.arm, 'rotation');
  let first = toggleDeformKeyframe(a.layer, arm, 0);
  first = setDeformValues(first, { [arm]: -70 }, 2000);
  first = setKeyframesEaseAt(first, 0, 'bezier', [0.34, 1.56, 0.64, 1]);
  first = breathing(setDeformValues(first, { [boneChannel(a.ids.forearm, 'rotation')]: -35 }, 0), a.ids);

  // Pantin 2 : immobile sur la timeline ; respiration de fond et clip « Salut » (non bouclé) à lancer.
  const b = rig(place(createLayerForAsset(asset, project.stage, timing), 820, 'Clip « Salut »'));
  let second = breathing(b.layer, b.ids);
  const wave = addClip(second, 'Salut');
  second = updateClip(wave.layer, wave.id!, { duration: 1500, loop: false, blendIn: 200 });
  const armB = boneChannel(b.ids.arm, 'rotation');
  const forearmB = boneChannel(b.ids.forearm, 'rotation');
  second = setClipValues(second, wave.id!, { [armB]: -80, [forearmB]: -60 }, 250);
  second = setClipValues(second, wave.id!, { [armB]: -80, [forearmB]: -20 }, 600);
  second = setClipValues(second, wave.id!, { [armB]: -80, [forearmB]: -70 }, 950);
  second = setClipValues(second, wave.id!, { [armB]: -80, [forearmB]: -20 }, 1300);

  const sequence = project.sequences[0]!;
  sequence.duration = 4000;
  sequence.layers.push(first, second);
  project.sequences[0] = addMarker(sequence, 2000).sequence;
  return withFormatVersion(project);
}
