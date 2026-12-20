import { describe, expect, it } from 'vitest';
import {
  copyLayerStyle,
  createLayerForAsset,
  createProject,
  mediaLoopMode,
  MIN_SECTION_LOOP_MS,
  parseProject,
  pasteLayerStyle,
  sectionLoopPosition,
  withMediaLoopMode,
  type Asset,
  type Layer,
  type Project,
} from '../src';

const sound: Asset = { id: 'snd', type: 'audio', name: 'ambiance', src: 'assets/ambiance.mp3' };

function audioLayer(patch: Partial<Layer> = {}): { project: Project; layer: Layer } {
  const project = createProject({ title: 'Boucles' });
  project.assets.push(sound);
  const layer: Layer = { ...createLayerForAsset(sound, project.stage, { start: 0, end: 10_000 }), ...patch };
  project.sequences[0] = { ...project.sequences[0]!, duration: 10_000, layers: [layer] };
  return { project, layer };
}

const roundTrip = (project: Project) => parseProject(JSON.parse(JSON.stringify(project))).sequences[0]!.layers[0]!;

describe('Mode de lecture des médias (simple / boucle / boucle de section)', () => {
  it('se déduit de `loop` pour les anciens projets, `section` prime', () => {
    const { layer } = audioLayer();
    expect(mediaLoopMode(layer)).toBe('simple');
    expect(mediaLoopMode({ ...layer, loop: true })).toBe('loop');
    expect(mediaLoopMode({ ...layer, loopMode: 'section' })).toBe('section');
  });

  it('withMediaLoopMode garde `loop` cohérent et n’écrit `loopMode` que pour `section`', () => {
    const { layer } = audioLayer();
    const section = withMediaLoopMode(layer, 'section');
    expect(section).toMatchObject({ loop: false, loopMode: 'section' });
    const looped = withMediaLoopMode(section, 'loop');
    expect(looped.loop).toBe(true);
    expect('loopMode' in looped).toBe(false);
    const simple = withMediaLoopMode(looped, 'simple');
    expect(simple.loop).toBe(false);
    expect('loopMode' in simple).toBe(false);
    expect(layer.loop).toBe(false); // copie : le calque d'origine n'est pas modifié
  });

  it('aller-retour JSON : `section` conservé ; simple/boucle s’enregistrent comme avant (sans `loopMode`)', () => {
    const section = audioLayer();
    section.project.sequences[0]!.layers[0] = withMediaLoopMode(section.layer, 'section');
    expect(mediaLoopMode(roundTrip(section.project))).toBe('section');

    const looped = audioLayer({ loop: true });
    const parsed = roundTrip(looped.project);
    expect(mediaLoopMode(parsed)).toBe('loop');
    expect('loopMode' in parsed).toBe(false);
  });

  it('lecture tolérante : `loop`/`simple` écrits à la main sont ramenés sur le booléen, l’inconnu est ignoré', () => {
    const { project } = audioLayer({ loop: true });
    const raw = JSON.parse(JSON.stringify(project));
    raw.sequences[0].layers[0].loopMode = 'simple';
    expect(mediaLoopMode(parseProject(raw).sequences[0]!.layers[0]!)).toBe('simple');
    raw.sequences[0].layers[0].loopMode = 'ping-pong';
    const parsed = parseProject(raw).sequences[0]!.layers[0]!;
    expect(mediaLoopMode(parsed)).toBe('loop');
    expect(parsed.loopMode).toBeUndefined();
    raw.sequences[0].layers[0].loopMode = 'section'; // `section` l'emporte sur un `loop: true` incohérent
    expect(parseProject(raw).sequences[0]!.layers[0]!).toMatchObject({ loop: false, loopMode: 'section' });
  });

  it('fait partie de la mise en page copiée/collée, et un style sans boucle de section l’efface', () => {
    const source = withMediaLoopMode(audioLayer().layer, 'section');
    const target = audioLayer().layer;
    expect(mediaLoopMode(pasteLayerStyle(target, copyLayerStyle(source)))).toBe('section');
    expect(mediaLoopMode(pasteLayerStyle(source, copyLayerStyle(target)))).toBe('simple');
  });
});

describe('sectionLoopPosition', () => {
  const stops = [2000, 5000, 10_000];
  const section = (patch: Partial<Layer> = {}) => withMediaLoopMode(audioLayer(patch).layer, 'section');

  it('rejoue la section entre le point d’arrêt précédent et celui où la séquence attend', () => {
    const layer = section();
    expect(sectionLoopPosition(layer, stops, 5000, 0)).toEqual({ t: 2000, cycle: 0 });
    expect(sectionLoopPosition(layer, stops, 5000, 1000)).toEqual({ t: 3000, cycle: 0 });
    expect(sectionLoopPosition(layer, stops, 5000, 3500)).toEqual({ t: 2500, cycle: 1 });
    expect(sectionLoopPosition(layer, stops, 5000, 6000)).toEqual({ t: 2000, cycle: 2 });
  });

  it('premier point d’arrêt : la section part du début de la séquence', () => {
    expect(sectionLoopPosition(section(), stops, 2000, 500)).toEqual({ t: 500, cycle: 0 });
  });

  it('calque qui commence après le point d’arrêt précédent : la section part du début du calque', () => {
    expect(sectionLoopPosition(section({ start: 3000 }), stops, 5000, 2500)).toEqual({ t: 3500, cycle: 1 });
  });

  it('calque qui finit pile sur le point d’arrêt : il boucle quand même', () => {
    expect(sectionLoopPosition(section({ end: 5000 }), stops, 5000, 100)).toEqual({ t: 2100, cycle: 0 });
  });

  it('pas de boucle : autre mode, calque masqué, absent au point d’arrêt, ou section trop courte', () => {
    const { layer } = audioLayer();
    expect(sectionLoopPosition(layer, stops, 5000, 0)).toBeNull();
    expect(sectionLoopPosition({ ...layer, loop: true }, stops, 5000, 0)).toBeNull();
    expect(sectionLoopPosition(section({ visible: false }), stops, 5000, 0)).toBeNull();
    expect(sectionLoopPosition(section({ end: 4000 }), stops, 5000, 0)).toBeNull();
    expect(sectionLoopPosition(section({ start: 5000 }), stops, 5000, 0)).toBeNull();
    expect(sectionLoopPosition(section({ start: 5000 - MIN_SECTION_LOOP_MS + 1 }), stops, 5000, 0)).toBeNull();
    expect(sectionLoopPosition(section({ start: 5000 - MIN_SECTION_LOOP_MS }), stops, 5000, 0)).not.toBeNull();
  });
});
