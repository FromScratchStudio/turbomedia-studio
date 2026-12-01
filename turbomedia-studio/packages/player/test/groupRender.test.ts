// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { addLayer, createProject, createTextLayer, groupLayers, setLayerValues, updateGroup, type Group, type Sequence } from '@turbomedia/core';
import { SceneRenderer } from '../src';

const project = createProject({ title: 'Groupes', width: 800, height: 600 });

function setup(groupFn: (g: Group) => Group) {
  let sequence: Sequence = { ...project.sequences[0]!, duration: 4000 };
  const a = setLayerValues(createTextLayer(project.stage, { start: 0, end: 4000 }), { x: 100, y: 100, width: 100, height: 50 }, 0);
  const b = setLayerValues(createTextLayer(project.stage, { start: 0, end: 4000 }), { x: 300, y: 200, width: 100, height: 100 }, 0);
  sequence = addLayer(addLayer(sequence, a), b);
  const { sequence: grouped, group } = groupLayers(sequence, [a.id, b.id]);
  sequence = updateGroup(grouped, group!.id, groupFn);
  const host = document.createElement('div');
  const renderer = new SceneRenderer(host, { mode: 'editor', resolveUrl: () => '' });
  renderer.setScene(project, sequence);
  const el = (id: string) => host.querySelector<HTMLElement>(`[data-layer-id="${id}"].tm-layer`)!;
  return { renderer, elA: el(a.id), elB: el(b.id) };
}

describe('SceneRenderer — calques d’un groupe transformé/animé', () => {
  it('déplacer le groupe déplace chacun de ses membres du même vecteur', () => {
    const { renderer, elA, elB } = setup((g) => setLayerValues(g, { x: 150, y: 130 }, 0));
    renderer.render(0, false);
    expect(elA.style.transform).toContain('translate(150px, 130px)');
    expect(elB.style.transform).toContain('translate(350px, 230px)');
  });

  it('l’opacité du groupe multiplie celle de chaque membre', () => {
    const { renderer, elA, elB } = setup((g) => setLayerValues(g, { opacity: 0.4 }, 0));
    renderer.render(0, false);
    expect([elA.style.opacity, elB.style.opacity]).toEqual(['0.4', '0.4']);
  });

  it('le clignotement du groupe éteint tous ses membres en même temps', () => {
    const { renderer, elA, elB } = setup((g) => setLayerValues(g, { blinkAmount: 1, blinkSpeed: 1000, blinkChaos: 0 }, 0));
    renderer.render(100, false);
    expect([elA.style.opacity, elB.style.opacity]).toEqual(['1', '1']);
    renderer.render(600, false);
    expect([elA.style.opacity, elB.style.opacity]).toEqual(['0', '0']);
  });

  it('le tremblement du groupe le secoue d’un bloc : ses membres bougent mais leur écart reste identique (pas chacun pour son compte)', () => {
    const { renderer, elA, elB } = setup((g) => setLayerValues(g, { shakeIntensity: 30, shakeSpeed: 10 }, 0));
    renderer.render(123, false);
    const parse = (el: HTMLElement) => {
      const [x, y] = el.style.transform.match(/translate\(([-\d.e]+)px, ([-\d.e]+)px\)/)!.slice(1).map(Number);
      const rotation = Number(el.style.transform.match(/rotate\(([-\d.e]+)deg\)/)![1]);
      return { x: x!, y: y!, rotation };
    };
    const a = parse(elA);
    const b = parse(elB);
    // centres (translate = coin haut-gauche avant rotation autour du centre) : a 100×50, b 100×100
    const gap = Math.hypot(b.x + 50 - (a.x + 50), b.y + 50 - (a.y + 25));
    const restGap = Math.hypot(350 - 150, 250 - 125);
    expect(gap).toBeCloseTo(restGap, 6); // corps rigide : écart conservé
    expect(a.rotation).toBeCloseTo(b.rotation, 9); // même pointe de rotation pour les deux
    expect(a.x).not.toBe(100); // il tremble bien
  });

  it('la teinte du groupe s’ajoute à l’étalonnage de chaque membre', () => {
    const { renderer, elA } = setup((g) => setLayerValues(g, { hue: 40 }, 0));
    renderer.render(0, false);
    expect(elA.style.filter).toBe('hue-rotate(40deg)');
  });
});
