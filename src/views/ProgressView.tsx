import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AudioLines,
  Calendar,
  CheckCircle2,
  Circle,
  Clock,
  Compass,
  Flame,
  Headphones,
  Mic2,
  Play,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import type { SavedRecording, ScaleType, SkillMilestone } from '../types/models';
import type { SharedAudioProps } from './EarTrainingView';
import { SyncedTakePlayer } from '../audio';
import {
  BUILTIN_SONGS,
  SKILL_CHAPTERS,
  getAllMilestones,
  midiToNoteName,
} from '../core';
import { useCantioStore } from '../storage';
import { TakeReviewModal, clamp, formatRangeSpan, formatTimeMs } from '../components';
import './song-views.css';

interface ReplayModalData {
  recording: SavedRecording;
  hasVocalAudio: boolean;
  hasBackingAudio: boolean;
  keyRootMidi: number;
  scaleType: ScaleType;
}

function formatPracticeDuration(totalMinutes: number): string {
  const mins = Math.round(totalMinutes);
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem > 0 ? `${h}h ${rem}m` : `${h}h`;
}

function formatShortDate(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  } catch {
    return iso.slice(0, 10);
  }
}

export const ProgressView: React.FC<SharedAudioProps> = () => {
  const {
    state,
    setActiveView,
    loadRecordingBlob,
    loadBinaryAsset,
    deleteRecording,
    showToast,
  } = useCantioStore();

  const [hoveredSessionIdx, setHoveredSessionIdx] = useState<number | null>(null);
  const [replayModal, setReplayModal] = useState<ReplayModalData | null>(null);
  const [replayTimeMs, setReplayTimeMs] = useState(0);
  const [replayPlaying, setReplayPlaying] = useState(false);
  const [replayMix, setReplayMix] = useState(0.68);
  const [loadingRecId, setLoadingRecId] = useState<string | null>(null);

  const playerRef = useRef<SyncedTakePlayer | null>(null);

  useEffect(() => {
    return () => {
      playerRef.current?.dispose();
      playerRef.current = null;
    };
  }, []);

  const allMilestones = useMemo(() => getAllMilestones(), []);
  const completedSet = useMemo(
    () => new Set(state.profile.completedMilestones),
    [state.profile.completedMilestones],
  );
  const completedCount = useMemo(
    () => allMilestones.filter((m) => completedSet.has(m.id)).length,
    [allMilestones, completedSet],
  );

  // Recent 20 sessions oldest -> newest for SVG trend chart
  const trendSessions = useMemo(
    () => state.sessions.slice(0, 20).reverse(),
    [state.sessions],
  );

  // Interval mastery summary
  const intervalSummary = useMemo(() => {
    const practiced = Object.values(state.profile.intervalStats).filter(
      (s) => s.attempts > 0,
    );
    if (practiced.length === 0) {
      return {
        practicedCount: 0,
        avgAccuracy: 0,
        strongest: [],
        weakest: [],
      };
    }
    const avgAccuracy = Math.round(
      practiced.reduce((sum, s) => sum + s.accuracyPct, 0) / practiced.length,
    );
    const byAccDesc = [...practiced].sort((a, b) => b.accuracyPct - a.accuracyPct);
    const byAccAsc = [...practiced]
      .filter((s) => s.semitones !== 0)
      .sort((a, b) =>
        a.accuracyPct !== b.accuracyPct
          ? a.accuracyPct - b.accuracyPct
          : Math.abs(b.avgCentsError) - Math.abs(a.avgCentsError),
      );
    return {
      practicedCount: practiced.length,
      avgAccuracy,
      strongest: byAccDesc.slice(0, 3),
      weakest: byAccAsc.slice(0, 3),
    };
  }, [state.profile.intervalStats]);

  const handlePracticeMilestone = (m: SkillMilestone) => {
    setActiveView(m.targetView, {
      milestoneId: m.id,
      ...(m.exerciseId ? { exerciseId: m.exerciseId } : {}),
      ...(m.songId ? { songId: m.songId } : {}),
      ...(m.earDrillType ? { earDrillType: m.earDrillType } : {}),
    });
  };

  const handleReviewRecording = useCallback(
    async (rec: SavedRecording) => {
      setLoadingRecId(rec.id);
      try {
        playerRef.current?.dispose();
        const player = new SyncedTakePlayer();
        playerRef.current = player;

        player.onTimeUpdate((ms, _dur, playing) => {
          setReplayTimeMs(ms);
          setReplayPlaying(playing);
        });
        player.onEnded(() => {
          setReplayPlaying(false);
        });

        const vocalBlob = rec.audioBlobKey
          ? await loadRecordingBlob(rec.audioBlobKey)
          : null;

        let backingBlob: Blob | null = null;
        if (rec.backingAudioFileId) {
          const asset = await loadBinaryAsset(rec.backingAudioFileId);
          if (asset) {
            backingBlob = new Blob([asset.data.slice().buffer], {
              type: asset.mimeType || 'audio/mpeg',
            });
          }
        }

        const matchedSong = rec.songId
          ? BUILTIN_SONGS.find((s) => s.id === rec.songId) ??
            state.customSongs.find((s) => s.id === rec.songId)
          : undefined;

        const synthBacking =
          !backingBlob && matchedSong && matchedSong.source !== 'audio'
            ? {
                melody: matchedSong.melody,
                accompaniment: matchedSong.accompaniment,
                bpm: rec.bpm ?? matchedSong.bpm,
                transposeSemitones: rec.transposeSemitones ?? 0,
              }
            : !backingBlob && rec.targetNotes && rec.targetNotes.length > 0
              ? {
                  melody: rec.targetNotes,
                  bpm: rec.bpm ?? 96,
                  transposeSemitones: 0,
                }
              : null;

        await player.load({
          vocalBlob,
          backingBlob,
          synthBacking,
          durationMs: Math.max(1000, rec.durationMs || rec.report.durationMs),
          vocalVolume: clamp(replayMix * 1.15, 0, 1),
          backingVolume: clamp((1 - replayMix) * 1.15, 0, 1),
        });

        setReplayTimeMs(0);
        setReplayPlaying(false);
        setReplayModal({
          recording: rec,
          hasVocalAudio: Boolean(vocalBlob && vocalBlob.size > 0),
          hasBackingAudio: Boolean(backingBlob || synthBacking),
          keyRootMidi: matchedSong?.keyRootMidi ?? 0,
          scaleType: matchedSong?.scaleType ?? 'major',
        });
      } catch {
        showToast('Could not load recording audio for replay.', 'error');
      } finally {
        setLoadingRecId(null);
      }
    },
    [loadRecordingBlob, loadBinaryAsset, state.customSongs, replayMix, showToast],
  );

  const handleCloseReplay = () => {
    playerRef.current?.dispose();
    playerRef.current = null;
    setReplayPlaying(false);
    setReplayModal(null);
  };

  const handleToggleReplay = () => {
    const player = playerRef.current;
    if (!player) return;
    if (player.isPlaying()) {
      player.pause();
      setReplayPlaying(false);
    } else {
      void player.play();
      setReplayPlaying(true);
    }
  };

  const handleSeekReplay = (ms: number) => {
    playerRef.current?.seek(ms);
    setReplayTimeMs(ms);
  };

  const handleReplayMixChange = (mix: number) => {
    setReplayMix(mix);
    playerRef.current?.setVocalVolume(clamp(mix * 1.15, 0, 1));
    playerRef.current?.setBackingVolume(clamp((1 - mix) * 1.15, 0, 1));
  };

  const handleDeleteRecording = async (rec: SavedRecording) => {
    if (replayModal?.recording.id === rec.id) {
      handleCloseReplay();
    }
    await deleteRecording(rec.id);
    showToast(`Deleted recording "${rec.title}".`, 'info');
  };

  // SVG Pitch Accuracy Trend geometry
  const chartW = 640;
  const chartH = 190;
  const padL = 38;
  const padR = 18;
  const padT = 14;
  const padB = 28;
  const innerW = chartW - padL - padR;
  const innerH = chartH - padT - padB;

  const chartPoints = useMemo(() => {
    if (trendSessions.length === 0) return [];
    return trendSessions.map((s, idx) => {
      const x =
        trendSessions.length === 1
          ? padL + innerW / 2
          : padL + (idx / (trendSessions.length - 1)) * innerW;
      const clampedPct = clamp(s.pitchAccuracyPct, 0, 100);
      const y = padT + ((100 - clampedPct) / 100) * innerH;
      return { x, y, pct: clampedPct, session: s };
    });
  }, [trendSessions, innerW, innerH]);

  const polylineStr = chartPoints.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const areaStr =
    chartPoints.length > 1
      ? `${chartPoints[0].x.toFixed(1)},${(padT + innerH).toFixed(1)} ${polylineStr} ${chartPoints[
          chartPoints.length - 1
        ].x.toFixed(1)},${(padT + innerH).toFixed(1)}`
      : '';

  const activePoint =
    hoveredSessionIdx !== null && chartPoints[hoveredSessionIdx]
      ? chartPoints[hoveredSessionIdx]
      : chartPoints.length > 0
        ? chartPoints[chartPoints.length - 1]
        : null;

  // Vocal range timeline normalization bounds (C2=36 .. C6=84)
  const rangeMinBound = 36;
  const rangeMaxBound = 84;

  return (
    <div className="view-root" data-view="progress">
      <header className="page-header">
        <div className="page-header-meta">
          <span className="page-eyebrow">Curriculum &amp; Analytics</span>
          <h1 className="page-title">Skill Path &amp; Progress</h1>
          <p className="page-subtitle">
            Follow the 4-chapter progressive vocal curriculum at your own pace, track pitch
            accuracy and vocal range growth, and replay saved takes.
          </p>
        </div>

        <div className="page-actions">
          <span className="badge badge-accent mono">
            <Compass size={12} />
            {completedCount} / {allMilestones.length} Mastered
          </span>
        </div>
      </header>

      {/* Top Practice Overview Stats */}
      <section className="stat-grid" aria-label="Practice overview">
        <div className="stat-card">
          <span className="stat-label row-sm">
            <Clock size={13} className="text-accent" />
            Total Practice Time
          </span>
          <span className="stat-value">
            {formatPracticeDuration(state.profile.totalPracticeMinutes)}
          </span>
          <span className="stat-sub">Logged offline on this device</span>
        </div>

        <div className="stat-card">
          <span className="stat-label row-sm">
            <Flame size={13} className="text-accent" />
            Current Streak
          </span>
          <span className="stat-value">
            {state.profile.streakDays} {state.profile.streakDays === 1 ? 'day' : 'days'}
          </span>
          <span className="stat-sub">
            {state.profile.lastPracticeDate
              ? `Last active ${formatShortDate(state.profile.lastPracticeDate)}`
              : 'Practice today to begin'}
          </span>
        </div>

        <div className="stat-card">
          <span className="stat-label row-sm">
            <TrendingUp size={13} className="text-accent" />
            Sessions Completed
          </span>
          <span className="stat-value">{state.sessions.length}</span>
          <span className="stat-sub">
            {state.sessions.length > 0
              ? `Latest: ${Math.round(state.sessions[0].pitchAccuracyPct)}% accuracy`
              : 'No sessions recorded yet'}
          </span>
        </div>

        <div className="stat-card">
          <span className="stat-label row-sm">
            <AudioLines size={13} className="text-accent" />
            Vocal Range
          </span>
          <span className="stat-value">
            {state.profile.range
              ? formatRangeSpan(state.profile.range.lowMidi, state.profile.range.highMidi)
              : 'Uncalibrated'}
          </span>
          <span className="stat-sub">
            {state.profile.range ? state.profile.range.voiceType : 'Open Range Finder'}
          </span>
        </div>
      </section>

      {/* 4-Chapter Progressive Skill Path (16 Milestones, Always Open Access) */}
      <section className="stack" aria-label="4-chapter vocal skill path">
        <div className="row-between">
          <div>
            <h2>4-Chapter Skill Path</h2>
            <p className="field-hint">
              Every milestone is open access — practice in order or jump straight to any focus area.
            </p>
          </div>
          <span className="badge badge-neutral mono">
            {Math.round((completedCount / Math.max(1, allMilestones.length)) * 100)}% complete
          </span>
        </div>

        <div className="prog-chapters-grid">
          {SKILL_CHAPTERS.map((chapter) => {
            const chapterDone = chapter.milestones.filter((m) => completedSet.has(m.id)).length;
            const pct = Math.round((chapterDone / Math.max(1, chapter.milestones.length)) * 100);

            return (
              <article key={chapter.id} className="prog-chapter-card">
                <div className="prog-chapter-head">
                  <div className="row-between">
                    <div className="row-sm">
                      <span className="badge badge-accent mono">Ch. {chapter.order}</span>
                      <span className="badge badge-neutral">{chapter.level}</span>
                    </div>
                    <span className="mono field-hint">
                      {chapterDone}/{chapter.milestones.length} mastered
                    </span>
                  </div>
                  <h3 style={{ margin: 0 }}>{chapter.title}</h3>
                  <p className="field-hint">{chapter.subtitle}</p>
                  <div className="progress-bar" aria-label={`${chapter.title} progress`}>
                    <div className="progress-bar-fill" style={{ width: `${pct}%` }} />
                  </div>
                </div>

                <div className="prog-milestone-list">
                  {chapter.milestones.map((m) => {
                    const isDone = completedSet.has(m.id);
                    const bestScore = state.profile.milestoneBestScores?.[m.id];

                    return (
                      <div key={m.id} className="prog-milestone-row">
                        <div className="prog-milestone-status" aria-hidden="true">
                          {isDone ? (
                            <CheckCircle2 size={17} className="text-good" />
                          ) : (
                            <Circle size={17} className="text-tertiary" />
                          )}
                        </div>

                        <div className="prog-milestone-body">
                          <div className="row-sm row-wrap">
                            <span className="prog-milestone-title">{m.title}</span>
                            {bestScore !== undefined && (
                              <span
                                className={`badge mono ${
                                  bestScore >= m.minScoreToMaster ? 'badge-good' : 'badge-neutral'
                                }`}
                              >
                                Best {Math.round(bestScore)}%
                              </span>
                            )}
                          </div>
                          <p className="prog-milestone-desc">{m.description}</p>
                          <span className="prog-milestone-goal">Goal: {m.goalCriteria}</span>
                        </div>

                        <button
                          type="button"
                          className={`btn btn-sm ${isDone ? 'btn-secondary' : 'btn-primary'}`}
                          data-milestone-id={m.id}
                          onClick={() => handlePracticeMilestone(m)}
                        >
                          Practice
                        </button>
                      </div>
                    );
                  })}
                </div>
              </article>
            );
          })}
        </div>
      </section>

      {/* Progress Analytics: Pitch Accuracy Trend + Vocal Range History + Interval Summary */}
      <section className="grid-2" aria-label="Progress analytics">
        {/* Pitch Accuracy Trend SVG Chart */}
        <article className="studio-card">
          <div className="studio-card-header">
            <div className="stack-sm" style={{ gap: 2 }}>
              <h2 className="studio-card-title">Pitch Accuracy Trend</h2>
              <span className="field-hint">
                {activePoint
                  ? `${activePoint.session.title} · ${Math.round(activePoint.pct)}% (${formatShortDate(activePoint.session.dateIso)})`
                  : 'Last 20 scored practice sessions'}
              </span>
            </div>
            {trendSessions.length > 0 && (
              <span className="badge badge-neutral mono">
                {trendSessions.length} session{trendSessions.length === 1 ? '' : 's'}
              </span>
            )}
          </div>

          {trendSessions.length === 0 ? (
            <div className="empty-state" style={{ padding: '28px 16px' }}>
              <div className="empty-state-icon">
                <TrendingUp size={18} />
              </div>
              <span className="empty-state-title">No Practice Trend Yet</span>
              <p className="empty-state-desc">
                Complete a warmup, ear-training drill, or sing-along take to plot your pitch
                accuracy curve.
              </p>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => setActiveView('ear')}
              >
                Start Ear Training
              </button>
            </div>
          ) : (
            <div className="prog-chart-wrap">
              <svg
                className="prog-chart-svg"
                viewBox={`0 0 ${chartW} ${chartH}`}
                role="img"
                aria-label="Pitch accuracy percentage trend over recent sessions"
              >
                {/* Horizontal percentage gridlines */}
                {[0, 25, 50, 75, 100].map((val) => {
                  const y = padT + ((100 - val) / 100) * innerH;
                  return (
                    <g key={val}>
                      <line
                        x1={padL}
                        y1={y}
                        x2={chartW - padR}
                        y2={y}
                        stroke="var(--border-subtle)"
                        strokeWidth={1}
                      />
                      <text
                        x={padL - 8}
                        y={y + 4}
                        textAnchor="end"
                        fill="var(--text-tertiary)"
                        fontSize={10}
                        fontFamily="var(--font-mono)"
                      >
                        {val}%
                      </text>
                    </g>
                  );
                })}

                {/* Soft area fill under trend line */}
                {areaStr && (
                  <polygon points={areaStr} fill="var(--accent-subtle)" opacity={0.75} />
                )}

                {/* Main accuracy polyline */}
                {chartPoints.length > 1 && (
                  <polyline
                    points={polylineStr}
                    fill="none"
                    stroke="var(--accent)"
                    strokeWidth={2.25}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                )}

                {/* Individual session data points */}
                {chartPoints.map((pt, idx) => {
                  const fill =
                    pt.pct >= 80
                      ? 'var(--pitch-good)'
                      : pt.pct >= 60
                        ? 'var(--pitch-close)'
                        : 'var(--pitch-off)';
                  const isActive = hoveredSessionIdx === idx;
                  return (
                    <g
                      key={pt.session.id}
                      onMouseEnter={() => setHoveredSessionIdx(idx)}
                      onMouseLeave={() => setHoveredSessionIdx(null)}
                      style={{ cursor: 'pointer' }}
                    >
                      <circle
                        cx={pt.x}
                        cy={pt.y}
                        r={isActive ? 6 : 4.2}
                        fill={fill}
                        stroke="var(--bg-surface-1)"
                        strokeWidth={2}
                      >
                        <title>
                          {`${pt.session.title} — ${Math.round(pt.pct)}% (${formatShortDate(pt.session.dateIso)})`}
                        </title>
                      </circle>
                      {(idx === 0 ||
                        idx === chartPoints.length - 1 ||
                        idx === Math.floor(chartPoints.length / 2)) && (
                        <text
                          x={pt.x}
                          y={chartH - 6}
                          textAnchor="middle"
                          fill="var(--text-tertiary)"
                          fontSize={10}
                          fontFamily="var(--font-mono)"
                        >
                          {formatShortDate(pt.session.dateIso)}
                        </text>
                      )}
                    </g>
                  );
                })}
              </svg>
            </div>
          )}
        </article>

        {/* Vocal Range History & Interval Mastery Summary */}
        <div className="stack">
          <article className="studio-card">
            <div className="studio-card-header">
              <div className="stack-sm" style={{ gap: 2 }}>
                <h2 className="studio-card-title">Vocal Range History</h2>
                <span className="field-hint">
                  {state.profile.range
                    ? `${state.profile.range.voiceType} · Comfortable ${formatRangeSpan(
                        state.profile.range.comfortableLowMidi,
                        state.profile.range.comfortableHighMidi,
                      )}`
                    : 'Calibrate your range to track growth over time'}
                </span>
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setActiveView('range')}
              >
                Range Finder
              </button>
            </div>

            {state.profile.rangeHistory.length === 0 ? (
              <p className="field-hint">
                No vocal range calibrations saved yet. Run a quick low-to-high sweep in Range Finder
                to log your baseline.
              </p>
            ) : (
              <div className="prog-range-timeline">
                {state.profile.rangeHistory
                  .slice(-6)
                  .reverse()
                  .map((entry, idx) => {
                    const leftPct =
                      ((clamp(entry.lowMidi, rangeMinBound, rangeMaxBound) - rangeMinBound) /
                        (rangeMaxBound - rangeMinBound)) *
                      100;
                    const rightPct =
                      ((clamp(entry.highMidi, rangeMinBound, rangeMaxBound) - rangeMinBound) /
                        (rangeMaxBound - rangeMinBound)) *
                      100;
                    const widthPct = Math.max(4, rightPct - leftPct);
                    const semitones = Math.max(0, entry.highMidi - entry.lowMidi);

                    return (
                      <div key={`${entry.dateIso}-${idx}`} className="prog-range-row">
                        <span className="mono text-secondary">
                          {formatShortDate(entry.dateIso)}
                        </span>
                        <div
                          className="prog-range-track"
                          title={`${midiToNoteName(entry.lowMidi)} to ${midiToNoteName(entry.highMidi)} (${semitones} semitones)`}
                        >
                          <div
                            className="prog-range-bar"
                            style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                          />
                        </div>
                        <span className="mono text-primary" style={{ textAlign: 'right' }}>
                          {midiToNoteName(entry.lowMidi)}–{midiToNoteName(entry.highMidi)}
                        </span>
                      </div>
                    );
                  })}
              </div>
            )}
          </article>

          <article className="studio-card">
            <div className="studio-card-header">
              <div className="stack-sm" style={{ gap: 2 }}>
                <h2 className="studio-card-title">Interval Mastery Summary</h2>
                <span className="field-hint">
                  {intervalSummary.practicedCount > 0
                    ? `${intervalSummary.practicedCount} intervals tracked · ${intervalSummary.avgAccuracy}% avg accuracy`
                    : 'Practice Ear Training or Sing-Along to populate interval stats'}
                </span>
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() =>
                  setActiveView('ear', {
                    earDrillType: 'interval',
                    focusIntervalKeys: intervalSummary.weakest.map((w) => w.intervalKey),
                  })
                }
              >
                <Headphones size={13} />
                Drill Intervals
              </button>
            </div>

            {intervalSummary.practicedCount > 0 && (
              <div className="prog-interval-summary-grid">
                <div className="stack-sm">
                  <span className="field-label text-good">Strongest</span>
                  {intervalSummary.strongest.map((stat) => (
                    <div key={stat.intervalKey} className="row-between" style={{ fontSize: 12 }}>
                      <span>{stat.label}</span>
                      <span className="badge badge-good mono">{Math.round(stat.accuracyPct)}%</span>
                    </div>
                  ))}
                </div>
                <div className="stack-sm">
                  <span className="field-label text-close">Needs Focus</span>
                  {intervalSummary.weakest.length === 0 ? (
                    <span className="field-hint">Keep practicing intervals!</span>
                  ) : (
                    intervalSummary.weakest.map((stat) => (
                      <div key={stat.intervalKey} className="row-between" style={{ fontSize: 12 }}>
                        <span>{stat.label}</span>
                        <span
                          className={`badge mono ${
                            stat.accuracyPct >= 80
                              ? 'badge-good'
                              : stat.accuracyPct >= 60
                                ? 'badge-close'
                                : 'badge-off'
                          }`}
                        >
                          {Math.round(stat.accuracyPct)}%
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </article>
        </div>
      </section>

      {/* Saved Recordings Library */}
      <section className="stack" aria-label="Saved recordings library">
        <div className="row-between">
          <div>
            <h2>Saved Recordings Library</h2>
            <p className="field-hint">
              Replay recorded vocal takes synchronized against the backing track and pitch trace.
            </p>
          </div>
          <span className="badge badge-neutral mono">
            {state.recordings.length} saved take{state.recordings.length === 1 ? '' : 's'}
          </span>
        </div>

        {state.recordings.length === 0 ? (
          <div className="empty-state">
            <div className="empty-state-icon">
              <Mic2 size={18} />
            </div>
            <span className="empty-state-title">No Saved Recordings Yet</span>
            <p className="empty-state-desc">
              Record a take in Sing-Along Studio, Warmups, or Pitch Studio and save it from the Take
              Review dialog to inspect and replay it here anytime.
            </p>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => setActiveView('singalong')}
            >
              Open Sing-Along Studio
            </button>
          </div>
        ) : (
          <div className="table-list">
            {state.recordings.map((rec) => {
              const score = Math.round(rec.report.overallScore);
              const scoreClass =
                score >= 80 ? 'badge-good' : score >= 60 ? 'badge-close' : 'badge-off';

              return (
                <div key={rec.id} className="table-list-row row-wrap">
                  <div className="stack-sm" style={{ gap: 3, minWidth: 0, flex: '1 1 240px' }}>
                    <div className="row-sm row-wrap">
                      <strong className="truncate">{rec.title}</strong>
                      <span className={`badge mono ${scoreClass}`}>{score}%</span>
                      <span className="badge badge-neutral">{rec.mode}</span>
                    </div>
                    <div className="row-sm field-hint mono">
                      <span className="row-sm" style={{ gap: 4 }}>
                        <Calendar size={11} />
                        {formatShortDate(rec.createdAt)}
                      </span>
                      <span>·</span>
                      <span>{formatTimeMs(rec.durationMs)}</span>
                      <span>·</span>
                      <span>{Math.round(rec.report.pitchAccuracyPct)}% accuracy</span>
                    </div>
                  </div>

                  <div className="row-sm">
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={loadingRecId === rec.id}
                      onClick={() => void handleReviewRecording(rec)}
                    >
                      <Play size={13} />
                      {loadingRecId === rec.id ? 'Loading...' : 'Review & Replay'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-icon"
                      onClick={() => void handleDeleteRecording(rec)}
                      title={`Delete ${rec.title}`}
                      aria-label={`Delete recording ${rec.title}`}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Replay TakeReviewModal */}
      {replayModal && (
        <TakeReviewModal
          isOpen
          title={replayModal.recording.title}
          subtitle={`Recorded ${formatShortDate(replayModal.recording.createdAt)} · ${formatTimeMs(
            replayModal.recording.durationMs,
          )}`}
          report={replayModal.recording.report}
          pitchTrace={replayModal.recording.pitchTrace}
          targetNotes={replayModal.recording.targetNotes}
          referenceContour={replayModal.recording.referenceContour}
          notation={state.settings.notation}
          keyRootMidi={replayModal.keyRootMidi}
          scaleType={replayModal.scaleType}
          difficulty={state.settings.difficulty}
          playbackTimeMs={replayTimeMs}
          isPlayingPlayback={replayPlaying}
          onTogglePlayback={handleToggleReplay}
          onSeekPlayback={handleSeekReplay}
          playbackVocalMix={replayMix}
          onPlaybackVocalMixChange={handleReplayMixChange}
          hasAudioRecording={replayModal.hasVocalAudio || replayModal.hasBackingAudio}
          isSaved
          onClose={handleCloseReplay}
        />
      )}
    </div>
  );
};
