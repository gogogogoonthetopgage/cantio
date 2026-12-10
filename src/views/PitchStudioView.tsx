import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Mic,
  MicOff,
  Radio,
  Square,
  Trash2,
  Volume2,
  VolumeX,
  Waves,
  X,
} from 'lucide-react';
import type {
  DifficultyPreset,
  MicLevelState,
  PitchNotation,
  PitchSample,
  SavedRecording,
  ScaleType,
  TakeReport,
} from '../types/models';
import {
  RecorderEngine,
  SyncedTakePlayer,
  getMicEngine,
  getSynthEngine,
  type RecordedTakeResult,
} from '../audio';
import { evaluateFreeformTake, formatKeySignature, midiToNoteName } from '../core';
import {
  LevelMeter,
  PianoKeyboard,
  PitchHighwayCanvas,
  TakeReviewModal,
  TunerGauge,
  formatMidiLabel,
  formatTimeMs,
} from '../components';
import { useCantioStore } from '../storage/store';
import './training-views.css';

export interface SharedAudioProps {
  liveSample: PitchSample | null;
  micLevel: MicLevelState;
  micActive: boolean;
  audioError: string | null;
  startAudioInput: () => Promise<void>;
  stopAudioInput: () => void;
}

const KEY_ROOT_OPTIONS: ReadonlyArray<{ pc: number; label: string; droneMidi: number }> = [
  { pc: 0, label: 'C', droneMidi: 48 },
  { pc: 1, label: 'C# / Db', droneMidi: 49 },
  { pc: 2, label: 'D', droneMidi: 50 },
  { pc: 3, label: 'Eb / D#', droneMidi: 51 },
  { pc: 4, label: 'E', droneMidi: 52 },
  { pc: 5, label: 'F', droneMidi: 53 },
  { pc: 6, label: 'F# / Gb', droneMidi: 54 },
  { pc: 7, label: 'G', droneMidi: 55 },
  { pc: 8, label: 'Ab / G#', droneMidi: 56 },
  { pc: 9, label: 'A', droneMidi: 57 },
  { pc: 10, label: 'Bb / A#', droneMidi: 58 },
  { pc: 11, label: 'B', droneMidi: 59 },
];

const SCALE_OPTIONS: ReadonlyArray<{ value: ScaleType; label: string }> = [
  { value: 'major', label: 'Major' },
  { value: 'minor', label: 'Minor' },
  { value: 'dorian', label: 'Dorian' },
  { value: 'pentatonic', label: 'Pentatonic' },
  { value: 'chromatic', label: 'Chromatic' },
];

const NOTATION_OPTIONS: ReadonlyArray<{ value: PitchNotation; label: string }> = [
  { value: 'note', label: 'C4' },
  { value: 'solfege', label: 'Do-Re-Mi' },
  { value: 'degree', label: '1-2-3' },
];

const DIFFICULTY_OPTIONS: ReadonlyArray<{ value: DifficultyPreset; label: string }> = [
  { value: 'beginner', label: 'Beginner' },
  { value: 'standard', label: 'Standard' },
  { value: 'strict', label: 'Strict' },
];

const ROLLING_WINDOW_KEEP_MS = 16_000;

interface StudioReviewState {
  report: TakeReport;
  take: RecordedTakeResult;
  title: string;
  subtitle: string;
  keyRootMidi: number;
  scaleType: ScaleType;
  saved: boolean;
}

