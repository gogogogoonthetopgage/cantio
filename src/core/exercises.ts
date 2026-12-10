/**
 * Cantio — Vocal Exercise Library & Adaptive Ear-Training Question Generator.
 * Pure TypeScript, zero external dependencies.
 */

import type {
  EarDrillType,
  EarQuestion,
  ExerciseDefinition,
  NoteEvent,
  SkillLevel,
  VocalRange,
} from '../types/models';
import { getIntervalByKey, getIntervalInfo, SCALE_INTERVALS } from './musicTheory';

interface StepSpec {
  offset: number | null; // semitones from root, or null for rest
  beats: number;
  lyric?: string;
  velocity?: number;
}

function buildPatternNotes(
  rootMidi: number,
  bpm: number,
  steps: StepSpec[],
  keyShiftSteps = 0,
  keyShiftRestBeats = 1
): NoteEvent[] {
  const beatMs = 60_000 / Math.max(30, bpm);
  const notes: NoteEvent[] = [];
  let cursorMs = 0;

  const repeats = Math.max(1, keyShiftSteps + 1);
  for (let rep = 0; rep < repeats; rep++) {
    const transpose = rep;
    for (const step of steps) {
      const durMs = Math.round(step.beats * beatMs);
      if (step.offset !== null) {
        notes.push({
          midi: rootMidi + transpose + step.offset,
          startMs: Math.round(cursorMs),
          durationMs: Math.max(80, Math.round(durMs * 0.94)),
          ...(step.lyric !== undefined ? { lyric: step.lyric } : {}),
          velocity: step.velocity ?? 0.78,
        });
      }
      cursorMs += durMs;
    }
    if (rep < repeats - 1 && keyShiftRestBeats > 0) {
      cursorMs += keyShiftRestBeats * beatMs;
    }
  }

  return notes;
}

function buildScaleSteps(
  offsets: readonly number[],
  noteBeats = 1,
  topHoldBeats = 1.5,
  endHoldBeats = 2,
  lyrics?: readonly string[]
): StepSpec[] {
  const steps: StepSpec[] = [];
  const peakIdx = Math.floor(offsets.length / 2);
  for (let i = 0; i < offsets.length; i++) {
    let beats = noteBeats;
    if (i === offsets.length - 1) beats = endHoldBeats;
    else if (i === peakIdx && offsets.length >= 7) beats = topHoldBeats;
    steps.push({
      offset: offsets[i],
      beats,
      ...(lyrics && lyrics[i] ? { lyric: lyrics[i] } : {}),
    });
  }
  return steps;
}

/**
 * 15 curated vocal training exercises spanning Breath & Sustain, Warmups, Scales, and Agility.
 */
