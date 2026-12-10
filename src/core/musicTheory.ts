/**
 * Cantio — Music Theory & Vocal Range Core.
 * Pure TypeScript, zero external dependencies, Node/Browser/Electron safe.
 */

import type {
  NoteEvent,
  PitchNotation,
  ScaleType,
  VocalRange,
  VoiceType,
} from '../types/models';

export const A4_HZ = 440;
export const A4_MIDI = 69;

const NOTE_NAMES_SHARP = [
  'C',
  'C#',
  'D',
  'D#',
  'E',
  'F',
  'F#',
  'G',
  'G#',
  'A',
  'A#',
  'B',
] as const;

const NOTE_NAMES_FLAT = [
  'C',
  'Db',
  'D',
  'Eb',
  'E',
  'F',
  'Gb',
  'G',
  'Ab',
  'A',
  'Bb',
  'B',
] as const;

const SOLFEGE_CHROMATIC = [
  'Do',
  'Di',
  'Re',
  'Ri',
  'Mi',
  'Fa',
  'Fi',
  'Sol',
  'Si',
  'La',
  'Li',
  'Ti',
] as const;

const SCALE_DEGREE_CHROMATIC = [
  '1',
  'b2',
  '2',
  'b3',
  '3',
  '4',
  '#4',
  '5',
  'b6',
  '6',
  'b7',
  '7',
] as const;

const LETTER_TO_SEMITONE: Record<string, number> = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11,
};

export interface PitchInfo {
  midi: number;
  nearestMidi: number;
  cents: number;
  noteName: string;
  octave: number;
  fullName: string;
}

export interface IntervalDefinition {
  key: string;
  semitones: number;
  absSemitones: number;
  direction: 'unison' | 'ascending' | 'descending';
  name: string;
  shortName: string;
  label: string;
  shortLabel: string;
}

export const SCALE_INTERVALS: Record<ScaleType, readonly number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  pentatonic: [0, 2, 4, 7, 9],
  chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
};

const INTERVAL_META: ReadonlyArray<{ semitones: number; name: string; shortName: string }> = [
  { semitones: 0, name: 'Unison', shortName: 'P1' },
  { semitones: 1, name: 'Minor 2nd', shortName: 'm2' },
  { semitones: 2, name: 'Major 2nd', shortName: 'M2' },
  { semitones: 3, name: 'Minor 3rd', shortName: 'm3' },
  { semitones: 4, name: 'Major 3rd', shortName: 'M3' },
  { semitones: 5, name: 'Perfect 4th', shortName: 'P4' },
  { semitones: 6, name: 'Tritone', shortName: 'TT' },
  { semitones: 7, name: 'Perfect 5th', shortName: 'P5' },
  { semitones: 8, name: 'Minor 6th', shortName: 'm6' },
  { semitones: 9, name: 'Major 6th', shortName: 'M6' },
  { semitones: 10, name: 'Minor 7th', shortName: 'm7' },
  { semitones: 11, name: 'Major 7th', shortName: 'M7' },
  { semitones: 12, name: 'Octave', shortName: 'P8' },
];

