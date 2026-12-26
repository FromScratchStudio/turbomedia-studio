/**
 * Opérations d'édition pures et immuables : chaque fonction renvoie un nouvel objet,
 * ce qui rend l'annuler/rétablir trivial côté éditeur.
 */
import {
  findKeyframe,
  isAnimated,
  KEYFRAME_EPSILON,
  moveKeyframe,
  removeKeyframe,
  samplePropertyAt,
  shiftTracks,
  upsertKeyframe,
} from './animation';
import { defaultBrushFor, isCustomBrushId, normalizeBrushParams, resolveBrush, brushParams, type RoughBrushParams, type RoughCustomBrush, ROUGH_MAX_LAYERS, ROUGH_MIN_LAYERS, type RoughTool } from './roughBrushes';
import { createGroup, createSequence, defaultBorder, defaultMask, defaultPanel, defaultRough, defaultShape, DEFAULT_AUDIO_EFFECTS, defaultRoughLayerName, roughLayers } from './factory';
import { bakeGroupIntoLayer, groupTimeRange, layersBox } from './group';
import { moveDeformKeyframesAt, removeDeformKeyframesAt, setDeformKeyframesEaseAt, shiftDeformTracks, withEase } from './deform/animate';
import type { ChannelHost } from './deform/channels';
import { createId } from './ids';
import type {
  ReadingOrientation,
  AnimatableProp,
  Animated,
  Asset,
  AssetReplacement,
  AudioEffects,
  BezierCurve,
  Border,
  Cover,
  CustomFont,
  Easing,
  BlendMode,
  Fit,
  Group,
  Layer,
  LayerProps,
  Marker,
  Mask,
  MotionPath,
  PanelContent,
  Project,
  RoughContent,
  RoughSublayer,
  RoughStroke,
  Sequence,
  SplashConfig,
  Shape,
  Stage,
  TextContent,
  Tracks,
} from './types';

// ─── Accès ────────────────────────────────────────────────────────────────────

export function findSequence(project: Project, sequenceId: string): Sequence | undefined {
  return project.sequences.find((s) => s.id === sequenceId);
}

export function findLayer(sequence: Sequence | undefined, layerId: string | null | undefined): Layer | undefined {
  return layerId ? sequence?.layers.find((l) => l.id === layerId) : undefined;
}

export function findGroup(sequence: Sequence | undefined, groupId: string | null | undefined): Group | undefined {
  return groupId ? sequence?.groups.find((g) => g.id === groupId) : undefined;
}

export function findAsset(project: Project, assetId: string | undefined): Asset | undefined {
  return assetId ? project.assets.find((a) => a.id === assetId) : undefined;
}

export function mapSequence(project: Project, sequenceId: string, fn: (s: Sequence) => Sequence): Project {
  return { ...project, sequences: project.sequences.map((s) => (s.id === sequenceId ? fn(s) : s)) };
}

export function mapLayer(project: Project, sequenceId: string, layerId: string, fn: (l: Layer) => Layer): Project {
  return mapSequence(project, sequenceId, (s) => ({
    ...s,
    layers: s.layers.map((l) => (l.id === layerId ? fn(l) : l)),
  }));
}

export function touch(project: Project, now = new Date()): Project {
  return { ...project, updatedAt: now.toISOString() };
}

// ─── Propriétés & images clés ─────────────────────────────────────────────────

/*
 * Les fonctions d'images clés ci-dessous ne touchent qu'à `props`/`tracks` : génériques sur `Animated`,
 * elles servent aussi bien à un calque qu'à un groupe (voir `Group`), sans duplication.
 */

/**
 * Modifie une propriété à l'instant `t` : si elle est animée, crée/met à jour la clé à `t`,
 * sinon modifie la valeur de base.
 */
export function setLayerValue<T extends Animated>(layer: T, prop: AnimatableProp, value: number, t: number): T {
  if (isAnimated(layer, prop)) {
    return { ...layer, tracks: { ...layer.tracks, [prop]: upsertKeyframe(layer.tracks[prop], t, value) } };
  }
  return { ...layer, props: { ...layer.props, [prop]: value } };
}

export function setLayerValues<T extends Animated>(layer: T, values: Partial<Record<AnimatableProp, number>>, t: number): T {
  let next = layer;
  for (const [prop, value] of Object.entries(values) as [AnimatableProp, number][]) {
    next = setLayerValue(next, prop, value, t);
  }
  return next;
}

/** Ajoute une clé à `t` avec la valeur courante, ou la supprime si elle existe déjà. */
export function toggleKeyframe<T extends Animated>(layer: T, prop: AnimatableProp, t: number): T {
  const keys = layer.tracks[prop];
  if (findKeyframe(keys, t)) {
    const remaining = removeKeyframe(keys, t);
    const tracks = { ...layer.tracks };
    if (remaining.length > 0) tracks[prop] = remaining;
    else {
      delete tracks[prop];
      // La dernière clé supprimée devient la valeur de base pour ne pas faire « sauter » le calque.
      return { ...layer, tracks, props: { ...layer.props, [prop]: samplePropertyAt(layer, prop, t) } };
    }
    return { ...layer, tracks };
  }
  const value = samplePropertyAt(layer, prop, t);
  return { ...layer, tracks: { ...layer.tracks, [prop]: upsertKeyframe(keys, t, value) } };
}

export function removeKeyframeAt<T extends Animated>(layer: T, prop: AnimatableProp, t: number): T {
  return findKeyframe(layer.tracks[prop], t) ? toggleKeyframe(layer, prop, t) : layer;
}

/** Applique `fn` à la déformation de l'élément s'il s'agit d'un calque déformé (les groupes n'en ont pas). */
/**
 * Applique `fn` au porteur des canaux animés de l'élément : la déformation d'un calque image, ou le
 * squelette d'un groupe riggé (leurs images clés sont sur la même timeline que les propriétés).
 */
function mapItemDeform<T extends Animated>(item: T, fn: <H extends ChannelHost>(host: H) => H): T {
  const deform = (item as Partial<Layer>).deform;
  if (deform) {
    const next = fn(deform);
    return next === deform ? item : { ...item, deform: next };
  }
  const rig = (item as Partial<Group>).rig;
  if (rig) {
    const next = fn(rig);
    return next === rig ? item : { ...item, rig: next };
  }
  return item;
}

/** Supprime toutes les clés situées à `t`, toutes propriétés confondues (canaux de déformation compris). */
export function removeKeyframesAt<T extends Animated>(layer: T, t: number): T {
  let next = layer;
  for (const prop of Object.keys(layer.tracks) as AnimatableProp[]) next = removeKeyframeAt(next, prop, t);
  return mapItemDeform(next, (d) => removeDeformKeyframesAt(d, t));
}

