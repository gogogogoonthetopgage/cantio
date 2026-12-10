import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CantioElectronAPI, PlatformInfo } from '../../src/types/ipc';
import {
  CURRENT_SCHEMA_VERSION,
  DEFAULT_APP_SETTINGS,
  DEFAULT_AUDIO_SETTINGS,
  createDefaultStateSnapshot,
  type CantioStateSnapshot,
  type SavedRecording,
  type SongDefinition,
  type VocalRange,
} from '../../src/types/models';
import {
  BROWSER_STATE_STORAGE_KEY,
  CantioProvider,
  DEFAULT_RANGE_MILESTONE_ID,
  applyAudioSettingsUpdate,
  applyDeleteCustomSong,
  applyDeleteRecording,
  applyMarkWorkoutStageComplete,
  applyRecordSession,
  applyResetAllProgress,
  applySettingsUpdate,
  applyUpdateCustomSong,
  applyUpsertCustomSong,
  applyUpsertRecording,
  applyVocalRangeUpdate,
  clearBrowserMemoryFallback,
  computeNextStreak,
  createBackupData,
  createBrowserStorage,
  createElectronStorage,
  createStorageAdapter,
  parseAndValidateBackup,
  serializeBackup,
  useCantioStore,
  type CantioStoreContextValue,
  type StorageAdapter,
} from '../../src/storage';

vi.mock('electron', () => ({
  app: {
    getPath: () => os.tmpdir(),
  },
}));

import {
  deleteBinaryFile,
  loadBinaryFile,
  loadState as loadElectronFsState,
  sanitizeBinaryKey,
  saveBinaryFile,
  saveState as saveElectronFsState,
} from '../../electron/storage';

// Enable React act environment for jsdom tests
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

function makeSampleRange(overrides: Partial<VocalRange> = {}): VocalRange {
  return {
    lowMidi: 45,
    highMidi: 69,
    comfortableLowMidi: 48,
    comfortableHighMidi: 66,
    voiceType: 'Baritone',
    calibratedAt: '2026-12-09T10:00:00.000Z',
    ...overrides,
  };
}

function makeSampleRecording(overrides: Partial<SavedRecording> = {}): SavedRecording {
  return {
    id: 'rec-1',
    title: 'Amazing Grace Take 1',
    createdAt: '2026-12-09T10:15:00.000Z',
    mode: 'singalong',
    durationMs: 12000,
    mimeType: 'audio/webm',
    pitchTrace: [
      { timeMs: 100, hz: 261.63, midi: 60, cents: 0, clarity: 0.96, rms: 0.12 },
      { timeMs: 200, hz: 293.66, midi: 62, cents: 2, clarity: 0.95, rms: 0.14 },
    ],
    report: {
      overallScore: 88,
      pitchAccuracyPct: 86,
      stabilityPct: 90,
      meanBiasCents: -2,
      vibratoDetected: false,
      vibratoRateHz: null,
      noteScores: [],
      intervalResults: [],
      tips: [],
      durationMs: 12000,
    },
    songId: 'amazing-grace',
    audioBlobKey: 'take-rec-1',
    ...overrides,
  };
}

function makeSampleSong(overrides: Partial<SongDefinition> = {}): SongDefinition {
  return {
    id: 'custom-song-1',
    title: 'Warm Evening Ballad',
    artistOrOrigin: 'Studio Import',
    source: 'audio',
    difficulty: 'intermediate',
    bpm: 92,
    keyRootMidi: 60,
    scaleType: 'major',
    melody: [{ midi: 60, startMs: 0, durationMs: 600, lyric: 'La' }],
    lyrics: [{ timeMs: 0, text: 'La la la' }],
    durationMs: 32000,
    ...overrides,
  };
}

