import { ROUGH_MAX_LAYERS, ROUGH_MIN_LAYERS } from './roughBrushes';
import { createId } from './ids';
import {
  ASSETS_DIR,
  BACKUP_DIR,
  FONTS_DIR,
  FORMAT_ID,
  type Asset,
  type AssetType,
  type AudioEffects,
  type Border,
  type Cover,
  type Group,
  type Layer,
  type LayerProps,
  type Mask,
  type PanelContent,
  type Project,
  type RoughContent,
  type RoughSublayer,
  type StoryboardScript,
  type Sequence,
  type Shape,
  type Stage,
  type TextContent,
  type ProjectType,
} from './types';

export const DEFAULT_SEQUENCE_DURATION = 10_000;

export interface NewProjectOptions {
  title: string;
  projectType?: ProjectType;
  width?: number;
  height?: number;
  background?: string;
}

const STORYBOARD_PLAN_DURATION = 4_000;

export function createStoryboardScript(): StoryboardScript {
  return {
    sequences: [
      {
        id: createId(),
        title: 'Séquence 1',
        scenes: [
          {
            id: createId(),
            title: 'Scène 1',
            synopsis: '',
            plans: [{ id: createId(), title: 'Plan 1', text: '', durationMs: STORYBOARD_PLAN_DURATION }],
          },
        ],
      },
    ],
  };
}

export function createProject(options: NewProjectOptions, now = new Date()): Project {
  const stamp = now.toISOString();
  const projectType = options.projectType ?? 'turbomedia';
  const project: Project = {
    format: FORMAT_ID,
    version: 1, // un projet neuf n'utilise aucune fonctionnalité v2 (voir `requiredFormatVersion`)
    id: createId(),
    projectType,
    title: options.title.trim() || 'Sans titre',
    createdAt: stamp,
    updatedAt: stamp,
    stage: {
      width: options.width ?? 1920,
      height: options.height ?? 1080,
      background: options.background ?? '#000000',
    },
    assets: [],
    customFonts: [],
    sequenceCoversEnabled: false,
    sequences: [createSequence('Séquence 1')],
  };
  if (projectType === 'storyboard') project.storyboard = createStoryboardScript();
  return project;
}

export function createSequence(name: string, duration = DEFAULT_SEQUENCE_DURATION): Sequence {
  return { id: createId(), name, duration, background: 'transparent', layers: [], markers: [], groups: [], shots: [] };
}

/** Palette tournante des pastilles de groupe (voir `createGroup`) — pas de signification au-delà de distinguer les groupes entre eux. */
const GROUP_COLORS = ['#e0b84a', '#4ab7e0', '#8e5ae0', '#e05a7e', '#5ae08e'];

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Valeurs « au repos » d'un groupe dont le cadre est `box` : position/taille du cadre, transformation et effets neutres. */
export function defaultGroupProps(box: Box): LayerProps {
  return { ...defaultLayerProps({ width: box.width, height: box.height, background: '' }), x: box.x, y: box.y };
}

/** `box` : boîte englobante des futurs membres (voir `Group` — fixe le cadre « au repos » du groupe). */
export function createGroup(name: string, existingCount: number, box: Box): Group {
  return {
    id: createId(),
    name,
    color: GROUP_COLORS[existingCount % GROUP_COLORS.length]!,
    collapsed: false,
    originX: box.x,
    originY: box.y,
    props: defaultGroupProps(box),
    tracks: {},
  };
}

export function defaultLayerProps(stage: Stage): LayerProps {
  return {
    x: 0,
    y: 0,
    width: stage.width,
    height: stage.height,
    rotation: 0,
    scale: 1,
    opacity: 1,
    volume: 1,
    pan: 0,
    progress: 0,
    // Géométrie du masque (voir `Mask`) : rentrée de 10 %, comme `defaultShape()`, pour un retour visuel immédiat à l'activation.
    maskX0: 10,
    maskY0: 10,
    maskX1: 90,
    maskY1: 90,
    maskFeather: 0,
    shakeIntensity: 0,
    shakeSpeed: 8,
    blinkAmount: 0,
    blinkSpeed: 500,
    blinkChaos: 0,
    chromaAmount: 0,
    hue: 0,
    saturation: 1,
    lightness: 0,
    contrast: 1,
    exposure: 0,
  };
}

