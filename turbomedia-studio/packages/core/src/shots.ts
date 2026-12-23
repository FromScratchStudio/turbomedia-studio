import { createId } from './ids';
import type { Sequence, Shot } from './types';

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

const uniqueIds = (ids: readonly string[] | undefined): string[] | undefined => {
  if (!ids || ids.length === 0) return undefined;
  const unique = [...new Set(ids)];
  return unique.length > 0 ? unique : undefined;
};

const mergeIds = (first: readonly string[] | undefined, second: readonly string[] | undefined): string[] | undefined => uniqueIds([...(first ?? []), ...(second ?? [])]);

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
  return { sequence: { ...base, shots }, shot };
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
  if (sequence.shots.length === 1) return { ...sequence, shots: [] };
  const shots = sequence.shots.filter((s) => s.id !== shotId);
  if (index === 0) {
    const next = shots[0]!;
    shots[0] = {
      ...next,
      start: 0,
      title: next.title || removed.title,
      text: joinTexts(removed.text, next.text),
      linkedLayerIds: mergeIds(removed.linkedLayerIds, next.linkedLayerIds),
      linkedGroupIds: mergeIds(removed.linkedGroupIds, next.linkedGroupIds),
    };
  } else {
    const previous = shots[index - 1]!;
    shots[index - 1] = {
      ...previous,
      title: previous.title || removed.title,
      text: joinTexts(previous.text, removed.text),
      linkedLayerIds: mergeIds(previous.linkedLayerIds, removed.linkedLayerIds),
      linkedGroupIds: mergeIds(previous.linkedGroupIds, removed.linkedGroupIds),
    };
  }
  return { ...sequence, shots };
}

export function updateShot(sequence: Sequence, shotId: string, patch: Partial<Pick<Shot, 'title' | 'text' | 'linkedLayerIds' | 'linkedGroupIds'>>): Sequence {
  return { ...sequence, shots: sequence.shots.map((s) => (s.id === shotId ? { ...s, ...patch } : s)) };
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
