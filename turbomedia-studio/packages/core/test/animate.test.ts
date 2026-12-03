import { describe, expect, it } from 'vitest';
import {
  addBone,
  addClip,
  addSoftDeformer,
  applyEasing,
  boneChannel,
  boneEnds,
  boneWorlds,
  buildMeshGeometry,
  channelLabel,
  ClipMixer,
  clipLocalTime,
  createLayerForAsset,
  createProject,
  cubicBezier,
  deformKeyframeTimes,
  enableRig,
  evaluateDeform,
  findClip,
  keyframeTimes,
  moveKeyframesAt,
  moveLayerInTime,
  parseDeformChannel,
  parseProject,
  ProjectValidationError,
  removeBone,
  removeClip,
  removeDeformer,
  removeKeyframesAt,
  requiredFormatVersion,
  sampleClip,
  sampleDeformAt,
  sampleTrack,
  setAutoplayClip,
  setClipValues,
  setDeformValues,
  setKeyframeEase,
  setKeyframesEaseAt,
  softChannel,
  stringifyProject,
  toggleDeformKeyframe,
  toggleKeyframe,
  updateClip,
  withFormatVersion,
  type AnimationClip,
  type Layer,
  type LayerDeform,
  type Project,
} from '../src';

const ASSET = { id: 'a1', type: 'image' as const, name: 'perso', src: 'assets/a1.png', width: 400, height: 400 };

/** Calque riggé : un bras (épaule → coude) et un avant-bras, plus un point souple. */
function animatedLayer(): { project: Project; layer: Layer; arm: string; forearm: string; soft: string } {
  const project = createProject({ title: 'Anim' });
  project.assets.push(ASSET);
  let layer = enableRig(createLayerForAsset(ASSET, project.stage, { start: 0, end: 10_000 }), 1);
  const arm = addBone(layer, { x: 0.2, y: 0.5 }, { x: 0.5, y: 0.5 });
  const forearm = addBone(arm.layer, { x: 0.5, y: 0.5 }, { x: 0.8, y: 0.5 }, arm.id);
  const soft = addSoftDeformer(forearm.layer, 0.5, 0.2, 0.2);
  layer = soft.layer;
  project.sequences[0]!.layers.push(layer);
  return { project, layer, arm: arm.id!, forearm: forearm.id!, soft: soft.id! };
}

const rot = (id: string) => boneChannel(id, 'rotation');

describe('courbe de Bézier (comme cubic-bezier en CSS)', () => {
  it('valeurs de référence', () => {
    expect(cubicBezier([0, 0, 1, 1], 0.3)).toBeCloseTo(0.3, 5); // linéaire
    expect(cubicBezier([0.25, 0.1, 0.25, 1], 0.5)).toBeCloseTo(0.8024, 3); // « ease » de CSS
    expect(cubicBezier([0.42, 0, 1, 1], 0.5)).toBeCloseTo(0.3153, 3); // « ease-in » de CSS
    expect(cubicBezier([0.5, 0, 0.5, 1], 0)).toBe(0);
    expect(cubicBezier([0.5, 0, 0.5, 1], 1)).toBe(1);
  });

  it('dépassement (y hors de [0, 1]) et monotonie en x', () => {
    const overshoot: [number, number, number, number] = [0.3, 1.6, 0.6, 1];
    expect(Math.max(...[0.5, 0.6, 0.7].map((x) => cubicBezier(overshoot, x)))).toBeGreaterThan(1);
    let previous = -Infinity;
    for (let x = 0; x <= 1; x += 0.05) {
      const y = cubicBezier([0.7, 0, 0.3, 1], x);
      expect(y).toBeGreaterThanOrEqual(previous - 1e-9);
      previous = y;
    }
  });

  it('interpolation d’une piste par la courbe de la clé de départ', () => {
    const keys = [
      { t: 0, v: 0, ease: 'bezier' as const, bezier: [0.25, 0.1, 0.25, 1] as [number, number, number, number] },
      { t: 1000, v: 100, ease: 'linear' as const },
    ];
    expect(sampleTrack(keys, 500, 0)).toBeCloseTo(80.24, 1);
    expect(applyEasing('bezier', 0.5)).toBeCloseTo(0.8024, 3); // courbe par défaut
  });

  it('une clé « bezier » rend le projet version 2 ; relue à l’identique', () => {
    const project = createProject({ title: 'b' });
    const layer = createLayerForAsset(ASSET, project.stage, { start: 0, end: 1000 });
    project.assets.push(ASSET);
    let animated = toggleKeyframe(toggleKeyframe(layer, 'x', 0), 'x', 500);
    animated = setKeyframeEase(animated, 'x', 0, 'bezier', [0.1, 0.7, 0.4, 1.3]);
    project.sequences[0]!.layers.push(animated);
    expect(requiredFormatVersion(project)).toBe(2);
    const back = parseProject(JSON.parse(stringifyProject(project)));
    expect(back.version).toBe(2);
    expect(back.sequences[0]!.layers[0]!.tracks.x![0]).toMatchObject({ ease: 'bezier', bezier: [0.1, 0.7, 0.4, 1.3] });
    // Repasser en courbe prédéfinie retire la courbe personnalisée.
    expect(setKeyframeEase(animated, 'x', 0, 'linear').tracks.x![0]!.bezier).toBeUndefined();
  });
});

