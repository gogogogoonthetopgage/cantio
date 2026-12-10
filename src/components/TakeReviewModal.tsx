import React, { useEffect } from 'react';
import {
  Bookmark,
  BookmarkCheck,
  CheckCircle2,
  Info,
  Pause,
  Play,
  RotateCcw,
  Target,
  Waves,
  X,
} from 'lucide-react';
import type {
  CoachingTip,
  DifficultyPreset,
  NoteEvent,
  PitchNotation,
  PitchSample,
  ReferencePitchPoint,
  ScaleType,
  TakeReport,
} from '../types/models';
import { PitchHighwayCanvas } from './PitchHighwayCanvas';
import { clamp, formatBiasSummary, formatTimeMs } from './pitchFormat';
import './studio-components.css';

export interface TakeReviewModalProps {
  isOpen: boolean;
  title: string;
  subtitle?: string;
  report: TakeReport;
  pitchTrace: PitchSample[];
  targetNotes?: NoteEvent[];
  referenceContour?: ReferencePitchPoint[];
  notation?: PitchNotation;
  keyRootMidi?: number;
  scaleType?: ScaleType;
  difficulty?: DifficultyPreset;
  playbackTimeMs: number;
  isPlayingPlayback: boolean;
  onTogglePlayback: () => void;
  onSeekPlayback: (timeMs: number) => void;
  playbackVocalMix?: number; // 0..1 (0 = Backing, 1 = Vocal)
  onPlaybackVocalMixChange?: (mix: number) => void;
  hasAudioRecording?: boolean;
  onSaveTake?: () => void;
  isSaved?: boolean;
  onRetry?: () => void;
  onClose: () => void;
}

function getScoreStrokeColor(score: number): string {
  if (score >= 80) return 'var(--pitch-good)';
  if (score >= 60) return 'var(--pitch-close)';
  return 'var(--pitch-off)';
}

function getTipVisuals(tip: CoachingTip): {
  calloutClass: string;
  iconColor: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
} {
  switch (tip.severity) {
    case 'positive':
      return {
        calloutClass: 'callout-good',
        iconColor: 'text-good',
        icon: CheckCircle2,
      };
    case 'focus':
      return {
        calloutClass: 'callout-warn',
        iconColor: 'text-close',
        icon: Target,
      };
    case 'info':
    default:
      return {
        calloutClass: 'callout-info',
        iconColor: 'text-accent',
        icon: Info,
      };
  }
}

