import { createId } from './ids';
import {
  SHOT_TEXT_FIELDS,
  type Group,
  type Layer,
  type Sequence,
  type Shot,
  type ShotAngle,
  type ShotDetails,
  type ShotFraming,
  type ShotMovement,
  type ShotSetting,
  type ShotStatus,
  type ShotTimeOfDay,
} from './types';

/** Durée minimale d'un plan (ms) : en deçà, une coupe ou un déplacement de coupe est refusé/borné. */
export const MIN_SHOT_DURATION = 100;

export interface ShotRange {
  shot: Shot;
  /** Position dans le découpage (0 = premier plan) — sert au libellé par défaut « Plan N ». */
  index: number;
  start: number;
  end: number;
}

/** Libellé affiché d'un plan : son titre, ou « Plan N » s'il n'en a pas. */
export function shotLabel(range: Pick<ShotRange, 'shot' | 'index'>): string {
  return range.shot.title.trim() || `Plan ${range.index + 1}`;
}

/**
 * Plans visibles avec leurs bornes : chaque plan s'arrête au début du suivant, le dernier à la fin de
 * la séquence. Un plan qui commence au-delà de la durée (séquence raccourcie après coup) est masqué,
 * pas supprimé : rallonger la séquence le fait réapparaître.
 */
export function shotRanges(sequence: Sequence): ShotRange[] {
  const visible = sequence.shots.filter((s) => s.start < sequence.duration);
  return visible.map((shot, index) => ({ shot, index, start: shot.start, end: visible[index + 1]?.start ?? sequence.duration }));
}

/** Plan couvrant l'instant `t` (celui de la tête de lecture, typiquement). */
export function shotAt(sequence: Sequence, t: number): ShotRange | undefined {
  const ranges = shotRanges(sequence);
  return ranges.find((r) => t >= r.start && t < r.end) ?? (t >= sequence.duration ? ranges[ranges.length - 1] : undefined);
}

function newShot(start: number): Shot {
  return { id: createId(), start, title: '', text: '' };
}

/** Commence un découpage : un seul plan couvrant toute la séquence (sans effet s'il en existe déjà un). */
export function startShots(sequence: Sequence): { sequence: Sequence; shot?: Shot } {
  if (sequence.shots.length > 0) return { sequence };
  const shot = newShot(0);
  return { sequence: { ...sequence, shots: [shot] }, shot };
}

/**
 * Coupe le plan qui couvre `t` en deux : le nouveau plan commence à `t` (texte vide). Sans découpage,
 * en crée un d'abord (deux plans : [0, t[ et [t, fin[). Refusé — sans effet — hors de la séquence ou si
 * l'un des deux morceaux ferait moins de `MIN_SHOT_DURATION`.
 */
export function splitShotAt(sequence: Sequence, t: number): { sequence: Sequence; shot?: Shot } {
  const time = Math.round(t);
  if (time < MIN_SHOT_DURATION || time > sequence.duration - MIN_SHOT_DURATION) return { sequence };
  const base = startShots(sequence).sequence;
  const range = shotAt(base, time);
  if (!range || time - range.start < MIN_SHOT_DURATION || range.end - time < MIN_SHOT_DURATION) return { sequence };
  const shot = newShot(time);
  const shots = [...base.shots, shot].sort((a, b) => a.start - b.start);
  const split = { ...base, shots };
  return { sequence: redistributeLinks(split, range.shot.id, { start: range.start, end: time }, shot.id, { start: time, end: range.end }), shot };
}

/**
 * Après une coupe, les éléments liés au plan coupé le restent s'ils recouvrent encore sa première
 * moitié, et sont liés à la nouvelle moitié s'ils la recouvrent : un élément à cheval sur la coupe est
 * lié aux deux. Un élément qui ne recouvre ni l'une ni l'autre (lien volontairement hors champ) garde
 * son lien d'origine.
 */
function redistributeLinks(sequence: Sequence, firstId: string, first: TimeSpan, secondId: string, second: TimeSpan): Sequence {
  const redistribute = <T extends Linkable>(item: T, span: TimeSpan | null): T => {
    if (!item.shotIds?.includes(firstId) || !span) return item;
    const inFirst = overlaps(span, first);
    const inSecond = overlaps(span, second);
    const keepFirst = inFirst || !inSecond;
    const ids = item.shotIds.flatMap((id) => (id !== firstId ? [id] : [...(keepFirst ? [id] : []), ...(inSecond ? [secondId] : [])]));
    return withShotIds(item, ids);
  };
  return {
    ...sequence,
    layers: sequence.layers.map((l) => redistribute(l, l)),
    groups: sequence.groups.map((g) => redistribute(g, groupSpan(sequence, g.id))),
  };
}

