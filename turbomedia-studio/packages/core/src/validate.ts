import {
  defaultBorder,
  defaultCover,
  defaultGroupProps,
  defaultLayerProps,
  defaultMask,
  defaultPanel,
  defaultRough,
  defaultShape,
  DEFAULT_AUDIO_EFFECTS,
  DEFAULT_TEXT,
} from './factory';
import { layersBox } from './group';
import { normalizeShots } from './shots';
import {
  ANIMATABLE_PROPS,
  ASSET_TYPES,
  AUDIO_FILTER_TYPES,
  BORDER_STYLES,
  EASINGS,
  FITS,
  FORMAT_ID,
  FORMAT_VERSION,
  LAYER_KINDS,
  MASK_MODES,
  PANEL_SHAPE_KINDS,
  SHAPE_KINDS,
  TEXT_ALIGNS,
  type Asset,
  type AssetReplacement,
  type AudioEffects,
  type Border,
  type Cover,
  type CustomFont,
  type Group,
  type Keyframe,
  type Layer,
  type Marker,
  type Mask,
  type MotionPath,
  type PanelContent,
  type Project,
  type RoughContent,
  type RoughStroke,
  type Sequence,
  type Shape,
  type Shot,
  type Stage,
  type TextContent,
  type Tracks,
} from './types';

export class ProjectValidationError extends Error {
  constructor(
    readonly path: string,
    reason: string,
  ) {
    super(`${path} : ${reason}`);
    this.name = 'ProjectValidationError';
  }
}

type Obj = Record<string, unknown>;

/** Lecteur typé d'un objet JSON, qui situe chaque erreur par son chemin. */
class Reader {
  constructor(
    private readonly value: Obj,
    readonly path: string,
  ) {}

  static of(value: unknown, path: string): Reader {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new ProjectValidationError(path, 'objet attendu');
    }
    return new Reader(value as Obj, path);
  }

  private fail(key: string, reason: string): never {
    throw new ProjectValidationError(`${this.path}.${key}`, reason);
  }

  string(key: string, fallback?: string): string {
    const v = this.value[key];
    if (v === undefined && fallback !== undefined) return fallback;
    if (typeof v !== 'string') this.fail(key, 'chaîne attendue');
    return v;
  }

  optionalString(key: string): string | undefined {
    return this.value[key] === undefined ? undefined : this.string(key);
  }

  number(key: string, fallback?: number): number {
    const v = this.value[key];
    if (v === undefined && fallback !== undefined) return fallback;
    if (typeof v !== 'number' || !Number.isFinite(v)) this.fail(key, 'nombre fini attendu');
    return v;
  }

  optionalNumber(key: string): number | undefined {
    return this.value[key] === undefined ? undefined : this.number(key);
  }

  boolean(key: string, fallback: boolean): boolean {
    const v = this.value[key];
    if (v === undefined) return fallback;
    if (typeof v !== 'boolean') this.fail(key, 'booléen attendu');
    return v;
  }

  oneOf<T extends string>(key: string, allowed: readonly T[], fallback?: T): T {
    const v = this.string(key, fallback);
    if (!(allowed as readonly string[]).includes(v)) this.fail(key, `valeur parmi ${allowed.join(', ')} attendue`);
    return v as T;
  }

  array<T>(key: string, parse: (item: unknown, path: string) => T, fallback?: T[]): T[] {
    const v = this.value[key];
    if (v === undefined && fallback !== undefined) return fallback;
    if (!Array.isArray(v)) this.fail(key, 'tableau attendu');
    return v.map((item, i) => parse(item, `${this.path}.${key}[${i}]`));
  }

  child(key: string): Reader | undefined {
    const v = this.value[key];
    return v === undefined ? undefined : Reader.of(v, `${this.path}.${key}`);
  }

  raw(key: string): unknown {
    return this.value[key];
  }
}

function parseStage(r: Reader): Stage {
  return {
    width: Math.max(1, r.number('width')),
    height: Math.max(1, r.number('height')),
    background: r.string('background', '#000000'),
  };
}

