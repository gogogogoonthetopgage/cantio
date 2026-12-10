import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Mic,
  MicOff,
  Minus,
  Play,
  Plus,
  Radio,
  RotateCcw,
  Save,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { MicLevelState, PitchSample, VocalRange } from '../types/models';
import { getMicEngine, getSynthEngine } from '../audio';
import {
  BUILTIN_SONGS,
  buildVocalRange,
  generateDailyWorkout,
  midiToHz,
  midiToNoteName,
} from '../core';
import {
  LevelMeter,
  PianoKeyboard,
  TunerGauge,
  clamp,
  formatMidiLabel,
  formatRangeSpan,
} from '../components';
import { extractDateKey, useCantioStore } from '../storage/store';
import './training-views.css';

export interface SharedAudioProps {
  liveSample: PitchSample | null;
  micLevel: MicLevelState;
  micActive: boolean;
  audioError: string | null;
  startAudioInput: () => Promise<void>;
  stopAudioInput: () => void;
}

type WizardStep = 1 | 2 | 3;

const HOLD_TARGET_MS = 800;
const MIN_RANGE_GAP_SEMITONES = 6; // highMidi > lowMidi + 5

const LOW_SIM_PRESETS = [
  { id: 'btn-sim-preset-a2', label: 'Sing A2', midi: 45 },
  { id: 'btn-sim-preset-c3', label: 'Sing C3', midi: 48 },
  { id: 'btn-sim-preset-e3', label: 'Sing E3', midi: 52 },
  { id: 'btn-sim-preset-a3', label: 'Sing A3', midi: 57 },
] as const;

const HIGH_SIM_PRESETS = [
  { id: 'btn-sim-preset-e4', label: 'Sing E4', midi: 64 },
  { id: 'btn-sim-preset-g4', label: 'Sing G4', midi: 67 },
  { id: 'btn-sim-preset-c5', label: 'Sing C5', midi: 72 },
  { id: 'btn-sim-preset-e5', label: 'Sing E5', midi: 76 },
] as const;

