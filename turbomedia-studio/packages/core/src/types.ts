/**
 * Schéma du format turbomédia (version 1).
 * Le même document sert de fichier projet dans l'éditeur et de JSON exporté pour le player.
 * Toutes les durées et positions temporelles sont en millisecondes, les positions en pixels de scène.
 */

import type { RoughBrushParams, RoughCustomBrush, RoughTool } from './roughBrushes';

export const FORMAT_ID = 'turbomedia';
/**
 * Version la plus récente que ce logiciel sait lire. Un document n'est écrit en version 2 que s'il
 * utilise une fonctionnalité de cette version (déformation d'image, voir `LayerDeform`) — sinon il
 * reste en version 1, lisible par les éditeurs/players antérieurs (voir `requiredFormatVersion`).
 * Un logiciel antérieur refuse un document v2 plutôt que de l'ouvrir en perdant silencieusement ses
 * déformations (sa validation ignore les champs qu'elle ne connaît pas, puis réenregistrerait sans eux).
 */
export const FORMAT_VERSION = 2;
export const FORMAT_VERSIONS = [1, 2] as const;
export type FormatVersion = (typeof FORMAT_VERSIONS)[number];

/** Nom du fichier projet à la racine du dossier projet. */
export const PROJECT_FILE = 'project.turbomedia.json';
export const ASSETS_DIR = 'assets';
/** Dossier des polices importées par l'utilisateur (voir `CustomFont`), distinct de `ASSETS_DIR`. */
export const FONTS_DIR = 'fonts';
export const EXPORT_DIR = 'export';
/** Fichiers archivés lors d'un remplacement d'asset, classés par date (`<BACKUP_DIR>/2026-11-23/…`). */
export const BACKUP_DIR = `${ASSETS_DIR}/.backup`;

/** `code` : composant embarqué défini par un extrait HTML collé (YouTube, widget tiers…), sans fichier ni URL. */
export const ASSET_TYPES = ['image', 'video', 'audio', 'html', 'embed', 'code'] as const;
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

/**
 * Police importée par l'utilisateur (son propre fichier, sous licence qui lui appartient) — à la
 * différence du catalogue intégré (voir `comicFonts.ts` du player), chargée à la demande seulement
 * pour les projets qui la référencent, pas embarquée dans le logiciel. `fontFamily` est le nom déclaré
 * en CSS (`FontFace`/`@font-face`) ; `src` est un chemin relatif au dossier projet, comme `Asset.src`.
 */
export interface CustomFont {
  id: string;
  name: string;
  fontFamily: string;
  src: string;
}

/** Une entrée d'historique : le fichier qu'elle décrit a été archivé puis remplacé. */
export interface AssetReplacement {
  /** Nom du fichier remplacé, tel qu'importé à l'origine. */
  originalName: string;
  /** Chemin de la copie archivée (ex. `assets/.backup/2026-11-23/153045-abc.png`). */
  backup: string;
  replacedAt: string;
}

/**
 * Couverture (vignette) d'un projet ou d'une séquence — `assetId` référence un `Asset` de type
 * `image`. Sert de miniature (éditeur, intégration dans une page HTML via balises `og:image`/`icon`)
 * et, si `useAsIntro` est actif, est aussi affichée au tout début de la lecture de la séquence
 * concernée, avant son premier calque (voir `TurboMediaPlayer`). La couverture par séquence
 * (`Sequence.cover`) n'a d'effet que si `Project.sequenceCoversEnabled` est actif — utile pour les
 * projets multi-chapitres/épisodes, sans l'imposer aux projets simples.
 */
export interface Cover {
  assetId: string;
  useAsIntro: boolean;
  /** Durée totale d'affichage de l'intro (ms), fondus compris. */
  durationMs: number;
  /** Fondu d'entrée (ms, 0 = aucun) ; chevauche le début de `durationMs`, ne l'allonge pas. */
  fadeInMs: number;
  /** Fondu de sortie (ms, 0 = aucun) ; chevauche la fin de `durationMs`, ne l'allonge pas. */
  fadeOutMs: number;
}

/**
 * `rough` : croquis à main levée (positions/composition), sans fichier — comme `text`, le contenu vit sur le calque.
 * `adjust` : calque de réglages (voir `ANIMATABLE_PROPS` — `hue`/`saturation`/`lightness`/`contrast`/`exposure`),
 * sans contenu propre ni fichier ; au rendu, applique ces réglages à tous les calques situés en dessous de lui
 * dans la liste (`backdrop-filter`, voir `renderer.ts`) plutôt qu'à lui-même. Son `opacity` sert d'intensité de
 * mélange de l'effet (0 = aucun effet, 1 = plein effet), ses autres propriétés (position/taille) délimitent la
 * zone affectée — plein cadre par défaut (voir `createAdjustLayer`).
 * `panel` : panneau, surface de couleur uniforme de forme paramétrable, avec ou sans bord (voir
 * `PanelContent`) — sans fichier, comme `text`/`rough`.
 */
export const LAYER_KINDS = [...ASSET_TYPES, 'text', 'rough', 'adjust', 'panel'] as const;
export type LayerKind = (typeof LAYER_KINDS)[number];

