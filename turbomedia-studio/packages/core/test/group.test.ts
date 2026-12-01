import { describe, expect, it } from 'vitest';
import {
  addLayer,
  applyGroupTransitionPreset,
  bakeGroupIntoLayer,
  composeGroupState,
  computeGroupProps,
  computeLayerState,
  computeLayerStateInSequence,
  createProject,
  createTextLayer,
  groupLayers,
  keyframeTimes,
  removeLayerFromGroup,
  setLayerValues,
  shiftGroupInTime,
  stageDeltaToLayerDelta,
  toggleKeyframe,
  ungroupLayers,
  updateGroup,
  type Group,
  type Layer,
  type Sequence,
} from '../src';

const project = createProject({ title: 'Groupes animés', width: 1000, height: 800 });

/** Deux calques : a (100,100 — 100×50) et b (300,200 — 100×100), regroupés. Cadre du groupe : (100,100)–(400,300). */
function grouped(): { sequence: Sequence; group: Group; a: Layer; b: Layer } {
  let sequence = project.sequences[0]!;
  const a = setLayerValues({ ...createTextLayer(project.stage, { start: 0, end: 2000 }), name: 'a' }, { x: 100, y: 100, width: 100, height: 50 }, 0);
  const b = setLayerValues({ ...createTextLayer(project.stage, { start: 0, end: 2000 }), name: 'b' }, { x: 300, y: 200, width: 100, height: 100 }, 0);
  sequence = addLayer(addLayer(sequence, a), b);
  const result = groupLayers(sequence, [a.id, b.id]);
  return { sequence: result.sequence, group: result.group!, a: result.sequence.layers[0]!, b: result.sequence.layers[1]! };
}

const center = (s: { x: number; y: number; width: number; height: number }) => ({ x: s.x + s.width / 2, y: s.y + s.height / 2 });
const withGroup = (sequence: Sequence, groupId: string, fn: (g: Group) => Group) => updateGroup(sequence, groupId, fn);

describe('cadre d’un nouveau groupe', () => {
  it('= boîte englobante de ses membres, au repos (position courante = origine)', () => {
    const { group } = grouped();
    expect({ originX: group.originX, originY: group.originY }).toEqual({ originX: 100, originY: 100 });
    expect({ x: group.props.x, y: group.props.y, width: group.props.width, height: group.props.height }).toEqual({ x: 100, y: 100, width: 300, height: 200 });
  });
});

