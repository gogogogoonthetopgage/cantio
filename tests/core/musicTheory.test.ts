import { describe, expect, it } from 'vitest';
import {
  buildVocalRange,
  classifyVoiceType,
  computeAutoTranspose,
  formatKeySignature,
  formatPitchLabel,
  getIntervalByKey,
  getIntervalInfo,
  hzToMidi,
  hzToPitchInfo,
  INTERVAL_DEFINITIONS,
  isMidiInScale,
  midiToHz,
  midiToNoteName,
  noteNameToMidi,
  SCALE_INTERVALS,
  transposeNotes,
} from '../../src/core/musicTheory';
import type { NoteEvent } from '../../src/types/models';

describe('musicTheory', () => {
  it('converts between MIDI and Hz accurately', () => {
    expect(midiToHz(69)).toBeCloseTo(440, 6);
    expect(midiToHz(60)).toBeCloseTo(261.6256, 3);
    expect(midiToHz(40)).toBeCloseTo(82.4069, 3);
    expect(midiToHz(84)).toBeCloseTo(1046.5023, 3);

    expect(hzToMidi(440)).toBeCloseTo(69, 6);
    expect(hzToMidi(261.625565)).toBeCloseTo(60, 4);
    expect(hzToMidi(0)).toBeNaN();
    expect(hzToMidi(-100)).toBeNaN();
  });

  it('computes detailed pitch info from Hz', () => {
    const a4 = hzToPitchInfo(440);
    expect(a4).toEqual({
      midi: 69,
      nearestMidi: 69,
      cents: 0,
      noteName: 'A',
      octave: 4,
      fullName: 'A4',
    });

    // +25 cents sharp of A4
    const sharpA4 = hzToPitchInfo(midiToHz(69.25));
    expect(sharpA4.nearestMidi).toBe(69);
    expect(sharpA4.cents).toBeCloseTo(25, 3);
    expect(sharpA4.fullName).toBe('A4');

    // -30 cents flat of C4
    const flatC4 = hzToPitchInfo(midiToHz(59.7));
    expect(flatC4.nearestMidi).toBe(60);
    expect(flatC4.cents).toBeCloseTo(-30, 3);
    expect(flatC4.fullName).toBe('C4');

    expect(() => hzToPitchInfo(0)).toThrow(RangeError);
    expect(() => hzToPitchInfo(-440)).toThrow(RangeError);
  });

  it('converts between MIDI numbers and scientific note names', () => {
    expect(midiToNoteName(60)).toBe('C4');
    expect(midiToNoteName(60, false)).toBe('C');
    expect(midiToNoteName(66)).toBe('F#4');
    expect(midiToNoteName(58, true, true)).toBe('Bb3');
    expect(midiToNoteName(0)).toBe('C-1');

    expect(noteNameToMidi('C4')).toBe(60);
    expect(noteNameToMidi('F#3')).toBe(54);
    expect(noteNameToMidi('Bb3')).toBe(58);
    expect(noteNameToMidi('Eb5')).toBe(75);
    expect(noteNameToMidi('A♯4')).toBe(70);
    expect(noteNameToMidi('D♭4')).toBe(61);
    expect(() => noteNameToMidi('H4')).toThrow();
    expect(() => noteNameToMidi('C')).toThrow();
  });

  it('formats pitch labels in Note, Movable-Do Solfege, and Scale Degree modes', () => {
    expect(formatPitchLabel(60, 'note')).toBe('C4');
    expect(formatPitchLabel(66, 'note')).toBe('F#4');

    const expectedSolfege = [
      'Do', 'Di', 'Re', 'Ri', 'Mi', 'Fa', 'Fi', 'Sol', 'Si', 'La', 'Li', 'Ti',
    ];
    for (let i = 0; i < 12; i++) {
      expect(formatPitchLabel(60 + i, 'solfege', 0)).toBe(expectedSolfege[i]);
      // Movable-Do in G major (keyRootMidi = 7 or 67)
      expect(formatPitchLabel(67 + i, 'solfege', 7)).toBe(expectedSolfege[i]);
      expect(formatPitchLabel(67 + i, 'solfege', 67)).toBe(expectedSolfege[i]);
    }

    const expectedDegrees = [
      '1', 'b2', '2', 'b3', '3', '4', '#4', '5', 'b6', '6', 'b7', '7',
    ];
    for (let i = 0; i < 12; i++) {
      expect(formatPitchLabel(60 + i, 'degree', 0)).toBe(expectedDegrees[i]);
      expect(formatPitchLabel(62 + i, 'degree', 2)).toBe(expectedDegrees[i]);
    }
  });

  it('checks scale membership across all 5 scale types', () => {
    expect(SCALE_INTERVALS.major).toEqual([0, 2, 4, 5, 7, 9, 11]);
    expect(SCALE_INTERVALS.dorian).toEqual([0, 2, 3, 5, 7, 9, 10]);

    // C major: E4 in, Eb4 out
    expect(isMidiInScale(64, 0, 'major')).toBe(true);
    expect(isMidiInScale(63, 0, 'major')).toBe(false);

    // D dorian (Scarborough Fair): B4 (71) is in scale, Bb4 (70) is out
    expect(isMidiInScale(71, 2, 'dorian')).toBe(true);
    expect(isMidiInScale(70, 2, 'dorian')).toBe(false);

    // A minor: C5 (72) in, C#5 (73) out
    expect(isMidiInScale(72, 9, 'minor')).toBe(true);
    expect(isMidiInScale(73, 9, 'minor')).toBe(false);

    // C pentatonic: G4 in, F4 out
    expect(isMidiInScale(67, 0, 'pentatonic')).toBe(true);
    expect(isMidiInScale(65, 0, 'pentatonic')).toBe(false);

    // Chromatic includes all 12 pitch classes
    for (let m = 60; m < 72; m++) {
      expect(isMidiInScale(m, 0, 'chromatic')).toBe(true);
    }

    expect(formatKeySignature(3, 'major')).toBe('Eb Major');
    expect(formatKeySignature(2, 'dorian')).toBe('D Dorian');
  });

  it('classifies voice types and builds safely inset VocalRange objects', () => {
    expect(classifyVoiceType(40, 64)).toBe('Bass');
    expect(classifyVoiceType(45, 69)).toBe('Baritone');
    expect(classifyVoiceType(48, 72)).toBe('Tenor');
    expect(classifyVoiceType(53, 77)).toBe('Alto');
    expect(classifyVoiceType(57, 81)).toBe('Mezzo-Soprano');
    expect(classifyVoiceType(60, 84)).toBe('Soprano');

    const range = buildVocalRange(72, 48, '2026-12-09T00:00:00Z');
    expect(range.lowMidi).toBe(48);
    expect(range.highMidi).toBe(72);
    expect(range.voiceType).toBe('Tenor');
    expect(range.comfortableLowMidi).toBeGreaterThan(range.lowMidi);
    expect(range.comfortableHighMidi).toBeLessThan(range.highMidi);
    expect(range.comfortableLowMidi).toBeLessThan(range.comfortableHighMidi);
  });

  it('computes auto-transposition inside comfortable range and clamps to -12..+12', () => {
    const tenor = buildVocalRange(48, 72); // comfortable 50..69
    const bass = buildVocalRange(38, 60); // comfortable 40..57
    const soprano = buildVocalRange(60, 84); // comfortable 62..81

    const midSong: NoteEvent[] = [
      { midi: 55, startMs: 0, durationMs: 500 },
      { midi: 64, startMs: 500, durationMs: 500 },
    ];
    // Already fits comfortably in Tenor -> 0 shift
    expect(computeAutoTranspose(midSong, tenor)).toBe(0);
    expect(computeAutoTranspose(midSong, null)).toBe(0);

    // High melody (64..76) for Tenor (comfort 50..69) shifts down so it sits inside comfort
    const highSong: NoteEvent[] = [
      { midi: 64, startMs: 0, durationMs: 500 },
      { midi: 76, startMs: 500, durationMs: 500 },
    ];
    const tenorShift = computeAutoTranspose(highSong, tenor);
    expect(tenorShift).toBeLessThan(0);
    expect(tenorShift).toBeGreaterThanOrEqual(-12);
    const shifted = transposeNotes(highSong, tenorShift);
    expect(shifted[0].midi).toBeGreaterThanOrEqual(tenor.comfortableLowMidi);
    expect(shifted[1].midi).toBeLessThanOrEqual(tenor.comfortableHighMidi);
    // Original notes untouched
    expect(highSong[0].midi).toBe(64);

    // Extreme mismatch clamps cleanly at -12 / +12
    const veryHigh: NoteEvent[] = [{ midi: 82, startMs: 0, durationMs: 500 }];
    expect(computeAutoTranspose(veryHigh, bass)).toBe(-12);

    const veryLow: NoteEvent[] = [{ midi: 42, startMs: 0, durationMs: 500 }];
    expect(computeAutoTranspose(veryLow, soprano)).toBe(12);
  });

  it('provides interval definitions for unison and ascending/descending intervals', () => {
    expect(INTERVAL_DEFINITIONS).toHaveLength(25);
    expect(getIntervalInfo(0)).toMatchObject({ key: 'unison', name: 'Unison', semitones: 0 });
    expect(getIntervalInfo(7)).toMatchObject({ key: 'asc-7', name: 'Perfect 5th', semitones: 7 });
    expect(getIntervalInfo(-4)).toMatchObject({ key: 'desc-4', name: 'Major 3rd', semitones: -4 });
    expect(getIntervalInfo(12)).toMatchObject({ key: 'asc-12', name: 'Octave', semitones: 12 });
    expect(getIntervalByKey('asc-7')?.semitones).toBe(7);
    expect(getIntervalByKey('desc-4')?.semitones).toBe(-4);
    expect(getIntervalByKey('unison')?.semitones).toBe(0);
  });
});
