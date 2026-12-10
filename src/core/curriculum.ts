/**
 * Cantio — 4-Chapter Progressive Skill Path, Adaptive Daily Workout Generator & Streak Math.
 * Pure TypeScript, zero external dependencies.
 */

import type {
  DailyWorkout,
  DailyWorkoutStage,
  IntervalStat,
  SkillChapter,
  SkillMilestone,
  SongDefinition,
  UserProfile,
} from '../types/models';
import { getExerciseById } from './exercises';
import { computeAutoTranspose, formatKeySignature } from './musicTheory';
import { BUILTIN_SONGS } from './songs';

export const RANGE_CALIBRATION_MILESTONE_ID = 'ms-1-range';

/**
 * 4 progressive vocal mastery chapters with 4 milestones each (16 milestones total).
 */
export const SKILL_CHAPTERS: SkillChapter[] = [
  {
    id: 'ch-1-foundations',
    order: 1,
    title: 'Foundations',
    subtitle: 'Discover your vocal range, calm breath flow, and lock onto pitch center',
    level: 'beginner',
    milestones: [
      {
        id: RANGE_CALIBRATION_MILESTONE_ID,
        chapterId: 'ch-1-foundations',
        order: 1,
        title: 'Vocal Range Calibration',
        description:
          'Measure your lowest and highest comfortable notes so Cantio tailors every warmup, ear drill, and song key to your voice.',
        targetView: 'range',
        goalCriteria: 'Complete a vocal range sweep and save your voice profile.',
        minScoreToMaster: 70,
      },
      {
        id: 'ms-1-breath',
        chapterId: 'ch-1-foundations',
        order: 2,
        title: 'Box Breathing & Support',
        description:
          'Establish relaxed ribcage expansion and smooth 8-second airflow control before singing phrases.',
        targetView: 'warmups',
        exerciseId: 'breath-box-448',
        goalCriteria: 'Complete 4 guided cycles of 4-4-8 Box Breathing.',
        minScoreToMaster: 70,
      },
      {
        id: 'ms-1-pitch',
        chapterId: 'ch-1-foundations',
        order: 3,
        title: 'Pitch Matching Basics',
        description:
          'Hear single reference tones inside your comfortable tessitura and match their center accurately.',
        targetView: 'ear',
        earDrillType: 'pitch',
        goalCriteria: 'Score 75%+ across a Pitch Match ear-training round.',
        minScoreToMaster: 75,
      },
      {
        id: 'ms-1-first-song',
        chapterId: 'ch-1-foundations',
        order: 4,
        title: 'First Song: Row Your Boat / Ode to Joy',
        description:
          'Put steady airflow and pitch matching together in your first guided sing-along take.',
        targetView: 'singalong',
        songId: 'song-row-your-boat',
        goalCriteria: 'Complete a Sing-Along take of Row, Row, Row Your Boat or Ode to Joy with 75%+.',
        minScoreToMaster: 75,
      },
    ],
  },
  {
    id: 'ch-2-scales-control',
    order: 2,
    title: 'Scales, Breath & Control',
    subtitle: 'Stabilize sustained vowels, smooth register bridges, and tune major scales',
    level: 'beginner',
    milestones: [
      {
        id: 'ms-2-long-tone',
        chapterId: 'ch-2-scales-control',
        order: 1,
        title: 'Long-Tone Stability',
        description:
          'Sustain pure vowels for 5 seconds without sagging at the end of the breath.',
        targetView: 'warmups',
        exerciseId: 'breath-long-tone',
        goalCriteria: 'Score 78%+ on Long-Tone Stability Hold.',
        minScoreToMaster: 78,
      },
      {
        id: 'ms-2-warmups',
        chapterId: 'ch-2-scales-control',
        order: 2,
        title: 'Lip Trill & Siren Warmups',
        description:
          'Use semi-occluded lip trills and smooth octave sirens to equalize breath pressure and release tension.',
        targetView: 'warmups',
        exerciseId: 'warmup-lip-trill-5',
        goalCriteria: 'Score 78%+ on Lip Trill 5-Note Slides or Smooth Vocal Siren.',
        minScoreToMaster: 78,
      },
      {
        id: 'ms-2-major-scales',
        chapterId: 'ch-2-scales-control',
        order: 3,
        title: '5-Note & Full Major Scales',
        description:
          'Sing ascending and descending major patterns cleanly across half-steps and whole-steps.',
        targetView: 'warmups',
        exerciseId: 'scale-5-note-major',
        goalCriteria: 'Score 80%+ on 5-Note Major Scale or Full Major Scale.',
        minScoreToMaster: 80,
      },
      {
        id: 'ms-2-amazing-grace',
        chapterId: 'ch-2-scales-control',
        order: 4,
        title: 'Amazing Grace',
        description:
          'Shape graceful 3/4 legato phrases and steady breath support across sustained hymn holds.',
        targetView: 'singalong',
        songId: 'song-amazing-grace',
        goalCriteria: 'Score 80%+ on Amazing Grace in Sing-Along Studio.',
        minScoreToMaster: 80,
      },
    ],
  },
  {
    id: 'ch-3-ear-intervals',
    order: 3,
    title: 'Ear Training & Intervals',
    subtitle: 'Sharpen inner hearing for direct onsets, intervals, and melodic echo',
    level: 'intermediate',
    milestones: [
      {
        id: 'ms-3-pitch-accuracy',
        chapterId: 'ch-3-ear-intervals',
        order: 1,
        title: 'Pitch Match Accuracy',
        description:
          'Land directly on the pitch center without scooping upward from below.',
        targetView: 'ear',
        earDrillType: 'pitch',
        goalCriteria: 'Achieve 85%+ on Pitch Match ear drills.',
        minScoreToMaster: 85,
      },
      {
        id: 'ms-3-thirds-fifths',
        chapterId: 'ch-3-ear-intervals',
        order: 2,
        title: 'Thirds & Fifths Sing-Back',
        description:
          'Hear a root tone and leap accurately across ascending and descending thirds, fourths, and fifths.',
        targetView: 'ear',
        earDrillType: 'interval',
        goalCriteria: 'Achieve 82%+ on Interval Sing-Back drills.',
        minScoreToMaster: 82,
      },
      {
        id: 'ms-3-phrase-echo',
        chapterId: 'ch-3-ear-intervals',
        order: 3,
        title: 'Melodic Phrase Echo',
        description:
          'Retain short 3-to-5 note melodies in your ear and sing them back in rhythm and in tune.',
        targetView: 'ear',
        earDrillType: 'phrase',
        goalCriteria: 'Achieve 82%+ on Melodic Phrase Echo.',
        minScoreToMaster: 82,
      },
      {
        id: 'ms-3-folk-classics',
        chapterId: 'ch-3-ear-intervals',
        order: 4,
        title: 'Scarborough Fair & Auld Lang Syne',
        description:
          'Master expressive Dorian modal intervals and sweeping folk sixths across full verses.',
        targetView: 'singalong',
        songId: 'song-scarborough-fair',
        goalCriteria: 'Score 82%+ on Scarborough Fair or Auld Lang Syne.',
        minScoreToMaster: 82,
      },
    ],
  },
  {
    id: 'ch-4-agility-expressive',
    order: 4,
    title: 'Agility & Expressive Songs',
    subtitle: 'Develop nimble runs, chromatic precision, and full expressive artistry',
    level: 'advanced',
    milestones: [
      {
        id: 'ms-4-agility',
        chapterId: 'ch-4-agility-expressive',
        order: 1,
        title: 'Arpeggios & Agility Runs',
        description:
          'Connect chord tones cleanly across full-octave arpeggios and Rossini agility runs.',
        targetView: 'warmups',
        exerciseId: 'agility-octave-arpeggio',
        goalCriteria: 'Score 85%+ on Octave Arpeggio or Rossini 9-Note Agility Scale.',
        minScoreToMaster: 85,
      },
      {
        id: 'ms-4-chromatic',
        chapterId: 'ch-4-agility-expressive',
        order: 2,
        title: 'Chromatic Tuning Precision',
        description:
          'Navigate consecutive half-steps cleanly up and down a fifth without pitch compression.',
        targetView: 'warmups',
        exerciseId: 'scale-chromatic-tuning',
        goalCriteria: 'Score 85%+ on Chromatic Half-Step Tuning.',
        minScoreToMaster: 85,
      },
      {
        id: 'ms-4-greensleeves',
        chapterId: 'ch-4-agility-expressive',
        order: 3,
        title: 'Greensleeves',
        description:
          'Navigate natural and raised minor inflections across a complete Renaissance verse and refrain.',
        targetView: 'singalong',
        songId: 'song-greensleeves',
        goalCriteria: 'Score 85%+ on Greensleeves.',
        minScoreToMaster: 85,
      },
      {
        id: 'ms-4-danny-boy',
        chapterId: 'ch-4-agility-expressive',
        order: 4,
        title: 'Danny Boy Expressive Showcase',
        description:
          'Sustain sweeping legato lines and confident high-register climaxes across Londonderry Air.',
        targetView: 'singalong',
        songId: 'song-danny-boy',
        goalCriteria: 'Score 88%+ on Danny Boy.',
        minScoreToMaster: 88,
      },
    ],
  },
];

