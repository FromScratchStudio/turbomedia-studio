#!/usr/bin/env node
/**
 * Parcours de bout en bout du cas multicouche et hybride dans l'éditeur RÉEL (voir `e2e-session.mjs`) :
 *   B (multicouche) — deux calques existants groupés à la souris et au clavier, squelette tracé sur le
 *                     groupe, calque rattaché à son os depuis l'inspecteur, membre posé ;
 *   Test D          — le calque rattaché porte une déformation (point souple) : elle le suit quand l'os
 *                     tourne ; une cible IK ajoutée puis déplacée oriente la chaîne ;
 *   Test F          — fermer, rouvrir : squelette du groupe, rattachement, déformation et pose intacts.
 *
 * Prérequis : `npm run build`. Usage : npm run e2e:hybrid [-- --out=<dossier des captures>] [-- --headed]
 */
import { MOD, sleep, startE2E } from './e2e-session.mjs';

const e2e = await startE2E('hybrid', {
  title: 'E2E hybride',
  parts: [
    { name: 'torse', x: 500, y: 150, width: 200, height: 400 },
    { name: 'bras', x: 700, y: 200, width: 260, height: 80 },
  ],
});
const { check, readSaved } = e2e;
const SAVE_DELAY = 1500;
const seq = (saved) => saved.sequences[0];
const byName = (saved, name) => seq(saved).layers.find((l) => l.name === name);

/** Vrai clic sur le libellé d'une ligne de la timeline (calque ou groupe), avec modificateurs éventuels. */
async function clickTimelineLabel(text, modifiers = 0) {
  // Nom affiché de la ligne (`.tl-name` : « torse » pour un calque, « Groupe (2) » pour un groupe), clic au centre du nom.
  const p = await e2e.chrome.evaluate(`(() => { const el = [...document.querySelectorAll('.tl-label .tl-name')].find((x) => { const t = x.textContent.trim(); return t === ${JSON.stringify(text)} || t.startsWith(${JSON.stringify(text + ' (')}); }); if (!el) return null; const r = el.getBoundingClientRect(); return JSON.stringify({ x: r.left + Math.min(20, r.width / 2), y: r.top + r.height / 2 }); })()`);
  if (!p) return false;
  const { x, y } = JSON.parse(p);
  await e2e.chrome.mouse('mousePressed', x, y, modifiers);
  await e2e.chrome.mouse('mouseReleased', x, y, modifiers);
  await sleep(250);
  return true;
}
/** Rotation CSS affichée d'un calque sur la scène de l'éditeur. */
const shownRotation = (id) =>
  e2e.chrome.evaluate(`(() => { const el = document.querySelector('.canvas__host [data-layer-id="${id}"]'); const m = el && /rotate[(]([-0-9.e]+)deg[)]/.exec(el.style.transform); return m ? +m[1] : null; })()`);

