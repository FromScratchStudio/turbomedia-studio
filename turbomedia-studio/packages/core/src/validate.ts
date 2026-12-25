import {
  defaultBorder,
  defaultCover,
  defaultGroupProps,
  defaultLayerProps,
  defaultMask,
  defaultPanel,
  defaultRough,
  defaultRoughLayerName,
  roughLayers,
  defaultShape,
  DEFAULT_AUDIO_EFFECTS,
  DEFAULT_TEXT,
} from './factory';
import { clampDivisions, meshVertexCount } from './deform/mesh';
import { MAX_SOFT_RADIUS, MIN_SOFT_RADIUS } from './deform/edit';
import { MIN_BONE_LENGTH } from './deform/rig';
import { orderBones } from './deform/skeleton';
import { DEFAULT_CLIP_BLEND, DEFAULT_CLIP_DURATION, MAX_CLIP_SPEED, MIN_CLIP_SPEED } from './deform/animate';
import { channelExists, type ChannelHost } from './deform/channels';
import { isRoughBlendMode, isRoughTool, normalizeBrushParams, resolveBrush, ROUGH_MAX_LAYERS, type RoughCustomBrush } from './roughBrushes';
import { layersBox } from './group';
import { requiredFormatVersion } from './version';
import { cleanShot, normalizeShots, sanitizeShotIds } from './shots';
import {
  ANIMATABLE_PROPS,
  ASSET_TYPES,
  DEFAULT_BEZIER,
  AUDIO_FILTER_TYPES,
  BORDER_STYLES,
  DEFORMER_KINDS,
  EASINGS,
  BLEND_MODES,
  FITS,
  FORMAT_ID,
  FORMAT_VERSION,
  LAYER_KINDS,
  MAX_BONE_INFLUENCES,
  MASK_MODES,
  PANEL_SHAPE_KINDS,
  SHAPE_KINDS,
  TEXT_ALIGNS,
  type AnimationClip,
  type Asset,
  type AssetReplacement,
  type AudioEffects,
  type Bone,
  type BonePose,
  type BlendMode,
  type Border,
  type Cover,
  type CustomFont,
  type Deformer,
  type DeformMesh,
  type Group,
  type GroupRig,
  type IkChain,
  type Keyframe,
  type Layer,
  type LayerDeform,
  type Marker,
  type Mask,
  type MotionPath,
  type PanelContent,
  type Project,
  type RoughContent,
  type RoughStroke,
  type Sequence,
  type Shape,
  type Skeleton,
  type Shot,
  SHOT_ANGLES,
  SHOT_FRAMINGS,
  SHOT_MOVEMENTS,
  SHOT_SETTINGS,
  SHOT_STATUSES,
  SHOT_TEXT_FIELDS,
  SHOT_TIMES_OF_DAY,
  type SplashConfig,
  type Stage,
  PROJECT_TYPES,
  type StoryboardPlan,
  type StoryboardScene,
  type StoryboardScript,
  type StoryboardSequence,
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

  keys(): string[] {
    return Object.keys(this.value);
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

/** Écran de chargement : un logo qui n'existe plus est ignoré ; rien de personnalisé → `undefined`. */
function parseSplash(r: Reader | undefined, assetIds: Set<string>): SplashConfig | undefined {
  if (!r) return undefined;
  const splash: SplashConfig = {};
  const message = r.optionalString('message');
  if (message !== undefined) splash.message = message;
  const logoAssetId = r.optionalString('logoAssetId');
  if (logoAssetId && assetIds.has(logoAssetId)) {
    splash.logoAssetId = logoAssetId;
    if (r.boolean('logoTint', false)) splash.logoTint = true;
  }
  return Object.keys(splash).length > 0 ? splash : undefined;
}

function parseKeyframe(value: unknown, path: string): Keyframe {
  const r = Reader.of(value, path);
  const key: Keyframe = { t: Math.max(0, r.number('t')), v: r.number('v'), ease: r.oneOf('ease', EASINGS, 'linear') };
  if (key.ease === 'bezier') {
    // Courbe absente ou incomplète : courbe par défaut ; abscisses ramenées dans [0, 1] (comme `cubic-bezier()` en CSS).
    const raw = parseNumberArray(r.raw('bezier'), `${path}.bezier`);
    const c = raw?.length === 4 ? raw : DEFAULT_BEZIER;
    key.bezier = [Math.min(1, Math.max(0, c[0]!)), c[1]!, Math.min(1, Math.max(0, c[2]!)), c[3]!];
  }
  return key;
}

/** Pistes de canaux de déformation : canal mal formé ou dont la cible n'existe pas ignoré (fichier édité à la main), clés triées. */
function parseChannelTracks(r: Reader | undefined, deform: ChannelHost): Record<string, Keyframe[]> {
  const tracks: Record<string, Keyframe[]> = {};
  if (!r) return tracks;
  for (const channel of r.keys()) {
    if (!channelExists(deform, channel)) continue;
    const keys = r.array(channel, parseKeyframe).sort((a, b) => a.t - b.t);
    if (keys.length > 0) tracks[channel] = keys;
  }
  return tracks;
}

function parseClip(value: unknown, path: string, deform: LayerDeform): AnimationClip {
  const r = Reader.of(value, path);
  return {
    id: r.string('id'),
    name: r.string('name', 'Clip'),
    duration: Math.max(1, r.number('duration', DEFAULT_CLIP_DURATION)),
    loop: r.boolean('loop', true),
    speed: Math.min(MAX_CLIP_SPEED, Math.max(MIN_CLIP_SPEED, r.number('speed', 1))),
    blendIn: Math.max(0, r.number('blendIn', DEFAULT_CLIP_BLEND)),
    tracks: parseChannelTracks(r.child('tracks'), deform),
  };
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
  const tool = r.raw('tool');
  if (isRoughTool(tool)) {
    stroke.tool = tool;
    const brush = r.raw('brush');
    if (typeof brush === 'string') stroke.brush = brush; // résolu au rendu : un pinceau personnalisé n'est pas connu d'ici
    const params = r.raw('params');
    if (params && typeof params === 'object') stroke.params = normalizeBrushParams(params as Record<string, never>);
  }
  const clip = r.raw('clip');
  if (typeof clip === 'string' && clip) stroke.clip = clip;
  if (r.raw('region') === true) stroke.region = true;
  const layerIndex = r.raw('layer');
  if (typeof layerIndex === 'number' && Number.isFinite(layerIndex)) stroke.layer = Math.max(0, Math.min(ROUGH_MAX_LAYERS - 1, Math.round(layerIndex)));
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
    ...parseRoughChoices(r),
  };
}

/** Outil/pinceau/calque actifs et calques liés : tout est facultatif, une valeur invalide est simplement ignorée. */
function parseRoughChoices(r: Reader): Partial<RoughContent> {
  const out: Partial<RoughContent> = {};
  const rawBrushes = r.raw('brushes');
  if (Array.isArray(rawBrushes)) {
    const brushes: RoughCustomBrush[] = [];
    for (const item of rawBrushes) {
      const b = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
      if (typeof b.id !== 'string' || !b.id.startsWith('custom-') || !isRoughTool(b.tool) || brushes.some((x) => x.id === b.id)) continue;
      brushes.push({ id: b.id, name: typeof b.name === 'string' && b.name.trim() ? b.name : 'Pinceau', tool: b.tool, params: normalizeBrushParams(b.params as Record<string, never>) });
    }
    if (brushes.length > 0) out.brushes = brushes.slice(0, 40);
  }
  const tool = r.raw('tool');
  if (isRoughTool(tool)) {
    out.tool = tool;
    const brush = r.raw('brush');
    if (typeof brush === 'string') out.brush = resolveBrush(tool, brush, out.brushes).id;
  }
  const active = r.raw('activeLayer');
  if (typeof active === 'number' && Number.isFinite(active)) out.activeLayer = Math.max(0, Math.min(ROUGH_MAX_LAYERS - 1, Math.round(active)));
  const layers = r.raw('layers');
  if (Array.isArray(layers)) {
    out.layers = roughLayers({
      layers: layers.slice(0, ROUGH_MAX_LAYERS).map((item) => {
        const l = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
        return {
          name: typeof l.name === 'string' && l.name.trim() ? l.name : '',
          visible: l.visible !== false,
          opacity: typeof l.opacity === 'number' && Number.isFinite(l.opacity) ? Math.max(0, Math.min(1, l.opacity)) : 1,
          ...(isRoughBlendMode(l.blendMode) ? { blendMode: l.blendMode } : {}),
        };
      }),
    }).map((l, i) => ({ ...l, name: l.name || defaultRoughLayerName(i) }));
  }
  return out;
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

/** Tableau de nombres finis (ou `undefined` s'il est absent). */
function parseNumberArray(raw: unknown, path: string): number[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) throw new ProjectValidationError(path, 'tableau de nombres attendu');
  return raw.map((v, i) => {
    if (typeof v !== 'number' || !Number.isFinite(v)) throw new ProjectValidationError(`${path}[${i}]`, 'nombre fini attendu');
    return v;
  });
}

function parseDeformer(value: unknown, path: string): Deformer {
  const r = Reader.of(value, path);
  r.oneOf('kind', DEFORMER_KINDS);
  return {
    kind: 'soft',
    id: r.string('id'),
    u: r.number('u'),
    v: r.number('v'),
    dx: r.number('dx', 0),
    dy: r.number('dy', 0),
    radius: Math.min(MAX_SOFT_RADIUS, Math.max(MIN_SOFT_RADIUS, r.number('radius'))),
  };
}

/**
 * Déformation d'un calque image. Une densité hors bornes est ramenée dans les bornes ; des
 * déplacements directs dont le nombre ne correspond pas à la grille signalent en revanche un fichier
 * corrompu (impossible de savoir à quels sommets ils s'appliquent) : erreur localisée plutôt que
 * déformation silencieusement fausse.
 */
function parseDeform(r: Reader | undefined): LayerDeform | undefined {
  if (!r) return undefined;
  const meshReader = r.child('mesh');
  if (!meshReader) throw new ProjectValidationError(`${r.path}.mesh`, 'champ obligatoire');
  const mesh: DeformMesh = {
    cols: clampDivisions(meshReader.number('cols')),
    rows: clampDivisions(meshReader.number('rows')),
    trim: meshReader.boolean('trim', false),
  };
  const cellCount = mesh.cols * mesh.rows;
  const cull = parseNumberArray(meshReader.raw('cull'), `${meshReader.path}.cull`);
  if (cull) {
    const valid = [...new Set(cull.filter((c) => Number.isInteger(c) && c >= 0 && c < cellCount))].sort((a, b) => a - b);
    if (valid.length > 0) mesh.cull = valid;
  }
  const deform: LayerDeform = { mesh, deformers: r.array('deformers', parseDeformer, []) };
  const offsets = parseNumberArray(r.raw('offsets'), `${r.path}.offsets`);
  if (offsets) {
    const expected = meshVertexCount(mesh) * 2;
    if (offsets.length !== expected) {
      throw new ProjectValidationError(`${r.path}.offsets`, `${expected} valeurs attendues pour une grille ${mesh.cols}×${mesh.rows} (${offsets.length} trouvées)`);
    }
    if (offsets.some((v) => v !== 0)) deform.offsets = offsets;
  }
  const skeleton = parseSkeleton(r.child('skeleton'), meshVertexCount(mesh));
  if (skeleton) deform.skeleton = skeleton;
  // Animation (après os et points souples : les canaux sont validés contre eux).
  const tracks = parseChannelTracks(r.child('tracks'), deform);
  if (Object.keys(tracks).length > 0) deform.tracks = tracks;
  const clips = r.array('clips', (v, p) => parseClip(v, p, deform), []);
  const clipIds = new Set<string>();
  for (const [i, c] of clips.entries()) {
    if (clipIds.has(c.id)) throw new ProjectValidationError(`${r.path}.clips[${i}].id`, `id de clip en double « ${c.id} »`);
    clipIds.add(c.id);
  }
  if (clips.length > 0) deform.clips = clips;
  const autoplay = r.optionalString('autoplayClipId');
  if (autoplay && clipIds.has(autoplay)) deform.autoplayClipId = autoplay;
  return deform;
}

function parseBone(value: unknown, path: string): Bone {
  const r = Reader.of(value, path);
  const bone: Bone = {
    id: r.string('id'),
    name: r.string('name', 'Os'),
    x: r.number('x', 0),
    y: r.number('y', 0),
    rotation: r.number('rotation', 0),
    length: Math.max(MIN_BONE_LENGTH, r.number('length')),
  };
  const parentId = r.optionalString('parentId');
  if (parentId) bone.parentId = parentId;
  const min = r.optionalNumber('minRotation');
  const max = r.optionalNumber('maxRotation');
  if (min !== undefined) bone.minRotation = max !== undefined ? Math.min(min, max) : min;
  if (max !== undefined) bone.maxRotation = min !== undefined ? Math.max(min, max) : max;
  return bone;
}

/** Chaîne IK : ignorée si son os terminal n'existe pas ou n'a pas de parent (rien à résoudre). */
function parseIkChain(value: unknown, path: string): IkChain {
  const r = Reader.of(value, path);
  return {
    id: r.string('id'),
    name: r.string('name', 'IK'),
    boneId: r.string('boneId'),
    x: r.number('x'),
    y: r.number('y'),
    bend: r.number('bend', 1) < 0 ? -1 : 1,
    enabled: r.boolean('enabled', true),
  };
}

/**
 * Squelette d'une image. Tolérant pour la hiérarchie (parent inconnu ou cycle : l'os devient une
 * racine ; os remis en ordre « parents d'abord »), pose d'un os inconnu ignorée ; strict pour les poids
 * peints, dont le nombre doit correspondre au maillage (sinon impossible de savoir à quels sommets ils
 * s'appliquent) — un index d'os hors bornes vide simplement l'emplacement.
 */
function parseSkeleton(r: Reader | undefined, vertexCount: number | null): Skeleton | undefined {
  if (!r) return undefined;
  const aspect = r.number('aspect', 1);
  const raw = r.array('bones', parseBone, []);
  const seen = new Set<string>();
  for (const [i, b] of raw.entries()) {
    if (seen.has(b.id)) throw new ProjectValidationError(`${r.path}.bones[${i}].id`, `id d'os en double « ${b.id} »`);
    seen.add(b.id);
  }
  // Les poids référencent les os par leur index d'ORIGINE : on les ré-indexe si la remise en ordre les a déplacés.
  const bones = orderBones(raw);
  const skeleton: Skeleton = { aspect: aspect > 0 ? aspect : 1, bones };
  const poseReader = r.child('pose');
  if (poseReader) {
    const pose: Record<string, BonePose> = {};
    for (const id of seen) {
      const p = poseReader.child(id);
      if (!p) continue;
      const entry: BonePose = {};
      for (const key of ['rotation', 'x', 'y'] as const) {
        const v = p.number(key, 0);
        if (v !== 0) entry[key] = v;
      }
      if (Object.keys(entry).length > 0) pose[id] = entry;
    }
    if (Object.keys(pose).length > 0) skeleton.pose = pose;
  }
  const ik = r.array('ik', parseIkChain, []).filter((c) => bones.find((b) => b.id === c.boneId)?.parentId);
  const ikIds = new Set<string>();
  for (const [i, c] of ik.entries()) {
    if (ikIds.has(c.id)) throw new ProjectValidationError(`${r.path}.ik[${i}].id`, `id de chaîne IK en double « ${c.id} »`);
    ikIds.add(c.id);
  }
  if (ik.length > 0) skeleton.ik = ik;
  // Squelette de groupe (`vertexCount` null) : pas de poids, les calques s'attachent par `Layer.bind`.
  const skinReader = vertexCount === null ? undefined : r.child('skin');
  if (skinReader && vertexCount !== null) {
    const expected = vertexCount * MAX_BONE_INFLUENCES;
    const boneIdx = parseNumberArray(skinReader.raw('bones'), `${skinReader.path}.bones`) ?? [];
    const weights = parseNumberArray(skinReader.raw('weights'), `${skinReader.path}.weights`) ?? [];
    for (const [key, list] of [['bones', boneIdx], ['weights', weights]] as const) {
      if (list.length !== expected) throw new ProjectValidationError(`${skinReader.path}.${key}`, `${expected} valeurs attendues (${MAX_BONE_INFLUENCES} par sommet, ${vertexCount} sommets ; ${list.length} trouvées)`);
    }
    const newIndex = new Map(bones.map((b, i) => [b.id, i]));
    const remap = raw.map((b) => newIndex.get(b.id)!);
    skeleton.skin = {
      bones: boneIdx.map((b) => (Number.isInteger(b) && b >= 0 && b < raw.length ? remap[b]! : -1)),
      weights: weights.map((w, i) => (Number.isInteger(boneIdx[i]) && boneIdx[i]! >= 0 && boneIdx[i]! < raw.length ? Math.max(0, w) : 0)),
    };
  }
  return skeleton;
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

  // Absent ou `normal` : champ omis (sérialisation identique aux projets antérieurs). Tolérant : un
  // mode inconnu (fichier d'une version future, édité à la main) retombe sur `normal` sans rejeter le projet.
  const blendMode = r.optionalString('blendMode');
  if (blendMode && blendMode !== 'normal' && (BLEND_MODES as readonly string[]).includes(blendMode)) layer.blendMode = blendMode as BlendMode;

  // Mode de lecture : seule `section` est enregistrée ; `loop`/`simple` explicites (écrits à la main)
  // sont ramenés sur le booléen `loop`, une valeur inconnue est ignorée (le booléen fait foi).
  const loopMode = r.optionalString('loopMode');
  if (loopMode === 'section') {
    layer.loopMode = 'section';
    layer.loop = false;
  } else if (loopMode === 'loop' || loopMode === 'simple') layer.loop = loopMode === 'loop';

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

  // Déformation : calques image seulement (voir `canDeform`) — ignorée sur un autre genre plutôt que rejetée.
  if (kind === 'image') {
    const deform = parseDeform(r.child('deform'));
    if (deform) layer.deform = deform;
  }

  // Tolérant : un `groupId` qui ne référence plus un groupe connu (fichier corrompu/édité à la main) est simplement ignoré, pas rejeté.
  const groupId = r.optionalString('groupId');
  if (groupId && groupIds.has(groupId)) layer.groupId = groupId;
  // Liens au découpage : vérifiés contre les plans de la séquence une fois ceux-ci lus (voir `parseSequence`).
  const shotIds = stringList(r.raw('shotIds'));
  if (shotIds.length > 0) layer.shotIds = shotIds;
  const bindReader = r.child('bind');
  if (bindReader && layer.groupId) {
    // Os vérifiés une fois les groupes lus (voir `resolveBindings`).
    const bones = bindReader.array('bones', (v, p) => {
      if (typeof v !== 'string') throw new ProjectValidationError(p, 'id d’os attendu');
      return v;
    }, []);
    if (bones.length > 0) layer.bind = { bones };
  }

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

/** Tableau de chaînes, tolérant : absent ou mal formé = vide, éléments non textuels ignorés. */
function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

const SHOT_CHOICE_FIELDS = {
  framing: SHOT_FRAMINGS,
  angle: SHOT_ANGLES,
  movement: SHOT_MOVEMENTS,
  setting: SHOT_SETTINGS,
  timeOfDay: SHOT_TIMES_OF_DAY,
  status: SHOT_STATUSES,
} as const;

const STORYBOARD_PLAN_MIN_DURATION = 100;

/**
 * Fiche du plan (voir `ShotDetails`) : purement éditoriale, donc lue avec tolérance — une valeur de
 * mauvais type ou inconnue (fichier d'une version future, édité à la main) est ignorée, jamais rejetée.
 */
function parseShot(value: unknown, path: string, assetIds?: Set<string>): Shot {
  const r = Reader.of(value, path);
  const shot: Shot & Record<string, unknown> = { id: r.string('id'), start: Math.max(0, Math.round(r.number('start', 0))), title: r.string('title', ''), text: r.string('text', '') };
  for (const field of SHOT_TEXT_FIELDS) {
    const v = r.raw(field);
    if (typeof v === 'string') shot[field] = v;
  }
  for (const [field, allowed] of Object.entries(SHOT_CHOICE_FIELDS)) {
    const v = r.raw(field);
    if (typeof v === 'string' && (allowed as readonly string[]).includes(v)) shot[field] = v;
  }
  shot.characters = stringList(r.raw('characters'));
  shot.palette = stringList(r.raw('palette'));
  if (assetIds) shot.assetIds = stringList(r.raw('assetIds')).filter((id) => assetIds.has(id));
  return cleanShot(shot);
}

function parseStoryboardPlan(value: unknown, path: string, assetIds: Set<string>): StoryboardPlan {
  const r = Reader.of(value, path);
  const plan: StoryboardPlan & Record<string, unknown> = {
    id: r.string('id'),
    title: r.string('title', ''),
    text: r.string('text', ''),
    durationMs: Math.max(STORYBOARD_PLAN_MIN_DURATION, Math.round(r.number('durationMs', 4_000))),
  };
  for (const field of SHOT_TEXT_FIELDS) {
    const v = r.raw(field);
    if (typeof v === 'string') plan[field] = v;
  }
  for (const [field, allowed] of Object.entries(SHOT_CHOICE_FIELDS)) {
    const v = r.raw(field);
    if (typeof v === 'string' && (allowed as readonly string[]).includes(v)) plan[field] = v;
  }
  plan.characters = stringList(r.raw('characters'));
  plan.palette = stringList(r.raw('palette'));
  const planAssetIds = stringList(r.raw('assetIds')).filter((id) => assetIds.has(id));
  if (planAssetIds.length > 0) plan.assetIds = planAssetIds;
  const links = r.array(
    'links',
    (item, p) => {
      const link = Reader.of(item, p);
      return { sequenceId: link.string('sequenceId'), shotId: link.string('shotId') };
    },
    [],
  );
  if (links.length > 0) plan.links = links;
  const cleaned = cleanShot({
    id: plan.id,
    start: 0,
    title: plan.title,
    text: plan.text,
    goal: plan.goal,
    mood: plan.mood,
    tone: plan.tone,
    location: plan.location,
    dialogue: plan.dialogue,
    sound: plan.sound,
    framing: plan.framing,
    angle: plan.angle,
    movement: plan.movement,
    setting: plan.setting,
    timeOfDay: plan.timeOfDay,
    status: plan.status,
    characters: plan.characters,
    palette: plan.palette,
    assetIds: plan.assetIds,
  });
  const { start: _start, ...details } = cleaned;
  return { ...plan, ...details };
}

function parseStoryboardScene(value: unknown, path: string, assetIds: Set<string>): StoryboardScene {
  const r = Reader.of(value, path);
  const scene: StoryboardScene = {
    id: r.string('id'),
    title: r.string('title', 'Scène'),
    synopsis: r.string('synopsis', ''),
    plans: r.array('plans', (item, p) => parseStoryboardPlan(item, p, assetIds), []),
  };
  const links = stringList(r.raw('assetIds')).filter((id) => assetIds.has(id));
  if (links.length > 0) scene.assetIds = links;
  return scene;
}

function parseStoryboardSequence(value: unknown, path: string, assetIds: Set<string>): StoryboardSequence {
  const r = Reader.of(value, path);
  const sequence: StoryboardSequence = {
    id: r.string('id'),
    title: r.string('title', 'Séquence'),
    scenes: r.array('scenes', (item, p) => parseStoryboardScene(item, p, assetIds), []),
  };
  const links = stringList(r.raw('assetIds')).filter((id) => assetIds.has(id));
  if (links.length > 0) sequence.assetIds = links;
  return sequence;
}

function parseStoryboard(r: Reader | undefined, assetIds: Set<string>): StoryboardScript | undefined {
  if (!r) return undefined;
  const sequences = r.array('sequences', (item, p) => parseStoryboardSequence(item, p, assetIds), []);
  return sequences.length > 0 ? { sequences } : undefined;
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
    ...parseGroupRig(r.child('rig')),
    ...(stringList(r.raw('shotIds')).length > 0 ? { shotIds: stringList(r.raw('shotIds')) } : {}),
  };
}

/** Ne garde, sur chaque calque/groupe, que les liens vers des plans existants (champ retiré sinon). */
function resolveShotLinks<T extends { shotIds?: string[] }>(items: T[], known: ReadonlySet<string>): T[] {
  return items.map((item) => {
    if (!item.shotIds) return item;
    const { shotIds, ...rest } = item;
    const kept = sanitizeShotIds(shotIds, known);
    return (kept ? { ...rest, shotIds: kept } : rest) as T;
  });
}

/** Squelette d'un groupe et ses pistes (canaux validés contre lui, comme pour une image). */
function parseGroupRig(r: Reader | undefined): { rig?: GroupRig } {
  const skeleton = r ? parseSkeleton(r.child('skeleton'), null) : undefined;
  if (!r || !skeleton) return {};
  const rig: GroupRig = { skeleton: { ...skeleton, aspect: 1 } };
  const tracks = parseChannelTracks(r.child('tracks'), rig);
  if (Object.keys(tracks).length > 0) rig.tracks = tracks;
  return { rig };
}

/**
 * Rattachements aux os : seulement pour un calque membre d'un groupe riggé, et seulement les os qui
 * existent dans son squelette (fichier édité à la main : le reste est ignoré, pas rejeté).
 */
function resolveBindings(layers: Layer[], groups: readonly Group[]): Layer[] {
  return layers.map((l) => {
    if (!l.bind) return l;
    const bones = groups.find((g) => g.id === l.groupId)?.rig?.skeleton.bones;
    const ids = bones ? l.bind.bones.filter((id) => bones.some((b) => b.id === id)).slice(0, MAX_BONE_INFLUENCES) : [];
    const { bind: _old, ...rest } = l;
    return ids.length > 0 ? { ...rest, bind: { bones: ids } } : rest;
  });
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
  const shots = normalizeShots(r.array('shots', (item, p) => parseShot(item, p, assetIds), []));
  const shotIds = new Set(shots.map((s) => s.id));
  const boundLayers = resolveShotLinks(resolveBindings(layers, groups), shotIds);
  const sequence: Sequence = {
    id: r.string('id'),
    name: r.string('name', 'Séquence'),
    duration: Math.max(1, r.number('duration')),
    background: r.string('background', 'transparent'),
    layers: boundLayers,
    markers: r.array('markers', parseMarker, []).sort((a, b) => a.t - b.t),
    // Pas de groupe orphelin : un groupe dont tous les membres ont été ignorés (tolérance ci-dessus) ne doit pas réapparaître vide.
    groups: resolveShotLinks(
      groups.filter((g) => layers.some((l) => l.groupId === g.id)),
      shotIds,
    ),
    shots,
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
    // Recalculée d'après le contenu (voir `requiredFormatVersion`), pas recopiée du fichier.
    version: requiredFormatVersion({ sequences }),
    id: r.string('id'),
    projectType: r.oneOf('projectType', PROJECT_TYPES, 'turbomedia'),
    title: r.string('title', 'Sans titre'),
    createdAt: r.string('createdAt', now),
    updatedAt: r.string('updatedAt', now),
    stage,
    assets,
    customFonts,
    sequenceCoversEnabled: r.boolean('sequenceCoversEnabled', false),
    sequences,
  };
  const storyboard = parseStoryboard(r.child('storyboard'), assetIds);
  if (storyboard) project.storyboard = storyboard;
  const cover = parseCover(r.child('cover'), assetIds);
  if (cover) project.cover = cover;
  const splash = parseSplash(r.child('splash'), assetIds);
  if (splash) project.splash = splash;
  // Seul « non » est enregistré : un projet sans le champ (ou d'avant cette option) garde les annotations.
  if (r.raw('annotations') === false) project.annotations = false;
  if (r.raw('recording') === false) project.recording = false;
  // Orientation : seules `portrait`/`landscape` sont enregistrées ; autre valeur (ou `auto`) = champ absent.
  const orientation = r.raw('orientation');
  if (orientation === 'portrait' || orientation === 'landscape') project.orientation = orientation;
  return project;
}