/** Courbe de la clé de `prop` située à `t` (`bezier` : courbe personnalisée, pour `ease: 'bezier'`). */
export function setKeyframeEase<T extends Animated>(layer: T, prop: AnimatableProp, t: number, ease: Easing, bezier?: BezierCurve): T {
  const keys = layer.tracks[prop];
  if (!findKeyframe(keys, t)) return layer;
  const updated = (keys ?? []).map((k) => (Math.abs(k.t - t) < KEYFRAME_EPSILON ? withEase(k, ease, bezier) : k));
  return { ...layer, tracks: { ...layer.tracks, [prop]: updated } };
}

/** Courbe de toutes les clés situées à `t` (propriétés et canaux de déformation). */
export function setKeyframesEaseAt<T extends Animated>(layer: T, t: number, ease: Easing, bezier?: BezierCurve): T {
  let next = layer;
  for (const prop of Object.keys(layer.tracks) as AnimatableProp[]) next = setKeyframeEase(next, prop, t, ease, bezier);
  return mapItemDeform(next, (d) => setDeformKeyframesEaseAt(d, t, ease, bezier));
}

export function moveLayerKeyframe<T extends Animated>(layer: T, prop: AnimatableProp, from: number, to: number): T {
  return { ...layer, tracks: { ...layer.tracks, [prop]: moveKeyframe(layer.tracks[prop], from, to) } };
}

/** Déplace les clés de toutes les propriétés situées à `from`. */
export function moveKeyframesAt<T extends Animated>(layer: T, from: number, to: number): T {
  let next = layer;
  for (const prop of Object.keys(layer.tracks) as AnimatableProp[]) {
    if (findKeyframe(layer.tracks[prop], from)) next = moveLayerKeyframe(next, prop, from, to);
  }
  return mapItemDeform(next, (d) => moveDeformKeyframesAt(d, from, to));
}

/** Modifie la chaîne d'effets audio du calque, à partir des valeurs neutres si elle n'en a pas encore. */
export function updateAudioEffects(layer: Layer, fn: (effects: AudioEffects) => AudioEffects): Layer {
  return { ...layer, audioEffects: fn(layer.audioEffects ?? DEFAULT_AUDIO_EFFECTS) };
}

/** Définit (`d`) ou retire (`null`) la trajectoire de mouvement du calque ; x/y restent inchangés et reprennent effet si elle est retirée. */
export function setMotionPath(layer: Layer, d: string | null): Layer {
  if (d === null) {
    const { motionPath, ...rest } = layer;
    return rest;
  }
  return { ...layer, motionPath: { d } };
}

// ─── Recadrage, bordure, masque ───────────────────────────────────────────────

/** Modifie (ou active, depuis la forme de départ) le recadrage du calque. */
export function updateCrop(layer: Layer, fn: (shape: Shape) => Shape): Layer {
  return { ...layer, crop: fn(layer.crop ?? defaultShape()) };
}

export function clearCrop(layer: Layer): Layer {
  const { crop, ...rest } = layer;
  return rest;
}

/** Modifie (ou active, depuis les valeurs de départ) la bordure du calque. */
export function updateBorder(layer: Layer, fn: (border: Border) => Border): Layer {
  return { ...layer, border: fn(layer.border ?? defaultBorder()) };
}

export function clearBorder(layer: Layer): Layer {
  const { border, ...rest } = layer;
  return rest;
}

/** Modifie (ou active, depuis les valeurs de départ) le masque du calque. */
export function updateMask(layer: Layer, fn: (mask: Mask) => Mask): Layer {
  return { ...layer, mask: fn(layer.mask ?? defaultMask()) };
}

export function clearMask(layer: Layer): Layer {
  const { mask, ...rest } = layer;
  return rest;
}

/** Définit les sommets d'un masque « polygone personnalisé » tracé à la main (force `kind: 'custom'`). */
export function setMaskPoints(layer: Layer, points: [number, number][]): Layer {
  return updateMask(layer, (m) => ({ ...m, kind: 'custom', points }));
}

// ─── Croquis (calques « rough ») ───────────────────────────────────────────────

/** Modifie le croquis à partir des valeurs neutres si le calque n'en a pas encore (calé sur la scène). */
export function updateRough(layer: Layer, stage: Stage, fn: (rough: RoughContent) => RoughContent): Layer {
  return { ...layer, rough: fn(layer.rough ?? defaultRough(stage)) };
}

/**
 * Ajoute un trait (chemin SVG déjà lissé) au croquis, avec la couleur/épaisseur courantes du
 * croquis (`color`/`strokeWidth`) figées sur ce trait — les changer par la suite n'affectera que
 * les prochains traits. `widths` : facteurs de pression par point (stylet uniquement).
 */
export function addRoughStroke(layer: Layer, stage: Stage, d: string, widths?: number[], options: { clip?: string } = {}): Layer {
  return updateRough(layer, stage, (r) => {
    const tool = r.tool ?? 'pencil';
    const stroke: RoughStroke = { d, color: r.color, width: r.strokeWidth, ...(widths && tool !== 'paint' ? { widths } : {}) };
    // Les croquis d'avant les pinceaux (aucun outil choisi) gardent leur trait d'origine : on n'étiquette que les choix explicites.
    if (r.tool || r.brush || r.activeLayer) {
      stroke.tool = tool;
      const brush = resolveBrush(tool, r.brush, r.brushes);
      stroke.brush = brush.id;
      if (isCustomBrushId(brush.id)) stroke.params = brushParams(brush);
      stroke.layer = clampRoughLayer(r.activeLayer ?? 0, roughLayers(r).length);
    }
    if (options.clip) stroke.clip = options.clip;
    return { ...r, strokes: [...r.strokes, stroke] };
  });
}

/**
 * Ajoute une ZONE fermée (`d` = un ou plusieurs contours) au calque lié actif : remplie de la couleur courante
 * (aplat — pot de peinture, sélection) ou, avec `erase`, effacée de ce calque. `clip` : sélection active.
 */
export function addRoughRegion(layer: Layer, stage: Stage, d: string, options: { erase?: boolean; clip?: string } = {}): Layer {
  return updateRough(layer, stage, (r) => {
    const tool: RoughTool = options.erase ? 'eraser' : 'paint';
    const brush = resolveBrush(tool, undefined);
    const stroke: RoughStroke = {
      d,
      color: r.color,
      width: r.strokeWidth,
      tool,
      brush: brush.id,
      layer: clampRoughLayer(r.activeLayer ?? 0, roughLayers(r).length),
      region: true,
    };
    if (options.clip) stroke.clip = options.clip;
    return { ...r, strokes: [...r.strokes, stroke] };
  });
}

const clampRoughLayer = (i: number, count: number) => Math.max(0, Math.min(count - 1, Math.round(i) || 0));

/** Change d'outil pour les prochains traits ; le pinceau revient à celui par défaut de l'outil. */
export function setRoughTool(layer: Layer, stage: Stage, tool: RoughTool): Layer {
  return updateRough(layer, stage, (r) => ({ ...r, tool, brush: defaultBrushFor(tool).id }));
}

