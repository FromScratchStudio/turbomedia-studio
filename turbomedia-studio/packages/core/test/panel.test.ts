import { describe, expect, it } from 'vitest';
import { createPanelLayer, createProject, parseProject, setPanelBorder, setPanelPath, setPanelPoints, updatePanel } from '../src';

function projectWith(layer: ReturnType<typeof createPanelLayer>) {
  const project = createProject({ title: 'Panneaux', width: 1000, height: 500 });
  project.sequences[0]!.layers.push(layer);
  return project;
}

describe('calques « panel » (panneaux)', () => {
  it('nouveau panneau : blanc à bord noir, rectangulaire, 60 % de la scène, centré', () => {
    const project = createProject({ title: 'P', width: 1000, height: 500 });
    const layer = createPanelLayer(project.stage, { start: 0, end: 3000 });
    expect(layer.kind).toBe('panel');
    expect(layer.panel).toMatchObject({ fill: '#ffffff', kind: 'rect', border: { width: 6, color: '#000000', style: 'solid' } });
    expect(layer.props).toMatchObject({ x: 200, y: 100, width: 600, height: 300 });
  });

  it('aller-retour JSON, formes tracées comprises', () => {
    const stage = createProject({ title: 'P' }).stage;
    let polygon = createPanelLayer(stage, { start: 0, end: 3000 });
    polygon = setPanelPoints(polygon, [[0, 0], [100, 0], [50, 100]]);
    let freehand = createPanelLayer(stage, { start: 0, end: 3000 });
    freehand = setPanelPath(setPanelBorder(freehand, null), 'M0,0 C10,0 20,10 30,10');
    const project = projectWith(polygon);
    project.sequences[0]!.layers.push(freehand);

    const parsed = parseProject(JSON.parse(JSON.stringify(project)));
    expect(parsed).toEqual(project);
    expect(parsed.sequences[0]!.layers[0]!.panel?.kind).toBe('custom');
    expect(parsed.sequences[0]!.layers[1]!.panel).not.toHaveProperty('border');
    expect(parsed.sequences[0]!.layers[1]!.panel?.path).toBe('M0,0 C10,0 20,10 30,10');
  });

  it('forme tracée sans tracé exploitable → rectangle, sans rejeter le projet', () => {
    const stage = createProject({ title: 'P' }).stage;
    const layer = updatePanel(createPanelLayer(stage, { start: 0, end: 3000 }), (p) => ({ ...p, kind: 'freehand' }));
    const parsed = parseProject(JSON.parse(JSON.stringify(projectWith(layer))));
    expect(parsed.sequences[0]!.layers[0]!.panel?.kind).toBe('rect');
  });

  it('calque « panel » sans contenu (fichier édité à la main) → panneau par défaut', () => {
    const stage = createProject({ title: 'P' }).stage;
    const { panel: _removed, ...layer } = createPanelLayer(stage, { start: 0, end: 3000 });
    const parsed = parseProject(JSON.parse(JSON.stringify(projectWith(layer))));
    expect(parsed.sequences[0]!.layers[0]!.panel?.kind).toBe('rect');
  });
});