try {
  let chrome = await e2e.launch();
  await e2e.openProject();

  // ─── Grouper deux calques existants (sélection multiple dans la timeline, Ctrl/Cmd+G) ──────────
  check('Maj+clic sur « torse » dans la timeline', await clickTimelineLabel('torse', 8));
  check('Maj+clic sur « bras »', await clickTimelineLabel('bras', 8));
  await chrome.call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'g', code: 'KeyG', modifiers: MOD, windowsVirtualKeyCode: 71 });
  await chrome.call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'g', code: 'KeyG' });
  await sleep(SAVE_DELAY);
  let saved = await readSaved();
  const group = seq(saved).groups[0];
  check('les deux calques sont groupés', seq(saved).groups.length === 1 && seq(saved).layers.every((l) => l.groupId === group?.id));

  // ─── Squelette du groupe : torse, puis bras ────────────────────────────────────────────────────
  check('groupe sélectionné', await clickTimelineLabel(group.name));
  check('outil Squelette sur le groupe', await e2e.clickText('.canvas__toolbar button', 'Squelette'));
  await e2e.waitFor(`!!document.querySelector('.rig-overlay')`, 'outil Squelette');
  await chrome.drag(await e2e.stagePoint(600, 520), await e2e.stagePoint(600, 230));
  await sleep(200);
  await chrome.drag(await e2e.stagePoint(700, 240), await e2e.stagePoint(960, 240));
  await sleep(SAVE_DELAY);
  saved = await readSaved();
  const bones = seq(saved).groups[0].rig?.skeleton.bones ?? [];
  check('deux os tracés dans le repère du groupe (px de scène), le bras enfant du torse', bones.length === 2 && bones[1].parentId === bones[0].id && Math.abs(bones[0].x - 600) < 3 && Math.abs(bones[0].y - 520) < 3, JSON.stringify(bones.map((b) => [b.name, b.x, b.y, b.rotation, b.length])));
  check('fichier en version 2', saved.version === 2);
  await chrome.key('Escape');
  await chrome.key('Escape');

  // ─── Rattacher le calque « bras » à son os (inspecteur du calque) ──────────────────────────────
  check('calque « bras » sélectionné', await clickTimelineLabel('bras'));
  check('« Rattacher à l’os le plus proche »', await e2e.clickText('.inspector button', 'os le plus proche'));
  await sleep(SAVE_DELAY);
  saved = await readSaved();
  const armLayer = byName(saved, 'bras');
  check('bras rattaché à l’os du bras', JSON.stringify(armLayer.bind) === JSON.stringify({ bones: [bones[1].id] }), JSON.stringify(armLayer.bind));

  // ─── Test D : une déformation (point souple) sur le calque rattaché ────────────────────────────
  check('outil Déformer sur le bras', await e2e.clickText('.canvas__toolbar button', 'Déformer'));
  await e2e.waitFor(`!!document.querySelector('.warp-overlay')`, 'outil Déformer');
  await e2e.selectValue('select[aria-label="Mode de déformation"]', 'soft');
  await chrome.drag(await e2e.stagePoint(880, 240), await e2e.stagePoint(880, 205));
  await sleep(SAVE_DELAY);
  saved = await readSaved();
  check('point souple posé sur le bras', byName(saved, 'bras').deform?.deformers.length === 1);
  await chrome.key('Escape');
  await chrome.key('Escape');

  // ─── Poser le groupe : le bras pivote autour de l'épaule, sa déformation avec lui ──────────────
  check('groupe sélectionné', await clickTimelineLabel(group.name));
  check('outil Squelette', await e2e.clickText('.canvas__toolbar button', 'Squelette'));
  await e2e.waitFor(`!!document.querySelector('.rig-overlay')`, 'outil Squelette');
  await e2e.selectValue('select[aria-label="Mode du squelette"]', 'pose');
  await sleep(300);
  const angle = (-40 * Math.PI) / 180;
  await chrome.drag(await e2e.stagePoint(960, 240), await e2e.stagePoint(700 + 260 * Math.cos(angle), 240 + 260 * Math.sin(angle)), 16);
  await sleep(SAVE_DELAY);
  saved = await readSaved();
  const rotation = seq(saved).groups[0].rig.skeleton.pose?.[bones[1].id]?.rotation;
  check('rotation de l’os du bras enregistrée dans la pose du groupe', Math.abs((rotation ?? 0) + 40) < 2, `${rotation}°`);
  const shown = await shownRotation(armLayer.id);
  check('le calque du bras suit l’os sur la scène', Math.abs((shown ?? 0) + 40) < 2, `rotation affichée ${shown}°`);
  check('sa déformation est toujours dessinée (canevas du calque)', await chrome.evaluate(`!!document.querySelector('.canvas__host .tm-deform-canvas[data-layer-id="${armLayer.id}"]')`));
  await e2e.shot('e2e-hybrid-1-pose.png');

  // ─── Cible IK sur le bras, déplacée sur la scène ──────────────────────────────────────────────
  check('« Ajouter une cible IK » (os du bras sélectionné)', await e2e.clickText('.inspector button', 'Ajouter une cible IK'));
  await sleep(400);
  const target = await chrome.evaluate(`(() => { const c = document.querySelector('.rig-overlay__ik circle'); if (!c) return null; const r = c.getBoundingClientRect(); return JSON.stringify({ x: r.left + r.width / 2, y: r.top + r.height / 2 }); })()`);
  check('cible ◎ affichée', !!target);
  const { x, y } = JSON.parse(target);
  await chrome.drag({ x, y }, { x: x - 60, y: y + 50 }, 12);
  await sleep(SAVE_DELAY);
  saved = await readSaved();
  const ik = seq(saved).groups[0].rig.skeleton.ik?.[0];
  check('cible IK enregistrée et déplacée', !!ik && ik.boneId === bones[1].id, JSON.stringify(ik));
  const afterIk = await shownRotation(armLayer.id);
  check('la cible réoriente le bras', afterIk !== null && Math.abs(afterIk - (shown ?? 0)) > 3, `${shown}° → ${afterIk}°`);
  await e2e.shot('e2e-hybrid-2-ik.png');
  await chrome.key('Escape');
  await chrome.key('Escape');

  // ─── Test F ──────────────────────────────────────────────────────────────────────────────────
  const before = JSON.stringify({ rig: seq(saved).groups[0].rig, bind: byName(saved, 'bras').bind, deform: byName(saved, 'bras').deform });
  chrome = await e2e.launch();
  await e2e.openProject();
  await sleep(600);
  saved = await readSaved();
  check('squelette du groupe, rattachement, déformation et cible IK intacts', JSON.stringify({ rig: seq(saved).groups[0].rig, bind: byName(saved, 'bras').bind, deform: byName(saved, 'bras').deform }) === before);
  const reopened = await shownRotation(armLayer.id);
  check('le bras est affiché dans la même pose', reopened !== null && Math.abs(reopened - afterIk) < 0.5, `${reopened}°`);
  await e2e.shot('e2e-hybrid-3-reouvert.png');
} catch (error) {
  e2e.fail(error);
} finally {
  await e2e.finish();
}