function createIntervalDefinition(semitones: number): IntervalDefinition {
  const rounded = Math.round(semitones);
  const abs = Math.abs(rounded);
  if (rounded === 0) {
    return {
      key: 'unison',
      semitones: 0,
      absSemitones: 0,
      direction: 'unison',
      name: 'Unison',
      shortName: 'P1',
      label: 'Unison',
      shortLabel: 'P1',
    };
  }

  const direction: 'ascending' | 'descending' = rounded > 0 ? 'ascending' : 'descending';
  const dirWord = direction === 'ascending' ? 'Ascending' : 'Descending';
  const arrow = direction === 'ascending' ? '↑' : '↓';
  const key = `${direction === 'ascending' ? 'asc' : 'desc'}-${abs}`;

  const base = INTERVAL_META[abs];
  if (base) {
    return {
      key,
      semitones: rounded,
      absSemitones: abs,
      direction,
      name: base.name,
      shortName: base.shortName,
      label: `${dirWord} ${base.name}`,
      shortLabel: `${base.shortName} ${arrow}`,
    };
  }

  // Compound intervals beyond an octave (>12 semitones)
  const octaves = Math.floor(abs / 12);
  const rem = abs % 12;
  const remMeta = INTERVAL_META[rem];
  const compoundName =
    rem === 0
      ? `${octaves} Octaves`
      : `${octaves > 1 ? `${octaves} Oct + ` : 'Oct + '}${remMeta?.name ?? `${rem} st`}`;
  const shortName = `${abs}st`;

  return {
    key,
    semitones: rounded,
    absSemitones: abs,
    direction,
    name: compoundName,
    shortName,
    label: `${dirWord} ${compoundName}`,
    shortLabel: `${shortName} ${arrow}`,
  };
}

/**
 * Canonical interval definitions from Unison (0) through Octave (12),
 * covering ascending ("asc-1".."asc-12") and descending ("desc-1".."desc-12").
 */
export const INTERVAL_DEFINITIONS: readonly IntervalDefinition[] = [
  createIntervalDefinition(0),
  ...Array.from({ length: 12 }, (_, idx) => createIntervalDefinition(idx + 1)),
  ...Array.from({ length: 12 }, (_, idx) => createIntervalDefinition(-(idx + 1))),
];

export const INTERVAL_BY_KEY: Readonly<Record<string, IntervalDefinition>> = Object.fromEntries(
  INTERVAL_DEFINITIONS.map((def) => [def.key, def])
);

/**
 * Returns structured metadata for any signed semitone interval.
 */
export function getIntervalInfo(semitones: number): IntervalDefinition {
  const rounded = Math.round(semitones);
  if (rounded === 0) return INTERVAL_DEFINITIONS[0];
  const key = rounded > 0 ? `asc-${rounded}` : `desc-${Math.abs(rounded)}`;
  return INTERVAL_BY_KEY[key] ?? createIntervalDefinition(rounded);
}

/**
 * Looks up an interval definition by key (e.g. "asc-7", "desc-4", "unison").
 */
export function getIntervalByKey(key: string): IntervalDefinition | null {
  const normalized = key.trim().toLowerCase();
  if (normalized === 'unison' || normalized === 'asc-0' || normalized === 'desc-0' || normalized === '0') {
    return INTERVAL_DEFINITIONS[0];
  }
  if (INTERVAL_BY_KEY[normalized]) {
    return INTERVAL_BY_KEY[normalized];
  }
  const match = /^(asc|desc)-(\d+)$/.exec(normalized);
  if (!match) return null;
  const magnitude = Number(match[2]);
  return createIntervalDefinition(match[1] === 'asc' ? magnitude : -magnitude);
}

/** Converts a (possibly fractional) MIDI note number to frequency in Hz (A4 = 440 Hz). */
export function midiToHz(midi: number): number {
  return A4_HZ * Math.pow(2, (midi - A4_MIDI) / 12);
}

/** Converts a positive frequency in Hz to a fractional MIDI note number. */
export function hzToMidi(hz: number): number {
  if (!Number.isFinite(hz) || hz <= 0) {
    return Number.NaN;
  }
  return A4_MIDI + 12 * Math.log2(hz / A4_HZ);
}

/** Normalizes any MIDI note to its pitch class 0..11 (0 = C, 11 = B). */
export function midiToPitchClass(midi: number): number {
  const rounded = Math.round(midi);
  return ((rounded % 12) + 12) % 12;
}

/** Converts a MIDI note number to a note name (e.g., 60 -> "C4", 66 -> "F#4"). */
export function midiToNoteName(
  midi: number,
  includeOctave = true,
  preferFlats = false
): string {
  const rounded = Math.round(midi);
  const pitchClass = ((rounded % 12) + 12) % 12;
  const noteName = preferFlats ? NOTE_NAMES_FLAT[pitchClass] : NOTE_NAMES_SHARP[pitchClass];
  if (!includeOctave) {
    return noteName;
  }
  const octave = Math.floor(rounded / 12) - 1;
  return `${noteName}${octave}`;
}