/** Pinceau des prochains traits (ignoré s'il n'appartient pas à l'outil courant). */
export function setRoughBrush(layer: Layer, stage: Stage, brushId: string): Layer {
  return updateRough(layer, stage, (r) => ({ ...r, brush: resolveBrush(r.tool ?? 'pencil', brushId, r.brushes).id }));
}

/**
 * Enregistre un pinceau personnalisé (nouveau si `id` est absent) et le sélectionne. Les traits déjà posés
 * avec un pinceau personnalisé gardent leurs réglages d'origine.
 */
export function saveRoughBrush(layer: Layer, stage: Stage, brush: { id?: string; name: string; tool: RoughTool; params: Partial<RoughBrushParams> }): Layer {
  return updateRough(layer, stage, (r) => {
    const id = brush.id && isCustomBrushId(brush.id) ? brush.id : `custom-${createId().slice(0, 8)}`;
    const entry: RoughCustomBrush = { id, name: brush.name.trim() || 'Pinceau', tool: brush.tool, params: normalizeBrushParams(brush.params) };
    const others = (r.brushes ?? []).filter((b) => b.id !== id);
    const known = (r.brushes ?? []).some((b) => b.id === id);
    const brushes = known ? (r.brushes ?? []).map((b) => (b.id === id ? entry : b)) : [...others, entry];
    return { ...r, brushes, tool: brush.tool, brush: id };
  });
}

/** Supprime un pinceau personnalisé ; si c'était le pinceau actif, retour au pinceau par défaut de l'outil. */
export function deleteRoughBrush(layer: Layer, stage: Stage, brushId: string): Layer {
  return updateRough(layer, stage, (r) => {
    const brushes = (r.brushes ?? []).filter((b) => b.id !== brushId);
    const next: RoughContent = { ...r, brushes };
    if (r.brush === brushId) next.brush = defaultBrushFor(r.tool ?? 'pencil').id;
    if (brushes.length === 0) delete next.brushes;
    return next;
  });
}

/** Calque lié sur lequel dessiner. */
export function setRoughActiveLayer(layer: Layer, stage: Stage, index: number): Layer {
  return updateRough(layer, stage, (r) => ({ ...r, activeLayer: clampRoughLayer(index, roughLayers(r).length) }));
}

/** Nom, visibilité ou opacité d'un calque lié. */
export function updateRoughSublayer(layer: Layer, stage: Stage, index: number, patch: Partial<RoughSublayer>): Layer {
  return updateRough(layer, stage, (r) => {
    const layers = roughLayers(r);
    const i = clampRoughLayer(index, layers.length);
    const merged: RoughSublayer = { ...layers[i]!, ...patch, opacity: Math.max(0, Math.min(1, patch.opacity ?? layers[i]!.opacity)) };
    if (!merged.blendMode || merged.blendMode === 'normal') delete merged.blendMode;
    layers[i] = merged;
    return { ...r, layers };
  });
}

/** Ajoute un calque lié au-dessus des autres (7 au plus) et le rend actif. Sans effet au maximum. */
export function addRoughSublayer(layer: Layer, stage: Stage): Layer {
  return updateRough(layer, stage, (r) => {
    const layers = roughLayers(r);
    if (layers.length >= ROUGH_MAX_LAYERS) return r;
    return { ...r, layers: [...layers, { name: defaultRoughLayerName(layers.length), visible: true, opacity: 1 }], activeLayer: layers.length };
  });
}

/** Retire le dernier calque lié ajouté, avec ses traits (jamais en dessous de 5 calques). */
export function removeRoughSublayer(layer: Layer, stage: Stage): Layer {
  return updateRough(layer, stage, (r) => {
    const layers = roughLayers(r);
    if (layers.length <= ROUGH_MIN_LAYERS) return r;
    const last = layers.length - 1;
    return {
      ...r,
      layers: layers.slice(0, last),
      strokes: r.strokes.filter((s) => (s.layer ?? 0) < last),
      activeLayer: Math.min(r.activeLayer ?? 0, last - 1),
    };
  });
}

/** Efface tous les traits d'un seul calque lié. */
export function clearRoughSublayer(layer: Layer, index: number): Layer {
  if (!layer.rough) return layer;
  const i = clampRoughLayer(index, ROUGH_MAX_LAYERS);
  return { ...layer, rough: { ...layer.rough, strokes: layer.rough.strokes.filter((s) => (s.layer ?? 0) !== i) } };
}

/** Retire le dernier trait dessiné (annulation rapide pendant un croquis). */
export function undoRoughStroke(layer: Layer): Layer {
  if (!layer.rough || layer.rough.strokes.length === 0) return layer;
  return { ...layer, rough: { ...layer.rough, strokes: layer.rough.strokes.slice(0, -1) } };
}

/** Efface tous les traits (garde le style : couleur, épaisseur, fond). */
export function clearRoughStrokes(layer: Layer): Layer {
  if (!layer.rough) return layer;
  return { ...layer, rough: { ...layer.rough, strokes: [] } };
}

// ─── Panneaux (calques « panel ») ──────────────────────────────────────────────

/** Modifie le panneau à partir des valeurs par défaut si le calque n'en a pas encore. */
export function updatePanel(layer: Layer, fn: (panel: PanelContent) => PanelContent): Layer {
  return { ...layer, panel: fn(layer.panel ?? defaultPanel()) };
}

/** Polygone tracé (sommets en % de la boîte du calque) : force `kind: 'custom'`. */
export function setPanelPoints(layer: Layer, points: [number, number][]): Layer {
  return updatePanel(layer, (p) => ({ ...p, kind: 'custom', points }));
}

/** Contour à main levée (chemin lissé, coordonnées en % de la boîte du calque) : force `kind: 'freehand'`. */
export function setPanelPath(layer: Layer, path: string): Layer {
  return updatePanel(layer, (p) => ({ ...p, kind: 'freehand', path }));
}

/** Définit le bord du panneau, ou le retire (`null`). */
export function setPanelBorder(layer: Layer, border: Border | null): Layer {
  return updatePanel(layer, (p) => {
    const { border: _removed, ...rest } = p;
    return border ? { ...rest, border } : rest;
  });
}

// ─── Temporalité des calques ──────────────────────────────────────────────────

/** Déplace le calque dans le temps en emportant ses images clés. */
export function moveLayerInTime(layer: Layer, newStart: number): Layer {
  const start = Math.max(0, Math.round(newStart));
  const delta = start - layer.start;
  if (delta === 0) return layer;
  const moved: Layer = { ...layer, start, end: layer.end + delta, tracks: shiftTracks(layer.tracks, delta) };
  return layer.deform ? { ...moved, deform: shiftDeformTracks(layer.deform, delta) } : moved;
}

export function setLayerRange(layer: Layer, start: number, end: number): Layer {
  const s = Math.max(0, Math.round(start));
  return { ...layer, start: s, end: Math.max(s + 1, Math.round(end)) };
}

// ─── Calques ──────────────────────────────────────────────────────────────────

