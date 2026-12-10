/**
 * Cantio — Single-source-of-truth TypeScript domain contracts.
 * Shared across DSP audio engine, music theory/scoring core, storage layer,
 * Electron IPC shell, and React studio UI.
 *
 * NOTE: Keep this module free of DOM-only globals so it compiles under both
 * renderer (tsconfig.json) and Electron Node/CommonJS (tsconfig.electron.json).
 */

export const CURRENT_SCHEMA_VERSION = 1;

// ---------------------------------------------------------------------------
// Core UI, Notation & Preference Unions
// ---------------------------------------------------------------------------

export type PitchNotation = 'note' | 'solfege' | 'degree';

export type DifficultyPreset = 'beginner' | 'standard' | 'strict';

export type ThemeMode = 'system' | 'dark' | 'light';

export type ResolvedTheme = 'dark' | 'light';

export type AppView =
  | 'home'
  | 'range'
  | 'studio'
  | 'warmups'
  | 'ear'
  | 'singalong'
  | 'progress'
  | 'settings';

export type SkillLevel = 'beginner' | 'intermediate' | 'advanced';

export type PracticeMode =
  | 'range'
  | 'studio'
  | 'warmup'
  | 'scale'
  | 'breath'
  | 'ear'
  | 'singalong'
  | 'workout';

// ---------------------------------------------------------------------------
// Real-Time Audio Input & Pitch DSP
// ---------------------------------------------------------------------------

export interface PitchSample {
  /** Monotonic elapsed timestamp in milliseconds relative to session or stream start. */
  timeMs: number;
  /** Fundamental frequency in Hz, or null if unvoiced / below noise gate. */
  hz: number | null;
  /** Fractional MIDI note number (e.g. 60.15 = C4 +15 cents), or null when unvoiced. */
  midi: number | null;
  /** Signed cents deviation from nearest semitone (-50..+50), or null when unvoiced. */
  cents: number | null;
  /** Pitch clarity / periodicity confidence in [0, 1] derived from YIN CMNDF. */
  clarity: number;
  /** Linear RMS signal amplitude in [0, 1]. */
  rms: number;
  /** Detected vibrato rate in Hz (typically 4.5–8.0 Hz) when steady oscillation is present. */
  vibratoHz?: number | null;
  /** Detected peak-to-peak vibrato extent in cents when steady oscillation is present. */
  vibratoCents?: number | null;
  /** Vibrato-centered fractional MIDI note used for fair intonation scoring. */
  centerMidi?: number | null;
}

export interface MicDevice {
  deviceId: string;
  label: string;
  groupId?: string;
  isDefault?: boolean;
}

export interface MicLevelState {
  rms: number;
  dbfs: number;
  peakDbfs: number;
  clipping: boolean;
  aboveGate: boolean;
}

export interface SimulatedVoiceConfig {
  enabled: boolean;
  /** Target MIDI note to synthesize; null outputs silence. */
  targetMidi: number | null;
  /** Intentional pitch offset or error spread in cents (e.g. 0, -15, +20). */
  accuracyCents: number;
  /** Enables natural vocal vibrato modulation. */
  vibratoEnabled: boolean;
  /** Vibrato oscillation frequency in Hz (defaults to 5.5 Hz). */
  vibratoRateHz?: number;
  /** Vibrato half-amplitude depth in cents (defaults to 32 cents). */
  vibratoDepthCents?: number;
  /** Linear output gain in [0, 1]. */
  volume?: number;
  /** Optional steady sharp/flat bias in cents. */
  driftCents?: number;
}

// ---------------------------------------------------------------------------
// Vocal Range & Classification
// ---------------------------------------------------------------------------

export type VoiceType =
  | 'Bass'
  | 'Baritone'
  | 'Tenor'
  | 'Alto'
  | 'Mezzo-Soprano'
  | 'Soprano';

export interface VocalRange {
  lowMidi: number;
  highMidi: number;
  comfortableLowMidi: number;
  comfortableHighMidi: number;
  voiceType: VoiceType;
  calibratedAt: string;
}

export interface RangeHistoryEntry {
  dateIso: string;
  lowMidi: number;
  highMidi: number;
}

// ---------------------------------------------------------------------------
// Notes, Lyrics, MIDI & Songs
// ---------------------------------------------------------------------------

export interface NoteEvent {
  midi: number;
  startMs: number;
  durationMs: number;
  lyric?: string;
  /** Normalized note velocity in [0, 1]. */
  velocity?: number;
}

export interface LrcLine {
  timeMs: number;
  text: string;
}

export interface ReferencePitchPoint {
  timeMs: number;
  midi: number;
  hz?: number;
  clarity?: number;
}

export interface MidiTrackInfo {
  index: number;
  name: string;
  noteCount: number;
  minMidi: number;
  maxMidi: number;
  isPercussion: boolean;
  channel?: number;
  recommendedVocal?: boolean;
}

