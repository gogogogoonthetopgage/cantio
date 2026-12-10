import React, { useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Headphones,
  Minus,
  Pause,
  Play,
  Plus,
  Repeat,
  RotateCcw,
  Sliders,
  Square,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { DifficultyPreset, PitchNotation } from '../types/models';
import { clamp, formatTimeMs } from './pitchFormat';
import './studio-components.css';

export interface AudioMixerBarProps {
  // Transport
  isPlaying: boolean;
  onTogglePlay: () => void;
  onStop: () => void;
  isRecording?: boolean;
  recordingDurationMs?: number;
  onToggleRecord?: () => void;
  disableRecord?: boolean;
  currentTimeMs?: number;
  totalDurationMs?: number;

  // Tempo / Speed (provide BPM for exercises/MIDI or playbackRate for audio tracks)
  bpm?: number;
  minBpm?: number;
  maxBpm?: number;
  onBpmChange?: (bpm: number) => void;
  playbackRate?: number; // 0.6..1.3
  onPlaybackRateChange?: (rate: number) => void;

  // Key Transposition (-12..+12 semitones)
  transposeSemitones?: number;
  onTransposeChange?: (semitones: number) => void;

  // Optional A-B Loop
  showLoopControls?: boolean;
  loopRangeMs?: [number, number] | null;
  loopPointA?: number | null;
  onSetLoopA?: () => void;
  onSetLoopB?: () => void;
  onClearLoop?: () => void;

  // Optional Vocal Reduction (0..100%) for audio tracks
  vocalReductionPct?: number;
  onVocalReductionChange?: (pct: number) => void;

  // Mixer levels & toggles
  backingLabel?: string;
  backingVolume?: number; // 0..1
  onBackingVolumeChange?: (vol: number) => void;

  guideEnabled?: boolean;
  onToggleGuide?: () => void;
  guideVolume?: number; // 0..1
  onGuideVolumeChange?: (vol: number) => void;

  metronomeEnabled?: boolean;
  onToggleMetronome?: () => void;

  headphoneMonitor?: boolean;
  onToggleHeadphoneMonitor?: () => void;

  // Difficulty & Notation quick selectors
  difficulty?: DifficultyPreset;
  onDifficultyChange?: (difficulty: DifficultyPreset) => void;
  notation?: PitchNotation;
  onNotationChange?: (notation: PitchNotation) => void;

  defaultMixerOpen?: boolean;
  className?: string;
}

const DIFFICULTY_OPTIONS: { value: DifficultyPreset; label: string }[] = [
  { value: 'beginner', label: 'Beginner' },
  { value: 'standard', label: 'Standard' },
  { value: 'strict', label: 'Strict' },
];

const NOTATION_OPTIONS: { value: PitchNotation; label: string }[] = [
  { value: 'note', label: 'C4' },
  { value: 'solfege', label: 'Do-Re-Mi' },
  { value: 'degree', label: '1-2-3' },
];

export const AudioMixerBar: React.FC<AudioMixerBarProps> = ({
  isPlaying,
  onTogglePlay,
  onStop,
  isRecording = false,
  recordingDurationMs = 0,
  onToggleRecord,
  disableRecord = false,
  currentTimeMs,
  totalDurationMs,
  bpm,
  minBpm = 45,
  maxBpm = 180,
  onBpmChange,
  playbackRate,
  onPlaybackRateChange,
  transposeSemitones,
  onTransposeChange,
  showLoopControls = false,
  loopRangeMs = null,
  loopPointA = null,
  onSetLoopA,
  onSetLoopB,
  onClearLoop,
  vocalReductionPct,
  onVocalReductionChange,
  backingLabel = 'Backing',
  backingVolume,
  onBackingVolumeChange,
  guideEnabled,
  onToggleGuide,
  guideVolume,
  onGuideVolumeChange,
  metronomeEnabled,
  onToggleMetronome,
  headphoneMonitor,
  onToggleHeadphoneMonitor,
  difficulty,
  onDifficultyChange,
  notation,
  onNotationChange,
  defaultMixerOpen = true,
  className = '',
}) => {
  const [mixerOpen, setMixerOpen] = useState(defaultMixerOpen);

  const hasSecondaryControls = Boolean(
    onBackingVolumeChange ||
      onToggleGuide ||
      onGuideVolumeChange ||
      onVocalReductionChange ||
      onToggleMetronome ||
      onToggleHeadphoneMonitor ||
      onDifficultyChange ||
      onNotationChange,
  );

  const loopActive = Boolean(loopRangeMs && loopRangeMs[1] > loopRangeMs[0]);
  const hasLoopA = loopPointA !== null || loopActive;

  const formatTranspose = (st: number) => {
    if (st === 0) return '0 st';
    return st > 0 ? `+${st} st` : `${st} st`;
  };

  return (
    <div className={`audio-mixer ${className}`.trim()} role="region" aria-label="Studio transport and mixer">
      {/* Primary Transport & Musical Controls Row */}
      <div className="audio-mixer-primary">
        <div className="mixer-group">
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={onTogglePlay}
            aria-label={isPlaying ? 'Pause playback' : 'Start playback'}
          >
            {isPlaying ? <Pause size={14} /> : <Play size={14} />}
            {isPlaying ? 'Pause' : 'Play'}
          </button>

          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={onStop}
            aria-label="Stop playback"
          >
            <Square size={13} />
            Stop
          </button>

          {onToggleRecord && (
            <button
              type="button"
              className={`btn btn-record btn-sm${isRecording ? ' recording' : ''}`}
              onClick={onToggleRecord}
              disabled={disableRecord}
              aria-pressed={isRecording}
            >
              <span className="mixer-rec-dot" aria-hidden="true" />
              {isRecording ? (
                <span className="mono">{formatTimeMs(recordingDurationMs)}</span>
              ) : (
                'Record Take'
              )}
            </button>
          )}

          {currentTimeMs !== undefined && (
            <span className="badge badge-neutral mono">
              {formatTimeMs(currentTimeMs)}
              {totalDurationMs !== undefined && totalDurationMs > 0
                ? ` / ${formatTimeMs(totalDurationMs)}`
                : ''}
            </span>
          )}
        </div>

        <div className="mixer-group">
          {/* BPM Stepper */}
          {bpm !== undefined && onBpmChange && (
            <div className="mixer-stepper" aria-label="Tempo in BPM">
              <span className="mixer-stepper-label">BPM</span>
              <button
                type="button"
                className="mixer-stepper-btn"
                onClick={() => onBpmChange(clamp(bpm - 4, minBpm, maxBpm))}
                disabled={bpm <= minBpm}
                aria-label="Decrease tempo"
              >
                <Minus size={12} />
              </button>
              <span className="mixer-stepper-value">{Math.round(bpm)}</span>
              <button
                type="button"
                className="mixer-stepper-btn"
                onClick={() => onBpmChange(clamp(bpm + 4, minBpm, maxBpm))}
                disabled={bpm >= maxBpm}
                aria-label="Increase tempo"
              >
                <Plus size={12} />
              </button>
            </div>
          )}

          {/* Speed Control (0.6x–1.3x) */}
          {playbackRate !== undefined && onPlaybackRateChange && (
            <div className="mixer-stepper" aria-label="Playback speed">
              <span className="mixer-stepper-label">Speed</span>
              <button
                type="button"
                className="mixer-stepper-btn"
                onClick={() =>
                  onPlaybackRateChange(
                    Math.round(clamp(playbackRate - 0.05, 0.6, 1.3) * 100) / 100,
                  )
                }
                disabled={playbackRate <= 0.6}
                aria-label="Slow down playback"
              >
                <Minus size={12} />
              </button>
              <span className="mixer-stepper-value">{playbackRate.toFixed(2)}×</span>
              <button
                type="button"
                className="mixer-stepper-btn"
                onClick={() =>
                  onPlaybackRateChange(
                    Math.round(clamp(playbackRate + 0.05, 0.6, 1.3) * 100) / 100,
                  )
                }
                disabled={playbackRate >= 1.3}
                aria-label="Speed up playback"
              >
                <Plus size={12} />
              </button>
            </div>
          )}

          {/* Key Transposition (-12..+12 st) */}
          {transposeSemitones !== undefined && onTransposeChange && (
            <div className="mixer-stepper" aria-label="Key transposition">
              <span className="mixer-stepper-label">Key</span>
              <button
                type="button"
                className="mixer-stepper-btn"
                onClick={() => onTransposeChange(clamp(transposeSemitones - 1, -12, 12))}
                disabled={transposeSemitones <= -12}
                aria-label="Transpose down one semitone"
              >
                <Minus size={12} />
              </button>
              <span className="mixer-stepper-value">{formatTranspose(transposeSemitones)}</span>
              <button
                type="button"
                className="mixer-stepper-btn"
                onClick={() => onTransposeChange(clamp(transposeSemitones + 1, -12, 12))}
                disabled={transposeSemitones >= 12}
                aria-label="Transpose up one semitone"
              >
                <Plus size={12} />
              </button>
              {transposeSemitones !== 0 && (
                <button
                  type="button"
                  className="mixer-stepper-btn"
                  onClick={() => onTransposeChange(0)}
                  title="Reset key transposition"
                  aria-label="Reset transposition to zero"
                >
                  <RotateCcw size={12} />
                </button>
              )}
            </div>
          )}

          {/* Optional A-B Loop Controls */}
          {showLoopControls && (onSetLoopA || onSetLoopB) && (
            <div className="mixer-group" style={{ gap: 4 }}>
              <button
                type="button"
                className={`pill-tag${hasLoopA ? ' active' : ''}`}
                onClick={onSetLoopA}
                disabled={!onSetLoopA}
                title="Set loop start point A"
              >
                <Repeat size={12} />
                {loopRangeMs
                  ? `A ${formatTimeMs(loopRangeMs[0])}`
                  : loopPointA !== null
                    ? `A ${formatTimeMs(loopPointA)}`
                    : 'Set A'}
              </button>
              <button
                type="button"
                className={`pill-tag${loopActive ? ' active' : ''}`}
                onClick={onSetLoopB}
                disabled={!onSetLoopB}
                title="Set loop end point B"
              >
                {loopRangeMs ? `B ${formatTimeMs(loopRangeMs[1])}` : 'Set B'}
              </button>
              {(loopActive || loopPointA !== null) && onClearLoop && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={onClearLoop}
                  title="Clear A-B loop"
                >
                  Clear
                </button>
              )}
            </div>
          )}

          {hasSecondaryControls && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setMixerOpen((v) => !v)}
              aria-expanded={mixerOpen}
            >
              <Sliders size={13} />
              Mixer
              {mixerOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
            </button>
          )}
        </div>
      </div>

      {/* Expandable Mixer, Guide, Monitoring, Difficulty & Notation Strip */}
      {hasSecondaryControls && mixerOpen && (
        <div className="audio-mixer-secondary">
          <div className="mixer-group">
            {backingVolume !== undefined && onBackingVolumeChange && (
              <div className="mixer-slider-field">
                <Volume2 size={13} className="text-secondary" />
                <label htmlFor="mixer-backing-vol">{backingLabel}</label>
                <input
                  id="mixer-backing-vol"
                  type="range"
                  className="studio-slider"
                  min={0}
                  max={100}
                  value={Math.round(clamp(backingVolume, 0, 1) * 100)}
                  onChange={(e) => onBackingVolumeChange(Number(e.target.value) / 100)}
                />
                <span className="mixer-slider-pct">
                  {Math.round(clamp(backingVolume, 0, 1) * 100)}%
                </span>
              </div>
            )}

            {(onToggleGuide || (guideVolume !== undefined && onGuideVolumeChange)) && (
              <div className="mixer-group" style={{ gap: 6 }}>
                {onToggleGuide && (
                  <button
                    type="button"
                    className={`pill-tag${guideEnabled ? ' active' : ''}`}
                    onClick={onToggleGuide}
                    aria-pressed={Boolean(guideEnabled)}
                  >
                    {guideEnabled ? <Volume2 size={12} /> : <VolumeX size={12} />}
                    Guide
                  </button>
                )}
                {guideVolume !== undefined && onGuideVolumeChange && (
                  <div className="mixer-slider-field" style={{ minWidth: 120 }}>
                    <input
                      aria-label="Vocal guide volume"
                      type="range"
                      className="studio-slider"
                      min={0}
                      max={100}
                      disabled={guideEnabled === false}
                      value={Math.round(clamp(guideVolume, 0, 1) * 100)}
                      onChange={(e) => onGuideVolumeChange(Number(e.target.value) / 100)}
                    />
                    <span className="mixer-slider-pct">
                      {Math.round(clamp(guideVolume, 0, 1) * 100)}%
                    </span>
                  </div>
                )}
              </div>
            )}

            {vocalReductionPct !== undefined && onVocalReductionChange && (
              <div className="mixer-slider-field" style={{ minWidth: 185 }}>
                <label htmlFor="mixer-vocal-reduction">Vocal Cut</label>
                <input
                  id="mixer-vocal-reduction"
                  type="range"
                  className="studio-slider"
                  min={0}
                  max={100}
                  value={Math.round(clamp(vocalReductionPct, 0, 100))}
                  onChange={(e) => onVocalReductionChange(Number(e.target.value))}
                />
                <span className="mixer-slider-pct">
                  {Math.round(clamp(vocalReductionPct, 0, 100))}%
                </span>
              </div>
            )}
          </div>

          <div className="mixer-group">
            {onToggleMetronome && (
              <button
                type="button"
                className={`pill-tag${metronomeEnabled ? ' active' : ''}`}
                onClick={onToggleMetronome}
                aria-pressed={Boolean(metronomeEnabled)}
              >
                Metronome
              </button>
            )}

            {onToggleHeadphoneMonitor && (
              <button
                type="button"
                className={`pill-tag${headphoneMonitor ? ' active' : ''}`}
                onClick={onToggleHeadphoneMonitor}
                aria-pressed={Boolean(headphoneMonitor)}
                title="Direct low-latency headphone monitor (use headphones to avoid feedback)"
              >
                <Headphones size={12} />
                Monitor
              </button>
            )}

            {difficulty && onDifficultyChange && (
              <div className="segmented-control" role="group" aria-label="Pitch tolerance preset">
                {DIFFICULTY_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    className={`segmented-option${difficulty === opt.value ? ' active' : ''}`}
                    onClick={() => onDifficultyChange(opt.value)}
                    aria-pressed={difficulty === opt.value}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}

            {notation && onNotationChange && (
              <div className="segmented-control" role="group" aria-label="Pitch notation">
                {NOTATION_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    className={`segmented-option${notation === opt.value ? ' active' : ''}`}
                    onClick={() => onNotationChange(opt.value)}
                    aria-pressed={notation === opt.value}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