describe('images clés des os et des points souples (test C)', () => {
  it('plusieurs clés sur la rotation d’un os : interpolation continue dans le temps', () => {
    let { layer, forearm } = animatedLayer();
    layer = toggleDeformKeyframe(layer, rot(forearm), 0); // clé à 0 s, valeur courante (0°)
    layer = setDeformValues(layer, { [rot(forearm)]: 90 }, 2000); // canal animé : crée la clé à 2 s
    layer = setDeformValues(layer, { [rot(forearm)]: 30 }, 3000);
    const keys = layer.deform!.tracks![rot(forearm)]!;
    expect(keys.map((k) => [k.t, k.v])).toEqual([
      [0, 0],
      [2000, 90],
      [3000, 30],
    ]);
    // Courbe linéaire pour lire les valeurs ; la pose de base n'a pas changé.
    layer = { ...layer, deform: setKeyframesEaseAt({ ...layer, deform: layer.deform } as Layer, 0, 'linear').deform };
    expect(layer.deform!.skeleton!.pose).toBeUndefined();
    const at = (t: number) => sampleDeformAt(layer.deform!, t).skeleton!.pose![forearm]!.rotation!;
    expect(at(1000)).toBeCloseTo(45);
    expect(at(2500)).toBeGreaterThan(30);
    expect(at(2500)).toBeLessThan(90);
    expect(at(5000)).toBe(30);
    // L'extrémité de l'avant-bras se déplace continûment : entre deux images à 60 i/s, au plus 0,02 hauteur
    // d'image (8 px sur ce calque de 400 px) au moment le plus rapide de l'animation — pas de saut.
    const tip = (t: number) => {
      const s = sampleDeformAt(layer.deform!, t).skeleton!;
      return boneEnds(boneWorlds(s, true)[1]!, s.bones[1]!.length).tail;
    };
    for (let t = 0; t < 3000; t += 17) {
      const a = tip(t);
      const b = tip(t + 17);
      expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeLessThan(0.02);
    }
  });

  it('le maillage rendu suit l’animation (repos à 0 s, déformé ensuite)', () => {
    let { layer, forearm } = animatedLayer();
    layer = toggleDeformKeyframe(layer, rot(forearm), 0);
    layer = setDeformValues(layer, { [rot(forearm)]: 60 }, 1000);
    const g = buildMeshGeometry(layer.deform!.mesh);
    const rest = evaluateDeform(layer.deform!, g, 1);
    const at0 = evaluateDeform(sampleDeformAt(layer.deform!, 0), g, 1);
    const at1 = evaluateDeform(sampleDeformAt(layer.deform!, 1000), g, 1);
    expect(Array.from(at0)).toEqual(Array.from(rest));
    expect(Array.from(at1)).not.toEqual(Array.from(rest));
  });

  it('sans clé, une modification change la base ; retirer la dernière clé fige la valeur', () => {
    let { layer, forearm, soft } = animatedLayer();
    layer = setDeformValues(layer, { [rot(forearm)]: 20, [softChannel(soft, 'dx')]: 0.1 }, 500);
    expect(layer.deform!.tracks).toBeUndefined();
    expect(layer.deform!.skeleton!.pose![forearm]!.rotation).toBe(20);
    expect(layer.deform!.deformers[0]!.dx).toBe(0.1);
    layer = toggleDeformKeyframe(layer, rot(forearm), 0);
    layer = setDeformValues(layer, { [rot(forearm)]: 80 }, 1000);
    layer = toggleDeformKeyframe(layer, rot(forearm), 0);
    layer = toggleDeformKeyframe(layer, rot(forearm), 1000);
    expect(layer.deform!.tracks).toBeUndefined();
    expect(layer.deform!.skeleton!.pose![forearm]!.rotation).toBe(80);
  });

  it('les points souples s’animent aussi', () => {
    let { layer, soft } = animatedLayer();
    const dy = softChannel(soft, 'dy');
    layer = toggleDeformKeyframe(layer, dy, 0);
    layer = setDeformValues(layer, { [dy]: -0.2 }, 1000);
    expect(sampleDeformAt(layer.deform!, 1000).deformers[0]!.dy).toBe(-0.2);
    expect(channelLabel(layer.deform!, dy)).toBe('Point souple 1 · Y');
  });

  it('la timeline existante voit, déplace, supprime et décale ces clés', () => {
    let { layer, forearm } = animatedLayer();
    layer = toggleDeformKeyframe(layer, rot(forearm), 400);
    layer = toggleKeyframe(layer, 'opacity', 400);
    expect(keyframeTimes(layer)).toEqual([400]);
    layer = moveKeyframesAt(layer, 400, 900);
    expect(deformKeyframeTimes(layer.deform)).toEqual([900]);
    expect(layer.tracks.opacity![0]!.t).toBe(900);
    const moved = moveLayerInTime(layer, 1000);
    expect(deformKeyframeTimes(moved.deform)).toEqual([1900]);
    layer = removeKeyframesAt(layer, 900);
    expect(keyframeTimes(layer)).toEqual([]);
    expect(layer.deform!.tracks).toBeUndefined();
  });

  it('supprimer un os ou un point souple oublie ses clés (timeline et clips)', () => {
    let { layer, forearm, soft } = animatedLayer();
    layer = toggleDeformKeyframe(layer, rot(forearm), 0);
    layer = toggleDeformKeyframe(layer, softChannel(soft, 'dx'), 0);
    const clip = addClip(layer);
    layer = setClipValues(clip.layer, clip.id!, { [rot(forearm)]: 10 }, 0);
    layer = removeBone(layer, forearm);
    expect(Object.keys(layer.deform!.tracks!)).toEqual([softChannel(soft, 'dx')]);
    expect(layer.deform!.clips![0]!.tracks).toEqual({});
    layer = removeDeformer(layer, soft);
    expect(layer.deform!.tracks).toBeUndefined();
  });

  it('canaux : écriture et lecture', () => {
    expect(parseDeformChannel(boneChannel('a-b-c', 'x'))).toEqual({ kind: 'bone', id: 'a-b-c', prop: 'x' });
    expect(parseDeformChannel('soft:z:dy')).toEqual({ kind: 'soft', id: 'z', prop: 'dy' });
    expect(parseDeformChannel('bone:z:scale')).toBeNull();
    expect(parseDeformChannel('nimporte')).toBeNull();
  });

  it('sans clé, la déformation échantillonnée est le même objet (rien à redessiner) ; mémorisée par instant', () => {
    let { layer, forearm } = animatedLayer();
    expect(sampleDeformAt(layer.deform!, 500)).toBe(layer.deform);
    layer = toggleDeformKeyframe(layer, rot(forearm), 0);
    expect(sampleDeformAt(layer.deform!, 500)).toBe(sampleDeformAt(layer.deform!, 500));
  });
});