/**
 * `mask*` : géométrie du masque (`Mask`), animable comme les autres propriétés — images clés et
 * préréglages de transition (iris, balayage, adoucissement…) ; absentes de sens tant que `Layer.mask`
 * n'est pas défini, mais toujours présentes dans `LayerProps` (comme `volume`/`pan` pour un calque non audio).
 *
 * `shake*` : tremblement de caméra (micro-décalages aléatoires position/rotation, voir `shakeOffset` dans
 * `@turbomedia/player`) — déterministe (graine = id du calque), donc reproductible à l'export comme pendant
 * le défilement ; `shakeIntensity` 0 = aucun effet. `blink*` : clignotement en boucle (opacité oscillante,
 * voir `blinkMultiplier`) — `blinkAmount` 0 = aucun effet, `blinkChaos` règle le motif de régulier (0) à
 * irrégulier (1). `chromaAmount` : aberration chromatique (décalage des canaux rouge/bleu via un filtre
 * SVG dédié, construit dans `renderer.ts`) — 0 = aucun effet.
 * `hue`/`saturation`/`contrast`/`exposure` : étalonnage via les fonctions CSS natives (`hue-rotate`/
 * `saturate`/`contrast`/`brightness`) ; `lightness` (décalage additif, distinct de l'exposition, qui est
 * multiplicative) passe par le même filtre SVG que l'aberration chromatique. Toutes ces propriétés
 * s'appliquent à CHAQUE calque visuel (y compris `adjust`, dont elles définissent l'effet appliqué aux
 * calques inférieurs plutôt qu'à lui-même) ; sans effet sur un calque `audio`.
 */
export const ANIMATABLE_PROPS = [
  'x',
  'y',
  'width',
  'height',
  'rotation',
  'scale',
  'opacity',
  'volume',
  'pan',
  'progress',
  'maskX0',
  'maskY0',
  'maskX1',
  'maskY1',
  'maskFeather',
  'shakeIntensity',
  'shakeSpeed',
  'blinkAmount',
  'blinkSpeed',
  'blinkChaos',
  'chromaAmount',
  'hue',
  'saturation',
  'lightness',
  'contrast',
  'exposure',
] as const;
export type AnimatableProp = (typeof ANIMATABLE_PROPS)[number];
export type LayerProps = Record<AnimatableProp, number>;

export const EASINGS = ['linear', 'ease-in', 'ease-out', 'ease-in-out', 'hold', 'bezier'] as const;
export type Easing = (typeof EASINGS)[number];

/**
 * Courbe de Bézier cubique `[x1, y1, x2, y2]`, mêmes conventions que `cubic-bezier()` en CSS : la
 * courbe va de (0, 0) à (1, 1), x = progression du temps (x1, x2 dans [0, 1]), y = progression de la
 * valeur (peut sortir de [0, 1] : dépassement, rebond).
 */
export type BezierCurve = [number, number, number, number];

/** Courbe donnée à une clé passée en « bezier » sans courbe explicite (`ease` CSS). */
export const DEFAULT_BEZIER: BezierCurve = [0.25, 0.1, 0.25, 1];

/**
 * Image clé : `ease` décrit l'interpolation entre cette clé et la suivante ; `bezier` porte la courbe
 * quand `ease` vaut `bezier` (absente sinon). Une clé « bezier » rend le projet version 2.
 */
export interface Keyframe {
  t: number;
  v: number;
  ease: Easing;
  bezier?: BezierCurve;
}

export type Tracks = Partial<Record<AnimatableProp, Keyframe[]>>;

export const FITS = ['fill', 'contain', 'cover'] as const;
export type Fit = (typeof FITS)[number];

/**
 * Mode de fusion d'un calque avec ce qui est peint sous lui (les calques inférieurs et le fond de la
 * scène), comme dans les logiciels de retouche. Ordre et familles calqués sur Photoshop : normal ;
 * obscurcir ; éclaircir ; contraste ; comparaison ; composantes. `add` = densité linéaire − (ajout),
 * `subtract` = soustraction (calque retranché du fond) ; les autres portent leur nom CSS standard.
 */
export const BLEND_MODES = [
  'normal',
  'darken',
  'multiply',
  'color-burn',
  'lighten',
  'screen',
  'color-dodge',
  'add',
  'overlay',
  'soft-light',
  'hard-light',
  'difference',
  'exclusion',
  'subtract',
  'hue',
  'saturation',
  'color',
  'luminosity',
] as const;
export type BlendMode = (typeof BLEND_MODES)[number];

/**
 * Lecture d'un calque audio/vidéo : `simple` = une seule fois ; `loop` = en boucle tout le long de la
 * séquence ; `section` = une seule fois pendant la lecture, mais quand la séquence attend un clic à un
 * point d'arrêt, le son rejoue en boucle la section qui vient d'être lue (du point d'arrêt précédent à
 * celui-ci) ; à la reprise, il repart de l'endroit où la lecture s'était arrêtée.
 */
export const MEDIA_LOOP_MODES = ['simple', 'loop', 'section'] as const;
export type MediaLoopMode = (typeof MEDIA_LOOP_MODES)[number];

/**
 * Orientation de lecture dans le lecteur : comment le spectateur tient son écran. `auto` : l'histoire
 * s'affiche droite, comme l'appareil est tenu. `landscape` / `portrait` : si l'écran est tenu dans l'autre
 * sens (téléphone en portrait pour une histoire à lire en paysage, rotation automatique bloquée, page
 * intégrée…), le lecteur fait pivoter l'histoire d'un quart de tour pour remplir l'écran : on tourne
 * l'appareil pour lire.
 */
export const READING_ORIENTATIONS = ['auto', 'portrait', 'landscape'] as const;
export type ReadingOrientation = (typeof READING_ORIENTATIONS)[number];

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