function makeMockElectronAPI(overrides: Partial<CantioElectronAPI> = {}): CantioElectronAPI {
  const defaultPlatform: PlatformInfo = {
    platform: 'darwin',
    arch: 'arm64',
    isElectron: true,
    appVersion: '1.0.0',
    userDataPath: '/Users/singer/Library/Application Support/Cantio',
    systemTheme: 'dark',
  };

  return {
    loadState: vi.fn().mockResolvedValue(null),
    saveState: vi.fn().mockResolvedValue({ ok: true }),
    saveBinaryFile: vi.fn().mockResolvedValue({ ok: true, key: 'k' }),
    loadBinaryFile: vi.fn().mockResolvedValue(null),
    deleteBinaryFile: vi.fn().mockResolvedValue({ ok: true }),
    openAudioFileDialog: vi.fn().mockResolvedValue(null),
    openMidiFileDialog: vi.fn().mockResolvedValue(null),
    openLrcFileDialog: vi.fn().mockResolvedValue(null),
    exportJsonDialog: vi
      .fn()
      .mockResolvedValue({ canceled: false, ok: true, filePath: '/tmp/backup.json' }),
    importJsonDialog: vi.fn().mockResolvedValue(null),
    getMicPermissionStatus: vi.fn().mockResolvedValue('granted'),
    requestMicPermission: vi.fn().mockResolvedValue(true),
    getPlatformInfo: vi.fn().mockResolvedValue(defaultPlatform),
    onThemeChanged: vi.fn().mockReturnValue(() => {}),
    onNavigateShortcut: vi.fn().mockReturnValue(() => {}),
    onTransportShortcut: vi.fn().mockReturnValue(() => {}),
    ...overrides,
  };
}

describe('electron/storage (atomic fs & key sanitization)', () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cantio-storage-test-'));
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('rejects path traversal and invalid binary keys strictly', () => {
    expect(sanitizeBinaryKey('rec-123_abc.webm')).toBe('rec-123_abc.webm');

    const badKeys = [
      '',
      '   ',
      '..',
      '../secret',
      'foo/../bar',
      'sub/dir',
      'sub\\dir',
      '.hidden',
      'bad\0null',
      'space key',
      'a'.repeat(200),
    ];
    for (const key of badKeys) {
      expect(() => sanitizeBinaryKey(key)).toThrow();
    }
  });

  it('atomically saves and loads state.json and binary blobs with metadata', async () => {
    expect(await loadElectronFsState(tempDir)).toBeNull();

    const snapshot = createDefaultStateSnapshot('2026-12-09T12:00:00.000Z');
    snapshot.profile.displayName = 'Elena';
    snapshot.profile.streakDays = 5;

    await saveElectronFsState(snapshot, tempDir);
    const loaded = await loadElectronFsState(tempDir);
    expect(loaded).toEqual(snapshot);

    // Ensure no stray .tmp files were left behind
    const files = await fs.readdir(tempDir);
    expect(files.some((f) => f.endsWith('.tmp'))).toBe(false);

    // Binary file round-trip
    const payload = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x10, 0x20, 0x30]);
    const savedMeta = await saveBinaryFile('take-001', payload, 'audio/wav', tempDir);
    expect(savedMeta.key).toBe('take-001');

    const loadedBlob = await loadBinaryFile('take-001', tempDir);
    expect(loadedBlob).not.toBeNull();
    expect(loadedBlob!.mimeType).toBe('audio/wav');
    expect(Array.from(loadedBlob!.data)).toEqual(Array.from(payload));

    await deleteBinaryFile('take-001', tempDir);
    expect(await loadBinaryFile('take-001', tempDir)).toBeNull();
  });
});

describe('browserStorage adapter', () => {
  beforeEach(() => {
    window.localStorage.clear();
    clearBrowserMemoryFallback();
    delete window.cantioAPI;
  });

  it('round-trips CantioStateSnapshot via localStorage', async () => {
    const storage = createBrowserStorage();
    expect(storage.isElectron).toBe(false);
    expect(await storage.loadState()).toBeNull();

    const snapshot = createDefaultStateSnapshot('2026-12-09T11:00:00.000Z');
    snapshot.profile.displayName = 'Clara';
    snapshot.settings.notation = 'solfege';

    await storage.saveState(snapshot);
    expect(window.localStorage.getItem(BROWSER_STATE_STORAGE_KEY)).toBeTruthy();

    const loaded = await storage.loadState();
    expect(loaded).toEqual(snapshot);

    const platform = await storage.getPlatformInfo();
    expect(platform.isElectron).toBe(false);
    expect(['dark', 'light']).toContain(platform.systemTheme);
  });

  it('round-trips binary assets with automatic in-memory fallback when IndexedDB is unavailable', async () => {
    const storage = createBrowserStorage();
    const bytes = new Uint8Array([1, 2, 3, 250, 255]);

    await storage.saveBinary('recording-alpha', bytes, 'audio/webm');
    // Mutating caller buffer must not mutate stored copy
    bytes[0] = 99;

    const loaded = await storage.loadBinary('recording-alpha');
    expect(loaded).not.toBeNull();
    expect(loaded!.mimeType).toBe('audio/webm');
    expect(Array.from(loaded!.data)).toEqual([1, 2, 3, 250, 255]);

    await storage.deleteBinary('recording-alpha');
    expect(await storage.loadBinary('recording-alpha')).toBeNull();
  });

  it('createStorageAdapter selects browser vs Electron based on window.cantioAPI', () => {
    delete window.cantioAPI;
    expect(createStorageAdapter().isElectron).toBe(false);

    window.cantioAPI = makeMockElectronAPI();
    expect(createStorageAdapter().isElectron).toBe(true);
    delete window.cantioAPI;
  });
});