/** Ajoute le calque au premier plan. */
export function addLayer(sequence: Sequence, layer: Layer): Sequence {
  return { ...sequence, layers: [...sequence.layers, layer] };
}

export function removeLayer(sequence: Sequence, layerId: string): Sequence {
  const layers = sequence.layers.filter((l) => l.id !== layerId);
  return { ...sequence, ...pruneDegenerateGroups(layers, sequence.groups) };
}

export function duplicateLayer(sequence: Sequence, layerId: string): { sequence: Sequence; layer?: Layer } {
  const index = sequence.layers.findIndex((l) => l.id === layerId);
  const source = sequence.layers[index];
  if (!source) return { sequence };
  const copy: Layer = { ...structuredClone(source), id: createId(), name: `${source.name} (copie)` };
  const layers = [...sequence.layers];
  layers.splice(index + 1, 0, copy);
  return { sequence: { ...sequence, layers }, layer: copy };
}

/**
 * « Mise en page » copiable d'un calque vers un autre : tout ce qui définit son apparence et son
 * animation (position/taille/rotation/échelle/opacité et leurs images clés/transitions, mode de fusion, recadrage,
 * bordure, masque, effets audio, trajectoire, style de texte) — jamais son identité, son contenu ni
 * sa place dans la timeline (id, nom, type, asset, texte, début/fin, verrouillage…).
 */
export interface LayerStyle {
  props: LayerProps;
  tracks: Tracks;
  fit: Fit;
  loop: boolean;
  /** Boucle de section (voir `Layer.loopMode`) ; absent = selon `loop`. */
  loopMode?: 'section';
  /** Mode de fusion ; absent = `normal`. */
  blendMode?: BlendMode;
  crop?: Shape;
  border?: Border;
  mask?: Mask;
  audioEffects?: AudioEffects;
  motionPath?: MotionPath;
  /** Style du texte (sans le contenu) — absent si le calque source n'est pas un calque texte. */
  textStyle?: Omit<TextContent, 'text'>;
}

export function copyLayerStyle(layer: Layer): LayerStyle {
  const style: LayerStyle = { props: { ...layer.props }, tracks: { ...layer.tracks }, fit: layer.fit, loop: layer.loop };
  if (layer.loopMode) style.loopMode = layer.loopMode;
  if (layer.blendMode) style.blendMode = layer.blendMode;
  if (layer.crop) style.crop = layer.crop;
  if (layer.border) style.border = layer.border;
  if (layer.mask) style.mask = layer.mask;
  if (layer.audioEffects) style.audioEffects = layer.audioEffects;
  if (layer.motionPath) style.motionPath = layer.motionPath;
  if (layer.text) {
    const { text, ...textStyle } = layer.text;
    style.textStyle = textStyle;
  }
  return style;
}

/** Applique une mise en page copiée : remplace entièrement (pas de fusion) crop/bordure/masque/effets/trajectoire du calque cible. */
export function pasteLayerStyle(layer: Layer, style: LayerStyle): Layer {
  const { loopMode, blendMode, crop, border, mask, audioEffects, motionPath, ...rest } = layer;
  const next: Layer = { ...rest, props: { ...style.props }, tracks: { ...style.tracks }, fit: style.fit, loop: style.loop };
  if (style.loopMode) next.loopMode = style.loopMode;
  if (style.blendMode) next.blendMode = style.blendMode;
  if (style.crop) next.crop = style.crop;
  if (style.border) next.border = style.border;
  if (style.mask) next.mask = style.mask;
  if (style.audioEffects) next.audioEffects = style.audioEffects;
  if (style.motionPath) next.motionPath = style.motionPath;
  if (layer.text) next.text = { ...layer.text, ...(style.textStyle ?? {}) };
  return next;
}

/**
 * Coupe (lame/razor) le calque en deux à l'instant `t`. Pour une vidéo/audio, le second
 * morceau reprend le média exactement où le premier s'est arrêté (`mediaOffset` décalé d'autant) —
 * comme un vrai outil de montage. Pour les autres types, `mediaOffset` est inutilisé mais le
 * résultat est le même : deux calques indépendants, bord à bord, partageant le même contenu.
 */
export function splitLayer(sequence: Sequence, layerId: string, t: number): { sequence: Sequence; layer?: Layer } {
  const index = sequence.layers.findIndex((l) => l.id === layerId);
  const source = sequence.layers[index];
  const cut = Math.round(t);
  if (!source || cut <= source.start || cut >= source.end) return { sequence };
  const first: Layer = { ...source, end: cut };
  const second: Layer = { ...structuredClone(source), id: createId(), start: cut, mediaOffset: source.mediaOffset + (cut - source.start) };
  const layers = [...sequence.layers];
  layers[index] = first;
  layers.splice(index + 1, 0, second);
  return { sequence: { ...sequence, layers }, layer: second };
}

/**
 * `forward` rapproche le calque du premier plan. Un calque dans un groupe n'est jamais réordonné seul
 * (casserait la contiguïté du groupe, voir `Group`) — l'appelant doit passer par `reorderGroup` pour
 * ce cas (l'éditeur ne propose d'ailleurs ce bouton que sur un calque hors groupe).
 */
export function reorderLayer(sequence: Sequence, layerId: string, direction: 'forward' | 'backward'): Sequence {
  const index = sequence.layers.findIndex((l) => l.id === layerId);
  const target = direction === 'forward' ? index + 1 : index - 1;
  if (index < 0 || target < 0 || target >= sequence.layers.length) return sequence;
  const layers = [...sequence.layers];
  [layers[index], layers[target]] = [layers[target]!, layers[index]!];
  return { ...sequence, layers };
}

// ─── Groupes ────────────────────────────────────────────────────────────────────

/**
 * Sort un calque de son groupe sans qu'il bouge : la transformation/les effets du groupe sont reportés
 * dans ses propres valeurs (voir `bakeGroupIntoLayer`) avant de le détacher.
 */
function detachFromGroup(layer: Layer, groups: readonly Group[]): Layer {
  const group = layer.groupId ? groups.find((g) => g.id === layer.groupId) : undefined;
  const detached: Layer = { ...(group ? bakeGroupIntoLayer(layer, group) : layer), groupId: undefined };
  // Liens au découpage hérités du groupe : reportés sur le calque, qui reste ainsi dans les mêmes plans.
  if (group?.shotIds?.length) detached.shotIds = [...new Set([...(layer.shotIds ?? []), ...group.shotIds])];
  return detached;
}

/**
 * Un groupe n'a de sens qu'à 2 membres ou plus : s'il en retombe à 0 ou 1 (retrait d'un calque,
 * transfert vers un autre groupe…), il est dissous — son dernier membre éventuel redevient un calque
 * normal (sans bouger, voir `detachFromGroup`) plutôt que de laisser un « groupe » d'un seul calque.
 */