/**
 * Un trait de croquis : son tracé (SVG `d`, déjà lissé) et son propre style, figés au moment où il
 * est dessiné — changer `RoughContent.color`/`strokeWidth` (proposés pour le PROCHAIN trait)
 * n'affecte donc jamais les traits déjà posés.
 */
export interface RoughStroke {
  d: string;
  color: string;
  /** Épaisseur de base (px), modulée point par point par `widths` quand présent. */
  width: number;
  /**
   * Facteur d'épaisseur (0–1) capté à chaque point du tracé depuis la pression du stylet (un par
   * point source de `d`, donc un de plus que son nombre de segments `C`) ; absent = épaisseur
   * constante (`width`) — trait dessiné à la souris/au doigt, sans capteur de pression.
   */
  widths?: number[];
  /** Outil du trait ; absent = crayon d'origine (trait plein, sans texture) — projets antérieurs aux pinceaux. */
  tool?: RoughTool;
  /** Pinceau (voir `ROUGH_BRUSHES`) ; absent ou inconnu : celui par défaut de l'outil. */
  brush?: string;
  /** Calque lié (0 à nombre de calques - 1) qui porte le trait ; absent = 0. */
  layer?: number;
  /** Réglages du pinceau figés sur le trait (pinceau personnalisé) : modifier ensuite le pinceau ne change pas ce trait. */
  params?: RoughBrushParams;
  /** Zone (chemins fermés, coordonnées du croquis) hors de laquelle le trait est coupé — sélection au lasso active quand il a été posé. */
  clip?: string;
  /** `d` est une zone fermée à remplir (pot de peinture, sélection), pas un tracé : toujours le cas de l'aplat, et de la gomme de zone. */
  region?: boolean;
}

/** Un des calques liés d'un croquis : ils se déplacent, s'animent et s'exportent avec le calque « Croquis ». */
export interface RoughSublayer {
  name: string;
  visible: boolean;
  opacity: number;
  /** Mode de fusion du calque avec ceux qui sont dessous ; absent = normal. */
  blendMode?: BlendMode;
}

/**
 * Croquis à main levée : un calque pour poser rapidement positions et composition des éléments
 * d'une scène (storyboard/wireframe), sans fichier. Chaque trait dessiné devient un chemin SVG
 * lissé (même technique que `motionPath`) ; `width`/`height` fixent le plan de travail d'origine
 * du croquis, pour qu'il s'étire proprement si le calque est ensuite redimensionné.
 */
export interface RoughContent {
  strokes: RoughStroke[];
  width: number;
  height: number;
  /** Couleur/épaisseur proposées pour le PROCHAIN trait (outil croquis) — ne modifient pas les traits déjà dessinés, qui gardent les leurs. */
  color: string;
  strokeWidth: number;
  background: string;
  /** Outil, pinceau et calque actifs pour le PROCHAIN trait ; absents = crayon, pinceau par défaut, premier calque. */
  tool?: RoughTool;
  brush?: string;
  activeLayer?: number;
  /** Les calques liés, de 5 à 7 (nom, visibilité, opacité, fusion) ; absent = valeurs par défaut (`roughLayers`). */
  layers?: RoughSublayer[];
  /** Pinceaux personnalisés (éditeur de pinceau) ; absents = seulement ceux du catalogue. */
  brushes?: RoughCustomBrush[];
}

/** Égaliseur 3 bandes (gains en dB, 0 = plat). */
export interface AudioEQ {
  low: number;
  mid: number;
  high: number;
}

export const AUDIO_FILTER_TYPES = ['none', 'lowpass', 'highpass'] as const;
export type AudioFilterType = (typeof AUDIO_FILTER_TYPES)[number];

export interface AudioFilter {
  type: AudioFilterType;
  /** Fréquence de coupure (Hz). */
  frequency: number;
  /** Résonance (Q) autour de la coupure. */
  resonance: number;
}

export interface AudioCompressor {
  enabled: boolean;
  /** Seuil (dB) au-delà duquel la compression s'applique. */
  threshold: number;
  ratio: number;
  /** Attaque et relâchement, en secondes. */
  attack: number;
  release: number;
}

export interface AudioReverb {
  /** Proportion de signal traité (0 = sec, 1 = tout mouillé). */
  mix: number;
  /** Durée de la décroissance, en secondes. */
  decay: number;
}

/** Chaîne d'effets audio d'un calque, indépendante des autres pistes du mixeur. */
export interface AudioEffects {
  eq: AudioEQ;
  filter: AudioFilter;
  compressor: AudioCompressor;
  reverb: AudioReverb;
}

