import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Info, AlertTriangle, X, XCircle } from 'lucide-react';
import type { AppView, MicLevelState, PitchSample } from './types/models';
import { getMicEngine } from './audio';
import { useCantioStore } from './storage';
import { Sidebar, type AudioInputStatus } from './components';
import {
  EarTrainingView,
  HomeView,
  PitchStudioView,
  ProgressView,
  RangeFinderView,
  SettingsView,
  SingAlongView,
  WarmupsView,
  type SharedAudioProps,
} from './views';
import './views/song-views.css';

const VIEW_SHORTCUT_ORDER: readonly AppView[] = [
  'home',
  'range',
  'studio',
  'warmups',
  'ear',
  'singalong',
  'progress',
  'settings',
];

const INITIAL_MIC_LEVEL: MicLevelState = {
  rms: 0,
  dbfs: -120,
  peakDbfs: -120,
  clipping: false,
  aboveGate: false,
};

export function App(): React.ReactElement {
  const {
    state,
    hydrated,
    activeView,
    setActiveView,
    toast,
    dismissToast,
    showToast,
  } = useCantioStore();

  const [liveSample, setLiveSample] = useState<PitchSample | null>(null);
  const [micLevel, setMicLevel] = useState<MicLevelState>(INITIAL_MIC_LEVEL);
  const [micActive, setMicActive] = useState(false);
  const [audioError, setAudioError] = useState<string | null>(null);

  const audioSettingsRef = useRef(state.settings.audio);
  audioSettingsRef.current = state.settings.audio;

  const latestPitchRef = useRef<PitchSample | null>(null);
  const latestLevelRef = useRef<MicLevelState>(INITIAL_MIC_LEVEL);
  const pitchDirtyRef = useRef(false);
  const levelDirtyRef = useRef(false);
  const rafIdRef = useRef<number | null>(null);
  const stageScrollRef = useRef<HTMLDivElement | null>(null);

  // Reset main stage scroll position cleanly whenever switching studio views
  useEffect(() => {
    if (stageScrollRef.current) {
      stageScrollRef.current.scrollTop = 0;
    }
  }, [activeView]);

  // Subscribe once to the shared MicEngine and flush live UI telemetry smoothly on rAF
  useEffect(() => {
    const mic = getMicEngine();

    const unsubPitch = mic.onPitch((sample) => {
      latestPitchRef.current = sample;
      pitchDirtyRef.current = true;
    });

    const unsubLevel = mic.onLevel((level) => {
      latestLevelRef.current = level;
      levelDirtyRef.current = true;
    });

    const flushFrame = () => {
      if (pitchDirtyRef.current) {
        pitchDirtyRef.current = false;
        setLiveSample(latestPitchRef.current);
      }
      if (levelDirtyRef.current) {
        levelDirtyRef.current = false;
        setMicLevel(latestLevelRef.current);
      }
      if (typeof requestAnimationFrame === 'function') {
        rafIdRef.current = requestAnimationFrame(flushFrame);
      }
    };

    if (typeof requestAnimationFrame === 'function') {
      rafIdRef.current = requestAnimationFrame(flushFrame);
    }

    return () => {
      unsubPitch();
      unsubLevel();
      if (rafIdRef.current !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      mic.setSimulatedTarget(null);
      mic.stop();
    };
  }, []);

  // Sync audio settings live into MicEngine (handles seamless simulated/hardware switch)
  useEffect(() => {
    if (!hydrated) return;
    const mic = getMicEngine();
    let cancelled = false;

    if (state.settings.audio.simulatedVoiceMode) {
      setAudioError(null);
    }

    void mic
      .updateSettings(state.settings.audio)
      .then(() => {
        if (!cancelled) {
          setMicActive(mic.isRunning());
        }
      })
      .catch((err) => {
        if (!cancelled) {
          const msg =
            err instanceof Error ? err.message : 'Unable to apply microphone settings.';
          setAudioError(msg);
          setMicActive(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [hydrated, state.settings.audio]);

  const startAudioInput = useCallback(async () => {
    setAudioError(null);
    const mic = getMicEngine();
    try {
      await mic.start(audioSettingsRef.current);
      setMicActive(mic.isRunning());
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Microphone access failed. Check macOS permissions or enable Simulated Voice Mode in Settings.';
      setAudioError(msg);
      setMicActive(false);
      showToast(msg, 'error');
    }
  }, [showToast]);

  const stopAudioInput = useCallback(() => {
    const mic = getMicEngine();
    mic.setSimulatedTarget(null);
    mic.stop();
    setMicActive(false);
    setLiveSample(null);
    setMicLevel(INITIAL_MIC_LEVEL);
    latestPitchRef.current = null;
    latestLevelRef.current = INITIAL_MIC_LEVEL;
  }, []);

  const handleToggleAudioInput = useCallback(() => {
    if (micActive) {
      stopAudioInput();
    } else {
      void startAudioInput();
    }
  }, [micActive, stopAudioInput, startAudioInput]);

  // Global keyboard shortcuts: Cmd/Ctrl + 1..8 to switch views (ignored inside text inputs)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      const num = Number.parseInt(e.key, 10);
      if (num >= 1 && num <= VIEW_SHORTCUT_ORDER.length) {
        e.preventDefault();
        setActiveView(VIEW_SHORTCUT_ORDER[num - 1]);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [setActiveView]);

  const audioStatus: AudioInputStatus = useMemo(() => {
    if (audioError) return 'error';
    if (micActive) {
      return state.settings.audio.simulatedVoiceMode ? 'sim-voice' : 'mic-ready';
    }
    return 'mic-off';
  }, [audioError, micActive, state.settings.audio.simulatedVoiceMode]);

  const sharedAudioProps: SharedAudioProps = useMemo(
    () => ({
      liveSample,
      micLevel,
      micActive,
      audioError,
      startAudioInput,
      stopAudioInput,
    }),
    [liveSample, micLevel, micActive, audioError, startAudioInput, stopAudioInput],
  );

  const renderActiveView = () => {
    switch (activeView) {
      case 'home':
        return <HomeView {...sharedAudioProps} />;
      case 'range':
        return <RangeFinderView {...sharedAudioProps} />;
      case 'studio':
        return <PitchStudioView {...sharedAudioProps} />;
      case 'warmups':
        return <WarmupsView {...sharedAudioProps} />;
      case 'ear':
        return <EarTrainingView {...sharedAudioProps} />;
      case 'singalong':
        return <SingAlongView {...sharedAudioProps} />;
      case 'progress':
        return <ProgressView {...sharedAudioProps} />;
      case 'settings':
        return <SettingsView {...sharedAudioProps} />;
      default:
        return <HomeView {...sharedAudioProps} />;
    }
  };

  const toastToneClass =
    toast?.tone === 'success'
      ? 'toast-good'
      : toast?.tone === 'warning'
        ? 'toast-warn'
        : toast?.tone === 'error'
          ? 'toast-error'
          : '';

  return (
    <div className="app-shell">
      <Sidebar
        activeView={activeView}
        onSelectView={(view) => setActiveView(view)}
        vocalRange={state.profile.range}
        audioStatus={audioStatus}
        onToggleAudioInput={handleToggleAudioInput}
        streakDays={state.profile.streakDays}
      />

      <main className="main-stage">
        <div className="app-window-drag-strip titlebar-drag" aria-hidden="true" />
        <div ref={stageScrollRef} className="stage-scroll">
          <div className="stage-container">{renderActiveView()}</div>
        </div>
      </main>

      {toast && (
        <div className="toast-container" role="status" aria-live="polite">
          <div className={`toast ${toastToneClass}`.trim()}>
            {toast.tone === 'success' ? (
              <CheckCircle2 size={16} className="text-good" style={{ flexShrink: 0 }} />
            ) : toast.tone === 'warning' ? (
              <AlertTriangle size={16} className="text-close" style={{ flexShrink: 0 }} />
            ) : toast.tone === 'error' ? (
              <XCircle size={16} className="text-off" style={{ flexShrink: 0 }} />
            ) : (
              <Info size={16} className="text-accent" style={{ flexShrink: 0 }} />
            )}
            <span className="flex-1">{toast.message}</span>
            <button
              type="button"
              className="btn btn-ghost btn-icon"
              style={{ width: 24, height: 24 }}
              onClick={() => dismissToast(toast.id)}
              aria-label="Dismiss notification"
            >
              <X size={13} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
