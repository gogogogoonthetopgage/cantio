import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Database,
  Download,
  Headphones,
  Mic,
  MicOff,
  Monitor,
  Moon,
  Radio,
  RefreshCw,
  ShieldCheck,
  Sliders,
  Sun,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  DifficultyPreset,
  MicDevice,
  MicPermissionStatus,
  PitchNotation,
  ThemeMode,
} from '../types/models';
import type { SharedAudioProps } from './EarTrainingView';
import { getMicEngine } from '../audio';
import { useCantioStore } from '../storage';
import { LevelMeter } from '../components';
import './song-views.css';

const THEME_OPTIONS: Array<{
  id: string;
  value: ThemeMode;
  label: string;
  icon: React.ComponentType<{ size?: number }>;
}> = [
  { id: 'theme-system', value: 'system', label: 'System', icon: Monitor },
  { id: 'theme-dark', value: 'dark', label: 'Dark', icon: Moon },
  { id: 'theme-light', value: 'light', label: 'Light', icon: Sun },
];

const NOTATION_OPTIONS: Array<{ value: PitchNotation; label: string }> = [
  { value: 'note', label: 'Notes (C4)' },
  { value: 'solfege', label: 'Solfege (Do-Re-Mi)' },
  { value: 'degree', label: 'Degrees (1-2-3)' },
];

const DIFFICULTY_OPTIONS: Array<{ value: DifficultyPreset; label: string }> = [
  { value: 'beginner', label: 'Beginner (±40¢)' },
  { value: 'standard', label: 'Standard (±25¢)' },
  { value: 'strict', label: 'Strict (±15¢)' },
];

const COUNT_IN_OPTIONS = [0, 2, 4] as const;

