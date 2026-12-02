#!/usr/bin/env node
/**
 * Banc du squelette (CPU, sans rendu) : coût par image de l'évaluation d'une image riggée animée
 * (warp + skinning, `evaluateDeform`) selon le nombre de sommets et d'os, et coût du calcul des poids
 * automatiques (fait une fois après chaque retouche du squelette, puis mémorisé). Le rendu des
 * triangles, lui, ne dépend pas du squelette : il est mesuré par `npm run bench:deform`.
 *
 * Usage : npm run bench:skinning
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const work = await mkdtemp(join(tmpdir(), 'tm-skin-bench-'));
const bundle = await build({ stdin: { contents: `export * from '@turbomedia/core';`, resolveDir: root, loader: 'ts' }, bundle: true, format: 'esm', platform: 'node', write: false });
await writeFile(join(work, 'core.mjs'), bundle.outputFiles[0].text);
const core = await import(pathToFileURL(join(work, 'core.mjs')).href);
await rm(work, { recursive: true, force: true });

/** Chaîne d'os en zigzag couvrant l'image (pire cas réaliste : chaque os a des voisins proches). */
function riggedLayer(divisions, boneCount, painted) {
  const project = core.createProject({ title: 'bench' });
  const asset = { id: 'a', type: 'image', name: 'a', src: 'a.png', width: 512, height: 512 };
  let layer = core.setMeshDensity(core.enableRig(core.createLayerForAsset(asset, project.stage, { start: 0, end: 1000 }), 1), divisions, divisions);
  let parent;
  for (let i = 0; i < boneCount; i++) {
    const t = i / boneCount;
    const head = { x: 0.1 + 0.8 * t, y: 0.2 + 0.6 * ((i % 4) / 4) };
    const tail = { x: head.x + 0.8 / boneCount, y: head.y + 0.1 };
    const added = core.addBone(layer, head, tail, parent);
    layer = added.layer;
    parent = added.id;
  }
  if (painted) layer = core.paintBoneWeights(layer, layer.deform.skeleton.bones[0].id, [[0, 0.5]], 'add'); // fige les poids automatiques en poids peints
  return layer;
}

const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

function measure(divisions, boneCount, painted) {
  const layer = riggedLayer(divisions, boneCount, painted);
  const deform = layer.deform;
  const geometry = core.buildMeshGeometry(deform.mesh);
  const ids = deform.skeleton.bones.map((b) => b.id);
  // Poids automatiques : calcul complet, comme après une retouche du squelette (cache vide : nouveau tableau d'os à chaque fois).
  // Minimum de 15 calculs après 3 d'échauffement : un calcul isolé mesurerait surtout la compilation à la volée,
  // et le minimum est le moins sensible à la charge du poste (autres applications, bridage thermique).
  const autoSamples = [];
  let t0;
  for (let i = 0; i < 18; i++) {
    const freshBones = deform.skeleton.bones.map((b) => ({ ...b }));
    t0 = performance.now();
    core.effectiveSkinWeights({ ...deform.skeleton, bones: freshBones, skin: undefined }, geometry);
    if (i >= 3) autoSamples.push(performance.now() - t0);
  }
  const autoMs = Math.min(...autoSamples);
  // Animation : une pose différente à chaque image (tous les os tournent), 200 images après 20 de chauffe.
  const out = new Float32Array(geometry.uvs.length);
  const samples = [];
  for (let frame = 0; frame < 220; frame++) {
    const pose = Object.fromEntries(ids.map((id, i) => [id, { rotation: 20 * Math.sin(frame / 10 + i) }]));
    const posed = { ...deform, skeleton: { ...deform.skeleton, pose } };
    t0 = performance.now();
    core.evaluateDeform(posed, geometry, 1, out);
    if (frame >= 20) samples.push(performance.now() - t0);
  }
  return { vertices: geometry.vertexCount, bones: boneCount, frameMs: median(samples), p95: [...samples].sort((a, b) => a - b)[Math.floor(samples.length * 0.95)], autoMs };
}

console.log(`Node ${process.version} — image animée : médiane (p95) sur 200 images ; poids automatiques : minimum de 15 calculs complets\n`);
console.log('| Maillage | Sommets | Os | Calcul des poids automatiques | Image animée (poids automatiques) | Image animée (poids peints) |');
console.log('| --- | --- | --- | --- | --- | --- |');
for (const divisions of [10, 24, 48]) {
  for (const bones of [2, 8, 20, 50]) {
    const auto = measure(divisions, bones, false);
    const painted = measure(divisions, bones, true);
    const f = (r) => `${r.frameMs.toFixed(3)} ms (${r.p95.toFixed(3)})`;
    console.log(`| ${divisions} × ${divisions} | ${auto.vertices} | ${bones} | ${auto.autoMs.toFixed(2)} ms | ${f(auto)} | ${f(painted)} |`);
  }
}

// ─── Étape 5 : cinématique inverse et squelette de groupe (cas multicouche) ──────────────────────
/** Personnage en pièces détachées : `parts` calques rattachés chacun à un os, deux chaînes IK animées. */
function groupPuppet(parts) {
  const project = core.createProject({ title: 'bench', width: 1920, height: 1080 });
  const asset = { id: 'a', type: 'image', name: 'a', src: 'a.png', width: 100, height: 100 };
  project.assets.push(asset);
  const layers = Array.from({ length: parts }, (_, i) => {
    const l = core.createLayerForAsset(asset, project.stage, { start: 0, end: 1000 });
    return { ...l, props: { ...l.props, x: 100 + i * 30, y: 100, width: 100, height: 100 } };
  });
  let sequence = { ...project.sequences[0], layers };
  const grouped = core.groupLayers(sequence, layers.map((l) => l.id));
  let group = core.enableGroupRig(grouped.group);
  let parent;
  const ids = [];
  for (let i = 0; i < parts; i++) {
    const r = core.addBone(group, { x: 100 + i * 30, y: 300 }, { x: 130 + i * 30, y: 300 }, parent);
    group = r.layer;
    parent = r.id;
    ids.push(r.id);
  }
  const ikA = core.addIkChain(group, ids[2]);
  const ikB = core.addIkChain(ikA.layer, ids[parts - 1]);
  group = ikB.layer;
  sequence = core.updateGroup(grouped.sequence, group.id, () => group);
  sequence = { ...sequence, layers: sequence.layers.map((l, i) => core.setLayerBinding(l, [ids[i]])) };
  return { sequence, group, chains: [ikA.id, ikB.id] };
}

console.log('\n| Calques (pièces) | Os | Chaînes IK | Image animée : pose + IK + état de chaque calque |');
console.log('| --- | --- | --- | --- |');
for (const parts of [4, 10, 30]) {
  const { sequence, group, chains } = groupPuppet(parts);
  const samples = [];
  for (let frame = 0; frame < 220; frame++) {
    const g = chains.reduce((acc, id, k) => core.updateIkChain(acc, id, { x: 150 + 40 * Math.sin(frame / 9 + k), y: 260 + 30 * Math.cos(frame / 7) }), group);
    const seq = core.updateGroup(sequence, g.id, () => g);
    const t0 = performance.now();
    for (const layer of seq.layers) core.computeLayerStateInSequence(seq, layer, frame);
    if (frame >= 20) samples.push(performance.now() - t0);
  }
  console.log(`| ${parts} | ${parts} | 2 | ${median(samples).toFixed(3)} ms (${[...samples].sort((a, b) => a - b)[Math.floor(samples.length * 0.95)].toFixed(3)}) |`);
}
