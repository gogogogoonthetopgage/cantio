import { describe, expect, it } from 'vitest';
import {
  BUILTIN_SONGS,
  buildVocalRange,
  computeStreakUpdate,
  EXERCISES,
  generateDailyWorkout,
  generateEarQuestion,
  getAllMilestones,
  getBuiltinSongById,
  getExerciseById,
  RANGE_CALIBRATION_MILESTONE_ID,
  resolveExerciseNotes,
  SKILL_CHAPTERS,
} from '../../src/core';
import { DEFAULT_USER_PROFILE } from '../../src/types/models';
import type { UserProfile } from '../../src/types/models';

describe('exercises, songs & curriculum', () => {
  it('provides at least 14 valid exercises spanning all 4 categories', () => {
    expect(EXERCISES.length).toBeGreaterThanOrEqual(14);

    const categories = new Set(EXERCISES.map((e) => e.category));
    expect(categories).toEqual(new Set(['breath', 'warmup', 'scale', 'agility']));

    const boxBreath = getExerciseById('breath-box-448')!;
    expect(boxBreath.isBreathOnly).toBe(true);
    expect(boxBreath.breathPattern).toMatchObject({
      inhaleSec: 4,
      holdSec: 4,
      exhaleSec: 8,
    });
    expect(resolveExerciseNotes(boxBreath, 60)).toEqual([]);

    for (const ex of EXERCISES) {
      if (ex.isBreathOnly) continue;
      const notes = resolveExerciseNotes(ex, 60, ex.defaultBpm);
      expect(notes.length).toBeGreaterThanOrEqual(3);
      for (let i = 0; i < notes.length; i++) {
        expect(notes[i].durationMs).toBeGreaterThan(0);
        expect(notes[i].midi).toBeGreaterThanOrEqual(36);
        expect(notes[i].midi).toBeLessThanOrEqual(96);
        if (i > 0) {
          expect(notes[i].startMs).toBeGreaterThanOrEqual(notes[i - 1].startMs);
        }
      }

      // Transposing root up by +3 shifts all notes by +3
      const shifted = resolveExerciseNotes(ex, 63, ex.defaultBpm);
      expect(shifted[0].midi - notes[0].midi).toBe(3);

      // Faster BPM compresses timing cleanly
      const faster = resolveExerciseNotes(ex, 60, ex.defaultBpm * 2);
      const origLast = notes[notes.length - 1].startMs;
      const fastLast = faster[faster.length - 1].startMs;
      expect(fastLast).toBeLessThan(origLast);
    }
  });

  it('generates pitch, interval, and 3/5/7-note phrase ear questions inside comfortable range', () => {
    const ranges = [
      buildVocalRange(40, 64), // Bass
      buildVocalRange(48, 72), // Tenor
      buildVocalRange(60, 84), // Soprano
    ];

    for (const range of ranges) {
      for (let seed = 1; seed <= 5; seed++) {
        const pitchQ = generateEarQuestion('pitch', range, { seed });
        expect(pitchQ.targetNotes).toHaveLength(1);
        expect(pitchQ.targetNotes[0].midi).toBeGreaterThanOrEqual(range.comfortableLowMidi);
        expect(pitchQ.targetNotes[0].midi).toBeLessThanOrEqual(range.comfortableHighMidi);

        const intervalQ = generateEarQuestion('interval', range, {
          difficulty: 'intermediate',
          focusIntervalKeys: ['asc-7'],
          seed,
        });
        expect(intervalQ.intervalKey).toBe('asc-7');
        expect(intervalQ.intervalSemitones).toBe(7);
        for (const n of [...intervalQ.referenceNotes, ...intervalQ.targetNotes]) {
          expect(n.midi).toBeGreaterThanOrEqual(range.comfortableLowMidi);
          expect(n.midi).toBeLessThanOrEqual(range.comfortableHighMidi);
        }

        const begPhrase = generateEarQuestion('phrase', range, {
          difficulty: 'beginner',
          seed,
        });
        const intPhrase = generateEarQuestion('phrase', range, {
          difficulty: 'intermediate',
          seed,
        });
        const advPhrase = generateEarQuestion('phrase', range, {
          difficulty: 'advanced',
          seed,
        });
        expect(begPhrase.targetNotes).toHaveLength(3);
        expect(intPhrase.targetNotes).toHaveLength(5);
        expect(advPhrase.targetNotes).toHaveLength(7);

        for (const q of [begPhrase, intPhrase, advPhrase]) {
          for (const n of q.targetNotes) {
            expect(n.midi).toBeGreaterThanOrEqual(range.comfortableLowMidi);
            expect(n.midi).toBeLessThanOrEqual(range.comfortableHighMidi);
          }
        }
      }
    }
  });

  it('validates all 8 built-in sing-along songs for timing, accompaniment, and synced lyrics', () => {
    expect(BUILTIN_SONGS).toHaveLength(8);

    const expectedTitles = [
      'Row, Row, Row Your Boat',
      'Ode to Joy',
      'Amazing Grace',
      'Auld Lang Syne',
      'Scarborough Fair',
      'Swing Low, Sweet Chariot',
      'Greensleeves',
      'Danny Boy',
    ];
    expect(BUILTIN_SONGS.map((s) => s.title)).toEqual(expectedTitles);

    // Check distinctive modal / key assignments
    expect(getBuiltinSongById('song-scarborough-fair')).toMatchObject({
      keyRootMidi: 2,
      scaleType: 'dorian',
    });
    expect(getBuiltinSongById('song-danny-boy')).toMatchObject({
      keyRootMidi: 3,
      scaleType: 'major',
    });
    expect(getBuiltinSongById('song-greensleeves')).toMatchObject({
      keyRootMidi: 9,
      scaleType: 'minor',
    });

    for (const song of BUILTIN_SONGS) {
      expect(song.source).toBe('builtin');
      expect(song.bpm).toBeGreaterThanOrEqual(60);
      expect(song.durationMs).toBeGreaterThanOrEqual(20_000);
      expect(song.durationMs).toBeLessThanOrEqual(50_000);
      expect(song.melody.length).toBeGreaterThanOrEqual(20);
      expect(song.accompaniment && song.accompaniment.length).toBeGreaterThan(10);
      expect(song.lyrics.length).toBeGreaterThanOrEqual(4);

      // Strictly non-decreasing melody startMs and realistic note bounds
      for (let i = 0; i < song.melody.length; i++) {
        const n = song.melody[i];
        expect(n.durationMs).toBeGreaterThan(0);
        expect(n.midi).toBeGreaterThanOrEqual(48);
        expect(n.midi).toBeLessThanOrEqual(84);
        if (i > 0) {
          expect(n.startMs).toBeGreaterThan(song.melody[i - 1].startMs);
        }
      }

      // Lyrics chronologically ordered and aligned within song duration
      for (let i = 0; i < song.lyrics.length; i++) {
        expect(song.lyrics[i].text.length).toBeGreaterThan(0);
        expect(song.lyrics[i].timeMs).toBeLessThan(song.durationMs);
        if (i > 0) {
          expect(song.lyrics[i].timeMs).toBeGreaterThan(song.lyrics[i - 1].timeMs);
        }
      }
    }
  });

  it('defines 4 progressive skill chapters with 16 valid milestones referencing real exercises/songs', () => {
    expect(SKILL_CHAPTERS).toHaveLength(4);
    const allMilestones = getAllMilestones();
    expect(allMilestones).toHaveLength(16);
    expect(SKILL_CHAPTERS[0].milestones[0].id).toBe(RANGE_CALIBRATION_MILESTONE_ID);

    const seenIds = new Set<string>();
    for (const ch of SKILL_CHAPTERS) {
      expect(ch.milestones).toHaveLength(4);
      for (const ms of ch.milestones) {
        expect(seenIds.has(ms.id)).toBe(false);
        seenIds.add(ms.id);
        expect(ms.chapterId).toBe(ch.id);
        if (ms.exerciseId) {
          expect(getExerciseById(ms.exerciseId)).toBeDefined();
        }
        if (ms.songId) {
          expect(getBuiltinSongById(ms.songId)).toBeDefined();
        }
      }
    }
  });

  it('generates adaptive 3-stage daily workouts weighted toward weakest intervals and range transpose', () => {
    const profile: UserProfile = {
      ...DEFAULT_USER_PROFILE,
      range: buildVocalRange(40, 62), // Bass
      intervalStats: {
        'asc-4': {
          intervalKey: 'asc-4',
          semitones: 4,
          label: 'Ascending Major 3rd',
          attempts: 10,
          hits: 9,
          accuracyPct: 90,
          avgCentsError: 8,
        },
        'asc-7': {
          intervalKey: 'asc-7',
          semitones: 7,
          label: 'Ascending Perfect 5th',
          attempts: 8,
          hits: 3,
          accuracyPct: 37.5,
          avgCentsError: -32,
        },
        'desc-5': {
          intervalKey: 'desc-5',
          semitones: -5,
          label: 'Descending Perfect 4th',
          attempts: 6,
          hits: 3,
          accuracyPct: 50,
          avgCentsError: -20,
        },
      },
    };

    const workout = generateDailyWorkout(
      profile,
      BUILTIN_SONGS,
      ['workout-2026-12-09-warmup'],
      '2026-12-09'
    );

    expect(workout.stages).toHaveLength(3);
    expect(workout.stages.map((s) => s.stageType)).toEqual(['warmup', 'drill', 'song']);
    expect(workout.totalMinutes).toBeGreaterThanOrEqual(10);
    expect(workout.totalMinutes).toBeLessThanOrEqual(15);

    // Stage 1 marked completed from completedStageIds
    expect(workout.stages[0].completed).toBe(true);
    expect(workout.stages[1].completed).toBe(false);

    // Stage 2 targets weakest intervals ordered by lowest accuracy first!
    expect(workout.stages[1].targetView).toBe('ear');
    expect(workout.stages[1].earDrillType).toBe('interval');
    expect(workout.stages[1].focusIntervalKeys?.[0]).toBe('asc-7');
    expect(workout.stages[1].focusIntervalKeys?.[1]).toBe('desc-5');

    // Stage 3 recommends downward transposition for Bass voice, clamped to -12..+12
    expect(workout.recommendedTransposeSemitones).toBeLessThan(0);
    expect(workout.recommendedTransposeSemitones).toBeGreaterThanOrEqual(-12);
    expect(workout.recommendedTransposeSemitones).toBeLessThanOrEqual(12);
  });

  it('computes practice streaks accurately across same-day, consecutive, gap, and year boundaries', () => {
    // First practice ever
    expect(computeStreakUpdate(null, 0, '2026-12-09T18:00:00Z')).toEqual({
      streakDays: 1,
      lastPracticeDate: '2026-12-09',
    });

    // Same day repeat does not double-increment
    expect(computeStreakUpdate('2026-12-09', 4, '2026-12-09T23:59:00Z')).toEqual({
      streakDays: 4,
      lastPracticeDate: '2026-12-09',
    });

    // Next consecutive day increments streak
    expect(computeStreakUpdate('2026-12-09', 4, '2026-12-10T08:00:00Z')).toEqual({
      streakDays: 5,
      lastPracticeDate: '2026-12-10',
    });

    // Year rollover (Dec 31 -> Jan 1) counts as consecutive
    expect(computeStreakUpdate('2026-12-31', 7, '2027-01-01T09:00:00Z')).toEqual({
      streakDays: 8,
      lastPracticeDate: '2027-01-01',
    });

    // Missed a day resets streak to 1
    expect(computeStreakUpdate('2026-12-09', 5, '2026-12-11T10:00:00Z')).toEqual({
      streakDays: 1,
      lastPracticeDate: '2026-12-11',
    });
  });
});
