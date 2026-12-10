/**
 * Cantio — Self-contained Pitch Formatting, Tolerance & Time Helpers for Studio UI Components.
 * Intentionally decoupled from src/core/*, src/audio/*, and src/storage/*.
 */

import type { DifficultyPreset, PitchNotation, ScaleType } from '../types/models';

export type PitchStatus = 'in-tune' | 'close' | 'off-pitch' | 'silent';

export interface ToleranceBand {
  inTuneCents: number;
  closeCents: number;
}

const NOTE_NAMES_SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;

const SOLFEGE_CHROMATIC = [
  'Do',
  'Di',
  'Re',
  'Me',
  'Mi',
  'Fa',
  'Fi',
  'Sol',
  'Le',
  'La',
  'Te',
  'Ti',
] as const;

const DEGREE_CHROMATIC = [
  '1',
  '♭2',
  '2',
  '♭3',
  '3',
  '4',
  '♯4',
  '5',
  '♭6',
  '6',
  '♭7',
  '7',
] as const;

const BLACK_KEY_PITCH_CLASSES = new Set<number>([1, 3, 6, 8, 10]);

const SCALE_INTERVALS: Record<ScaleType, ReadonlySet<number>> = {
  major: new Set([0, 2, 4, 5, 7, 9, 11]),
  minor: new Set([0, 2, 3, 5, 7, 8, 10]),
  dorian: new Set([0, 2, 3, 5, 7, 9, 10]),
  pentatonic: new Set([0, 2, 4, 7, 9]),
  chromatic: new Set([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]),
};

/** Normalizes any integer to a pitch class in [0, 11]. */
export function mod12(n: number): number {
  const r = Math.round(n) % 12;
  return r < 0 ? r + 12 : r;
}

/** Converts a MIDI note number to scientific pitch notation (e.g. 60 -> "C4", 69 -> "A4"). */
export function midiToNoteShort(midi: number): string {
  if (!Number.isFinite(midi)) return '—';
  const rounded = Math.round(midi);
  const pc = mod12(rounded);
  const octave = Math.floor(rounded / 12) - 1;
  return `${NOTE_NAMES_SHARP[pc]}${octave}`;
}

/** Converts a MIDI note number to pitch class name without octave (e.g. 60 -> "C", 61 -> "C#"). */
export function midiToPitchClass(midi: number): string {
  if (!Number.isFinite(midi)) return '—';
  return NOTE_NAMES_SHARP[mod12(midi)];
}

/** Converts a MIDI note (integer or fractional) to Hz using A4 = 440 Hz. */
export function midiToFrequency(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/** Returns true when the rounded MIDI note corresponds to a black piano key. */
export function isBlackKey(midi: number): boolean {
  return BLACK_KEY_PITCH_CLASSES.has(mod12(midi));
}

/** Formats a MIDI note according to the selected PitchNotation and optional key tonic. */
export function formatMidiLabel(
  midi: number,
  notation: PitchNotation,
  keyRootMidi = 0,
): string {
  if (!Number.isFinite(midi)) return '—';
  const rounded = Math.round(midi);
  if (notation === 'note') {
    return midiToNoteShort(rounded);
  }
  const rel = mod12(rounded - Math.round(keyRootMidi));
  if (notation === 'solfege') {
    return SOLFEGE_CHROMATIC[rel];
  }
  return DEGREE_CHROMATIC[rel];
}

/** Returns the cents tolerance band for a DifficultyPreset. */
export function getToleranceCents(difficulty: DifficultyPreset): ToleranceBand {
  switch (difficulty) {
    case 'beginner':
      return { inTuneCents: 40, closeCents: 65 };
    case 'strict':
      return { inTuneCents: 15, closeCents: 30 };
    case 'standard':
    default:
      return { inTuneCents: 25, closeCents: 45 };
  }
}

/** Maps signed cents deviation to semantic pitch feedback status. */
export function centsToStatus(
  cents: number | null,
  difficulty: DifficultyPreset,
): PitchStatus {
  if (cents === null || !Number.isFinite(cents)) {
    return 'silent';
  }
  const abs = Math.abs(cents);
  const { inTuneCents, closeCents } = getToleranceCents(difficulty);
  if (abs <= inTuneCents) return 'in-tune';
  if (abs <= closeCents) return 'close';
  return 'off-pitch';
}

/** Formats signed cents with explicit sign and cent symbol (e.g. "+6¢", "-18¢", "0¢"). */
export function formatSignedCents(cents: number | null): string {
  if (cents === null || !Number.isFinite(cents)) return '—';
  const rounded = Math.round(cents);
  if (rounded === 0) return '0¢';
  return rounded > 0 ? `+${rounded}¢` : `${rounded}¢`;
}

/** Plain-English coaching nudge for the live tuner gauge. */
export function getPitchDirectionHint(
  cents: number | null,
  difficulty: DifficultyPreset,
): string {
  if (cents === null || !Number.isFinite(cents)) {
    return 'Sing a steady note...';
  }
  const { inTuneCents, closeCents } = getToleranceCents(difficulty);
  const abs = Math.abs(cents);
  if (abs <= inTuneCents) {
    return 'Right on pitch';
  }
  if (cents < 0) {
    return abs <= closeCents ? 'A touch flat ↑' : 'Too flat ↑';
  }
  return abs <= closeCents ? 'A touch sharp ↓' : 'Too sharp ↓';
}

/** Formats a mean intonation bias in cents into readable post-take coaching copy. */
export function formatBiasSummary(meanBiasCents: number): string {
  if (!Number.isFinite(meanBiasCents)) return 'Centered';
  const rounded = Math.round(meanBiasCents);
  if (Math.abs(rounded) <= 4) return 'Centered';
  if (rounded < 0) {
    return `${rounded}¢ ${Math.abs(rounded) <= 14 ? 'slightly flat' : 'flat'}`;
  }
  return `+${rounded}¢ ${rounded <= 14 ? 'slightly sharp' : 'sharp'}`;
}

/** Formats milliseconds into "m:ss" (clamped >= 0). */
export function formatTimeMs(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0:00';
  const totalSec = Math.floor(ms / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

/** Formats milliseconds into "m:ss.d" for precise LRC timestamp editing. */
export function formatTimePreciseMs(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0:00.0';
  const clamped = Math.max(0, ms);
  const mins = Math.floor(clamped / 60000);
  const secs = Math.floor((clamped % 60000) / 1000);
  const tenths = Math.floor((clamped % 1000) / 100);
  return `${mins}:${secs.toString().padStart(2, '0')}.${tenths}`;
}

/** Formats a vocal range span as "A2–F4". */
export function formatRangeSpan(lowMidi: number, highMidi: number): string {
  return `${midiToNoteShort(lowMidi)}–${midiToNoteShort(highMidi)}`;
}

/** Returns true if a MIDI note belongs to the given key root and scale type. */
export function isScaleTone(
  midi: number,
  keyRootMidi = 0,
  scaleType: ScaleType = 'major',
): boolean {
  const rel = mod12(Math.round(midi) - Math.round(keyRootMidi));
  const set = SCALE_INTERVALS[scaleType] ?? SCALE_INTERVALS.major;
  return set.has(rel);
}

/** Returns true if a MIDI note is the tonic pitch class of the given key root. */
export function isTonicTone(midi: number, keyRootMidi = 0): boolean {
  return mod12(Math.round(midi) - Math.round(keyRootMidi)) === 0;
}

/** Clamps a numeric value to [min, max]. */
export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}