/** Parses a scientific pitch name (e.g. "C4", "F#3", "Bb3", "Eb5") into an integer MIDI note. */
export function noteNameToMidi(name: string): number {
  const match = /^\s*([A-Ga-g])([#♯b♭]{0,2})(-?\d+)\s*$/.exec(name);
  if (!match) {
    throw new Error(`Invalid note name: "${name}"`);
  }
  const letter = match[1].toUpperCase();
  const accidentalStr = match[2];
  const octave = Number.parseInt(match[3], 10);

  let accidentalOffset = 0;
  for (const ch of accidentalStr) {
    if (ch === '#' || ch === '♯') accidentalOffset += 1;
    else if (ch === 'b' || ch === '♭') accidentalOffset -= 1;
  }

  return (octave + 1) * 12 + LETTER_TO_SEMITONE[letter] + accidentalOffset;
}

/** Converts a frequency in Hz to structured pitch info relative to equal temperament. */
export function hzToPitchInfo(hz: number): PitchInfo {
  if (!Number.isFinite(hz) || hz <= 0) {
    throw new RangeError(`Frequency must be a positive finite number, received ${hz}`);
  }
  const midi = hzToMidi(hz);
  const nearestMidi = Math.round(midi);
  const rawCents = (midi - nearestMidi) * 100;
  const cents = Math.abs(rawCents) < 1e-9 ? 0 : rawCents;
  const pitchClass = ((nearestMidi % 12) + 12) % 12;
  const noteName = NOTE_NAMES_SHARP[pitchClass];
  const octave = Math.floor(nearestMidi / 12) - 1;
  return {
    midi,
    nearestMidi,
    cents,
    noteName,
    octave,
    fullName: `${noteName}${octave}`,
  };
}

/**
 * Formats a MIDI pitch using Note names ("C4", "F#4"), movable-Do Solfege
 * ("Do".."Ti" + chromatic "Di/Ri/Fi/Si/Li"), or Scale Degrees ("1", "b2", ..., "7").
 */
export function formatPitchLabel(
  midi: number,
  notation: PitchNotation,
  keyRootMidi = 0
): string {
  if (notation === 'note') {
    return midiToNoteName(midi, true);
  }
  const rel = (((Math.round(midi) - Math.round(keyRootMidi)) % 12) + 12) % 12;
  if (notation === 'solfege') {
    return SOLFEGE_CHROMATIC[rel];
  }
  return SCALE_DEGREE_CHROMATIC[rel];
}

/** Checks whether a MIDI note belongs to the given key and scale type. */
export function isMidiInScale(
  midi: number,
  keyRootMidi: number,
  scaleType: ScaleType
): boolean {
  const rel = (((Math.round(midi) - Math.round(keyRootMidi)) % 12) + 12) % 12;
  return SCALE_INTERVALS[scaleType].includes(rel);
}

/** Formats a readable key signature label such as "C Major", "D Dorian", or "Eb Major". */
export function formatKeySignature(keyRootMidi: number, scaleType: ScaleType): string {
  const pc = midiToPitchClass(keyRootMidi);
  // Use conventional flat spellings for flat keys (F, Bb, Eb, Ab, Db, Gb)
  const preferFlats =
    scaleType === 'major'
      ? pc === 1 || pc === 3 || pc === 5 || pc === 8 || pc === 10
      : pc === 3 || pc === 8 || pc === 10;
  const rootName = preferFlats ? NOTE_NAMES_FLAT[pc] : NOTE_NAMES_SHARP[pc];
  const scaleLabel: Record<ScaleType, string> = {
    major: 'Major',
    minor: 'Minor',
    dorian: 'Dorian',
    pentatonic: 'Pentatonic',
    chromatic: 'Chromatic',
  };
  return `${rootName} ${scaleLabel[scaleType]}`;
}

/**
 * Classifies a singer's voice type based on their measured vocal range midpoint.
 */
export function classifyVoiceType(lowMidi: number, highMidi: number): VoiceType {
  const low = Math.min(lowMidi, highMidi);
  const high = Math.max(lowMidi, highMidi);
  const mid = (low + high) / 2;

  if (mid < 54) return 'Bass';
  if (mid < 58.5) return 'Baritone';
  if (mid < 62.5) return 'Tenor';
  if (mid < 66.5) return 'Alto';
  if (mid < 70.5) return 'Mezzo-Soprano';
  return 'Soprano';
}

/**
 * Builds a complete VocalRange with safely inset comfortable tessitura bounds.
 */
export function buildVocalRange(
  lowMidi: number,
  highMidi: number,
  calibratedAt = new Date().toISOString()
): VocalRange {
  const low = Math.round(Math.min(lowMidi, highMidi));
  const high = Math.round(Math.max(lowMidi, highMidi));
  const span = high - low;

  let insetLow = 0;
  let insetHigh = 0;
  if (span >= 16) {
    insetLow = 2;
    insetHigh = 3;
  } else if (span >= 10) {
    insetLow = 1;
    insetHigh = 2;
  } else if (span >= 6) {
    insetLow = 1;
    insetHigh = 1;
  }

  const comfortableLowMidi = Math.min(high, low + insetLow);
  const comfortableHighMidi = Math.max(comfortableLowMidi, high - insetHigh);

  return {
    lowMidi: low,
    highMidi: high,
    comfortableLowMidi,
    comfortableHighMidi,
    voiceType: classifyVoiceType(low, high),
    calibratedAt,
  };
}

/**
 * Computes an optimal semitone transposition (clamped to -12..+12) to fit a melody
 * comfortably inside the user's calibrated VocalRange.
 */
export function computeAutoTranspose(
  notes: NoteEvent[],
  range: VocalRange | null
): number {
  if (!range || notes.length === 0) {
    return 0;
  }

  let minNote = Infinity;
  let maxNote = -Infinity;
  for (const n of notes) {
    if (n.midi < minNote) minNote = n.midi;
    if (n.midi > maxNote) maxNote = n.midi;
  }

  // Already sits completely inside comfortable range — keep original key.
  if (minNote >= range.comfortableLowMidi && maxNote <= range.comfortableHighMidi) {
    return 0;
  }

  const noteMid = (minNote + maxNote) / 2;
  const comfortMid = (range.comfortableLowMidi + range.comfortableHighMidi) / 2;

  let bestShift = 0;
  let bestCost = Infinity;

  for (let shift = -12; shift <= 12; shift++) {
    const shiftedMin = minNote + shift;
    const shiftedMax = maxNote + shift;

    const hardOverflow =
      Math.max(0, range.lowMidi - shiftedMin) +
      Math.max(0, shiftedMax - range.highMidi);
    const comfortOverflow =
      Math.max(0, range.comfortableLowMidi - shiftedMin) +
      Math.max(0, shiftedMax - range.comfortableHighMidi);
    const centerDist = Math.abs(noteMid + shift - comfortMid);

    // Prioritize staying within full range, then comfortable tessitura, then centering smoothly.
    const cost =
      hardOverflow * 1000 +
      comfortOverflow * 100 +
      centerDist * 10 +
      Math.abs(shift) * 0.01;

    if (cost < bestCost) {
      bestCost = cost;
      bestShift = shift;
    }
  }

  return bestShift === 0 ? 0 : bestShift;
}

/** Returns a new array of NoteEvents shifted by the specified number of semitones. */
export function transposeNotes(notes: NoteEvent[], semitones: number): NoteEvent[] {
  const shift = Math.round(semitones);
  return notes.map((note) => ({
    ...note,
    midi: note.midi + shift,
  }));
}
