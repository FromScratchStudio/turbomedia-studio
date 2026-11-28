/**
 * Notation standard note + octave (ex. « C4 », « A#3 ») et conversion en fréquence (La4 = 440 Hz,
 * tempérament égal) — la méthode usuelle pour transposer un instrument ou un échantillon par
 * rapport à une hauteur de référence, via un simple ratio de fréquence/vitesse de lecture.
 */
export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;
export type NoteName = (typeof NOTE_NAMES)[number];

export const MIN_OCTAVE = 0;
export const MAX_OCTAVE = 7;
export const DEFAULT_NOTE = 'C4';

const NOTE_PATTERN = /^([A-G]#?)(-?\d+)$/;

/** Décompose « C#4 » en `{ name: 'C#', octave: 4 }` ; repli sur la note par défaut si invalide. */
export function parseNote(note: string): { name: NoteName; octave: number } {
  const match = NOTE_PATTERN.exec(note);
  const name = match?.[1] as NoteName | undefined;
  if (!match || !name || !NOTE_NAMES.includes(name)) return { name: 'C', octave: 4 };
  return { name, octave: Number(match[2]) };
}

export function formatNote(name: NoteName, octave: number): string {
  return `${name}${octave}`;
}

/** Fréquence (Hz) d'une note, ex. `noteToFrequency('A4') === 440`. */
export function noteToFrequency(note: string): number {
  const { name, octave } = parseNote(note);
  const midi = (octave + 1) * 12 + NOTE_NAMES.indexOf(name);
  return 440 * 2 ** ((midi - 69) / 12);
}

/** Ratio de fréquence (ou de vitesse de lecture) entre `note` et une référence (par défaut C4). */
export function semitoneRatio(note: string, reference: string = DEFAULT_NOTE): number {
  return noteToFrequency(note) / noteToFrequency(reference);
}

/** Toutes les notes jouables, octave par octave — pour peupler un sélecteur. */
export function listNotes(): string[] {
  const list: string[] = [];
  for (let octave = MIN_OCTAVE; octave <= MAX_OCTAVE; octave++) {
    for (const name of NOTE_NAMES) list.push(formatNote(name, octave));
  }
  return list;
}
