import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Ear,
  Info,
  Mic,
  Play,
  RotateCcw,
  Square,
  Target,
  Volume2,
  X,
} from 'lucide-react';
import type {
  DifficultyPreset,
  EarDrillType,
  EarQuestion,
  IntervalEvaluation,
  MicLevelState,
  PitchSample,
  SkillLevel,
  TakeReport,
} from '../types/models';
import { getMicEngine, getSynthEngine } from '../audio';
import {
  INTERVAL_DEFINITIONS,
  evaluateTake,
  formatPitchLabel,
  generateEarQuestion,
  getIntervalByKey,
  getMilestoneById,
} from '../core';
import { useCantioStore } from '../storage';
import { PitchHighwayCanvas, TunerGauge, formatBiasSummary } from '../components';
import './song-views.css';

export interface SharedAudioProps {
  liveSample: PitchSample | null;
  micLevel: MicLevelState;
  micActive: boolean;
  audioError: string | null;
  startAudioInput: () => Promise<void>;
  stopAudioInput: () => void;
}

type EarPhase = 'ready' | 'listening' | 'singing' | 'feedback';

const DRILL_MODES: Array<{ id: string; type: EarDrillType; label: string }> = [
  { id: 'ear-mode-pitch', type: 'pitch', label: 'Pitch Match' },
  { id: 'ear-mode-interval', type: 'interval', label: 'Interval Trainer' },
  { id: 'ear-mode-phrase', type: 'phrase', label: 'Melodic Phrase Echo' },
];

const PHASE_STEPS: Array<{ key: EarPhase; num: number; label: string }> = [
  { key: 'ready', num: 1, label: 'Ready' },
  { key: 'listening', num: 2, label: 'Listen' },
  { key: 'singing', num: 3, label: 'Sing Back' },
  { key: 'feedback', num: 4, label: 'Feedback' },
];

function difficultyToSkillLevel(preset: DifficultyPreset): SkillLevel {
  if (preset === 'strict') return 'advanced';
  if (preset === 'standard') return 'intermediate';
  return 'beginner';
}

function getNotesDurationMs(notes: EarQuestion['targetNotes'], padMs = 300): number {
  if (notes.length === 0) return 1800;
  const maxEnd = notes.reduce((max, n) => Math.max(max, n.startMs + n.durationMs), 0);
  return Math.max(1200, maxEnd + padMs);
}

function findActiveTargetMidi(notes: EarQuestion['targetNotes'], timeMs: number): number | null {
  for (const n of notes) {
    if (timeMs >= n.startMs && timeMs <= n.startMs + n.durationMs) {
      return n.midi;
    }
  }
  // If between adjacent notes within a tiny 120ms bridge, hold the upcoming note cleanly
  for (const n of notes) {
    if (timeMs < n.startMs && n.startMs - timeMs <= 120) {
      return n.midi;
    }
  }
  return null;
}