describe('composeGroupState', () => {
  it('groupe au repos : identité (aucun membre ne bouge)', () => {
    const { sequence, a } = grouped();
    expect(computeLayerStateInSequence(sequence, a, 0)).toEqual(computeLayerState(a, 0));
  });

  it('déplacer le groupe déplace chaque membre du même vecteur', () => {
    const { sequence, group, a, b } = grouped();
    const moved = withGroup(sequence, group.id, (g) => setLayerValues(g, { x: 150, y: 80 }, 0));
    expect(computeLayerStateInSequence(moved, a, 0)).toMatchObject({ x: 150, y: 80 });
    expect(computeLayerStateInSequence(moved, b, 0)).toMatchObject({ x: 350, y: 180 });
  });

  it('rotation du groupe : les membres tournent autour du centre du cadre, leurs distances relatives sont conservées', () => {
    const { sequence, group, a, b } = grouped();
    const rotated = withGroup(sequence, group.id, (g) => setLayerValues(g, { rotation: 90 }, 0));
    const sa = computeLayerStateInSequence(rotated, a, 0);
    const sb = computeLayerStateInSequence(rotated, b, 0);
    // pivot = centre du cadre (250,200) ; centre de a (150,125) → vecteur (−100,−75) → tourné de 90° : (75,−100) → (325,100)
    expect(center(sa).x).toBeCloseTo(325, 6);
    expect(center(sa).y).toBeCloseTo(100, 6);
    expect(sa.rotation).toBe(90);
    const [la, lb] = [center(computeLayerState(a, 0)), center(computeLayerState(b, 0))];
    const before = Math.hypot(lb.x - la.x, lb.y - la.y);
    const after = Math.hypot(center(sb).x - center(sa).x, center(sb).y - center(sa).y);
    expect(after).toBeCloseTo(before, 6);
  });

  it('échelle du groupe : distances entre membres et échelle propre multipliées d’autant', () => {
    const { sequence, group, a, b } = grouped();
    const scaled = withGroup(sequence, group.id, (g) => setLayerValues(g, { scale: 2 }, 0));
    const sa = computeLayerStateInSequence(scaled, a, 0);
    const sb = computeLayerStateInSequence(scaled, b, 0);
    const [la, lb] = [center(computeLayerState(a, 0)), center(computeLayerState(b, 0))];
    const before = Math.hypot(lb.x - la.x, lb.y - la.y);
    const after = Math.hypot(center(sb).x - center(sa).x, center(sb).y - center(sa).y);
    expect(after).toBeCloseTo(before * 2, 6);
    expect(sa.scale).toBe(2);
    expect(sa.width).toBe(100); // la taille propre ne change pas : l'agrandissement passe par l'échelle
  });

  it('effets : opacité/saturation/contraste multipliés, teinte/luminosité/exposition/aberration additionnées', () => {
    const { group, a } = grouped();
    const local = { ...computeLayerState(a, 0), opacity: 0.5, hue: 10, saturation: 2, lightness: 0.1, contrast: 1.5, exposure: 1, chromaAmount: 2 };
    const g = { ...computeGroupProps(group, 0), opacity: 0.5, hue: 20, saturation: 0.5, lightness: 0.2, contrast: 2, exposure: -1, chromaAmount: 3 };
    expect(composeGroupState(local, group, g)).toMatchObject({ opacity: 0.25, hue: 30, saturation: 1, lightness: 0.30000000000000004, contrast: 3, exposure: 0, chromaAmount: 5 });
  });

  it('tremblement/clignotement d’ensemble (jitter) : même décalage et même atténuation pour tous les membres', () => {
    const { group, a, b } = grouped();
    const g = computeGroupProps(group, 0);
    const jitter = { dx: 7, dy: -3, dr: 0, opacity: 0.5 };
    const sa = composeGroupState(computeLayerState(a, 0), group, g, jitter);
    const sb = composeGroupState(computeLayerState(b, 0), group, g, jitter);
    expect([sa.x - 100, sa.y - 100, sb.x - 300, sb.y - 200]).toEqual([7, -3, 7, -3]);
    expect([sa.opacity, sb.opacity]).toEqual([0.5, 0.5]);
  });

  it('les images clés du groupe animent tous ses membres ensemble', () => {
    const { sequence, group, a, b } = grouped();
    const animated = withGroup(sequence, group.id, (g) => setLayerValues(toggleKeyframe(toggleKeyframe(g, 'x', 0), 'x', 1000), { x: 300 }, 1000));
    expect(keyframeTimes(animated.groups[0]!)).toEqual([0, 1000]);
    // à mi-chemin (courbe par défaut symétrique) : +100 pour chacun des membres
    expect(computeLayerStateInSequence(animated, a, 500).x).toBeCloseTo(200, 6);
    expect(computeLayerStateInSequence(animated, b, 500).x).toBeCloseTo(400, 6);
  });
});

describe('stageDeltaToLayerDelta', () => {
  it('annule la rotation et l’échelle du groupe (glisser un membre d’un groupe pivoté suit le pointeur)', () => {
    const { sequence, group, a } = grouped();
    const rotated = withGroup(sequence, group.id, (g) => setLayerValues(g, { rotation: 90, scale: 2 }, 0));
    const local = stageDeltaToLayerDelta(rotated, a, 0, 0, 20);
    // 20 px vers le bas à l'écran, dans un repère tourné de 90° et doublé : 10 px vers +x local
    expect(local.dx).toBeCloseTo(10, 6);
    expect(local.dy).toBeCloseTo(0, 6);
  });

  it('identité pour un calque hors groupe', () => {
    const sequence = addLayer(project.sequences[0]!, createTextLayer(project.stage, { start: 0, end: 1000 }));
    expect(stageDeltaToLayerDelta(sequence, sequence.layers[0]!, 0, 5, 6)).toEqual({ dx: 5, dy: 6 });
  });
});