function parseAssetReplacement(value: unknown, path: string): AssetReplacement {
  const r = Reader.of(value, path);
  return { originalName: r.string('originalName', ''), backup: r.string('backup', ''), replacedAt: r.string('replacedAt', '') };
}

function parseAsset(value: unknown, path: string): Asset {
  const r = Reader.of(value, path);
  const asset: Asset = {
    id: r.string('id'),
    type: r.oneOf('type', ASSET_TYPES),
    name: r.string('name', ''),
    src: r.string('src'),
  };
  const width = r.optionalNumber('width');
  const height = r.optionalNumber('height');
  const duration = r.optionalNumber('duration');
  const originalName = r.optionalString('originalName');
  const history = r.array('history', parseAssetReplacement, []);
  if (width !== undefined) asset.width = width;
  if (height !== undefined) asset.height = height;
  if (duration !== undefined) asset.duration = duration;
  if (originalName !== undefined) asset.originalName = originalName;
  if (history.length > 0) asset.history = history;
  return asset;
}

function parseCustomFont(value: unknown, path: string): CustomFont {
  const r = Reader.of(value, path);
  return { id: r.string('id'), name: r.string('name', ''), fontFamily: r.string('fontFamily'), src: r.string('src') };
}

/** Tolérant plutôt que strict : une couverture dont l'asset a disparu est simplement ignorée (pas de rejet du projet). */
function parseCover(r: Reader | undefined, assetIds: Set<string>): Cover | undefined {
  if (!r) return undefined;
  const assetId = r.string('assetId', '');
  if (!assetId || !assetIds.has(assetId)) return undefined;
  const fallback = defaultCover(assetId);
  const durationMs = Math.max(1, r.number('durationMs', fallback.durationMs));
  return {
    assetId,
    useAsIntro: r.boolean('useAsIntro', fallback.useAsIntro),
    durationMs,
    fadeInMs: Math.min(durationMs, Math.max(0, r.number('fadeInMs', fallback.fadeInMs))),
    fadeOutMs: Math.min(durationMs, Math.max(0, r.number('fadeOutMs', fallback.fadeOutMs))),
  };
}

function parseKeyframe(value: unknown, path: string): Keyframe {
  const r = Reader.of(value, path);
  return { t: Math.max(0, r.number('t')), v: r.number('v'), ease: r.oneOf('ease', EASINGS, 'linear') };
}

function parseTracks(r: Reader | undefined): Tracks {
  const tracks: Tracks = {};
  if (!r) return tracks;
  for (const prop of ANIMATABLE_PROPS) {
    if (r.raw(prop) === undefined) continue;
    const keys = r.array(prop, parseKeyframe).sort((a, b) => a.t - b.t);
    if (keys.length > 0) tracks[prop] = keys;
  }
  return tracks;
}

function parseText(r: Reader | undefined): TextContent {
  if (!r) return { ...DEFAULT_TEXT };
  return {
    text: r.string('text', DEFAULT_TEXT.text),
    fontFamily: r.string('fontFamily', DEFAULT_TEXT.fontFamily),
    fontSize: r.number('fontSize', DEFAULT_TEXT.fontSize),
    color: r.string('color', DEFAULT_TEXT.color),
    background: r.string('background', DEFAULT_TEXT.background),
    align: r.oneOf('align', TEXT_ALIGNS, DEFAULT_TEXT.align),
  };
}

