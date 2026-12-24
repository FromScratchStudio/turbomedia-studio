import { describe, expect, it } from 'vitest';
import {
  addLayer,
  createProject,
  createSequence,
  createTextLayer,
  duplicateLayer,
  effectiveShotIds,
  groupLayers,
  isLayerInShot,
  linkElementsInShot,
  linkTargetToOverlappingShots,
  parseProject,
  removeLayerFromGroup,
  removeShot,
  setShotLink,
  shotLinkedElements,
  shotSlugline,
  splitLayer,
  splitShotAt,
  stringifyProject,
  ungroupLayers,
  unlinkAllFromShot,
  updateShot,
  type Layer,
  type Sequence,
} from '../src';

const stage = createProject({ title: 'Liens' }).stage;

/** 10 s, plans [0, 4000[ et [4000, 10000[ ; calques A [0, 3000[, B [3000, 6000[, C [7000, 9000[. */
function fixture(): { sequence: Sequence; a: Layer; b: Layer; c: Layer; s1: string; s2: string } {
  let sequence = splitShotAt(createSequence('Test', 10_000), 4000).sequence;
  const a = { ...createTextLayer(stage, { start: 0, end: 3000 }), name: 'A' };
  const b = { ...createTextLayer(stage, { start: 3000, end: 6000 }), name: 'B' };
  const c = { ...createTextLayer(stage, { start: 7000, end: 9000 }), name: 'C' };
  sequence = [a, b, c].reduce(addLayer, sequence);
  return { sequence, a, b, c, s1: sequence.shots[0]!.id, s2: sequence.shots[1]!.id };
}
const layer = (s: Sequence, id: string) => s.layers.find((l) => l.id === id)!;

describe('fiche du plan', () => {
  it('ne garde que les champs renseignés : textes rognés, listes dédoublonnées, couleurs invalides écartées', () => {
    const { sequence, s1 } = fixture();
    const shot = updateShot(sequence, s1, {
      goal: '  Montrer la solitude ',
      mood: '   ',
      framing: 'close-up',
      characters: ['Lina', ' lina', 'Marc', ''],
      palette: ['#FF0000', '#ff0000', 'rouge', '#123456'],
    }).shots[0]!;
    expect(shot.goal).toBe('Montrer la solitude');
    expect('mood' in shot).toBe(false);
    expect(shot.framing).toBe('close-up');
    expect(shot.characters).toEqual(['Lina', 'Marc']);
    expect(shot.palette).toEqual(['#ff0000', '#123456']);
    expect('angle' in updateShot(sequence, s1, { angle: 'low' }).shots[0]! && 'angle' in updateShot(updateShot(sequence, s1, { angle: 'low' }), s1, { angle: undefined }).shots[0]!).toBe(false);
  });

  it('en-tête de scène façon scénario', () => {
    expect(shotSlugline({ setting: 'int', location: 'Bar', timeOfDay: 'night' })).toBe('INT. Bar — Nuit');
    expect(shotSlugline({ location: 'Bar' })).toBe('Bar');
    expect(shotSlugline({})).toBe('');
  });

  it('fusion de deux plans : rien n’est perdu, les choix du plan survivant priment', () => {
    let { sequence, s1, s2 } = fixture();
    sequence = updateShot(sequence, s1, { framing: 'wide', mood: 'Nuit', characters: ['Lina'], palette: ['#000000'] });
    sequence = updateShot(sequence, s2, { framing: 'close-up', angle: 'low', mood: 'Pluie', characters: ['Marc', 'Lina'], palette: ['#ffffff'] });
    const merged = removeShot(sequence, s2).shots[0]!;
    expect(merged.framing).toBe('wide');
    expect(merged.angle).toBe('low');
    expect(merged.mood).toBe('Nuit\n\nPluie');
    expect(merged.characters).toEqual(['Lina', 'Marc']);
    expect(merged.palette).toEqual(['#000000', '#ffffff']);

    const first = removeShot(sequence, s1).shots[0]!; // le suivant survit : ses choix priment
    expect(first.framing).toBe('close-up');
    expect(first.mood).toBe('Nuit\n\nPluie');
  });
});