export const EXERCISES: ExerciseDefinition[] = [
  // -------------------------------------------------------------------------
  // Breath & Sustain (3)
  // -------------------------------------------------------------------------
  {
    id: 'breath-box-448',
    title: '4-4-8 Box Breathing',
    subtitle: 'Diaphragmatic expansion & steady airflow release',
    category: 'breath',
    difficulty: 'beginner',
    defaultBpm: 60,
    description:
      'Calms the larynx and establishes low-rib expansion before phonation. Inhale silently for 4 seconds, suspend effortlessly for 4 seconds, and exhale on a steady "sss" for 8 seconds.',
    coachingFocus: 'Keep shoulders relaxed and ribcage buoyant through the entire 8-second exhale.',
    breathPattern: {
      inhaleSec: 4,
      holdSec: 4,
      exhaleSec: 8,
      restSec: 2,
      cycles: 4,
      cueText: 'Expand low ribs silently on inhale, suspend without locking throat, release evenly on "sss".',
    },
    baseRootMidi: 60,
    pattern: [],
    isBreathOnly: true,
  },
  {
    id: 'breath-long-tone',
    title: 'Long-Tone Stability Hold',
    subtitle: 'Sustained pitch-center endurance across 3 tones',
    category: 'breath',
    difficulty: 'beginner',
    defaultBpm: 60,
    description:
      'Hold three warm sustained pitches on a pure "ah" or "oo" vowel for 5 seconds each with a relaxed breath reset between tones.',
    coachingFocus: 'Keep the pitch trace flat and centered from onset all the way to release with zero end-of-note sag.',
    breathPattern: {
      inhaleSec: 3,
      holdSec: 1,
      exhaleSec: 5,
      restSec: 2,
      cycles: 3,
      cueText: 'Consistent airflow from start to finish — avoid dropping pitch in the final second.',
    },
    baseRootMidi: 60,
    scaleType: 'major',
    pattern: (rootMidi, bpm) =>
      buildPatternNotes(rootMidi, bpm, [
        { offset: 0, beats: 5, lyric: 'ah' },
        { offset: null, beats: 2 },
        { offset: 2, beats: 5, lyric: 'ah' },
        { offset: null, beats: 2 },
        { offset: 4, beats: 5, lyric: 'ah' },
      ]),
  },
  {
    id: 'breath-messa-di-voce',
    title: 'Dynamic Crescendo/Decrescendo Hold',
    subtitle: 'Messa di voce volume swell with steady intonation',
    category: 'breath',
    difficulty: 'intermediate',
    defaultBpm: 60,
    description:
      'Classic Bel Canto breath-pressure exercise: enter softly on each sustained pitch, bloom gently to full resonance, then taper smoothly back to piano.',
    coachingFocus: 'Prevent pitch from creeping sharp as you swell louder or sagging flat as you taper softer.',
    breathPattern: {
      inhaleSec: 3,
      holdSec: 1,
      exhaleSec: 6,
      restSec: 2,
      cycles: 3,
      cueText: 'Start soft (p), swell smoothly to full (mf), taper back to soft (p) on the exact same pitch.',
    },
    baseRootMidi: 60,
    scaleType: 'major',
    pattern: (rootMidi, bpm) =>
      buildPatternNotes(rootMidi, bpm, [
        { offset: 0, beats: 6, lyric: 'oo → AH → oo' },
        { offset: null, beats: 2 },
        { offset: 4, beats: 6, lyric: 'oo → AH → oo' },
        { offset: null, beats: 2 },
        { offset: 7, beats: 6, lyric: 'oo → AH → oo' },
      ]),
  },

  // -------------------------------------------------------------------------
  // Warmups (3)
  // -------------------------------------------------------------------------
  {
    id: 'warmup-hum-glides',
    title: 'Gentle Hum Glides',
    subtitle: 'Forward mask buzz across a cozy major third',
    category: 'warmup',
    difficulty: 'beginner',
    defaultBpm: 88,
    description:
      'Wake up your vocal folds gently with closed-lip humming waves stepping up by half-steps. Ideal as the very first sound of the day.',
    coachingFocus: 'Feel light vibration around your lips and nose bridge with zero jaw clenching.',
    baseRootMidi: 60,
    scaleType: 'major',
    pattern: (rootMidi, bpm) =>
      buildPatternNotes(
        rootMidi,
        bpm,
        [
          { offset: 0, beats: 1, lyric: 'mmm' },
          { offset: 2, beats: 1, lyric: 'mmm' },
          { offset: 4, beats: 1.5, lyric: 'mmm' },
          { offset: 2, beats: 1, lyric: 'mmm' },
          { offset: 0, beats: 2, lyric: 'mmm' },
        ],
        2,
        1.5
      ),
  },
  {
    id: 'warmup-lip-trill-5',
    title: 'Lip Trill 5-Note Slides',
    subtitle: 'Semi-occluded airflow equalizer up and down a 5th',
    category: 'warmup',
    difficulty: 'beginner',
    defaultBpm: 102,
    description:
      'Bubble your lips steadily across 1-2-3-4-5-4-3-2-1 in three ascending half-step keys to balance breath pressure and release throat tension.',
    coachingFocus: 'Keep the lip flutter continuous through the top note without pushing extra volume.',
    baseRootMidi: 58,
    scaleType: 'major',
    pattern: (rootMidi, bpm) =>
      buildPatternNotes(
        rootMidi,
        bpm,
        buildScaleSteps(
          [0, 2, 4, 5, 7, 5, 4, 2, 0],
          0.75,
          1,
          1.75,
          ['brrr', 'brrr', 'brrr', 'brrr', 'brrr', 'brrr', 'brrr', 'brrr', 'brrr']
        ),
        2,
        1.5
      ),
  },
  {
    id: 'warmup-vocal-siren',
    title: 'Smooth Vocal Siren',
    subtitle: 'Register-blending octave arch on "ng" or "oo"',
    category: 'warmup',
    difficulty: 'beginner',
    defaultBpm: 92,
    description:
      'Glide smoothly from your lower comfort register up an octave and back down across chord tones to connect chest, mix, and head resonance.',
    coachingFocus: 'Keep the throat open and light on the octave leap — let resonance shift smoothly without a break.',
    baseRootMidi: 57,
    scaleType: 'major',
    pattern: (rootMidi, bpm) =>
      buildPatternNotes(
        rootMidi,
        bpm,
        [
          { offset: 0, beats: 1.25, lyric: 'oo' },
          { offset: 4, beats: 1, lyric: 'oo' },
          { offset: 7, beats: 1, lyric: 'oo' },
          { offset: 12, beats: 2, lyric: 'oo' },
          { offset: 7, beats: 1, lyric: 'oo' },
          { offset: 4, beats: 1, lyric: 'oo' },
          { offset: 0, beats: 2, lyric: 'oo' },
        ],
        1,
        1.5
      ),
  },

  // -------------------------------------------------------------------------
  // Scales (6)
  // -------------------------------------------------------------------------
  {
    id: 'scale-5-note-major',
    title: '5-Note Major Scale',
    subtitle: '1-2-3-4-5-4-3-2-1 foundational diatonic tuning',
    category: 'scale',
    difficulty: 'beginner',
    defaultBpm: 100,
    description:
      'The cornerstone vocal scale: climb cleanly through Do–Re–Mi–Fa–Sol and descend with crisp intonation on every half-step and whole-step.',
    coachingFocus: 'Pay special attention to keeping Mi (3) bright and Sol (5) fully supported.',
    baseRootMidi: 60,
    scaleType: 'major',
    pattern: (rootMidi, bpm) =>
      buildPatternNotes(
        rootMidi,
        bpm,
        buildScaleSteps(
          [0, 2, 4, 5, 7, 5, 4, 2, 0],
          1,
          1.25,
          2,
          ['Do', 'Re', 'Mi', 'Fa', 'Sol', 'Fa', 'Mi', 'Re', 'Do']
        ),
        1,
        1.5
      ),
  },
  {
    id: 'scale-full-major',
    title: 'Full Major Scale',
    subtitle: 'One-octave ascending & descending major scale',
    category: 'scale',
    difficulty: 'beginner',
    defaultBpm: 96,
    description:
      'Navigate a complete octave major scale with clean half-step accuracy between Mi–Fa and Ti–Do.',
    coachingFocus: 'Place Ti (7) high enough so the final half-step into high Do resolves effortlessly.',
    baseRootMidi: 60,
    scaleType: 'major',
    pattern: (rootMidi, bpm) =>
      buildPatternNotes(
        rootMidi,
        bpm,
        buildScaleSteps(
          [0, 2, 4, 5, 7, 9, 11, 12, 11, 9, 7, 5, 4, 2, 0],
          1,
          1.5,
          2,
          ['Do', 'Re', 'Mi', 'Fa', 'Sol', 'La', 'Ti', 'Do', 'Ti', 'La', 'Sol', 'Fa', 'Mi', 'Re', 'Do']
        )
      ),
  },
  {
    id: 'scale-natural-minor',
    title: 'Natural Minor Scale',
    subtitle: 'Aeolian mode intonation with b3, b6, and b7',
    category: 'scale',
    difficulty: 'intermediate',
    defaultBpm: 94,
    description:
      'Train your ear for minor-key repertoire by locking in the lowered 3rd, 6th, and 7th scale degrees across an octave.',
    coachingFocus: 'Keep the minor 3rd and minor 6th distinct — avoid accidentally raising them toward major.',
    baseRootMidi: 57,
    scaleType: 'minor',
    pattern: (rootMidi, bpm) =>
      buildPatternNotes(
        rootMidi,
        bpm,
        buildScaleSteps(
          [0, 2, 3, 5, 7, 8, 10, 12, 10, 8, 7, 5, 3, 2, 0],
          1,
          1.5,
          2,
          ['1', '2', 'b3', '4', '5', 'b6', 'b7', '8', 'b7', 'b6', '5', '4', 'b3', '2', '1']
        )
      ),
  },
  {
    id: 'scale-major-pentatonic',
    title: 'Major Pentatonic Scale',
    subtitle: 'Open folk & pop 5-tone intervals (1-2-3-5-6-8)',
    category: 'scale',
    difficulty: 'beginner',
    defaultBpm: 102,
    description:
      'Build effortless pitch accuracy across the expressive minor-third skips found in folk ballads, hymns, and modern pop melodies.',
    coachingFocus: 'Land cleanly on the skip from 3 up to 5 and from 6 up to the octave without scooping.',
    baseRootMidi: 60,
    scaleType: 'pentatonic',
    pattern: (rootMidi, bpm) =>
      buildPatternNotes(
        rootMidi,
        bpm,
        buildScaleSteps(
          [0, 2, 4, 7, 9, 12, 9, 7, 4, 2, 0],
          1,
          1.5,
          2,
          ['Do', 'Re', 'Mi', 'Sol', 'La', 'Do', 'La', 'Sol', 'Mi', 'Re', 'Do']
        )
      ),
  },
  {
    id: 'scale-minor-pentatonic',
    title: 'Minor Pentatonic Scale',
    subtitle: 'Soulful blues & contemporary 5-tone skips',
    category: 'scale',
    difficulty: 'intermediate',
    defaultBpm: 100,
    description:
      'Master the expressive 1–b3–4–5–b7–8 framework essential for R&B, soul, rock, and jazz improvisation.',
    coachingFocus: 'Keep the opening minor-3rd leap (1 → b3) and top whole-step (b7 → 8) crisp and centered.',
    baseRootMidi: 57,
    scaleType: 'pentatonic',
    pattern: (rootMidi, bpm) =>
      buildPatternNotes(
        rootMidi,
        bpm,
        buildScaleSteps(
          [0, 3, 5, 7, 10, 12, 10, 7, 5, 3, 0],
          1,
          1.5,
          2,
          ['1', 'b3', '4', '5', 'b7', '8', 'b7', '5', '4', 'b3', '1']
        )
      ),
  },
  {
    id: 'scale-chromatic-tuning',
    title: 'Chromatic Half-Step Tuning',
    subtitle: 'Precision semitone control up and down a 5th',
    category: 'scale',
    difficulty: 'advanced',
    defaultBpm: 84,
    description:
      'Step smoothly through every semitone up to the perfect fifth and back down to sharpen fine pitch discrimination.',
    coachingFocus: 'Make every ascending half-step distinct without compressing intervals as you descend.',
    baseRootMidi: 60,
    scaleType: 'chromatic',
    pattern: (rootMidi, bpm) =>
      buildPatternNotes(
        rootMidi,
        bpm,
        buildScaleSteps(
          [0, 1, 2, 3, 4, 5, 6, 7, 6, 5, 4, 3, 2, 1, 0],
          1,
          1.5,
          2
        )
      ),
  },

  // -------------------------------------------------------------------------
  // Agility (3)
  // -------------------------------------------------------------------------
  {
    id: 'agility-major-triad',
    title: 'Major Triad Arpeggio',
    subtitle: 'Clean 1-3-5-3-1 harmonic leaps across keys',
    category: 'agility',
    difficulty: 'beginner',
    defaultBpm: 108,
    description:
      'Outline crisp major triads stepping up by half-steps to train direct chord-tone onset without sliding between notes.',
    coachingFocus: 'Aim directly for the center of the major 3rd and perfect 5th on each ascending leap.',
    baseRootMidi: 58,
    scaleType: 'major',
    pattern: (rootMidi, bpm) =>
      buildPatternNotes(
        rootMidi,
        bpm,
        [
          { offset: 0, beats: 1, lyric: 'la' },
          { offset: 4, beats: 1, lyric: 'la' },
          { offset: 7, beats: 1.5, lyric: 'la' },
          { offset: 4, beats: 1, lyric: 'la' },
          { offset: 0, beats: 2, lyric: 'la' },
        ],
        2,
        1.5
      ),
  },
  {
    id: 'agility-octave-arpeggio',
    title: 'Octave Arpeggio',
    subtitle: 'Full 1-3-5-8-5-3-1 chord leaps with light top resonance',
    category: 'agility',
    difficulty: 'intermediate',
    defaultBpm: 104,
    description:
      'Expand triad tuning to a full octave arpeggio to build confidence on dramatic ascending leaps found in ballads and showtunes.',
    coachingFocus: 'Engage breath support before leaping from the 5th to the octave so the top note stays bright and centered.',
    baseRootMidi: 57,
    scaleType: 'major',
    pattern: (rootMidi, bpm) =>
      buildPatternNotes(
        rootMidi,
        bpm,
        [
          { offset: 0, beats: 0.75, lyric: 'ah' },
          { offset: 4, beats: 0.75, lyric: 'ah' },
          { offset: 7, beats: 0.75, lyric: 'ah' },
          { offset: 12, beats: 1.5, lyric: 'ah' },
          { offset: 7, beats: 0.75, lyric: 'ah' },
          { offset: 4, beats: 0.75, lyric: 'ah' },
          { offset: 0, beats: 1.75, lyric: 'ah' },
        ],
        1,
        1.5
      ),
  },
  {
    id: 'agility-rossini-9',
    title: 'Rossini 9-Note Agility Scale',
    subtitle: 'Bel Canto 9th-scale flexibility run',
    category: 'agility',
    difficulty: 'advanced',
    defaultBpm: 120,
    description:
      'Inspired by Gioachino Rossini’s vocalises: nimble, buoyant 9-note scale runs ascending to the 9th and cascading smoothly back to tonic.',
    coachingFocus: 'Keep every note light and distinct with minimal jaw movement — agility comes from steady airflow, not force.',
    baseRootMidi: 57,
    scaleType: 'major',
    pattern: (rootMidi, bpm) =>
      buildPatternNotes(
        rootMidi,
        bpm,
        buildScaleSteps(
          [0, 2, 4, 5, 7, 9, 11, 12, 14, 12, 11, 9, 7, 5, 4, 2, 0],
          0.5,
          0.75,
          2,
          ['ah', 'ah', 'ah', 'ah', 'ah', 'ah', 'ah', 'ah', 'ah', 'ah', 'ah', 'ah', 'ah', 'ah', 'ah', 'ah', 'ah']
        )
      ),
  },
];

