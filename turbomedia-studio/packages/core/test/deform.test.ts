import { describe, expect, it } from 'vitest';
import {
  addSoftDeformer,
  buildMeshGeometry,
  contentRect,
  createLayerForAsset,
  createProject,
  createTextLayer,
  defaultMesh,
  duplicateLayer,
  enableDeform,
  evaluateDeform,
  isDeformIdentity,
  meshVertexCount,
  offsetVertices,
  parseProject,
  ProjectValidationError,
  removeDeform,
  removeDeformer,
  requiredFormatVersion,
  resampleOffsets,
  resetDeform,
  resetVertices,
  setMeshCull,
  setMeshDensity,
  softWeight,
  transparentCells,
  updateSoftDeformer,
  withFormatVersion,
  type Layer,
  type Project,
} from '../src';

const ASSET = { id: 'a1', type: 'image' as const, name: 'perso', src: 'assets/a1.png', width: 400, height: 800 };

function projectWithImage(): { project: Project; layer: Layer } {
  const project = createProject({ title: 'Warp' });
  project.assets.push(ASSET);
  const layer = createLayerForAsset(ASSET, project.stage, { start: 0, end: 5000 });
  project.sequences[0]!.layers.push(layer);
  return { project, layer };
}

const roundTrip = (p: Project) => parseProject(JSON.parse(JSON.stringify(withFormatVersion(p))));

describe('maillage', () => {
  it('génère sommets, UV et triangles d’une grille', () => {
    const g = buildMeshGeometry({ cols: 3, rows: 2, trim: false });
    expect(g.vertexCount).toBe(12);
    expect(g.triangleCount).toBe(12);
    expect(Array.from(g.uvs.slice(0, 4))).toEqual([0, 0, 1 / 3, 0].map((v) => Math.fround(v)));
    // Dernier sommet = coin bas-droit
    expect(Array.from(g.uvs.slice(-2))).toEqual([1, 1]);
    expect(Math.max(...g.indices)).toBe(11);
  });

  it('retire les cellules découpées sans renuméroter les sommets', () => {
    const g = buildMeshGeometry({ cols: 2, rows: 2, trim: true, cull: [0, 3] });
    expect(g.vertexCount).toBe(9);
    expect(g.triangleCount).toBe(4);
  });

  it('borne la densité', () => {
    const g = buildMeshGeometry({ cols: 0, rows: 500, trim: false });
    expect([g.cols, g.rows]).toEqual([1, 48]);
  });

  it('propose une densité par défaut proportionnée au contenu', () => {
    expect(defaultMesh(2)).toMatchObject({ cols: 10, rows: 5 });
    expect(defaultMesh(0.5)).toMatchObject({ cols: 5, rows: 10 });
    expect(defaultMesh(20)).toMatchObject({ cols: 10, rows: 2 });
  });

  it('repère les cellules entièrement transparentes', () => {
    // Image 4×2, seule la moitié droite est opaque ; grille 2×1.
    const alpha = [0, 0, 255, 255, 0, 0, 255, 255];
    expect(transparentCells(alpha, 4, 2, 2, 1)).toEqual([]); // bordure d'un pixel : la cellule gauche touche la droite
    const sparse = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 255];
    expect(transparentCells(sparse, 8, 2, 4, 1)).toEqual([0, 1, 2]);
  });
});