export interface ParsedMidi {
  name: string;
  format: number;
  ticksPerQuarter: number;
  bpm: number;
  durationMs: number;
  tracks: MidiTrackInfo[];
  trackNotes: Record<number, NoteEvent[]>;
  lyrics: LrcLine[];
  recommendedVocalTrackIndex: number;
}

export type SongSource = 'builtin' | 'midi' | 'audio';

export type ScaleType =
  | 'major'
  | 'minor'
  | 'dorian'
  | 'pentatonic'
  | 'chromatic';

export interface SongDefinition {
  id: string;
  title: string;
  artistOrOrigin: string;
  source: SongSource;
  difficulty: SkillLevel;
  bpm: number;
  /** Pitch class 0..11 (0 = C, 1 = C#, ..., 11 = B) or tonic MIDI note. */
  keyRootMidi: number;
  scaleType: ScaleType;
  melody: NoteEvent[];
  accompaniment?: NoteEvent[];
  lyrics: LrcLine[];
  audioFileId?: string;
  referenceContour?: ReferencePitchPoint[];
  durationMs: number;
  description?: string;
  createdAt?: string;
  midiTrackIndex?: number;
}

// ---------------------------------------------------------------------------
// Vocal Exercises & Ear Training
// ---------------------------------------------------------------------------

export type ExerciseCategory = 'breath' | 'warmup' | 'scale' | 'agility';

export interface BreathPattern {
  inhaleSec: number;
  holdSec: number;
  exhaleSec: number;
  restSec?: number;
  cycles: number;
  cueText?: string;
}

export interface ExerciseDefinition {
  id: string;
  title: string;
  subtitle: string;
  category: ExerciseCategory;
  difficulty: SkillLevel;
  defaultBpm: number;
  description: string;
  coachingFocus: string;
  breathPattern?: BreathPattern;
  baseRootMidi: number;
  scaleType?: ScaleType;
  pattern: NoteEvent[] | ((rootMidi: number, bpm: number) => NoteEvent[]);
  isBreathOnly?: boolean;
}

export type EarDrillType = 'pitch' | 'interval' | 'phrase';

export interface EarQuestion {
  id: string;
  type: EarDrillType;
  prompt: string;
  referenceNotes: NoteEvent[];
  targetNotes: NoteEvent[];
  intervalSemitones?: number;
  intervalKey?: string;
  intervalLabel?: string;
  rootMidi: number;
  bpm: number;
}

// ---------------------------------------------------------------------------
// Scoring, Diagnostics & Coaching
// ---------------------------------------------------------------------------

export interface ToleranceConfig {
  preset: DifficultyPreset;
  inTuneCents: number;
  closeCents: number;
  minVoicedRatio?: number;
  label: string;
}

export type NoteAccuracyStatus = 'in-tune' | 'close' | 'off-pitch' | 'missed';

export interface NoteScore {
  noteIndex: number;
  targetMidi: number;
  startMs: number;
  durationMs: number;
  lyric?: string;
  accuracyPct: number;
  meanCentsError: number;
  stabilityCents: number;
  voicedRatio: number;
  status: NoteAccuracyStatus;
  scoopCents?: number;
  driftCents?: number;
}

export interface IntervalStat {
  intervalKey: string;
  semitones: number;
  label: string;
  attempts: number;
  hits: number;
  accuracyPct: number;
  avgCentsError: number;
  lastPracticedAt?: string;
}

export interface IntervalEvaluation {
  intervalKey: string;
  semitones: number;
  label: string;
  accurate: boolean;
  centsError: number;
}

export type CoachingTipSeverity = 'positive' | 'info' | 'focus';

export type CoachingTipCategory =
  | 'intonation'
  | 'stability'
  | 'breath'
  | 'attack'
  | 'vibrato'
  | 'range'
  | 'rhythm';

export interface CoachingTip {
  id: string;
  severity: CoachingTipSeverity;
  category: CoachingTipCategory;
  title: string;
  message: string;
}

export interface TakeReport {
  overallScore: number;
  pitchAccuracyPct: number;
  stabilityPct: number;
  meanBiasCents: number;
  vibratoDetected: boolean;
  vibratoRateHz: number | null;
  vibratoExtentCents?: number | null;
  noteScores: NoteScore[];
  intervalResults: IntervalEvaluation[];
  tips: CoachingTip[];
  durationMs: number;
}

// ---------------------------------------------------------------------------
// Practice Sessions & Saved Recordings
// ---------------------------------------------------------------------------

export interface PracticeSession {
  id: string;
  dateIso: string;
  mode: PracticeMode;
  title: string;
  durationSec: number;
  score: number;
  pitchAccuracyPct: number;
  meanBiasCents: number;
  rangeMinMidi?: number;
  rangeMaxMidi?: number;
  recordingId?: string;
  songId?: string;
  exerciseId?: string;
}

export interface SavedRecording {
  id: string;
  title: string;
  createdAt: string;
  mode: PracticeMode;
  durationMs: number;
  mimeType: string;
  pitchTrace: PitchSample[];
  targetNotes?: NoteEvent[];
  referenceContour?: ReferencePitchPoint[];
  report: TakeReport;
  songId?: string;
  audioBlobKey: string;
  backingAudioFileId?: string;
  bpm?: number;
  transposeSemitones?: number;
}