/**
 * Déplace la coupe au début d'un plan (glisser sa bordure gauche) : bornée pour qu'aucun des deux plans
 * adjacents ne descende sous `MIN_SHOT_DURATION`. Le premier plan reste ancré à 0.
 */
export function moveShotStart(sequence: Sequence, shotId: string, t: number): Sequence {
  const index = sequence.shots.findIndex((s) => s.id === shotId);
  if (index <= 0) return sequence;
  const previous = sequence.shots[index - 1]!;
  const next = sequence.shots[index + 1];
  const min = previous.start + MIN_SHOT_DURATION;
  const max = Math.min(next ? next.start : sequence.duration, sequence.duration) - MIN_SHOT_DURATION;
  if (max < min) return sequence;
  const start = Math.min(max, Math.max(min, Math.round(t)));
  if (start === sequence.shots[index]!.start) return sequence;
  return { ...sequence, shots: sequence.shots.map((s) => (s.id === shotId ? { ...s, start } : s)) };
}

/** Assemble deux textes de plans fusionnés, sans perdre ni l'un ni l'autre. */
function joinTexts(first: string, second: string): string {
  return [first.trim(), second.trim()].filter(Boolean).join('\n\n');
}

/**
 * Supprime un plan en le fusionnant avec son voisin — le précédent, ou le suivant pour le premier plan
 * (qui reprend alors le début à 0) : sa durée et son texte passent au voisin, rien n'est perdu. Le
 * dernier plan restant supprimé retire tout le découpage.
 */
export function removeShot(sequence: Sequence, shotId: string): Sequence {
  const index = sequence.shots.findIndex((s) => s.id === shotId);
  if (index < 0) return sequence;
  const removed = sequence.shots[index]!;
  if (sequence.shots.length === 1) return remapLinks({ ...sequence, shots: [] }, shotId, null);
  const shots = sequence.shots.filter((s) => s.id !== shotId);
  let survivor: Shot;
  if (index === 0) {
    const next = shots[0]!;
    survivor = shots[0] = { ...mergeShots(removed, next, 'second'), start: 0, id: next.id };
  } else {
    const previous = shots[index - 1]!;
    survivor = shots[index - 1] = { ...mergeShots(previous, removed, 'first'), start: previous.start, id: previous.id };
  }
  // Les éléments liés au plan supprimé passent au plan qui a absorbé sa durée.
  return remapLinks({ ...sequence, shots }, shotId, survivor.id);
}

/**
 * Fiche fusionnée de deux plans consécutifs (`first` avant `second`) : le titre et les valeurs à choix
 * du plan qui survit (`survivor`) priment (à défaut, ceux de l'autre) ; textes libres mis bout à bout, personnages et
 * couleurs réunis — rien n'est perdu. `id`/`start` sont fixés par l'appelant.
 */
function mergeShots(first: Shot, second: Shot, survivor: 'first' | 'second'): Shot {
  const [primary, secondary] = survivor === 'first' ? [first, second] : [second, first];
  const merged: Shot = { ...secondary, ...primary, title: primary.title || secondary.title, text: joinTexts(first.text, second.text) };
  for (const field of SHOT_TEXT_FIELDS) merged[field] = joinTexts(first[field] ?? '', second[field] ?? '');
  for (const field of ['framing', 'angle', 'movement', 'setting', 'timeOfDay', 'status'] as const) {
    (merged as unknown as Record<string, unknown>)[field] = primary[field] ?? secondary[field];
  }
  merged.characters = [...(first.characters ?? []), ...(second.characters ?? [])];
  merged.palette = [...(first.palette ?? []), ...(second.palette ?? [])];
  merged.assetIds = [...(first.assetIds ?? []), ...(second.assetIds ?? [])];
  return cleanShot(merged);
}

/** Modification d'un plan : tout sauf son identité et son début (on déplace une coupe avec `moveShotStart`). */
export type ShotPatch = Partial<Omit<Shot, 'id' | 'start'>>;

