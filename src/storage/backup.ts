import {
  CURRENT_SCHEMA_VERSION,
  DEFAULT_APP_SETTINGS,
  DEFAULT_AUDIO_SETTINGS,
  DEFAULT_USER_PROFILE,
  createDefaultStateSnapshot,
  type AppSettings,
  type AudioSettings,
  type CantioBackupData,
  type CantioStateSnapshot,
  type DifficultyPreset,
  type IntervalStat,
  type PitchNotation,
  type PracticeSession,
  type RangeHistoryEntry,
  type SavedRecording,
  type SongDefinition,
  type ThemeMode,
  type UserProfile,
  type VocalRange,
  type VoiceType,
} from '../types/models';

const VALID_THEMES = new Set<ThemeMode>(['system', 'dark', 'light']);
const VALID_NOTATIONS = new Set<PitchNotation>(['note', 'solfege', 'degree']);
const VALID_DIFFICULTIES = new Set<DifficultyPreset>(['beginner', 'standard', 'strict']);
const VALID_VOICE_TYPES = new Set<VoiceType>([
  'Bass',
  'Baritone',
  'Tenor',
  'Alto',
  'Mezzo-Soprano',
  'Soprano',
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function finiteNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function nonEmptyString(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim().length > 0 ? value : fallback;
}

function normalizeAudioSettings(raw: unknown): AudioSettings {
  if (!isPlainObject(raw)) {
    return { ...DEFAULT_AUDIO_SETTINGS };
  }
  return {
    deviceId: typeof raw.deviceId === 'string' ? raw.deviceId : DEFAULT_AUDIO_SETTINGS.deviceId,
    noiseGateDb: clamp(
      finiteNumber(raw.noiseGateDb, DEFAULT_AUDIO_SETTINGS.noiseGateDb),
      -80,
      -5,
    ),
    rawVoiceMode:
      typeof raw.rawVoiceMode === 'boolean'
        ? raw.rawVoiceMode
        : DEFAULT_AUDIO_SETTINGS.rawVoiceMode,
    speakerEchoCancel:
      typeof raw.speakerEchoCancel === 'boolean'
        ? raw.speakerEchoCancel
        : DEFAULT_AUDIO_SETTINGS.speakerEchoCancel,
    headphoneMonitor:
      typeof raw.headphoneMonitor === 'boolean'
        ? raw.headphoneMonitor
        : DEFAULT_AUDIO_SETTINGS.headphoneMonitor,
    monitorVolume: clamp(
      finiteNumber(raw.monitorVolume, DEFAULT_AUDIO_SETTINGS.monitorVolume),
      0,
      1,
    ),
    simulatedVoiceMode:
      typeof raw.simulatedVoiceMode === 'boolean'
        ? raw.simulatedVoiceMode
        : DEFAULT_AUDIO_SETTINGS.simulatedVoiceMode,
    simulatedAccuracyCents: clamp(
      finiteNumber(raw.simulatedAccuracyCents, DEFAULT_AUDIO_SETTINGS.simulatedAccuracyCents),
      -100,
      100,
    ),
    simulatedVibrato:
      typeof raw.simulatedVibrato === 'boolean'
        ? raw.simulatedVibrato
        : DEFAULT_AUDIO_SETTINGS.simulatedVibrato,
  };
}

function normalizeAppSettings(raw: unknown): AppSettings {
  if (!isPlainObject(raw)) {
    return {
      ...DEFAULT_APP_SETTINGS,
      audio: { ...DEFAULT_AUDIO_SETTINGS },
    };
  }

  const theme =
    typeof raw.theme === 'string' && VALID_THEMES.has(raw.theme as ThemeMode)
      ? (raw.theme as ThemeMode)
      : DEFAULT_APP_SETTINGS.theme;

  const notation =
    typeof raw.notation === 'string' && VALID_NOTATIONS.has(raw.notation as PitchNotation)
      ? (raw.notation as PitchNotation)
      : DEFAULT_APP_SETTINGS.notation;

  const difficulty =
    typeof raw.difficulty === 'string' && VALID_DIFFICULTIES.has(raw.difficulty as DifficultyPreset)
      ? (raw.difficulty as DifficultyPreset)
      : DEFAULT_APP_SETTINGS.difficulty;

  return {
    theme,
    notation,
    difficulty,
    showInKeyShading:
      typeof raw.showInKeyShading === 'boolean'
        ? raw.showInKeyShading
        : DEFAULT_APP_SETTINGS.showInKeyShading,
    pianoVolume: clamp(finiteNumber(raw.pianoVolume, DEFAULT_APP_SETTINGS.pianoVolume), 0, 1),
    guideVolume: clamp(finiteNumber(raw.guideVolume, DEFAULT_APP_SETTINGS.guideVolume), 0, 1),
    backingVolume: clamp(
      finiteNumber(raw.backingVolume, DEFAULT_APP_SETTINGS.backingVolume),
      0,
      1,
    ),
    metronomeEnabled:
      typeof raw.metronomeEnabled === 'boolean'
        ? raw.metronomeEnabled
        : DEFAULT_APP_SETTINGS.metronomeEnabled,
    countInBeats: Math.round(
      clamp(finiteNumber(raw.countInBeats, DEFAULT_APP_SETTINGS.countInBeats), 0, 8),
    ),
    audio: normalizeAudioSettings(raw.audio),
  };
}

function normalizeVocalRange(raw: unknown): VocalRange | null {
  if (!isPlainObject(raw)) {
    return null;
  }
  const lowMidi = raw.lowMidi;
  const highMidi = raw.highMidi;
  const comfortableLowMidi = raw.comfortableLowMidi;
  const comfortableHighMidi = raw.comfortableHighMidi;
  const voiceType = raw.voiceType;

  if (
    typeof lowMidi !== 'number' ||
    !Number.isFinite(lowMidi) ||
    typeof highMidi !== 'number' ||
    !Number.isFinite(highMidi) ||
    highMidi < lowMidi
  ) {
    return null;
  }

  const safeComfortLow =
    typeof comfortableLowMidi === 'number' && Number.isFinite(comfortableLowMidi)
      ? comfortableLowMidi
      : lowMidi;
  const safeComfortHigh =
    typeof comfortableHighMidi === 'number' && Number.isFinite(comfortableHighMidi)
      ? comfortableHighMidi
      : highMidi;

  const safeVoiceType: VoiceType =
    typeof voiceType === 'string' && VALID_VOICE_TYPES.has(voiceType as VoiceType)
      ? (voiceType as VoiceType)
      : 'Baritone';

  return {
    lowMidi,
    highMidi,
    comfortableLowMidi: safeComfortLow,
    comfortableHighMidi: safeComfortHigh,
    voiceType: safeVoiceType,
    calibratedAt: nonEmptyString(raw.calibratedAt, new Date().toISOString()),
  };
}

function normalizeIntervalStats(raw: unknown): Record<string, IntervalStat> {
  if (!isPlainObject(raw)) {
    return {};
  }
  const result: Record<string, IntervalStat> = {};
  for (const [key, entry] of Object.entries(raw)) {
    if (!isPlainObject(entry)) continue;
    const attempts = Math.max(0, Math.round(finiteNumber(entry.attempts, 0)));
    const hits = Math.max(0, Math.min(attempts, Math.round(finiteNumber(entry.hits, 0))));
    const semitones = Math.round(finiteNumber(entry.semitones, 0));
    const accuracyPct = clamp(
      finiteNumber(entry.accuracyPct, attempts > 0 ? (hits / attempts) * 100 : 0),
      0,
      100,
    );
    const avgCentsError = finiteNumber(entry.avgCentsError, 0);
    result[key] = {
      intervalKey: typeof entry.intervalKey === 'string' ? entry.intervalKey : key,
      semitones,
      label: typeof entry.label === 'string' ? entry.label : key,
      attempts,
      hits,
      accuracyPct,
      avgCentsError,
      ...(typeof entry.lastPracticedAt === 'string'
        ? { lastPracticedAt: entry.lastPracticedAt }
        : {}),
    };
  }
  return result;
}

function normalizeRangeHistory(raw: unknown): RangeHistoryEntry[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const entries: RangeHistoryEntry[] = [];
  for (const item of raw) {
    if (!isPlainObject(item)) continue;
    if (
      typeof item.dateIso === 'string' &&
      typeof item.lowMidi === 'number' &&
      Number.isFinite(item.lowMidi) &&
      typeof item.highMidi === 'number' &&
      Number.isFinite(item.highMidi)
    ) {
      entries.push({
        dateIso: item.dateIso,
        lowMidi: item.lowMidi,
        highMidi: item.highMidi,
      });
    }
  }
  return entries;
}

function normalizeMilestoneBestScores(raw: unknown): Record<string, number> {
  if (!isPlainObject(raw)) {
    return {};
  }
  const result: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === 'number' && Number.isFinite(v)) {
      result[k] = clamp(v, 0, 100);
    }
  }
  return result;
}