describe('electronStorage adapter', () => {
  it('delegates all state, binary, and platform operations to CantioElectronAPI', async () => {
    const state = createDefaultStateSnapshot('2026-12-09T12:00:00.000Z');
    const binaryBytes = new Uint8Array([9, 8, 7, 6]);

    const mockApi = makeMockElectronAPI({
      loadState: vi.fn().mockResolvedValue(state),
      loadBinaryFile: vi.fn().mockResolvedValue({ data: binaryBytes, mimeType: 'audio/mpeg' }),
    });

    const adapter = createElectronStorage(mockApi);
    expect(adapter.isElectron).toBe(true);

    expect(await adapter.loadState()).toEqual(state);
    expect(mockApi.loadState).toHaveBeenCalledTimes(1);

    await adapter.saveState(state);
    expect(mockApi.saveState).toHaveBeenCalledWith(state);

    await adapter.saveBinary('song-1', binaryBytes, 'audio/mpeg');
    expect(mockApi.saveBinaryFile).toHaveBeenCalledWith('song-1', binaryBytes, 'audio/mpeg');

    const loadedBin = await adapter.loadBinary('song-1');
    expect(loadedBin).not.toBeNull();
    expect(loadedBin!.mimeType).toBe('audio/mpeg');
    expect(Array.from(loadedBin!.data)).toEqual([9, 8, 7, 6]);

    await adapter.deleteBinary('song-1');
    expect(mockApi.deleteBinaryFile).toHaveBeenCalledWith('song-1');

    const platform = await adapter.getPlatformInfo();
    expect(platform.isElectron).toBe(true);
    expect(platform.platform).toBe('darwin');
  });

  it('throws clear errors when Electron IPC reports failure', async () => {
    const failingApi = makeMockElectronAPI({
      saveState: vi.fn().mockResolvedValue({ ok: false, error: 'Disk full' }),
      saveBinaryFile: vi
        .fn()
        .mockResolvedValue({ ok: false, key: '../bad', error: 'Path traversal rejected' }),
    });

    const adapter = createElectronStorage(failingApi);
    await expect(adapter.saveState(createDefaultStateSnapshot())).rejects.toThrow('Disk full');
    await expect(
      adapter.saveBinary('../bad', new Uint8Array([1]), 'audio/wav'),
    ).rejects.toThrow('Path traversal rejected');
  });
});

