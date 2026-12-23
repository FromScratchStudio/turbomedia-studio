import { describe, expect, it } from 'vitest';
import {
  createProject,
  createSequence,
  moveShotStart,
  MIN_SHOT_DURATION,
  normalizeShots,
  parseProject,
  removeShot,
  shotAt,
  shotLabel,
  shotRanges,
  splitShotAt,
  startShots,
  updateShot,
  type Sequence,
} from '../src';

/** Séquence de 10 s découpée en trois plans : [0, 2000[, [2000, 5000[, [5000, 10000[. */
function threeShots(): Sequence {
  let sequence = createSequence('Test', 10_000);
  sequence = splitShotAt(sequence, 2000).sequence;
  sequence = splitShotAt(sequence, 5000).sequence;
  sequence = updateShot(sequence, sequence.shots[0]!.id, { title: 'Plan large', text: 'Rue la nuit.' });
  sequence = updateShot(sequence, sequence.shots[1]!.id, { text: 'Gros plan sur la porte.' });
  return sequence;
}
const bounds = (s: Sequence) => shotRanges(s).map((r) => [r.start, r.end]);

describe('découpage en plans', () => {
  it('commencer : un seul plan couvrant toute la séquence', () => {
    const { sequence, shot } = startShots(createSequence('Test', 10_000));
    expect(bounds(sequence)).toEqual([[0, 10_000]]);
    expect(shot?.start).toBe(0);
  });

  it('couper sans découpage existant : crée les deux plans de part et d’autre', () => {
    const { sequence, shot } = splitShotAt(createSequence('Test', 10_000), 4000);
    expect(bounds(sequence)).toEqual([
      [0, 4000],
      [4000, 10_000],
    ]);
    expect(shot?.start).toBe(4000);
  });

  it('contigu par construction : chaque plan finit où commence le suivant, le dernier à la fin de la séquence', () => {
    expect(bounds(threeShots())).toEqual([
      [0, 2000],
      [2000, 5000],
      [5000, 10_000],
    ]);
  });

  it('couper refuse un morceau plus court que la durée minimale, ou hors de la séquence', () => {
    const sequence = threeShots();
    expect(splitShotAt(sequence, 2000 + MIN_SHOT_DURATION - 1).sequence).toBe(sequence);
    expect(splitShotAt(sequence, 10_000).sequence).toBe(sequence);
    expect(splitShotAt(sequence, 0).sequence).toBe(sequence);
  });

  it('plan à un instant donné', () => {
    const sequence = threeShots();
    expect(shotAt(sequence, 0)?.index).toBe(0);
    expect(shotAt(sequence, 2000)?.index).toBe(1);
    expect(shotAt(sequence, 9999)?.index).toBe(2);
    expect(shotAt(sequence, 10_000)?.index).toBe(2); // tête de lecture tout au bout : dernier plan
  });

  it('libellé : le titre, sinon « Plan N »', () => {
    const [first, second] = shotRanges(threeShots());
    expect(shotLabel(first!)).toBe('Plan large');
    expect(shotLabel(second!)).toBe('Plan 2');
  });

  it('déplacer une coupe : bornée pour garder la durée minimale des deux plans voisins', () => {
    const sequence = threeShots();
    const id = sequence.shots[1]!.id;
    expect(bounds(moveShotStart(sequence, id, 3000))).toEqual([
      [0, 3000],
      [3000, 5000],
      [5000, 10_000],
    ]);
    expect(moveShotStart(sequence, id, 9000).shots[1]!.start).toBe(5000 - MIN_SHOT_DURATION);
    expect(moveShotStart(sequence, id, -50).shots[1]!.start).toBe(MIN_SHOT_DURATION);
  });

  it('le premier plan reste ancré à 0', () => {
    const sequence = threeShots();
    expect(moveShotStart(sequence, sequence.shots[0]!.id, 500)).toBe(sequence);
  });

  it('supprimer un plan le fusionne avec le précédent : durée et texte passent au voisin, rien n’est perdu', () => {
    const sequence = threeShots();
    const withLinks = {
      ...sequence,
      shots: sequence.shots.map((shot, index) =>
        index === 0
          ? { ...shot, linkedLayerIds: ['layer-a'], linkedGroupIds: ['group-a'] }
          : index === 1
            ? { ...shot, linkedLayerIds: ['layer-b'], linkedGroupIds: ['group-b'] }
            : shot,
      ),
    };
    const merged = removeShot(withLinks, withLinks.shots[1]!.id);
    expect(bounds(merged)).toEqual([
      [0, 5000],
      [5000, 10_000],
    ]);
    expect(merged.shots[0]!.text).toBe('Rue la nuit.\n\nGros plan sur la porte.');
    expect(merged.shots[0]!.title).toBe('Plan large');
    expect(merged.shots[0]!.linkedLayerIds).toEqual(['layer-a', 'layer-b']);
    expect(merged.shots[0]!.linkedGroupIds).toEqual(['group-a', 'group-b']);
  });

  it('supprimer le premier plan le fusionne avec le suivant, qui reprend le début à 0', () => {
    const sequence = threeShots();
    const merged = removeShot(sequence, sequence.shots[0]!.id);
    expect(bounds(merged)).toEqual([
      [0, 5000],
      [5000, 10_000],
    ]);
    expect(merged.shots[0]!.text).toBe('Rue la nuit.\n\nGros plan sur la porte.');
    expect(merged.shots[0]!.title).toBe('Plan large'); // le suivant n'avait pas de titre : il hérite de celui du plan fusionné
  });

  it('supprimer le dernier plan restant retire tout le découpage', () => {
    const { sequence } = startShots(createSequence('Test', 10_000));
    expect(removeShot(sequence, sequence.shots[0]!.id).shots).toEqual([]);
  });

  it('séquence raccourcie : les plans au-delà sont masqués (pas supprimés), le dernier visible s’arrête à la nouvelle fin', () => {
    const shortened = { ...threeShots(), duration: 4000 };
    expect(bounds(shortened)).toEqual([
      [0, 2000],
      [2000, 4000],
    ]);
    expect(shortened.shots).toHaveLength(3);
  });

  it('normalisation d’un fichier édité à la main : tri, doublons retirés, premier plan ramené à 0', () => {
    const shots = normalizeShots([
      { id: 'b', start: 3000, title: '', text: 'B' },
      { id: 'a', start: 500, title: '', text: 'A' },
      { id: 'c', start: 3000, title: '', text: 'doublon' },
    ]);
    expect(shots.map((s) => [s.id, s.start])).toEqual([
      ['a', 0],
      ['b', 3000],
    ]);
  });

  it('aller-retour JSON ; un projet sans découpage (ancien format) en reçoit un vide', () => {
    const project = createProject({ title: 'Découpage' });
    project.sequences[0] = { ...threeShots(), id: project.sequences[0]!.id };
    const parsed = parseProject(JSON.parse(JSON.stringify(project)));
    expect(parsed.sequences[0]!.shots).toEqual(project.sequences[0].shots);

    const legacy = JSON.parse(JSON.stringify(createProject({ title: 'Ancien' })));
    delete legacy.sequences[0].shots;
    expect(parseProject(legacy).sequences[0]!.shots).toEqual([]);
  });

  it('parse les liens de plans en retirant les doublons', () => {
    const parsed = parseProject({
      format: 'turbomedia',
      version: 1,
      id: 'p',
      title: 'Plan lié',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      stage: { width: 1920, height: 1080, background: '#000' },
      assets: [],
      customFonts: [],
      sequenceCoversEnabled: false,
      sequences: [
        {
          id: 's',
          name: 'S',
          duration: 1000,
          background: 'transparent',
          layers: [],
          markers: [],
          groups: [],
          shots: [{ id: 'shot-1', start: 0, title: '', text: '', linkedLayerIds: ['l1', 'l1', 'l2'], linkedGroupIds: ['g1', 'g1'] }],
        },
      ],
    });
    expect(parsed.sequences[0]!.shots[0]!.linkedLayerIds).toEqual(['l1', 'l2']);
    expect(parsed.sequences[0]!.shots[0]!.linkedGroupIds).toEqual(['g1']);
  });
});
