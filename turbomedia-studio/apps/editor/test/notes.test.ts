import { describe, expect, it } from 'vitest';
import { formatNote, listNotes, MAX_OCTAVE, MIN_OCTAVE, noteToFrequency, NOTE_NAMES, parseNote, semitoneRatio } from '../src/services/sampler/notes';

describe('noteToFrequency', () => {
  it('A4 = 440 Hz (référence du tempérament égal)', () => {
    expect(noteToFrequency('A4')).toBeCloseTo(440, 2);
  });

  it('une octave au-dessus double la fréquence', () => {
    expect(noteToFrequency('A5')).toBeCloseTo(880, 2);
  });

  it('une octave au-dessous divise par deux', () => {
    expect(noteToFrequency('A3')).toBeCloseTo(220, 2);
  });

  it('C4 (do médian) ≈ 261,63 Hz', () => {
    expect(noteToFrequency('C4')).toBeCloseTo(261.63, 1);
  });

  it('une note invalide retombe sur C4 plutôt que de lever une exception', () => {
    expect(noteToFrequency('H9')).toBeCloseTo(noteToFrequency('C4'), 5);
    expect(noteToFrequency('')).toBeCloseTo(noteToFrequency('C4'), 5);
  });
});

describe('parseNote', () => {
  it('décompose nom et octave, dièses compris', () => {
    expect(parseNote('C#3')).toEqual({ name: 'C#', octave: 3 });
    expect(parseNote('G7')).toEqual({ name: 'G', octave: 7 });
  });

  it('formatNote est l\'inverse de parseNote', () => {
    const { name, octave } = parseNote('D#5');
    expect(formatNote(name, octave)).toBe('D#5');
  });
});

describe('semitoneRatio', () => {
  it('vaut 1 pour la référence elle-même', () => {
    expect(semitoneRatio('C4', 'C4')).toBeCloseTo(1, 5);
  });

  it('vaut 2 une octave au-dessus, 0,5 une octave au-dessous', () => {
    expect(semitoneRatio('C5', 'C4')).toBeCloseTo(2, 5);
    expect(semitoneRatio('C3', 'C4')).toBeCloseTo(0.5, 5);
  });
});

describe('listNotes', () => {
  it('couvre toutes les octaves déclarées, 12 notes chacune, dans l\'ordre', () => {
    const notes = listNotes();
    expect(notes).toHaveLength((MAX_OCTAVE - MIN_OCTAVE + 1) * NOTE_NAMES.length);
    expect(notes[0]).toBe(`${NOTE_NAMES[0]}${MIN_OCTAVE}`);
    expect(notes[notes.length - 1]).toBe(`${NOTE_NAMES[NOTE_NAMES.length - 1]}${MAX_OCTAVE}`);
  });
});
