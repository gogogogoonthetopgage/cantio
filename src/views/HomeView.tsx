import React, { useMemo } from 'react';
import {
  ArrowRight,
  AudioLines,
  CheckCircle2,
  Clock,
  Compass,
  Flame,
  Gauge,
  Headphones,
  Mic2,
  Music2,
  Play,
  Sparkles,
  Target,
} from 'lucide-react';
import type {
  DailyWorkoutStage,
  MicLevelState,
  PitchSample,
  PracticeMode,
} from '../types/models';
import { BUILTIN_SONGS, generateDailyWorkout } from '../core';
import { formatRangeSpan, formatTimeMs } from '../components';
import { extractDateKey, useCantioStore } from '../storage/store';
import './training-views.css';

export interface SharedAudioProps {
  liveSample: PitchSample | null;
  micLevel: MicLevelState;
  micActive: boolean;
  audioError: string | null;
  startAudioInput: () => Promise<void>;
  stopAudioInput: () => void;
}

const MODE_LABELS: Record<PracticeMode, string> = {
  range: 'Range Finder',
  studio: 'Pitch Studio',
  warmup: 'Warmup',
  scale: 'Scale',
  breath: 'Breath',
  ear: 'Ear Training',
  singalong: 'Sing-Along',
  workout: 'Workout',
};

const STAGE_TYPE_LABEL: Record<DailyWorkoutStage['stageType'], string> = {
  warmup: 'Stage 1 · Warmup',
  drill: 'Stage 2 · Targeted Drill',
  song: 'Stage 3 · Sing-Along Song',
};

function formatRelativeDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso.slice(0, 10);
  const todayKey = extractDateKey(new Date().toISOString());
  const itemKey = extractDateKey(iso);
  if (itemKey === todayKey) {
    return `Today · ${date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
  }
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

export function HomeView(_props: SharedAudioProps): React.ReactElement {
  const { state, setActiveView } = useCantioStore();
  const { profile, sessions, customSongs, dailyWorkoutCompletion } = state;

  const todayKey = useMemo(() => extractDateKey(new Date().toISOString()), []);
  const allSongs = useMemo(() => [...BUILTIN_SONGS, ...customSongs], [customSongs]);

  const completedTodayIds = useMemo(
    () => dailyWorkoutCompletion?.[todayKey] ?? [],
    [dailyWorkoutCompletion, todayKey],
  );

  const workout = useMemo(
    () => generateDailyWorkout(profile, allSongs, completedTodayIds, todayKey),
    [profile, allSongs, completedTodayIds, todayKey],
  );

  const completedStageCount = useMemo(
    () => workout.stages.filter((stage) => stage.completed).length,
    [workout.stages],
  );

  const nextStage = useMemo(
    () => workout.stages.find((stage) => !stage.completed) ?? workout.stages[0],
    [workout.stages],
  );

  const recentAccuracy = useMemo(() => {
    const scored = sessions.slice(0, 10).filter((s) => Number.isFinite(s.pitchAccuracyPct));
    if (scored.length === 0) return null;
    const sum = scored.reduce((acc, s) => acc + s.pitchAccuracyPct, 0);
    return {
      avgPct: Math.round(sum / scored.length),
      count: scored.length,
    };
  }, [sessions]);

  const recentSessions = useMemo(() => sessions.slice(0, 6), [sessions]);

  const launchStage = (stage: DailyWorkoutStage) => {
    setActiveView(stage.targetView, {
      exerciseId: stage.exerciseId,
      songId: stage.songId,
      earDrillType: stage.earDrillType,
      focusIntervalKeys: stage.focusIntervalKeys,
      workoutStageId: stage.id,
      workoutDateKey: workout.dateKey,
    });
  };

  const rangeSpanText = profile.range
    ? formatRangeSpan(profile.range.lowMidi, profile.range.highMidi)
    : null;

  const totalMinutesDisplay =
    profile.totalPracticeMinutes > 0 && profile.totalPracticeMinutes < 1
      ? '<1 min'
      : `${Math.round(profile.totalPracticeMinutes)} min`;

  const displayGreeting =
    profile.displayName && profile.displayName.trim() && profile.displayName !== 'Vocalist'
      ? `Welcome back, ${profile.displayName.trim()}`
      : 'Welcome back';

  const workoutProgressPct = Math.round((completedStageCount / Math.max(1, workout.stages.length)) * 100);

  return (
    <div className="training-view" data-view="home">
      {/* Header */}
      <header className="page-header">
        <div className="page-header-meta">
          <span className="page-eyebrow">Daily Studio</span>
          <h1 className="page-title">{displayGreeting}</h1>
          <p className="page-subtitle">
            {profile.range
              ? `Tailored to your ${profile.range.voiceType} tessitura (${rangeSpanText}). Ready for today’s guided vocal session.`
              : 'Calibrate your comfortable vocal range once so every warmup, scale, and song fits your voice effortlessly.'}
          </p>
        </div>

        <div className="home-header-badges">
          <button
            id="btn-home-range-badge"
            type="button"
            className={`home-range-chip${profile.range ? '' : ' uncalibrated'}`}
            onClick={() => setActiveView('range')}
            title={profile.range ? 'View or recalibrate vocal range' : 'Calibrate your vocal range'}
          >
            <AudioLines size={14} />
            {profile.range ? (
              <>
                <span>{profile.range.voiceType}</span>
                <span className="mono text-secondary">{rangeSpanText}</span>
              </>
            ) : (
              <span>Calibrate Vocal Range</span>
            )}
          </button>

          <div
            id="badge-home-streak"
            className="home-streak-chip"
            aria-label={`Practice streak ${profile.streakDays} days`}
          >
            <Flame size={14} className={profile.streakDays > 0 ? 'text-accent' : 'text-tertiary'} />
            <span className="mono">{profile.streakDays}</span>
            <span className="text-secondary">{profile.streakDays === 1 ? 'day streak' : 'day streak'}</span>
          </div>
        </div>
      </header>

      {/* Key Studio Stats */}
      <section className="stat-grid" aria-label="Practice overview statistics">
        <div className="stat-card" id="stat-home-streak">
          <span className="stat-label">Practice Streak</span>
          <span className="stat-value">
            {profile.streakDays} {profile.streakDays === 1 ? 'day' : 'days'}
          </span>
          <span className="stat-sub">
            {profile.lastPracticeDate ? `Last session ${profile.lastPracticeDate}` : 'Start your streak today'}
          </span>
        </div>

        <div className="stat-card" id="stat-home-minutes">
          <span className="stat-label">Total Studio Time</span>
          <span className="stat-value">{totalMinutesDisplay}</span>
          <span className="stat-sub">
            {sessions.length} {sessions.length === 1 ? 'session logged' : 'sessions logged'}
          </span>
        </div>

        <div className="stat-card" id="stat-home-accuracy">
          <span className="stat-label">Recent Pitch Accuracy</span>
          <span
            className={`stat-value ${
              recentAccuracy === null
                ? ''
                : recentAccuracy.avgPct >= 80
                  ? 'text-good'
                  : recentAccuracy.avgPct >= 60
                    ? 'text-close'
                    : 'text-off'
            }`}
          >
            {recentAccuracy !== null ? `${recentAccuracy.avgPct}%` : '—'}
          </span>
          <span className="stat-sub">
            {recentAccuracy !== null
              ? `Average of last ${recentAccuracy.count} scored takes`
              : 'Complete a warmup or song take'}
          </span>
        </div>

        <button
          id="stat-home-range"
          type="button"
          className="stat-card studio-card-interactive"
          onClick={() => setActiveView('range')}
          style={{ textAlign: 'left' }}
        >
          <span className="stat-label">Vocal Range Profile</span>
          <span className="stat-value">{profile.range ? profile.range.voiceType : 'Uncalibrated'}</span>
          <span className="stat-sub">
            {profile.range ? `${rangeSpanText} · Click to recalibrate` : 'Click to run 2-minute calibration'}
          </span>
        </button>
      </section>

      {/* Prominent Today's Daily Workout Hero */}
      <section className="home-workout-card" aria-labelledby="home-workout-heading">
        <div className="home-workout-header">
          <div className="home-workout-meta">
            <span className="home-workout-eyebrow">
              <Sparkles size={13} />
              Today’s Daily Workout · {workout.totalMinutes} min
            </span>
            <h2 id="home-workout-heading" style={{ fontSize: 'var(--text-xl)' }}>
              {workout.title}
            </h2>
            <p className="field-hint" style={{ fontSize: 'var(--text-sm)' }}>
              {workout.summary}
            </p>
          </div>

          <div className="row-sm">
            <button
              id="btn-start-workout"
              type="button"
              className="btn btn-primary btn-lg"
              onClick={() => {
                if (nextStage) launchStage(nextStage);
              }}
            >
              <Play size={16} />
              {completedStageCount === workout.stages.length
                ? 'Replay Daily Workout'
                : completedStageCount > 0
                  ? 'Continue Workout'
                  : 'Start Daily Workout'}
            </button>
          </div>
        </div>

        <div className="home-workout-progress-row">
          <div className="progress-bar" aria-label={`Daily workout progress ${workoutProgressPct}%`}>
            <div
              className={`progress-bar-fill${completedStageCount === workout.stages.length ? ' good' : ''}`}
              style={{
                width: `${workoutProgressPct}%`,
                backgroundColor:
                  completedStageCount === workout.stages.length ? 'var(--pitch-good)' : undefined,
              }}
            />
          </div>
          <span className="badge badge-neutral mono">
            {completedStageCount}/{workout.stages.length} stages complete
          </span>
          {workout.recommendedTransposeSemitones !== 0 && profile.range && (
            <span className="badge badge-accent mono">
              Song Auto-Fit {workout.recommendedTransposeSemitones > 0 ? '+' : ''}
              {workout.recommendedTransposeSemitones} st
            </span>
          )}
        </div>

        <div className="workout-stage-list" role="list" aria-label="Daily workout stages">
          {workout.stages.map((stage, index) => {
            const isNext = !stage.completed && nextStage?.id === stage.id;
            return (
              <div
                key={stage.id}
                role="listitem"
                className={`workout-stage-row${stage.completed ? ' completed' : ''}${isNext ? ' next-up' : ''}`}
              >
                <div className="workout-stage-left">
                  <div className="workout-stage-num" aria-hidden="true">
                    {stage.completed ? <CheckCircle2 size={15} /> : index + 1}
                  </div>
                  <div className="workout-stage-info">
                    <div className="workout-stage-title-row">
                      <span className="badge badge-neutral">{STAGE_TYPE_LABEL[stage.stageType]}</span>
                      <span className="workout-stage-title">{stage.title}</span>
                      <span className="badge badge-neutral mono">
                        <Clock size={11} />
                        {stage.estimatedMinutes}m
                      </span>
                      {stage.completed && <span className="badge badge-good">Completed</span>}
                    </div>
                    <span className="workout-stage-sub">{stage.subtitle}</span>
                    <p className="workout-stage-rationale">{stage.rationale}</p>
                  </div>
                </div>

                <button
                  id={`btn-workout-stage-${stage.stageType}`}
                  type="button"
                  className={`btn btn-sm ${isNext ? 'btn-primary' : 'btn-secondary'}`}
                  onClick={() => launchStage(stage)}
                >
                  {stage.completed ? 'Practice Again' : 'Launch'}
                  <ArrowRight size={13} />
                </button>
              </div>
            );
          })}
        </div>
      </section>

      {/* Free Practice Quick-Launch Cards */}
      <section className="stack-sm" aria-labelledby="home-quick-heading">
        <div className="home-section-header">
          <h2 id="home-quick-heading">Free Practice</h2>
          <button
            id="btn-home-view-progress"
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setActiveView('progress')}
          >
            <Compass size={14} />
            Skill Path &amp; Analytics
          </button>
        </div>

        <div className="home-quick-grid">
          <button
            id="card-launch-studio"
            type="button"
            className="home-quick-card"
            onClick={() => setActiveView('studio')}
          >
            <span className="home-quick-icon" aria-hidden="true">
              <Gauge size={18} />
            </span>
            <div className="stack-sm" style={{ gap: 4 }}>
              <span className="home-quick-title">Live Pitch Studio</span>
              <span className="home-quick-desc">
                60fps scrolling piano roll, tuner gauge, root drone, and freeform take recording.
              </span>
            </div>
          </button>

          <button
            id="card-launch-warmups"
            type="button"
            className="home-quick-card"
            onClick={() => setActiveView('warmups')}
          >
            <span className="home-quick-icon" aria-hidden="true">
              <Music2 size={18} />
            </span>
            <div className="stack-sm" style={{ gap: 4 }}>
              <span className="home-quick-title">Warmups &amp; Scales</span>
              <span className="home-quick-desc">
                15 range-fitted breath, lip trill, scale, and agility exercises with live scoring.
              </span>
            </div>
          </button>

          <button
            id="card-launch-ear"
            type="button"
            className="home-quick-card"
            onClick={() => setActiveView('ear')}
          >
            <span className="home-quick-icon" aria-hidden="true">
              <Headphones size={18} />
            </span>
            <div className="stack-sm" style={{ gap: 4 }}>
              <span className="home-quick-title">Ear Training</span>
              <span className="home-quick-desc">
                Pitch matching, interval sing-back, melodic echo, and interval mastery tracking.
              </span>
            </div>
          </button>

          <button
            id="card-launch-singalong"
            type="button"
            className="home-quick-card"
            onClick={() => setActiveView('singalong')}
          >
            <span className="home-quick-icon" aria-hidden="true">
              <Mic2 size={18} />
            </span>
            <div className="stack-sm" style={{ gap: 4 }}>
              <span className="home-quick-title">Song Sing-Along</span>
              <span className="home-quick-desc">
                Sing built-in classics or import MP3/WAV/MIDI tracks with karaoke lyrics &amp; review.
              </span>
            </div>
          </button>
        </div>
      </section>

      {/* Recent Sessions */}
      <section className="stack-sm" aria-labelledby="home-recent-heading">
        <div className="home-section-header">
          <h2 id="home-recent-heading">Recent Sessions</h2>
          {sessions.length > 0 && (
            <span className="field-hint">
              Showing {recentSessions.length} of {sessions.length}
            </span>
          )}
        </div>

        {recentSessions.length === 0 ? (
          <div className="empty-state" id="home-sessions-empty">
            <div className="empty-state-icon" aria-hidden="true">
              <Target size={20} />
            </div>
            <span className="empty-state-title">No practice sessions recorded yet</span>
            <p className="empty-state-desc">
              Launch Today’s Daily Workout above or open Live Pitch Studio to record your first scored vocal take.
            </p>
          </div>
        ) : (
          <div className="table-list" id="home-recent-sessions-list">
            {recentSessions.map((session) => {
              const scoreBadgeClass =
                session.score >= 80
                  ? 'badge-good'
                  : session.score >= 60
                    ? 'badge-close'
                    : 'badge-off';
              return (
                <div key={session.id} className="table-list-row">
                  <div className="home-session-meta">
                    <span className="badge badge-neutral">{MODE_LABELS[session.mode] ?? session.mode}</span>
                    <div className="stack-sm" style={{ gap: 2, minWidth: 0 }}>
                      <span className="truncate" style={{ fontWeight: 600, fontSize: 'var(--text-sm)' }}>
                        {session.title}
                      </span>
                      <span className="field-hint">
                        {formatRelativeDate(session.dateIso)} · {formatTimeMs(session.durationSec * 1000)}
                      </span>
                    </div>
                  </div>

                  <div className="home-session-scores">
                    <span className="field-hint mono">
                      {Math.round(session.pitchAccuracyPct)}% acc
                    </span>
                    <span className={`badge mono ${scoreBadgeClass}`}>
                      {Math.round(session.score)} pts
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