describe('liens timeline ↔ découpage', () => {
  it('lier / délier un calque ; sans plan connu, sans effet', () => {
    const { sequence, a, s1, s2 } = fixture();
    const linked = setShotLink(setShotLink(sequence, { kind: 'layer', id: a.id }, s1, true), { kind: 'layer', id: a.id }, s2, true);
    expect(layer(linked, a.id).shotIds).toEqual([s1, s2]);
    expect(setShotLink(linked, { kind: 'layer', id: a.id }, s1, true)).toBe(linked);
    const unlinked = setShotLink(setShotLink(linked, { kind: 'layer', id: a.id }, s1, false), { kind: 'layer', id: a.id }, s2, false);
    expect('shotIds' in layer(unlinked, a.id)).toBe(false);
    expect(setShotLink(sequence, { kind: 'layer', id: a.id }, 'inconnu', true)).toBe(sequence);
  });

  it('lier les éléments présents pendant le plan', () => {
    const { sequence, a, b, c, s1, s2 } = fixture();
    const linked = linkElementsInShot(sequence, s1);
    expect(shotLinkedElements(linked, s1).layers.map((l) => l.name)).toEqual(['A', 'B']);
    expect(layer(linkElementsInShot(linked, s2), b.id).shotIds).toEqual([s1, s2]);
    expect(layer(linked, c.id).shotIds).toBeUndefined();
    expect(layer(linkTargetToOverlappingShots(sequence, { kind: 'layer', id: a.id }), a.id).shotIds).toEqual([s1]);
  });

  it('un groupe est lié en bloc ; ses calques en héritent', () => {
    const { sequence: base, a, b, c, s1 } = fixture();
    const { sequence: grouped, group } = groupLayers(base, [a.id, b.id]);
    const linked = linkElementsInShot(grouped, s1);
    expect(shotLinkedElements(linked, s1).groups.map((g) => g.id)).toEqual([group!.id]);
    expect(layer(linked, a.id).shotIds).toBeUndefined(); // lié via son groupe, pas un à un
    expect(isLayerInShot(linked, layer(linked, a.id), s1)).toBe(true);
    expect(effectiveShotIds(linked, layer(linked, b.id))).toEqual([s1]);
    expect(isLayerInShot(linked, layer(linked, c.id), s1)).toBe(false);
  });

  it('dissocier ou retirer du groupe : les calques gardent les liens hérités', () => {
    const { sequence: base, a, b, s2 } = fixture();
    const { sequence: grouped, group } = groupLayers(base, [a.id, b.id]);
    const linked = setShotLink(grouped, { kind: 'group', id: group!.id }, s2, true);
    expect(layer(ungroupLayers(linked, group!.id), a.id).shotIds).toEqual([s2]);
    const removed = removeLayerFromGroup(linked, a.id); // groupe dégénéré : dissous, B aussi détaché
    expect(layer(removed, a.id).shotIds).toEqual([s2]);
    expect(layer(removed, b.id).shotIds).toEqual([s2]);
  });

  it('dupliquer ou couper un calque conserve ses liens', () => {
    const { sequence, b, s1 } = fixture();
    const linked = setShotLink(sequence, { kind: 'layer', id: b.id }, s1, true);
    expect(duplicateLayer(linked, b.id).layer?.shotIds).toEqual([s1]);
    expect(splitLayer(linked, b.id, 4500).layer?.shotIds).toEqual([s1]);
  });

  it('couper un plan : les liens sont répartis selon le recouvrement temporel', () => {
    const { sequence, a, b, c, s2 } = fixture();
    let linked = [a, b, c].reduce((s, l) => setShotLink(s, { kind: 'layer', id: l.id }, s2, true), sequence);
    const { sequence: cut, shot } = splitShotAt(linked, 6500);
    expect(layer(cut, b.id).shotIds).toEqual([s2]); // [3000, 6000[ : seulement la première moitié
    expect(layer(cut, c.id).shotIds).toEqual([shot!.id]); // [7000, 9000[ : passe au nouveau plan
    expect(layer(cut, a.id).shotIds).toEqual([s2]); // hors des deux : lien d'origine conservé
    linked = setShotLink(sequence, { kind: 'layer', id: b.id }, s2, true);
    const straddle = splitShotAt(linked, 5000);
    expect(layer(straddle.sequence, b.id).shotIds).toEqual([s2, straddle.shot!.id]); // à cheval : les deux
  });

  it('supprimer un plan : ses liens passent au plan qui l’absorbe ; le dernier plan retiré efface tout', () => {
    const { sequence, a, c, s1, s2 } = fixture();
    const linked = setShotLink(setShotLink(sequence, { kind: 'layer', id: c.id }, s2, true), { kind: 'layer', id: a.id }, s1, true);
    const merged = removeShot(linked, s2);
    expect(layer(merged, c.id).shotIds).toEqual([s1]);
    const none = removeShot(merged, s1);
    expect(none.layers.every((l) => !('shotIds' in l))).toBe(true);
    expect(layer(unlinkAllFromShot(linked, s1), a.id).shotIds).toBeUndefined();
  });

  it('aller-retour JSON ; liens vers des plans inconnus et attributs invalides ignorés', () => {
    const project = createProject({ title: 'Liens' });
    const { sequence: base, a, b, s1 } = fixture();
    let sequence = setShotLink(base, { kind: 'layer', id: a.id }, s1, true);
    sequence = updateShot(sequence, s1, { framing: 'insert', status: 'wip', characters: ['Lina'], palette: ['#abcdef'], goal: 'Révéler' });
    const { sequence: grouped, group } = groupLayers(sequence, [b.id, sequence.layers[2]!.id]);
    sequence = setShotLink(grouped, { kind: 'group', id: group!.id }, s1, true);
    project.sequences[0] = { ...sequence, id: project.sequences[0]!.id };

    const json = JSON.parse(stringifyProject(project));
    expect(json.version).toBe(1); // métadonnées éditoriales : pas de montée de version du format
    expect(parseProject(json).sequences[0]).toEqual(project.sequences[0]);

    json.sequences[0].layers[0].shotIds = [s1, 'disparu', 42];
    json.sequences[0].groups[0].shotIds = ['disparu'];
    json.sequences[0].shots[0].framing = 'plan-inconnu';
    json.sequences[0].shots[0].mood = 12;
    const parsed = parseProject(json).sequences[0]!;
    expect(parsed.layers[0]!.shotIds).toEqual([s1]);
    expect('shotIds' in parsed.groups[0]!).toBe(false);
    expect('framing' in parsed.shots[0]!).toBe(false);
    expect('mood' in parsed.shots[0]!).toBe(false);
    expect(parsed.shots[0]!.goal).toBe('Révéler');
  });
});
