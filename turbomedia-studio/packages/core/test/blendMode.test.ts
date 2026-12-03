import { describe, expect, it } from 'vitest';
import { copyLayerStyle, createProject, createTextLayer, parseProject, pasteLayerStyle, type Layer, type Project } from '../src';

function projectWith(layer: Layer): Project {
  const project = createProject({ title: 'Fusion' });
  project.sequences[0]!.layers.push(layer);
  return project;
}

const roundTrip = (project: Project) => parseProject(JSON.parse(JSON.stringify(project)));

describe('Mode de fusion des calques', () => {
  it('est conservé à l’aller-retour JSON', () => {
    const project = createProject({ title: 'Fusion' });
    const layer: Layer = { ...createTextLayer(project.stage, { start: 0, end: 1000 }), blendMode: 'hard-light' };
    const parsed = roundTrip(projectWith(layer));
    expect(parsed.sequences[0]!.layers[0]!.blendMode).toBe('hard-light');
  });

  it('absent ou « normal » : champ omis (ancien projet inchangé)', () => {
    const project = createProject({ title: 'Fusion' });
    const plain = createTextLayer(project.stage, { start: 0, end: 1000 });
    expect('blendMode' in roundTrip(projectWith(plain)).sequences[0]!.layers[0]!).toBe(false);
    const explicit = { ...plain, blendMode: 'normal' as const };
    expect('blendMode' in roundTrip(projectWith(explicit)).sequences[0]!.layers[0]!).toBe(false);
  });

  it('un mode inconnu (version future, fichier édité) retombe sur normal sans rejeter le projet', () => {
    const project = createProject({ title: 'Fusion' });
    const raw = JSON.parse(JSON.stringify(projectWith(createTextLayer(project.stage, { start: 0, end: 1000 }))));
    raw.sequences[0].layers[0].blendMode = 'vivid-light';
    const parsed = parseProject(raw);
    expect(parsed.sequences[0]!.layers[0]!.blendMode).toBeUndefined();
  });

  it('fait partie de la mise en page copiée/collée, et un style « normal » efface le mode de la cible', () => {
    const project = createProject({ title: 'Fusion' });
    const source: Layer = { ...createTextLayer(project.stage, { start: 0, end: 1000 }), blendMode: 'multiply' };
    const target = createTextLayer(project.stage, { start: 0, end: 1000 });
    expect(pasteLayerStyle(target, copyLayerStyle(source)).blendMode).toBe('multiply');

    const normal = createTextLayer(project.stage, { start: 0, end: 1000 });
    expect(pasteLayerStyle(source, copyLayerStyle(normal)).blendMode).toBeUndefined();
  });
});
