import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { PlatformInfo } from '../types/ipc';
import {
  DEFAULT_USER_PROFILE,
  createDefaultStateSnapshot,
  type AppSettings,
  type AppView,
  type AudioSettings,
  type CantioStateSnapshot,
  type EarDrillType,
  type IntervalEvaluation,
  type IntervalStat,
  type PracticeSession,
  type ResolvedTheme,
  type SavedRecording,
  type SongDefinition,
  type UserProfile,
  type VocalRange,
} from '../types/models';
import { normalizeStateSnapshot, parseAndValidateBackup, serializeBackup } from './backup';
import { createStorageAdapter, type BinaryAsset, type StorageAdapter } from './storageAdapter';

export const DEFAULT_RANGE_MILESTONE_ID = 'ms-1-range';
const PERSIST_DEBOUNCE_MS = 200;
const MAX_SESSIONS = 500;
const MAX_RANGE_HISTORY = 120;
const DEFAULT_MASTERY_THRESHOLD = 75;

export interface NavContext {
  songId?: string;
  exerciseId?: string;
  earDrillType?: EarDrillType;
  focusIntervalKeys?: string[];
  workoutStageId?: string;
  workoutDateKey?: string;
  milestoneId?: string;
  recordingId?: string;
  autoStart?: boolean;
}

export type ToastTone = 'info' | 'success' | 'warning' | 'error';

export interface ToastMessage {
  id: string;
  message: string;
  tone: ToastTone;
  durationMs: number;
}

export type RecordSessionInput = Omit<PracticeSession, 'id' | 'dateIso'> & {
  id?: string;
  dateIso?: string;
  intervalResults?: IntervalEvaluation[];
  milestoneId?: string;
  milestoneMasteryThreshold?: number;
};

export interface ExportBackupResult {
  ok: boolean;
  json: string;
  filePath?: string;
}

export interface ImportBackupResult {
  ok: boolean;
  error?: string;
}

export interface CantioStoreContextValue {
  state: CantioStateSnapshot;
  hydrated: boolean;
  resolvedTheme: ResolvedTheme;
  platformInfo: PlatformInfo;
  activeView: AppView;
  setActiveView: (view: AppView, context?: NavContext | null) => void;
  navContext: NavContext | null;
  clearNavContext: () => void;
  toast: ToastMessage | null;
  toasts: ToastMessage[];
  showToast: (message: string, tone?: ToastTone, durationMs?: number) => void;
  dismissToast: (id?: string) => void;
  updateSettings: (partial: Partial<AppSettings>) => void;
  updateAudioSettings: (partial: Partial<AudioSettings>) => void;
  updateProfile: (partial: Partial<Pick<UserProfile, 'displayName'>>) => void;
  setVocalRange: (range: VocalRange, milestoneId?: string) => void;
  recordSession: (session: RecordSessionInput) => PracticeSession;
  saveRecording: (rec: SavedRecording, audioBlob?: Blob) => Promise<void>;
  loadRecordingBlob: (audioBlobKey: string) => Promise<Blob | null>;
  deleteRecording: (id: string) => Promise<void>;
  addCustomSong: (
    song: SongDefinition,
    audioData?: { data: Uint8Array; mimeType: string },
  ) => Promise<void>;
  updateCustomSong: (id: string, patch: Partial<SongDefinition>) => void;
  deleteCustomSong: (id: string) => Promise<void>;
  saveBinaryAsset: (key: string, data: Uint8Array, mimeType: string) => Promise<void>;
  loadBinaryAsset: (key: string) => Promise<BinaryAsset | null>;
  deleteBinaryAsset: (key: string) => Promise<void>;
  markWorkoutStageComplete: (dateKey: string, stageId: string) => void;
  completeMilestone: (milestoneId: string, score?: number) => void;
  exportBackupJson: () => Promise<ExportBackupResult>;
  importBackupJson: (jsonText?: string) => Promise<ImportBackupResult>;
  resetAllProgress: () => void;
}

// ---------------------------------------------------------------------------
// Pure Helpers & State Reducers (exported for direct testing & reuse)
// ---------------------------------------------------------------------------