describe('dissociation sans saut (report de la transformation du groupe dans ses calques)', () => {
  it('groupe statique (déplacé, pivoté, mis à l’échelle, atténué) : chaque calque garde exactement sa place', () => {
    const { sequence, group, a, b } = grouped();
    const transformed = withGroup(sequence, group.id, (g) => setLayerValues(g, { x: 180, y: 60, rotation: 30, scale: 1.5, opacity: 0.5 }, 0));
    const before = [computeLayerStateInSequence(transformed, a, 0), computeLayerStateInSequence(transformed, b, 0)];
    const ungrouped = ungroupLayers(transformed, group.id);
    const after = ungrouped.layers.map((l) => computeLayerState(l, 0));
    for (const [i, s] of after.entries()) {
      for (const prop of ['x', 'y', 'rotation', 'scale', 'opacity'] as const) expect(s[prop]).toBeCloseTo(before[i]![prop], 6);
    }
    expect(ungrouped.groups).toEqual([]);
  });

  it('groupe animé : exact à chaque instant clé', () => {
    const { sequence, group, a } = grouped();
    const animated = withGroup(sequence, group.id, (g) => {
      let next = toggleKeyframe(toggleKeyframe(g, 'rotation', 0), 'rotation', 1000);
      next = setLayerValues(next, { rotation: 45 }, 1000);
      return next;
    });
    const expected = [0, 1000].map((t) => computeLayerStateInSequence(animated, a, t));
    const baked = bakeGroupIntoLayer(a, animated.groups[0]!);
    [0, 1000].forEach((t, i) => {
      const s = computeLayerState(baked, t);
      expect(s.x).toBeCloseTo(expected[i]!.x, 6);
      expect(s.y).toBeCloseTo(expected[i]!.y, 6);
      expect(s.rotation).toBeCloseTo(expected[i]!.rotation, 6);
    });
  });

  it('retirer un membre d’un groupe transformé : il ne bouge pas', () => {
    const { sequence, group, a } = grouped();
    const transformed = withGroup(sequence, group.id, (g) => setLayerValues(g, { x: 400, rotation: 10 }, 0));
    const before = computeLayerStateInSequence(transformed, a, 0);
    const result = removeLayerFromGroup(transformed, a.id);
    const after = computeLayerState(result.layers.find((l) => l.id === a.id)!, 0);
    expect(after.x).toBeCloseTo(before.x, 6);
    expect(after.y).toBeCloseTo(before.y, 6);
    expect(after.rotation).toBeCloseTo(before.rotation, 6);
  });

  it('groupe neutre : les calques sont rendus tels quels (aucune valeur réécrite)', () => {
    const { group, a } = grouped();
    expect(bakeGroupIntoLayer(a, group)).toBe(a);
  });
});

describe('temps et transitions du groupe', () => {
  it('décaler le groupe dans le temps décale aussi ses images clés', () => {
    const { sequence, group } = grouped();
    const animated = withGroup(sequence, group.id, (g) => toggleKeyframe(g, 'opacity', 500));
    const shifted = shiftGroupInTime(animated, group.id, 300);
    expect(keyframeTimes(shifted.groups[0]!)).toEqual([800]);
    expect(shifted.layers.map((l) => l.start)).toEqual([300, 300]);
  });

  it('transition rapide : calée sur la fenêtre couverte par ses membres', () => {
    const { sequence, group } = grouped();
    const faded = applyGroupTransitionPreset(sequence, group.id, 'fade-in', project.stage);
    expect(faded.groups[0]!.tracks.opacity?.map((k) => [k.t, k.v])).toEqual([
      [0, 0],
      [600, 1],
    ]);
    expect(faded.groups[0]).not.toHaveProperty('start'); // la fenêtre est dérivée des membres, jamais stockée sur le groupe
  });

  it('glissement entrant : part hors champ de toute la largeur du groupe', () => {
    const { sequence, group } = grouped();
    const slid = applyGroupTransitionPreset(sequence, group.id, 'slide-in-left', project.stage);
    expect(slid.groups[0]!.tracks.x?.map((k) => [k.t, k.v])).toEqual([
      [0, -300],
      [600, 100],
    ]);
  });

  it('les préréglages de masque sont sans effet sur un groupe', () => {
    const { sequence, group } = grouped();
    expect(applyGroupTransitionPreset(sequence, group.id, 'mask-iris-in', project.stage)).toBe(sequence);
  });
});
