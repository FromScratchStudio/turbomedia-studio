import { describe, expect, it } from 'vitest';
import { createProject, parseProject, setProjectAnnotations } from '../src';

describe('Project.annotations — annotations du spectateur dans le lecteur', () => {
  it('par défaut, le champ est absent (annotations autorisées)', () => {
    expect(createProject({ title: 'p' }).annotations).toBeUndefined();
  });

  it('désactiver enregistre `false`, réactiver retire le champ', () => {
    const off = setProjectAnnotations(createProject({ title: 'p' }), false);
    expect(off.annotations).toBe(false);
    expect('annotations' in setProjectAnnotations(off, true)).toBe(false);
  });

  it('survit à l’enregistrement ; une valeur autre que false est ignorée', () => {
    const off = setProjectAnnotations(createProject({ title: 'p' }), false);
    expect(parseProject(JSON.parse(JSON.stringify(off))).annotations).toBe(false);
    const raw = JSON.parse(JSON.stringify(createProject({ title: 'p' })));
    raw.annotations = 'non';
    expect(parseProject(raw).annotations).toBeUndefined();
    raw.annotations = true;
    expect(parseProject(raw).annotations).toBeUndefined();
  });
});
