#!/usr/bin/env node
/**
 * Parcours de bout en bout de l'animation des déformations dans l'éditeur RÉEL (voir `e2e-session.mjs`) :
 *   Test C — créer plusieurs images clés sur un os, régler une courbe de Bézier, lancer la lecture et
 *            vérifier une interpolation fluide (positions intermédiaires, une image différente à chaque
 *            rafraîchissement) ; créer un clip (boucle de fond) ;
 *   Test F — fermer, rouvrir le projet et retrouver clés, courbes et clips intacts.
 *
 * Prérequis : `npm run build`. Usage : npm run e2e:anim [-- --out=<dossier des captures>] [-- --headed]
 */
import { sleep, startE2E } from './e2e-session.mjs';

const e2e = await startE2E('anim', { title: 'E2E animation' });
const { check, readSaved } = e2e;
const SAVE_DELAY = 1500;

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
const difference = (a, b) => {
  if (!a || !b) return Number.NaN;
  if (a.size !== b.size) return Number.POSITIVE_INFINITY;
  let sum = 0;
  for (let i = 0; i < a.px.length; i++) sum += Math.abs(a.px[i] - b.px[i]);
  return sum / a.px.length;
};
const fmt = (d) => (Number.isFinite(d) ? d.toFixed(1) : String(d));
const deformOf = (saved) => saved.sequences[0].layers[0].deform;

/** Vrai clic sur la graduation « Ns » de la règle de la timeline : la tête de lecture va à N secondes. */
async function seekTick(label) {
  const p = JSON.parse(
    // Abscisse exacte de la graduation (`left` = position de l'instant sur la piste), pas le bord de son libellé.
    await e2e.chrome.evaluate(`(() => { const t = [...document.querySelectorAll('.tl-tick')].find((el) => el.textContent.trim() === ${JSON.stringify(label)}); const track = t.closest('.tl-ruler__track').getBoundingClientRect(); return JSON.stringify({ x: track.left + parseFloat(t.style.left), y: track.top + track.height / 2 }); })()`),
  );
  await e2e.chrome.click(p.x, p.y);
  await sleep(200);
}
/** Choisit une valeur dans la liste qui suit l'étiquette `label` (champ de l'inspecteur). */
const selectByLabel = (label, value) =>
  e2e.chrome.evaluate(`(() => { const f = [...document.querySelectorAll('.inspector label, .inspector .field')].find((el) => el.textContent.trim().startsWith(${JSON.stringify(label)})); const s = f && (f.querySelector('select') || f.parentElement.querySelector('select')); if (!s) return false; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, ${JSON.stringify(value)}); s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
const clickSelector = (selector) => e2e.chrome.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.click(); return true; })()`);