export interface Layer {
  id: string;
  name: string;
  kind: LayerKind;
  /** Référence vers `Project.assets` (absente pour les calques texte/croquis). */
  assetId?: string;
  text?: TextContent;
  rough?: RoughContent;
  panel?: PanelContent;
  /** Référence vers `Sequence.groups` ; absente = calque hors de tout groupe. */
  groupId?: string;
  /** Fenêtre de présence du calque dans la séquence. */
  start: number;
  end: number;
  visible: boolean;
  /** Verrouillé : non sélectionnable sur le canvas de l'éditeur. */
  locked: boolean;
  /** Interactif : reçoit les clics dans le player (iframe, vidéo avec contrôles…). */
  interactive: boolean;
  /** Muet dans le mixeur, indépendamment de `visible` (qui masque aussi l'image d'une vidéo). */
  muted: boolean;
  fit: Fit;
  /** Mode de fusion avec les calques inférieurs ; absent = `normal` (anciens projets inchangés). */
  blendMode?: BlendMode;
  /** Décalage de lecture du média (ms) au début du calque. */
  mediaOffset: number;
  /** Boucle du média sur toute la séquence (mode `loop`, voir `mediaLoopMode`). */
  loop: boolean;
  /**
   * Mode de lecture du média quand il diffère de ce que dit `loop` : seule la valeur `section` est
   * enregistrée (absent = `loop` ou `simple` selon `loop`, donc anciens projets inchangés). Lire et
   * écrire via `mediaLoopMode` / `withMediaLoopMode`.
   */
  loopMode?: 'section';
  /** Valeurs de base, utilisées quand une propriété n'a pas d'images clés. */
  props: LayerProps;
  tracks: Tracks;
  /** Effets audio (calques audio/vidéo) ; absent = valeurs neutres (`DEFAULT_AUDIO_EFFECTS`). */
  audioEffects?: AudioEffects;
  /** Trajectoire de mouvement dessinée à la main ; remplace x/y (mais pas rotation/échelle/opacité) tant qu'elle est définie. */
  motionPath?: MotionPath;
  /** Recadrage à une forme (clip-path) ; absent = pas de recadrage (calque rectangulaire complet). */
  crop?: Shape;
  /** Bordure tracée autour du contour visible (sa forme de recadrage si définie, sinon son cadre) ; absente = pas de bordure. */
  border?: Border;
  /** Masque par forme (alpha) ; absent = pas de masque. */
  mask?: Mask;
  /** Déformation par maillage (calques `image` uniquement) ; absente = image rendue telle quelle. Voir `LayerDeform`. */
  deform?: LayerDeform;
  /** Rattachement aux os du squelette de son groupe (voir `LayerBinding`, `GroupRig`). */
  bind?: LayerBinding;
  /**
   * Plans du découpage (`Shot.id` de sa séquence) auxquels ce calque est lié : relie une partie de la
   * timeline à une section du découpage. Plusieurs plans possibles (un son qui en traverse plusieurs) ;
   * absent = aucun lien. Un calque d'un groupe hérite en plus des liens de son groupe (voir
   * `effectiveShotIds`). Purement éditorial : jamais lu par le player.
   */
  shotIds?: string[];
}

/**
 * Maillage d'une image déformable : grille régulière de `cols` × `rows` cellules (2 triangles chacune)
 * posée sur le CONTENU de l'image (son rectangle d'affichage selon `Layer.fit`, pas la boîte du
 * calque). Régénérée de façon déterministe à partir de ces seuls paramètres (voir `buildMeshGeometry`)
 * — le fichier ne stocke ni sommets, ni UV, ni indices.
 * `trim` : l'éditeur retire du maillage les cellules entièrement transparentes de l'image ; `cull`
 * en garde le résultat (index de cellule `row * cols + col`), calculé une fois par l'éditeur à partir des
 * pixels — le player ne peut pas toujours lire les pixels (image d'une autre origine, ouverture `file://`).
 */
export interface DeformMesh {
  cols: number;
  rows: number;
  trim: boolean;
  cull?: number[];
}

export const DEFORMER_KINDS = ['soft'] as const;
export type DeformerKind = (typeof DEFORMER_KINDS)[number];

/**
 * Point de contrôle « souple » : déplace de (`dx`, `dy`) les sommets proches de (`u`, `v`), avec une
 * influence qui décroît progressivement jusqu'à s'annuler à `radius` (voir `softWeight`).
 * Unités : coordonnées normalisées du contenu (0–1 sur la largeur pour `u`/`dx`, sur la hauteur pour
 * `v`/`dy`) ; `radius` est exprimé en hauteurs de contenu et mesuré dans l'espace des pixels (la zone
 * d'influence reste un cercle, même sur une image non carrée).
 */
export interface SoftDeformer {
  kind: 'soft';
  id: string;
  u: number;
  v: number;
  dx: number;
  dy: number;
  radius: number;
}

/**
 * Déformateurs procéduraux, appliqués dans l'ordre après les déplacements directs. Union extensible :
 * une rotation locale, une torsion, une courbure ou un « squash & stretch » s'ajouteront comme
 * nouveaux `kind` (type + évaluateur dans `DEFORMER_EVALUATORS` + lecture dans `validate.ts`).
 */
export type Deformer = SoftDeformer;

/**
 * Déformation d'une image par maillage (« warp »). Deux modes d'édition complémentaires, cumulés au
 * rendu : `offsets`, déplacement direct de chaque sommet (`[dx0, dy0, dx1, dy1, …]`, un couple par
 * sommet de la grille, mêmes unités normalisées que `SoftDeformer.dx/dy` ; absent = aucun), puis
 * `deformers`, déformations souples par points de contrôle.
 */
export interface LayerDeform {
  mesh: DeformMesh;
  offsets?: number[];
  deformers: Deformer[];
  /** Squelette qui anime l'image par « skinning », appliqué APRÈS le warp (voir `evaluateDeform`) ; absent = pas de rig. */
  skeleton?: Skeleton;
  /**
   * Images clés des paramètres de déformation sur la timeline de la séquence, par canal (voir
   * `DeformChannel`). Comme `Layer.tracks` pour les propriétés : la valeur de base (pose de l'os,
   * décalage du point souple) s'applique tant qu'un canal n'a pas de clé. Absent = rien d'animé.
   */
  tracks?: Record<string, Keyframe[]>;
  /** Animations autonomes (respiration, salut…) jouées par-dessus la timeline, voir `AnimationClip`. */
  clips?: AnimationClip[];
  /** Clip lancé automatiquement, en boucle de fond, dès que le calque est à l'écran (lecteur seulement). */
  autoplayClipId?: string;
}

