#!/usr/bin/env node
/**
 * Parcours de bout en bout de l'outil de déformation dans l'éditeur RÉEL (voir `e2e-session.mjs`) :
 *   Test A — importer une illustration, créer le maillage, déplacer des points, sauvegarder ;
 *   Test F — fermer, rouvrir le projet et retrouver la déformation intacte.
 *
 * Prérequis : `npm run build`. Usage : npm run e2e:warp [-- --out=<dossier des captures>] [-- --headed]
 */
import { sleep, startE2E } from './e2e-session.mjs';

const e2e = await startE2E('warp', { title: 'E2E déformation' });
const { LAYER, check, readSaved } = e2e;
try {
  let chrome = await e2e.launch();
  // ─── Test A : maillage, points du maillage, points souples, sauvegarde ─────────────────────────
  await e2e.openProject();
  const center = await e2e.layerPoint(0.5, 0.5);
  await chrome.click(center.x, center.y); // sélection du calque (vrai clic)
  check('bouton « Déformer » cliqué', await e2e.clickText('.canvas__toolbar button', 'Déformer'));
  const vertices = await e2e.waitFor(`document.querySelectorAll('.warp-overlay__vertex').length`, 'maillage affiché');
  check('maillage créé et affiché', vertices === 121, `${vertices} sommets (grille 10×10 attendue : 121)`);
  check('rendu par canevas déformable sur la scène', await chrome.evaluate(`!!document.querySelector('.canvas__host .tm-deform-canvas')`));

  // Glisser le sommet central (5,5) de 60 px de scène vers la droite.
  const v55to = await e2e.stagePoint(LAYER.x + LAYER.width / 2 + 60, LAYER.y + LAYER.height / 2);
  await chrome.drag(center, v55to);
  await sleep(1500); // sauvegarde automatique (700 ms après la dernière modification)
  let saved = await readSaved();
  let deform = saved.sequences[0].layers[0].deform;
  const centerIndex = (5 * 11 + 5) * 2;
  check('fichier projet passé en version 2', saved.version === 2, `version ${saved.version}`);
  check('déplacement du sommet central enregistré', Math.abs((deform?.offsets?.[centerIndex] ?? 0) - 60 / 500) < 0.01, `dx = ${deform?.offsets?.[centerIndex]}`);
  await e2e.shot('e2e-1-direct.png');

  // Points souples : sélection du mode, puis vrai glisser sur l'image.
  await e2e.selectValue('select[aria-label="Mode de déformation"]', 'soft');
  await chrome.drag(await e2e.layerPoint(0.5, 0.3), await e2e.stagePoint(LAYER.x + LAYER.width * 0.5, LAYER.y + LAYER.height * 0.3 - 70));
  await sleep(1500);
  saved = await readSaved();
  deform = saved.sequences[0].layers[0].deform;
  const soft = deform?.deformers?.[0];
  check('point souple posé et tiré', deform?.deformers?.length === 1 && Math.abs(soft.dy + 70 / 500) < 0.01, JSON.stringify(soft));
  await e2e.shot('e2e-2-souple.png');

  // Suppr pendant l'édition : retire le point sélectionné, ne supprime PAS le calque.
  await chrome.key('Delete');
  await sleep(1500);
  saved = await readSaved();
  check('Suppr retire le point souple, le calque reste', saved.sequences[0].layers.length === 1 && saved.sequences[0].layers[0].deform.deformers.length === 0);
  await e2e.undo();
  await sleep(1500);
  saved = await readSaved();
  check('Annuler rétablit le point souple', saved.sequences[0].layers[0].deform.deformers.length === 1);
  await chrome.key('Escape');
  await chrome.key('Escape');
  check('Échap ×2 : outil quitté', await chrome.evaluate(`!document.querySelector('.warp-overlay')`));

  // ─── Test F : fermer, rouvrir, retrouver la déformation ───────────────────────────────────────
  const before = JSON.stringify(saved.sequences[0].layers[0].deform);
  chrome = await e2e.launch();
  await e2e.openProject();
  check('image déformée rendue à la réouverture', await e2e.waitFor(`!!document.querySelector('.canvas__host .tm-deform-canvas')`, 'canevas déformé'));
  const after = JSON.stringify((await readSaved()).sequences[0].layers[0].deform);
  check('déformation intacte après réouverture', before === after);
  await chrome.click(center.x, center.y);
  await e2e.clickText('.canvas__toolbar button', 'Déformer');
  await e2e.waitFor(`!!document.querySelector('.warp-overlay')`, 'outil réactivé');
  await e2e.shot('e2e-3-reouvert.png');
} catch (error) {
  e2e.fail(error);
} finally {
  await e2e.finish();
}
