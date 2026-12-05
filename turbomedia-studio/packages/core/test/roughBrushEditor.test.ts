import { describe, expect, it } from 'vitest';
import {
  addRoughRegion,
  addRoughStroke,
  createProject,
  createRoughLayer,
  deleteRoughBrush,
  normalizeBrushParams,
  parseProject,
  resolveBrush,
  roughBrushesFor,
  saveRoughBrush,
  setRoughBrush,
  setRoughTool,
  type Layer,
} from '../src';

const stage = createProject({ title: 't' }).stage;
const fresh = (): Layer => createRoughLayer(stage, { start: 0, end: 1000 });
const D = 'M0,0 C1,1 2,2 3,3';

describe('pinceaux personnalisés', () => {
  it('enregistre un pinceau, le sélectionne, puis le met à jour sans en créer un second', () => {
    let l = saveRoughBrush(setRoughTool(fresh(), stage, 'pencil'), stage, { name: 'Mon crayon', tool: 'pencil', params: { widthScale: 3, grain: 0.9 } });
    const id = l.rough!.brush!;
    expect(id.startsWith('custom-')).toBe(true);
    expect(resolveBrush('pencil', id, l.rough!.brushes)).toMatchObject({ label: 'Mon crayon', widthScale: 3, grain: 0.9 });
    l = saveRoughBrush(l, stage, { id, name: 'Renommé', tool: 'pencil', params: { widthScale: 4 } });
    expect(l.rough!.brushes).toHaveLength(1);
    expect(roughBrushesFor('pencil', l.rough!.brushes).at(-1)!.label).toBe('Renommé');
  });

  it('les réglages sont bornés', () => {
    expect(normalizeBrushParams({ widthScale: 99, opacity: -1, taperStart: 3, nibRoundness: 0, cap: 'x' as never })).toMatchObject({ widthScale: 6, opacity: 0.05, taperStart: 0.5, nibRoundness: 0.1, cap: 'round' });
  });

  it('un trait fige les réglages du pinceau : le modifier ensuite ne change pas les traits posés', () => {
    let l = saveRoughBrush(fresh(), stage, { name: 'P', tool: 'ink', params: { widthScale: 2 } });
    l = addRoughStroke(l, stage, D);
    const id = l.rough!.brush!;
    l = saveRoughBrush(l, stage, { id, name: 'P', tool: 'ink', params: { widthScale: 5 } });
    expect(l.rough!.strokes[0]!.params!.widthScale).toBe(2);
  });

  it('un pinceau du catalogue n’embarque pas de réglages (déjà connus)', () => {
    const l = addRoughStroke(setRoughTool(fresh(), stage, 'ink'), stage, D);
    expect(l.rough!.strokes[0]!.params).toBeUndefined();
  });

  it('supprimer le pinceau actif revient au pinceau par défaut ; les traits gardent leurs réglages', () => {
    let l = saveRoughBrush(fresh(), stage, { name: 'P', tool: 'pencil', params: {} });
    const id = l.rough!.brush!;
    l = addRoughStroke(l, stage, D);
    l = deleteRoughBrush(l, stage, id);
    expect(l.rough!.brushes).toBeUndefined();
    expect(l.rough!.brush).toBe('hb');
    expect(l.rough!.strokes[0]!.params).toBeDefined();
  });

  it('un pinceau personnalisé ne sert qu’à son outil', () => {
    const l = saveRoughBrush(fresh(), stage, { name: 'P', tool: 'pencil', params: {} });
    const id = l.rough!.brush!;
    expect(setRoughBrush(setRoughTool(l, stage, 'ink'), stage, id).rough!.brush).toBe('pen');
  });

  it('survit à l’enregistrement ; données invalides ignorées', () => {
    const project = createProject({ title: 'p' });
    let l = saveRoughBrush(createRoughLayer(project.stage, { start: 0, end: 1000 }), project.stage, { name: 'Perso', tool: 'ink', params: { taperEnd: 0.3, nibRoundness: 0.2 } });
    l = addRoughStroke(l, project.stage, D);
    project.sequences[0]!.layers.push(l);
    const raw = JSON.parse(JSON.stringify(project));
    const rough = parseProject(raw).sequences[0]!.layers.find((x) => x.kind === 'rough')!.rough!;
    expect(rough.brushes![0]).toMatchObject({ name: 'Perso', tool: 'ink', params: { taperEnd: 0.3, nibRoundness: 0.2 } });
    expect(rough.brush).toBe(rough.brushes![0]!.id);
    expect(rough.strokes[0]!.params!.taperEnd).toBe(0.3);

    const r = raw.sequences[0].layers.find((x: Layer) => x.kind === 'rough').rough;
    r.brushes = [{ id: 'pas-custom', tool: 'ink' }, { id: 'custom-x', tool: 'laser' }, 'oops'];
    r.strokes[0].params = { widthScale: 1000 };
    const tolerant = parseProject(raw).sequences[0]!.layers.find((x) => x.kind === 'rough')!.rough!;
    expect(tolerant.brushes).toBeUndefined();
    expect(tolerant.strokes[0]!.params!.widthScale).toBe(6);
  });
});

describe('zones (pot de peinture, lasso)', () => {
  it('une zone remplie est un trait « région » sur le calque actif, avec la couleur courante', () => {
    let l = fresh();
    l = { ...l, rough: { ...l.rough!, color: '#ff0000', activeLayer: 2 } };
    l = addRoughRegion(l, stage, 'M0,0 L9,0 L9,9 Z');
    expect(l.rough!.strokes[0]).toMatchObject({ tool: 'paint', region: true, layer: 2, color: '#ff0000' });
  });

  it('effacer une zone : gomme de zone', () => {
    const l = addRoughRegion(fresh(), stage, 'M0,0 L9,0 L9,9 Z', { erase: true });
    expect(l.rough!.strokes[0]).toMatchObject({ tool: 'eraser', region: true });
  });

  it('la sélection active coupe le trait posé (clip), et survit à l’enregistrement', () => {
    const project = createProject({ title: 'p' });
    let l = createRoughLayer(project.stage, { start: 0, end: 1000 });
    l = addRoughStroke(l, project.stage, D, undefined, { clip: 'M0,0 L5,0 L5,5 Z' });
    l = addRoughRegion(l, project.stage, 'M0,0 L9,0 L9,9 Z', { clip: 'M1,1 L4,1 L4,4 Z' });
    project.sequences[0]!.layers.push(l);
    const rough = parseProject(JSON.parse(JSON.stringify(project))).sequences[0]!.layers.find((x) => x.kind === 'rough')!.rough!;
    expect(rough.strokes[0]!.clip).toBe('M0,0 L5,0 L5,5 Z');
    expect(rough.strokes[1]).toMatchObject({ region: true, clip: 'M1,1 L4,1 L4,4 Z' });
  });
});