describe('backup export/import validation', () => {
  it('round-trips a full CantioStateSnapshot via createBackupData / serializeBackup / parseAndValidateBackup', () => {
    const base = createDefaultStateSnapshot('2026-12-09T10:00:00.000Z');
    const withRange = applyVocalRangeUpdate(base, makeSampleRange());
    const { nextState } = applyRecordSession(withRange, {
      mode: 'ear',
      title: 'Fifths Drill',
      durationSec: 180,
      score: 91,
      pitchAccuracyPct: 90,
      meanBiasCents: 3,
      dateIso: '2026-12-09T10:30:00.000Z',
    });

    const envelope = createBackupData(nextState);
    expect(envelope.app).toBe('Cantio');
    expect(envelope.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);

    const json = serializeBackup(nextState);
    const parsed = parseAndValidateBackup(json);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.state.profile.range?.voiceType).toBe('Baritone');
      expect(parsed.state.sessions).toHaveLength(1);
      expect(parsed.state.profile.streakDays).toBe(1);
    }
  });

  it('merges missing default fields cleanly for partial / older backups', () => {
    const partialBackup = JSON.stringify({
      app: 'Cantio',
      schemaVersion: 1,
      exportedAt: '2026-01-01T00:00:00.000Z',
      state: {
        profile: {
          displayName: 'Maya',
          streakDays: 3,
        },
        settings: {
          theme: 'light',
          audio: {
            noiseGateDb: -40,
          },
        },
      },
    });

    const parsed = parseAndValidateBackup(partialBackup);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.state.profile.displayName).toBe('Maya');
      expect(parsed.state.profile.streakDays).toBe(3);
      expect(parsed.state.profile.intervalStats).toEqual({});
      expect(parsed.state.profile.completedMilestones).toEqual([]);
      expect(parsed.state.profile.rangeHistory).toEqual([]);
      expect(parsed.state.settings.theme).toBe('light');
      expect(parsed.state.settings.notation).toBe(DEFAULT_APP_SETTINGS.notation);
      expect(parsed.state.settings.audio.noiseGateDb).toBe(-40);
      expect(parsed.state.settings.audio.rawVoiceMode).toBe(DEFAULT_AUDIO_SETTINGS.rawVoiceMode);
      expect(parsed.state.sessions).toEqual([]);
      expect(parsed.state.recordings).toEqual([]);
      expect(parsed.state.customSongs).toEqual([]);
      expect(parsed.state.dailyWorkoutCompletion).toEqual({});
    }
  });

  it('rejects malformed JSON, non-Cantio files, future versions, and corrupted types', () => {
    expect(parseAndValidateBackup('')).toMatchObject({ ok: false });
    expect(parseAndValidateBackup('{ not json')).toMatchObject({ ok: false });
    expect(parseAndValidateBackup('[]')).toMatchObject({ ok: false });
    expect(parseAndValidateBackup(JSON.stringify({ app: 'OtherApp', schemaVersion: 1, state: {} }))).toMatchObject({
      ok: false,
    });
    expect(
      parseAndValidateBackup(
        JSON.stringify({ app: 'Cantio', schemaVersion: CURRENT_SCHEMA_VERSION + 1, state: {} }),
      ),
    ).toMatchObject({ ok: false });
    expect(
      parseAndValidateBackup(JSON.stringify({ app: 'Cantio', schemaVersion: 1, state: null })),
    ).toMatchObject({ ok: false });
    expect(
      parseAndValidateBackup(
        JSON.stringify({ app: 'Cantio', schemaVersion: 1, state: { sessions: 'corrupt' } }),
      ),
    ).toMatchObject({ ok: false });
    expect(
      parseAndValidateBackup(
        JSON.stringify({ app: 'Cantio', schemaVersion: 1, state: { profile: 42 } }),
      ),
    ).toMatchObject({ ok: false });
  });
});