// ---------------------------------------------------------------------------
// Adaptive Daily Workout & 4-Chapter Skill Path
// ---------------------------------------------------------------------------

export interface DailyWorkoutStage {
  id: string;
  stageType: 'warmup' | 'drill' | 'song';
  title: string;
  subtitle: string;
  estimatedMinutes: number;
  targetView: AppView;
  exerciseId?: string;
  earDrillType?: EarDrillType;
  focusIntervalKeys?: string[];
  songId?: string;
  completed: boolean;
  rationale: string;
}

export interface DailyWorkout {
  id: string;
  dateKey: string;
  title: string;
  summary: string;
  totalMinutes: number;
  stages: DailyWorkoutStage[];
  recommendedTransposeSemitones: number;
}

export interface SkillMilestone {
  id: string;
  chapterId: string;
  order: number;
  title: string;
  description: string;
  targetView: AppView;
  exerciseId?: string;
  songId?: string;
  earDrillType?: EarDrillType;
  goalCriteria: string;
  minScoreToMaster: number;
}

export interface SkillChapter {
  id: string;
  order: number;
  title: string;
  subtitle: string;
  level: SkillLevel;
  milestones: SkillMilestone[];
}

// ---------------------------------------------------------------------------
// Settings, Profile & Persistence Snapshots
// ---------------------------------------------------------------------------

export interface AudioSettings {
  deviceId: string;
  noiseGateDb: number;
  rawVoiceMode: boolean;
  speakerEchoCancel: boolean;
  headphoneMonitor: boolean;
  monitorVolume: number;
  simulatedVoiceMode: boolean;
  simulatedAccuracyCents: number;
  simulatedVibrato: boolean;
}

export interface AppSettings {
  theme: ThemeMode;
  notation: PitchNotation;
  difficulty: DifficultyPreset;
  showInKeyShading: boolean;
  pianoVolume: number;
  guideVolume: number;
  backingVolume: number;
  metronomeEnabled: boolean;
  countInBeats: number;
  audio: AudioSettings;
}

export interface UserProfile {
  displayName: string;
  range: VocalRange | null;
  streakDays: number;
  lastPracticeDate: string | null;
  totalPracticeMinutes: number;
  intervalStats: Record<string, IntervalStat>;
  completedMilestones: string[];
  milestoneBestScores?: Record<string, number>;
  rangeHistory: RangeHistoryEntry[];
}

export interface CantioStateSnapshot {
  schemaVersion: number;
  profile: UserProfile;
  settings: AppSettings;
  sessions: PracticeSession[];
  recordings: SavedRecording[];
  customSongs: SongDefinition[];
  dailyWorkoutCompletion?: Record<string, string[]>;
  updatedAt: string;
}

export interface CantioBackupData {
  app: 'Cantio';
  schemaVersion: number;
  exportedAt: string;
  state: CantioStateSnapshot;
}

// ---------------------------------------------------------------------------
// Canonical Defaults
// ---------------------------------------------------------------------------

export const DEFAULT_AUDIO_SETTINGS: AudioSettings = {
  deviceId: 'default',
  noiseGateDb: -45,
  rawVoiceMode: true,
  speakerEchoCancel: false,
  headphoneMonitor: false,
  monitorVolume: 0.35,
  simulatedVoiceMode: false,
  simulatedAccuracyCents: 4,
  simulatedVibrato: false,
};

export const DEFAULT_APP_SETTINGS: AppSettings = {
  theme: 'dark',
  notation: 'note',
  difficulty: 'beginner',
  showInKeyShading: true,
  pianoVolume: 0.72,
  guideVolume: 0.55,
  backingVolume: 0.65,
  metronomeEnabled: false,
  countInBeats: 4,
  audio: { ...DEFAULT_AUDIO_SETTINGS },
};

export const DEFAULT_USER_PROFILE: UserProfile = {
  displayName: 'Vocalist',
  range: null,
  streakDays: 0,
  lastPracticeDate: null,
  totalPracticeMinutes: 0,
  intervalStats: {},
  completedMilestones: [],
  milestoneBestScores: {},
  rangeHistory: [],
};

export function createDefaultStateSnapshot(nowIso = new Date().toISOString()): CantioStateSnapshot {
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    profile: {
      ...DEFAULT_USER_PROFILE,
      intervalStats: {},
      completedMilestones: [],
      milestoneBestScores: {},
      rangeHistory: [],
    },
    settings: {
      ...DEFAULT_APP_SETTINGS,
      audio: { ...DEFAULT_AUDIO_SETTINGS },
    },
    sessions: [],
    recordings: [],
    customSongs: [],
    dailyWorkoutCompletion: {},
    updatedAt: nowIso,
  };
}

// Re-export Electron IPC contract types for unified imports
export type {
  CantioElectronAPI,
  FileDialogBinaryResult,
  FileDialogTextResult,
  MicPermissionStatus,
  PlatformInfo,
  TransportShortcutAction,
} from './ipc';