function parseAudioEffects(r: Reader | undefined): AudioEffects | undefined {
  if (!r) return undefined;
  const eq = r.child('eq');
  const filter = r.child('filter');
  const compressor = r.child('compressor');
  const reverb = r.child('reverb');
  return {
    eq: {
      low: eq?.number('low', DEFAULT_AUDIO_EFFECTS.eq.low) ?? DEFAULT_AUDIO_EFFECTS.eq.low,
      mid: eq?.number('mid', DEFAULT_AUDIO_EFFECTS.eq.mid) ?? DEFAULT_AUDIO_EFFECTS.eq.mid,
      high: eq?.number('high', DEFAULT_AUDIO_EFFECTS.eq.high) ?? DEFAULT_AUDIO_EFFECTS.eq.high,
    },
    filter: {
      type: filter?.oneOf('type', AUDIO_FILTER_TYPES, DEFAULT_AUDIO_EFFECTS.filter.type) ?? DEFAULT_AUDIO_EFFECTS.filter.type,
      frequency: filter?.number('frequency', DEFAULT_AUDIO_EFFECTS.filter.frequency) ?? DEFAULT_AUDIO_EFFECTS.filter.frequency,
      resonance: filter?.number('resonance', DEFAULT_AUDIO_EFFECTS.filter.resonance) ?? DEFAULT_AUDIO_EFFECTS.filter.resonance,
    },
    compressor: {
      enabled: compressor?.boolean('enabled', DEFAULT_AUDIO_EFFECTS.compressor.enabled) ?? DEFAULT_AUDIO_EFFECTS.compressor.enabled,
      threshold: compressor?.number('threshold', DEFAULT_AUDIO_EFFECTS.compressor.threshold) ?? DEFAULT_AUDIO_EFFECTS.compressor.threshold,
      ratio: compressor?.number('ratio', DEFAULT_AUDIO_EFFECTS.compressor.ratio) ?? DEFAULT_AUDIO_EFFECTS.compressor.ratio,
      attack: compressor?.number('attack', DEFAULT_AUDIO_EFFECTS.compressor.attack) ?? DEFAULT_AUDIO_EFFECTS.compressor.attack,
      release: compressor?.number('release', DEFAULT_AUDIO_EFFECTS.compressor.release) ?? DEFAULT_AUDIO_EFFECTS.compressor.release,
    },
    reverb: {
      mix: reverb?.number('mix', DEFAULT_AUDIO_EFFECTS.reverb.mix) ?? DEFAULT_AUDIO_EFFECTS.reverb.mix,
      decay: reverb?.number('decay', DEFAULT_AUDIO_EFFECTS.reverb.decay) ?? DEFAULT_AUDIO_EFFECTS.reverb.decay,
    },
  };
}

function parseMotionPath(r: Reader | undefined): MotionPath | undefined {
  if (!r) return undefined;
  const d = r.string('d', '');
  return d ? { d } : undefined;
}

/** Accepte aussi l'ancien format (`strokes: string[]`, sans style propre) pour les projets déjà enregistrés. */
function parseRoughStroke(item: unknown, path: string, fallback: RoughContent): RoughStroke {
  if (typeof item === 'string') return { d: item, color: fallback.color, width: fallback.strokeWidth };
  const r = Reader.of(item, path);
  const stroke: RoughStroke = {
    d: r.string('d', ''),
    color: r.string('color', fallback.color),
    width: Math.max(0.5, r.number('width', fallback.strokeWidth)),
  };
  const widths = r.raw('widths');
  if (Array.isArray(widths) && widths.length > 0 && widths.every((w) => typeof w === 'number' && Number.isFinite(w))) {
    stroke.widths = widths.map((w) => Math.max(0, Math.min(1, w)));
  }
  return stroke;
}

function parseRough(r: Reader | undefined, stage: Stage): RoughContent {
  const fallback = defaultRough(stage);
  if (!r) return fallback;
  return {
    strokes: r.array('strokes', (item, p) => parseRoughStroke(item, p, fallback), fallback.strokes),
    width: r.number('width', fallback.width),
    height: r.number('height', fallback.height),
    color: r.string('color', fallback.color),
    strokeWidth: r.number('strokeWidth', fallback.strokeWidth),
    background: r.string('background', fallback.background),
  };
}