function generateId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function extractDateKey(isoOrDate: string): string {
  const trimmed = isoOrDate.trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
    return trimmed.slice(0, 10);
  }
  const parsed = new Date(trimmed);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString().slice(0, 10);
  }
  return new Date().toISOString().slice(0, 10);
}

function dateKeyToEpochDays(dateKey: string): number {
  const [y, m, d] = dateKey.split('-').map((n) => Number.parseInt(n, 10));
  return Math.floor(Date.UTC(y, (m || 1) - 1, d || 1) / 86_400_000);
}

export function computeNextStreak(
  lastPracticeDate: string | null,
  currentStreak: number,
  sessionDateIso: string,
): { streakDays: number; lastPracticeDate: string } {
  const sessionDay = extractDateKey(sessionDateIso);
  if (!lastPracticeDate) {
    return { streakDays: 1, lastPracticeDate: sessionDay };
  }

  const lastDay = extractDateKey(lastPracticeDate);
  const diffDays = dateKeyToEpochDays(sessionDay) - dateKeyToEpochDays(lastDay);

  if (diffDays === 0) {
    return { streakDays: Math.max(1, currentStreak), lastPracticeDate: sessionDay };
  }
  if (diffDays === 1) {
    return { streakDays: Math.max(1, currentStreak) + 1, lastPracticeDate: sessionDay };
  }
  if (diffDays > 1) {
    return { streakDays: 1, lastPracticeDate: sessionDay };
  }
  // Backdated session earlier than lastPracticeDate: preserve existing streak
  return { streakDays: Math.max(1, currentStreak), lastPracticeDate: lastDay };
}

export function mergeIntervalStats(
  current: Record<string, IntervalStat>,
  results: IntervalEvaluation[],
  timestampIso: string,
): Record<string, IntervalStat> {
  if (results.length === 0) {
    return current;
  }

  const next: Record<string, IntervalStat> = { ...current };
  for (const item of results) {
    const prev = next[item.intervalKey];
    const prevAttempts = prev?.attempts ?? 0;
    const prevHits = prev?.hits ?? 0;
    const prevAvg = prev?.avgCentsError ?? 0;

    const attempts = prevAttempts + 1;
    const hits = prevHits + (item.accurate ? 1 : 0);
    const accuracyPct = Math.round((hits / attempts) * 1000) / 10;
    const avgCentsError =
      Math.round(((prevAvg * prevAttempts + item.centsError) / attempts) * 10) / 10;

    next[item.intervalKey] = {
      intervalKey: item.intervalKey,
      semitones: item.semitones,
      label: item.label,
      attempts,
      hits,
      accuracyPct,
      avgCentsError,
      lastPracticedAt: timestampIso,
    };
  }
  return next;
}

export function applySettingsUpdate(
  state: CantioStateSnapshot,
  partial: Partial<AppSettings>,
  nowIso = new Date().toISOString(),
): CantioStateSnapshot {
  return {
    ...state,
    settings: {
      ...state.settings,
      ...partial,
      audio: partial.audio
        ? {
            ...state.settings.audio,
            ...partial.audio,
          }
        : state.settings.audio,
    },
    updatedAt: nowIso,
  };
}

export function applyAudioSettingsUpdate(
  state: CantioStateSnapshot,
  partial: Partial<AudioSettings>,
  nowIso = new Date().toISOString(),
): CantioStateSnapshot {
  return {
    ...state,
    settings: {
      ...state.settings,
      audio: {
        ...state.settings.audio,
        ...partial,
      },
    },
    updatedAt: nowIso,
  };
}