describe('clips', () => {
  function withClip(): { layer: Layer; clip: AnimationClip; forearm: string } {
    let { layer, forearm } = animatedLayer();
    const added = addClip(layer, 'Salut');
    layer = setClipValues(added.layer, added.id!, { [rot(forearm)]: 0 }, 0);
    layer = setClipValues(layer, added.id!, { [rot(forearm)]: 40 }, 1000);
    layer = setClipValues(layer, added.id!, { [rot(forearm)]: 0 }, 2000);
    layer = { ...layer, deform: { ...layer.deform!, clips: layer.deform!.clips!.map((c) => ({ ...c, tracks: Object.fromEntries(Object.entries(c.tracks).map(([ch, keys]) => [ch, keys.map((k) => ({ ...k, ease: 'linear' as const }))])) })) } };
    return { layer, clip: findClip(layer.deform, 'Salut')!, forearm };
  }

  it('création, réglages, clip de fond, suppression', () => {
    let { layer, clip } = withClip();
    expect(clip).toMatchObject({ name: 'Salut', duration: 2000, loop: true, speed: 1 });
    layer = updateClip(layer, clip.id, { duration: 1500, loop: false, speed: 50 });
    expect(findClip(layer.deform, clip.id)).toMatchObject({ duration: 1500, loop: false, speed: 10 });
    layer = setAutoplayClip(layer, clip.id);
    expect(layer.deform!.autoplayClipId).toBe(clip.id);
    layer = removeClip(layer, clip.id);
    expect(layer.deform!.clips).toBeUndefined();
    expect(layer.deform!.autoplayClipId).toBeUndefined();
  });

  it('temps local : boucle, ou arrêt sur la dernière image', () => {
    expect(clipLocalTime({ duration: 1000, loop: true }, 2500)).toBe(500);
    expect(clipLocalTime({ duration: 1000, loop: false }, 2500)).toBe(1000);
  });

  it('valeurs échantillonnées sur le temps du clip', () => {
    const { layer, clip, forearm } = withClip();
    expect(sampleClip(clip, 500, layer.deform!).get(rot(forearm))).toBeCloseTo(20);
  });
});

