import { describe, expect, it } from 'vitest';
import { createProject, parseProject, READING_ORIENTATIONS, setProjectOrientation } from '../src';

describe('Project.orientation — orientation de lecture par défaut', () => {
  it('absente par défaut (automatique) ; `auto` retire le champ, portrait/paysage l’enregistrent', () => {
    const project = createProject({ title: 'p' });
    expect(project.orientation).toBeUndefined();
    const landscape = setProjectOrientation(project, 'landscape');
    expect(landscape.orientation).toBe('landscape');
    expect(setProjectOrientation(landscape, 'portrait').orientation).toBe('portrait');
    expect('orientation' in setProjectOrientation(landscape, 'auto')).toBe(false);
    expect(READING_ORIENTATIONS).toEqual(['auto', 'portrait', 'landscape']);
  });

  it('survit à l’enregistrement ; une valeur inconnue (ou `auto`) est ignorée', () => {
    const saved = setProjectOrientation(createProject({ title: 'p' }), 'portrait');
    expect(parseProject(JSON.parse(JSON.stringify(saved))).orientation).toBe('portrait');
    const landscape = setProjectOrientation(saved, 'landscape');
    expect(parseProject(JSON.parse(JSON.stringify(landscape))).orientation).toBe('landscape');
    const raw = JSON.parse(JSON.stringify(createProject({ title: 'p' })));
    for (const value of ['auto', 'sideways', 42, true]) {
      raw.orientation = value;
      expect(parseProject(raw).orientation).toBeUndefined();
    }
  });
});