export function updateShot(sequence: Sequence, shotId: string, patch: ShotPatch): Sequence {
  return { ...sequence, shots: sequence.shots.map((s) => (s.id === shotId ? cleanShot({ ...s, ...patch }) : s)) };
}

/**
 * Fiche d'un plan sans champ vide : textes rognés (sauf `title`/`text`, gardés tels quels), listes
 * dédoublonnées, et tout champ facultatif vide ou indéfini retiré — le fichier n'écrit que ce qui est
 * renseigné.
 */
export function cleanShot(shot: Shot): Shot {
  const result = { ...shot } as Shot & Record<string, unknown>;
  for (const field of SHOT_TEXT_FIELDS) {
    const value = shot[field]?.trim();
    if (value) result[field] = value;
    else delete result[field];
  }
  for (const field of ['framing', 'angle', 'movement', 'setting', 'timeOfDay', 'status'] as const) if (!shot[field]) delete result[field];
  const characters = uniqueStrings(shot.characters ?? [], (c) => c.trim(), (c) => c.toLocaleLowerCase());
  if (characters.length > 0) result.characters = characters;
  else delete result.characters;
  const palette = uniqueStrings(shot.palette ?? [], (c) => c.trim().toLowerCase(), (c) => c).filter((c) => HEX_COLOR.test(c));
  if (palette.length > 0) result.palette = palette;
  else delete result.palette;
  const assetIds = uniqueStrings(shot.assetIds ?? [], (id) => id.trim(), (id) => id);
  if (assetIds.length > 0) result.assetIds = assetIds;
  else delete result.assetIds;
  return result;
}

const HEX_COLOR = /^#[0-9a-f]{6}$/;

function uniqueStrings(values: readonly string[], normalize: (v: string) => string, key: (v: string) => string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of values) {
    const value = normalize(raw);
    if (!value || seen.has(key(value))) continue;
    seen.add(key(value));
    result.push(value);
  }
  return result;
}

/**
 * Normalise un découpage lu d'un fichier : trié par début, sans doublon de début, premier plan ramené
 * à 0 — rétablit l'invariant de contiguïté si le fichier a été édité à la main.
 */
export function normalizeShots(shots: readonly Shot[]): Shot[] {
  const sorted = [...shots].sort((a, b) => a.start - b.start).filter((s, i, all) => i === 0 || s.start !== all[i - 1]!.start);
  if (sorted.length > 0) sorted[0] = { ...sorted[0]!, start: 0 };
  return sorted;
}

// ─── Fiche du plan : libellés ────────────────────────────────────────────────

/** Libellés (et abréviation usuelle, affichée dans la piste) des valeurs de plan. */
export const SHOT_FRAMING_LABELS: Record<ShotFraming, { label: string; short: string }> = {
  'extreme-wide': { label: 'Plan général', short: 'PG' },
  wide: { label: 'Plan d’ensemble', short: 'PE' },
  full: { label: 'Plan moyen (en pied)', short: 'PM' },
  american: { label: 'Plan américain', short: 'PA' },
  medium: { label: 'Plan rapproché taille', short: 'PRT' },
  'medium-close': { label: 'Plan rapproché poitrine', short: 'PRP' },
  'close-up': { label: 'Gros plan', short: 'GP' },
  'extreme-close-up': { label: 'Très gros plan', short: 'TGP' },
  insert: { label: 'Insert (détail)', short: 'INS' },
};

export const SHOT_ANGLE_LABELS: Record<ShotAngle, string> = {
  'eye-level': 'Normal (hauteur d’yeux)',
  high: 'Plongée',
  low: 'Contre-plongée',
  overhead: 'Plongée totale (zénithal)',
  dutch: 'Cadre débullé',
  pov: 'Subjectif (point de vue)',
  'over-shoulder': 'Amorce (par-dessus l’épaule)',
};

export const SHOT_MOVEMENT_LABELS: Record<ShotMovement, string> = {
  static: 'Fixe',
  pan: 'Panoramique horizontal',
  tilt: 'Panoramique vertical',
  'dolly-in': 'Travelling avant',
  'dolly-out': 'Travelling arrière',
  tracking: 'Travelling latéral / suivi',
  'zoom-in': 'Zoom avant',
  'zoom-out': 'Zoom arrière',
  handheld: 'Caméra portée',
  parallax: 'Parallaxe',
};