export function applyVocalRangeUpdate(
  state: CantioStateSnapshot,
  range: VocalRange,
  milestoneId = DEFAULT_RANGE_MILESTONE_ID,
  nowIso = new Date().toISOString(),
): CantioStateSnapshot {
  const calibratedAt = range.calibratedAt || nowIso;
  const entry = {
    dateIso: calibratedAt,
    lowMidi: range.lowMidi,
    highMidi: range.highMidi,
  };

  const nextRangeHistory = [...state.profile.rangeHistory, entry].slice(-MAX_RANGE_HISTORY);
  const completedMilestones = state.profile.completedMilestones.includes(milestoneId)
    ? state.profile.completedMilestones
    : [...state.profile.completedMilestones, milestoneId];

  const milestoneBestScores = {
    ...(state.profile.milestoneBestScores ?? {}),
    [milestoneId]: Math.max(state.profile.milestoneBestScores?.[milestoneId] ?? 0, 100),
  };

  return {
    ...state,
    profile: {
      ...state.profile,
      range: { ...range, calibratedAt },
      rangeHistory: nextRangeHistory,
      completedMilestones,
      milestoneBestScores,
    },
    updatedAt: nowIso,
  };
}

export function applyRecordSession(
  state: CantioStateSnapshot,
  input: RecordSessionInput,
  nowIso = new Date().toISOString(),
): { nextState: CantioStateSnapshot; session: PracticeSession } {
  const dateIso = input.dateIso ?? nowIso;
  const session: PracticeSession = {
    id: input.id ?? generateId('session'),
    dateIso,
    mode: input.mode,
    title: input.title,
    durationSec: Math.max(0, input.durationSec),
    score: input.score,
    pitchAccuracyPct: input.pitchAccuracyPct,
    meanBiasCents: input.meanBiasCents,
    ...(input.rangeMinMidi !== undefined ? { rangeMinMidi: input.rangeMinMidi } : {}),
    ...(input.rangeMaxMidi !== undefined ? { rangeMaxMidi: input.rangeMaxMidi } : {}),
    ...(input.recordingId !== undefined ? { recordingId: input.recordingId } : {}),
    ...(input.songId !== undefined ? { songId: input.songId } : {}),
    ...(input.exerciseId !== undefined ? { exerciseId: input.exerciseId } : {}),
  };

  const streakUpdate = computeNextStreak(
    state.profile.lastPracticeDate,
    state.profile.streakDays,
    dateIso,
  );

  const addedMinutes = session.durationSec / 60;
  const totalPracticeMinutes =
    Math.round((state.profile.totalPracticeMinutes + addedMinutes) * 100) / 100;

  const intervalStats = input.intervalResults?.length
    ? mergeIntervalStats(state.profile.intervalStats, input.intervalResults, dateIso)
    : state.profile.intervalStats;

  const milestoneBestScores: Record<string, number> = {
    ...(state.profile.milestoneBestScores ?? {}),
  };
  let completedMilestones = state.profile.completedMilestones;

  if (input.milestoneId) {
    const scoreRounded = Math.max(0, Math.min(100, Math.round(session.score)));
    const prevBest = milestoneBestScores[input.milestoneId] ?? 0;
    milestoneBestScores[input.milestoneId] = Math.max(prevBest, scoreRounded);

    const threshold = input.milestoneMasteryThreshold ?? DEFAULT_MASTERY_THRESHOLD;
    if (session.score >= threshold && !completedMilestones.includes(input.milestoneId)) {
      completedMilestones = [...completedMilestones, input.milestoneId];
    }
  }

  const nextSessions = [session, ...state.sessions].slice(0, MAX_SESSIONS);

  const nextState: CantioStateSnapshot = {
    ...state,
    profile: {
      ...state.profile,
      streakDays: streakUpdate.streakDays,
      lastPracticeDate: streakUpdate.lastPracticeDate,
      totalPracticeMinutes,
      intervalStats,
      completedMilestones,
      milestoneBestScores,
    },
    sessions: nextSessions,
    updatedAt: nowIso,
  };

  return { nextState, session };
}

export function applyUpsertRecording(
  state: CantioStateSnapshot,
  recording: SavedRecording,
  nowIso = new Date().toISOString(),
): CantioStateSnapshot {
  const exists = state.recordings.some((r) => r.id === recording.id);
  const recordings = exists
    ? state.recordings.map((r) => (r.id === recording.id ? recording : r))
    : [recording, ...state.recordings];

  return {
    ...state,
    recordings,
    updatedAt: nowIso,
  };
}