/**
 * Canal animable d'une déformation : `bone:<id d'os>:rotation|x|y` (écart de pose de l'os, mêmes
 * unités que `BonePose`) ou `soft:<id de point souple>:dx|dy` (décalage du point, voir `SoftDeformer`).
 * Voir `boneChannel`, `softChannel`, `parseDeformChannel`.
 */
export type DeformChannel = string;

/**
 * Clip : animation nommée des canaux de déformation, sur son propre temps (0 → `duration` ms), jouée
 * indépendamment de la timeline de la séquence — y compris pendant qu'elle attend un clic à un point
 * d'arrêt. Ses valeurs remplacent celles de la timeline pour les canaux qu'il anime ; on passe d'un clip
 * à l'autre (ou au retour à la timeline) par un fondu de `blendIn` ms.
 */
export interface AnimationClip {
  id: string;
  name: string;
  duration: number;
  loop: boolean;
  /** Vitesse de lecture (1 = normale). */
  speed: number;
  /** Durée du fondu d'entrée (ms) quand ce clip démarre ou succède à un autre. */
  blendIn: number;
  tracks: Record<string, Keyframe[]>;
}

/**
 * Os d'un squelette, dans sa pose de REPOS (« setup ») : position de son articulation (tête) et
 * orientation, exprimées dans le repère de son parent — origine à la tête du parent, axe x le long du
 * parent ; pour un os racine, dans le repère du squelette (voir `Skeleton`). La queue de l'os est à
 * `length` le long de son axe x. Rotation en degrés, sens horaire (y vers le bas, comme à l'écran).
 * Les enfants ne sont pas stockés : ils se déduisent de `parentId` (voir `boneChildren`).
 */
export interface Bone {
  id: string;
  name: string;
  parentId?: string;
  x: number;
  y: number;
  rotation: number;
  length: number;
  /**
   * Contrainte de rotation (articulation) : bornes de l'écart de pose `BonePose.rotation`, en degrés
   * (coude, genou qui ne se plient que dans un sens). Absentes = rotation libre. Respectées par la pose
   * animée comme par la cinématique inverse.
   */
  minRotation?: number;
  maxRotation?: number;
}

/**
 * Écart d'un os à sa pose de repos (pose courante) : rotation ajoutée (degrés) et translation de son
 * articulation dans le repère de son parent. Champs absents = 0. C'est cette pose que l'étape
 * « animation » fera varier dans le temps ; la pose de repos, elle, ne change qu'en mode Setup.
 */
export interface BonePose {
  rotation?: number;
  x?: number;
  y?: number;
}

/** Nombre maximal d'os influençant un même sommet (limite classique du skinning, voir `SkinWeights`). */
export const MAX_BONE_INFLUENCES = 4;

/**
 * Poids peints : `MAX_BONE_INFLUENCES` emplacements par sommet du maillage, dans l'ordre des sommets.
 * `bones[k]` : index de l'os dans `Skeleton.bones` (−1 = emplacement vide) ; `weights[k]` : son poids.
 * Les poids d'un sommet sont normalisés (somme 1) ; un sommet sans aucune influence reste immobile.
 */
export interface SkinWeights {
  bones: number[];
  weights: number[];
}

/**
 * Squelette d'une image (cas « image unique »). Repère : celui du contenu de l'image, origine en haut à
 * gauche, unité = hauteur du contenu, l'image occupant `aspect` × 1 — un repère ISOTROPE (rotations
 * sans distorsion) fixé à la création, si bien que le squelette reste attaché au dessin même si le
 * calque est ensuite étiré. `bones` : pose de repos, parents avant enfants. `pose` : pose courante,
 * par id d'os (absent = repos). `skin` : poids peints ; absent = poids AUTOMATIQUES, recalculés à
 * partir de la pose de repos (voir `autoSkinWeights`) — ils suivent donc toute retouche du squelette
 * tant qu'on ne les a pas peints.
 */
export interface Skeleton {
  aspect: number;
  bones: Bone[];
  pose?: Record<string, BonePose>;
  skin?: SkinWeights;
  /** Chaînes de cinématique inverse à 2 segments (bras, jambes) ; absentes = pose directe seulement. */
  ik?: IkChain[];
}

/**
 * Cinématique inverse à deux segments : l'extrémité de l'os `boneId` (avant-bras, tibia) est amenée sur
 * la cible (`x`, `y`, repère du squelette) en orientant cet os et son parent (bras, cuisse) — pose
 * calculée, qui remplace leur rotation de pose. `bend` choisit le côté où plie l'articulation (coude,
 * genou). Cible animable comme un os (canaux `ik:<id>:x|y`). `enabled: false` rend la main à la pose directe.
 */
export interface IkChain {
  id: string;
  name: string;
  boneId: string;
  x: number;
  y: number;
  bend: 1 | -1;
  enabled: boolean;
}

/**
 * Squelette d'un GROUPE de calques (cas « image multicouche » : un calque par partie du corps). Repère :
 * celui du groupe au repos (pixels de scène, comme les positions de ses calques) ; `skeleton.aspect` y
 * vaut 1 et `skeleton.skin` est inutilisé — les calques s'attachent aux os par `Layer.bind`.
 * `tracks` : images clés des canaux (os, cibles IK) sur la timeline de la séquence.
 */
export interface GroupRig {
  skeleton: Skeleton;
  tracks?: Record<string, Keyframe[]>;
}