describe('évaluation de la déformation', () => {
  const mesh = { cols: 4, rows: 4, trim: false };
  const geometry = buildMeshGeometry(mesh);

  it('sans déplacement, renvoie la position de repos', () => {
    const out = evaluateDeform({ mesh, deformers: [] }, geometry, 1);
    expect(Array.from(out)).toEqual(Array.from(geometry.uvs));
    expect(isDeformIdentity({ mesh, deformers: [] })).toBe(true);
  });

  it('applique les déplacements directs sommet par sommet', () => {
    const offsets = new Array(meshVertexCount(mesh) * 2).fill(0);
    offsets[0] = 0.1;
    offsets[1] = -0.05;
    const out = evaluateDeform({ mesh, offsets, deformers: [] }, geometry, 1);
    expect(out[0]).toBeCloseTo(0.1);
    expect(out[1]).toBeCloseTo(-0.05);
    expect(out[2]).toBeCloseTo(0.25);
  });

  it('point souple : plein effet au centre, nul au-delà du rayon, progressif entre les deux', () => {
    expect(softWeight(0, 1)).toBe(1);
    expect(softWeight(1, 1)).toBe(0);
    expect(softWeight(2, 1)).toBe(0);
    expect(softWeight(0.5, 1)).toBeCloseTo(0.5625);
    expect(softWeight(0.25, 1)).toBeGreaterThan(softWeight(0.5, 1));

    const deform = { mesh, deformers: [{ kind: 'soft' as const, id: 'p', u: 0.5, v: 0.5, dx: 0.1, dy: 0, radius: 0.3 }] };
    const out = evaluateDeform(deform, geometry, 1);
    const center = (2 * 5 + 2) * 2; // sommet (2,2)
    expect(out[center]).toBeCloseTo(0.6);
    expect(out[0]).toBe(0); // coin, hors d'atteinte
    const near = (2 * 5 + 3) * 2; // sommet (3,2), à 0,25 du centre
    expect(out[near]! - 0.75).toBeGreaterThan(0);
    expect(out[near]! - 0.75).toBeLessThan(0.1);
  });

  it('mesure les distances en pixels : la zone d’influence reste circulaire sur une image large', () => {
    const deform = { mesh, deformers: [{ kind: 'soft' as const, id: 'p', u: 0.5, v: 0.5, dx: 0, dy: 0.1, radius: 0.3 }] };
    // aspect 4 : un écart de 0,25 en u vaut 1 hauteur → hors du rayon ; le même écart en v reste dedans.
    const out = evaluateDeform(deform, geometry, 4);
    const right = (2 * 5 + 3) * 2 + 1;
    const below = (3 * 5 + 2) * 2 + 1;
    expect(out[right]).toBeCloseTo(0.5);
    expect(out[below]! - 0.75).toBeGreaterThan(0);
  });

  it('ré-échantillonne les déplacements quand la densité change', () => {
    const from = { cols: 1, rows: 1 };
    // Seul le coin bas-droit est déplacé de 0,4 en x.
    const offsets = [0, 0, 0, 0, 0, 0, 0.4, 0];
    const resampled = resampleOffsets(offsets, from, { cols: 2, rows: 2 })!;
    expect(resampled).toHaveLength(18);
    expect(resampled[(2 * 3 + 2) * 2]).toBeCloseTo(0.4); // coin conservé
    expect(resampled[(1 * 3 + 1) * 2]).toBeCloseTo(0.1); // centre : interpolation bilinéaire
    expect(resampleOffsets([1, 2], from, { cols: 2, rows: 2 })).toBeUndefined();
  });
});

describe('rectangle du contenu (équivalent object-fit)', () => {
  it('fill / contain / cover', () => {
    expect(contentRect('fill', 200, 100, 50, 50)).toEqual({ x: 0, y: 0, width: 200, height: 100 });
    expect(contentRect('contain', 200, 100, 50, 50)).toEqual({ x: 50, y: 0, width: 100, height: 100 });
    expect(contentRect('cover', 200, 100, 50, 50)).toEqual({ x: 0, y: -50, width: 200, height: 200 });
    expect(contentRect('contain', 200, 100, 0, 0)).toEqual({ x: 0, y: 0, width: 200, height: 100 });
  });
});