describe('mélangeur de clips (lecture, boucle, vitesse, pause, transitions)', () => {
  const ch = 'bone:b:rotation';
  const deform = { mesh: { cols: 2, rows: 2, trim: false }, deformers: [], skeleton: { aspect: 1, bones: [{ id: 'b', name: 'b', x: 0, y: 0, rotation: 0, length: 0.1 }] } } as LayerDeform;
  const clip = (id: string, v: number, extra: Partial<AnimationClip> = {}): AnimationClip => ({
    id,
    name: id,
    duration: 1000,
    loop: true,
    speed: 1,
    blendIn: 0,
    tracks: {
      [ch]: [
        { t: 0, v: 0, ease: 'linear' },
        { t: 1000, v, ease: 'linear' },
      ],
    },
    ...extra,
  });
  const value = (m: ClipMixer, base = 0) => m.values(deform, () => base).get(ch);

  it('lecture en boucle, vitesse, pause/reprise', () => {
    const m = new ClipMixer();
    m.play(clip('a', 100));
    m.advance(250);
    expect(value(m)).toBeCloseTo(25);
    m.advance(1000); // boucle
    expect(value(m)).toBeCloseTo(25);
    m.setSpeed(2);
    m.advance(250);
    expect(value(m)).toBeCloseTo(75);
    m.pause();
    expect(m.active).toBe(false);
    m.advance(500);
    expect(value(m)).toBeCloseTo(75);
    m.resume();
    expect(m.active).toBe(true);
  });

  it('transition : fondu enchaîné entre deux clips', () => {
    const m = new ClipMixer();
    m.play(clip('a', 0, { tracks: { [ch]: [{ t: 0, v: 10, ease: 'linear' }] } }));
    m.play(clip('b', 0, { tracks: { [ch]: [{ t: 0, v: 30, ease: 'linear' }] } }), { transition: 400 });
    expect(value(m)).toBeCloseTo(10);
    m.advance(200);
    expect(value(m)).toBeCloseTo(20, 0);
    m.advance(200);
    expect(value(m)).toBeCloseTo(30);
    expect(m.current?.id).toBe('b');
  });

  it('arrêt : retour en fondu aux valeurs de la timeline ; canal non animé par le clip intact', () => {
    const m = new ClipMixer();
    m.play(clip('a', 0, { tracks: { [ch]: [{ t: 0, v: 50, ease: 'linear' }] } }));
    m.stop({ transition: 100 });
    m.advance(50);
    expect(value(m, 10)).toBeCloseTo(30);
    m.advance(60);
    expect(value(m, 10)).toBeUndefined();
    expect(m.active).toBe(false);
  });

  it('un clip non bouclé se termine (événement), puis cède la place au clip de fond', () => {
    const idle = clip('idle', 5);
    const m = new ClipMixer(() => idle);
    m.play(clip('wave', 100, { loop: false, blendIn: 0 }));
    expect(m.advance(600)).toEqual([]);
    expect(m.advance(600)).toEqual([{ clipId: 'wave' }]);
    expect(m.current?.id).toBe('idle');
  });

  it('sans clip de fond, la fin d’un clip rend la main à la timeline', () => {
    const m = new ClipMixer();
    m.play(clip('wave', 100, { loop: false }));
    m.advance(1500);
    m.advance(1);
    expect(m.active).toBe(false);
    expect(value(m)).toBeUndefined();
  });
});