/**
 * Rattachement d'un calque membre d'un groupe riggé à ses os. Un seul os : le calque suit l'os comme une
 * pièce rigide (position et rotation de son articulation) — tout type de calque. Plusieurs os (image) :
 * son maillage se plie entre eux (poids automatiques, comme une articulation souple). La place du calque
 * au moment où l'os est au repos est sa place de référence.
 */
export interface LayerBinding {
  bones: string[];
}

/**
 * Formes utilisables pour le recadrage (`Layer.crop`) et le masquage (`Mask`) d'un calque.
 * `custom` : polygone tracé point par point à la souris/au doigt (voir `points`), pas une forme
 * régulière — n'est proposé par l'éditeur que pour le masque, mais reste un `ShapeKind` valide pour
 * `Shape` (recadrage) afin de ne pas dupliquer le type.
 */
export const SHAPE_KINDS = ['rect', 'square', 'circle', 'ellipse', 'triangle', 'diamond', 'polygon', 'custom'] as const;
export type ShapeKind = (typeof SHAPE_KINDS)[number];

/**
 * Forme géométrique définie par sa boîte englobante (`x0`/`y0`/`x1`/`y1`, % de la largeur/hauteur du
 * calque, 0–100 ; la rotation de la boîte elle-même suit celle du calque, pas besoin de la dupliquer
 * ici pour rect/square/circle/ellipse). `corner` (arrondi, % — rect/square), `sides` (nombre de
 * côtés, 3–12 — polygon) et `rotation` (degrés, propre à la forme — triangle/diamond/polygon)
 * ne s'appliquent qu'à certains `kind` et sont ignorés sinon.
 * `points` (`kind: 'custom'` uniquement) : sommets du polygone tracé par l'utilisateur, normalisés
 * en % (0–100) dans la boîte englobante NATURELLE du tracé (pas celle, animable, de `x0..y1`) — au
 * rendu, ils sont remis à l'échelle dans `x0..y1` courants, ce qui permet d'animer/transitionner un
 * polygone personnalisé en position/taille (mais pas sommet par sommet).
 */
export interface Shape {
  kind: ShapeKind;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  corner: number;
  sides: number;
  rotation: number;
  points?: [number, number][];
}

/**
 * Formes d'un panneau : toutes celles des masques (`SHAPE_KINDS`, polygone tracé `custom` compris)
 * plus `freehand`, un contour tracé à main levée (voir `PanelContent.path`).
 */
export const PANEL_SHAPE_KINDS = [...SHAPE_KINDS, 'freehand'] as const;
export type PanelShapeKind = (typeof PANEL_SHAPE_KINDS)[number];

/**
 * Panneau (`Layer.kind === 'panel'`) : surface de couleur uniforme qui remplit la boîte du calque
 * (`width`/`height`) selon sa forme. Comme pour `Mask`, `corner` (rect/square), `sides` (polygon) et
 * `rotation` (triangle/diamond/polygon) ne valent que pour certains `kind`.
 * `square`/`circle` gardent leurs proportions, centrés dans la boîte (côté/diamètre = la plus petite
 * dimension) ; `rect`/`ellipse`/`triangle`… s'étirent avec elle.
 * `points` (`custom`) : sommets du polygone tracé, en % (0–100) de la boîte du calque.
 * `path` (`freehand`) : contour fermé à main levée, chemin SVG lissé (`M x,y C …`) dont toutes les
 * coordonnées sont en % (0–100) de la boîte du calque — il s'étire donc avec elle, comme `points`.
 * `border` : bord tracé à l'intérieur de la forme (n'en déborde pas) ; absent = pas de bord.
 */
export interface PanelContent {
  fill: string;
  kind: PanelShapeKind;
  corner: number;
  sides: number;
  rotation: number;
  points?: [number, number][];
  path?: string;
  border?: Border;
}

export const BORDER_STYLES = ['solid', 'dashed', 'dotted'] as const;
export type BorderStyle = (typeof BORDER_STYLES)[number];

/** Bordure tracée autour du contour visible du calque. */
export interface Border {
  width: number;
  color: string;
  style: BorderStyle;
}

export const MASK_MODES = ['reveal', 'subtract'] as const;
export type MaskMode = (typeof MASK_MODES)[number];

/**
 * Masque par forme : `reveal` (classique, ne montre que l'intérieur) ou `subtract` (découpe
 * l'intérieur, effet pochoir inversé). Contrairement à `Shape` (utilisée par `Layer.crop`, statique),
 * la position/taille de la forme (`maskX0`/`maskY0`/`maskX1`/`maskY1`) et son adoucissement
 * (`maskFeather`) vivent dans `LayerProps`/`Tracks` — animables (images clés, transitions) comme
 * x/y/opacité. `Mask` ne garde que ce qui n'a pas de sens à animer en continu — y compris `points`
 * (`kind: 'custom'`), les sommets du polygone tracé (même convention que `Shape.points`) : leur forme
 * propre reste figée, mais la boîte `maskX0..maskY1` dans laquelle ils sont remis à l'échelle au
 * rendu reste animable, donc transitionnable en position/taille comme les autres formes de masque.
 * `border` : contour visible tracé sur la forme du masque elle-même — indépendant de `Layer.border`
 * (qui trace le recadrage ou le cadre complet), pour pouvoir visualiser/souligner le masque sans
 * passer par un recadrage.
 */
export interface Mask {
  kind: ShapeKind;
  corner: number;
  sides: number;
  rotation: number;
  mode: MaskMode;
  points?: [number, number][];
  border?: Border;
}