export const EarTrainingView: React.FC<SharedAudioProps> = ({
  liveSample,
  micActive,
  audioError,
  startAudioInput,
}) => {
  const {
    state,
    navContext,
    clearNavContext,
    recordSession,
    markWorkoutStageComplete,
    showToast,
  } = useCantioStore();

  const [drillType, setDrillType] = useState<EarDrillType>(
    () => navContext?.earDrillType ?? 'pitch',
  );
  const [focusIntervalKeys, setFocusIntervalKeys] = useState<string[]>(
    () => navContext?.focusIntervalKeys ?? [],
  );
  const [workoutMeta, setWorkoutMeta] = useState<{ dateKey: string; stageId: string } | null>(() =>
    navContext?.workoutDateKey && navContext?.workoutStageId
      ? { dateKey: navContext.workoutDateKey, stageId: navContext.workoutStageId }
      : null,
  );
  const [activeMilestoneId, setActiveMilestoneId] = useState<string | undefined>(
    () => navContext?.milestoneId,
  );

  const skillLevel = difficultyToSkillLevel(state.settings.difficulty);

  const [question, setQuestion] = useState<EarQuestion>(() =>
    generateEarQuestion(navContext?.earDrillType ?? 'pitch', state.profile.range, {
      difficulty: difficultyToSkillLevel(state.settings.difficulty),
      focusIntervalKeys: navContext?.focusIntervalKeys,
    }),
  );

  const [phase, setPhase] = useState<EarPhase>('ready');
  const [singTimeMs, setSingTimeMs] = useState(0);
  const [pitchTrace, setPitchTrace] = useState<PitchSample[]>([]);
  const [report, setReport] = useState<TakeReport | null>(null);
  const [roundCount, setRoundCount] = useState(0);

  // Mutable refs for crisp 60fps capture and safe unmount cleanup
  const phaseRef = useRef<EarPhase>('ready');
  phaseRef.current = phase;

  const questionRef = useRef<EarQuestion>(question);
  questionRef.current = question;

  const traceRef = useRef<PitchSample[]>([]);
  const singStartPerfRef = useRef<number>(0);
  const singRafRef = useRef<number | null>(null);
  const listenFallbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pitchUnsubRef = useRef<(() => void) | null>(null);
  const simulatedModeRef = useRef(state.settings.audio.simulatedVoiceMode);
  simulatedModeRef.current = state.settings.audio.simulatedVoiceMode;

  const targetDurationMs = useMemo(
    () => getNotesDurationMs(question.targetNotes, 320),
    [question],
  );

  const clearTimersAndAudio = useCallback(() => {
    if (listenFallbackTimerRef.current !== null) {
      clearTimeout(listenFallbackTimerRef.current);
      listenFallbackTimerRef.current = null;
    }
    if (singRafRef.current !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(singRafRef.current);
      singRafRef.current = null;
    }
    if (pitchUnsubRef.current) {
      pitchUnsubRef.current();
      pitchUnsubRef.current = null;
    }
    getSynthEngine().stop();
    getMicEngine().setSimulatedTarget(null);
  }, []);

  // Unmount cleanup
  useEffect(() => {
    return () => {
      clearTimersAndAudio();
    };
  }, [clearTimersAndAudio]);

  // Honor incoming navContext deep links (e.g. Daily Workout / Skill Path / Progress weakest intervals)
  useEffect(() => {
    if (!navContext) return;
    const nextType = navContext.earDrillType ?? drillType;
    const nextFocus = navContext.focusIntervalKeys ?? [];

    clearTimersAndAudio();
    setDrillType(nextType);
    setFocusIntervalKeys(nextFocus);
    if (navContext.workoutDateKey && navContext.workoutStageId) {
      setWorkoutMeta({
        dateKey: navContext.workoutDateKey,
        stageId: navContext.workoutStageId,
      });
    }
    if (navContext.milestoneId) {
      setActiveMilestoneId(navContext.milestoneId);
    }

    const fresh = generateEarQuestion(nextType, state.profile.range, {
      difficulty: skillLevel,
      focusIntervalKeys: nextFocus.length > 0 ? nextFocus : undefined,
    });
    setQuestion(fresh);
    setPhase('ready');
    setSingTimeMs(0);
    setPitchTrace([]);
    traceRef.current = [];
    setReport(null);
    clearNavContext();
  }, [navContext, drillType, state.profile.range, skillLevel, clearNavContext, clearTimersAndAudio]);

  const finishSingingAndEvaluate = useCallback(() => {
    if (phaseRef.current !== 'singing') return;

    if (singRafRef.current !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(singRafRef.current);
      singRafRef.current = null;
    }
    if (pitchUnsubRef.current) {
      pitchUnsubRef.current();
      pitchUnsubRef.current = null;
    }
    getMicEngine().setSimulatedTarget(null);

    const q = questionRef.current;
    const captured = traceRef.current.slice();
    const elapsedMs = Math.max(
      400,
      Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - singStartPerfRef.current),
    );
    const totalTargetMs = getNotesDurationMs(q.targetNotes, 320);

    const evaluated = evaluateTake(captured, q.targetNotes, {
      difficulty: state.settings.difficulty,
      durationMs: Math.max(elapsedMs, totalTargetMs),
    });

    // Ensure Pitch Match updates Unison stat & Interval Trainer updates its interval stat cleanly
    const intervalResults: IntervalEvaluation[] = [...evaluated.intervalResults];
    if (q.type === 'pitch' && intervalResults.length === 0 && evaluated.noteScores.length > 0) {
      const n0 = evaluated.noteScores[0];
      if (n0.status !== 'missed') {
        intervalResults.push({
          intervalKey: 'unison',
          semitones: 0,
          label: 'Unison',
          accurate: n0.status === 'in-tune',
          centsError: n0.meanCentsError,
        });
      }
    }

    // Determine milestone eligibility
    let milestoneId = activeMilestoneId;
    if (!milestoneId) {
      if (q.type === 'pitch') {
        milestoneId = state.profile.completedMilestones.includes('ms-1-pitch')
          ? 'ms-3-pitch-accuracy'
          : 'ms-1-pitch';
      } else if (q.type === 'interval') {
        milestoneId = 'ms-3-thirds-fifths';
      } else {
        milestoneId = 'ms-3-phrase-echo';
      }
    }
    const milestoneMeta = milestoneId ? getMilestoneById(milestoneId) : undefined;

    const modeLabel =
      q.type === 'pitch'
        ? 'Pitch Match'
        : q.type === 'interval'
          ? 'Interval Trainer'
          : 'Phrase Echo';

    recordSession({
      mode: 'ear',
      title: `Ear Training · ${modeLabel}${q.intervalLabel ? ` (${q.intervalLabel})` : ''}`,
      durationSec: Math.max(1, Math.round(elapsedMs / 1000)),
      score: evaluated.overallScore,
      pitchAccuracyPct: evaluated.pitchAccuracyPct,
      meanBiasCents: evaluated.meanBiasCents,
      intervalResults,
      ...(milestoneId ? { milestoneId } : {}),
      ...(milestoneMeta ? { milestoneMasteryThreshold: milestoneMeta.minScoreToMaster } : {}),
    });

    if (workoutMeta) {
      markWorkoutStageComplete(workoutMeta.dateKey, workoutMeta.stageId);
    }

    setPitchTrace(captured);
    setReport(evaluated);
    setRoundCount((c) => c + 1);
    setPhase('feedback');
  }, [
    state.settings.difficulty,
    state.profile.completedMilestones,
    activeMilestoneId,
    recordSession,
    workoutMeta,
    markWorkoutStageComplete,
  ]);

  const startSingingPhase = useCallback(async () => {
    clearTimersAndAudio();

    if (!micActive) {
      await startAudioInput();
    }

    const mic = getMicEngine();
    mic.resetSmoother();

    const q = questionRef.current;
    const totalMs = getNotesDurationMs(q.targetNotes, 320);

    traceRef.current = [];
    setPitchTrace([]);
    setReport(null);
    setSingTimeMs(0);
    setPhase('singing');
    phaseRef.current = 'singing';

    const startPerf = typeof performance !== 'undefined' ? performance.now() : Date.now();
    singStartPerfRef.current = startPerf;

    // Immediately drive simulated target if enabled so first frames align with target note 0
    if (simulatedModeRef.current && q.targetNotes.length > 0) {
      mic.setSimulatedTarget(findActiveTargetMidi(q.targetNotes, 0) ?? q.targetNotes[0].midi);
    }

    pitchUnsubRef.current = mic.onPitch((sample) => {
      if (phaseRef.current !== 'singing') return;
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const elapsed = Math.max(0, now - singStartPerfRef.current);
      traceRef.current.push({
        ...sample,
        timeMs: elapsed,
      });
    });

    const tick = () => {
      if (phaseRef.current !== 'singing') return;
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const elapsed = Math.max(0, now - singStartPerfRef.current);

      setSingTimeMs(elapsed);
      setPitchTrace(traceRef.current.slice());

      if (simulatedModeRef.current) {
        const activeMidi = findActiveTargetMidi(questionRef.current.targetNotes, elapsed);
        mic.setSimulatedTarget(activeMidi);
      }

      if (elapsed >= totalMs) {
        finishSingingAndEvaluate();
        return;
      }

      if (typeof requestAnimationFrame === 'function') {
        singRafRef.current = requestAnimationFrame(tick);
      }
    };

    if (typeof requestAnimationFrame === 'function') {
      singRafRef.current = requestAnimationFrame(tick);
    }
  }, [clearTimersAndAudio, micActive, startAudioInput, finishSingingAndEvaluate]);

  const playReferenceNotes = useCallback(
    (autoTransitionToSing: boolean) => {
      clearTimersAndAudio();
      const q = questionRef.current;
      const refDurationMs = getNotesDurationMs(q.referenceNotes, 180);

      if (autoTransitionToSing) {
        setPhase('listening');
        phaseRef.current = 'listening';
      }

      const synth = getSynthEngine();
      synth.setMixer({
        pianoVolume: Math.max(0.65, state.settings.pianoVolume),
        guideVolume: 0,
        backingVolume: 0,
        metronomeEnabled: false,
      });

      let transitioned = false;
      const onDone = () => {
        if (transitioned) return;
        transitioned = true;
        if (listenFallbackTimerRef.current !== null) {
          clearTimeout(listenFallbackTimerRef.current);
          listenFallbackTimerRef.current = null;
        }
        if (autoTransitionToSing && phaseRef.current === 'listening') {
          void startSingingPhase();
        }
      };

      synth.scheduleSequence({
        melody: q.referenceNotes,
        bpm: q.bpm,
        countInBeats: 0,
        durationMs: refDurationMs,
        onComplete: onDone,
      });

      void synth.resume().then(() => synth.play());

      // Reliable wall-clock fallback when AudioContext is suspended (e.g., headless CI)
      listenFallbackTimerRef.current = setTimeout(onDone, refDurationMs + 280);
    },
    [clearTimersAndAudio, state.settings.pianoVolume, startSingingPhase],
  );

  const loadNewQuestion = useCallback(
    (nextType: EarDrillType, nextFocus: string[] = focusIntervalKeys) => {
      clearTimersAndAudio();
      const fresh = generateEarQuestion(nextType, state.profile.range, {
        difficulty: skillLevel,
        focusIntervalKeys: nextType === 'interval' && nextFocus.length > 0 ? nextFocus : undefined,
      });
      setQuestion(fresh);
      setPhase('ready');
      setSingTimeMs(0);
      setPitchTrace([]);
      traceRef.current = [];
      setReport(null);
    },
    [clearTimersAndAudio, focusIntervalKeys, state.profile.range, skillLevel],
  );

  const handleSelectMode = (nextType: EarDrillType) => {
    setDrillType(nextType);
    const nextFocus = nextType === 'interval' ? focusIntervalKeys : [];
    if (nextType !== 'interval') {
      setFocusIntervalKeys([]);
    }
    loadNewQuestion(nextType, nextFocus);
  };

  const handleTryAgain = () => {
    clearTimersAndAudio();
    setSingTimeMs(0);
    setPitchTrace([]);
    traceRef.current = [];
    setReport(null);
    playReferenceNotes(true);
  };

  const handleDrillWeakest = () => {
    const practiced = Object.values(state.profile.intervalStats).filter(
      (s) => s.attempts > 0 && s.semitones !== 0,
    );
    let weakKeys: string[];
    if (practiced.length > 0) {
      weakKeys = practiced
        .sort((a, b) =>
          a.accuracyPct !== b.accuracyPct
            ? a.accuracyPct - b.accuracyPct
            : Math.abs(b.avgCentsError) - Math.abs(a.avgCentsError),
        )
        .slice(0, 3)
        .map((s) => s.intervalKey);
    } else {
      weakKeys = ['asc-4', 'asc-7', 'desc-3'];
    }

    setDrillType('interval');
    setFocusIntervalKeys(weakKeys);
    loadNewQuestion('interval', weakKeys);
    showToast(
      `Drilling ${weakKeys.map((k) => getIntervalByKey(k)?.shortLabel ?? k).join(', ')}`,
      'info',
    );
  };

  const handleClickHeatmapInterval = (intervalKey: string) => {
    if (intervalKey === 'unison') {
      setDrillType('pitch');
      setFocusIntervalKeys([]);
      loadNewQuestion('pitch', []);
      return;
    }
    const nextFocus = [intervalKey];
    setDrillType('interval');
    setFocusIntervalKeys(nextFocus);
    loadNewQuestion('interval', nextFocus);
  };

  // Active target MIDI for TunerGauge during singing
  const activeTargetMidi =
    phase === 'singing'
      ? findActiveTargetMidi(question.targetNotes, singTimeMs) ??
        question.targetNotes[0]?.midi ??
        null
      : question.targetNotes[0]?.midi ?? null;

  // Partition INTERVAL_DEFINITIONS for clean heatmap groups
  const unisonAndAscending = useMemo(
    () => INTERVAL_DEFINITIONS.filter((d) => d.semitones >= 0),
    [],
  );
  const descendingIntervals = useMemo(
    () => INTERVAL_DEFINITIONS.filter((d) => d.semitones < 0),
    [],
  );

  const phaseOrder: Record<EarPhase, number> = {
    ready: 0,
    listening: 1,
    singing: 2,
    feedback: 3,
  };

  const singProgressPct = Math.min(100, Math.round((singTimeMs / Math.max(1, targetDurationMs)) * 100));

  return (
    <div className="view-root" data-view="ear">
      <header className="page-header">
        <div className="page-header-meta">
          <span className="page-eyebrow">Inner Ear &amp; Intonation</span>
          <h1 className="page-title">Ear Training Studio</h1>
          <p className="page-subtitle">
            Listen to each acoustic reference, internalize the pitch center, and sing it back with
            real-time visual intonation feedback.
          </p>
        </div>

        <div className="page-actions">
          <div className="segmented-control" role="tablist" aria-label="Ear training drill mode">
            {DRILL_MODES.map((m) => (
              <button
                key={m.id}
                id={m.id}
                type="button"
                role="tab"
                aria-selected={drillType === m.type}
                className={`segmented-option${drillType === m.type ? ' active' : ''}`}
                onClick={() => handleSelectMode(m.type)}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>
      </header>

      {/* Active focus or error notice */}
      {focusIntervalKeys.length > 0 && drillType === 'interval' && (
        <div className="callout callout-info row-between">
          <div className="row-sm">
            <Target size={16} className="text-accent" />
            <span>
              <strong>Focused Interval Drill:</strong>{' '}
              {focusIntervalKeys
                .map((k) => getIntervalByKey(k)?.label ?? k)
                .join(' · ')}
            </span>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => {
              setFocusIntervalKeys([]);
              loadNewQuestion('interval', []);
            }}
          >
            <X size={13} />
            All Intervals
          </button>
        </div>
      )}

      {audioError && (
        <div className="callout callout-off">
          <Info size={16} className="text-off" />
          <span>{audioError}</span>
        </div>
      )}

      {/* Visual Phase Stepper */}
      <div className="ear-phase-bar" role="status" aria-live="polite" data-phase={phase}>
        {PHASE_STEPS.map((step, idx) => {
          const currentIdx = phaseOrder[phase];
          const isDone = idx < currentIdx;
          const isActive = idx === currentIdx;
          return (
            <div
              key={step.key}
              className={`ear-phase-step${isActive ? ' active' : ''}${isDone ? ' done' : ''}`}
            >
              <span className="ear-phase-num">
                {isDone ? <CheckCircle2 size={12} /> : step.num}
              </span>
              <span>{step.label}</span>
            </div>
          );
        })}
      </div>

      {/* Main Drill Stage */}
      <section className="studio-panel" aria-label="Active ear training exercise">
        <div className="ear-prompt-banner">
          <div className="stack-sm" style={{ gap: 4 }}>
            <div className="row-sm">
              <span className="badge badge-accent">
                <Ear size={12} />
                {drillType === 'pitch'
                  ? 'Pitch Match'
                  : drillType === 'interval'
                    ? question.intervalLabel ?? 'Interval'
                    : `${question.targetNotes.length}-Note Phrase`}
              </span>
              {roundCount > 0 && (
                <span className="badge badge-neutral mono">Round {roundCount + 1}</span>
              )}
              {state.settings.audio.simulatedVoiceMode && (
                <span className="badge badge-accent">Sim Voice Auto-Sing</span>
              )}
            </div>
            <p className="ear-prompt-text">{question.prompt}</p>
          </div>

          <div className="row-sm">
            {phase === 'ready' && (
              <>
                <button
                  id="btn-ear-play"
                  type="button"
                  className="btn btn-primary"
                  onClick={() => playReferenceNotes(true)}
                >
                  <Play size={15} />
                  Play Reference
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => loadNewQuestion(drillType)}
                >
                  Skip
                </button>
              </>
            )}

            {phase === 'listening' && (
              <>
                <span className="badge badge-accent">
                  <Volume2 size={12} />
                  Listening to reference...
                </span>
                <button
                  id="btn-ear-replay"
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => playReferenceNotes(true)}
                >
                  <RotateCcw size={13} />
                  Replay Reference
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => void startSingingPhase()}
                >
                  <Mic size={13} />
                  Sing Now
                </button>
              </>
            )}

            {phase === 'singing' && (
              <>
                <span className="badge badge-good mono">
                  <Mic size={12} />
                  Capturing · {singProgressPct}%
                </span>
                <button
                  id="btn-ear-finish-early"
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={finishSingingAndEvaluate}
                >
                  <Square size={12} />
                  Finish Singing Early
                </button>
              </>
            )}

            {phase === 'feedback' && (
              <>
                <button
                  id="btn-ear-replay"
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => playReferenceNotes(false)}
                >
                  <Volume2 size={13} />
                  Replay Reference
                </button>
                <button
                  id="btn-ear-retry"
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={handleTryAgain}
                >
                  <RotateCcw size={13} />
                  Try Again
                </button>
                <button
                  id="btn-ear-next"
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => loadNewQuestion(drillType)}
                >
                  Next Question
                  <ArrowRight size={14} />
                </button>
              </>
            )}
          </div>
        </div>

        <div className="studio-panel-body stack">
          {/* Singing Progress Bar */}
          {phase === 'singing' && (
            <div className="progress-bar" aria-label="Singing capture progress">
              <div className="progress-bar-fill" style={{ width: `${singProgressPct}%` }} />
            </div>
          )}

          {/* Highway + Tuner Split Stage */}
          <div className="ear-stage-grid">
            <PitchHighwayCanvas
              pitchTrace={pitchTrace}
              currentTimeMs={phase === 'feedback' ? targetDurationMs : singTimeMs}
              targetNotes={
                phase === 'singing' || phase === 'feedback' ? question.targetNotes : undefined
              }
              mode={phase === 'feedback' ? 'review' : 'highway'}
              windowMs={Math.max(4200, targetDurationMs + 800)}
              totalDurationMs={targetDurationMs}
              notation={state.settings.notation}
              keyRootMidi={question.rootMidi}
              scaleType="major"
              showInKeyShading={state.settings.showInKeyShading}
              difficulty={state.settings.difficulty}
              vocalRange={state.profile.range}
              height={260}
              label={
                phase === 'ready'
                  ? 'Press Play Reference to hear the target'
                  : phase === 'listening'
                    ? 'Listening to piano reference...'
                    : phase === 'singing'
                      ? 'Sing back now'
                      : 'Take review'
              }
            />

            <TunerGauge
              sample={liveSample}
              targetMidi={phase === 'singing' ? activeTargetMidi : null}
              notation={state.settings.notation}
              keyRootMidi={question.rootMidi}
              difficulty={state.settings.difficulty}
              compact
            />
          </div>

          {/* Instant Feedback Summary */}
          {phase === 'feedback' && report && (
            <div className="stack" id="ear-feedback-card">
              <div className="ear-feedback-summary">
                <div className="stat-card">
                  <span className="stat-label">Overall Score</span>
                  <span
                    className={`stat-value ${
                      report.overallScore >= 80
                        ? 'text-good'
                        : report.overallScore >= 60
                          ? 'text-close'
                          : 'text-off'
                    }`}
                  >
                    {Math.round(report.overallScore)}%
                  </span>
                  <span className="stat-sub">Weighted pitch &amp; steadiness</span>
                </div>

                <div className="stat-card">
                  <span className="stat-label">Pitch Accuracy</span>
                  <span className="stat-value">{Math.round(report.pitchAccuracyPct)}%</span>
                  <span className="stat-sub">Inside tolerance zone</span>
                </div>

                <div className="stat-card">
                  <span className="stat-label">Cents Bias</span>
                  <span className="stat-value">{formatBiasSummary(report.meanBiasCents)}</span>
                  <span className="stat-sub">Mean center offset</span>
                </div>

                <div className="stat-card">
                  <span className="stat-label">Stability</span>
                  <span className="stat-value">{Math.round(report.stabilityPct)}%</span>
                  <span className="stat-sub">
                    {report.vibratoDetected && report.vibratoRateHz
                      ? `Vibrato ${report.vibratoRateHz} Hz`
                      : 'Tone steadiness'}
                  </span>
                </div>
              </div>

              {/* Per-note pitch breakdown */}
              <div className="row-between row-wrap">
                <div className="ear-note-chips">
                  <span className="field-label">Target Notes:</span>
                  {report.noteScores.map((ns) => {
                    const cls =
                      ns.status === 'in-tune'
                        ? 'good'
                        : ns.status === 'close'
                          ? 'close'
                          : ns.status === 'off-pitch'
                            ? 'off'
                            : '';
                    return (
                      <span key={ns.noteIndex} className={`ear-note-chip ${cls}`}>
                        {formatPitchLabel(ns.targetMidi, state.settings.notation, question.rootMidi)}
                        {ns.status !== 'missed'
                          ? ` (${ns.meanCentsError >= 0 ? '+' : ''}${Math.round(ns.meanCentsError)}¢)`
                          : ' (missed)'}
                      </span>
                    );
                  })}
                </div>
              </div>

              {/* Coaching tip */}
              {report.tips.length > 0 && (
                <div className="stack-sm">
                  {report.tips.slice(0, 2).map((tip) => (
                    <div
                      key={tip.id}
                      className={`callout ${
                        tip.severity === 'positive'
                          ? 'callout-good'
                          : tip.severity === 'focus'
                            ? 'callout-warn'
                            : 'callout-info'
                      }`}
                    >
                      {tip.severity === 'positive' ? (
                        <CheckCircle2 size={16} className="text-good" />
                      ) : tip.severity === 'focus' ? (
                        <Target size={16} className="text-close" />
                      ) : (
                        <Info size={16} className="text-accent" />
                      )}
                      <div className="stack-sm" style={{ gap: 2 }}>
                        <strong>{tip.title}</strong>
                        <span className="text-secondary">{tip.message}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      {/* Interval Mastery Heatmap */}
      <section className="studio-card" aria-label="Interval mastery heatmap">
        <div className="studio-card-header row-wrap">
          <div className="stack-sm" style={{ gap: 2 }}>
            <h2 className="studio-card-title">Interval Mastery Heatmap</h2>
            <p className="field-hint">
              Tracks accuracy across Unison through Octave (ascending &amp; descending). Click any
              interval to focus-drill it immediately.
            </p>
          </div>
          <button
            id="btn-ear-drill-weakest"
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={handleDrillWeakest}
          >
            <Target size={14} />
            Drill Weakest Intervals
          </button>
        </div>

        <div className="ear-heatmap-group">
          <span className="ear-heatmap-group-title">Unison &amp; Ascending (P1 – P8 ↑)</span>
          <div className="ear-heatmap-grid">
            {unisonAndAscending.map((def) => {
              const stat = state.profile.intervalStats[def.key];
              const practiced = Boolean(stat && stat.attempts > 0);
              const tierClass = !practiced
                ? ''
                : stat.accuracyPct >= 80
                  ? 'tier-good'
                  : stat.accuracyPct >= 60
                    ? 'tier-close'
                    : 'tier-off';
              const isFocused = focusIntervalKeys.includes(def.key);

              return (
                <button
                  key={def.key}
                  type="button"
                  className={`ear-interval-cell ${tierClass}${isFocused ? ' focused' : ''}`}
                  onClick={() => handleClickHeatmapInterval(def.key)}
                  title={
                    practiced
                      ? `${def.label}: ${Math.round(stat.accuracyPct)}% accuracy over ${stat.attempts} attempt(s), avg error ${stat.avgCentsError >= 0 ? '+' : ''}${Math.round(stat.avgCentsError)}¢`
                      : `Click to practice ${def.label}`
                  }
                >
                  <div className="ear-interval-top">
                    <span className="ear-interval-short">{def.shortLabel}</span>
                    <span className="ear-interval-acc">
                      {practiced ? `${Math.round(stat.accuracyPct)}%` : '—'}
                    </span>
                  </div>
                  <span className="ear-interval-name">{def.name}</span>
                  <span className="ear-interval-meta">
                    {practiced ? `${stat.attempts} reps` : 'Unpracticed'}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="ear-heatmap-group">
          <span className="ear-heatmap-group-title">Descending (m2 ↓ – P8 ↓)</span>
          <div className="ear-heatmap-grid">
            {descendingIntervals.map((def) => {
              const stat = state.profile.intervalStats[def.key];
              const practiced = Boolean(stat && stat.attempts > 0);
              const tierClass = !practiced
                ? ''
                : stat.accuracyPct >= 80
                  ? 'tier-good'
                  : stat.accuracyPct >= 60
                    ? 'tier-close'
                    : 'tier-off';
              const isFocused = focusIntervalKeys.includes(def.key);

              return (
                <button
                  key={def.key}
                  type="button"
                  className={`ear-interval-cell ${tierClass}${isFocused ? ' focused' : ''}`}
                  onClick={() => handleClickHeatmapInterval(def.key)}
                  title={
                    practiced
                      ? `${def.label}: ${Math.round(stat.accuracyPct)}% accuracy over ${stat.attempts} attempt(s), avg error ${stat.avgCentsError >= 0 ? '+' : ''}${Math.round(stat.avgCentsError)}¢`
                      : `Click to practice ${def.label}`
                  }
                >
                  <div className="ear-interval-top">
                    <span className="ear-interval-short">{def.shortLabel}</span>
                    <span className="ear-interval-acc">
                      {practiced ? `${Math.round(stat.accuracyPct)}%` : '—'}
                    </span>
                  </div>
                  <span className="ear-interval-name">{def.name}</span>
                  <span className="ear-interval-meta">
                    {practiced ? `${stat.attempts} reps` : 'Unpracticed'}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </section>
    </div>
  );
};