describe('persistance de l’animation', () => {
  function animatedProject(): Project {
    const { project, forearm, soft } = animatedLayer();
    let layer = project.sequences[0]!.layers[0]!;
    layer = toggleDeformKeyframe(layer, rot(forearm), 0);
    layer = setDeformValues(layer, { [rot(forearm)]: 45 }, 1500);
    layer = setKeyframesEaseAt(layer, 0, 'bezier', [0.3, 0, 0.2, 1]);
    const clip = addClip(layer, 'Respiration');
    layer = setClipValues(clip.layer, clip.id!, { [softChannel(soft, 'dy')]: 0.03 }, 1000);
    layer = setAutoplayClip(layer, clip.id);
    project.sequences[0]!.layers[0] = layer;
    return project;
  }

  it('pistes, courbes, clips et clip de fond relus à l’identique', () => {
    const project = animatedProject();
    const back = parseProject(JSON.parse(stringifyProject(project)));
    expect(back.sequences[0]!.layers[0]!.deform).toEqual(project.sequences[0]!.layers[0]!.deform);
  });

  it('tolérant pour un canal orphelin, strict pour un id de clip en double', () => {
    const json = JSON.parse(JSON.stringify(withFormatVersion(animatedProject())));
    const deform = json.sequences[0].layers[0].deform;
    deform.tracks['bone:fantome:rotation'] = [{ t: 0, v: 1, ease: 'linear' }];
    deform.tracks['pas-un-canal'] = [{ t: 0, v: 1, ease: 'linear' }];
    expect(Object.keys(parseProject(json).sequences[0]!.layers[0]!.deform!.tracks!)).toHaveLength(1);
    deform.clips.push({ ...deform.clips[0] });
    expect(() => parseProject(json)).toThrow(ProjectValidationError);
  });
});