function normalizeUserProfile(raw: unknown): UserProfile {
  if (!isPlainObject(raw)) {
    return {
      ...DEFAULT_USER_PROFILE,
      intervalStats: {},
      completedMilestones: [],
      milestoneBestScores: {},
      rangeHistory: [],
    };
  }

  const completedSet = new Set<string>();
  if (Array.isArray(raw.completedMilestones)) {
    for (const id of raw.completedMilestones) {
      if (typeof id === 'string' && id.trim().length > 0) {
        completedSet.add(id);
      }
    }
  }

  return {
    displayName: nonEmptyString(raw.displayName, DEFAULT_USER_PROFILE.displayName),
    range: normalizeVocalRange(raw.range),
    streakDays: Math.max(0, Math.round(finiteNumber(raw.streakDays, 0))),
    lastPracticeDate: typeof raw.lastPracticeDate === 'string' ? raw.lastPracticeDate : null,
    totalPracticeMinutes: Math.max(0, finiteNumber(raw.totalPracticeMinutes, 0)),
    intervalStats: normalizeIntervalStats(raw.intervalStats),
    completedMilestones: Array.from(completedSet),
    milestoneBestScores: normalizeMilestoneBestScores(raw.milestoneBestScores),
    rangeHistory: normalizeRangeHistory(raw.rangeHistory),
  };
}