describe('édition de la déformation', () => {
  it('ne s’active que sur une image, avec un maillage par défaut', () => {
    const { project, layer } = projectWithImage();
    expect(enableDeform(layer, 0.5).deform).toEqual({ mesh: { cols: 5, rows: 10, trim: false }, deformers: [] });
    const text = createTextLayer(project.stage, { start: 0, end: 10 });
    expect(enableDeform(text, 1)).toBe(text);
    expect(removeDeform(enableDeform(layer, 1)).deform).toBeUndefined();
  });

  it('déplace des sommets depuis l’état de début du geste, sans cumul', () => {
    const { layer } = projectWithImage();
    const l0 = enableDeform(layer, 1);
    const base = l0.deform!.offsets;
    let l = offsetVertices(l0, base, [0, 1], 0.05, 0);
    l = offsetVertices(l, base, [0, 1], 0.1, 0.02); // même geste, position suivante
    expect(l.deform!.offsets!.slice(0, 4)).toEqual([0.1, 0.02, 0.1, 0.02]);
    expect(resetVertices(l, [0]).deform!.offsets!.slice(0, 4)).toEqual([0, 0, 0.1, 0.02]);
    expect(resetVertices(l).deform!.offsets).toBeUndefined();
  });

  it('gère les points souples (ajout, réglage, retrait) et la réinitialisation', () => {
    const { layer } = projectWithImage();
    const { layer: l1, id } = addSoftDeformer(enableDeform(layer, 1), 0.5, 0.4);
    expect(id).toBeDefined();
    const l2 = updateSoftDeformer(l1, id!, { dx: 0.123456, radius: 99 });
    expect(l2.deform!.deformers[0]).toMatchObject({ dx: 0.1235, radius: 2 });
    expect(removeDeformer(l2, id!).deform!.deformers).toEqual([]);
    expect(resetDeform(offsetVertices(l2, undefined, [3], 0.1, 0.1)).deform).toEqual({ mesh: l2.deform!.mesh, deformers: [] });
  });

  it('change la densité en conservant la forme, et efface le découpage obsolète', () => {
    const { layer } = projectWithImage();
    let l = enableDeform(layer, 1);
    l = setMeshCull(l, true, [0, 1]);
    l = offsetVertices(l, undefined, [0], 0.2, 0);
    l = setMeshDensity(l, 20, 20);
    expect(l.deform!.mesh).toEqual({ cols: 20, rows: 20, trim: true });
    expect(l.deform!.offsets).toHaveLength(21 * 21 * 2);
    expect(l.deform!.offsets![0]).toBeCloseTo(0.2);
  });

  it('la duplication d’un calque copie sa déformation sans la partager', () => {
    const { project, layer } = projectWithImage();
    const seq = { ...project.sequences[0]!, layers: [offsetVertices(enableDeform(layer, 1), undefined, [0], 0.1, 0)] };
    const { sequence, layer: copy } = duplicateLayer(seq, layer.id);
    expect(copy!.deform).toEqual(sequence.layers[0]!.deform);
    expect(copy!.deform).not.toBe(sequence.layers[0]!.deform);
  });
});

describe('persistance et version du format', () => {
  it('un projet sans déformation reste en version 1', () => {
    const { project } = projectWithImage();
    expect(requiredFormatVersion(project)).toBe(1);
    expect(roundTrip(project).version).toBe(1);
  });

  it('un projet avec déformation passe en version 2 et la restitue à l’identique', () => {
    const { project, layer } = projectWithImage();
    let l = enableDeform(layer, 0.5);
    l = offsetVertices(l, undefined, [0, 7], 0.05, -0.02);
    l = setMeshCull(l, true, [3, 1]);
    l = addSoftDeformer(l, 0.3, 0.6).layer;
    l = updateSoftDeformer(l, l.deform!.deformers[0]!.id, { dx: 0.1, dy: -0.1 });
    project.sequences[0]!.layers[0] = l;
    const saved = withFormatVersion(project);
    expect(saved.version).toBe(2);
    const parsed = roundTrip(project);
    expect(parsed.version).toBe(2);
    expect(parsed.sequences[0]!.layers[0]!.deform).toEqual({ ...l.deform, mesh: { ...l.deform!.mesh, cull: [1, 3] } });
  });

  it('revient en version 1 quand la dernière déformation est retirée', () => {
    const { project, layer } = projectWithImage();
    project.sequences[0]!.layers[0] = enableDeform(layer, 1);
    const v2 = withFormatVersion(project);
    v2.sequences[0]!.layers[0] = removeDeform(v2.sequences[0]!.layers[0]!);
    expect(withFormatVersion(v2).version).toBe(1);
  });

  it('lit toujours les projets v1 existants, refuse une version future', () => {
    const { project } = projectWithImage();
    const v1 = JSON.parse(JSON.stringify({ ...project, version: 1 }));
    expect(() => parseProject(v1)).not.toThrow();
    expect(() => parseProject({ ...v1, version: 3 })).toThrow(ProjectValidationError);
  });

  it('signale des déplacements incohérents avec la grille', () => {
    const { project, layer } = projectWithImage();
    project.sequences[0]!.layers[0] = { ...layer, deform: { mesh: { cols: 2, rows: 2, trim: false }, offsets: [0.1, 0.2], deformers: [] } };
    expect(() => roundTrip(project)).toThrow(/offsets/);
  });

  it('ignore une déformation posée sur un calque non image', () => {
    const { project } = projectWithImage();
    const text = createTextLayer(project.stage, { start: 0, end: 10 });
    project.sequences[0]!.layers.push({ ...text, deform: { mesh: { cols: 2, rows: 2, trim: false }, deformers: [] } } as Layer);
    const parsed = roundTrip(project);
    expect(parsed.sequences[0]!.layers[1]!.deform).toBeUndefined();
    expect(parsed.version).toBe(1);
  });
});