/** Sommets `[x,y]` (% 0–100) d'un polygone personnalisé (`kind: 'custom'`) ; `undefined` si absent ou invalide (moins de 3 points). */
function parsePoints(raw: unknown, path: string): [number, number][] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) throw new ProjectValidationError(path, 'tableau de points [x,y] attendu');
  const points = raw.map((p, i) => {
    if (!Array.isArray(p) || p.length !== 2 || typeof p[0] !== 'number' || typeof p[1] !== 'number') {
      throw new ProjectValidationError(`${path}[${i}]`, 'point [x,y] attendu');
    }
    return [p[0], p[1]] as [number, number];
  });
  return points.length >= 3 ? points : undefined;
}

function parseShape(r: Reader | undefined, fallback: Shape): Shape {
  if (!r) return fallback;
  const shape: Shape = {
    kind: r.oneOf('kind', SHAPE_KINDS, fallback.kind),
    x0: r.number('x0', fallback.x0),
    y0: r.number('y0', fallback.y0),
    x1: r.number('x1', fallback.x1),
    y1: r.number('y1', fallback.y1),
    corner: Math.max(0, r.number('corner', fallback.corner)),
    sides: Math.min(12, Math.max(3, r.number('sides', fallback.sides))),
    rotation: r.number('rotation', fallback.rotation),
  };
  const points = parsePoints(r.raw('points'), `${r.path}.points`) ?? fallback.points;
  if (points) shape.points = points;
  return shape;
}

function parseCrop(r: Reader | undefined): Shape | undefined {
  return r ? parseShape(r, defaultShape()) : undefined;
}

function parseBorder(r: Reader | undefined): Border | undefined {
  if (!r) return undefined;
  const fallback = defaultBorder();
  return {
    width: Math.max(0, r.number('width', fallback.width)),
    color: r.string('color', fallback.color),
    style: r.oneOf('style', BORDER_STYLES, fallback.style),
  };
}

function parseMask(r: Reader | undefined): Mask | undefined {
  if (!r) return undefined;
  const fallback = defaultMask();
  const mask: Mask = {
    kind: r.oneOf('kind', SHAPE_KINDS, fallback.kind),
    corner: Math.max(0, r.number('corner', fallback.corner)),
    sides: Math.min(12, Math.max(3, r.number('sides', fallback.sides))),
    rotation: r.number('rotation', fallback.rotation),
    mode: r.oneOf('mode', MASK_MODES, fallback.mode),
  };
  const points = parsePoints(r.raw('points'), `${r.path}.points`) ?? fallback.points;
  if (points) mask.points = points;
  const border = parseBorder(r.child('border')) ?? fallback.border;
  if (border) mask.border = border;
  return mask;
}

/**
 * Contenu d'un panneau. Une forme tracée sans tracé exploitable (`custom` sans 3 sommets, `freehand`
 * sans chemin) retombe sur un rectangle plutôt que de faire rejeter le projet.
 */
function parsePanel(r: Reader | undefined): PanelContent {
  const fallback = defaultPanel();
  if (!r) return fallback;
  const panel: PanelContent = {
    fill: r.string('fill', fallback.fill),
    kind: r.oneOf('kind', PANEL_SHAPE_KINDS, fallback.kind),
    corner: Math.max(0, r.number('corner', fallback.corner)),
    sides: Math.min(12, Math.max(3, r.number('sides', fallback.sides))),
    rotation: r.number('rotation', fallback.rotation),
  };
  const points = parsePoints(r.raw('points'), `${r.path}.points`);
  if (points) panel.points = points;
  const path = r.string('path', '');
  if (path) panel.path = path;
  if ((panel.kind === 'custom' && !panel.points) || (panel.kind === 'freehand' && !panel.path)) panel.kind = 'rect';
  // Bord absent du fichier = pas de bord (≠ valeur par défaut d'un nouveau panneau, qui en a un).
  const border = parseBorder(r.child('border'));
  if (border) panel.border = border;
  return panel;
}