export function applyDeleteRecording(
  state: CantioStateSnapshot,
  id: string,
  nowIso = new Date().toISOString(),
): CantioStateSnapshot {
  return {
    ...state,
    recordings: state.recordings.filter((r) => r.id !== id),
    updatedAt: nowIso,
  };
}

export function applyUpsertCustomSong(
  state: CantioStateSnapshot,
  song: SongDefinition,
  nowIso = new Date().toISOString(),
): CantioStateSnapshot {
  const stamped: SongDefinition = {
    ...song,
    createdAt: song.createdAt ?? nowIso,
  };
  const exists = state.customSongs.some((s) => s.id === stamped.id);
  const customSongs = exists
    ? state.customSongs.map((s) => (s.id === stamped.id ? stamped : s))
    : [stamped, ...state.customSongs];

  return {
    ...state,
    customSongs,
    updatedAt: nowIso,
  };
}

export function applyUpdateCustomSong(
  state: CantioStateSnapshot,
  id: string,
  patch: Partial<SongDefinition>,
  nowIso = new Date().toISOString(),
): CantioStateSnapshot {
  return {
    ...state,
    customSongs: state.customSongs.map((song) =>
      song.id === id ? { ...song, ...patch, id: song.id } : song,
    ),
    updatedAt: nowIso,
  };
}

export function applyDeleteCustomSong(
  state: CantioStateSnapshot,
  id: string,
  nowIso = new Date().toISOString(),
): CantioStateSnapshot {
  return {
    ...state,
    customSongs: state.customSongs.filter((song) => song.id !== id),
    updatedAt: nowIso,
  };
}

export function applyMarkWorkoutStageComplete(
  state: CantioStateSnapshot,
  dateKey: string,
  stageId: string,
  nowIso = new Date().toISOString(),
): CantioStateSnapshot {
  const currentMap = state.dailyWorkoutCompletion ?? {};
  const existing = currentMap[dateKey] ?? [];
  if (existing.includes(stageId)) {
    return state;
  }
  return {
    ...state,
    dailyWorkoutCompletion: {
      ...currentMap,
      [dateKey]: [...existing, stageId],
    },
    updatedAt: nowIso,
  };
}

export function applyCompleteMilestone(
  state: CantioStateSnapshot,
  milestoneId: string,
  score?: number,
  nowIso = new Date().toISOString(),
): CantioStateSnapshot {
  const completedMilestones = state.profile.completedMilestones.includes(milestoneId)
    ? state.profile.completedMilestones
    : [...state.profile.completedMilestones, milestoneId];

  const prevBest = state.profile.milestoneBestScores?.[milestoneId] ?? 0;
  const nextScore =
    typeof score === 'number' && Number.isFinite(score)
      ? Math.max(prevBest, Math.max(0, Math.min(100, Math.round(score))))
      : Math.max(prevBest, 100);

  return {
    ...state,
    profile: {
      ...state.profile,
      completedMilestones,
      milestoneBestScores: {
        ...(state.profile.milestoneBestScores ?? {}),
        [milestoneId]: nextScore,
      },
    },
    updatedAt: nowIso,
  };
}

export function applyResetAllProgress(
  state: CantioStateSnapshot,
  nowIso = new Date().toISOString(),
): CantioStateSnapshot {
  return {
    ...state,
    profile: {
      ...DEFAULT_USER_PROFILE,
      intervalStats: {},
      completedMilestones: [],
      milestoneBestScores: {},
      rangeHistory: [],
    },
    sessions: [],
    recordings: [],
    dailyWorkoutCompletion: {},
    updatedAt: nowIso,
  };
}

// ---------------------------------------------------------------------------
// Browser & Blob Helpers
// ---------------------------------------------------------------------------

async function blobToUint8Array(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === 'function') {
    const buffer = await blob.arrayBuffer();
    return new Uint8Array(buffer);
  }
  return new Promise<Uint8Array>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) {
        resolve(new Uint8Array(reader.result));
      } else {
        reject(new Error('Unable to read Blob as ArrayBuffer.'));
      }
    };
    reader.onerror = () => reject(reader.error ?? new Error('FileReader error'));
    reader.readAsArrayBuffer(blob);
  });
}

