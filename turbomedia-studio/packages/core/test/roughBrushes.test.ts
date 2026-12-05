import { describe, expect, it } from 'vitest';
import {
  addRoughStroke,
  addRoughSublayer,
  removeRoughSublayer,
  ROUGH_MAX_LAYERS,
  clearRoughSublayer,
  createProject,
  createRoughLayer,
  parseProject,
  ROUGH_MIN_LAYERS,
  roughBrushesFor,
  roughLayers,
  ROUGH_TOOLS,
  setRoughActiveLayer,
  setRoughBrush,
  setRoughTool,
  updateRoughSublayer,
  type Layer,
} from '../src';

const stage = createProject({ title: 't' }).stage;
const fresh = (): Layer => createRoughLayer(stage, { start: 0, end: 1000 });
const D = 'M0,0 C1,1 2,2 3,3';

describe('croquis : outils, pinceaux et 5 calques liés', () => {
  it('chaque outil a au moins un pinceau, et un pinceau inconnu retombe sur celui par défaut', () => {
    for (const tool of ROUGH_TOOLS) expect(roughBrushesFor(tool).length).toBeGreaterThan(0);
    const l = setRoughBrush(setRoughTool(fresh(), stage, 'ink'), stage, 'wash'); // « wash » est un pinceau d'aquarelle
    expect(l.rough!.brush).toBe(roughBrushesFor('ink')[0]!.id);
  });

  it('un trait garde l’outil, le pinceau et le calque actifs au moment où il est dessiné', () => {
    let l = setRoughTool(fresh(), stage, 'watercolor');
    l = setRoughActiveLayer(l, stage, 3);
    l = addRoughStroke(l, stage, D);
    l = setRoughTool(l, stage, 'ink'); // changer d'outil ne touche pas les traits posés
    expect(l.rough!.strokes[0]).toMatchObject({ tool: 'watercolor', brush: 'wash', layer: 3 });
  });

  it('sans choix explicite, le trait reste celui d’avant les pinceaux (aucun champ ajouté)', () => {
    const stroke = addRoughStroke(fresh(), stage, D).rough!.strokes[0]!;
    expect(stroke.tool).toBeUndefined();
    expect(stroke.layer).toBeUndefined();
  });

  it('l’aplat ignore la pression du stylet', () => {
    const l = addRoughStroke(setRoughTool(fresh(), stage, 'paint'), stage, D, [0.2, 0.9]);
    expect(l.rough!.strokes[0]!.widths).toBeUndefined();
  });

  it('il y a toujours 5 calques liés ; visibilité et opacité se règlent, bornées', () => {
    expect(roughLayers({})).toHaveLength(ROUGH_MIN_LAYERS);
    const l = updateRoughSublayer(fresh(), stage, 1, { visible: false, opacity: 4 });
    expect(roughLayers(l.rough!)[1]).toMatchObject({ visible: false, opacity: 1 });
    expect(roughLayers(l.rough!)[0]!.visible).toBe(true);
  });

  it('le calque actif est borné à 0–4', () => {
    expect(setRoughActiveLayer(fresh(), stage, 99).rough!.activeLayer).toBe(ROUGH_MIN_LAYERS - 1);
    expect(setRoughActiveLayer(fresh(), stage, -3).rough!.activeLayer).toBe(0);
  });

  it('vider un calque ne retire que ses traits', () => {
    let l = setRoughActiveLayer(fresh(), stage, 0);
    l = addRoughStroke(l, stage, D);
    l = addRoughStroke(setRoughActiveLayer(l, stage, 2), stage, D);
    const cleared = clearRoughSublayer(l, 2);
    expect(cleared.rough!.strokes.map((s) => s.layer ?? 0)).toEqual([0]);
  });

  it('survit à un aller-retour d’enregistrement ; valeurs invalides ignorées', () => {
    const project = createProject({ title: 'p' });
    let l = setRoughTool(createRoughLayer(project.stage, { start: 0, end: 1000 }), project.stage, 'watercolor');
    l = updateRoughSublayer(setRoughActiveLayer(l, project.stage, 2), project.stage, 4, { visible: false, opacity: 0.4 });
    l = addRoughStroke(l, project.stage, D);
    project.sequences[0]!.layers.push(l);
    const back = parseProject(JSON.parse(JSON.stringify(project)));
    const rough = back.sequences[0]!.layers.find((x) => x.kind === 'rough')!.rough!;
    expect(rough.tool).toBe('watercolor');
    expect(rough.activeLayer).toBe(2);
    expect(roughLayers(rough)[4]).toMatchObject({ visible: false, opacity: 0.4 });
    expect(rough.strokes[0]).toMatchObject({ tool: 'watercolor', brush: 'wash', layer: 2 });

    const raw = JSON.parse(JSON.stringify(project));
    const r = raw.sequences[0].layers.find((x: Layer) => x.kind === 'rough').rough;
    r.tool = 'laser';
    r.activeLayer = 'x';
    r.layers = 'oops';
    r.strokes[0].tool = 'laser';
    r.strokes[0].layer = 42;
    const tolerant = parseProject(raw).sequences[0]!.layers.find((x) => x.kind === 'rough')!.rough!;
    expect(tolerant.tool).toBeUndefined();
    expect(tolerant.strokes[0]!.tool).toBeUndefined();
    expect(tolerant.strokes[0]!.layer).toBe(ROUGH_MAX_LAYERS - 1);
  });

  it('on peut ajouter des calques liés jusqu’à 7, pas plus ; l’ajout devient le calque actif', () => {
    let l = fresh();
    for (let i = 0; i < 5; i++) l = addRoughSublayer(l, stage);
    expect(roughLayers(l.rough!)).toHaveLength(ROUGH_MAX_LAYERS);
    expect(l.rough!.activeLayer).toBe(ROUGH_MAX_LAYERS - 1);
    expect(roughLayers(l.rough!)[6]!.name).toBe('Calque 7');
  });

  it('retirer le dernier calque supprime ses traits, jamais en dessous de 5', () => {
    let l = addRoughSublayer(fresh(), stage); // calque 6, actif
    l = addRoughStroke(l, stage, D);
    l = addRoughStroke(setRoughActiveLayer(l, stage, 0), stage, D);
    l = removeRoughSublayer(l, stage);
    expect(roughLayers(l.rough!)).toHaveLength(ROUGH_MIN_LAYERS);
    expect(l.rough!.strokes.map((s) => s.layer ?? 0)).toEqual([0]);
    expect(removeRoughSublayer(l, stage)).toEqual(l);
  });

  it('un calque lié a un mode de fusion ; « normal » l’efface ; « soustraction » est refusé à la lecture', () => {
    let l = updateRoughSublayer(fresh(), stage, 1, { blendMode: 'multiply' });
    expect(roughLayers(l.rough!)[1]!.blendMode).toBe('multiply');
    l = updateRoughSublayer(l, stage, 1, { blendMode: 'normal' });
    expect(roughLayers(l.rough!)[1]!.blendMode).toBeUndefined();

    const project = createProject({ title: 'p' });
    const withLayer = updateRoughSublayer(createRoughLayer(project.stage, { start: 0, end: 1000 }), project.stage, 0, { blendMode: 'screen' });
    withLayer.rough!.layers![1] = { name: 'x', visible: true, opacity: 1, blendMode: 'subtract' };
    project.sequences[0]!.layers.push(withLayer);
    const back = roughLayers(parseProject(JSON.parse(JSON.stringify(project))).sequences[0]!.layers.find((x) => x.kind === 'rough')!.rough!);
    expect(back[0]!.blendMode).toBe('screen');
    expect(back[1]!.blendMode).toBeUndefined();
  });

  it('un croquis à 7 calques survit à l’enregistrement', () => {
    const project = createProject({ title: 'p' });
    let l = createRoughLayer(project.stage, { start: 0, end: 1000 });
    l = addRoughSublayer(addRoughSublayer(l, project.stage), project.stage);
    project.sequences[0]!.layers.push(l);
    const rough = parseProject(JSON.parse(JSON.stringify(project))).sequences[0]!.layers.find((x) => x.kind === 'rough')!.rough!;
    expect(roughLayers(rough)).toHaveLength(7);
  });
});
