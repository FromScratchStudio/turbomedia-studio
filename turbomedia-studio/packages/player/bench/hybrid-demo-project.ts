/**
 * Projet de démonstration de l'étape 5 (Test D, hybride), construit avec l'API réelle du cœur :
 *  - à gauche, une IMAGE UNIQUE riggée : un point souple anime le visage (warp) pendant que l'os de la
 *    tête tourne et que le bras se lève — l'expression suit la tête ;
 *  - à droite, un personnage en PIÈCES DÉTACHÉES (un calque par partie : torse, tête, bras, avant-bras)
 *    dans un groupe riggé : le torse (image) se plie entre deux os, une cible IK animée lève la main
 *    (bras et avant-bras orientés ensemble, coude contraint), et la tête porte sa propre déformation
 *    animée (warp) qu'elle emporte en tournant.
 */
import {
  addBone,
  addIkChain,
  addSoftDeformer,
  boneChannel,
  createLayerForAsset,
  createProject,
  enableDeform,
  enableGroupRig,
  groupLayers,
  ikChannel,
  setBoneLimits,
  setDeformValues,
  setKeyframesEaseAt,
  setLayerBinding,
  setMeshDensity,
  softChannel,
  toggleDeformKeyframe,
  updateIkChain,
  updateGroup,
  withFormatVersion,
  type Group,
  type Layer,
  type Project,
} from '@turbomedia/core';
import { rig } from './rig-demo-project';

/** Images des pièces détachées (taille en px) — générées par `demo.mjs`. */
export const HYBRID_PARTS = {
  torse: { width: 120, height: 260 },
  tete: { width: 124, height: 124 },
  bras: { width: 112, height: 40 },
  avantbras: { width: 112, height: 36 },
} as const;

/** Clés successives d'un canal (0 → `at` ms), courbe de Bézier « douce » au départ de chaque clé. */
function keyframes<T extends Layer | Group>(target: T, channel: string, keys: [number, number][]): T {
  let next = toggleDeformKeyframe(target, channel, keys[0]![0]);
  for (const [t, v] of keys) next = setDeformValues(next, { [channel]: v }, t);
  for (const [t] of keys) next = setKeyframesEaseAt(next, t, 'bezier', [0.37, 0, 0.63, 1]);
  return next;
}

export function buildHybridDemoProject(): Project {
  const project = createProject({ title: 'Démo — hybride (warp + squelette)', width: 1500, height: 560, background: '#1d1f24' });
  const timing = { start: 0, end: 4000 };

  // ─── Image unique : visage déformé + tête et bras articulés ─────────────────────────────────────
  const pantin = { id: 'pantin', type: 'image' as const, name: 'pantin', src: 'assets/pantin.png', width: 512, height: 512 };
  project.assets.push(pantin);
  let single = createLayerForAsset(pantin, project.stage, timing);
  single = { ...single, name: 'Image unique', props: { ...single.props, x: 120, y: 60, width: 440, height: 440 } };
  const r = rig(single);
  single = r.layer;
  const cheek = addSoftDeformer(single, 0.5, 0.14, 0.09); // visage : sous la tête
  single = cheek.layer;
  single = keyframes(single, softChannel(cheek.id!, 'dy'), [[0, 0], [1500, 0.035], [3000, -0.01]]);
  single = keyframes(single, softChannel(cheek.id!, 'dx'), [[0, 0], [1500, 0.03], [3000, 0]]);
  single = keyframes(single, boneChannel(r.ids.head, 'rotation'), [[0, 0], [1500, 18], [3000, -10]]);
  single = keyframes(single, boneChannel(r.ids.arm, 'rotation'), [[0, 0], [1500, -60], [3000, -25]]);

  // ─── Pièces détachées dans un groupe riggé ─────────────────────────────────────────────────────
  const part = (id: keyof typeof HYBRID_PARTS, x: number, y: number, name: string): Layer => {
    const size = HYBRID_PARTS[id];
    const asset = { id, type: 'image' as const, name, src: `assets/${id}.png`, width: size.width, height: size.height };
    project.assets.push(asset);
    const layer = createLayerForAsset(asset, project.stage, timing);
    return { ...layer, name, props: { ...layer.props, x, y, width: size.width, height: size.height } };
  };
  const torso = setMeshDensity(enableDeform(part('torse', 850, 150, 'Torse'), 120 / 260), 6, 12);
  let head = part('tete', 848, 40, 'Tête');
  const upper = part('bras', 960, 172, 'Bras');
  const lower = part('avantbras', 1068, 174, 'Avant-bras');
  // La tête porte sa propre déformation animée (warp) : une « bouche » qui s'étire.
  head = setMeshDensity(enableDeform(head, 1), 10, 10);
  const mouth = addSoftDeformer(head, 0.5, 0.7, 0.3);
  head = keyframes(mouth.layer, softChannel(mouth.id!, 'dy'), [[0, 0], [1500, 0.09], [3000, 0.02]]);

  let sequence = { ...project.sequences[0]!, duration: 4000, layers: [torso, upper, lower, head] };
  const grouped = groupLayers(sequence, sequence.layers.map((l) => l.id), 'Personnage');
  sequence = grouped.sequence;
  let group = enableGroupRig(grouped.group!);
  const hips = addBone(group, { x: 910, y: 410 }, { x: 910, y: 280 }, undefined, 'Bassin');
  const chest = addBone(hips.layer, { x: 910, y: 280 }, { x: 910, y: 172 }, hips.id, 'Poitrine');
  const neck = addBone(chest.layer, { x: 910, y: 172 }, { x: 910, y: 60 }, chest.id, 'Tête');
  const arm = addBone(neck.layer, { x: 966, y: 192 }, { x: 1072, y: 192 }, chest.id, 'Bras');
  const fore = addBone(arm.layer, { x: 1072, y: 192 }, { x: 1176, y: 192 }, arm.id, 'Avant-bras');
  group = setBoneLimits(fore.layer, fore.id!, -150, 0); // le coude ne plie que d'un côté
  const ik = addIkChain(group, fore.id!, 'Main');
  group = updateIkChain(ik.layer, ik.id!, { bend: -1 }); // le coude plie dans le sens autorisé par sa contrainte
  group = keyframes(group, ikChannel(ik.id!, 'x'), [[0, 1176], [1500, 1085], [3000, 1140]]);
  group = keyframes(group, ikChannel(ik.id!, 'y'), [[0, 192], [1500, 65], [3000, 120]]);
  group = keyframes(group, boneChannel(chest.id!, 'rotation'), [[0, 0], [1500, -10], [3000, 4]]);
  group = keyframes(group, boneChannel(neck.id!, 'rotation'), [[0, 0], [1500, 14], [3000, -8]]);
  sequence = updateGroup(sequence, group.id, () => group);
  const bind: Record<string, string[]> = { [torso.id]: [hips.id!, chest.id!], [upper.id]: [arm.id!], [lower.id]: [fore.id!], [head.id]: [neck.id!] };
  sequence = { ...sequence, layers: sequence.layers.map((l) => setLayerBinding(l, bind[l.id] ?? [])) };

  sequence = { ...sequence, layers: [single, ...sequence.layers] };
  project.sequences[0] = sequence;
  return withFormatVersion(project);
}