function parseLayer(value: unknown, path: string, stage: Stage, assetIds: Set<string>, groupIds: Set<string>): Layer {
  const r = Reader.of(value, path);
  const kind = r.oneOf('kind', LAYER_KINDS);
  const defaults = defaultLayerProps(stage);
  const propsReader = r.child('props');
  const props = { ...defaults };
  for (const prop of ANIMATABLE_PROPS) props[prop] = propsReader?.number(prop, defaults[prop]) ?? defaults[prop];

  const start = Math.max(0, r.number('start', 0));
  const layer: Layer = {
    id: r.string('id'),
    name: r.string('name', kind),
    kind,
    start,
    end: Math.max(start + 1, r.number('end')),
    visible: r.boolean('visible', true),
    locked: r.boolean('locked', false),
    interactive: r.boolean('interactive', false),
    muted: r.boolean('muted', false),
    fit: r.oneOf('fit', FITS, 'fill'),
    mediaOffset: r.number('mediaOffset', 0),
    loop: r.boolean('loop', false),
    props,
    tracks: parseTracks(r.child('tracks')),
  };

  const audioEffects = parseAudioEffects(r.child('audioEffects'));
  if (audioEffects) layer.audioEffects = audioEffects;

  const motionPath = parseMotionPath(r.child('motionPath'));
  if (motionPath) layer.motionPath = motionPath;

  const crop = parseCrop(r.child('crop'));
  if (crop) layer.crop = crop;

  const border = parseBorder(r.child('border'));
  if (border) layer.border = border;

  const mask = parseMask(r.child('mask'));
  if (mask) layer.mask = mask;

  // Tolérant : un `groupId` qui ne référence plus un groupe connu (fichier corrompu/édité à la main) est simplement ignoré, pas rejeté.
  const groupId = r.optionalString('groupId');
  if (groupId && groupIds.has(groupId)) layer.groupId = groupId;

  if (kind === 'text') {
    layer.text = parseText(r.child('text'));
  } else if (kind === 'rough') {
    layer.rough = parseRough(r.child('rough'), stage);
  } else if (kind === 'panel') {
    layer.panel = parsePanel(r.child('panel'));
  } else if (kind === 'adjust') {
    // Sans contenu ni fichier, comme « text »/« rough » : ses réglages vivent dans `layer.props` (voir `ANIMATABLE_PROPS`).
  } else {
    const assetId = r.string('assetId');
    if (!assetIds.has(assetId)) throw new ProjectValidationError(`${path}.assetId`, `asset inconnu « ${assetId} »`);
    layer.assetId = assetId;
  }
  return layer;
}

function parseMarker(value: unknown, path: string): Marker {
  const r = Reader.of(value, path);
  return { id: r.string('id'), t: Math.max(0, r.number('t')), label: r.string('label', '') };
}

function parseShot(value: unknown, path: string): Shot {
  const r = Reader.of(value, path);
  return { id: r.string('id'), start: Math.max(0, Math.round(r.number('start', 0))), title: r.string('title', ''), text: r.string('text', '') };
}

/**
 * `members` : ses calques, déjà lus — un groupe enregistré avant que les groupes ne soient animables
 * n'a ni cadre ni propriétés : il reçoit alors la boîte englobante de ses membres et des valeurs
 * neutres, ce qui le rend sans effet sur leur rendu (identique à avant).
 */
function parseGroup(r: Reader, members: readonly Layer[]): Group {
  const box = layersBox(members);
  const defaults = defaultGroupProps(box);
  const propsReader = r.child('props');
  const props = { ...defaults };
  for (const prop of ANIMATABLE_PROPS) props[prop] = propsReader?.number(prop, defaults[prop]) ?? defaults[prop];
  // Taille du cadre : jamais éditée (seule l'échelle, uniforme, l'est) — une valeur nulle/négative ferait diverger le pivot.
  props.width = Math.max(1, props.width);
  props.height = Math.max(1, props.height);
  return {
    id: r.string('id'),
    name: r.string('name', 'Groupe'),
    color: r.string('color', '#e0b84a'),
    collapsed: r.boolean('collapsed', false),
    originX: r.number('originX', box.x),
    originY: r.number('originY', box.y),
    props,
    tracks: parseTracks(r.child('tracks')),
  };
}