function normalizeDailyWorkoutCompletion(raw: unknown): Record<string, string[]> {
  if (!isPlainObject(raw)) {
    return {};
  }
  const result: Record<string, string[]> = {};
  for (const [dateKey, stageIds] of Object.entries(raw)) {
    if (Array.isArray(stageIds)) {
      result[dateKey] = Array.from(
        new Set(stageIds.filter((s): s is string => typeof s === 'string' && s.length > 0)),
      );
    }
  }
  return result;
}

function normalizeSessions(raw: unknown): PracticeSession[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw.filter((item): item is PracticeSession => {
    if (!isPlainObject(item)) return false;
    return (
      typeof item.id === 'string' &&
      typeof item.dateIso === 'string' &&
      typeof item.mode === 'string' &&
      typeof item.title === 'string' &&
      typeof item.durationSec === 'number' &&
      typeof item.score === 'number'
    );
  });
}

function normalizeRecordings(raw: unknown): SavedRecording[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw.filter((item): item is SavedRecording => {
    if (!isPlainObject(item)) return false;
    return (
      typeof item.id === 'string' &&
      typeof item.title === 'string' &&
      typeof item.createdAt === 'string' &&
      typeof item.audioBlobKey === 'string' &&
      Array.isArray(item.pitchTrace) &&
      isPlainObject(item.report)
    );
  });
}

function normalizeCustomSongs(raw: unknown): SongDefinition[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw.filter((item): item is SongDefinition => {
    if (!isPlainObject(item)) return false;
    return (
      typeof item.id === 'string' &&
      typeof item.title === 'string' &&
      typeof item.bpm === 'number' &&
      Array.isArray(item.melody) &&
      Array.isArray(item.lyrics)
    );
  });
}

/**
 * Merges a partial, older, or freshly loaded state object with canonical defaults
 * so missing fields never cause runtime crashes.
 */
