import { computeLayerState, findKeyframe, samplePropertyAt } from './animation';
import type { Box } from './factory';
import { applyGroupBinding } from './deform/groupRig';
import { ANIMATABLE_PROPS, type AnimatableProp, type Easing, type Group, type Keyframe, type Layer, type LayerProps, type LayerState, type Sequence } from './types';

/** Valeurs des propriétés du groupe à l'instant `t` (même échantillonnage que pour un calque). */
export function computeGroupProps(group: Group, t: number): LayerProps {
  const props = {} as LayerProps;
  for (const prop of ANIMATABLE_PROPS) props[prop] = samplePropertyAt(group, prop, t);
  return props;
}

/**
 * Décalage « tremblement »/« clignotement » du groupe pris comme un tout (calculé par le player avec
 * la graine du GROUPE, pour que tous ses membres tremblent et clignotent ensemble — voir `renderer.ts`).
 */
export interface GroupJitter {
  dx: number;
  dy: number;
  /** Degrés. */
  dr: number;
  /** Multiplicateur d'opacité (clignotement). */
  opacity: number;
}

const NO_JITTER: GroupJitter = { dx: 0, dy: 0, dr: 0, opacity: 1 };

/**
 * État effectif d'un calque membre : son état propre (`local`, exprimé dans le repère du groupe)
 * composé avec la transformation du groupe `g` (ses valeurs à l'instant courant). Le groupe décale de
 * `(x − originX, y − originY)` puis pivote/met à l'échelle autour du centre de son cadre — composition
 * de similitudes, donc EXACTE : chaque point du calque subit la même transformation que s'il était
 * dessiné dans un conteneur transformé, et les alignements relatifs entre membres sont conservés.
 * Le résultat garde la forme d'un `LayerState` ordinaire (rotation et échelle additionnées/multipliées,
 * taille inchangée), donc tout ce qui consomme un `LayerState` (rendu, sélection, capture) en profite.
 *
 * Effets : opacité multipliée, teinte/luminosité/exposition/aberration additionnées,
 * saturation/contraste multipliés. Le tremblement/clignotement PROPRES au membre restent les siens
 * (appliqués par le rendu en plus) ; ceux du groupe passent par `jitter`.
 */