/**
 * Trajectoire de mouvement : courbe lissée (segments de Bézier cubiques) en coordonnées de scène,
 * dessinée à la souris ou au doigt. `progress` (0–1, animable comme les autres propriétés, avec
 * images clés et accélérations) détermine la position du calque le long de la courbe ; rotation,
 * échelle et opacité restent animées indépendamment, donc compatibles avec la trajectoire.
 */
export interface MotionPath {
  /** Chemin SVG (`d`), mêmes unités (pixels de scène) que les props `x`/`y`. */
  d: string;
}

/** Point d'arrêt turbomédia : la lecture s'y suspend jusqu'à l'action du lecteur. */
export interface Marker {
  id: string;
  t: number;
  label: string;
}

/** Tout ce qui porte des propriétés animables avec images clés : un calque, ou un groupe (voir `Group`). */
export interface Animated {
  props: LayerProps;
  tracks: Tracks;
}

/**
 * Groupe de calques : organisation de la timeline (repli, couleur), actions en bloc, et une
 * transformation/des effets PROPRES, animables comme ceux d'un calque (`props`/`tracks`), appliqués à
 * tous ses membres comme un tout (voir `composeGroupState`) : chaque calque garde ses propres valeurs,
 * exprimées dans le repère du groupe, si bien que leurs alignements respectifs sont préservés quelle
 * que soit la position/rotation/échelle du groupe.
 *
 * Le groupe se comporte comme un calque dont le cadre serait la boîte englobante de ses membres au
 * moment du regroupement : `originX`/`originY` en fixent la position « au repos », `props.width`/
 * `props.height` la taille (non éditables — seule l'échelle, uniforme, est proposée), `props.x`/`props.y`
 * sa position courante. Les membres sont donc décalés de `(x − originX, y − originY)`, puis pivotés/mis à
 * l'échelle autour du centre de ce cadre — exactement comme un calque autour de son propre centre.
 *
 * Invariant maintenu par les fonctions de `edit.ts` : les calques d'un même groupe sont toujours
 * contigus dans `Sequence.layers`, pour qu'un groupe reste un seul bloc dans la timeline. Pas
 * d'imbrication : un groupe ne contient que des calques, jamais un autre groupe.
 */
export interface Group extends Animated {
  id: string;
  name: string;
  /** Couleur d'identification dans la timeline (pastille, bordure de la barre récapitulative). */
  color: string;
  /** Replié : seule la ligne d'en-tête du groupe reste visible dans la timeline (ses calques restent dans `Sequence.layers`, rendu inchangé). */
  collapsed: boolean;
  originX: number;
  originY: number;
  /** Squelette du groupe (cas multicouche, voir `GroupRig`) ; absent = groupe ordinaire. */
  rig?: GroupRig;
  /** Plans du découpage auxquels le groupe (donc chacun de ses calques) est lié — voir `Layer.shotIds`. */
  shotIds?: string[];
}

/**
 * Plan du découpage de la séquence (piste « Découpage » de la timeline) : texte de description d'un
 * plan/d'une scène, purement informatif — guide d'édition calé sur le temps, jamais rendu par le
 * player. Le découpage est CONTIGU par construction : seul le début de chaque plan est stocké, sa fin
 * est le début du plan suivant (ou la fin de la séquence) — ni trou ni chevauchement possibles, on ne
 * fait que couper, déplacer une coupe ou fusionner (voir `splitShotAt`/`moveShotStart`/`removeShot`).
 */
export interface Shot extends ShotDetails {
  id: string;
  /** Début (ms). Le premier plan commence toujours à 0. */
  start: number;
  /** Titre court facultatif (vide = « Plan N »). */
  title: string;
  text: string;
}

/** Valeur de plan (échelle de cadrage), du plus large au plus serré. */
export const SHOT_FRAMINGS = ['extreme-wide', 'wide', 'full', 'american', 'medium', 'medium-close', 'close-up', 'extreme-close-up', 'insert'] as const;
export type ShotFraming = (typeof SHOT_FRAMINGS)[number];
/** Angle de prise de vue. */
export const SHOT_ANGLES = ['eye-level', 'high', 'low', 'overhead', 'dutch', 'pov', 'over-shoulder'] as const;
export type ShotAngle = (typeof SHOT_ANGLES)[number];
/** Mouvement de caméra (ou son équivalent animé : parallaxe, zoom dans l'image…). */
export const SHOT_MOVEMENTS = ['static', 'pan', 'tilt', 'dolly-in', 'dolly-out', 'tracking', 'zoom-in', 'zoom-out', 'handheld', 'parallax'] as const;
export type ShotMovement = (typeof SHOT_MOVEMENTS)[number];
/** Intérieur / extérieur, comme en tête d'une scène de scénario. */
export const SHOT_SETTINGS = ['int', 'ext', 'int-ext'] as const;
export type ShotSetting = (typeof SHOT_SETTINGS)[number];
export const SHOT_TIMES_OF_DAY = ['dawn', 'day', 'dusk', 'night'] as const;
export type ShotTimeOfDay = (typeof SHOT_TIMES_OF_DAY)[number];
/** Avancement de la production du plan. */
export const SHOT_STATUSES = ['todo', 'wip', 'review', 'done'] as const;
export type ShotStatus = (typeof SHOT_STATUSES)[number];

/** Champs texte libres d'un plan (voir `ShotDetails`), dans l'ordre d'affichage. */
export const SHOT_TEXT_FIELDS = ['goal', 'mood', 'tone', 'location', 'dialogue', 'sound'] as const;
export type ShotTextField = (typeof SHOT_TEXT_FIELDS)[number];