try {
  let chrome = await e2e.launch();
  await e2e.openProject();
  const center = await e2e.layerPoint(0.5, 0.5);
  await chrome.click(center.x, center.y);

  // Squelette : torse puis bras accroché à l'épaule ; le bras reste sélectionné.
  check('outil Squelette', await e2e.clickText('.canvas__toolbar button', 'Squelette'));
  await e2e.waitFor(`!!document.querySelector('.rig-overlay')`, 'outil Squelette');
  await chrome.drag(await e2e.layerPoint(0.5, 0.2), await e2e.layerPoint(0.5, 0.55));
  await sleep(200);
  await chrome.drag(await e2e.layerPoint(0.5, 0.55), await e2e.layerPoint(0.85, 0.55));
  await sleep(200);
  await e2e.selectValue('select[aria-label="Mode du squelette"]', 'pose');
  await sleep(300);

  // ─── Test C : plusieurs images clés ──────────────────────────────────────────────────────────
  check('◇ Rotation : clé à 0 s', await clickSelector('button[aria-label="Ajouter une clé : Rotation"]'));
  await sleep(200);
  const restSample = await sample();
  await seekTick('2s');
  const tip = await e2e.layerPoint(0.85, 0.55);
  const up = (deg) => e2e.layerPoint(0.5 + 0.35 * Math.cos((deg * Math.PI) / 180), 0.55 + 0.35 * Math.sin((deg * Math.PI) / 180));
  await chrome.drag(tip, await up(-60), 16); // bras levé de 60° à 2 s : clé créée automatiquement (canal animé)
  await seekTick('4s');
  await chrome.drag(await up(-60), await up(20), 16); // puis abaissé à +20° à 4 s
  await sleep(SAVE_DELAY);
  let saved = await readSaved();
  const arm = deformOf(saved).skeleton.bones[1];
  const channel = `bone:${arm.id}:rotation`;
  const keys = deformOf(saved).tracks?.[channel] ?? [];
  check(
    'trois images clés sur la rotation du bras (0 s, 2 s, 4 s)',
    keys.length === 3 && Math.abs(keys[1].t - 2000) <= 5 && Math.abs(keys[2].t - 4000) <= 5 && Math.abs(keys[1].v + 60) < 2 && Math.abs(keys[2].v - 20) < 2,
    JSON.stringify(keys.map((k) => [k.t, k.v, k.ease])),
  );
  check('la pose de base n’a pas bougé', !deformOf(saved).skeleton.pose);
  check('les clés apparaissent sur la timeline (losanges du calque)', (await chrome.evaluate(`document.querySelectorAll('.tl-key').length`)) === 3);

  // Courbe de Bézier sur la première clé : sélection du losange de la timeline, puis réglage dans l'inspecteur.
  check('losange de la clé à 0 s sélectionné', await chrome.evaluate(`(() => { const k = document.querySelector('.tl-key'); if (!k) return false; const r = k.getBoundingClientRect(); return JSON.stringify({ x: r.left + r.width / 2, y: r.top + r.height / 2 }); })()`).then(async (p) => {
    if (!p) return false;
    const { x, y } = JSON.parse(p);
    await chrome.click(x, y);
    await sleep(300);
    return true;
  }));
  check('courbe « Bézier » choisie', await selectByLabel('Courbe vers la clé suivante', 'bezier'));
  await sleep(300);
  check('courbe de départ « Dépassement »', await selectByLabel('Courbe de départ', 'Dépassement'));
  await sleep(SAVE_DELAY);
  saved = await readSaved();
  const first = deformOf(saved).tracks[channel][0];
  check('courbe de Bézier enregistrée sur la clé', first.ease === 'bezier' && JSON.stringify(first.bezier) === JSON.stringify([0.34, 1.56, 0.64, 1]), JSON.stringify(first));
  await e2e.shot('e2e-anim-1-cles.png');

  // Positions intermédiaires : à 1 s, l'image n'est ni celle de 0 s ni celle de 2 s.
  await seekTick('0s');
  const s0 = await sample();
  await seekTick('1s');
  const s1 = await sample();
  await seekTick('2s');
  const s2 = await sample();
  check('à 0 s, l’image est au repos', difference(s0, restSample) < 3, `écart ${fmt(difference(s0, restSample))}`);
  check('à 1 s, une pose intermédiaire', difference(s1, s0) > 3 && difference(s1, s2) > 3, `écart avec 0 s : ${fmt(difference(s1, s0))}, avec 2 s : ${fmt(difference(s1, s2))}`);

  // Lecture : une image différente à (presque) chaque rafraîchissement pendant le mouvement.
  await seekTick('0s');
  const fluidity = JSON.parse(
    await chrome.evaluate(`new Promise((resolve) => {
      document.querySelector('.play-button').click();
      const c = () => document.querySelector('.canvas__host .tm-deform-canvas');
      const print = () => { const el = c(); if (!el) return ''; const d = el.getContext('2d').getImageData(0, 0, el.width, el.height).data; let h = 0; for (let i = 0; i < d.length; i += 4003) h = (h * 31 + d[i]) | 0; return el.width + 'x' + el.height + ':' + h; };
      const frames = []; const t0 = performance.now();
      const step = (now) => { frames.push({ t: now - t0, p: print() }); if (now - t0 < 1800) requestAnimationFrame(step); else { document.querySelector('.play-button').click(); resolve(JSON.stringify(frames)); } };
      requestAnimationFrame(step);
    })`),
  );
  const moving = fluidity.filter((f) => f.t > 300 && f.t < 1700); // hors démarrage et ralentissement près de la clé
  const changes = moving.filter((f, i) => i > 0 && f.p !== moving[i - 1].p).length;
  const fps = (moving.length - 1) / ((moving.at(-1).t - moving[0].t) / 1000);
  check('lecture fluide : l’image change à presque chaque rafraîchissement', changes >= 0.8 * (moving.length - 1), `${changes} changements sur ${moving.length - 1} images, ${fps.toFixed(0)} i/s (Chrome sans écran)`);
  await e2e.shot('e2e-anim-2-lecture.png');

  // ─── Clip : boucle de fond « Respiration » ───────────────────────────────────────────────────
  check('＋ Nouveau clip', await e2e.clickText('.inspector button', 'Nouveau clip'));
  await sleep(300);
  check('◇ Rotation dans le clip, à 0 s du clip', await clickSelector('button[aria-label="Ajouter une clé : Rotation"]'));
  await chrome.evaluate(`(() => { const r = document.querySelector('input[aria-label="Temps du clip"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(r, '1000'); r.dispatchEvent(new Event('input', { bubbles: true })); r.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await sleep(300);
  const armTipNow = JSON.parse(await chrome.evaluate(`(() => { const g = [...document.querySelectorAll('.rig-overlay__bone')].at(-1); const r = g.querySelector('.rig-overlay__tip').getBoundingClientRect(); return JSON.stringify({ x: r.left + r.width / 2, y: r.top + r.height / 2 }); })()`));
  await chrome.drag(armTipNow, { x: armTipNow.x, y: armTipNow.y - 40 }, 10);
  await chrome.evaluate(`(() => { const l = [...document.querySelectorAll('.inspector label.checkbox')].find((el) => el.textContent.includes('Clip de fond')); l.querySelector('input').click(); })()`);
  await sleep(SAVE_DELAY);
  saved = await readSaved();
  const clip = deformOf(saved).clips?.[0];
  const clipKeys = clip?.tracks?.[channel] ?? [];
  check('clip créé, deux clés dans le clip, clip de fond', clipKeys.length === 2 && Math.abs(clipKeys[1].t - 1000) < 20 && deformOf(saved).autoplayClipId === clip.id, JSON.stringify({ keys: clipKeys.map((k) => [k.t, k.v]), autoplay: deformOf(saved).autoplayClipId === clip?.id }));
  check('la timeline est intacte (3 clés)', deformOf(saved).tracks[channel].length === 3);
  await e2e.shot('e2e-anim-3-clip.png');
  check('Terminer l’édition du clip', await e2e.clickText('.inspector button', 'Terminer l’édition'));

  // ─── Test F ──────────────────────────────────────────────────────────────────────────────────
  const before = JSON.stringify(deformOf(saved));
  chrome = await e2e.launch();
  await e2e.openProject();
  await e2e.waitFor(`!!document.querySelector('.canvas__host .tm-deform-canvas')`, 'canevas déformé');
  await sleep(500);
  check('animation intacte après réouverture (clés, courbe, clip)', JSON.stringify(deformOf(await readSaved())) === before);
  check('les clés sont sur la timeline à la réouverture', (await chrome.evaluate(`document.querySelectorAll('.tl-key').length`)) === 3);
  await seekTick('1s');
  check('pose intermédiaire rendue à 1 s après réouverture', difference(await sample(), s1) < 3);
  await e2e.shot('e2e-anim-4-reouvert.png');
} catch (error) {
  e2e.fail(error);
} finally {
  await e2e.finish();
}