function pruneDegenerateGroups(layers: Layer[], groups: Group[]): { layers: Layer[]; groups: Group[] } {
  const counts = new Map<string, number>();
  for (const l of layers) if (l.groupId) counts.set(l.groupId, (counts.get(l.groupId) ?? 0) + 1);
  const validIds = new Set(groups.filter((g) => (counts.get(g.id) ?? 0) >= 2).map((g) => g.id));
  const nextLayers = layers.map((l) => (l.groupId && !validIds.has(l.groupId) ? detachFromGroup(l, groups) : l));
  return { layers: nextLayers, groups: groups.filter((g) => validIds.has(g.id)) };
}

/** Plage contiguë `[lo, hi]` occupée par les calques d'un groupe (invariant maintenu par ce module : toujours contigus). `null` si le groupe n'a plus de membre. */
function groupRange(layers: readonly Layer[], groupId: string): [number, number] | null {
  let lo = -1;
  let hi = -1;
  layers.forEach((l, i) => {
    if (l.groupId !== groupId) return;
    if (lo < 0) lo = i;
    hi = i;
  });
  return lo < 0 ? null : [lo, hi];
}

/**
 * Regroupe les calques indiqués (≥ 2, sinon sans effet) dans un nouveau groupe, inséré à la place du
 * plus au premier plan d'entre eux — préserve l'ordre relatif de tous les autres calques. Un calque
 * déjà membre d'un autre groupe en sort sans bouger (son ancien groupe est dissous s'il devient
 * dégénéré). Le cadre « au repos » du nouveau groupe est la boîte englobante de ses membres.
 */
export function groupLayers(sequence: Sequence, layerIds: readonly string[], name = 'Groupe'): { sequence: Sequence; group?: Group } {
  const ids = new Set(layerIds);
  const selectedIndices = sequence.layers.reduce<number[]>((acc, l, i) => (ids.has(l.id) ? [...acc, i] : acc), []);
  if (selectedIndices.length < 2) return { sequence };
  const anchor = Math.max(...selectedIndices);

  const detached = sequence.layers.filter((l) => ids.has(l.id)).map((l) => detachFromGroup(l, sequence.groups));
  const group = createGroup(name, sequence.groups.length, layersBox(detached));
  const members = detached.map((l) => ({ ...l, groupId: group.id }));
  const restBefore = sequence.layers.filter((l, i) => !ids.has(l.id) && i <= anchor);
  const restAfter = sequence.layers.filter((l, i) => !ids.has(l.id) && i > anchor);
  const layers = [...restBefore, ...members, ...restAfter];
  const pruned = pruneDegenerateGroups(layers, [...sequence.groups, group]);
  return { sequence: { ...sequence, ...pruned }, group };
}

/** Dissocie le groupe : ses calques restent en place (et dans l'ordre), détachés sans bouger (voir `detachFromGroup`). */
export function ungroupLayers(sequence: Sequence, groupId: string): Sequence {
  return {
    ...sequence,
    layers: sequence.layers.map((l) => (l.groupId === groupId ? detachFromGroup(l, sequence.groups) : l)),
    groups: sequence.groups.filter((g) => g.id !== groupId),
  };
}

/** Détache un seul calque de son groupe (sans le supprimer ni le faire bouger) : replacé juste après le reste du groupe, pour que celui-ci reste contigu. */
export function removeLayerFromGroup(sequence: Sequence, layerId: string): Sequence {
  const layer = sequence.layers.find((l) => l.id === layerId);
  const groupId = layer?.groupId;
  if (!layer || !groupId) return sequence;
  const without = sequence.layers.filter((l) => l.id !== layerId);
  const range = groupRange(without, groupId);
  const detached = detachFromGroup(layer, sequence.groups);
  const layers = range ? [...without.slice(0, range[1] + 1), detached, ...without.slice(range[1] + 1)] : [...without, detached];
  return { ...sequence, ...pruneDegenerateGroups(layers, sequence.groups) };
}

/** Supprime le groupe ET tous ses calques (voir `ungroupLayers` pour ne détacher que le groupe). */
export function removeGroupAndLayers(sequence: Sequence, groupId: string): Sequence {
  return {
    ...sequence,
    layers: sequence.layers.filter((l) => l.groupId !== groupId),
    groups: sequence.groups.filter((g) => g.id !== groupId),
  };
}

/** Duplique le groupe et tous ses calques (nouveaux id), insérés juste après le groupe source. */
export function duplicateGroup(sequence: Sequence, groupId: string): { sequence: Sequence; group?: Group } {
  const source = sequence.groups.find((g) => g.id === groupId);
  const range = groupRange(sequence.layers, groupId);
  if (!source || !range) return { sequence };
  const [, hi] = range;
  const group: Group = { ...source, id: createId(), name: `${source.name} (copie)` };
  const copies = sequence.layers.filter((l) => l.groupId === groupId).map((l) => ({ ...structuredClone(l), id: createId(), groupId: group.id }));
  const layers = [...sequence.layers];
  layers.splice(hi + 1, 0, ...copies);
  return { sequence: { ...sequence, layers, groups: [...sequence.groups, group] }, group };
}

/**
 * Avance/recule le groupe entier d'un plan, en bloc : échange sa plage contiguë avec le calque (ou,
 * s'il appartient à un autre groupe, le groupe entier) immédiatement voisin — jamais un simple calque
 * pris isolément à l'intérieur d'un autre groupe, pour ne jamais casser sa propre contiguïté.
 */
export function reorderGroup(sequence: Sequence, groupId: string, direction: 'forward' | 'backward'): Sequence {
  const range = groupRange(sequence.layers, groupId);
  if (!range) return sequence;
  const [lo, hi] = range;
  const layers = [...sequence.layers];

  if (direction === 'forward') {
    const neighborIndex = hi + 1;
    if (neighborIndex >= layers.length) return sequence;
    const neighborGroupId = layers[neighborIndex]!.groupId;
    const neighborRange: [number, number] = (neighborGroupId ? groupRange(layers, neighborGroupId) : null) ?? [neighborIndex, neighborIndex];
    const [, nHi] = neighborRange;
    const block = layers.splice(lo, hi - lo + 1);
    layers.splice(lo + (nHi - neighborIndex + 1), 0, ...block);
  } else {
    const neighborIndex = lo - 1;
    if (neighborIndex < 0) return sequence;
    const neighborGroupId = layers[neighborIndex]!.groupId;
    const neighborRange: [number, number] = (neighborGroupId ? groupRange(layers, neighborGroupId) : null) ?? [neighborIndex, neighborIndex];
    const [nLo] = neighborRange;
    const block = layers.splice(lo, hi - lo + 1);
    layers.splice(nLo, 0, ...block);
  }
  return { ...sequence, layers };
}

/** Applique `fn` à chaque calque du groupe (visibilité/verrouillage/muet en bloc, etc. — voir les actions de l'éditeur). */
export function updateGroupLayers(sequence: Sequence, groupId: string, fn: (layer: Layer) => Layer): Sequence {
  return { ...sequence, layers: sequence.layers.map((l) => (l.groupId === groupId ? fn(l) : l)) };
}