export const SHOT_SETTING_LABELS: Record<ShotSetting, string> = { int: 'INT.', ext: 'EXT.', 'int-ext': 'INT./EXT.' };

export const SHOT_TIME_OF_DAY_LABELS: Record<ShotTimeOfDay, string> = { dawn: 'Aube', day: 'Jour', dusk: 'Crépuscule', night: 'Nuit' };

export const SHOT_STATUS_LABELS: Record<ShotStatus, { label: string; color: string }> = {
  todo: { label: 'À faire', color: '#8a8aa0' },
  wip: { label: 'En cours', color: '#e0b84a' },
  review: { label: 'À valider', color: '#4a9be0' },
  done: { label: 'Validé', color: '#4ac07a' },
};

export const SHOT_TEXT_FIELD_LABELS: Record<(typeof SHOT_TEXT_FIELDS)[number], { label: string; placeholder: string }> = {
  goal: { label: 'Objectif du plan', placeholder: 'Ce que le lecteur doit comprendre ou ressentir, l’information apportée…' },
  mood: { label: 'Ambiance', placeholder: 'Lumière, atmosphère : nuit pluvieuse, néons blafards…' },
  tone: { label: 'Ton', placeholder: 'Dramatique, comique, inquiétant, contemplatif…' },
  location: { label: 'Décor / lieu', placeholder: 'Ruelle derrière le bar' },
  dialogue: { label: 'Dialogues / texte à l’écran', placeholder: 'Bulles, récitatifs, voix off…' },
  sound: { label: 'Son', placeholder: 'Musique, bruitages, silence…' },
};

/** En-tête de scène façon scénario (« INT. Ruelle — Nuit »), vide si rien n'est renseigné. */
export function shotSlugline(shot: ShotDetails): string {
  const parts = [shot.setting ? SHOT_SETTING_LABELS[shot.setting] : '', shot.location ?? ''].filter(Boolean).join(' ');
  return [parts, shot.timeOfDay ? SHOT_TIME_OF_DAY_LABELS[shot.timeOfDay] : ''].filter(Boolean).join(' — ');
}

// ─── Liens timeline ↔ découpage ──────────────────────────────────────────────

/** Ce qui peut être lié à un plan : un calque, ou un groupe entier (et donc chacun de ses calques). */
export type ShotLinkTarget = { kind: 'layer'; id: string } | { kind: 'group'; id: string };

interface TimeSpan {
  start: number;
  end: number;
}

type Linkable = { shotIds?: string[] };

const overlaps = (a: TimeSpan, b: TimeSpan) => a.start < b.end && b.start < a.end;

/** `item` avec ces liens (dédoublonnés) ; champ retiré s'il n'en reste aucun. */
function withShotIds<T extends Linkable>(item: T, ids: readonly string[]): T {
  const unique = [...new Set(ids)];
  if (unique.length > 0) return { ...item, shotIds: unique };
  if (!item.shotIds) return item;
  const { shotIds: _removed, ...rest } = item;
  return rest as T;
}

/** Remplace (ou retire, `to === null`) un plan dans les liens de tous les calques et groupes. */
function remapLinks(sequence: Sequence, from: string, to: string | null): Sequence {
  const remap = <T extends Linkable>(item: T): T =>
    item.shotIds?.includes(from) ? withShotIds(item, item.shotIds.flatMap((id) => (id === from ? (to ? [to] : []) : [id]))) : item;
  return { ...sequence, layers: sequence.layers.map(remap), groups: sequence.groups.map(remap) };
}

function groupSpan(sequence: Sequence, groupId: string): TimeSpan | null {
  const members = sequence.layers.filter((l) => l.groupId === groupId);
  if (members.length === 0) return null;
  return { start: Math.min(...members.map((l) => l.start)), end: Math.max(...members.map((l) => l.end)) };
}

function findTarget(sequence: Sequence, target: ShotLinkTarget): Layer | Group | undefined {
  return target.kind === 'layer' ? sequence.layers.find((l) => l.id === target.id) : sequence.groups.find((g) => g.id === target.id);
}

/** Plans auxquels l'élément est DIRECTEMENT lié (sans l'héritage du groupe pour un calque). */
export function linkedShotIds(sequence: Sequence, target: ShotLinkTarget): string[] {
  return findTarget(sequence, target)?.shotIds ?? [];
}