export function normalizeStateSnapshot(raw: unknown): CantioStateSnapshot {
  const defaults = createDefaultStateSnapshot();
  if (!isPlainObject(raw)) {
    return defaults;
  }

  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    profile: normalizeUserProfile(raw.profile),
    settings: normalizeAppSettings(raw.settings),
    sessions: normalizeSessions(raw.sessions),
    recordings: normalizeRecordings(raw.recordings),
    customSongs: normalizeCustomSongs(raw.customSongs),
    dailyWorkoutCompletion: normalizeDailyWorkoutCompletion(raw.dailyWorkoutCompletion),
    updatedAt: nonEmptyString(raw.updatedAt, defaults.updatedAt),
  };
}

/**
 * Wraps a CantioStateSnapshot into a portable versioned CantioBackupData envelope.
 */
export function createBackupData(state: CantioStateSnapshot): CantioBackupData {
  return {
    app: 'Cantio',
    schemaVersion: CURRENT_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    state: normalizeStateSnapshot(state),
  };
}

/**
 * Serializes a CantioStateSnapshot as a human-readable Cantio JSON backup string.
 */
export function serializeBackup(state: CantioStateSnapshot): string {
  return JSON.stringify(createBackupData(state), null, 2);
}

export type BackupParseResult =
  | { ok: true; state: CantioStateSnapshot }
  | { ok: false; error: string };

/**
 * Parses and validates a Cantio JSON backup string, rejecting malformed JSON,
 * non-Cantio documents, unsupported future schema versions, or corrupted structural
 * types, while gracefully filling missing optional fields from canonical defaults.
 */
export function parseAndValidateBackup(jsonText: string): BackupParseResult {
  if (typeof jsonText !== 'string' || jsonText.trim().length === 0) {
    return { ok: false, error: 'Backup file is empty.' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch (err) {
    return {
      ok: false,
      error: `Invalid JSON backup: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  if (!isPlainObject(parsed)) {
    return { ok: false, error: 'Backup root must be a JSON object.' };
  }

  if (parsed.app !== 'Cantio') {
    return {
      ok: false,
      error: 'Unrecognized backup file (missing app: "Cantio" header).',
    };
  }

  if (
    typeof parsed.schemaVersion !== 'number' ||
    !Number.isInteger(parsed.schemaVersion) ||
    parsed.schemaVersion < 1
  ) {
    return { ok: false, error: 'Backup is missing a valid positive integer schemaVersion.' };
  }

  if (parsed.schemaVersion > CURRENT_SCHEMA_VERSION) {
    return {
      ok: false,
      error: `Backup schema version ${parsed.schemaVersion} is newer than supported version ${CURRENT_SCHEMA_VERSION}.`,
    };
  }

  if (!isPlainObject(parsed.state)) {
    return { ok: false, error: 'Backup is missing a valid "state" object.' };
  }

  const rawState = parsed.state;

  // Reject explicitly corrupted collection / section types while allowing omitted fields
  if (rawState.profile !== undefined && !isPlainObject(rawState.profile)) {
    return { ok: false, error: 'Backup "state.profile" must be an object.' };
  }
  if (rawState.settings !== undefined && !isPlainObject(rawState.settings)) {
    return { ok: false, error: 'Backup "state.settings" must be an object.' };
  }
  if (rawState.sessions !== undefined && !Array.isArray(rawState.sessions)) {
    return { ok: false, error: 'Backup "state.sessions" must be an array.' };
  }
  if (rawState.recordings !== undefined && !Array.isArray(rawState.recordings)) {
    return { ok: false, error: 'Backup "state.recordings" must be an array.' };
  }
  if (rawState.customSongs !== undefined && !Array.isArray(rawState.customSongs)) {
    return { ok: false, error: 'Backup "state.customSongs" must be an array.' };
  }
  if (
    rawState.dailyWorkoutCompletion !== undefined &&
    !isPlainObject(rawState.dailyWorkoutCompletion)
  ) {
    return { ok: false, error: 'Backup "state.dailyWorkoutCompletion" must be an object.' };
  }

  return {
    ok: true,
    state: normalizeStateSnapshot(rawState),
  };
}
