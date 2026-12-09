import { describe, expect, it } from 'vitest';
import { createProject, parseProject, setProjectAnnotations, setProjectRecording } from '../src';

describe('Project.recording — enregistrement vidéo de l’écran par le spectateur', () => {
  it('par défaut, le champ est absent (enregistrement autorisé)', () => {
    expect(createProject({ title: 'p' }).recording).toBeUndefined();
  });

  it('désactiver enregistre `false`, réactiver retire le champ ; indépendant des annotations', () => {
    const off = setProjectRecording(createProject({ title: 'p' }), false);
    expect(off.recording).toBe(false);
    expect(off.annotations).toBeUndefined();
    expect('recording' in setProjectRecording(off, true)).toBe(false);
    const both = setProjectAnnotations(off, false);
    expect(both).toMatchObject({ annotations: false, recording: false });
  });

  it('survit à l’enregistrement ; une valeur autre que false est ignorée', () => {
    const off = setProjectRecording(createProject({ title: 'p' }), false);
    expect(parseProject(JSON.parse(JSON.stringify(off))).recording).toBe(false);
    const raw = JSON.parse(JSON.stringify(createProject({ title: 'p' })));
    raw.recording = 'non';
    expect(parseProject(raw).recording).toBeUndefined();
    raw.recording = true;
    expect(parseProject(raw).recording).toBeUndefined();
  });
});