/** Plans d'un calque, liens hérités de son groupe compris (dans l'ordre du découpage). */
export function effectiveShotIds(sequence: Sequence, layer: Layer): string[] {
  const group = layer.groupId ? sequence.groups.find((g) => g.id === layer.groupId) : undefined;
  const ids = new Set([...(layer.shotIds ?? []), ...(group?.shotIds ?? [])]);
  return sequence.shots.filter((s) => ids.has(s.id)).map((s) => s.id);
}

/** Lie (ou délie, `linked: false`) un élément à un plan. Sans effet si le plan ou l'élément n'existe pas. */
export function setShotLink(sequence: Sequence, target: ShotLinkTarget, shotId: string, linked: boolean): Sequence {
  const item = findTarget(sequence, target);
  if (!item || !sequence.shots.some((s) => s.id === shotId) || (item.shotIds ?? []).includes(shotId) === linked) return sequence;
  const apply = <T extends Linkable & { id: string }>(current: T): T => {
    if (current.id !== target.id) return current;
    const ids = current.shotIds ?? [];
    return withShotIds(current, linked ? [...ids, shotId] : ids.filter((id) => id !== shotId));
  };
  return target.kind === 'layer' ? { ...sequence, layers: sequence.layers.map(apply) } : { ...sequence, groups: sequence.groups.map(apply) };
}

/** Éléments directement liés à un plan. */
export function shotLinkedElements(sequence: Sequence, shotId: string): { groups: Group[]; layers: Layer[] } {
  return {
    groups: sequence.groups.filter((g) => g.shotIds?.includes(shotId)),
    layers: sequence.layers.filter((l) => l.shotIds?.includes(shotId)),
  };
}

/** Un calque fait-il partie de ce plan (lien direct ou via son groupe) ? */
export function isLayerInShot(sequence: Sequence, layer: Layer, shotId: string): boolean {
  if (layer.shotIds?.includes(shotId)) return true;
  const group = layer.groupId ? sequence.groups.find((g) => g.id === layer.groupId) : undefined;
  return !!group?.shotIds?.includes(shotId);
}

/**
 * Lie au plan tout ce qui est présent pendant sa durée, au niveau où la timeline l'affiche : un groupe
 * entier (pas ses calques un à un), ou un calque hors groupe. Les liens existants sont conservés.
 */
export function linkElementsInShot(sequence: Sequence, shotId: string): Sequence {
  const range = shotRanges(sequence).find((r) => r.shot.id === shotId);
  if (!range) return sequence;
  const link = <T extends Linkable>(item: T, span: TimeSpan | null): T =>
    span && overlaps(span, range) && !item.shotIds?.includes(shotId) ? withShotIds(item, [...(item.shotIds ?? []), shotId]) : item;
  return {
    ...sequence,
    layers: sequence.layers.map((l) => (l.groupId ? l : link(l, l))),
    groups: sequence.groups.map((g) => link(g, groupSpan(sequence, g.id))),
  };
}

/** Lie l'élément à tous les plans qu'il traverse dans le temps (liens existants conservés). */
export function linkTargetToOverlappingShots(sequence: Sequence, target: ShotLinkTarget): Sequence {
  const item = findTarget(sequence, target);
  const span = target.kind === 'layer' ? (item as Layer | undefined) : groupSpan(sequence, target.id);
  if (!item || !span) return sequence;
  const ids = shotRanges(sequence).filter((r) => overlaps(span, r)).map((r) => r.shot.id);
  return ids.reduce((s, id) => setShotLink(s, target, id, true), sequence);
}

/** Retire tous les liens vers ce plan (le plan lui-même est conservé). */
export function unlinkAllFromShot(sequence: Sequence, shotId: string): Sequence {
  return remapLinks(sequence, shotId, null);
}

/**
 * Liens lus d'un fichier : seuls les plans connus de la séquence sont gardés (fichier édité à la main,
 * plan disparu à la normalisation du découpage) — `undefined` s'il n'en reste aucun.
 */
export function sanitizeShotIds(ids: readonly string[] | undefined, known: ReadonlySet<string>): string[] | undefined {
  const kept = [...new Set((ids ?? []).filter((id) => known.has(id)))];
  return kept.length > 0 ? kept : undefined;
}