export function getExerciseById(id: string): ExerciseDefinition | undefined {
  return EXERCISES.find((ex) => ex.id === id);
}

/**
 * Resolves an ExerciseDefinition into concrete timed NoteEvents at the chosen root MIDI & BPM.
 */
export function resolveExerciseNotes(
  exercise: ExerciseDefinition,
  rootMidi: number,
  bpm?: number
): NoteEvent[] {
  if (exercise.isBreathOnly) {
    return [];
  }
  const effectiveBpm = Math.max(30, bpm ?? exercise.defaultBpm);
  if (typeof exercise.pattern === 'function') {
    return exercise.pattern(Math.round(rootMidi), effectiveBpm);
  }

  const semitoneShift = Math.round(rootMidi) - exercise.baseRootMidi;
  const timeScale = exercise.defaultBpm / effectiveBpm;

  return exercise.pattern.map((note) => ({
    ...note,
    midi: note.midi + semitoneShift,
    startMs: Math.round(note.startMs * timeScale),
    durationMs: Math.max(50, Math.round(note.durationMs * timeScale)),
  }));
}

// ---------------------------------------------------------------------------
// Seeded PRNG & Ear-Training Question Generator
// ---------------------------------------------------------------------------

function createRng(seed?: number): () => number {
  if (seed === undefined) {
    return () => Math.random();
  }
  let state = (Math.floor(seed) >>> 0) || 1;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pickRandom<T>(items: readonly T[], rng: () => number): T {
  return items[Math.floor(rng() * items.length) % items.length];
}

function randomInt(min: number, max: number, rng: () => number): number {
  if (max <= min) return min;
  return min + Math.floor(rng() * (max - min + 1));
}

export interface GenerateEarQuestionOptions {
  difficulty?: SkillLevel;
  focusIntervalKeys?: string[];
  seed?: number;
}

const INTERVAL_POOLS: Record<SkillLevel, readonly number[]> = {
  beginner: [2, 4, 5, 7, -2, -4, -5],
  intermediate: [1, 2, 3, 4, 5, 7, 8, 9, 12, -2, -3, -4, -5, -7],
  advanced: [
    1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12,
    -1, -2, -3, -4, -5, -6, -7, -8, -9, -10, -11, -12,
  ],
};

/**
 * Generates an Ear-Training vocal question (Pitch Match, Interval Sing-Back, or 3/5/7-note
 * Melodic Phrase Echo) cleanly inside the user's comfortable vocal range.
 */
export function generateEarQuestion(
  type: EarDrillType,
  range: VocalRange | null,
  options: GenerateEarQuestionOptions = {}
): EarQuestion {
  const difficulty: SkillLevel = options.difficulty ?? 'beginner';
  const rng = createRng(options.seed);

  let low = range ? range.comfortableLowMidi : 55; // G3 default
  let high = range ? range.comfortableHighMidi : 72; // C5 default

  if (high < low) {
    [low, high] = [high, low];
  }
  const span = high - low;
  const qId = `ear-${type}-${Math.floor(rng() * 1_000_000)}`;

  // 1. Single Pitch Match
  if (type === 'pitch') {
    const targetMidi = randomInt(low, high, rng);
    return {
      id: qId,
      type: 'pitch',
      prompt: 'Listen to the reference tone, then sing and hold the exact pitch.',
      referenceNotes: [
        { midi: targetMidi, startMs: 0, durationMs: 1400, velocity: 0.8 },
      ],
      targetNotes: [
        { midi: targetMidi, startMs: 0, durationMs: 1800, velocity: 0.8 },
      ],
      intervalSemitones: 0,
      intervalKey: 'unison',
      intervalLabel: 'Unison',
      rootMidi: targetMidi,
      bpm: 80,
    };
  }

  // 2. Interval Sing-Back
  if (type === 'interval') {
    // Prioritize requested focusIntervalKeys that fit inside the singer's comfortable span
    const focusCandidates: number[] = [];
    if (options.focusIntervalKeys && options.focusIntervalKeys.length > 0) {
      for (const key of options.focusIntervalKeys) {
        const info = getIntervalByKey(key);
        if (info && info.semitones !== 0 && Math.abs(info.semitones) <= span) {
          focusCandidates.push(info.semitones);
        }
      }
    }

    const basePool = INTERVAL_POOLS[difficulty].filter(
      (st) => Math.abs(st) <= Math.max(1, span)
    );
    const pool =
      focusCandidates.length > 0
        ? focusCandidates
        : basePool.length > 0
          ? basePool
          : [span > 0 ? Math.min(2, span) : 0];

    const semitones = pickRandom(pool, rng);
    const minRoot = semitones < 0 ? low - semitones : low;
    const maxRoot = semitones > 0 ? high - semitones : high;
    const rootMidi = randomInt(
      Math.min(minRoot, high),
      Math.max(Math.min(minRoot, high), maxRoot),
      rng
    );
    const targetMidi = Math.max(low, Math.min(high, rootMidi + semitones));
    const actualSemitones = targetMidi - rootMidi;
    const info = getIntervalInfo(actualSemitones);

    return {
      id: qId,
      type: 'interval',
      prompt: `Listen to the interval, then sing the root followed by the ${info.label}.`,
      referenceNotes: [
        { midi: rootMidi, startMs: 0, durationMs: 800, velocity: 0.82 },
        { midi: targetMidi, startMs: 850, durationMs: 1100, velocity: 0.82 },
      ],
      targetNotes: [
        { midi: rootMidi, startMs: 0, durationMs: 900, velocity: 0.82 },
        { midi: targetMidi, startMs: 950, durationMs: 1300, velocity: 0.82 },
      ],
      intervalSemitones: info.semitones,
      intervalKey: info.key,
      intervalLabel: info.label,
      rootMidi,
      bpm: 84,
    };
  }

  // 3. Melodic Phrase Echo (3 notes beginner, 5 notes intermediate, 7 notes advanced)
  const noteCount = difficulty === 'beginner' ? 3 : difficulty === 'intermediate' ? 5 : 7;
  const scaleType = difficulty === 'advanced' && rng() < 0.35 ? 'minor' : 'major';
  const scaleIntervals = SCALE_INTERVALS[scaleType];

  // Choose tonic so comfortable scale pitches fit cleanly inside [low, high]
  const maxKeyRoot = Math.max(low, high - Math.min(7, span));
  const rootMidi = randomInt(low, maxKeyRoot, rng);

  // Build available scale pitches strictly inside [low, high]
  const availablePitches: number[] = [];
  for (let m = low; m <= high; m++) {
    const rel = (((m - rootMidi) % 12) + 12) % 12;
    if (scaleIntervals.includes(rel)) {
      availablePitches.push(m);
    }
  }
  if (availablePitches.length === 0) {
    availablePitches.push(rootMidi);
  }

  const rootIdx = Math.max(0, availablePitches.indexOf(rootMidi));
  const maxStepJump = difficulty === 'beginner' ? 2 : difficulty === 'intermediate' ? 3 : 4;

  const phraseMidis: number[] = [availablePitches[rootIdx]];
  let currIdx = rootIdx;

  for (let i = 1; i < noteCount; i++) {
    // Prefer landing musically near tonic/third/fifth on the final note
    if (i === noteCount - 1) {
      const candidates = [rootIdx, rootIdx + 2, rootIdx + 4].filter(
        (idx) => idx >= 0 && idx < availablePitches.length && idx !== currIdx
      );
      if (candidates.length > 0) {
        currIdx = pickRandom(candidates, rng);
        phraseMidis.push(availablePitches[currIdx]);
        continue;
      }
    }

    const stepCandidates: number[] = [];
    for (
      let idx = Math.max(0, currIdx - maxStepJump);
      idx <= Math.min(availablePitches.length - 1, currIdx + maxStepJump);
      idx++
    ) {
      if (idx !== currIdx || availablePitches.length === 1) {
        stepCandidates.push(idx);
      }
    }
    currIdx = pickRandom(stepCandidates, rng);
    phraseMidis.push(availablePitches[currIdx]);
  }

  const bpm = difficulty === 'beginner' ? 88 : difficulty === 'intermediate' ? 96 : 104;
  const stepMs = Math.round(60_000 / bpm);

  const buildPhraseNotes = (endHoldMult: number): NoteEvent[] =>
    phraseMidis.map((midi, idx) => {
      const isLast = idx === phraseMidis.length - 1;
      const dur = Math.round(stepMs * (isLast ? endHoldMult : 0.92));
      return {
        midi,
        startMs: idx * stepMs,
        durationMs: dur,
        velocity: 0.8,
      };
    });

  return {
    id: qId,
    type: 'phrase',
    prompt: `Listen to the ${noteCount}-note melodic phrase, then sing it back in time.`,
    referenceNotes: buildPhraseNotes(1.4),
    targetNotes: buildPhraseNotes(1.6),
    rootMidi,
    bpm,
  };
}