/** Effets neutres : chaîne audio inchangée. Point de départ des réglages par piste. */
export const DEFAULT_AUDIO_EFFECTS: AudioEffects = {
  eq: { low: 0, mid: 0, high: 0 },
  filter: { type: 'none', frequency: 1000, resonance: 1 },
  compressor: { enabled: false, threshold: -24, ratio: 4, attack: 0.02, release: 0.25 },
  reverb: { mix: 0, decay: 1.5 },
};

export function getAudioEffects(layer: Layer): AudioEffects {
  return layer.audioEffects ?? DEFAULT_AUDIO_EFFECTS;
}

/** Forme de départ visible immédiatement (rentrée de 10 %), pour un retour visuel dès l'activation. */
export function defaultShape(): Shape {
  return { kind: 'rect', x0: 10, y0: 10, x1: 90, y1: 90, corner: 0, sides: 6, rotation: 0 };
}

export function defaultBorder(): Border {
  return { width: 4, color: '#ffffff', style: 'solid' };
}

export function defaultMask(): Mask {
  return { kind: 'rect', corner: 0, sides: 6, rotation: 0, mode: 'reveal' };
}

/** Couverture de départ (1 s, sans fondu) pour une image qui vient d'être choisie comme couverture. */
export function defaultCover(assetId: string): Cover {
  return { assetId, useAsIntro: false, durationMs: 1000, fadeInMs: 0, fadeOutMs: 0 };
}

export const DEFAULT_TEXT: TextContent = {
  text: 'Texte',
  fontFamily: 'system-ui, sans-serif',
  fontSize: 64,
  color: '#ffffff',
  background: 'transparent',
  align: 'center',
};

interface LayerTiming {
  start: number;
  end: number;
}

function baseLayer(name: string, kind: Layer['kind'], stage: Stage, timing: LayerTiming): Layer {
  return {
    id: createId(),
    name,
    kind,
    start: timing.start,
    end: Math.max(timing.end, timing.start + 1),
    visible: true,
    locked: false,
    interactive: false,
    muted: false,
    fit: 'fill',
    mediaOffset: 0,
    loop: false,
    props: defaultLayerProps(stage),
    tracks: {},
  };
}

/** Taille initiale : dimensions intrinsèques, réduites pour tenir dans la scène, puis centrées. */
function fitIntoStage(asset: Asset, stage: Stage): Pick<LayerProps, 'x' | 'y' | 'width' | 'height'> {
  if (!asset.width || !asset.height) return { x: 0, y: 0, width: stage.width, height: stage.height };
  const ratio = Math.min(1, stage.width / asset.width, stage.height / asset.height);
  const width = Math.round(asset.width * ratio);
  const height = Math.round(asset.height * ratio);
  return { x: Math.round((stage.width - width) / 2), y: Math.round((stage.height - height) / 2), width, height };
}

export function createLayerForAsset(asset: Asset, stage: Stage, timing: LayerTiming): Layer {
  const end = asset.duration && asset.type !== 'image' ? Math.min(timing.end, timing.start + asset.duration) : timing.end;
  const layer = baseLayer(asset.name, asset.type, stage, { start: timing.start, end });
  layer.assetId = asset.id;
  layer.props = { ...layer.props, ...fitIntoStage(asset, stage) };
  if (asset.type === 'html' || asset.type === 'embed' || asset.type === 'code') layer.interactive = true;
  if (asset.type === 'video') layer.fit = 'contain';
  return layer;
}

export function createTextLayer(stage: Stage, timing: LayerTiming): Layer {
  const layer = baseLayer('Texte', 'text', stage, timing);
  const width = Math.round(stage.width * 0.6);
  const height = Math.round(stage.height * 0.2);
  layer.text = { ...DEFAULT_TEXT };
  layer.props = { ...layer.props, x: Math.round((stage.width - width) / 2), y: Math.round((stage.height - height) / 2), width, height };
  return layer;
}

export const DEFAULT_ROUGH_LAYER_NAMES = ['Esquisse', 'Crayon', 'Encre', 'Couleur', 'Détails'] as const;

export const defaultRoughLayerName = (i: number): string => DEFAULT_ROUGH_LAYER_NAMES[i] ?? `Calque ${i + 1}`;

/**
 * Les calques liés d'un croquis : valeurs enregistrées, complétées par les valeurs par défaut. Leur nombre
 * est celui des calques enregistrés, borné entre `ROUGH_MIN_LAYERS` et `ROUGH_MAX_LAYERS`.
 */