export function getAllMilestones(): SkillMilestone[] {
  return SKILL_CHAPTERS.flatMap((ch) => ch.milestones);
}

export function getMilestoneById(id: string): SkillMilestone | undefined {
  for (const ch of SKILL_CHAPTERS) {
    const found = ch.milestones.find((m) => m.id === id);
    if (found) return found;
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Adaptive Daily Workout Generator (10–15 min, 3 stages)
// ---------------------------------------------------------------------------

function hashDateKey(dateKey: string): number {
  let h = 2166136261;
  for (let i = 0; i < dateKey.length; i++) {
    h ^= dateKey.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function getWeakestIntervals(
  intervalStats: Record<string, IntervalStat>,
  maxCount = 3
): IntervalStat[] {
  const attempted = Object.values(intervalStats).filter(
    (stat) => stat.attempts > 0 && stat.semitones !== 0
  );
  if (attempted.length === 0) return [];

  return attempted
    .sort((a, b) => {
      // Lower accuracy comes first; tie-break by larger average cents error
      if (a.accuracyPct !== b.accuracyPct) {
        return a.accuracyPct - b.accuracyPct;
      }
      return Math.abs(b.avgCentsError) - Math.abs(a.avgCentsError);
    })
    .slice(0, maxCount);
}

/**
 * Generates an adaptive 10–15 minute 3-stage Daily Workout:
 * 1. Warmup (breath/warmup exercise rotated cleanly by date & experience)
 * 2. Targeted Drill (weighted toward weakest intervals in profile.intervalStats when present)
 * 3. Sing-Along Song (difficulty-matched with range-appropriate auto-transpose recommendation)
 */
export function generateDailyWorkout(
  profile: UserProfile,
  songs: SongDefinition[],
  completedStageIds: string[] = [],
  dateKey = new Date().toISOString().slice(0, 10)
): DailyWorkout {
  const seed = hashDateKey(dateKey);
  const completedSet = new Set(completedStageIds);
  const milestoneCount = profile.completedMilestones.length;

  // Stage 1: Warmup (3–4 min)
  const warmupPool =
    milestoneCount < 3
      ? ['breath-box-448', 'warmup-hum-glides', 'warmup-lip-trill-5', 'breath-long-tone']
      : ['warmup-lip-trill-5', 'warmup-vocal-siren', 'warmup-hum-glides', 'breath-long-tone', 'breath-messa-di-voce'];
  const warmupExId = warmupPool[seed % warmupPool.length];
  const warmupEx = getExerciseById(warmupExId);

  const stage1Id = `workout-${dateKey}-warmup`;
  const stage1: DailyWorkoutStage = {
    id: stage1Id,
    stageType: 'warmup',
    title: warmupEx?.title ?? 'Lip Trill 5-Note Slides',
    subtitle: warmupEx?.subtitle ?? 'Gentle vocal warmup & airflow prep',
    estimatedMinutes: 3,
    targetView: 'warmups',
    exerciseId: warmupEx?.id ?? 'warmup-lip-trill-5',
    completed: completedSet.has(stage1Id),
    rationale:
      'Prepares vocal folds and steady ribcage airflow before intonation drills.',
  };

  // Stage 2: Targeted Drill (5 min) — weighted toward weakest tracked intervals!
  const weakestIntervals = getWeakestIntervals(profile.intervalStats, 3);
  const stage2Id = `workout-${dateKey}-drill`;
  let stage2: DailyWorkoutStage;

  if (weakestIntervals.length > 0) {
    const primaryWeak = weakestIntervals[0];
    const focusKeys = weakestIntervals.map((w) => w.intervalKey);
    const focusNames = weakestIntervals
      .slice(0, 2)
      .map((w) => w.label)
      .join(' & ');

    stage2 = {
      id: stage2Id,
      stageType: 'drill',
      title: `Interval Focus: ${primaryWeak.label}`,
      subtitle: `Targeted ear & sing-back drill (${Math.round(primaryWeak.accuracyPct)}% recent accuracy)`,
      estimatedMinutes: 5,
      targetView: 'ear',
      earDrillType: 'interval',
      focusIntervalKeys: focusKeys,
      completed: completedSet.has(stage2Id),
      rationale: `Prioritizing ${focusNames} based on your lowest recent interval accuracy (${Math.round(primaryWeak.accuracyPct)}%).`,
    };
  } else {
    const scaleDrillPool =
      milestoneCount < 4
        ? ['scale-5-note-major', 'scale-major-pentatonic', 'scale-full-major']
        : ['scale-natural-minor', 'agility-major-triad', 'agility-octave-arpeggio', 'scale-full-major'];
    const drillExId = scaleDrillPool[(seed >>> 3) % scaleDrillPool.length];
    const drillEx = getExerciseById(drillExId);

    stage2 = {
      id: stage2Id,
      stageType: 'drill',
      title: drillEx?.title ?? '5-Note Major Scale',
      subtitle: drillEx?.subtitle ?? 'Core scale intonation training',
      estimatedMinutes: 5,
      targetView: 'warmups',
      exerciseId: drillEx?.id ?? 'scale-5-note-major',
      completed: completedSet.has(stage2Id),
      rationale:
        'Builds clean scale-degree tuning and records baseline interval stats for future adaptive drills.',
    };
  }

  // Stage 3: Sing-Along Song (4–5 min) with range-based auto-transpose
  const catalog = songs.length > 0 ? songs : BUILTIN_SONGS;
  const beginnerSongs = catalog.filter((s) => s.difficulty === 'beginner');
  const eligibleSongs =
    milestoneCount < 5 && beginnerSongs.length > 0 ? beginnerSongs : catalog;
  const selectedSong = eligibleSongs[(seed >>> 6) % eligibleSongs.length];
  const recommendedTransposeSemitones = computeAutoTranspose(
    selectedSong.melody,
    profile.range
  );

  const keyLabel = formatKeySignature(selectedSong.keyRootMidi, selectedSong.scaleType);
  const transposeNote =
    recommendedTransposeSemitones !== 0 && profile.range
      ? ` Recommended transpose: ${recommendedTransposeSemitones > 0 ? '+' : ''}${recommendedTransposeSemitones} st for your ${profile.range.voiceType} range.`
      : profile.range
        ? ` Original key (${keyLabel}) already fits comfortably in your ${profile.range.voiceType} range.`
        : ` Original key: ${keyLabel}. Calibrate your vocal range for personalized transposition.`;

  const stage3Id = `workout-${dateKey}-song`;
  const stage3: DailyWorkoutStage = {
    id: stage3Id,
    stageType: 'song',
    title: selectedSong.title,
    subtitle: `${selectedSong.artistOrOrigin} · ${keyLabel}`,
    estimatedMinutes: 4,
    targetView: 'singalong',
    songId: selectedSong.id,
    completed: completedSet.has(stage3Id),
    rationale: `Applies today’s breath and pitch focus in full musical context.${transposeNote}`,
  };

  const stages = [stage1, stage2, stage3];
  const totalMinutes = stages.reduce((sum, s) => sum + s.estimatedMinutes, 0);

  return {
    id: `daily-workout-${dateKey}`,
    dateKey,
    title:
      weakestIntervals.length > 0
        ? `Daily Vocal Session · ${weakestIntervals[0].label} Tune-Up`
        : 'Daily Vocal Session · Balanced Core Routine',
    summary: `${totalMinutes} min · Warmup → ${
      weakestIntervals.length > 0 ? 'Adaptive Interval Drill' : 'Scale Tuning'
    } → ${selectedSong.title}`,
    totalMinutes,
    stages,
    recommendedTransposeSemitones,
  };
}

// ---------------------------------------------------------------------------
// Practice Streak Computation (Calendar-Day Accurate, DST-Safe)
// ---------------------------------------------------------------------------

function extractCalendarDay(isoOrDate: string): string {
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(isoOrDate.trim());
  if (match) {
    return match[1];
  }
  const parsed = new Date(isoOrDate);
  if (Number.isNaN(parsed.getTime())) {
    return new Date().toISOString().slice(0, 10);
  }
  return parsed.toISOString().slice(0, 10);
}

function calendarDayToUtcDays(dayStr: string): number {
  const [y, m, d] = dayStr.split('-').map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / 86_400_000);
}

/**
 * Computes the updated practice streak given the user's previous practice date,
 * current streak count, and today's ISO date/timestamp.
 */
export function computeStreakUpdate(
  lastPracticeDate: string | null,
  currentStreak: number,
  todayIso: string
): { streakDays: number; lastPracticeDate: string } {
  const todayDay = extractCalendarDay(todayIso);

  if (!lastPracticeDate) {
    return { streakDays: 1, lastPracticeDate: todayDay };
  }

  const lastDay = extractCalendarDay(lastPracticeDate);
  const diffDays = calendarDayToUtcDays(todayDay) - calendarDayToUtcDays(lastDay);

  if (diffDays === 0) {
    return {
      streakDays: Math.max(1, currentStreak),
      lastPracticeDate: todayDay,
    };
  }
  if (diffDays === 1) {
    return {
      streakDays: Math.max(1, currentStreak) + 1,
      lastPracticeDate: todayDay,
    };
  }
  if (diffDays > 1) {
    return {
      streakDays: 1,
      lastPracticeDate: todayDay,
    };
  }

  // diffDays < 0 (backdated session or clock moved backward): preserve existing streak
  return {
    streakDays: Math.max(1, currentStreak),
    lastPracticeDate: lastDay,
  };
}