export const TakeReviewModal: React.FC<TakeReviewModalProps> = ({
  isOpen,
  title,
  subtitle,
  report,
  pitchTrace,
  targetNotes,
  referenceContour,
  notation = 'note',
  keyRootMidi = 0,
  scaleType = 'major',
  difficulty = 'standard',
  playbackTimeMs,
  isPlayingPlayback,
  onTogglePlayback,
  onSeekPlayback,
  playbackVocalMix = 0.7,
  onPlaybackVocalMixChange,
  hasAudioRecording = false,
  onSaveTake,
  isSaved = false,
  onRetry,
  onClose,
}) => {
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const score = Math.round(clamp(report.overallScore, 0, 100));
  const accuracyPct = Math.round(clamp(report.pitchAccuracyPct, 0, 100));
  const stabilityPct = Math.round(clamp(report.stabilityPct, 0, 100));
  const biasText = formatBiasSummary(report.meanBiasCents);

  const vibratoSummary =
    report.vibratoDetected && report.vibratoRateHz
      ? `${report.vibratoRateHz.toFixed(1)} Hz${
          report.vibratoExtentCents ? ` · ±${Math.round(report.vibratoExtentCents / 2)}¢` : ''
        }`
      : 'Straight tone';

  const totalDurationMs = Math.max(
    report.durationMs || 0,
    pitchTrace.length > 0 ? pitchTrace[pitchTrace.length - 1].timeMs : 0,
    1000,
  );

  // Score ring SVG geometry
  const ringSize = 116;
  const ringRadius = 48;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset = ringCircumference * (1 - score / 100);

  const inTuneNotesCount = report.noteScores.filter((n) => n.status === 'in-tune').length;
  const totalNotesCount = report.noteScores.length;

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="take-review-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-sheet take-review-sheet">
        <header className="modal-header">
          <div className="stack-sm" style={{ gap: 2 }}>
            <h2 id="take-review-title" style={{ margin: 0 }}>
              {title}
            </h2>
            <span className="field-hint">
              {subtitle ?? `Take summary · ${formatTimeMs(totalDurationMs)}`}
              {totalNotesCount > 0 ? ` · ${inTuneNotesCount}/${totalNotesCount} notes in tune` : ''}
            </span>
          </div>

          <button
            type="button"
            className="btn btn-ghost btn-icon"
            onClick={onClose}
            aria-label="Close take review"
          >
            <X size={16} />
          </button>
        </header>

        <div className="modal-body">
          {/* Score Ring + Key Metrics */}
          <div className="take-review-hero">
            <div className="score-ring-wrap" aria-label={`Overall score ${score} out of 100`}>
              <svg width={ringSize} height={ringSize} viewBox={`0 0 ${ringSize} ${ringSize}`} aria-hidden="true">
                <circle
                  cx={ringSize / 2}
                  cy={ringSize / 2}
                  r={ringRadius}
                  fill="none"
                  stroke="var(--bg-surface-3)"
                  strokeWidth={8}
                />
                <circle
                  cx={ringSize / 2}
                  cy={ringSize / 2}
                  r={ringRadius}
                  fill="none"
                  stroke={getScoreStrokeColor(score)}
                  strokeWidth={8}
                  strokeLinecap="round"
                  strokeDasharray={ringCircumference}
                  strokeDashoffset={ringOffset}
                  transform={`rotate(-90 ${ringSize / 2} ${ringSize / 2})`}
                />
              </svg>
              <div className="score-ring-center">
                <span className="score-ring-value">{score}</span>
                <span className="score-ring-caption">Score</span>
              </div>
            </div>

            <div className="take-review-metrics">
              <div className="take-metric-box">
                <span className="take-metric-label">Pitch Accuracy</span>
                <span
                  className={`take-metric-value ${
                    accuracyPct >= 80 ? 'text-good' : accuracyPct >= 60 ? 'text-close' : 'text-off'
                  }`}
                >
                  {accuracyPct}%
                </span>
                <span className="take-metric-sub">Time within target zone</span>
              </div>

              <div className="take-metric-box">
                <span className="take-metric-label">Pitch Stability</span>
                <span className="take-metric-value">{stabilityPct}%</span>
                <span className="take-metric-sub">Sustained steadiness</span>
              </div>

              <div className="take-metric-box">
                <span className="take-metric-label">Mean Bias</span>
                <span className="take-metric-value">{biasText}</span>
                <span className="take-metric-sub">Average intonation center</span>
              </div>

              <div className="take-metric-box">
                <span className="take-metric-label">Vibrato</span>
                <span className="take-metric-value row-sm" style={{ gap: 5 }}>
                  <Waves size={14} className="text-accent" />
                  <span>{vibratoSummary}</span>
                </span>
                <span className="take-metric-sub">
                  {report.vibratoDetected ? 'Centered for fair scoring' : 'No steady vibrato detected'}
                </span>
              </div>
            </div>
          </div>

          {/* Synced Playback Review Section */}
          <div className="take-playback-section">
            <div className="row-between">
              <h3 style={{ margin: 0 }}>Synced Pitch Review</h3>
              <span className="field-hint">
                Click or drag anywhere along the take to inspect and replay
              </span>
            </div>

            <PitchHighwayCanvas
              pitchTrace={pitchTrace}
              currentTimeMs={playbackTimeMs}
              targetNotes={targetNotes}
              referenceContour={referenceContour}
              mode="review"
              totalDurationMs={totalDurationMs}
              notation={notation}
              keyRootMidi={keyRootMidi}
              scaleType={scaleType}
              difficulty={difficulty}
              onSeek={onSeekPlayback}
              height={220}
            />

            <div className="take-playback-bar">
              <div className="row-sm">
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={onTogglePlayback}
                >
                  {isPlayingPlayback ? <Pause size={14} /> : <Play size={14} />}
                  {isPlayingPlayback ? 'Pause Review' : 'Play Take'}
                </button>
                <span className="badge badge-neutral mono">
                  {formatTimeMs(playbackTimeMs)} / {formatTimeMs(totalDurationMs)}
                </span>
              </div>

              {hasAudioRecording && onPlaybackVocalMixChange && (
                <div className="take-mix-control">
                  <span className="take-mix-label">Backing</span>
                  <input
                    aria-label="Vocal versus backing playback mix"
                    type="range"
                    className="studio-slider"
                    min={0}
                    max={100}
                    value={Math.round(clamp(playbackVocalMix, 0, 1) * 100)}
                    onChange={(e) => onPlaybackVocalMixChange(Number(e.target.value) / 100)}
                  />
                  <span className="take-mix-label">Vocal</span>
                  <span className="mixer-slider-pct">
                    {Math.round(clamp(playbackVocalMix, 0, 1) * 100)}%
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* Actionable Coaching Tips */}
          {report.tips.length > 0 && (
            <div className="stack-sm">
              <h3 style={{ margin: 0 }}>Vocal Coach Notes</h3>
              <div className="take-tips-list">
                {report.tips.map((tip) => {
                  const visuals = getTipVisuals(tip);
                  const TipIcon = visuals.icon;
                  return (
                    <div key={tip.id} className={`callout ${visuals.calloutClass}`}>
                      <TipIcon size={16} className={`take-tip-icon ${visuals.iconColor}`} />
                      <div className="take-tip-body">
                        <span className="take-tip-title">{tip.title}</span>
                        <span className="take-tip-msg">{tip.message}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        <footer className="modal-footer">
          {onSaveTake && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={onSaveTake}
              disabled={isSaved}
            >
              {isSaved ? <BookmarkCheck size={15} className="text-good" /> : <Bookmark size={15} />}
              {isSaved ? 'Saved to Library' : 'Save Take to Library'}
            </button>
          )}

          {onRetry && (
            <button type="button" className="btn btn-secondary" onClick={onRetry}>
              <RotateCcw size={14} />
              Retry
            </button>
          )}

          <button type="button" className="btn btn-primary" onClick={onClose}>
            Done
          </button>
        </footer>
      </div>
    </div>
  );
};