export function composeGroupState(local: LayerState, group: Group, g: LayerProps, jitter: GroupJitter = NO_JITTER): LayerState {
  const pivotX = group.originX + g.width / 2;
  const pivotY = group.originY + g.height / 2;
  const rotation = g.rotation + jitter.dr;
  const angle = (rotation * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const scale = g.scale;
  const cx = local.x + local.width / 2 - pivotX;
  const cy = local.y + local.height / 2 - pivotY;
  const centerX = pivotX + (g.x - group.originX) + jitter.dx + scale * (cx * cos - cy * sin);
  const centerY = pivotY + (g.y - group.originY) + jitter.dy + scale * (cx * sin + cy * cos);
  return {
    ...local,
    x: centerX - local.width / 2,
    y: centerY - local.height / 2,
    rotation: local.rotation + rotation,
    scale: local.scale * scale,
    opacity: local.opacity * g.opacity * jitter.opacity,
    hue: local.hue + g.hue,
    saturation: local.saturation * g.saturation,
    lightness: local.lightness + g.lightness,
    contrast: local.contrast * g.contrast,
    exposure: local.exposure + g.exposure,
    chromaAmount: local.chromaAmount + g.chromaAmount,
  };
}

export function findLayerGroup(sequence: Sequence, layer: Layer): Group | undefined {
  return layer.groupId ? sequence.groups.find((g) => g.id === layer.groupId) : undefined;
}

/** État effectif (composé avec son groupe s'il en a un, sans tremblement/clignotement du groupe) : position réelle à l'écran, pour l'éditeur (sélection, outils de tracé, capture). */
export function computeLayerStateInSequence(sequence: Sequence, layer: Layer, t: number): LayerState {
  const local = computeLayerState(layer, t);
  const group = findLayerGroup(sequence, layer);
  // Un calque rattaché à un os du squelette du groupe le suit (avant la transformation du groupe).
  return group ? composeGroupState(applyGroupBinding(layer, local, group, t), group, computeGroupProps(group, t)) : local;
}

/**
 * Convertit un déplacement mesuré sur la scène (glisser à la souris) en déplacement dans le repère du
 * groupe du calque — rotation et échelle du groupe annulées, sans quoi glisser un membre d'un groupe
 * pivoté le ferait partir de travers. Identité pour un calque hors groupe.
 */
export function stageDeltaToLayerDelta(sequence: Sequence, layer: Layer, t: number, dx: number, dy: number): { dx: number; dy: number } {
  const group = findLayerGroup(sequence, layer);
  if (!group) return { dx, dy };
  const g = computeGroupProps(group, t);
  const angle = (-g.rotation * Math.PI) / 180;
  const scale = g.scale || 1;
  return { dx: (dx * Math.cos(angle) - dy * Math.sin(angle)) / scale, dy: (dx * Math.sin(angle) + dy * Math.cos(angle)) / scale };
}

/** Plage temporelle couverte par les membres du groupe (`null` s'il n'en a plus). */
export function groupTimeRange(sequence: Sequence, groupId: string): { start: number; end: number } | null {
  const members = sequence.layers.filter((l) => l.groupId === groupId);
  if (members.length === 0) return null;
  return { start: Math.min(...members.map((l) => l.start)), end: Math.max(...members.map((l) => l.end)) };
}

/**
 * Boîte englobante (axes alignés, rotation propre ignorée) de ces calques, chacun pris à son propre
 * début — sert de cadre « au repos » d'un nouveau groupe. Son seul rôle est de fixer le centre de
 * rotation/d'échelle du groupe : les alignements relatifs sont préservés quelle que soit sa valeur.
 */
export function layersBox(layers: readonly Layer[]): Box {
  let left = Number.POSITIVE_INFINITY;
  let top = Number.POSITIVE_INFINITY;
  let right = Number.NEGATIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  for (const layer of layers) {
    const s = computeLayerState(layer, layer.start);
    const halfW = (s.width * s.scale) / 2;
    const halfH = (s.height * s.scale) / 2;
    const cx = s.x + s.width / 2;
    const cy = s.y + s.height / 2;
    left = Math.min(left, cx - halfW);
    top = Math.min(top, cy - halfH);
    right = Math.max(right, cx + halfW);
    bottom = Math.max(bottom, cy + halfH);
  }
  if (!Number.isFinite(left)) return { x: 0, y: 0, width: 1, height: 1 };
  return { x: Math.round(left), y: Math.round(top), width: Math.max(1, Math.round(right - left)), height: Math.max(1, Math.round(bottom - top)) };
}

/** Propriétés d'un calque modifiées par la composition avec son groupe (voir `composeGroupState`). */
const COMPOSED_PROPS = ['x', 'y', 'rotation', 'scale', 'opacity', 'hue', 'saturation', 'lightness', 'contrast', 'exposure', 'chromaAmount'] as const satisfies readonly AnimatableProp[];

/** Le groupe n'a aucun effet sur ses membres (au repos, sans animation) : rien à reporter en le dissolvant. */
export function isGroupNeutral(group: Group): boolean {
  if (Object.values(group.tracks).some((keys) => (keys?.length ?? 0) > 0)) return false;
  const p = group.props;
  return (
    p.x === group.originX &&
    p.y === group.originY &&
    p.rotation === 0 &&
    p.scale === 1 &&
    p.opacity === 1 &&
    p.hue === 0 &&
    p.saturation === 1 &&
    p.lightness === 0 &&
    p.contrast === 1 &&
    p.exposure === 0 &&
    p.chromaAmount === 0
  );
}

/** Le groupe tremble ou clignote : ces effets d'ensemble ne peuvent pas être reportés sur des calques séparés (chacun tremblerait pour son compte). */
export function groupHasCollectiveJitter(group: Group): boolean {
  const animated = (prop: AnimatableProp) => (group.tracks[prop]?.length ?? 0) > 0;
  return group.props.shakeIntensity > 0 || group.props.blinkAmount > 0 || animated('shakeIntensity') || animated('blinkAmount');
}

/**
 * Reporte la transformation/les effets du groupe dans les valeurs propres du calque, pour qu'il ne
 * « saute » pas en quittant le groupe (dissociation, retrait d'un membre, transfert vers un autre
 * groupe). Exact pour un groupe statique ; s'il est animé, l'état composé est échantillonné à chaque
 * instant clé (du calque, du groupe dans la fenêtre du calque, et aux bornes de celle-ci) — exact à
 * ces instants, approché entre eux. Le tremblement/clignotement du groupe ne sont pas reportés
 * (voir `groupHasCollectiveJitter`).
 */
export function bakeGroupIntoLayer(input: Layer, group: Group): Layer {
  // Le rattachement à un os n'a plus de sens hors du groupe : la position que l'os donnait au calque
  // est reportée comme le reste (pièce rigide ; un pliage entre plusieurs os ne peut pas l'être).
  const bound = !!(input.bind && group.rig);
  const { bind: _bind, ...layer } = input;
  if (isGroupNeutral(group) && !bound) return input.bind ? layer : input;
  const composedAt = (t: number) => composeGroupState(applyGroupBinding(input, computeLayerState(input, t), group, t), group, computeGroupProps(group, t));

  const times: number[] = [];
  const addTime = (t: number) => {
    if (!times.some((x) => Math.abs(x - t) < 1)) times.push(t);
  };
  for (const prop of COMPOSED_PROPS) for (const k of layer.tracks[prop] ?? []) addTime(k.t);
  const rigTracks = bound ? Object.values(group.rig?.tracks ?? {}) : [];
  const groupAnimated = Object.values(group.tracks).some((keys) => (keys?.length ?? 0) > 0) || rigTracks.some((keys) => keys.length > 0);
  if (groupAnimated) {
    for (const keys of [...Object.values(group.tracks), ...rigTracks]) for (const k of keys ?? []) if (k.t > layer.start && k.t < layer.end) addTime(k.t);
    addTime(layer.start);
    addTime(Math.max(layer.start, layer.end - 1));
  }

  const props = { ...layer.props };
  const tracks = { ...layer.tracks };
  if (times.length === 0) {
    const c = composedAt(layer.start);
    for (const prop of COMPOSED_PROPS) props[prop] = c[prop];
    return { ...layer, props, tracks };
  }

  times.sort((a, b) => a - b);
  const samples = times.map((t) => [t, composedAt(t)] as const);
  const easeAt = (t: number): Easing => {
    for (const keys of [...Object.values(layer.tracks), ...Object.values(group.tracks)]) {
      const k = findKeyframe(keys, t);
      if (k) return k.ease;
    }
    return 'linear';
  };
  for (const prop of COMPOSED_PROPS) {
    const values = samples.map(([, c]) => c[prop]);
    if (values.every((v) => Math.abs(v - values[0]!) < 1e-9)) {
      props[prop] = values[0]!;
      delete tracks[prop];
    } else {
      tracks[prop] = samples.map(([t, c]): Keyframe => ({ t, v: c[prop], ease: easeAt(t) }));
    }
  }
  return { ...layer, props, tracks };
}