export function RangeFinderView(props: SharedAudioProps): React.ReactElement {
  const { liveSample, micLevel, micActive, audioError, startAudioInput, stopAudioInput } = props;
  const { state, updateAudioSettings, setVocalRange, setActiveView, showToast } = useCantioStore();

  const audioSettings = state.settings.audio;
  const simulatedMode = audioSettings.simulatedVoiceMode;
  const notation = state.settings.notation;
  const difficulty = state.settings.difficulty;

  const [step, setStep] = useState<WizardStep>(1);
  const [lowMidi, setLowMidi] = useState<number | null>(state.profile.range?.lowMidi ?? null);
  const [highMidi, setHighMidi] = useState<number | null>(state.profile.range?.highMidi ?? null);
  const [savedRange, setSavedRange] = useState<VocalRange | null>(null);
  const [validationNotice, setValidationNotice] = useState<string | null>(null);

  // Simulated voice control state
  const [simMidi, setSimMidi] = useState<number>(60);
  const [simToneActive, setSimToneActive] = useState<boolean>(false);

  // Sustained hold state for visual progress meter
  const [holdStatus, setHoldStatus] = useState<{ midi: number | null; progress: number }>({
    midi: null,
    progress: 0,
  });

  // Refs to avoid stale closures inside high-rate onPitch callback
  const stepRef = useRef<WizardStep>(step);
  stepRef.current = step;
  const lowMidiRef = useRef<number | null>(lowMidi);
  lowMidiRef.current = lowMidi;
  const highMidiRef = useRef<number | null>(highMidi);
  highMidiRef.current = highMidi;

  const holdCandidateRef = useRef<number | null>(null);
  const holdStartPerfRef = useRef<number>(0);
  const lastVoicedPerfRef = useRef<number>(0);
  const lastUiHoldUpdateRef = useRef<number>(0);
  const pendingInputModeRef = useRef<'mic' | 'sim' | null>(null);

  // Start input cleanly AFTER React commits a simulatedVoiceMode toggle
  useEffect(() => {
    const pending = pendingInputModeRef.current;
    if (!pending) return;

    if (pending === 'sim' && simulatedMode) {
      pendingInputModeRef.current = null;
      const mic = getMicEngine();
      const initialTarget = stepRef.current === 1 ? 60 : null;
      mic.setSimulatedConfig({
        enabled: true,
        accuracyCents: audioSettings.simulatedAccuracyCents,
        vibratoEnabled: audioSettings.simulatedVibrato,
        targetMidi: initialTarget,
      });
      setSimToneActive(initialTarget !== null);
      if (initialTarget !== null) setSimMidi(initialTarget);
      if (!micActive) {
        void startAudioInput();
      }
    } else if (pending === 'mic' && !simulatedMode) {
      pendingInputModeRef.current = null;
      if (!micActive) {
        void startAudioInput();
      }
    }
  }, [
    simulatedMode,
    micActive,
    audioSettings.simulatedAccuracyCents,
    audioSettings.simulatedVibrato,
    startAudioInput,
  ]);

  // Clean up simulated voice targets and sustained piano notes on unmount
  useEffect(() => {
    return () => {
      getMicEngine().setSimulatedTarget(null);
      getSynthEngine().stopAllNotes();
    };
  }, []);

  // Reset hold tracker & clear simulated tone when navigating between steps
  const goToStep = useCallback(
    (nextStep: WizardStep) => {
      holdCandidateRef.current = null;
      holdStartPerfRef.current = 0;
      setHoldStatus({ midi: null, progress: 0 });
      setValidationNotice(null);
      if (simulatedMode) {
        if (nextStep === 1) {
          getMicEngine().setSimulatedTarget(60);
          setSimMidi(60);
          setSimToneActive(true);
        } else {
          getMicEngine().setSimulatedTarget(null);
          setSimToneActive(false);
          setSimMidi(nextStep === 2 ? 48 : 67);
        }
      }
      setStep(nextStep);
    },
    [simulatedMode],
  );

  // High-rate sustained-hold detection (~800ms) on Steps 2 & 3
  useEffect(() => {
    if (!micActive || (step !== 2 && step !== 3)) {
      holdCandidateRef.current = null;
      setHoldStatus({ midi: null, progress: 0 });
      return;
    }

    const mic = getMicEngine();
    const unsub = mic.onPitch((sample) => {
      const now = performance.now();
      const rawMidi = sample.centerMidi ?? sample.midi;

      if (rawMidi === null || !Number.isFinite(rawMidi) || sample.clarity < 0.7) {
        if (now - lastVoicedPerfRef.current > 180) {
          if (holdCandidateRef.current !== null) {
            holdCandidateRef.current = null;
            setHoldStatus({ midi: null, progress: 0 });
          }
        }
        return;
      }

      lastVoicedPerfRef.current = now;
      const rounded = clamp(Math.round(rawMidi), 33, 90);

      if (
        holdCandidateRef.current === null ||
        Math.abs(rawMidi - holdCandidateRef.current) > 0.65
      ) {
        holdCandidateRef.current = rounded;
        holdStartPerfRef.current = now;
        setHoldStatus({ midi: rounded, progress: 0 });
        lastUiHoldUpdateRef.current = now;
        return;
      }

      const elapsed = now - holdStartPerfRef.current;
      const progress = clamp(elapsed / HOLD_TARGET_MS, 0, 1);

      if (now - lastUiHoldUpdateRef.current >= 45 || progress >= 1) {
        lastUiHoldUpdateRef.current = now;
        setHoldStatus({ midi: holdCandidateRef.current, progress });
      }

      if (elapsed >= HOLD_TARGET_MS) {
        const lockedNote = holdCandidateRef.current;
        if (stepRef.current === 2) {
          if (lowMidiRef.current === null || lockedNote < lowMidiRef.current) {
            setLowMidi(lockedNote);
            setSavedRange(null);
            setValidationNotice(null);
          }
        } else if (stepRef.current === 3) {
          const minHigh = (lowMidiRef.current ?? 45) + MIN_RANGE_GAP_SEMITONES;
          if (lockedNote < minHigh) {
            setValidationNotice(
              `Sing higher than ${midiToNoteName(minHigh - 1)} so your high note is at least 6 semitones above your low note.`,
            );
          } else if (highMidiRef.current === null || lockedNote > highMidiRef.current) {
            setHighMidi(lockedNote);
            setSavedRange(null);
            setValidationNotice(null);
          }
        }
      }
    });

    return () => {
      unsub();
    };
  }, [micActive, step]);

  const handleStartHardwareMic = async () => {
    setValidationNotice(null);
    if (simulatedMode) {
      pendingInputModeRef.current = 'mic';
      setSimToneActive(false);
      getMicEngine().setSimulatedTarget(null);
      updateAudioSettings({ simulatedVoiceMode: false });
      return;
    }
    if (micActive) {
      stopAudioInput();
    } else {
      await startAudioInput();
    }
  };

  const handleEnableSimulatedVoice = async () => {
    setValidationNotice(null);
    const mic = getMicEngine();
    const target = step === 1 ? 60 : step === 2 ? 48 : 67;
    if (!simulatedMode) {
      pendingInputModeRef.current = 'sim';
      updateAudioSettings({ simulatedVoiceMode: true });
      return;
    }
    mic.setSimulatedTarget(target);
    setSimMidi(target);
    setSimToneActive(true);
    if (!micActive) {
      await startAudioInput();
    }
  };

  const handleSimNoteSelect = async (midi: number) => {
    const clamped = clamp(Math.round(midi), 36, 84);
    setSimMidi(clamped);
    setSimToneActive(true);
    setValidationNotice(null);
    const mic = getMicEngine();
    mic.setSimulatedTarget(clamped);
    if (!simulatedMode) {
      pendingInputModeRef.current = 'sim';
      updateAudioSettings({ simulatedVoiceMode: true });
      return;
    }
    if (!micActive) {
      await startAudioInput();
    }
  };

  const handleSilenceSim = () => {
    setSimToneActive(false);
    getMicEngine().setSimulatedTarget(null);
  };

  const liveVoicedMidi =
    liveSample && liveSample.midi !== null && Number.isFinite(liveSample.midi)
      ? (liveSample.centerMidi ?? liveSample.midi)
      : null;

  const handleCaptureCurrentLow = () => {
    if (liveVoicedMidi === null) {
      setValidationNotice('Sing a steady note (or trigger a Simulated Voice preset) to capture it.');
      return;
    }
    const captured = clamp(Math.round(liveVoicedMidi), 33, 76);
    setLowMidi(captured);
    setSavedRange(null);
    setValidationNotice(null);
    if (highMidi !== null && highMidi < captured + MIN_RANGE_GAP_SEMITONES) {
      setHighMidi(null);
    }
  };

  const handleCaptureCurrentHigh = () => {
    if (liveVoicedMidi === null) {
      setValidationNotice('Sing a steady note (or trigger a Simulated Voice preset) to capture it.');
      return;
    }
    const captured = clamp(Math.round(liveVoicedMidi), 40, 90);
    const baseLow = lowMidi ?? 45;
    if (captured < baseLow + MIN_RANGE_GAP_SEMITONES) {
      setValidationNotice(
        `Your high note (${midiToNoteName(captured)}) must be at least 6 semitones above your low note (${midiToNoteName(baseLow)}).`,
      );
      return;
    }
    setHighMidi(captured);
    setSavedRange(null);
    setValidationNotice(null);
  };

  const nudgeLow = (delta: number) => {
    setSavedRange(null);
    setValidationNotice(null);
    setLowMidi((prev) => {
      const next = clamp((prev ?? 48) + delta, 33, 76);
      if (highMidi !== null && highMidi < next + MIN_RANGE_GAP_SEMITONES) {
        setHighMidi(clamp(next + MIN_RANGE_GAP_SEMITONES, 40, 90));
      }
      return next;
    });
  };

  const nudgeHigh = (delta: number) => {
    setSavedRange(null);
    setValidationNotice(null);
    const minHigh = (lowMidi ?? 48) + MIN_RANGE_GAP_SEMITONES;
    setHighMidi((prev) => clamp((prev ?? Math.max(67, minHigh)) + delta, minHigh, 90));
  };

  const isRangeValid =
    lowMidi !== null && highMidi !== null && highMidi > lowMidi + 5;

  const detectedRange = useMemo<VocalRange | null>(() => {
    if (!isRangeValid || lowMidi === null || highMidi === null) return null;
    return buildVocalRange(lowMidi, highMidi);
  }, [isRangeValid, lowMidi, highMidi]);

  const handleSaveRange = () => {
    if (!detectedRange) {
      setValidationNotice(
        'Capture both a comfortable low note and a high note at least 6 semitones apart before saving.',
      );
      return;
    }
    setVocalRange(detectedRange);
    setSavedRange(detectedRange);
    getMicEngine().setSimulatedTarget(null);
    setSimToneActive(false);
    showToast(
      `Saved ${detectedRange.voiceType} range (${formatRangeSpan(detectedRange.lowMidi, detectedRange.highMidi)}).`,
      'success',
    );
  };

  const handleStartDailyWorkout = () => {
    const todayKey = extractDateKey(new Date().toISOString());
    const completed = state.dailyWorkoutCompletion?.[todayKey] ?? [];
    const allSongs = [...BUILTIN_SONGS, ...state.customSongs];
    const effectiveProfile = savedRange
      ? { ...state.profile, range: savedRange }
      : state.profile;
    const workout = generateDailyWorkout(effectiveProfile, allSongs, completed, todayKey);
    const firstStage = workout.stages.find((s) => !s.completed) ?? workout.stages[0];
    if (firstStage) {
      setActiveView(firstStage.targetView, {
        exerciseId: firstStage.exerciseId,
        songId: firstStage.songId,
        earDrillType: firstStage.earDrillType,
        focusIntervalKeys: firstStage.focusIntervalKeys,
        workoutStageId: firstStage.id,
        workoutDateKey: workout.dateKey,
      });
    } else {
      setActiveView('home');
    }
  };

  const handlePianoNoteOn = useCallback((midi: number) => {
    getSynthEngine().startSustainedNote(midi, 0.75);
  }, []);

  const handlePianoNoteOff = useCallback((midi: number) => {
    getSynthEngine().stopSustainedNote(midi);
  }, []);

  const rangeSpanSemitones =
    detectedRange ? detectedRange.highMidi - detectedRange.lowMidi : 0;

  return (
    <div className="training-view" data-view="range">
      <header className="page-header">
        <div className="page-header-meta">
          <span className="page-eyebrow">Vocal Range Calibration</span>
          <h1 className="page-title">Range Finder</h1>
          <p className="page-subtitle">
            Find your relaxed lowest and highest notes in three quick steps so Cantio automatically fits every warmup, ear drill, and song to your tessitura.
          </p>
        </div>

        <div className="page-actions">
          {state.profile.range && (
            <span className="badge badge-accent mono" id="badge-range-current-profile">
              Saved: {state.profile.range.voiceType} ·{' '}
              {formatRangeSpan(state.profile.range.lowMidi, state.profile.range.highMidi)}
            </span>
          )}
          <span className={`badge ${micActive ? (simulatedMode ? 'badge-accent' : 'badge-good') : 'badge-neutral'}`}>
            <span
              className={`status-dot ${micActive ? (simulatedMode ? 'accent' : 'good') : ''}`}
              aria-hidden="true"
            />
            {micActive ? (simulatedMode ? 'Simulated Voice Active' : 'Microphone Live') : 'Input Standby'}
          </span>
        </div>
      </header>

      {/* 3-Step Wizard Stepper */}
      <nav className="wizard-stepper" aria-label="Calibration steps">
        <button
          id="range-step-1"
          type="button"
          className={`wizard-step-btn${step === 1 ? ' active' : ''}${step > 1 && micActive ? ' done' : ''}`}
          onClick={() => goToStep(1)}
          aria-current={step === 1 ? 'step' : undefined}
        >
          <span className="wizard-step-index" aria-hidden="true">
            {step > 1 && micActive ? <Check size={14} /> : '1'}
          </span>
          <span className="wizard-step-text">
            <span className="wizard-step-title">Mic &amp; Input Check</span>
            <span className="wizard-step-sub">
              {micActive ? (simulatedMode ? 'Simulated voice ready' : 'Mic signal ready') : 'Check input level'}
            </span>
          </span>
        </button>

        <button
          id="range-step-2"
          type="button"
          className={`wizard-step-btn${step === 2 ? ' active' : ''}${lowMidi !== null && step !== 2 ? ' done' : ''}`}
          onClick={() => goToStep(2)}
          aria-current={step === 2 ? 'step' : undefined}
        >
          <span className="wizard-step-index" aria-hidden="true">
            {lowMidi !== null && step !== 2 ? <Check size={14} /> : '2'}
          </span>
          <span className="wizard-step-text">
            <span className="wizard-step-title">Comfortable Low Note</span>
            <span className="wizard-step-sub">
              {lowMidi !== null ? `Locked: ${midiToNoteName(lowMidi)}` : 'Hold your lowest relaxed note'}
            </span>
          </span>
        </button>

        <button
          id="range-step-3"
          type="button"
          className={`wizard-step-btn${step === 3 ? ' active' : ''}${detectedRange !== null && savedRange !== null ? ' done' : ''}`}
          onClick={() => goToStep(3)}
          aria-current={step === 3 ? 'step' : undefined}
        >
          <span className="wizard-step-index" aria-hidden="true">
            {savedRange !== null ? <Check size={14} /> : '3'}
          </span>
          <span className="wizard-step-text">
            <span className="wizard-step-title">High Note &amp; Save</span>
            <span className="wizard-step-sub">
              {highMidi !== null ? `Locked: ${midiToNoteName(highMidi)}` : 'Hold your highest easy note'}
            </span>
          </span>
        </button>
      </nav>

      {/* Error / Validation Alerts */}
      {audioError && !simulatedMode && (
        <div className="callout callout-off" role="alert">
          <AlertCircle size={16} className="text-off" style={{ flexShrink: 0, marginTop: 2 }} />
          <div className="stack-sm" style={{ gap: 2 }}>
            <strong>Microphone Unavailable</strong>
            <span className="field-hint" style={{ color: 'var(--text-secondary)' }}>
              {audioError} You can enable Simulated Voice Mode below to test calibration without a hardware microphone.
            </span>
          </div>
        </div>
      )}

      {validationNotice && (
        <div className="callout callout-warn" role="status">
          <AlertCircle size={16} className="text-close" style={{ flexShrink: 0, marginTop: 2 }} />
          <span>{validationNotice}</span>
        </div>
      )}

      {/* STEP 1: MIC & INPUT CHECK */}
      {step === 1 && (
        <section className="studio-card" aria-labelledby="range-step1-heading">
          <div className="studio-card-header">
            <div className="stack-sm" style={{ gap: 2 }}>
              <h2 id="range-step1-heading">Step 1 · Verify Microphone or Simulated Input</h2>
              <p className="field-hint">
                Speak or hum comfortably so the meter moves smoothly above the amber gate marker without hitting CLIP.
              </p>
            </div>
            <span className={`badge ${micActive ? 'badge-good' : 'badge-neutral'}`}>
              {micActive
                ? simulatedMode
                  ? 'Simulated Voice Active'
                  : micLevel.aboveGate
                    ? 'Signal Detected'
                    : 'Listening…'
                : 'Not Started'}
            </span>
          </div>

          <LevelMeter
            level={micLevel}
            noiseGateDb={audioSettings.noiseGateDb}
            onNoiseGateChange={(db) => updateAudioSettings({ noiseGateDb: db })}
            label={simulatedMode ? 'Simulated Voice Input Level' : 'Microphone Input Level'}
          />

          <div className="row-wrap" style={{ gap: 'var(--space-3)' }}>
            <button
              id="btn-range-start-mic"
              type="button"
              className={`btn ${micActive && !simulatedMode ? 'btn-secondary' : 'btn-primary'}`}
              onClick={() => void handleStartHardwareMic()}
            >
              {micActive && !simulatedMode ? <MicOff size={15} /> : <Mic size={15} />}
              {micActive && !simulatedMode ? 'Stop Microphone' : 'Start Microphone'}
            </button>

            <button
              id="btn-range-enable-sim"
              type="button"
              className={`btn ${simulatedMode && micActive ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => void handleEnableSimulatedVoice()}
            >
              <Radio size={15} />
              {simulatedMode && micActive
                ? 'Simulated Voice Mode Active'
                : 'Enable Simulated Voice Mode'}
            </button>

            <div className="flex-1" />

            <button
              id="btn-range-to-low"
              type="button"
              className="btn btn-primary btn-lg"
              onClick={() => goToStep(2)}
            >
              Continue to Low Note
              <ArrowRight size={15} />
            </button>
          </div>
        </section>
      )}

      {/* STEP 2 & STEP 3: LOW & HIGH NOTE CAPTURE */}
      {(step === 2 || step === 3) && (
        <section className="studio-card" aria-labelledby="range-capture-heading">
          <div className="studio-card-header">
            <div className="stack-sm" style={{ gap: 2 }}>
              <h2 id="range-capture-heading">
                {step === 2
                  ? 'Step 2 · Find Your Comfortable Low Note'
                  : 'Step 3 · Find Your Comfortable High Note'}
              </h2>
              <p className="field-hint">
                {step === 2
                  ? 'Sing downward on an easy "ah" or "oo" without pushing or vocal fry. Hold your lowest relaxed note steady for ~0.8 seconds to auto-lock.'
                  : 'Glide upward gently on "oo" or "ah" without straining. Hold your highest comfortable note steady for ~0.8 seconds (at least 6 semitones above your low note).'}
              </p>
            </div>

            {!micActive && (
              <div className="row-sm">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => void handleStartHardwareMic()}
                >
                  <Mic size={13} />
                  Start Mic
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => void handleEnableSimulatedVoice()}
                >
                  <Radio size={13} />
                  Use Sim Voice
                </button>
              </div>
            )}
          </div>

          {/* Simulated Voice Quick Controls */}
          {simulatedMode && (
            <div className="sim-voice-strip" id="range-sim-controls">
              <div className="sim-voice-strip-header">
                <div className="row-sm">
                  <Radio size={14} className="text-accent" />
                  <strong style={{ fontSize: 'var(--text-sm)' }}>Simulated Voice Control</strong>
                  <span className="badge badge-accent mono">
                    {simToneActive ? `Singing ${midiToNoteName(simMidi)}` : 'Silent'}
                  </span>
                </div>
                <button
                  id="btn-range-sim-silence"
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={handleSilenceSim}
                  disabled={!simToneActive}
                >
                  <VolumeX size={13} />
                  Silence
                </button>
              </div>

              <div className="slider-row">
                <label className="slider-row-label" htmlFor="slider-range-sim-midi">
                  Simulated Note
                </label>
                <input
                  id="slider-range-sim-midi"
                  type="range"
                  className="studio-slider"
                  min={40}
                  max={84}
                  step={1}
                  value={simMidi}
                  onChange={(e) => void handleSimNoteSelect(Number(e.target.value))}
                />
                <span className="slider-row-value">{midiToNoteName(simMidi)}</span>
              </div>

              <div className="sim-preset-row">
                <span className="field-hint" style={{ marginRight: 4 }}>
                  Quick Presets:
                </span>
                {(step === 2 ? LOW_SIM_PRESETS : HIGH_SIM_PRESETS).map((preset) => (
                  <button
                    key={preset.id}
                    id={preset.id}
                    type="button"
                    className={`pill-tag${simToneActive && simMidi === preset.midi ? ' active' : ''}`}
                    onClick={() => void handleSimNoteSelect(preset.midi)}
                  >
                    <Volume2 size={12} />
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Tuner + Capture Lock Box */}
          <div className="range-capture-grid">
            <TunerGauge
              sample={liveSample}
              targetMidi={step === 2 ? lowMidi : highMidi}
              notation={notation}
              difficulty={difficulty}
            />

            <div className="range-lock-card">
              <div className="stack-sm">
                <span className="field-label">
                  {step === 2 ? 'Captured Low Note' : 'Captured High Note'}
                </span>
                <div className="range-note-display">
                  <span
                    id={step === 2 ? 'range-low-note-value' : 'range-high-note-value'}
                    className={`range-note-value${(step === 2 ? lowMidi : highMidi) !== null ? ' locked' : ''}`}
                  >
                    {(step === 2 ? lowMidi : highMidi) !== null
                      ? formatMidiLabel((step === 2 ? lowMidi : highMidi)!, notation)
                      : '—'}
                  </span>
                  <span className="field-hint mono">
                    {(step === 2 ? lowMidi : highMidi) !== null
                      ? `${midiToHz((step === 2 ? lowMidi : highMidi)!).toFixed(1)} Hz`
                      : 'Waiting for steady hold'}
                  </span>
                </div>
              </div>

              {/* Sustained Hold Detection Meter */}
              <div className="range-hold-wrap">
                <div className="row-between">
                  <span className="field-hint">
                    {holdStatus.midi !== null
                      ? holdStatus.progress >= 1
                        ? `Held ${midiToNoteName(holdStatus.midi)} — Ready!`
                        : `Holding ${midiToNoteName(holdStatus.midi)}…`
                      : 'Hold a note steady (~0.8s) to auto-capture'}
                  </span>
                  <span className="field-hint mono">
                    {Math.round(holdStatus.progress * 100)}%
                  </span>
                </div>
                <div className="meter-bar" aria-label="Sustained note lock progress">
                  <div
                    className={`meter-bar-fill ${holdStatus.progress >= 1 ? 'good' : ''}`}
                    style={{ width: `${Math.round(holdStatus.progress * 100)}%` }}
                  />
                </div>
              </div>

              {/* Manual Capture & Semitone Fine-Tuning */}
              <div className="stack-sm">
                <div className="range-nudge-row">
                  <button
                    id={step === 2 ? 'btn-range-capture-low' : 'btn-range-capture-high'}
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={step === 2 ? handleCaptureCurrentLow : handleCaptureCurrentHigh}
                  >
                    Capture Current Note
                  </button>

                  <button
                    id={step === 2 ? 'btn-range-low-minus' : 'btn-range-high-minus'}
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => (step === 2 ? nudgeLow(-1) : nudgeHigh(-1))}
                    aria-label="Lower note by one semitone"
                  >
                    <Minus size={13} />1 st
                  </button>

                  <button
                    id={step === 2 ? 'btn-range-low-plus' : 'btn-range-high-plus'}
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => (step === 2 ? nudgeLow(1) : nudgeHigh(1))}
                    aria-label="Raise note by one semitone"
                  >
                    <Plus size={13} />1 st
                  </button>

                  <button
                    id={step === 2 ? 'btn-range-reset-low' : 'btn-range-reset-high'}
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => {
                      if (step === 2) setLowMidi(null);
                      else setHighMidi(null);
                      setSavedRange(null);
                    }}
                    title="Clear captured note"
                  >
                    <RotateCcw size={13} />
                    Reset
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Interactive Reference Keyboard */}
          <div className="stack-sm">
            <div className="row-between">
              <span className="field-label">Reference Keyboard (Click any key to hear a guide pitch)</span>
              {lowMidi !== null && (
                <span className="field-hint mono">
                  Low: {midiToNoteName(lowMidi)}
                  {highMidi !== null ? ` · High: ${midiToNoteName(highMidi)}` : ''}
                </span>
              )}
            </div>
            <PianoKeyboard
              startMidi={36}
              endMidi={84}
              sungMidi={liveVoicedMidi}
              targetMidi={step === 2 ? lowMidi : highMidi}
              vocalRange={detectedRange}
              notation={notation}
              height={112}
              onNoteOn={handlePianoNoteOn}
              onNoteOff={handlePianoNoteOff}
            />
          </div>

          {/* Step Navigation Footer */}
          <div className="row-between" style={{ paddingTop: 'var(--space-2)' }}>
            <button
              id={step === 2 ? 'btn-range-back-to-1' : 'btn-range-back-to-2'}
              type="button"
              className="btn btn-secondary"
              onClick={() => goToStep(step === 2 ? 1 : 2)}
            >
              <ArrowLeft size={14} />
              {step === 2 ? 'Back to Input Check' : 'Back to Low Note'}
            </button>

            {step === 2 && (
              <button
                id="btn-range-to-high"
                type="button"
                className="btn btn-primary"
                onClick={() => goToStep(3)}
              >
                Continue to High Note
                <ArrowRight size={14} />
              </button>
            )}
          </div>
        </section>
      )}

      {/* SUMMARY & SAVE PANEL (shown on Step 3, or whenever both bounds are valid) */}
      {(step === 3 || detectedRange !== null) && (
        <section className="studio-card" id="range-summary-panel" aria-labelledby="range-summary-heading">
          <div className="studio-card-header">
            <div className="stack-sm" style={{ gap: 2 }}>
              <h2 id="range-summary-heading">Detected Vocal Range Summary</h2>
              <p className="field-hint">
                Cantio automatically insets your comfortable tessitura so daily exercises and song transpositions feel natural.
              </p>
            </div>
            {detectedRange && (
              <span className="badge badge-accent" id="badge-detected-voice-type">
                {detectedRange.voiceType}
              </span>
            )}
          </div>

          {detectedRange ? (
            <>
              <div className="range-summary-metrics">
                <div className="range-summary-box">
                  <span className="stat-label">Classified Voice Type</span>
                  <span className="stat-value" id="range-summary-voice-type">
                    {detectedRange.voiceType}
                  </span>
                  <span className="stat-sub">Based on range center</span>
                </div>

                <div className="range-summary-box">
                  <span className="stat-label">Full Measured Span</span>
                  <span className="stat-value" id="range-summary-full-span">
                    {formatRangeSpan(detectedRange.lowMidi, detectedRange.highMidi)}
                  </span>
                  <span className="stat-sub mono">
                    {rangeSpanSemitones} semitones · {(rangeSpanSemitones / 12).toFixed(1)} octaves
                  </span>
                </div>

                <div className="range-summary-box">
                  <span className="stat-label">Comfortable Tessitura</span>
                  <span className="stat-value text-good" id="range-summary-tessitura">
                    {formatRangeSpan(
                      detectedRange.comfortableLowMidi,
                      detectedRange.comfortableHighMidi,
                    )}
                  </span>
                  <span className="stat-sub">Auto-transpose target zone</span>
                </div>
              </div>

              <PianoKeyboard
                startMidi={Math.min(36, detectedRange.lowMidi - 3)}
                endMidi={Math.max(84, detectedRange.highMidi + 3)}
                vocalRange={detectedRange}
                notation={notation}
                height={108}
                onNoteOn={handlePianoNoteOn}
                onNoteOff={handlePianoNoteOff}
              />

              {savedRange && (
                <div className="callout callout-good" id="range-saved-confirmation">
                  <CheckCircle2 size={16} className="text-good" style={{ flexShrink: 0, marginTop: 2 }} />
                  <div className="stack-sm" style={{ gap: 2 }}>
                    <strong>Vocal Profile Saved</strong>
                    <span className="field-hint" style={{ color: 'var(--text-secondary)' }}>
                      Your {savedRange.voiceType} range ({formatRangeSpan(savedRange.lowMidi, savedRange.highMidi)}) is now active across Warmups, Ear Training, and Sing-Along Studio.
                    </span>
                  </div>
                </div>
              )}

              <div className="row-wrap" style={{ justifyContent: 'flex-end', gap: 'var(--space-3)' }}>
                {savedRange && (
                  <button
                    id="btn-range-go-home"
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => setActiveView('home')}
                  >
                    Back to Daily Studio
                  </button>
                )}

                <button
                  id="btn-save-range"
                  type="button"
                  className={`btn btn-lg ${savedRange ? 'btn-secondary' : 'btn-primary'}`}
                  onClick={handleSaveRange}
                >
                  <Save size={15} />
                  {savedRange ? 'Update Saved Range' : 'Save Vocal Range'}
                </button>

                <button
                  id="btn-range-start-workout"
                  type="button"
                  className="btn btn-primary btn-lg"
                  onClick={handleStartDailyWorkout}
                  disabled={!savedRange && !state.profile.range}
                >
                  <Play size={15} />
                  Start Daily Workout
                </button>
              </div>
            </>
          ) : (
            <div className="empty-state" style={{ padding: 'var(--space-6)' }}>
              <span className="empty-state-title">Complete Steps 2 and 3 to calculate your voice type</span>
              <p className="empty-state-desc">
                Capture a comfortable low note and a high note at least 6 semitones higher to unlock your personalized range summary.
              </p>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