/**
 * Décale tous les calques du groupe du même delta (glisser la barre récapitulative du groupe dans la
 * timeline) — le delta effectif est borné une seule fois, sur le membre qui commence le plus tôt,
 * plutôt que de laisser chaque calque se borner séparément (qui romprait les espacements relatifs du
 * groupe en le comprimant de façon inégale si on le glisse trop loin vers la gauche).
 */
export function shiftGroupInTime(sequence: Sequence, groupId: string, deltaMs: number): Sequence {
  const members = sequence.layers.filter((l) => l.groupId === groupId);
  if (members.length === 0 || deltaMs === 0) return sequence;
  const minStart = Math.min(...members.map((l) => l.start));
  const clamped = Math.max(deltaMs, -minStart);
  if (clamped === 0) return sequence;
  // Les images clés du groupe suivent ses calques, comme celles d'un calque suivent son déplacement (`moveLayerInTime`).
  const shifted = updateGroup(sequence, groupId, (g) => ({ ...g, tracks: shiftTracks(g.tracks, clamped), ...(g.rig ? { rig: shiftDeformTracks(g.rig, clamped) } : {}) }));
  return updateGroupLayers(shifted, groupId, (l) => moveLayerInTime(l, l.start + clamped));
}

export function updateGroup(sequence: Sequence, groupId: string, fn: (group: Group) => Group): Sequence {
  return { ...sequence, groups: sequence.groups.map((g) => (g.id === groupId ? fn(g) : g)) };
}

/**
 * Transition rapide appliquée au groupe comme un tout, calée sur la fenêtre couverte par ses membres
 * (`groupTimeRange`) — mêmes préréglages qu'un calque, hors préréglages de masque (sans objet ici).
 */
export function applyGroupTransitionPreset(sequence: Sequence, groupId: string, preset: TransitionPreset, stage: Stage): Sequence {
  const range = groupTimeRange(sequence, groupId);
  if (!range || MASK_TRANSITION_PRESETS.includes(preset)) return sequence;
  return updateGroup(sequence, groupId, (g) => {
    const { start: _start, end: _end, ...group } = applyTransitionPreset({ ...g, ...range }, preset, stage);
    return group;
  });
}

// ─── Assets ───────────────────────────────────────────────────────────────────

export function addAsset(project: Project, asset: Asset): Project {
  return { ...project, assets: [...project.assets, asset] };
}

/** Retire l'asset, les calques qui l'utilisent, et sa couverture (projet ou séquence) le cas échéant
 *  (le fichier sur disque n'est pas supprimé). */
export function removeAsset(project: Project, assetId: string): Project {
  const strip = (ids: readonly string[] | undefined): string[] | undefined => {
    const next = ids?.filter((id) => id !== assetId) ?? [];
    return next.length > 0 ? next : undefined;
  };
  const next: Project = {
    ...project,
    assets: project.assets.filter((a) => a.id !== assetId),
    sequences: project.sequences.map((s) => {
      const layers = s.layers.filter((l) => l.assetId !== assetId);
      const shots = s.shots.map((shot) => ({ ...shot, assetIds: strip(shot.assetIds) }));
      if (s.cover?.assetId !== assetId) return { ...s, layers, shots };
      const { cover: _cover, ...rest } = s;
      return { ...rest, layers, shots };
    }),
  };
  if (next.storyboard) {
    next.storyboard = {
      sequences: next.storyboard.sequences.map((sequence) => ({
        ...sequence,
        assetIds: strip(sequence.assetIds),
        scenes: sequence.scenes.map((scene) => ({
          ...scene,
          assetIds: strip(scene.assetIds),
          plans: scene.plans.map((plan) => ({ ...plan, assetIds: strip(plan.assetIds) })),
        })),
      })),
    };
  }
  if (next.cover?.assetId === assetId) delete next.cover;
  if (next.splash?.logoAssetId === assetId) return setProjectSplash(next, { ...next.splash, logoAssetId: undefined, logoTint: undefined });
  return next;
}

/**
 * Personnalise l'écran de chargement du lecteur. Les champs vides sont retirés (`undefined`, ou
 * `logoTint` faux) : une configuration qui ne personnalise rien disparaît, le projet retrouve les
 * valeurs par défaut. `message: ''` est conservé (il signifie « aucune phrase »).
 */
export function setProjectSplash(project: Project, splash: SplashConfig | undefined): Project {
  const { splash: _previous, ...rest } = project;
  if (!splash) return rest;
  const clean: SplashConfig = {};
  if (splash.message !== undefined) clean.message = splash.message;
  if (splash.logoAssetId) {
    clean.logoAssetId = splash.logoAssetId;
    if (splash.logoTint) clean.logoTint = true;
  }
  return Object.keys(clean).length > 0 ? { ...rest, splash: clean } : rest;
}

/** Autorise ou non les annotations du spectateur dans le lecteur (voir `Project.annotations`) ; « oui » = champ absent. */
export function setProjectAnnotations(project: Project, enabled: boolean): Project {
  const { annotations: _previous, ...rest } = project;
  return enabled ? rest : { ...rest, annotations: false };
}

/** Orientation de lecture par défaut du projet (voir `Project.orientation`) ; `auto` = champ absent. */
export function setProjectOrientation(project: Project, orientation: ReadingOrientation): Project {
  const { orientation: _previous, ...rest } = project;
  return orientation === 'auto' ? rest : { ...rest, orientation };
}

/** Autorise ou non l'enregistrement vidéo de l'écran par le spectateur (voir `Project.recording`) ; « oui » = champ absent. */
export function setProjectRecording(project: Project, enabled: boolean): Project {
  const { recording: _previous, ...rest } = project;
  return enabled ? rest : { ...rest, recording: false };
}

export function renameAsset(project: Project, assetId: string, name: string): Project {
  return { ...project, assets: project.assets.map((a) => (a.id === assetId ? { ...a, name } : a)) };
}

// ─── Couverture ───────────────────────────────────────────────────────────────

/** Couverture du projet : vignette, et éventuellement image d'intro (1 s) de la toute première séquence. */
export function setProjectCover(project: Project, cover: Cover | undefined): Project {
  const next = { ...project };
  if (cover) next.cover = cover;
  else delete next.cover;
  return next;
}

/** Active/désactive la possibilité de définir une couverture propre à chaque séquence (projets multi-chapitres/épisodes). */
export function setSequenceCoversEnabled(project: Project, enabled: boolean): Project {
  return { ...project, sequenceCoversEnabled: enabled };
}

/** Couverture d'une séquence précise ; sans effet tant que `Project.sequenceCoversEnabled` est désactivé. */
export function setSequenceCover(project: Project, sequenceId: string, cover: Cover | undefined): Project {
  return mapSequence(project, sequenceId, (s) => {
    const next = { ...s };
    if (cover) next.cover = cover;
    else delete next.cover;
    return next;
  });
}