/**
 * Fiche d'un plan, en plus de son titre/sa description : informations de mise en scène et de
 * production, toutes facultatives (champ absent = non renseigné, jamais écrit vide dans le fichier).
 * Purement éditoriales, comme le plan lui-même : jamais lues par le player.
 */
export interface ShotDetails {
  /** Objectif / intention du plan dans le récit (ce que le lecteur doit comprendre ou ressentir). */
  goal?: string;
  /** Ambiance (lumière, atmosphère : « pluvieuse, néons blafards »…). */
  mood?: string;
  /** Ton (dramatique, comique, inquiétant…). */
  tone?: string;
  /** Décor / lieu. */
  location?: string;
  /** Dialogues, voix off, texte à l'écran (bulles, récitatifs). */
  dialogue?: string;
  /** Son : musique, bruitages, silence. */
  sound?: string;
  framing?: ShotFraming;
  angle?: ShotAngle;
  movement?: ShotMovement;
  setting?: ShotSetting;
  timeOfDay?: ShotTimeOfDay;
  status?: ShotStatus;
  /** Personnages présents (noms libres, sans doublon). */
  characters?: string[];
  /** Palette de couleurs dominantes / d'étalonnage (`#rrggbb`). */
  palette?: string[];
  /** Assets associés à ce plan (`Project.assets`). */
  assetIds?: string[];
}

export const PROJECT_TYPES = ['turbomedia', 'storyboard'] as const;
export type ProjectType = (typeof PROJECT_TYPES)[number];

export interface StoryboardPlan extends ShotDetails {
  id: string;
  title: string;
  text: string;
  /** Durée prévue (ms) pour la conversion en plan de timeline. */
  durationMs: number;
  /** Liens vers les plans générés en mode TurboMédia. */
  links?: { sequenceId: string; shotId: string }[];
}

export interface StoryboardScene {
  id: string;
  title: string;
  synopsis: string;
  /** Assets associés à la scène (`Project.assets`). */
  assetIds?: string[];
  plans: StoryboardPlan[];
}

export interface StoryboardSequence {
  id: string;
  title: string;
  /** Assets associés à la séquence (`Project.assets`). */
  assetIds?: string[];
  scenes: StoryboardScene[];
}

export interface StoryboardScript {
  sequences: StoryboardSequence[];
}

export interface Sequence {
  id: string;
  name: string;
  duration: number;
  background: string;
  /** Ordre de rendu : index 0 = arrière-plan. */
  layers: Layer[];
  markers: Marker[];
  groups: Group[];
  /** Découpage en plans, triés par début (vide = pas de découpage). Voir `Shot`. */
  shots: Shot[];
  /** Couverture propre à cette séquence ; ignorée tant que `Project.sequenceCoversEnabled` est désactivé. */
  cover?: Cover;
}

export interface Stage {
  width: number;
  height: number;
  background: string;
}

/**
 * Personnalisation de l'écran de chargement du lecteur pour ce projet. Chaque champ absent garde la
 * valeur par défaut (logo HINOIA, phrase habituelle).
 */
export interface SplashConfig {
  /** Phrase sous la barre de progression. Absente : phrase par défaut ; chaîne vide : aucune phrase. */
  message?: string;
  /** Image (asset du projet) remplaçant le logo HINOIA. */
  logoAssetId?: string;
  /** Logo personnalisé : teinté aux couleurs du thème (silhouette, comme le logo HINOIA) plutôt qu'affiché tel quel. */
  logoTint?: boolean;
}

export interface Project {
  format: typeof FORMAT_ID;
  /** Version requise par le contenu (voir `FORMAT_VERSION`, `requiredFormatVersion`). */
  version: FormatVersion;
  id: string;
  /** Type du projet : storyboard (préparation) ou turbomedia (édition finale). */
  projectType?: ProjectType;
  title: string;
  createdAt: string;
  updatedAt: string;
  stage: Stage;
  assets: Asset[];
  customFonts: CustomFont[];
  /** Couverture du projet (vignette, et éventuellement intro de la première séquence). */
  cover?: Cover;
  /** Active, pour tout le projet, la possibilité de définir une couverture par séquence (`Sequence.cover`). */
  sequenceCoversEnabled: boolean;
  /** Écran de chargement du lecteur personnalisé pour ce projet ; absent : valeurs par défaut. */
  splash?: SplashConfig;
  /**
   * Le spectateur peut-il annoter l'écran du lecteur (tracer, surligner, encadrer, capturer) ? Absent = oui.
   * `false` : la fonction n'est pas exposée par le lecteur, quelle que soit la page qui intègre le projet exporté.
   */
  annotations?: boolean;
  /**
   * Le spectateur peut-il filmer l'écran du lecteur (lecture et annotations) et enregistrer la vidéo ? Absent = oui.
   * `false` : la fonction n'est pas exposée par le lecteur, quelle que soit la page qui intègre le projet exporté.
   */
  recording?: boolean;
  /**
   * Orientation de lecture proposée par défaut sur mobile/tablette (voir `READING_ORIENTATIONS`) ; absent =
   * `auto`. Le spectateur peut la changer avec le bouton d'orientation du lecteur.
   */
  orientation?: Exclude<ReadingOrientation, 'auto'>;
  /** Script narratif source, présent surtout pour les projets storyboard. */
  storyboard?: StoryboardScript;
  sequences: Sequence[];
}

/** État calculé d'un calque à un instant donné. */
export interface LayerState extends LayerProps {
  active: boolean;
}
