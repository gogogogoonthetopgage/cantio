/**
 * Cantio — Barrel exports for Studio Visualization & Reusable UI Components.
 */

export {
  centsToStatus,
  clamp,
  formatBiasSummary,
  formatMidiLabel,
  formatRangeSpan,
  formatSignedCents,
  formatTimeMs,
  formatTimePreciseMs,
  getPitchDirectionHint,
  getToleranceCents,
  isBlackKey,
  isScaleTone,
  isTonicTone,
  midiToFrequency,
  midiToNoteShort,
  midiToPitchClass,
  mod12,
  type PitchStatus,
  type ToleranceBand,
} from './pitchFormat';

export { Sidebar, type AudioInputStatus, type SidebarProps } from './Sidebar';
export {
  PitchHighwayCanvas,
  type PitchHighwayCanvasProps,
  type PitchHighwayMode,
} from './PitchHighwayCanvas';
export { TunerGauge, type TunerGaugeProps } from './TunerGauge';
export { PianoKeyboard, type PianoKeyboardProps } from './PianoKeyboard';
export { KaraokeLyrics, type KaraokeLyricsProps } from './KaraokeLyrics';
export { TakeReviewModal, type TakeReviewModalProps } from './TakeReviewModal';
export { AudioMixerBar, type AudioMixerBarProps } from './AudioMixerBar';
export { LevelMeter, type LevelMeterProps } from './LevelMeter';
export { BreathPacer, type BreathPacerProps, type BreathPhase } from './BreathPacer';