function getInitialSystemTheme(): ResolvedTheme {
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    try {
      return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    } catch {
      return 'dark';
    }
  }
  return 'dark';
}

function getDefaultPlatformInfo(isElectron: boolean, systemTheme: ResolvedTheme): PlatformInfo {
  return {
    platform:
      typeof navigator !== 'undefined' && navigator.platform ? navigator.platform : 'unknown',
    arch: isElectron ? 'unknown' : 'browser',
    isElectron,
    appVersion: '1.0.0',
    systemTheme,
  };
}

function triggerBrowserJsonDownload(filename: string, jsonText: string): void {
  if (
    typeof document === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    return;
  }
  const blob = new Blob([jsonText], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---------------------------------------------------------------------------
// React Context & Provider
// ---------------------------------------------------------------------------

const CantioStoreContext = createContext<CantioStoreContextValue | null>(null);

export interface CantioProviderProps {
  children?: React.ReactNode;
  adapter?: StorageAdapter;
  initialView?: AppView;
}

export function CantioProvider({
  children,
  adapter: injectedAdapter,
  initialView = 'home',
}: CantioProviderProps): React.ReactElement {
  const adapter = useMemo(
    () => injectedAdapter ?? createStorageAdapter(),
    [injectedAdapter],
  );

  const initialState = useMemo(() => createDefaultStateSnapshot(), []);
  const [state, setState] = useState<CantioStateSnapshot>(initialState);
  const stateRef = useRef<CantioStateSnapshot>(initialState);

  const [hydrated, setHydrated] = useState(false);
  const hydratedRef = useRef(false);

  const [systemTheme, setSystemTheme] = useState<ResolvedTheme>(() => getInitialSystemTheme());
  const [platformInfo, setPlatformInfo] = useState<PlatformInfo>(() =>
    getDefaultPlatformInfo(adapter.isElectron, getInitialSystemTheme()),
  );

  const [activeView, setActiveViewState] = useState<AppView>(initialView);
  const [navContext, setNavContext] = useState<NavContext | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const persistTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dirtyRef = useRef(false);

  const flushPersist = useCallback(
    (snapshot: CantioStateSnapshot) => {
      if (persistTimerRef.current !== null) {
        clearTimeout(persistTimerRef.current);
        persistTimerRef.current = null;
      }
      dirtyRef.current = false;
      void adapter.saveState(snapshot).catch((err) => {
        console.error('[Cantio store] Failed to persist state:', err);
      });
    },
    [adapter],
  );

  const schedulePersist = useCallback(
    (snapshot: CantioStateSnapshot, immediate = false) => {
      if (immediate) {
        flushPersist(snapshot);
        return;
      }
      dirtyRef.current = true;
      if (persistTimerRef.current !== null) {
        clearTimeout(persistTimerRef.current);
      }
      persistTimerRef.current = setTimeout(() => {
        persistTimerRef.current = null;
        dirtyRef.current = false;
        void adapter.saveState(stateRef.current).catch((err) => {
          console.error('[Cantio store] Failed to persist debounced state:', err);
        });
      }, PERSIST_DEBOUNCE_MS);
    },
    [adapter, flushPersist],
  );

  const commitState = useCallback(
    (
      updater: (prev: CantioStateSnapshot) => CantioStateSnapshot,
      immediate = false,
    ): CantioStateSnapshot => {
      const next = updater(stateRef.current);
      if (next === stateRef.current) {
        return next;
      }
      stateRef.current = next;
      setState(next);
      if (hydratedRef.current) {
        schedulePersist(next, immediate);
      }
      return next;
    },
    [schedulePersist],
  );

  // Hydrate initial state and platform info on mount
  useEffect(() => {
    let cancelled = false;

    async function hydrate() {
      try {
        const [loaded, info] = await Promise.all([
          adapter.loadState().catch((err) => {
            console.warn('[Cantio store] loadState failed, using defaults:', err);
            return null;
          }),
          adapter.getPlatformInfo().catch(() => null),
        ]);

        if (cancelled) return;

        if (info) {
          setPlatformInfo(info);
          setSystemTheme(info.systemTheme);
        }

        if (loaded) {
          const normalized = normalizeStateSnapshot(loaded);
          stateRef.current = normalized;
          setState(normalized);
        }
      } finally {
        if (!cancelled) {
          hydratedRef.current = true;
          setHydrated(true);
        }
      }
    }

    void hydrate();

    return () => {
      cancelled = true;
      if (persistTimerRef.current !== null) {
        clearTimeout(persistTimerRef.current);
        persistTimerRef.current = null;
      }
      if (dirtyRef.current && hydratedRef.current) {
        dirtyRef.current = false;
        void adapter.saveState(stateRef.current).catch(() => {});
      }
    };
  }, [adapter]);

  // Resolved theme computation & DOM synchronization
  const resolvedTheme: ResolvedTheme =
    state.settings.theme === 'system' ? systemTheme : state.settings.theme;

  useEffect(() => {
    if (typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.setAttribute('data-theme', resolvedTheme);
    }
  }, [resolvedTheme]);

  // Listen to browser prefers-color-scheme changes
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const handleChange = (event: MediaQueryListEvent) => {
      setSystemTheme(event.matches ? 'dark' : 'light');
    };

    if (typeof mediaQuery.addEventListener === 'function') {
      mediaQuery.addEventListener('change', handleChange);
      return () => mediaQuery.removeEventListener('change', handleChange);
    }
    if (typeof mediaQuery.addListener === 'function') {
      mediaQuery.addListener(handleChange);
      return () => mediaQuery.removeListener(handleChange);
    }
    return undefined;
  }, []);

  // Navigation action
  const setActiveView = useCallback((view: AppView, context?: NavContext | null) => {
    setActiveViewState(view);
    setNavContext(context ?? null);
  }, []);

  const clearNavContext = useCallback(() => {
    setNavContext(null);
  }, []);

  // Listen to Electron nativeTheme & navigation menu shortcuts
  useEffect(() => {
    if (typeof window === 'undefined' || !window.cantioAPI) {
      return;
    }
    const unsubTheme = window.cantioAPI.onThemeChanged((theme) => {
      setSystemTheme(theme);
    });
    const unsubNav = window.cantioAPI.onNavigateShortcut((view) => {
      setActiveViewState(view);
      setNavContext(null);
    });
    return () => {
      unsubTheme();
      unsubNav();
    };
  }, []);

  // Toast queue auto-dismiss
  const activeToast = toasts[0] ?? null;

  useEffect(() => {
    if (!activeToast) {
      return;
    }
    const timer = setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== activeToast.id));
    }, activeToast.durationMs);
    return () => clearTimeout(timer);
  }, [activeToast]);

  const showToast = useCallback(
    (message: string, tone: ToastTone = 'info', durationMs = 3400) => {
      const nextToast: ToastMessage = {
        id: generateId('toast'),
        message,
        tone,
        durationMs,
      };
      setToasts((prev) => [...prev, nextToast]);
    },
    [],
  );

  const dismissToast = useCallback((id?: string) => {
    setToasts((prev) => {
      if (!id) {
        return prev.slice(1);
      }
      return prev.filter((item) => item.id !== id);
    });
  }, []);

  // Store Actions
  const updateSettings = useCallback(
    (partial: Partial<AppSettings>) => {
      commitState((prev) => applySettingsUpdate(prev, partial), false);
    },
    [commitState],
  );

  const updateAudioSettings = useCallback(
    (partial: Partial<AudioSettings>) => {
      commitState((prev) => applyAudioSettingsUpdate(prev, partial), false);
    },
    [commitState],
  );

  const updateProfile = useCallback(
    (partial: Partial<Pick<UserProfile, 'displayName'>>) => {
      commitState(
        (prev) => ({
          ...prev,
          profile: {
            ...prev.profile,
            ...partial,
          },
          updatedAt: new Date().toISOString(),
        }),
        false,
      );
    },
    [commitState],
  );

  const setVocalRange = useCallback(
    (range: VocalRange, milestoneId = DEFAULT_RANGE_MILESTONE_ID) => {
      commitState((prev) => applyVocalRangeUpdate(prev, range, milestoneId), true);
    },
    [commitState],
  );

  const recordSession = useCallback(
    (input: RecordSessionInput): PracticeSession => {
      let created: PracticeSession | null = null;
      commitState((prev) => {
        const { nextState, session } = applyRecordSession(prev, input);
        created = session;
        return nextState;
      }, true);
      return created!;
    },
    [commitState],
  );

  const saveRecording = useCallback(
    async (rec: SavedRecording, audioBlob?: Blob): Promise<void> => {
      if (audioBlob) {
        const bytes = await blobToUint8Array(audioBlob);
        await adapter.saveBinary(
          rec.audioBlobKey,
          bytes,
          audioBlob.type || rec.mimeType || 'audio/webm',
        );
      }
      commitState((prev) => applyUpsertRecording(prev, rec), true);
    },
    [adapter, commitState],
  );

  const loadRecordingBlob = useCallback(
    async (audioBlobKey: string): Promise<Blob | null> => {
      const asset = await adapter.loadBinary(audioBlobKey);
      if (!asset) {
        return null;
      }
      return new Blob([asset.data.slice().buffer], {
        type: asset.mimeType || 'audio/webm',
      });
    },
    [adapter],
  );

  const deleteRecording = useCallback(
    async (id: string): Promise<void> => {
      const existing = stateRef.current.recordings.find((r) => r.id === id);
      commitState((prev) => applyDeleteRecording(prev, id), true);
      if (existing?.audioBlobKey) {
        await adapter.deleteBinary(existing.audioBlobKey).catch((err) => {
          console.warn('[Cantio store] Failed to delete recording binary:', err);
        });
      }
    },
    [adapter, commitState],
  );

  const addCustomSong = useCallback(
    async (
      song: SongDefinition,
      audioData?: { data: Uint8Array; mimeType: string },
    ): Promise<void> => {
      let songToStore = song;
      if (audioData) {
        const audioKey = song.audioFileId || `song-audio-${song.id}`;
        await adapter.saveBinary(audioKey, audioData.data, audioData.mimeType);
        songToStore = {
          ...song,
          audioFileId: audioKey,
        };
      }
      commitState((prev) => applyUpsertCustomSong(prev, songToStore), true);
    },
    [adapter, commitState],
  );

  const updateCustomSong = useCallback(
    (id: string, patch: Partial<SongDefinition>) => {
      commitState((prev) => applyUpdateCustomSong(prev, id, patch), false);
    },
    [commitState],
  );

  const deleteCustomSong = useCallback(
    async (id: string): Promise<void> => {
      const existing = stateRef.current.customSongs.find((s) => s.id === id);
      commitState((prev) => applyDeleteCustomSong(prev, id), true);
      if (existing?.audioFileId) {
        await adapter.deleteBinary(existing.audioFileId).catch((err) => {
          console.warn('[Cantio store] Failed to delete custom song binary:', err);
        });
      }
    },
    [adapter, commitState],
  );

  const saveBinaryAsset = useCallback(
    async (key: string, data: Uint8Array, mimeType: string): Promise<void> => {
      await adapter.saveBinary(key, data, mimeType);
    },
    [adapter],
  );

  const loadBinaryAsset = useCallback(
    async (key: string): Promise<BinaryAsset | null> => {
      return adapter.loadBinary(key);
    },
    [adapter],
  );

  const deleteBinaryAsset = useCallback(
    async (key: string): Promise<void> => {
      await adapter.deleteBinary(key);
    },
    [adapter],
  );

  const markWorkoutStageComplete = useCallback(
    (dateKey: string, stageId: string) => {
      commitState((prev) => applyMarkWorkoutStageComplete(prev, dateKey, stageId), true);
    },
    [commitState],
  );

  const completeMilestone = useCallback(
    (milestoneId: string, score?: number) => {
      commitState((prev) => applyCompleteMilestone(prev, milestoneId, score), true);
    },
    [commitState],
  );

  const exportBackupJson = useCallback(async (): Promise<ExportBackupResult> => {
    const json = serializeBackup(stateRef.current);
    const defaultFilename = `cantio-backup-${new Date().toISOString().slice(0, 10)}.json`;

    if (typeof window !== 'undefined' && window.cantioAPI?.exportJsonDialog) {
      const result = await window.cantioAPI.exportJsonDialog(defaultFilename, json);
      if (result.canceled) {
        return { ok: false, json };
      }
      if (result.ok) {
        showToast('Progress backup exported.', 'success');
        return { ok: true, json, filePath: result.filePath };
      }
      showToast(result.error || 'Failed to export backup.', 'error');
      return { ok: false, json };
    }

    triggerBrowserJsonDownload(defaultFilename, json);
    showToast('Progress backup downloaded.', 'success');
    return { ok: true, json };
  }, [showToast]);

  const importBackupJson = useCallback(
    async (jsonText?: string): Promise<ImportBackupResult> => {
      let rawJson = jsonText;

      if (rawJson === undefined) {
        if (typeof window !== 'undefined' && window.cantioAPI?.importJsonDialog) {
          const dialogRes = await window.cantioAPI.importJsonDialog();
          if (!dialogRes) {
            return { ok: false, error: 'Import canceled.' };
          }
          rawJson = dialogRes.content;
        } else {
          return { ok: false, error: 'No backup JSON provided.' };
        }
      }

      const parsed = parseAndValidateBackup(rawJson);
      if (!parsed.ok) {
        showToast(parsed.error, 'error');
        return { ok: false, error: parsed.error };
      }

      commitState(() => parsed.state, true);
      showToast('Progress backup imported successfully.', 'success');
      return { ok: true };
    },
    [commitState, showToast],
  );

  const resetAllProgress = useCallback(() => {
    const keysToDelete = stateRef.current.recordings
      .map((r) => r.audioBlobKey)
      .filter((k) => Boolean(k));

    commitState((prev) => applyResetAllProgress(prev), true);

    for (const key of keysToDelete) {
      void adapter.deleteBinary(key).catch(() => {});
    }
    showToast('All practice progress has been reset.', 'info');
  }, [adapter, commitState, showToast]);

  const value = useMemo<CantioStoreContextValue>(
    () => ({
      state,
      hydrated,
      resolvedTheme,
      platformInfo,
      activeView,
      setActiveView,
      navContext,
      clearNavContext,
      toast: activeToast,
      toasts,
      showToast,
      dismissToast,
      updateSettings,
      updateAudioSettings,
      updateProfile,
      setVocalRange,
      recordSession,
      saveRecording,
      loadRecordingBlob,
      deleteRecording,
      addCustomSong,
      updateCustomSong,
      deleteCustomSong,
      saveBinaryAsset,
      loadBinaryAsset,
      deleteBinaryAsset,
      markWorkoutStageComplete,
      completeMilestone,
      exportBackupJson,
      importBackupJson,
      resetAllProgress,
    }),
    [
      state,
      hydrated,
      resolvedTheme,
      platformInfo,
      activeView,
      setActiveView,
      navContext,
      clearNavContext,
      activeToast,
      toasts,
      showToast,
      dismissToast,
      updateSettings,
      updateAudioSettings,
      updateProfile,
      setVocalRange,
      recordSession,
      saveRecording,
      loadRecordingBlob,
      deleteRecording,
      addCustomSong,
      updateCustomSong,
      deleteCustomSong,
      saveBinaryAsset,
      loadBinaryAsset,
      deleteBinaryAsset,
      markWorkoutStageComplete,
      completeMilestone,
      exportBackupJson,
      importBackupJson,
      resetAllProgress,
    ],
  );

  return <CantioStoreContext.Provider value={value}>{children}</CantioStoreContext.Provider>;
}

export function useCantioStore(): CantioStoreContextValue {
  const ctx = useContext(CantioStoreContext);
  if (!ctx) {
    throw new Error('useCantioStore must be used inside a <CantioProvider>.');
  }
  return ctx;
}
