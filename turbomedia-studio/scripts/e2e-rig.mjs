#!/usr/bin/env node
/**
 * Parcours de bout en bout de l'outil Squelette dans l'éditeur RÉEL (voir `e2e-session.mjs`) :
 *   Test B — importer une illustration, créer un squelette, attribuer les poids, faire bouger un membre ;
 *   Test F — fermer, rouvrir le projet et retrouver le rig (os, hiérarchie, poids, pose) intact.
 *
 * Prérequis : `npm run build`. Usage : npm run e2e:rig [-- --out=<dossier des captures>] [-- --headed]
 */
import { sleep, startE2E } from './e2e-session.mjs';

const e2e = await startE2E('rig', { title: 'E2E squelette' });
const { check, readSaved } = e2e;
const SAVE_DELAY = 1500; // sauvegarde automatique : 700 ms après la dernière modification

/**
 * Échantillon des pixels du canevas de l'image déformée sur la scène (grille de 24 × 24 points). Pas
 * d'empreinte exacte : Chrome ne redessine pas toujours une image réduite au bit près d'un dessin à
 * l'autre ; on compare donc des échantillons avec une tolérance (voir `difference`).
 */
const CANVAS_SAMPLE = `(() => {
  const c = document.querySelector('.canvas__host .tm-deform-canvas');
  if (!c || c.width < 2) return null;
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  const px = [];
  for (let j = 0; j < 24; j++) for (let i = 0; i < 24; i++) {
    const k = (Math.floor(((j + 0.5) * c.height) / 24) * c.width + Math.floor(((i + 0.5) * c.width) / 24)) * 4;
    px.push(d[k], d[k + 1], d[k + 2], d[k + 3]);
  }
  return JSON.stringify({ size: c.width + 'x' + c.height, px });
})()`;
const sample = async () => JSON.parse((await e2e.chrome.evaluate(CANVAS_SAMPLE)) ?? 'null');
/** Écart moyen (0–255) entre deux échantillons ; infini si le canevas n'a pas la même taille. */
const difference = (a, b) => {
  if (!a || !b || a.size !== b.size) return Number.POSITIVE_INFINITY;
  let sum = 0;
  for (let i = 0; i < a.px.length; i++) sum += Math.abs(a.px[i] - b.px[i]);
  return sum / a.px.length;
};
const SAME = 3; // tolérance d'un redessin identique
const fmt = (d) => (Number.isFinite(d) ? d.toFixed(1) : 'taille différente');
const skeletonOf = (saved) => saved.sequences[0].layers[0].deform?.skeleton;