export const SettingsView: React.FC<SharedAudioProps> = ({
  micLevel,
  micActive,
  audioError,
  startAudioInput,
  stopAudioInput,
}) => {
  const {
    state,
    resolvedTheme,
    platformInfo,
    updateSettings,
    updateAudioSettings,
    updateProfile,
    exportBackupJson,
    importBackupJson,
    resetAllProgress,
    showToast,
  } = useCantioStore();

  const [devices, setDevices] = useState<MicDevice[]>([]);
  const [micPermission, setMicPermission] = useState<MicPermissionStatus>('unknown');
  const [confirmReset, setConfirmReset] = useState(false);
  const [simTestActive, setSimTestActive] = useState(false);

  const backupInputRef = useRef<HTMLInputElement | null>(null);

  const refreshDevices = useCallback(async () => {
    const list = await getMicEngine().listInputDevices();
    setDevices(list);
  }, []);

  useEffect(() => {
    void refreshDevices();
    const unsub = getMicEngine().onDevicesChange((next) => setDevices(next));
    return () => {
      unsub();
    };
  }, [refreshDevices]);

  // Query macOS Electron microphone permission status when running in Electron
  useEffect(() => {
    if (!platformInfo.isElectron || !window.cantioAPI?.getMicPermissionStatus) return;
    let cancelled = false;
    void window.cantioAPI
      .getMicPermissionStatus()
      .then((status) => {
        if (!cancelled) setMicPermission(status);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [platformInfo.isElectron]);

  // Clean up test tone on unmount or when simulated voice turns off
  useEffect(() => {
    if (!state.settings.audio.simulatedVoiceMode && simTestActive) {
      setSimTestActive(false);
      getMicEngine().setSimulatedTarget(null);
    }
  }, [state.settings.audio.simulatedVoiceMode, simTestActive]);

  useEffect(() => {
    return () => {
      getMicEngine().setSimulatedTarget(null);
    };
  }, []);

  const handleRequestMacMicPermission = async () => {
    if (!window.cantioAPI?.requestMicPermission) return;
    const granted = await window.cantioAPI.requestMicPermission();
    const nextStatus = await window.cantioAPI.getMicPermissionStatus().catch(() =>
      granted ? ('granted' as const) : ('denied' as const),
    );
    setMicPermission(nextStatus);
    if (granted) {
      showToast('Microphone permission granted.', 'success');
      await refreshDevices();
    } else {
      showToast(
        'Microphone access was denied. Enable Cantio in macOS System Settings → Privacy & Security → Microphone.',
        'warning',
      );
    }
  };

  const handleToggleSimulatedVoice = () => {
    const next = !state.settings.audio.simulatedVoiceMode;
    updateAudioSettings({ simulatedVoiceMode: next });
    if (!next) {
      setSimTestActive(false);
      getMicEngine().setSimulatedTarget(null);
    }
  };

  const handleToggleSimTestTone = async () => {
    if (simTestActive) {
      getMicEngine().setSimulatedTarget(null);
      setSimTestActive(false);
      return;
    }
    if (!micActive) {
      await startAudioInput();
    }
    getMicEngine().setSimulatedTarget(69); // A4 (440 Hz)
    setSimTestActive(true);
  };

  const handleImportBackupClick = async () => {
    if (window.cantioAPI?.importJsonDialog) {
      await importBackupJson();
      return;
    }
    backupInputRef.current?.click();
  };

  const handleBackupFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const text = await file.text();
    await importBackupJson(text);
  };

  const storageLocationLabel = platformInfo.isElectron
    ? platformInfo.userDataPath || '~/Library/Application Support/Cantio/'
    : 'Browser Local Storage (IndexedDB + localStorage)';

  const audio = state.settings.audio;

  return (
    <div className="view-root" data-view="settings">
      <input
        ref={backupInputRef}
        id="input-import-backup"
        type="file"
        accept=".json,application/json"
        className="hidden-file-input"
        onChange={(e) => void handleBackupFileSelected(e)}
      />

      <header className="page-header">
        <div className="page-header-meta">
          <span className="page-eyebrow">Studio Preferences</span>
          <h1 className="page-title">Settings</h1>
          <p className="page-subtitle">
            Configure microphone calibration, headphone monitoring, Simulated Voice Mode for
            mic-free demos, appearance, and offline local backups.
          </p>
        </div>

        <div className="page-actions">
          <button
            type="button"
            className={`btn btn-sm ${micActive ? 'btn-secondary' : 'btn-primary'}`}
            onClick={() => (micActive ? stopAudioInput() : void startAudioInput())}
          >
            {micActive ? <MicOff size={14} /> : <Mic size={14} />}
            {micActive ? 'Stop Live Input' : 'Start Live Input'}
          </button>
        </div>
      </header>

      {audioError && (
        <div className="callout callout-off">
          <AlertTriangle size={16} className="text-off" />
          <span>{audioError}</span>
        </div>
      )}

      <div className="settings-grid">
        {/* Card 1: Audio & Microphone */}
        <section className="studio-card" aria-label="Audio and microphone settings">
          <div className="studio-card-header">
            <div className="row-sm">
              <Mic size={16} className="text-accent" />
              <h2 className="studio-card-title">Audio &amp; Microphone</h2>
            </div>
            <span
              className={`badge ${
                micActive
                  ? audio.simulatedVoiceMode
                    ? 'badge-accent'
                    : 'badge-good'
                  : 'badge-neutral'
              }`}
            >
              {micActive
                ? audio.simulatedVoiceMode
                  ? 'Sim Voice Active'
                  : 'Mic Live'
                : 'Input Idle'}
            </span>
          </div>

          {/* macOS Electron Microphone Permission */}
          {platformInfo.isElectron && (
            <div className="callout callout-info row-between row-wrap">
              <div className="row-sm">
                <ShieldCheck size={16} className="text-accent" />
                <div className="stack-sm" style={{ gap: 2 }}>
                  <strong>macOS Microphone Permission</strong>
                  <span className="field-hint">
                    Current status: <span className="mono">{micPermission}</span>
                  </span>
                </div>
              </div>
              {micPermission !== 'granted' && (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => void handleRequestMacMicPermission()}
                >
                  Request Access
                </button>
              )}
            </div>
          )}

          {/* Input Device Selector */}
          <div className="field-group">
            <div className="row-between">
              <label className="field-label" htmlFor="select-mic-device">
                Input Microphone
              </label>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => void refreshDevices()}
              >
                <RefreshCw size={12} />
                Refresh
              </button>
            </div>
            <select
              id="select-mic-device"
              className="select-input"
              value={audio.deviceId}
              onChange={(e) => updateAudioSettings({ deviceId: e.target.value })}
            >
              <option value="default">System Default Microphone</option>
              {devices
                .filter((d) => d.deviceId !== 'default')
                .map((d) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label}
                  </option>
                ))}
            </select>
          </div>

          {/* Live Level Meter & Noise Gate */}
          <LevelMeter
            level={micLevel}
            noiseGateDb={audio.noiseGateDb}
            onNoiseGateChange={(db) => updateAudioSettings({ noiseGateDb: db })}
            label="Microphone Input & Noise Gate"
          />

          <div className="slider-row">
            <label className="slider-row-label" htmlFor="slider-noise-gate">
              Noise Gate
            </label>
            <input
              id="slider-noise-gate"
              type="range"
              min={-60}
              max={-20}
              step={1}
              value={Math.round(audio.noiseGateDb)}
              onChange={(e) => updateAudioSettings({ noiseGateDb: Number(e.target.value) })}
            />
            <span className="slider-row-value">{Math.round(audio.noiseGateDb)} dB</span>
          </div>

          <div className="section-divider" />

          {/* Raw Singing Mode vs Speaker Mode */}
          <div className="settings-row">
            <div className="settings-row-info">
              <span className="settings-row-title">Input Processing Profile</span>
              <span className="settings-row-desc">
                Raw Singing Mode disables browser noise suppression &amp; AGC so sustained vowels
                stay intact (recommended with headphones). Speaker Mode enables echo cancellation.
              </span>
            </div>
          </div>

          <div className="segmented-control" role="group" aria-label="Microphone processing mode">
            <button
              id="btn-mode-raw-voice"
              type="button"
              className={`segmented-option${audio.rawVoiceMode && !audio.speakerEchoCancel ? ' active' : ''}`}
              onClick={() =>
                updateAudioSettings({ rawVoiceMode: true, speakerEchoCancel: false })
              }
            >
              Raw Singing (Headphones)
            </button>
            <button
              id="btn-mode-speaker-aec"
              type="button"
              className={`segmented-option${audio.speakerEchoCancel ? ' active' : ''}`}
              onClick={() =>
                updateAudioSettings({ rawVoiceMode: false, speakerEchoCancel: true })
              }
            >
              Speaker Mode (Echo Cancel)
            </button>
          </div>

          <div className="section-divider" />

          {/* Headphone Vocal Monitor */}
          <div className="settings-row">
            <div className="settings-row-info">
              <span className="settings-row-title row-sm">
                <Headphones size={14} className="text-accent" />
                Headphone Vocal Monitor
              </span>
              <span className="settings-row-desc">
                Low-latency vocal foldback with subtle studio room ambiance.
              </span>
            </div>
            <button
              id="toggle-headphone-monitor"
              type="button"
              role="switch"
              aria-checked={audio.headphoneMonitor}
              aria-label="Toggle Headphone Vocal Monitor"
              className="toggle-switch-btn"
              onClick={() =>
                updateAudioSettings({ headphoneMonitor: !audio.headphoneMonitor })
              }
            >
              <span className={`toggle-track${audio.headphoneMonitor ? ' checked' : ''}`}>
                <span className="toggle-thumb" />
              </span>
            </button>
          </div>

          <div className="slider-row">
            <label className="slider-row-label" htmlFor="slider-monitor-vol">
              Monitor Level
            </label>
            <input
              id="slider-monitor-vol"
              type="range"
              min={0}
              max={100}
              step={1}
              disabled={!audio.headphoneMonitor}
              value={Math.round(audio.monitorVolume * 100)}
              onChange={(e) =>
                updateAudioSettings({ monitorVolume: Number(e.target.value) / 100 })
              }
            />
            <span className="slider-row-value">{Math.round(audio.monitorVolume * 100)}%</span>
          </div>

          <div className="callout callout-warn">
            <AlertTriangle size={16} className="text-close" style={{ flexShrink: 0, marginTop: 1 }} />
            <span>
              <strong>Headphones Required:</strong> Keep Headphone Vocal Monitor off when using
              laptop or studio speakers to prevent acoustic feedback howling.
            </span>
          </div>
        </section>

        {/* Column 2: Simulated Voice + Coaching/Appearance + Local Data */}
        <div className="stack">
          {/* Card 2: Simulated Voice Mode */}
          <section className="studio-card" aria-label="Simulated voice mode settings">
            <div className="studio-card-header">
              <div className="row-sm">
                <Radio size={16} className="text-accent" />
                <h2 className="studio-card-title">Simulated Voice Mode (Mic-Free Testing)</h2>
              </div>
              <button
                id="toggle-simulated-voice"
                type="button"
                role="switch"
                aria-checked={audio.simulatedVoiceMode}
                aria-label="Toggle Simulated Voice Mode"
                className="toggle-switch-btn"
                onClick={handleToggleSimulatedVoice}
              >
                <span className={`toggle-track${audio.simulatedVoiceMode ? ' checked' : ''}`}>
                  <span className="toggle-thumb" />
                </span>
              </button>
            </div>

            <p className="field-hint">
              Synthesizes realistic harmonic vocal waveforms directly into Cantio’s YIN pitch
              detector so you can preview live pitch highways, ear drills, and sing-along scoring
              without a physical microphone.
            </p>

            <div className="slider-row">
              <label className="slider-row-label" htmlFor="slider-sim-accuracy">
                Accuracy Offset
              </label>
              <input
                id="slider-sim-accuracy"
                type="range"
                min={-40}
                max={40}
                step={1}
                value={Math.round(audio.simulatedAccuracyCents)}
                onChange={(e) =>
                  updateAudioSettings({ simulatedAccuracyCents: Number(e.target.value) })
                }
              />
              <span className="slider-row-value">
                {audio.simulatedAccuracyCents > 0 ? '+' : ''}
                {Math.round(audio.simulatedAccuracyCents)}¢
              </span>
            </div>

            <div className="settings-row">
              <div className="settings-row-info">
                <span className="settings-row-title">Natural Vibrato (5.5 Hz)</span>
                <span className="settings-row-desc">
                  Adds gentle vocal oscillation to verify vibrato-centered scoring.
                </span>
              </div>
              <button
                id="toggle-sim-vibrato"
                type="button"
                role="switch"
                aria-checked={audio.simulatedVibrato}
                aria-label="Toggle simulated voice vibrato"
                className="toggle-switch-btn"
                onClick={() =>
                  updateAudioSettings({ simulatedVibrato: !audio.simulatedVibrato })
                }
              >
                <span className={`toggle-track${audio.simulatedVibrato ? ' checked' : ''}`}>
                  <span className="toggle-thumb" />
                </span>
              </button>
            </div>

            {audio.simulatedVoiceMode && (
              <div className="row-between">
                <span className="field-hint">Test simulated input on the level meter above:</span>
                <button
                  type="button"
                  className={`btn btn-sm ${simTestActive ? 'btn-primary' : 'btn-secondary'}`}
                  onClick={() => void handleToggleSimTestTone()}
                >
                  {simTestActive ? 'Stop Test Tone (A4)' : 'Play Test Tone (A4)'}
                </button>
              </div>
            )}
          </section>

          {/* Card 3: Coaching & Appearance */}
          <section className="studio-card" aria-label="Coaching and appearance settings">
            <div className="studio-card-header">
              <div className="row-sm">
                <Sliders size={16} className="text-accent" />
                <h2 className="studio-card-title">Coaching &amp; Appearance</h2>
              </div>
              <span className="badge badge-neutral">
                Theme: {resolvedTheme === 'dark' ? 'Dark' : 'Light'}
              </span>
            </div>

            <div className="field-group">
              <label className="field-label" htmlFor="input-display-name">
                Vocalist Name
              </label>
              <input
                id="input-display-name"
                type="text"
                className="text-input"
                value={state.profile.displayName}
                onChange={(e) => updateProfile({ displayName: e.target.value })}
                placeholder="Vocalist"
              />
            </div>

            <div className="settings-row row-wrap">
              <div className="settings-row-info">
                <span className="settings-row-title">Studio Theme</span>
                <span className="settings-row-desc">
                  Warm acoustic dark walnut or daylight linen canvas.
                </span>
              </div>
              <div className="segmented-control" role="group" aria-label="Theme mode">
                {THEME_OPTIONS.map((opt) => {
                  const Icon = opt.icon;
                  const active = state.settings.theme === opt.value;
                  return (
                    <button
                      key={opt.id}
                      id={opt.id}
                      type="button"
                      className={`segmented-option${active ? ' active' : ''}`}
                      aria-pressed={active}
                      onClick={() => updateSettings({ theme: opt.value })}
                    >
                      <Icon size={12} />
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="settings-row row-wrap">
              <div className="settings-row-info">
                <span className="settings-row-title">Default Pitch Notation</span>
                <span className="settings-row-desc">
                  Label pitch lanes with scientific notes, movable-Do solfege, or scale degrees.
                </span>
              </div>
              <div className="segmented-control" role="group" aria-label="Pitch notation">
                {NOTATION_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    className={`segmented-option${state.settings.notation === opt.value ? ' active' : ''}`}
                    aria-pressed={state.settings.notation === opt.value}
                    onClick={() => updateSettings({ notation: opt.value })}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="settings-row row-wrap">
              <div className="settings-row-info">
                <span className="settings-row-title">Difficulty Preset</span>
                <span className="settings-row-desc">
                  Controls in-tune cents tolerance across scoring and visual highways.
                </span>
              </div>
              <div className="segmented-control" role="group" aria-label="Difficulty preset">
                {DIFFICULTY_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    className={`segmented-option${state.settings.difficulty === opt.value ? ' active' : ''}`}
                    aria-pressed={state.settings.difficulty === opt.value}
                    onClick={() => updateSettings({ difficulty: opt.value })}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="settings-row">
              <div className="settings-row-info">
                <span className="settings-row-title">In-Key Lane Shading</span>
                <span className="settings-row-desc">
                  Highlight scale tones and tonic rows softly on the pitch highway.
                </span>
              </div>
              <button
                id="toggle-inkey-shading"
                type="button"
                role="switch"
                aria-checked={state.settings.showInKeyShading}
                aria-label="Toggle In-Key Lane Shading"
                className="toggle-switch-btn"
                onClick={() =>
                  updateSettings({ showInKeyShading: !state.settings.showInKeyShading })
                }
              >
                <span className={`toggle-track${state.settings.showInKeyShading ? ' checked' : ''}`}>
                  <span className="toggle-thumb" />
                </span>
              </button>
            </div>

            <div className="settings-row">
              <div className="settings-row-info">
                <span className="settings-row-title">Count-In Beats</span>
                <span className="settings-row-desc">
                  Metronome prep clicks before warmups and sing-along songs begin.
                </span>
              </div>
              <div className="segmented-control" role="group" aria-label="Count-in beats">
                {COUNT_IN_OPTIONS.map((beats) => (
                  <button
                    key={beats}
                    type="button"
                    className={`segmented-option${state.settings.countInBeats === beats ? ' active' : ''}`}
                    aria-pressed={state.settings.countInBeats === beats}
                    onClick={() => updateSettings({ countInBeats: beats })}
                  >
                    {beats === 0 ? 'Off' : `${beats} beats`}
                  </button>
                ))}
              </div>
            </div>
          </section>

          {/* Card 4: Local Data & Backup */}
          <section className="studio-card" aria-label="Local data and backup settings">
            <div className="studio-card-header">
              <div className="row-sm">
                <Database size={16} className="text-accent" />
                <h2 className="studio-card-title">Local Data &amp; Backup</h2>
              </div>
              <span className="badge badge-good">100% Offline</span>
            </div>

            <div className="field-group">
              <span className="field-label">Local Storage Location</span>
              <div className="settings-path-box selectable">{storageLocationLabel}</div>
            </div>

            <div className="row-sm row-wrap">
              <button
                id="btn-export-backup"
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => void exportBackupJson()}
              >
                <Download size={14} />
                Export Backup JSON
              </button>

              <button
                id="btn-import-backup"
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => void handleImportBackupClick()}
              >
                <Upload size={14} />
                Import Backup JSON
              </button>
            </div>

            <div className="section-divider" />

            <div className="row-between row-wrap">
              <div className="settings-row-info">
                <span className="settings-row-title">Reset All Progress</span>
                <span className="settings-row-desc">
                  Clears vocal range history, practice sessions, milestones, and saved recordings.
                </span>
              </div>

              {!confirmReset ? (
                <button
                  id="btn-reset-progress"
                  type="button"
                  className="btn btn-danger btn-sm"
                  onClick={() => setConfirmReset(true)}
                >
                  <Trash2 size={13} />
                  Reset Progress
                </button>
              ) : (
                <div className="row-sm">
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setConfirmReset(false)}
                  >
                    Cancel
                  </button>
                  <button
                    id="btn-confirm-reset"
                    type="button"
                    className="btn btn-danger btn-sm"
                    onClick={() => {
                      resetAllProgress();
                      setConfirmReset(false);
                    }}
                  >
                    Confirm Reset
                  </button>
                </div>
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