describe('store state reducers', () => {
  it('updates vocal range, appends to rangeHistory, and marks the range milestone', () => {
    const initial = createDefaultStateSnapshot('2026-12-09T08:00:00.000Z');
    const firstRange = makeSampleRange({
      lowMidi: 46,
      highMidi: 68,
      calibratedAt: '2026-12-09T09:00:00.000Z',
    });
    const secondRange = makeSampleRange({
      lowMidi: 45,
      highMidi: 70,
      calibratedAt: '2026-12-15T09:00:00.000Z',
    });

    const s1 = applyVocalRangeUpdate(initial, firstRange);
    expect(s1.profile.range).toEqual(firstRange);
    expect(s1.profile.rangeHistory).toEqual([
      { dateIso: '2026-12-09T09:00:00.000Z', lowMidi: 46, highMidi: 68 },
    ]);
    expect(DEFAULT_RANGE_MILESTONE_ID).toBe('ms-1-range');
    expect(s1.profile.completedMilestones).toContain(DEFAULT_RANGE_MILESTONE_ID);
    expect(s1.profile.milestoneBestScores?.[DEFAULT_RANGE_MILESTONE_ID]).toBe(100);

    const s2 = applyVocalRangeUpdate(s1, secondRange);
    expect(s2.profile.rangeHistory).toHaveLength(2);
    expect(s2.profile.completedMilestones.filter((m) => m === DEFAULT_RANGE_MILESTONE_ID)).toHaveLength(1);
  });

  it('tracks practice streaks accurately across same-day, consecutive, gap, and backdated sessions', () => {
    expect(computeNextStreak(null, 0, '2026-12-09T10:00:00Z')).toEqual({
      streakDays: 1,
      lastPracticeDate: '2026-12-09',
    });
    expect(computeNextStreak('2026-12-09', 1, '2026-12-09T20:00:00Z')).toEqual({
      streakDays: 1,
      lastPracticeDate: '2026-12-09',
    });
    expect(computeNextStreak('2026-12-09', 1, '2026-12-10T08:00:00Z')).toEqual({
      streakDays: 2,
      lastPracticeDate: '2026-12-10',
    });
    expect(computeNextStreak('2026-12-10', 2, '2026-12-12T08:00:00Z')).toEqual({
      streakDays: 1,
      lastPracticeDate: '2026-12-12',
    });
    expect(computeNextStreak('2026-12-12', 4, '2026-12-10T08:00:00Z')).toEqual({
      streakDays: 4,
      lastPracticeDate: '2026-12-12',
    });
  });

  it('aggregates intervalStats running averages, totalPracticeMinutes, and milestone mastery', () => {
    const initial = createDefaultStateSnapshot('2026-12-09T08:00:00.000Z');

    const r1 = applyRecordSession(initial, {
      mode: 'ear',
      title: 'Interval Drill #1',
      durationSec: 90,
      score: 68,
      pitchAccuracyPct: 65,
      meanBiasCents: -10,
      dateIso: '2026-12-09T09:00:00.000Z',
      milestoneId: 'ch3-thirds-fifths',
      intervalResults: [
        { intervalKey: 'asc-7', semitones: 7, label: 'Perfect 5th ↑', accurate: true, centsError: 8 },
        { intervalKey: 'asc-7', semitones: 7, label: 'Perfect 5th ↑', accurate: false, centsError: -28 },
        { intervalKey: 'asc-4', semitones: 4, label: 'Major 3rd ↑', accurate: true, centsError: 4 },
      ],
    });

    expect(r1.nextState.profile.totalPracticeMinutes).toBe(1.5);
    expect(r1.nextState.profile.streakDays).toBe(1);
    expect(r1.nextState.profile.milestoneBestScores?.['ch3-thirds-fifths']).toBe(68);
    expect(r1.nextState.profile.completedMilestones).not.toContain('ch3-thirds-fifths');
    expect(r1.nextState.profile.intervalStats['asc-7']).toMatchObject({
      attempts: 2,
      hits: 1,
      accuracyPct: 50,
      avgCentsError: -10,
    });

    // Second session next day masters the milestone and updates running average
    const r2 = applyRecordSession(r1.nextState, {
      mode: 'ear',
      title: 'Interval Drill #2',
      durationSec: 120,
      score: 88,
      pitchAccuracyPct: 90,
      meanBiasCents: 2,
      dateIso: '2026-12-10T09:00:00.000Z',
      milestoneId: 'ch3-thirds-fifths',
      intervalResults: [
        { intervalKey: 'asc-7', semitones: 7, label: 'Perfect 5th ↑', accurate: true, centsError: 5 },
      ],
    });

    expect(r2.nextState.profile.streakDays).toBe(2);
    expect(r2.nextState.profile.totalPracticeMinutes).toBe(3.5);
    expect(r2.nextState.profile.milestoneBestScores?.['ch3-thirds-fifths']).toBe(88);
    expect(r2.nextState.profile.completedMilestones).toContain('ch3-thirds-fifths');
    expect(r2.nextState.profile.intervalStats['asc-7']).toMatchObject({
      attempts: 3,
      hits: 2,
      accuracyPct: 66.7,
      avgCentsError: -5,
    });
    expect(r2.nextState.sessions).toHaveLength(2);
  });

  it('handles custom songs, recordings, workout stages, settings, and resetAllProgress', () => {
    let state = createDefaultStateSnapshot('2026-12-09T08:00:00.000Z');
    state = applySettingsUpdate(state, { theme: 'light', difficulty: 'strict' });
    state = applyAudioSettingsUpdate(state, { noiseGateDb: -38, simulatedVoiceMode: true });
    expect(state.settings.theme).toBe('light');
    expect(state.settings.difficulty).toBe('strict');
    expect(state.settings.audio.noiseGateDb).toBe(-38);
    expect(state.settings.audio.simulatedVoiceMode).toBe(true);
    expect(state.settings.audio.rawVoiceMode).toBe(true);

    // Custom songs CRUD
    const song = makeSampleSong();
    state = applyUpsertCustomSong(state, song);
    expect(state.customSongs).toHaveLength(1);
    state = applyUpdateCustomSong(state, song.id, { title: 'Renamed Ballad', bpm: 96 });
    expect(state.customSongs[0].title).toBe('Renamed Ballad');
    expect(state.customSongs[0].bpm).toBe(96);

    // Recordings CRUD
    const rec = makeSampleRecording();
    state = applyUpsertRecording(state, rec);
    expect(state.recordings).toHaveLength(1);

    // Workout stage completion (deduplicated)
    state = applyMarkWorkoutStageComplete(state, '2026-12-09', 'stage-warmup');
    state = applyMarkWorkoutStageComplete(state, '2026-12-09', 'stage-warmup');
    state = applyMarkWorkoutStageComplete(state, '2026-12-09', 'stage-drill');
    expect(state.dailyWorkoutCompletion?.['2026-12-09']).toEqual(['stage-warmup', 'stage-drill']);

    // Reset all progress clears profile/sessions/recordings/workouts but preserves settings & customSongs
    state = applyVocalRangeUpdate(state, makeSampleRange());
    const reset = applyResetAllProgress(state);
    expect(reset.profile.range).toBeNull();
    expect(reset.profile.completedMilestones).toEqual([]);
    expect(reset.sessions).toEqual([]);
    expect(reset.recordings).toEqual([]);
    expect(reset.dailyWorkoutCompletion).toEqual({});
    expect(reset.settings.theme).toBe('light');
    expect(reset.customSongs).toHaveLength(1);

    // Deleting song & recording directly
    const afterDeleteSong = applyDeleteCustomSong(state, song.id);
    expect(afterDeleteSong.customSongs).toHaveLength(0);
    const afterDeleteRec = applyDeleteRecording(state, rec.id);
    expect(afterDeleteRec.recordings).toHaveLength(0);
  });
});