try {
  let chrome = await e2e.launch();
  // ─── Test B ──────────────────────────────────────────────────────────────────────────────────
  await e2e.openProject();
  const center = await e2e.layerPoint(0.5, 0.5);
  await chrome.click(center.x, center.y); // sélection du calque (vrai clic)
  check('bouton « Squelette » cliqué', await e2e.clickText('.canvas__toolbar button', 'Squelette'));
  await e2e.waitFor(`!!document.querySelector('.rig-overlay')`, 'outil Squelette affiché');
  await sleep(SAVE_DELAY);
  let saved = await readSaved();
  check('squelette ajouté (maillage créé au passage), fichier en version 2', !!skeletonOf(saved) && saved.version === 2, `version ${saved.version}`);

  // Créer : le torse, puis le bras accroché à l'extrémité du torse (épaule).
  await chrome.drag(await e2e.layerPoint(0.5, 0.2), await e2e.layerPoint(0.5, 0.55));
  await sleep(200);
  await chrome.drag(await e2e.layerPoint(0.5, 0.55), await e2e.layerPoint(0.85, 0.55));
  await sleep(SAVE_DELAY);
  saved = await readSaved();
  let s = skeletonOf(saved);
  const [torso, arm] = s?.bones ?? [];
  const restBones = JSON.stringify(s?.bones);
  check('deux os tracés à la souris, le bras enfant du torse', s?.bones.length === 2 && arm?.parentId === torso?.id, JSON.stringify(s?.bones.map((b) => ({ name: b.name, parent: !!b.parentId, x: b.x, y: b.y, rotation: b.rotation, length: b.length }))));
  check('bras articulé au bout du torse (repère du parent : x = longueur du torse, y = 0)', Math.abs(arm.x - torso.length) < 0.01 && Math.abs(arm.y) < 0.01 && Math.abs(arm.length - 0.35) < 0.01);
  await sleep(300);
  const restSample = await sample();
  await e2e.shot('e2e-rig-1-os.png');

  // Poids : choisir le bras (clic sur son extrémité), peindre sous le bras, puis gommer (Alt).
  check('mode « Peindre les poids »', await e2e.selectValue('select[aria-label="Mode du squelette"]', 'weights'));
  await sleep(200);
  const tip = await e2e.layerPoint(0.85, 0.55);
  await chrome.click(tip.x, tip.y);
  await sleep(200);
  const vertex = 8 * 11 + 8; // sommet (0.8, 0.8) de la grille 10 × 10
  const armIndex = 1;
  const armWeight = (skin) => {
    if (!skin) return null;
    let w = 0;
    for (let k = 0; k < 4; k++) if (skin.bones[vertex * 4 + k] === armIndex) w = skin.weights[vertex * 4 + k];
    return w;
  };
  await chrome.drag(await e2e.layerPoint(0.6, 0.8), await e2e.layerPoint(0.95, 0.8), 30);
  await sleep(SAVE_DELAY);
  saved = await readSaved();
  const painted = armWeight(skeletonOf(saved).skin);
  check('poids peints enregistrés, le bras domine la zone peinte', painted !== null && painted > 0.95, `poids du bras au sommet (0.8, 0.8) : ${painted}`);
  await e2e.shot('e2e-rig-2-poids.png');
  await chrome.drag(await e2e.layerPoint(0.6, 0.8), await e2e.layerPoint(0.95, 0.8), 30, 1 /* Alt */);
  await sleep(SAVE_DELAY);
  const erased = armWeight(skeletonOf(await readSaved()).skin);
  check('Alt+glisser diminue l’influence du bras', erased !== null && erased < painted - 0.3, `${painted} → ${erased}`);
  await e2e.undo();
  await sleep(SAVE_DELAY);
  check('Annuler rétablit les poids d’avant le coup de gomme (une seule étape)', armWeight(skeletonOf(await readSaved()).skin) === painted);

  // Poser : faire pivoter le bras de 60° autour de l'épaule.
  check('mode « Poser »', await e2e.selectValue('select[aria-label="Mode du squelette"]', 'pose'));
  await sleep(200);
  const angle = (60 * Math.PI) / 180;
  await chrome.drag(tip, await e2e.layerPoint(0.5 + 0.35 * Math.cos(angle), 0.55 + 0.35 * Math.sin(angle)), 16);
  await sleep(SAVE_DELAY);
  saved = await readSaved();
  s = skeletonOf(saved);
  const rotation = s.pose?.[arm.id]?.rotation;
  check('le membre bouge : rotation du bras enregistrée dans la pose', Math.abs((rotation ?? 0) - 60) < 2, `rotation = ${rotation}°`);
  check('la pose de repos n’a pas changé', JSON.stringify(s.bones) === restBones);
  await sleep(300);
  const posedSample = await sample();
  check('l’image rendue suit le bras', difference(restSample, posedSample) > 10, `écart avec le repos : ${fmt(difference(restSample, posedSample))}`);
  await e2e.shot('e2e-rig-3-pose.png');

  // Modes de repos : l'image est montrée au repos (pose conservée dans le projet).
  await e2e.selectValue('select[aria-label="Mode du squelette"]', 'setup');
  await sleep(400);
  const setupDiff = difference(await sample(), restSample);
  check('en mode « Ajuster le repos », l’image est montrée au repos', setupDiff < SAME, `écart avec le repos : ${fmt(setupDiff)}`);
  await e2e.shot('e2e-rig-3b-repos.png');
  await e2e.selectValue('select[aria-label="Mode du squelette"]', 'pose');
  await sleep(400);

  // Suppr en pose : remet l'os au repos (jamais le calque) ; Annuler.
  await chrome.key('Delete');
  await sleep(SAVE_DELAY);
  saved = await readSaved();
  check('Suppr remet le bras au repos, le calque reste', saved.sequences[0].layers.length === 1 && !skeletonOf(saved).pose);
  await e2e.undo();
  await sleep(SAVE_DELAY);
  saved = await readSaved();
  check('Annuler rétablit la pose', Math.abs((skeletonOf(saved).pose?.[arm.id]?.rotation ?? 0) - rotation) < 1e-6);
  // Activer « Déformer » depuis l'inspecteur ferme l'outil Squelette (outils exclusifs) ; le warp se règle au repos.
  check('bouton « Éditer sur la scène » de la section Déformation cliqué', await e2e.clickText('.inspector button, button', '🕸 Éditer sur la scène'));
  await sleep(400);
  check('outils exclusifs : Déformer remplace Squelette', (await chrome.evaluate(`!!document.querySelector('.warp-overlay') && !document.querySelector('.rig-overlay')`)) === true);
  const warpDiff = difference(await sample(), restSample);
  check('l’outil Déformer montre l’image au repos', warpDiff < SAME, `écart avec le repos : ${fmt(warpDiff)}`);
  await chrome.key('Escape');
  await chrome.key('Escape');
  await sleep(400);
  const closedDiff = difference(await sample(), posedSample);
  check('Échap ×2 : outil quitté, image toujours posée', (await chrome.evaluate(`!document.querySelector('.rig-overlay')`)) && closedDiff < SAME, `écart avec la pose : ${fmt(closedDiff)}`);

  // ─── Test F ──────────────────────────────────────────────────────────────────────────────────
  const before = JSON.stringify(skeletonOf(saved));
  chrome = await e2e.launch();
  await e2e.openProject();
  await e2e.waitFor(`!!document.querySelector('.canvas__host .tm-deform-canvas')`, 'canevas déformé');
  await sleep(500);
  check('rig intact après réouverture (os, hiérarchie, poids, pose)', JSON.stringify(skeletonOf(await readSaved())) === before);
  const reopenedDiff = difference(await sample(), posedSample);
  check('image rendue dans la pose enregistrée', reopenedDiff < SAME, `écart avec la pose d’avant fermeture : ${fmt(reopenedDiff)}`);
  await chrome.click(center.x, center.y);
  await e2e.clickText('.canvas__toolbar button', 'Squelette');
  await e2e.waitFor(`!!document.querySelector('.rig-overlay')`, 'outil réactivé');
  await e2e.selectValue('select[aria-label="Mode du squelette"]', 'pose');
  await sleep(300);
  await e2e.shot('e2e-rig-4-reouvert.png');
} catch (error) {
  e2e.fail(error);
} finally {
  await e2e.finish();
}