export function PitchStudioView(props: SharedAudioProps): React.ReactElement {
  const { liveSample, micLevel, micActive, audioError, startAudioInput, stopAudioInput } = props;
  const {
    state,
    updateSettings,
    updateAudioSettings,
    recordSession,
    saveRecording,
    showToast,
  } = useCantioStore();

  const { notation, difficulty, showInKeyShading, audio: audioSettings } = state.settings;
  const simulatedMode = audioSettings.simulatedVoiceMode;

  const [keyRootPc, setKeyRootPc] = useState<number>(0); // C
  const [scaleType, setScaleType] = useState<ScaleType>('major');
  const [droneActive, setDroneActive] = useState<boolean>(false);
  const [referenceTargetMidi, setReferenceTargetMidi] = useState<number | null>(null);

  // Simulated voice live studio test strip (C3=48 to C5=72)
  const [simMidi, setSimMidi] = useState<number>(60);
  const [simToneActive, setSimToneActive] = useState<boolean>(true);

  // Rolling 60fps pitch buffer state
  const clockOriginRef = useRef<number>(typeof performance !== 'undefined' ? performance.now() : Date.now());
  const traceBufferRef = useRef<PitchSample[]>([]);
  const [traceSnapshot, setTraceSnapshot] = useState<PitchSample[]>([]);
  const [scrollTimeMs, setScrollTimeMs] = useState<number>(0);

  // Recorder & Synced Take Review state
  const recorderRef = useRef<RecorderEngine>(new RecorderEngine());
  const [isRecording, setIsRecording] = useState<boolean>(false);
  const [recordingDurationMs, setRecordingDurationMs] = useState<number>(0);

  const reviewPlayerRef = useRef<SyncedTakePlayer | null>(null);
  const [reviewState, setReviewState] = useState<StudioReviewState | null>(null);
  const [playbackTimeMs, setPlaybackTimeMs] = useState<number>(0);
  const [isPlayingPlayback, setIsPlayingPlayback] = useState<boolean>(false);
  const [playbackVocalMix, setPlaybackVocalMix] = useState<number>(0.85);

  const selectedKeyMeta = useMemo(
    () => KEY_ROOT_OPTIONS.find((k) => k.pc === keyRootPc) ?? KEY_ROOT_OPTIONS[0],
    [keyRootPc],
  );
  const keyRootMidi = selectedKeyMeta.droneMidi; // e.g. 48 (C3)

  // Keep drone pitch synced when user changes key root while drone is running
  useEffect(() => {
    if (droneActive) {
      getSynthEngine().setDronePitch(keyRootMidi);
    }
  }, [droneActive, keyRootMidi]);

  // Keep piano volume synced with SynthEngine
  useEffect(() => {
    getSynthEngine().setMixer({
      pianoVolume: state.settings.pianoVolume,
      guideVolume: state.settings.guideVolume,
      backingVolume: state.settings.backingVolume,
    });
  }, [state.settings.pianoVolume, state.settings.guideVolume, state.settings.backingVolume]);

  // Drive simulated voice pitch smoothly when Simulated Voice Mode is active in Pitch Studio
  useEffect(() => {
    if (!simulatedMode) return;
    const mic = getMicEngine();
    if (micActive && simToneActive && !reviewState) {
      mic.setSimulatedTarget(simMidi);
    } else {
      mic.setSimulatedTarget(null);
    }
  }, [simulatedMode, micActive, simToneActive, simMidi, reviewState]);

  // Subscribe directly to high-rate MicEngine pitch samples
  useEffect(() => {
    const mic = getMicEngine();
    const unsub = mic.onPitch((sample) => {
      const nowPerf = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const tMs = Math.max(0, nowPerf - clockOriginRef.current);

      const stamped: PitchSample = {
        ...sample,
        timeMs: tMs,
      };
      const buf = traceBufferRef.current;
      buf.push(stamped);

      // Trim samples beyond rolling keep window
      const cutoff = tMs - ROLLING_WINDOW_KEEP_MS;
      let dropCount = 0;
      while (dropCount < buf.length && buf[dropCount].timeMs < cutoff) {
        dropCount++;
      }
      if (dropCount > 32) {
        buf.splice(0, dropCount);
      }

      if (recorderRef.current.isRecording()) {
        recorderRef.current.pushPitchSample(sample);
      }
    });

    return () => {
      unsub();
    };
  }, []);

  // 60fps scroll animation loop while input or recording is active
  useEffect(() => {
    if ((!micActive && !isRecording) || reviewState) return;

    let rafId = 0;
    const tick = () => {
      const nowPerf = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const elapsed = Math.max(0, nowPerf - clockOriginRef.current);
      setScrollTimeMs(elapsed);
      setTraceSnapshot(traceBufferRef.current.slice());
      if (recorderRef.current.isRecording()) {
        setRecordingDurationMs(recorderRef.current.getElapsedMs());
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
    };
  }, [micActive, isRecording, reviewState]);

  // Cleanup all audio resources on unmount
  useEffect(() => {
    const recorder = recorderRef.current;
    return () => {
      recorder.cancel();
      reviewPlayerRef.current?.dispose();
      reviewPlayerRef.current = null;
      getSynthEngine().stopDrone();
      getSynthEngine().stopAllNotes();
      getMicEngine().setSimulatedTarget(null);
    };
  }, []);

  const handleToggleMic = async () => {
    if (micActive) {
      if (isRecording) {
        await handleStopRecordingAndReview();
      }
      stopAudioInput();
    } else {
      if (traceBufferRef.current.length === 0) {
        clockOriginRef.current = typeof performance !== 'undefined' ? performance.now() : Date.now();
      }
      await startAudioInput();
    }
  };

  const handleToggleDrone = () => {
    const synth = getSynthEngine();
    if (droneActive) {
      synth.stopDrone();
      setDroneActive(false);
    } else {
      synth.startDrone(keyRootMidi, 0.28);
      setDroneActive(true);
    }
  };

  const handleClearTrace = () => {
    traceBufferRef.current = [];
    clockOriginRef.current = typeof performance !== 'undefined' ? performance.now() : Date.now();
    setTraceSnapshot([]);
    setScrollTimeMs(0);
  };

  const openTakeReview = useCallback(
    async (nextReview: StudioReviewState) => {
      reviewPlayerRef.current?.dispose();
      const player = new SyncedTakePlayer();
      reviewPlayerRef.current = player;

      player.onTimeUpdate((curMs, _durMs, playing) => {
        setPlaybackTimeMs(curMs);
        setIsPlayingPlayback(playing);
      });
      player.onEnded(() => {
        setIsPlayingPlayback(false);
      });

      await player.load({
        vocalBlob: nextReview.take.blob.size > 0 ? nextReview.take.blob : null,
        durationMs: Math.max(nextReview.take.durationMs, nextReview.report.durationMs, 1000),
        vocalVolume: playbackVocalMix,
        backingVolume: Math.max(0.15, 1 - playbackVocalMix),
      });

      setPlaybackTimeMs(0);
      setIsPlayingPlayback(false);
      setReviewState(nextReview);
    },
    [playbackVocalMix],
  );

  const handleStopRecordingAndReview = useCallback(async () => {
    if (!recorderRef.current.isRecording()) return;
    setIsRecording(false);

    const result = await recorderRef.current.stop();
    setRecordingDurationMs(0);

    const keyLabel = formatKeySignature(keyRootMidi, scaleType);
    const report = evaluateFreeformTake(result.pitchTrace, {
      keyRootMidi,
      scaleType,
      difficulty,
      durationMs: result.durationMs,
    });

    const durationSec = Math.max(1, Math.round(result.durationMs / 1000));
    const sessionTitle = `Pitch Studio · ${keyLabel}`;

    recordSession({
      mode: 'studio',
      title: sessionTitle,
      durationSec,
      score: report.overallScore,
      pitchAccuracyPct: report.pitchAccuracyPct,
      meanBiasCents: report.meanBiasCents,
      intervalResults: report.intervalResults,
    });

    await openTakeReview({
      report,
      take: result,
      title: sessionTitle,
      subtitle: `Freeform studio take · ${keyLabel} · ${formatTimeMs(result.durationMs)}`,
      keyRootMidi,
      scaleType,
      saved: false,
    });
  }, [difficulty, keyRootMidi, openTakeReview, recordSession, scaleType]);

  const handleToggleRecord = async () => {
    if (isRecording) {
      await handleStopRecordingAndReview();
      return;
    }

    if (!micActive) {
      await startAudioInput();
    }

    const mic = getMicEngine();
    if (!mic.isRunning()) {
      showToast('Start microphone or enable Simulated Voice Mode before recording.', 'warning');
      return;
    }

    if (simulatedMode && simToneActive) {
      mic.setSimulatedTarget(simMidi);
    }

    const stream = mic.getMediaStream();
    recorderRef.current.start(stream);
    setIsRecording(true);
    setRecordingDurationMs(0);
  };

  const handleSaveTake = async () => {
    if (!reviewState || reviewState.saved) return;
    const recId = `rec-studio-${Date.now().toString(36)}`;
    const audioBlobKey = `recording-${recId}`;

    const savedRec: SavedRecording = {
      id: recId,
      title: reviewState.title,
      createdAt: new Date().toISOString(),
      mode: 'studio',
      durationMs: Math.max(1000, reviewState.take.durationMs),
      mimeType: reviewState.take.mimeType || 'audio/webm',
      pitchTrace: reviewState.take.pitchTrace,
      report: reviewState.report,
      audioBlobKey,
    };

    try {
      await saveRecording(
        savedRec,
        reviewState.take.blob.size > 0 ? reviewState.take.blob : undefined,
      );
      setReviewState((prev) => (prev ? { ...prev, saved: true } : null));
      showToast('Recorded take saved to your Skill Path library.', 'success');
    } catch {
      showToast('Could not save recording audio.', 'error');
    }
  };

  const handleCloseReview = () => {
    reviewPlayerRef.current?.dispose();
    reviewPlayerRef.current = null;
    setIsPlayingPlayback(false);
    setPlaybackTimeMs(0);
    setReviewState(null);
  };

  const handleRetryReview = () => {
    handleCloseReview();
    handleClearTrace();
  };

  const handleTogglePlayback = () => {
    const player = reviewPlayerRef.current;
    if (!player) return;
    if (player.isPlaying()) {
      player.pause();
    } else {
      void player.play();
    }
  };

  const handleSeekPlayback = (ms: number) => {
    reviewPlayerRef.current?.seek(ms);
  };

  const handlePlaybackMixChange = (mix: number) => {
    setPlaybackVocalMix(mix);
    reviewPlayerRef.current?.setVocalVolume(mix);
    reviewPlayerRef.current?.setBackingVolume(1 - mix);
  };

  const handlePianoNoteOn = useCallback((midi: number) => {
    getSynthEngine().startSustainedNote(midi, 0.78);
    setReferenceTargetMidi(midi);
  }, []);

  const handlePianoNoteOff = useCallback((midi: number) => {
    getSynthEngine().stopSustainedNote(midi);
  }, []);

  const liveVoicedMidi =
    liveSample && liveSample.midi !== null && Number.isFinite(liveSample.midi)
      ? (liveSample.centerMidi ?? liveSample.midi)
      : null;

  const keySignatureLabel = formatKeySignature(keyRootMidi, scaleType);

  return (
    <div className="training-view" data-view="studio">
      {/* Page Header & Primary Studio Actions */}
      <header className="page-header">
        <div className="page-header-meta">
          <span className="page-eyebrow">Real-Time Pitch Monitor</span>
          <h1 className="page-title">Live Pitch Studio</h1>
          <p className="page-subtitle">
            Monitor pitch accuracy in real time on a 60fps scrolling piano roll, practice with a root drone, or record a freeform take for instant coaching diagnostics.
          </p>
        </div>

        <div className="page-actions">
          <button
            id="btn-studio-toggle-mic"
            type="button"
            className={`btn ${micActive ? 'btn-secondary' : 'btn-primary'}`}
            onClick={() => void handleToggleMic()}
          >
            {micActive ? <MicOff size={15} /> : <Mic size={15} />}
            {micActive
              ? simulatedMode
                ? 'Stop Sim Voice'
                : 'Stop Input'
              : simulatedMode
                ? 'Start Sim Voice'
                : 'Start Input'}
          </button>

          <button
            id="btn-studio-record"
            type="button"
            className={`btn btn-record${isRecording ? ' recording' : ''}`}
            onClick={() => void handleToggleRecord()}
            aria-pressed={isRecording}
          >
            {isRecording ? (
              <>
                <Square size={13} />
                Stop &amp; Review ({formatTimeMs(recordingDurationMs)})
              </>
            ) : (
              <>
                <span className="mixer-rec-dot" aria-hidden="true" />
                Record Take
              </>
            )}
          </button>

          <button
            id="btn-studio-drone"
            type="button"
            className={`btn ${droneActive ? 'btn-primary' : 'btn-secondary'}`}
            onClick={handleToggleDrone}
            aria-pressed={droneActive}
          >
            {droneActive ? <Volume2 size={15} /> : <VolumeX size={15} />}
            {droneActive ? `Drone: ${selectedKeyMeta.label}` : 'Root Drone'}
          </button>

          <button
            id="btn-studio-clear-trace"
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={handleClearTrace}
            title="Clear scrolling pitch ribbon"
          >
            <Trash2 size={14} />
            Clear
          </button>
        </div>
      </header>

      {audioError && !simulatedMode && (
        <div className="callout callout-off" role="alert">
          <AlertCircle size={16} className="text-off" style={{ flexShrink: 0, marginTop: 2 }} />
          <span>
            {audioError} Switch to Simulated Voice Mode in Settings or Range Finder to test Live Pitch Studio without a microphone.
          </span>
        </div>
      )}

      {/* Key, Scale, Notation & Difficulty Bar */}
      <section className="studio-toolbar" aria-label="Pitch studio musical settings">
        <div className="studio-toolbar-group">
          <label className="field-label" htmlFor="select-studio-key-root">
            Key
          </label>
          <select
            id="select-studio-key-root"
            className="select-input studio-inline-select"
            value={keyRootPc}
            onChange={(e) => setKeyRootPc(Number(e.target.value))}
          >
            {KEY_ROOT_OPTIONS.map((opt) => (
              <option key={opt.pc} value={opt.pc}>
                {opt.label}
              </option>
            ))}
          </select>

          <label className="field-label" htmlFor="select-studio-scale-type" style={{ marginLeft: 4 }}>
            Scale
          </label>
          <select
            id="select-studio-scale-type"
            className="select-input studio-inline-select"
            value={scaleType}
            onChange={(e) => setScaleType(e.target.value as ScaleType)}
          >
            {SCALE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          <span className="badge badge-neutral">{keySignatureLabel}</span>
        </div>

        <div className="studio-toolbar-group">
          <div className="segmented-control" role="group" aria-label="Pitch notation">
            {NOTATION_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                id={`studio-notation-${opt.value}`}
                type="button"
                className={`segmented-option${notation === opt.value ? ' active' : ''}`}
                onClick={() => updateSettings({ notation: opt.value })}
                aria-pressed={notation === opt.value}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="segmented-control" role="group" aria-label="Pitch difficulty tolerance">
            {DIFFICULTY_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                id={`studio-difficulty-${opt.value}`}
                type="button"
                className={`segmented-option${difficulty === opt.value ? ' active' : ''}`}
                onClick={() => updateSettings({ difficulty: opt.value })}
                aria-pressed={difficulty === opt.value}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Compact Simulated Voice Strip (visible when Simulated Voice Mode is enabled) */}
      {simulatedMode && (
        <section className="sim-voice-strip" id="studio-sim-controls" aria-label="Simulated voice pitch controls">
          <div className="sim-voice-strip-header">
            <div className="row-sm">
              <Radio size={14} className="text-accent" />
              <strong style={{ fontSize: 'var(--text-sm)' }}>Simulated Voice Pitch</strong>
              <span className="badge badge-accent mono">
                {micActive && simToneActive ? midiToNoteName(simMidi) : 'Standby'}
              </span>
            </div>

            <div className="row-sm">
              <button
                id="btn-studio-sim-tone"
                type="button"
                className={`pill-tag${simToneActive ? ' active' : ''}`}
                onClick={() => setSimToneActive((v) => !v)}
                aria-pressed={simToneActive}
              >
                {simToneActive ? <Volume2 size={12} /> : <VolumeX size={12} />}
                {simToneActive ? 'Voice On' : 'Muted'}
              </button>

              <label className="toggle-switch" htmlFor="toggle-studio-sim-vibrato">
                <input
                  id="toggle-studio-sim-vibrato"
                  type="checkbox"
                  checked={audioSettings.simulatedVibrato}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    updateAudioSettings({ simulatedVibrato: checked });
                    getMicEngine().setSimulatedConfig({ vibratoEnabled: checked });
                  }}
                />
                <span className="toggle-track" aria-hidden="true">
                  <span className="toggle-thumb" />
                </span>
                <span className="row-sm" style={{ gap: 5, fontSize: 'var(--text-xs)' }}>
                  <Waves size={12} className="text-accent" />
                  Vibrato
                </span>
              </label>
            </div>
          </div>

          <div className="slider-row">
            <label className="slider-row-label" htmlFor="slider-studio-sim-midi">
              Pitch (C3–C5)
            </label>
            <input
              id="slider-studio-sim-midi"
              type="range"
              className="studio-slider"
              min={48}
              max={72}
              step={1}
              value={simMidi}
              onChange={(e) => {
                const next = Number(e.target.value);
                setSimMidi(next);
                setSimToneActive(true);
                if (micActive) {
                  getMicEngine().setSimulatedTarget(next);
                }
              }}
            />
            <span className="slider-row-value">{midiToNoteName(simMidi)}</span>
          </div>
        </section>
      )}

      {/* Main 60fps Pitch Highway + Live Tuner & Input Level Column */}
      <section className="studio-stage-grid">
        <div className="stack-sm">
          <PitchHighwayCanvas
            pitchTrace={traceSnapshot}
            currentTimeMs={scrollTimeMs}
            mode="live-scroll"
            windowMs={7000}
            notation={notation}
            keyRootMidi={keyRootMidi}
            scaleType={scaleType}
            showInKeyShading={showInKeyShading}
            difficulty={difficulty}
            vocalRange={state.profile.range}
            height={324}
            label={
              isRecording
                ? `Recording · ${formatTimeMs(recordingDurationMs)}`
                : `Live Pitch Roll · ${keySignatureLabel}`
            }
          />
        </div>

        <div className="studio-side-stack">
          <TunerGauge
            sample={liveSample}
            targetMidi={referenceTargetMidi}
            notation={notation}
            keyRootMidi={keyRootMidi}
            difficulty={difficulty}
          />

          {referenceTargetMidi !== null && (
            <div className="row-between" style={{ padding: '0 4px' }}>
              <span className="field-hint">
                Reference target:{' '}
                <strong className="mono text-primary">
                  {formatMidiLabel(referenceTargetMidi, notation, keyRootMidi)}
                </strong>
              </span>
              <button
                id="btn-studio-clear-target"
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setReferenceTargetMidi(null)}
              >
                <X size={12} />
                Clear Target
              </button>
            </div>
          )}

          <LevelMeter
            level={micLevel}
            noiseGateDb={audioSettings.noiseGateDb}
            onNoiseGateChange={(db) => updateAudioSettings({ noiseGateDb: db })}
            compact
            showScale={false}
          />
        </div>
      </section>

      {/* Bottom Interactive Reference Piano Keyboard */}
      <section className="studio-piano-card" aria-label="Interactive reference piano keyboard">
        <div className="row-between">
          <div className="row-sm">
            <h3 style={{ margin: 0 }}>Reference Piano</h3>
            <span className="field-hint">
              Click and hold any key to sound a warm reference tone and set it as your tuner target.
            </span>
          </div>
          {referenceTargetMidi !== null && (
            <span className="badge badge-accent mono">
              Target {formatMidiLabel(referenceTargetMidi, notation, keyRootMidi)}
            </span>
          )}
        </div>

        <PianoKeyboard
          startMidi={48}
          endMidi={79}
          vocalRange={state.profile.range}
          targetMidi={referenceTargetMidi}
          sungMidi={liveVoicedMidi}
          notation={notation}
          keyRootMidi={keyRootMidi}
          height={118}
          onNoteOn={handlePianoNoteOn}
          onNoteOff={handlePianoNoteOff}
        />
      </section>

      {/* Post-Take Review Modal */}
      {reviewState && (
        <TakeReviewModal
          isOpen
          title={reviewState.title}
          subtitle={reviewState.subtitle}
          report={reviewState.report}
          pitchTrace={reviewState.take.pitchTrace}
          notation={notation}
          keyRootMidi={reviewState.keyRootMidi}
          scaleType={reviewState.scaleType}
          difficulty={difficulty}
          playbackTimeMs={playbackTimeMs}
          isPlayingPlayback={isPlayingPlayback}
          onTogglePlayback={handleTogglePlayback}
          onSeekPlayback={handleSeekPlayback}
          playbackVocalMix={playbackVocalMix}
          onPlaybackVocalMixChange={handlePlaybackMixChange}
          hasAudioRecording={reviewState.take.blob.size > 0}
          onSaveTake={() => void handleSaveTake()}
          isSaved={reviewState.saved}
          onRetry={handleRetryReview}
          onClose={handleCloseReview}
        />
      )}
    </div>
  );
}