// ─── Polices importées ──────────────────────────────────────────────────────────

/** Ajoute une police importée (voir `CustomFont`) ; chargée à la demande, pas tant qu'aucun calque texte ne la référence. */
export function addCustomFont(project: Project, font: CustomFont): Project {
  return { ...project, customFonts: [...project.customFonts, font] };
}

/** Retire une police importée (le fichier sur disque n'est pas supprimé). Les calques qui la référencent
 *  gardent leur `fontFamily` tel quel — elle redevient alors une police CSS introuvable, repliée sur le
 *  reste de la pile `font-family` (comme toute police absente du système). */
export function removeCustomFont(project: Project, fontId: string): Project {
  return { ...project, customFonts: project.customFonts.filter((f) => f.id !== fontId) };
}

/** Fichier de substitution déjà écrit sur disque (voir `assetImport`/`replaceAsset` côté éditeur). */
export interface AssetFileReplacement {
  src: string;
  originalName: string;
  /** Chemin où l'ancien fichier a été archivé. */
  backup: string;
  width?: number;
  height?: number;
  duration?: number;
}

/**
 * Remplace le fichier d'un asset en conservant son id (les calques qui le référencent restent valides).
 * L'ancien fichier, déjà archivé par l'appelant, est consigné dans `history`.
 */
export function replaceAssetRecord(project: Project, assetId: string, update: AssetFileReplacement): Project {
  const replacedAt = new Date().toISOString();
  return {
    ...project,
    assets: project.assets.map((a) => {
      if (a.id !== assetId) return a;
      const entry: AssetReplacement = { originalName: a.originalName ?? a.name, backup: update.backup, replacedAt };
      const next: Asset = { ...a, src: update.src, originalName: update.originalName, history: [...(a.history ?? []), entry] };
      if (update.width !== undefined) next.width = update.width;
      if (update.height !== undefined) next.height = update.height;
      if (update.duration !== undefined) next.duration = update.duration;
      return next;
    }),
  };
}

// ─── Points d'arrêt ───────────────────────────────────────────────────────────

const sortMarkers = (markers: Marker[]) => [...markers].sort((a, b) => a.t - b.t);

export function addMarker(sequence: Sequence, t: number, label = ''): { sequence: Sequence; marker?: Marker } {
  const time = Math.min(sequence.duration, Math.max(0, Math.round(t)));
  if (sequence.markers.some((m) => Math.abs(m.t - time) < KEYFRAME_EPSILON)) return { sequence };
  const marker: Marker = { id: createId(), t: time, label };
  return { sequence: { ...sequence, markers: sortMarkers([...sequence.markers, marker]) }, marker };
}

export function updateMarker(sequence: Sequence, markerId: string, patch: Partial<Omit<Marker, 'id'>>): Sequence {
  const markers = sequence.markers.map((m) => {
    if (m.id !== markerId) return m;
    const t = patch.t === undefined ? m.t : Math.min(sequence.duration, Math.max(0, Math.round(patch.t)));
    return { ...m, ...patch, t };
  });
  return { ...sequence, markers: sortMarkers(markers) };
}

export function removeMarker(sequence: Sequence, markerId: string): Sequence {
  return { ...sequence, markers: sequence.markers.filter((m) => m.id !== markerId) };
}

/**
 * Arrêts de lecture d'une séquence : points d'arrêt + fin de séquence, triés et dédoublonnés.
 * Un point d'arrêt à 0 est ignoré (la lecture démarre toujours depuis 0).
 */
export function stepStops(sequence: Sequence): number[] {
  const stops = sequence.markers.map((m) => m.t).filter((t) => t > 0 && t < sequence.duration);
  stops.push(sequence.duration);
  return [...new Set(stops)].sort((a, b) => a - b);
}

// ─── Séquences ────────────────────────────────────────────────────────────────

export function addSequence(project: Project, name?: string): { project: Project; sequence: Sequence } {
  const sequence = createSequence(name ?? `Séquence ${project.sequences.length + 1}`);
  return { project: { ...project, sequences: [...project.sequences, sequence] }, sequence };
}

export function removeSequence(project: Project, sequenceId: string): Project {
  if (project.sequences.length <= 1) return project;
  return { ...project, sequences: project.sequences.filter((s) => s.id !== sequenceId) };
}

export function duplicateSequence(project: Project, sequenceId: string): { project: Project; sequence?: Sequence } {
  const index = project.sequences.findIndex((s) => s.id === sequenceId);
  const source = project.sequences[index];
  if (!source) return { project };
  const copy: Sequence = {
    ...structuredClone(source),
    id: createId(),
    name: `${source.name} (copie)`,
  };
  copy.layers = copy.layers.map((l) => ({ ...l, id: createId() }));
  copy.markers = copy.markers.map((m) => ({ ...m, id: createId() }));
  const sequences = [...project.sequences];
  sequences.splice(index + 1, 0, copy);
  return { project: { ...project, sequences }, sequence: copy };
}

export function moveSequence(project: Project, sequenceId: string, direction: -1 | 1): Project {
  const index = project.sequences.findIndex((s) => s.id === sequenceId);
  const target = index + direction;
  if (index < 0 || target < 0 || target >= project.sequences.length) return project;
  const sequences = [...project.sequences];
  [sequences[index], sequences[target]] = [sequences[target]!, sequences[index]!];
  return { ...project, sequences };
}

// ─── Transitions prédéfinies ──────────────────────────────────────────────────

export const TRANSITION_PRESETS = {
  'fade-in': 'Fondu entrant',
  'fade-out': 'Fondu sortant',
  'cross-fade': 'Fondu enchaîné (entrée + sortie)',
  'slide-in-left': 'Glissement entrant — gauche',
  'slide-in-right': 'Glissement entrant — droite',
  'slide-in-top': 'Glissement entrant — haut',
  'slide-in-bottom': 'Glissement entrant — bas',
  'slide-out-left': 'Glissement sortant — gauche',
  'slide-out-right': 'Glissement sortant — droite',
  'slide-out-top': 'Glissement sortant — haut',
  'slide-out-bottom': 'Glissement sortant — bas',
  'zoom-in': 'Zoom avant lent (Ken Burns)',
  'zoom-out': 'Zoom arrière lent (Ken Burns)',
  'zoom-in-pop': 'Zoom entrant (pop)',
  'zoom-out-pop': 'Zoom sortant (pop)',
  'rotate-in': 'Rotation entrante',
  'rotate-out': 'Rotation sortante',
  'mask-iris-in': 'Masque : iris ouvrant',
  'mask-iris-out': 'Masque : iris fermant',
  'mask-wipe-left': 'Masque : balayage depuis la gauche',
  'mask-wipe-right': 'Masque : balayage depuis la droite',
  'mask-wipe-top': 'Masque : balayage depuis le haut',
  'mask-wipe-bottom': 'Masque : balayage depuis le bas',
  'mask-feather-in': 'Masque : contour qui s’adoucit',
  'mask-feather-out': 'Masque : contour qui se durcit',
} as const;
export type TransitionPreset = keyof typeof TRANSITION_PRESETS;