describe('CantioProvider React store integration', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    window.localStorage.clear();
    clearBrowserMemoryFallback();
    delete window.cantioAPI;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    delete window.cantioAPI;
  });

  it('hydrates state, syncs data-theme, persists recordings/songs, handles navContext & backup import/export', async () => {
    const storage: StorageAdapter = createBrowserStorage();
    const initialPersisted = createDefaultStateSnapshot('2026-12-09T08:00:00.000Z');
    initialPersisted.profile.displayName = 'Noah';
    await storage.saveState(initialPersisted);

    let capturedStore: CantioStoreContextValue | null = null;
    function Inspector() {
      capturedStore = useCantioStore();
      return React.createElement('div', { 'data-testid': 'view' }, capturedStore.activeView);
    }

    await act(async () => {
      root.render(
        React.createElement(CantioProvider, { adapter: storage }, React.createElement(Inspector)),
      );
    });

    // Wait for async hydration microtasks
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(capturedStore).not.toBeNull();
    expect(capturedStore!.hydrated).toBe(true);
    expect(capturedStore!.state.profile.displayName).toBe('Noah');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');

    // Theme switch updates DOM attribute
    await act(async () => {
      capturedStore!.updateSettings({ theme: 'light' });
    });
    expect(capturedStore!.resolvedTheme).toBe('light');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');

    // Deep-link navigation
    await act(async () => {
      capturedStore!.setActiveView('singalong', { songId: 'amazing-grace', autoStart: true });
    });
    expect(capturedStore!.activeView).toBe('singalong');
    expect(capturedStore!.navContext).toEqual({ songId: 'amazing-grace', autoStart: true });

    // Save + load + delete recording with binary Blob
    const rec = makeSampleRecording({ id: 'rec-live', audioBlobKey: 'blob-live' });
    const audioBytes = new Uint8Array([11, 22, 33, 44]);
    const audioBlob = new Blob([audioBytes], { type: 'audio/webm' });

    await act(async () => {
      await capturedStore!.saveRecording(rec, audioBlob);
    });
    expect(capturedStore!.state.recordings).toHaveLength(1);

    const loadedBlob = await capturedStore!.loadRecordingBlob('blob-live');
    expect(loadedBlob).not.toBeNull();
    expect(loadedBlob!.size).toBe(4);

    await act(async () => {
      await capturedStore!.deleteRecording('rec-live');
    });
    expect(capturedStore!.state.recordings).toHaveLength(0);
    expect(await capturedStore!.loadRecordingBlob('blob-live')).toBeNull();

    // Custom song with binary audio + delete cleans up binary asset
    const song = makeSampleSong({ id: 'song-bin', audioFileId: 'song-bin-audio' });
    await act(async () => {
      await capturedStore!.addCustomSong(song, {
        data: new Uint8Array([77, 88, 99]),
        mimeType: 'audio/mpeg',
      });
    });
    expect(capturedStore!.state.customSongs).toHaveLength(1);
    const loadedSongAsset = await capturedStore!.loadBinaryAsset('song-bin-audio');
    expect(loadedSongAsset?.mimeType).toBe('audio/mpeg');
    expect(Array.from(loadedSongAsset!.data)).toEqual([77, 88, 99]);

    await act(async () => {
      await capturedStore!.deleteCustomSong('song-bin');
    });
    expect(await capturedStore!.loadBinaryAsset('song-bin-audio')).toBeNull();

    // Export and re-import backup JSON
    await act(async () => {
      capturedStore!.setVocalRange(makeSampleRange());
    });
    let exported: { ok: boolean; json: string; filePath?: string } = { ok: false, json: '' };
    await act(async () => {
      exported = await capturedStore!.exportBackupJson();
    });
    expect(exported.ok).toBe(true);

    await act(async () => {
      capturedStore!.resetAllProgress();
    });
    expect(capturedStore!.state.profile.range).toBeNull();

    let importRes: { ok: boolean; error?: string } = { ok: false };
    await act(async () => {
      importRes = await capturedStore!.importBackupJson(exported.json);
    });
    expect(importRes.ok).toBe(true);
    expect(capturedStore!.state.profile.range?.voiceType).toBe('Baritone');

    // Invalid import rejected cleanly
    let badRes: { ok: boolean; error?: string } = { ok: true };
    await act(async () => {
      badRes = await capturedStore!.importBackupJson('{"bad":true}');
    });
    expect(badRes.ok).toBe(false);
  });

  it('subscribes to Electron onThemeChanged and onNavigateShortcut listeners and unsubscribes on unmount', async () => {
    let themeCb: ((theme: 'dark' | 'light') => void) | null = null;
    let navCb: ((view: 'settings') => void) | null = null;
    const unsubTheme = vi.fn();
    const unsubNav = vi.fn();

    window.cantioAPI = makeMockElectronAPI({
      onThemeChanged: vi.fn((cb) => {
        themeCb = cb;
        return unsubTheme;
      }),
      onNavigateShortcut: vi.fn((cb) => {
        navCb = cb as (view: 'settings') => void;
        return unsubNav;
      }),
    });

    let capturedStore: CantioStoreContextValue | null = null;
    function Inspector() {
      capturedStore = useCantioStore();
      return null;
    }

    await act(async () => {
      root.render(React.createElement(CantioProvider, null, React.createElement(Inspector)));
    });
    await act(async () => {
      await Promise.resolve();
    });

    // Switch theme mode to 'system' and trigger nativeTheme change from Electron
    await act(async () => {
      capturedStore!.updateSettings({ theme: 'system' });
    });
    await act(async () => {
      themeCb?.('light');
    });
    expect(capturedStore!.resolvedTheme).toBe('light');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');

    // Trigger menu shortcut navigation
    await act(async () => {
      navCb?.('settings');
    });
    expect(capturedStore!.activeView).toBe('settings');

    // Unmount cleans up subscriptions
    await act(async () => {
      root.unmount();
    });
    expect(unsubTheme).toHaveBeenCalledTimes(1);
    expect(unsubNav).toHaveBeenCalledTimes(1);
  });
});
