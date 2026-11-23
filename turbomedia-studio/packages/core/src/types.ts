/**
 * Schéma du format turbomédia (version 1).
 * Le même document sert de fichier projet dans l'éditeur et de JSON exporté pour le player.
 * Toutes les durées et positions temporelles sont en millisecondes, les positions en pixels de scène.
 */

export const FORMAT_ID = 'turbomedia';
export const FORMAT_VERSION = 1;

/** Nom du fichier projet à la racine du dossier projet. */
export const PROJECT_FILE = 'project.turbomedia.json';
export const ASSETS_DIR = 'assets';
export const EXPORT_DIR = 'export';
/** Fichiers archivés lors d'un remplacement d'asset, classés par date (`<BACKUP_DIR>/2026-11-23/…`). */
export const BACKUP_DIR = `${ASSETS_DIR}/.backup`;

export const ASSET_TYPES = ['image', 'video', 'audio', 'html', 'embed'] as const;
export type AssetType = (typeof ASSET_TYPES)[number];

export interface Asset {
  id: string;
  type: AssetType;
  name: string;
  /** Chemin relatif au dossier projet (ex. `assets/abc.png`) ou URL absolue pour `embed`. */
  src: string;
  width?: number;
  height?: number;
  /** Durée intrinsèque des médias, en ms. */
  duration?: number;
  /** Nom du fichier tel qu'importé à l'origine (conservé même si `name` est renommé ensuite). */
  originalName?: string;
  /** Remplacements de fichier subis par cet asset, du plus ancien au plus récent (même id conservé). */
  history?: AssetReplacement[];
}

/** Une entrée d'historique : le fichier qu'elle décrit a été archivé puis remplacé. */
export interface AssetReplacement {
  /** Nom du fichier remplacé, tel qu'importé à l'origine. */
  originalName: string;
  /** Chemin de la copie archivée (ex. `assets/.backup/2026-11-23/153045-abc.png`). */
  backup: string;
  replacedAt: string;
}

export const LAYER_KINDS = [...ASSET_TYPES, 'text'] as const;
export type LayerKind = (typeof LAYER_KINDS)[number];

export const ANIMATABLE_PROPS = ['x', 'y', 'width', 'height', 'rotation', 'scale', 'opacity', 'volume'] as const;
export type AnimatableProp = (typeof ANIMATABLE_PROPS)[number];
export type LayerProps = Record<AnimatableProp, number>;

export const EASINGS = ['linear', 'ease-in', 'ease-out', 'ease-in-out', 'hold'] as const;
export type Easing = (typeof EASINGS)[number];

/** Image clé : `ease` décrit l'interpolation entre cette clé et la suivante. */
export interface Keyframe {
  t: number;
  v: number;
  ease: Easing;
}

export type Tracks = Partial<Record<AnimatableProp, Keyframe[]>>;

export const FITS = ['fill', 'contain', 'cover'] as const;
export type Fit = (typeof FITS)[number];

export const TEXT_ALIGNS = ['left', 'center', 'right'] as const;
export type TextAlign = (typeof TEXT_ALIGNS)[number];

export interface TextContent {
  text: string;
  fontFamily: string;
  fontSize: number;
  color: string;
  background: string;
  align: TextAlign;
}

export interface Layer {
  id: string;
  name: string;
  kind: LayerKind;
  /** Référence vers `Project.assets` (absente pour les calques texte). */
  assetId?: string;
  text?: TextContent;
  /** Fenêtre de présence du calque dans la séquence. */
  start: number;
  end: number;
  visible: boolean;
  /** Verrouillé : non sélectionnable sur le canvas de l'éditeur. */
  locked: boolean;
  /** Interactif : reçoit les clics dans le player (iframe, vidéo avec contrôles…). */
  interactive: boolean;
  fit: Fit;
  /** Décalage de lecture du média (ms) au début du calque. */
  mediaOffset: number;
  loop: boolean;
  /** Valeurs de base, utilisées quand une propriété n'a pas d'images clés. */
  props: LayerProps;
  tracks: Tracks;
}

/** Point d'arrêt turbomédia : la lecture s'y suspend jusqu'à l'action du lecteur. */
export interface Marker {
  id: string;
  t: number;
  label: string;
}

export interface Sequence {
  id: string;
  name: string;
  duration: number;
  background: string;
  /** Ordre de rendu : index 0 = arrière-plan. */
  layers: Layer[];
  markers: Marker[];
}

export interface Stage {
  width: number;
  height: number;
  background: string;
}

export interface Project {
  format: typeof FORMAT_ID;
  version: typeof FORMAT_VERSION;
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  stage: Stage;
  assets: Asset[];
  sequences: Sequence[];
}

/** État calculé d'un calque à un instant donné. */
export interface LayerState extends LayerProps {
  active: boolean;
}