export function roughLayers(rough: Pick<RoughContent, 'layers'>): RoughSublayer[] {
  const count = Math.max(ROUGH_MIN_LAYERS, Math.min(ROUGH_MAX_LAYERS, rough.layers?.length ?? 0));
  return Array.from({ length: count }, (_, i) => ({ name: defaultRoughLayerName(i), visible: true, opacity: 1, ...rough.layers?.[i] }));
}

/** Croquis vide, plein cadre : `width`/`height` fixent le plan de travail d'origine du dessin. */
export function defaultRough(stage: Stage): RoughContent {
  return { strokes: [], width: stage.width, height: stage.height, color: '#ffe066', strokeWidth: 4, background: 'transparent' };
}

export function createRoughLayer(stage: Stage, timing: LayerTiming): Layer {
  const layer = baseLayer('Croquis', 'rough', stage, timing);
  layer.rough = defaultRough(stage);
  return layer;
}

/** Panneau blanc rectangulaire à bord noir : la case de bande dessinée, point de départ le plus courant. */
export function defaultPanel(): PanelContent {
  return { fill: '#ffffff', kind: 'rect', corner: 0, sides: 6, rotation: 0, border: { width: 6, color: '#000000', style: 'solid' } };
}

/** Panneau centré, à 60 % × 60 % de la scène. */
export function createPanelLayer(stage: Stage, timing: LayerTiming): Layer {
  const layer = baseLayer('Panneau', 'panel', stage, timing);
  const width = Math.round(stage.width * 0.6);
  const height = Math.round(stage.height * 0.6);
  layer.panel = defaultPanel();
  layer.props = { ...layer.props, x: Math.round((stage.width - width) / 2), y: Math.round((stage.height - height) / 2), width, height };
  return layer;
}

/** Calque de réglages, plein cadre par défaut (voir `LAYER_KINDS`) : sans contenu propre, juste les propriétés de réglage (`hue`/`saturation`/`lightness`/`contrast`/`exposure`) qu'il applique aux calques inférieurs. */
export function createAdjustLayer(stage: Stage, timing: LayerTiming): Layer {
  return baseLayer('Réglages', 'adjust', stage, timing);
}

/** `embed` (URL) et `code` (extrait HTML collé) n'ont pas de fichier : non détectés par extension. */
const EXTENSIONS: Record<Exclude<AssetType, 'embed' | 'code'>, readonly string[]> = {
  image: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'svg', 'bmp'],
  video: ['mp4', 'webm', 'ogv', 'mov', 'm4v'],
  audio: ['mp3', 'wav', 'ogg', 'oga', 'm4a', 'aac', 'flac', 'opus'],
  html: ['html', 'htm'],
};

export function fileExtension(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  return dot < 0 ? '' : fileName.slice(dot + 1).toLowerCase();
}

/** Déduit le type d'asset depuis le type MIME puis l'extension ; `null` si non pris en charge. */
export function detectAssetType(fileName: string, mime = ''): Exclude<AssetType, 'embed' | 'code'> | null {
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  if (mime === 'text/html') return 'html';
  const ext = fileExtension(fileName);
  for (const [type, exts] of Object.entries(EXTENSIONS)) {
    if (exts.includes(ext)) return type as Exclude<AssetType, 'embed' | 'code'>;
  }
  return null;
}

export function assetPathFor(assetId: string, fileName: string): string {
  const ext = fileExtension(fileName);
  return `${ASSETS_DIR}/${assetId}${ext ? `.${ext}` : ''}`;
}

const FONT_EXTENSIONS = ['ttf', 'otf', 'woff', 'woff2'];

/** Détecte un fichier de police importable (`ttf`/`otf`/`woff`/`woff2`) par son extension. */
export function isFontFile(fileName: string): boolean {
  return FONT_EXTENSIONS.includes(fileExtension(fileName));
}

export function fontPathFor(fontId: string, fileName: string): string {
  const ext = fileExtension(fileName);
  return `${FONTS_DIR}/${fontId}${ext ? `.${ext}` : ''}`;
}

/** Chemin d'archive pour le fichier remplacé, classé par date puis horodaté pour éviter les collisions. */
export function backupPathFor(now: Date, fileName: string): string {
  const iso = now.toISOString();
  const date = iso.slice(0, 10);
  const time = iso.slice(11, 19).replace(/:/g, '');
  return `${BACKUP_DIR}/${date}/${time}-${fileName}`;
}

export function isExternalUrl(src: string): boolean {
  return /^(https?:)?\/\//i.test(src) || src.startsWith('data:') || src.startsWith('blob:');
}