const PRESET_DURATION = 600;
const POP_SCALE = 0.5;
const ROTATE_ANGLE = 20;

/** Préréglages animant la géométrie du masque — sans objet pour un groupe (qui n'a pas de masque). */
export const MASK_TRANSITION_PRESETS: readonly TransitionPreset[] = [
  'mask-iris-in',
  'mask-iris-out',
  'mask-wipe-left',
  'mask-wipe-right',
  'mask-wipe-top',
  'mask-wipe-bottom',
  'mask-feather-in',
  'mask-feather-out',
];

/** Génère les images clés d'une transition, calées sur le début ou la fin du calque (ou de tout élément animé ayant une fenêtre temporelle — voir `applyGroupTransitionPreset`). */
export function applyTransitionPreset<T extends Animated & { start: number; end: number }>(layer: T, preset: TransitionPreset, stage: Stage): T {
  const { start, end } = layer;
  const span = Math.min(PRESET_DURATION, end - start);
  const edgeSpan = Math.min(span, (end - start) / 2);
  const set = (l: T, prop: AnimatableProp, pairs: [number, number][], ease: Easing = 'ease-out'): T =>
    pairs.reduce((acc, [t, v]) => ({ ...acc, tracks: { ...acc.tracks, [prop]: upsertKeyframe(acc.tracks[prop], t, v, ease) } }), l);
  const at = (prop: AnimatableProp, t: number) => samplePropertyAt(layer, prop, t);

  switch (preset) {
    case 'fade-in':
      return set(layer, 'opacity', [[start, 0], [start + span, at('opacity', start + span) || 1]]);
    case 'fade-out':
      return set(layer, 'opacity', [[end - span, at('opacity', end - span) || 1], [end - 1, 0]]);
    case 'cross-fade': {
      const o = at('opacity', start + edgeSpan) || 1;
      return set(layer, 'opacity', [[start, 0], [start + edgeSpan, o], [end - edgeSpan, o], [end - 1, 0]]);
    }
    case 'slide-in-left': {
      const x = at('x', start + span);
      return set(layer, 'x', [[start, -at('width', start) * at('scale', start)], [start + span, x]]);
    }
    case 'slide-in-right': {
      const x = at('x', start + span);
      return set(layer, 'x', [[start, stage.width], [start + span, x]]);
    }
    case 'slide-in-top': {
      const y = at('y', start + span);
      return set(layer, 'y', [[start, -stage.height], [start + span, y]]);
    }
    case 'slide-in-bottom': {
      const y = at('y', start + span);
      return set(layer, 'y', [[start, stage.height], [start + span, y]]);
    }
    case 'slide-out-left': {
      const x = at('x', end - span);
      return set(layer, 'x', [[end - span, x], [end - 1, -at('width', end - span) * at('scale', end - span)]]);
    }
    case 'slide-out-right': {
      const x = at('x', end - span);
      return set(layer, 'x', [[end - span, x], [end - 1, stage.width]]);
    }
    case 'slide-out-top': {
      const y = at('y', end - span);
      return set(layer, 'y', [[end - span, y], [end - 1, -stage.height]]);
    }
    case 'slide-out-bottom': {
      const y = at('y', end - span);
      return set(layer, 'y', [[end - span, y], [end - 1, stage.height]]);
    }
    case 'zoom-in': {
      const s = at('scale', start);
      return set(layer, 'scale', [[start, s], [end - 1, s * 1.15]], 'linear');
    }
    case 'zoom-out': {
      const s = at('scale', end - 1);
      return set(layer, 'scale', [[start, s * 1.15], [end - 1, s]], 'linear');
    }
    case 'zoom-in-pop': {
      const s = at('scale', start + span);
      return set(layer, 'scale', [[start, s * POP_SCALE], [start + span, s]]);
    }
    case 'zoom-out-pop': {
      const s = at('scale', end - span);
      return set(layer, 'scale', [[end - span, s], [end - 1, s * POP_SCALE]]);
    }
    case 'rotate-in': {
      const r = at('rotation', start + span);
      return set(layer, 'rotation', [[start, r - ROTATE_ANGLE], [start + span, r]]);
    }
    case 'rotate-out': {
      const r = at('rotation', end - span);
      return set(layer, 'rotation', [[end - span, r], [end - 1, r + ROTATE_ANGLE]]);
    }
    // Les 8 préréglages suivants animent la géométrie du masque (voir `ANIMATABLE_PROPS`) ;
    // sans effet visible si `layer.mask` n'est pas défini.
    case 'mask-iris-in': {
      const cx = (at('maskX0', start) + at('maskX1', start)) / 2;
      const cy = (at('maskY0', start) + at('maskY1', start)) / 2;
      let next = set(layer, 'maskX0', [[start, cx], [start + span, at('maskX0', start + span)]]);
      next = set(next, 'maskY0', [[start, cy], [start + span, at('maskY0', start + span)]]);
      next = set(next, 'maskX1', [[start, cx], [start + span, at('maskX1', start + span)]]);
      next = set(next, 'maskY1', [[start, cy], [start + span, at('maskY1', start + span)]]);
      return next;
    }
    case 'mask-iris-out': {
      const cx = (at('maskX0', end - 1) + at('maskX1', end - 1)) / 2;
      const cy = (at('maskY0', end - 1) + at('maskY1', end - 1)) / 2;
      let next = set(layer, 'maskX0', [[end - span, at('maskX0', end - span)], [end - 1, cx]]);
      next = set(next, 'maskY0', [[end - span, at('maskY0', end - span)], [end - 1, cy]]);
      next = set(next, 'maskX1', [[end - span, at('maskX1', end - span)], [end - 1, cx]]);
      next = set(next, 'maskY1', [[end - span, at('maskY1', end - span)], [end - 1, cy]]);
      return next;
    }
    case 'mask-wipe-left':
      return set(layer, 'maskX1', [[start, at('maskX0', start)], [start + span, at('maskX1', start + span)]]);
    case 'mask-wipe-right':
      return set(layer, 'maskX0', [[start, at('maskX1', start)], [start + span, at('maskX0', start + span)]]);
    case 'mask-wipe-top':
      return set(layer, 'maskY1', [[start, at('maskY0', start)], [start + span, at('maskY1', start + span)]]);
    case 'mask-wipe-bottom':
      return set(layer, 'maskY0', [[start, at('maskY1', start)], [start + span, at('maskY0', start + span)]]);
    case 'mask-feather-in':
      return set(layer, 'maskFeather', [[start, 0], [start + span, Math.max(40, at('maskFeather', start + span))]]);
    case 'mask-feather-out':
      return set(layer, 'maskFeather', [[end - span, Math.max(40, at('maskFeather', end - span))], [end - 1, 0]]);
  }
}