/**
 * Regroupe les calques d'un même `groupId` en un seul bloc contigu, à la position du premier membre
 * rencontré (ordre stable) — l'éditeur maintient déjà cet invariant lui-même (voir `groupLayers` dans
 * `edit.ts`), mais un fichier édité à la main ou corrompu pourrait l'avoir rompu ; mieux vaut le
 * rétablir ici une fois, plutôt que de laisser un groupe apparaître éclaté dans la timeline.
 */
function normalizeGroupContiguity(layers: Layer[]): Layer[] {
  const result: Layer[] = [];
  const placed = new Set<string>();
  for (const layer of layers) {
    if (!layer.groupId) {
      result.push(layer);
      continue;
    }
    if (placed.has(layer.groupId)) continue;
    placed.add(layer.groupId);
    result.push(...layers.filter((l) => l.groupId === layer.groupId));
  }
  return result;
}

function parseSequence(value: unknown, path: string, stage: Stage, assetIds: Set<string>): Sequence {
  const r = Reader.of(value, path);
  // Deux passes : les calques ont besoin des id de groupe connus (tolérance sur `groupId`), et les
  // groupes de leurs calques (cadre par défaut d'un groupe enregistré avant qu'ils ne soient animables).
  const groupReaders = r.array('groups', (item, p) => Reader.of(item, p), []);
  const groupIds = new Set(groupReaders.map((g) => g.string('id')));
  const layers = normalizeGroupContiguity(r.array('layers', (item, p) => parseLayer(item, p, stage, assetIds, groupIds), []));
  const groups = groupReaders.map((g) => parseGroup(g, layers.filter((l) => l.groupId === g.string('id'))));
  const sequence: Sequence = {
    id: r.string('id'),
    name: r.string('name', 'Séquence'),
    duration: Math.max(1, r.number('duration')),
    background: r.string('background', 'transparent'),
    layers,
    markers: r.array('markers', parseMarker, []).sort((a, b) => a.t - b.t),
    // Pas de groupe orphelin : un groupe dont tous les membres ont été ignorés (tolérance ci-dessus) ne doit pas réapparaître vide.
    groups: groups.filter((g) => layers.some((l) => l.groupId === g.id)),
    shots: normalizeShots(r.array('shots', parseShot, [])),
  };
  const cover = parseCover(r.child('cover'), assetIds);
  if (cover) sequence.cover = cover;
  return sequence;
}

/**
 * Valide un document turbomédia et le normalise (valeurs par défaut, tri des clés).
 * Lève `ProjectValidationError` avec le chemin du champ fautif.
 */
export function parseProject(input: unknown): Project {
  const r = Reader.of(input, '$');
  if (r.string('format') !== FORMAT_ID) throw new ProjectValidationError('$.format', `« ${FORMAT_ID} » attendu`);
  const version = r.number('version');
  if (version > FORMAT_VERSION) {
    throw new ProjectValidationError('$.version', `version ${version} plus récente que ce logiciel (${FORMAT_VERSION})`);
  }

  const stageReader = r.child('stage');
  if (!stageReader) throw new ProjectValidationError('$.stage', 'champ obligatoire');
  const stage = parseStage(stageReader);
  const assets = r.array('assets', parseAsset, []);
  const customFonts = r.array('customFonts', parseCustomFont, []);
  const assetIds = new Set(assets.map((a) => a.id));
  const sequences = r.array('sequences', (item, p) => parseSequence(item, p, stage, assetIds));
  if (sequences.length === 0) throw new ProjectValidationError('$.sequences', 'au moins une séquence attendue');

  const now = new Date().toISOString();
  const project: Project = {
    format: FORMAT_ID,
    version: FORMAT_VERSION,
    id: r.string('id'),
    title: r.string('title', 'Sans titre'),
    createdAt: r.string('createdAt', now),
    updatedAt: r.string('updatedAt', now),
    stage,
    assets,
    customFonts,
    sequenceCoversEnabled: r.boolean('sequenceCoversEnabled', false),
    sequences,
  };
  const cover = parseCover(r.child('cover'), assetIds);
  if (cover) project.cover = cover;
  return project;
}
