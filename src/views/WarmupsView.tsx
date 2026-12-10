import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Flag,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
  Wind,
} from 'lucide-react';
import type {
  BreathPattern,
  ExerciseCategory,
  ExerciseDefinition,
  MicLevelState,
  NoteEvent,
  PitchSample,
  PracticeMode,
  SavedRecording,
  TakeReport,
} from '../types/models';
import {
  RecorderEngine,
  SyncedTakePlayer,
  getMicEngine,
  getSynthEngine,
  type SequencerTickInfo,
} from '../audio';
import {
  EXERCISES,
  SKILL_CHAPTERS,
  computeAutoTranspose,
  evaluateTake,
  formatKeySignature,
  getExerciseById,
  resolveExerciseNotes,
} from '../core';
import {
  AudioMixerBar,
  BreathPacer,
  PitchHighwayCanvas,
  TakeReviewModal,
  TunerGauge,
  clamp,
  formatMidiLabel,
  formatTimeMs,
  type BreathPhase,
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

type CategoryFilter = 'all' | ExerciseCategory;

const CATEGORY_TABS: ReadonlyArray<{ id: CategoryFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'breath', label: 'Breath & Sustain' },
  { id: 'warmup', label: 'Warmups' },
  { id: 'scale', label: 'Scales' },
  { id: 'agility', label: 'Agility' },
];

const CATEGORY_LABEL: Record<ExerciseCategory, string> = {
  breath: 'Breath & Sustain',
  warmup: 'Warmup',
  scale: 'Scale',
  agility: 'Agility',
};

const EXERCISE_MILESTONE_FALLBACK: Record<string, { id: string; minScore: number }> = {
  'breath-box-448': { id: 'ms-1-breath', minScore: 70 },
  'breath-long-tone': { id: 'ms-2-long-tone', minScore: 78 },
  'warmup-lip-trill-5': { id: 'ms-2-warmups', minScore: 78 },
  'warmup-vocal-siren': { id: 'ms-2-warmups', minScore: 78 },
  'scale-5-note-major': { id: 'ms-2-major-scales', minScore: 80 },
  'scale-full-major': { id: 'ms-2-major-scales', minScore: 80 },
  'agility-octave-arpeggio': { id: 'ms-4-agility', minScore: 85 },
  'agility-rossini-9': { id: 'ms-4-agility', minScore: 85 },
  'scale-chromatic-tuning': { id: 'ms-4-chromatic', minScore: 85 },
};

function resolveMilestoneForExercise(
  exerciseId: string,
  explicitMilestoneId?: string | null,
): { milestoneId?: string; threshold?: number } {
  if (explicitMilestoneId) {
    for (const ch of SKILL_CHAPTERS) {
      const m = ch.milestones.find((item) => item.id === explicitMilestoneId);
      if (m) return { milestoneId: m.id, threshold: m.minScoreToMaster };
    }
    return { milestoneId: explicitMilestoneId, threshold: 75 };
  }

  for (const ch of SKILL_CHAPTERS) {
    const match = ch.milestones.find((m) => m.exerciseId === exerciseId);
    if (match) {
      return { milestoneId: match.id, threshold: match.minScoreToMaster };
    }
  }

  const fallback = EXERCISE_MILESTONE_FALLBACK[exerciseId];
  if (fallback) {
    return { milestoneId: fallback.id, threshold: fallback.minScore };
  }
  return {};
}

interface BreathStep {
  phase: 'inhale' | 'hold' | 'exhale' | 'rest';
  durationSec: number;
}

function getBreathSteps(pattern: BreathPattern): BreathStep[] {
  const steps: BreathStep[] = [];
  if (pattern.inhaleSec > 0) steps.push({ phase: 'inhale', durationSec: pattern.inhaleSec });
  if (pattern.holdSec > 0) steps.push({ phase: 'hold', durationSec: pattern.holdSec });
  if (pattern.exhaleSec > 0) steps.push({ phase: 'exhale', durationSec: pattern.exhaleSec });
  if (pattern.restSec && pattern.restSec > 0) {
    steps.push({ phase: 'rest', durationSec: pattern.restSec });
  }
  return steps.length > 0 ? steps : [{ phase: 'exhale', durationSec: 4 }];
}

function computeBreathSnapshot(pattern: BreathPattern, elapsedSec: number): {
  phase: BreathPhase;
  progress: number;
  remainingSec: number;
  cycle: number;
  totalDurationSec: number;
} {
  const steps = getBreathSteps(pattern);
  const totalCycles = Math.max(1, pattern.cycles);
  const cycleDurationSec = steps.reduce((sum, s) => sum + s.durationSec, 0);
  const totalDurationSec = cycleDurationSec * totalCycles;

  if (elapsedSec <= 0) {
    return {
      phase: 'idle',
      progress: 0,
      remainingSec: steps[0].durationSec,
      cycle: 1,
      totalDurationSec,
    };
  }

  if (elapsedSec >= totalDurationSec) {
    return {
      phase: 'complete',
      progress: 1,
      remainingSec: 0,
      cycle: totalCycles,
      totalDurationSec,
    };
  }

  const cycleIdx = Math.min(totalCycles - 1, Math.floor(elapsedSec / cycleDurationSec));
  const inCycleSec = elapsedSec - cycleIdx * cycleDurationSec;

  let acc = 0;
  let active = steps[0];
  for (const step of steps) {
    if (inCycleSec < acc + step.durationSec) {
      active = step;
      break;
    }
    acc += step.durationSec;
  }

  const stepElapsed = Math.max(0, inCycleSec - acc);
  const progress = clamp(stepElapsed / Math.max(0.001, active.durationSec), 0, 1);
  const remainingSec = Math.max(0, active.durationSec - stepElapsed);

  return {
    phase: active.phase,
    progress,
    remainingSec,
    cycle: cycleIdx + 1,
    totalDurationSec,
  };
}

interface ExerciseReviewState {
  exercise: ExerciseDefinition;
  report: TakeReport;
  pitchTrace: PitchSample[];
  targetNotes: NoteEvent[];
  vocalBlob: Blob | null;
  mimeType: string;
  durationMs: number;
  rootMidi: number;
  bpm: number;
  transposeSemitones: number;
  saved: boolean;
}

export function WarmupsView(props: SharedAudioProps): React.ReactElement {
  const { liveSample, micActive, audioError, startAudioInput } = props;
  const {
    state,
    navContext,
    clearNavContext,
    updateSettings,
    updateAudioSettings,
    recordSession,
    saveRecording,
    markWorkoutStageComplete,
    setActiveView,
    showToast,
  } = useCantioStore();

  const { notation, difficulty, showInKeyShading, pianoVolume, guideVolume, metronomeEnabled, countInBeats } =
    state.settings;
  const audioSettings = state.settings.audio;
  const simulatedMode = audioSettings.simulatedVoiceMode;

  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all');
  const [selectedExerciseId, setSelectedExerciseId] = useState<string>(() => {
    if (navContext?.exerciseId && getExerciseById(navContext.exerciseId)) {
      return navContext.exerciseId;
    }
    return EXERCISES[3]?.id ?? EXERCISES[0].id; // default to Gentle Hum Glides or first
  });

  // Track Daily Workout stage or milestone deep-link across the session
  const [activeWorkoutStage, setActiveWorkoutStage] = useState<{
    stageId: string;
    dateKey: string;
  } | null>(() =>
    navContext?.workoutStageId
      ? {
          stageId: navContext.workoutStageId,
          dateKey: navContext.workoutDateKey ?? extractDateKey(new Date().toISOString()),
        }
      : null,
  );
  const [activeMilestoneId, setActiveMilestoneId] = useState<string | null>(
    () => navContext?.milestoneId ?? null,
  );

  const selectedExercise = useMemo<ExerciseDefinition>(
    () => getExerciseById(selectedExerciseId) ?? EXERCISES[0],
    [selectedExerciseId],
  );

  // Compute range-fit auto-transpose for the currently selected exercise
  const autoTranspose = useMemo(() => {
    if (selectedExercise.isBreathOnly || !state.profile.range) return 0;
    const baseNotes = resolveExerciseNotes(
      selectedExercise,
      selectedExercise.baseRootMidi,
      selectedExercise.defaultBpm,
    );
    return computeAutoTranspose(baseNotes, state.profile.range);
  }, [selectedExercise, state.profile.range]);

  const [bpm, setBpm] = useState<number>(selectedExercise.defaultBpm);
  const [transposeSemitones, setTransposeSemitones] = useState<number>(autoTranspose);
  const [guideEnabled, setGuideEnabled] = useState<boolean>(true);

  // Sync BPM & auto-fit transpose when selected exercise or vocal range changes
  useEffect(() => {
    setBpm(selectedExercise.defaultBpm);
    setTransposeSemitones(autoTranspose);
  }, [selectedExercise.id, selectedExercise.defaultBpm, autoTranspose]);

  const effectiveRootMidi = selectedExercise.baseRootMidi + transposeSemitones;

  const resolvedNotes = useMemo<NoteEvent[]>(() => {
    if (selectedExercise.isBreathOnly) return [];
    return resolveExerciseNotes(selectedExercise, effectiveRootMidi, bpm);
  }, [selectedExercise, effectiveRootMidi, bpm]);

  const totalDurationMs = useMemo(() => {
    if (resolvedNotes.length === 0) return 0;
    let maxEnd = 0;
    for (const n of resolvedNotes) {
      if (n.startMs + n.durationMs > maxEnd) maxEnd = n.startMs + n.durationMs;
    }
    return maxEnd + 350;
  }, [resolvedNotes]);

  // Pitched exercise playback, recording & trace state
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [isCountIn, setIsCountIn] = useState<boolean>(false);
  const [countInBeat, setCountInBeat] = useState<number>(0);
  const [currentTimeMs, setCurrentTimeMs] = useState<number>(0);
  const [activeTargetMidi, setActiveTargetMidi] = useState<number | null>(null);
  const [pitchTrace, setPitchTrace] = useState<PitchSample[]>([]);

  const [isRecording, setIsRecording] = useState<boolean>(false);
  const [recordingDurationMs, setRecordingDurationMs] = useState<number>(0);

  // Breath-only exercise controlled timer state (supports true Start / Pause / Reset)
  const [breathRunning, setBreathRunning] = useState<boolean>(false);
  const [breathElapsedSec, setBreathElapsedSec] = useState<number>(0);
  const [breathCompleted, setBreathCompleted] = useState<boolean>(false);
  const breathElapsedRef = useRef<number>(0);
  const breathLoggedRef = useRef<boolean>(false);

  // Take Review modal & SyncedTakePlayer state
  const reviewPlayerRef = useRef<SyncedTakePlayer | null>(null);
  const [reviewState, setReviewState] = useState<ExerciseReviewState | null>(null);
  const [playbackTimeMs, setPlaybackTimeMs] = useState<number>(0);
  const [isPlayingPlayback, setIsPlayingPlayback] = useState<boolean>(false);
  const [playbackVocalMix, setPlaybackVocalMix] = useState<number>(0.78);

  // Mutable refs for real-time callbacks (60fps rAF & high-rate pitch)
  const recorderRef = useRef<RecorderEngine>(new RecorderEngine());
  const pitchTraceRef = useRef<PitchSample[]>([]);
  const isPlayingRef = useRef<boolean>(false);
  const currentTimeMsRef = useRef<number>(0);
  const hasScheduledRef = useRef<boolean>(false);
  const recordArmedRef = useRef<boolean>(false);
  const finishingRef = useRef<boolean>(false);
  const lastSimMidiRef = useRef<number | null>(null);

  const simulatedModeRef = useRef<boolean>(simulatedMode);
  simulatedModeRef.current = simulatedMode;
  const difficultyRef = useRef(difficulty);
  difficultyRef.current = difficulty;
  const resolvedNotesRef = useRef<NoteEvent[]>(resolvedNotes);
  resolvedNotesRef.current = resolvedNotes;
  const totalDurationMsRef = useRef<number>(totalDurationMs);
  totalDurationMsRef.current = totalDurationMs;
  const selectedExerciseRef = useRef<ExerciseDefinition>(selectedExercise);
  selectedExerciseRef.current = selectedExercise;
  const effectiveRootMidiRef = useRef<number>(effectiveRootMidi);
  effectiveRootMidiRef.current = effectiveRootMidi;
  const bpmRef = useRef<number>(bpm);
  bpmRef.current = bpm;
  const transposeRef = useRef<number>(transposeSemitones);
  transposeRef.current = transposeSemitones;
  const activeWorkoutStageRef = useRef(activeWorkoutStage);
  activeWorkoutStageRef.current = activeWorkoutStage;
  const activeMilestoneIdRef = useRef(activeMilestoneId);
  activeMilestoneIdRef.current = activeMilestoneId;

  const stopPitchedEngine = useCallback(() => {
    const synth = getSynthEngine();
    synth.stop();
    synth.stopAllNotes();
    recorderRef.current.cancel();
    recordArmedRef.current = false;
    hasScheduledRef.current = false;
    isPlayingRef.current = false;
    currentTimeMsRef.current = 0;
    pitchTraceRef.current = [];
    if (lastSimMidiRef.current !== null) {
      getMicEngine().setSimulatedTarget(null);
      lastSimMidiRef.current = null;
    }
    setIsPlaying(false);
    setIsCountIn(false);
    setCountInBeat(0);
    setCurrentTimeMs(0);
    setActiveTargetMidi(null);
    setPitchTrace([]);
    setIsRecording(false);
    setRecordingDurationMs(0);
  }, []);

  const resetBreathTimer = useCallback(() => {
    setBreathRunning(false);
    setBreathElapsedSec(0);
    setBreathCompleted(false);
    breathElapsedRef.current = 0;
    breathLoggedRef.current = false;
  }, []);

  // Honor incoming navContext deep-links (Daily Workout stage / Skill Path milestone)
  useEffect(() => {
    if (!navContext) return;
    if (navContext.exerciseId && getExerciseById(navContext.exerciseId)) {
      stopPitchedEngine();
      resetBreathTimer();
      setSelectedExerciseId(navContext.exerciseId);
      setCategoryFilter('all');
    }
    if (navContext.workoutStageId) {
      setActiveWorkoutStage({
        stageId: navContext.workoutStageId,
        dateKey: navContext.workoutDateKey ?? extractDateKey(new Date().toISOString()),
      });
    }
    if (navContext.milestoneId) {
      setActiveMilestoneId(navContext.milestoneId);
    }
    clearNavContext();
  }, [navContext, clearNavContext, stopPitchedEngine, resetBreathTimer]);

  // Sync SynthEngine mixer settings live
  useEffect(() => {
    getSynthEngine().setMixer({
      pianoVolume,
      guideVolume: guideEnabled ? guideVolume : 0,
      backingVolume: pianoVolume,
      metronomeEnabled,
    });
  }, [pianoVolume, guideVolume, guideEnabled, metronomeEnabled]);

  // Subscribe directly to high-rate MicEngine pitch samples during pitched exercise playback
  useEffect(() => {
    const mic = getMicEngine();
    const unsub = mic.onPitch((sample) => {
      if (!isPlayingRef.current) return;
      const tMs = currentTimeMsRef.current;
      if (tMs < 0) return; // wait until count-in completes

      const stamped: PitchSample = {
        ...sample,
        timeMs: tMs,
      };
      pitchTraceRef.current.push(stamped);

      if (recorderRef.current.isRecording()) {
        recorderRef.current.pushPitchSample(sample, tMs);
      }
    });
    return () => {
      unsub();
    };
  }, []);

  // Cleanup all audio engines, recorders, and simulated targets on unmount
  useEffect(() => {
    const recorder = recorderRef.current;
    return () => {
      getSynthEngine().stop();
      getSynthEngine().stopAllNotes();
      recorder.cancel();
      reviewPlayerRef.current?.dispose();
      reviewPlayerRef.current = null;
      getMicEngine().setSimulatedTarget(null);
    };
  }, []);

  // Complete a breath-only exercise and log session + workout stage
  const finalizeBreathExercise = useCallback(
    (elapsedSec: number) => {
      if (breathLoggedRef.current) return;
      breathLoggedRef.current = true;
      setBreathRunning(false);
      setBreathCompleted(true);

      const ex = selectedExerciseRef.current;
      const milestone = resolveMilestoneForExercise(ex.id, activeMilestoneIdRef.current);
      const durationSec = Math.max(5, Math.round(elapsedSec));

      recordSession({
        mode: 'breath',
        title: ex.title,
        durationSec,
        score: 100,
        pitchAccuracyPct: 100,
        meanBiasCents: 0,
        exerciseId: ex.id,
        milestoneId: milestone.milestoneId,
        milestoneMasteryThreshold: milestone.threshold,
      });

      const workoutStage = activeWorkoutStageRef.current;
      if (workoutStage) {
        markWorkoutStageComplete(workoutStage.dateKey, workoutStage.stageId);
        setActiveWorkoutStage(null);
        showToast(`Daily Workout stage completed: ${ex.title}`, 'success');
      } else {
        showToast(`Completed ${ex.title} breath session.`, 'success');
      }
    },
    [markWorkoutStageComplete, recordSession, showToast],
  );

  // Breath-only rAF pacer timer (supports Pause & Resume cleanly)
  useEffect(() => {
    if (!selectedExercise.isBreathOnly || !breathRunning || !selectedExercise.breathPattern) {
      return;
    }

    const pattern = selectedExercise.breathPattern;
    const totalSec = computeBreathSnapshot(pattern, 0).totalDurationSec;
    let lastPerf = typeof performance !== 'undefined' ? performance.now() : Date.now();
    let rafId = 0;

    const tick = (now: number) => {
      const dtSec = Math.max(0, (now - lastPerf) / 1000);
      lastPerf = now;
      const nextElapsed = Math.min(totalSec, breathElapsedRef.current + dtSec);
      breathElapsedRef.current = nextElapsed;
      setBreathElapsedSec(nextElapsed);

      if (nextElapsed >= totalSec) {
        finalizeBreathExercise(totalSec);
        return;
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [selectedExercise.isBreathOnly, selectedExercise.breathPattern, breathRunning, finalizeBreathExercise]);

  // Open synced TakeReviewModal
  const openReviewModal = useCallback(
    async (review: ExerciseReviewState) => {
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
        vocalBlob: review.vocalBlob && review.vocalBlob.size > 0 ? review.vocalBlob : null,
        synthBacking: {
          melody: review.targetNotes,
          bpm: review.bpm,
          transposeSemitones: 0,
          speedMultiplier: 1,
        },
        durationMs: Math.max(review.durationMs, 1000),
        vocalVolume: playbackVocalMix,
        backingVolume: Math.max(0.2, 1 - playbackVocalMix * 0.55),
      });

      setPlaybackTimeMs(0);
      setIsPlayingPlayback(false);
      setReviewState(review);
    },
    [playbackVocalMix],
  );

  // Finish pitched exercise, score take, log session, mark workout stage, open TakeReviewModal
  const finishAndScore = useCallback(async () => {
    if (finishingRef.current) return;
    finishingRef.current = true;

    const synth = getSynthEngine();
    synth.stop();
    isPlayingRef.current = false;
    hasScheduledRef.current = false;
    recordArmedRef.current = false;

    if (lastSimMidiRef.current !== null) {
      getMicEngine().setSimulatedTarget(null);
      lastSimMidiRef.current = null;
    }

    setIsPlaying(false);
    setIsCountIn(false);
    setCountInBeat(0);
    setActiveTargetMidi(null);

    let vocalBlob: Blob | null = null;
    let mimeType = 'audio/webm';
    if (recorderRef.current.isRecording()) {
      const recRes = await recorderRef.current.stop();
      vocalBlob = recRes.blob.size > 0 ? recRes.blob : null;
      mimeType = recRes.mimeType || 'audio/webm';
    } else {
      recorderRef.current.cancel();
    }
    setIsRecording(false);
    setRecordingDurationMs(0);

    const ex = selectedExerciseRef.current;
    const notes = resolvedNotesRef.current;
    const durationMs = Math.max(totalDurationMsRef.current, currentTimeMsRef.current, 1000);
    const trace = pitchTraceRef.current.slice();

    const report = evaluateTake(trace, notes, {
      difficulty: difficultyRef.current,
      durationMs,
    });

    const practiceMode: PracticeMode =
      ex.category === 'scale'
        ? 'scale'
        : ex.category === 'breath'
          ? 'breath'
          : 'warmup';

    const milestone = resolveMilestoneForExercise(ex.id, activeMilestoneIdRef.current);

    recordSession({
      mode: practiceMode,
      title: ex.title,
      durationSec: Math.max(1, Math.round(durationMs / 1000)),
      score: report.overallScore,
      pitchAccuracyPct: report.pitchAccuracyPct,
      meanBiasCents: report.meanBiasCents,
      exerciseId: ex.id,
      intervalResults: report.intervalResults,
      milestoneId: milestone.milestoneId,
      milestoneMasteryThreshold: milestone.threshold,
    });

    const workoutStage = activeWorkoutStageRef.current;
    if (workoutStage) {
      markWorkoutStageComplete(workoutStage.dateKey, workoutStage.stageId);
      setActiveWorkoutStage(null);
      showToast(`Daily Workout stage complete · Scored ${report.overallScore}%`, 'success');
    }

    await openReviewModal({
      exercise: ex,
      report,
      pitchTrace: trace,
      targetNotes: notes,
      vocalBlob,
      mimeType,
      durationMs,
      rootMidi: effectiveRootMidiRef.current,
      bpm: bpmRef.current,
      transposeSemitones: transposeRef.current,
      saved: false,
    });
  }, [markWorkoutStageComplete, openReviewModal, recordSession, showToast]);

  const startFreshPlayback = useCallback(
    async (withRecording: boolean) => {
      if (selectedExercise.isBreathOnly || resolvedNotes.length === 0) return;

      // Start mic/simulated input smoothly if not already running
      if (!micActive) {
        try {
          await startAudioInput();
        } catch {
          // Allow listening to piano/guide even when hardware mic is unavailable
        }
      }

      const synth = getSynthEngine();
      synth.stop();
      recorderRef.current.cancel();

      finishingRef.current = false;
      pitchTraceRef.current = [];
      currentTimeMsRef.current = 0;
      lastSimMidiRef.current = null;
      recordArmedRef.current = withRecording;

      setPitchTrace([]);
      setCurrentTimeMs(0);
      setRecordingDurationMs(0);
      setIsRecording(withRecording);

      synth.setMixer({
        pianoVolume,
        guideVolume: guideEnabled ? guideVolume : 0,
        backingVolume: pianoVolume,
        metronomeEnabled,
      });

      const handleTick = (info: SequencerTickInfo) => {
        currentTimeMsRef.current = info.currentTimeMs;
        setCurrentTimeMs(info.currentTimeMs);
        setIsCountIn(info.isCountIn);
        setCountInBeat(info.countInBeat);

        const activeNote = info.activeMelodyNotes[0] ?? null;
        setActiveTargetMidi(activeNote ? activeNote.midi : null);

        // Start MediaRecorder cleanly at song t=0 once count-in ends so review sync is exact
        if (
          recordArmedRef.current &&
          !recorderRef.current.isRecording() &&
          !info.isCountIn &&
          info.currentTimeMs >= 0
        ) {
          recorderRef.current.start(getMicEngine().getMediaStream());
        }

        if (recorderRef.current.isRecording()) {
          setRecordingDurationMs(recorderRef.current.getElapsedMs());
        }

        // Automatically drive Simulated Voice target through real YIN DSP pipeline
        if (simulatedModeRef.current) {
          const desiredMidi =
            info.isPlaying && !info.isCountIn && activeNote ? activeNote.midi : null;
          if (desiredMidi !== lastSimMidiRef.current) {
            lastSimMidiRef.current = desiredMidi;
            getMicEngine().setSimulatedTarget(desiredMidi);
          }
        }

        // Refresh 60fps canvas trace snapshot
        setPitchTrace(pitchTraceRef.current.slice());
      };

      synth.scheduleSequence({
        melody: resolvedNotes,
        bpm,
        countInBeats,
        durationMs: totalDurationMs,
        transposeSemitones: 0,
        onTick: handleTick,
        onComplete: () => {
          void finishAndScore();
        },
      });

      hasScheduledRef.current = true;
      isPlayingRef.current = true;
      setIsPlaying(true);

      await synth.play();
    },
    [
      selectedExercise.isBreathOnly,
      resolvedNotes,
      micActive,
      startAudioInput,
      pianoVolume,
      guideEnabled,
      guideVolume,
      metronomeEnabled,
      bpm,
      countInBeats,
      totalDurationMs,
      finishAndScore,
    ],
  );

  const handleTogglePlay = async () => {
    if (isPlaying) {
      getSynthEngine().pause();
      isPlayingRef.current = false;
      setIsPlaying(false);
      if (lastSimMidiRef.current !== null) {
        getMicEngine().setSimulatedTarget(null);
        lastSimMidiRef.current = null;
      }
      return;
    }

    if (hasScheduledRef.current) {
      isPlayingRef.current = true;
      setIsPlaying(true);
      await getSynthEngine().play();
      return;
    }

    await startFreshPlayback(false);
  };

  const handleStop = () => {
    stopPitchedEngine();
  };

  const handleToggleRecord = async () => {
    if (isRecording) {
      await finishAndScore();
      return;
    }

    if (isPlaying) {
      if (!micActive) {
        try {
          await startAudioInput();
        } catch {
          // continue
        }
      }
      recordArmedRef.current = true;
      setIsRecording(true);
      if (currentTimeMsRef.current >= 0) {
        recorderRef.current.start(getMicEngine().getMediaStream(), {
          startTimeOffsetMs: currentTimeMsRef.current,
        });
      }
      return;
    }

    await startFreshPlayback(true);
  };

  const handleSelectExercise = (exId: string) => {
    if (exId === selectedExerciseId) return;
    stopPitchedEngine();
    resetBreathTimer();
    setSelectedExerciseId(exId);
  };

  const handleBpmChange = (nextBpm: number) => {
    if (isPlaying || hasScheduledRef.current) {
      stopPitchedEngine();
    }
    setBpm(clamp(Math.round(nextBpm), 45, 180));
  };

  const handleTransposeChange = (nextSt: number) => {
    if (isPlaying || hasScheduledRef.current) {
      stopPitchedEngine();
    }
    setTransposeSemitones(clamp(Math.round(nextSt), -12, 12));
  };

  const handleSaveTake = async () => {
    if (!reviewState || reviewState.saved) return;
    const recId = `rec-ex-${Date.now().toString(36)}`;
    const audioBlobKey = `recording-${recId}`;
    const mode: PracticeMode =
      reviewState.exercise.category === 'scale'
        ? 'scale'
        : reviewState.exercise.category === 'breath'
          ? 'breath'
          : 'warmup';

    const savedRec: SavedRecording = {
      id: recId,
      title: reviewState.exercise.title,
      createdAt: new Date().toISOString(),
      mode,
      durationMs: Math.max(1000, reviewState.durationMs),
      mimeType: reviewState.mimeType || 'audio/webm',
      pitchTrace: reviewState.pitchTrace,
      targetNotes: reviewState.targetNotes,
      report: reviewState.report,
      audioBlobKey,
      bpm: reviewState.bpm,
      transposeSemitones: reviewState.transposeSemitones,
    };

    try {
      await saveRecording(savedRec, reviewState.vocalBlob ?? undefined);
      setReviewState((prev) => (prev ? { ...prev, saved: true } : null));
      showToast('Exercise take saved to your Skill Path library.', 'success');
    } catch {
      showToast('Could not save exercise recording.', 'error');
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
    const wasRecorded = Boolean(reviewState?.vocalBlob);
    handleCloseReview();
    void startFreshPlayback(wasRecorded);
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
    reviewPlayerRef.current?.setBackingVolume(Math.max(0.15, 1 - mix * 0.55));
  };

  const filteredExercises = useMemo(() => {
    if (categoryFilter === 'all') return EXERCISES;
    return EXERCISES.filter((ex) => ex.category === categoryFilter);
  }, [categoryFilter]);

  const categoryCounts = useMemo(() => {
    const counts: Record<CategoryFilter, number> = {
      all: EXERCISES.length,
      breath: 0,
      warmup: 0,
      scale: 0,
      agility: 0,
    };
    for (const ex of EXERCISES) {
      counts[ex.category] += 1;
    }
    return counts;
  }, []);

  const breathSnapshot = useMemo(() => {
    if (!selectedExercise.breathPattern) return null;
    return computeBreathSnapshot(selectedExercise.breathPattern, breathElapsedSec);
  }, [selectedExercise.breathPattern, breathElapsedSec]);

  const exerciseKeyLabel = formatKeySignature(
    effectiveRootMidi,
    selectedExercise.scaleType ?? 'major',
  );

  const canFinishAndScore =
    !selectedExercise.isBreathOnly && (isPlaying || pitchTrace.length > 0 || currentTimeMs > 200);

  return (
    <div className="training-view" data-view="warmups">
      {/* Header */}
      <header className="page-header">
        <div className="page-header-meta">
          <span className="page-eyebrow">Guided Vocal Technique</span>
          <h1 className="page-title">Warmups &amp; Scales</h1>
          <p className="page-subtitle">
            15 curated breath, warmup, scale, and agility exercises automatically transposed to fit your vocal range.
          </p>
        </div>

        <div className="page-actions">
          {state.profile.range ? (
            <span className="badge badge-accent mono">
              Range Auto-Fit · {state.profile.range.voiceType}
            </span>
          ) : (
            <button
              id="btn-warmups-calibrate"
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setActiveView('range')}
            >
              Calibrate Range for Auto-Fit
            </button>
          )}
        </div>
      </header>

      {/* Active Daily Workout Stage Notice */}
      {activeWorkoutStage && (
        <div className="callout callout-info" id="warmups-workout-banner">
          <Sparkles size={16} className="text-accent" style={{ flexShrink: 0, marginTop: 2 }} />
          <div className="row-between flex-1" style={{ flexWrap: 'wrap' }}>
            <div className="stack-sm" style={{ gap: 2 }}>
              <strong>Daily Workout Stage Active</strong>
              <span className="field-hint" style={{ color: 'var(--text-secondary)' }}>
                Complete {selectedExercise.title} below to automatically check off today’s stage.
              </span>
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setActiveView('home')}
            >
              Back to Workout
            </button>
          </div>
        </div>
      )}

      {audioError && !simulatedMode && !selectedExercise.isBreathOnly && (
        <div className="callout callout-warn" role="alert">
          <AlertCircle size={16} className="text-close" style={{ flexShrink: 0, marginTop: 2 }} />
          <span>
            {audioError} You can still listen to the piano guide or switch to Simulated Voice Mode in Settings.
          </span>
        </div>
      )}

      {/* Category Filter Tabs */}
      <div className="tabs" role="tablist" aria-label="Exercise categories">
        {CATEGORY_TABS.map((tab) => (
          <button
            key={tab.id}
            id={`tab-exercises-${tab.id}`}
            type="button"
            role="tab"
            aria-selected={categoryFilter === tab.id}
            className={`tab-btn${categoryFilter === tab.id ? ' active' : ''}`}
            onClick={() => setCategoryFilter(tab.id)}
          >
            <span>{tab.label}</span>
            <span className="badge badge-neutral mono">{categoryCounts[tab.id]}</span>
          </button>
        ))}
      </div>

      {/* Main Split Workspace: Catalog (Left) + Active Exercise Stage (Right) */}
      <div className="warmups-workspace">
        {/* Exercise List Catalog */}
        <aside className="exercise-catalog-panel" aria-label="Exercise library">
          <div className="studio-panel-header">
            <span className="field-label">
              {CATEGORY_TABS.find((t) => t.id === categoryFilter)?.label} Exercises
            </span>
            <span className="badge badge-neutral mono">{filteredExercises.length}</span>
          </div>

          <div className="exercise-catalog-list" role="listbox" aria-label="Select an exercise">
            {filteredExercises.map((ex) => {
              const isSelected = ex.id === selectedExercise.id;
              return (
                <button
                  key={ex.id}
                  id={`exercise-item-${ex.id}`}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  className={`exercise-list-item${isSelected ? ' active' : ''}`}
                  onClick={() => handleSelectExercise(ex.id)}
                >
                  <div className="row-between" style={{ width: '100%' }}>
                    <span className="exercise-item-title">{ex.title}</span>
                    {ex.isBreathOnly ? (
                      <Wind size={13} className="text-accent" />
                    ) : (
                      <span className="field-hint mono">{ex.defaultBpm} bpm</span>
                    )}
                  </div>
                  <span className="exercise-item-sub">{ex.subtitle}</span>
                  <div className="row-wrap" style={{ gap: 6, marginTop: 2 }}>
                    <span className="badge badge-neutral">{CATEGORY_LABEL[ex.category]}</span>
                    <span className="badge badge-neutral" style={{ textTransform: 'capitalize' }}>
                      {ex.difficulty}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </aside>

        {/* Active Exercise Stage */}
        <section className="exercise-stage-col" aria-label={selectedExercise.title}>
          {/* Exercise Details & Coaching Focus */}
          <div className="exercise-hero-bar">
            <div className="exercise-hero-top">
              <div className="stack-sm" style={{ gap: 4, minWidth: 0 }}>
                <div className="row-wrap" style={{ gap: 8 }}>
                  <h2 id="warmups-active-title" style={{ margin: 0 }}>
                    {selectedExercise.title}
                  </h2>
                  <span className="badge badge-neutral">{CATEGORY_LABEL[selectedExercise.category]}</span>
                  <span className="badge badge-neutral" style={{ textTransform: 'capitalize' }}>
                    {selectedExercise.difficulty}
                  </span>
                  {!selectedExercise.isBreathOnly && (
                    <span className="badge badge-accent mono" id="badge-exercise-key">
                      {exerciseKeyLabel} · Root {formatMidiLabel(effectiveRootMidi, notation, effectiveRootMidi)}
                    </span>
                  )}
                </div>
                <p className="field-hint" style={{ fontSize: 'var(--text-sm)', color: 'var(--text-secondary)' }}>
                  {selectedExercise.description}
                </p>
              </div>

              <div className="row-sm">
                {!selectedExercise.isBreathOnly &&
                  state.profile.range &&
                  transposeSemitones !== autoTranspose && (
                    <button
                      id="btn-exercise-autofit"
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => handleTransposeChange(autoTranspose)}
                    >
                      Fit to Range ({autoTranspose >= 0 ? `+${autoTranspose}` : autoTranspose} st)
                    </button>
                  )}

                {canFinishAndScore && (
                  <button
                    id="btn-exercise-finish"
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => void finishAndScore()}
                  >
                    <Flag size={13} />
                    Finish &amp; Score
                  </button>
                )}
              </div>
            </div>

            <div className="callout callout-info" style={{ padding: '10px 12px' }}>
              <strong style={{ whiteSpace: 'nowrap', fontSize: 'var(--text-xs)' }}>Coaching Focus:</strong>
              <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>
                {selectedExercise.coachingFocus}
              </span>
            </div>
          </div>

          {/* BRANCH A: BREATH-ONLY EXERCISE (e.g. 4-4-8 Box Breathing) */}
          {selectedExercise.isBreathOnly && selectedExercise.breathPattern && breathSnapshot ? (
            <div className="breath-stage-card" id="warmups-breath-stage">
              <BreathPacer
                pattern={selectedExercise.breathPattern}
                phase={breathSnapshot.phase}
                phaseProgress={breathSnapshot.progress}
                remainingSec={breathSnapshot.remainingSec}
                currentCycle={breathSnapshot.cycle}
                totalCycles={selectedExercise.breathPattern.cycles}
                cueText={selectedExercise.breathPattern.cueText}
                size={252}
              />

              {breathCompleted && (
                <div className="callout callout-good" id="breath-completed-banner" style={{ width: '100%', maxWidth: 520 }}>
                  <CheckCircle2 size={16} className="text-good" style={{ flexShrink: 0, marginTop: 2 }} />
                  <div className="row-between flex-1" style={{ flexWrap: 'wrap' }}>
                    <span>
                      <strong>Breathing cycle complete!</strong> Logged to your practice history.
                    </span>
                    <button
                      id="btn-breath-back-home"
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => setActiveView('home')}
                    >
                      Daily Studio
                    </button>
                  </div>
                </div>
              )}

              <div className="breath-controls-row">
                <button
                  id="btn-breath-toggle"
                  type="button"
                  className="btn btn-primary btn-lg"
                  onClick={() => {
                    if (breathCompleted) {
                      resetBreathTimer();
                      setBreathRunning(true);
                    } else {
                      setBreathRunning((running) => !running);
                    }
                  }}
                >
                  {breathRunning ? <Pause size={16} /> : <Play size={16} />}
                  {breathCompleted
                    ? 'Repeat Breathing'
                    : breathRunning
                      ? 'Pause'
                      : breathElapsedSec > 0
                        ? 'Resume'
                        : 'Start Breathing'}
                </button>

                <button
                  id="btn-breath-reset"
                  type="button"
                  className="btn btn-secondary"
                  onClick={resetBreathTimer}
                  disabled={breathElapsedSec === 0 && !breathCompleted}
                >
                  <RotateCcw size={14} />
                  Reset
                </button>

                {!breathCompleted && (
                  <button
                    id="btn-breath-complete"
                    type="button"
                    className="btn btn-secondary"
                    onClick={() =>
                      finalizeBreathExercise(
                        Math.max(breathElapsedRef.current, breathSnapshot.totalDurationSec),
                      )
                    }
                  >
                    <CheckCircle2 size={14} />
                    Complete &amp; Log
                  </button>
                )}
              </div>
            </div>
          ) : (
            /* BRANCH B: PITCHED EXERCISE (WARMUPS, SCALES, SUSTAIN, AGILITY) */
            <>
              <div className="stack-sm">
                {isCountIn && (
                  <div className="row-between">
                    <span className="countin-banner" id="warmups-countin-badge">
                      Count-In · Beat {countInBeat} of {countInBeats}
                    </span>
                    <span className="field-hint">Breathe in quietly and prepare your first pitch…</span>
                  </div>
                )}

                <PitchHighwayCanvas
                  pitchTrace={pitchTrace}
                  currentTimeMs={currentTimeMs}
                  targetNotes={resolvedNotes}
                  mode="highway"
                  windowMs={6000}
                  notation={notation}
                  keyRootMidi={effectiveRootMidi}
                  scaleType={selectedExercise.scaleType ?? 'major'}
                  showInKeyShading={showInKeyShading}
                  difficulty={difficulty}
                  totalDurationMs={totalDurationMs}
                  vocalRange={state.profile.range}
                  height={304}
                  label={
                    isRecording
                      ? `Recording Take · ${formatTimeMs(recordingDurationMs)}`
                      : `${selectedExercise.title} · ${exerciseKeyLabel}`
                  }
                />
              </div>

              {/* Compact Tuner + Optional Breath Pattern Cue */}
              <div className="exercise-tuner-strip">
                <TunerGauge
                  sample={liveSample}
                  targetMidi={activeTargetMidi}
                  notation={notation}
                  keyRootMidi={effectiveRootMidi}
                  difficulty={difficulty}
                  compact
                />

                {selectedExercise.breathPattern && (
                  <div className="studio-card studio-card-compact" style={{ maxWidth: 280 }}>
                    <div className="row-sm">
                      <Wind size={14} className="text-accent" />
                      <span className="field-label">Breath Sustain Guide</span>
                    </div>
                    <p className="field-hint" style={{ lineHeight: 1.45 }}>
                      {selectedExercise.breathPattern.cueText}
                    </p>
                  </div>
                )}
              </div>

              {/* Audio Transport & Mixer Bar */}
              <AudioMixerBar
                isPlaying={isPlaying}
                onTogglePlay={() => void handleTogglePlay()}
                onStop={handleStop}
                isRecording={isRecording}
                recordingDurationMs={recordingDurationMs}
                onToggleRecord={() => void handleToggleRecord()}
                currentTimeMs={Math.max(0, currentTimeMs)}
                totalDurationMs={totalDurationMs}
                bpm={bpm}
                minBpm={45}
                maxBpm={180}
                onBpmChange={handleBpmChange}
                transposeSemitones={transposeSemitones}
                onTransposeChange={handleTransposeChange}
                backingLabel="Piano"
                backingVolume={pianoVolume}
                onBackingVolumeChange={(vol) => updateSettings({ pianoVolume: vol })}
                guideEnabled={guideEnabled}
                onToggleGuide={() => setGuideEnabled((prev) => !prev)}
                guideVolume={guideVolume}
                onGuideVolumeChange={(vol) => updateSettings({ guideVolume: vol })}
                metronomeEnabled={metronomeEnabled}
                onToggleMetronome={() => updateSettings({ metronomeEnabled: !metronomeEnabled })}
                headphoneMonitor={audioSettings.headphoneMonitor}
                onToggleHeadphoneMonitor={() =>
                  updateAudioSettings({ headphoneMonitor: !audioSettings.headphoneMonitor })
                }
                difficulty={difficulty}
                onDifficultyChange={(next) => updateSettings({ difficulty: next })}
                notation={notation}
                onNotationChange={(next) => updateSettings({ notation: next })}
              />
            </>
          )}
        </section>
      </div>

      {/* Post-Exercise Take Review Modal */}
      {reviewState && (
        <TakeReviewModal
          isOpen
          title={reviewState.exercise.title}
          subtitle={`${CATEGORY_LABEL[reviewState.exercise.category]} · ${formatKeySignature(
            reviewState.rootMidi,
            reviewState.exercise.scaleType ?? 'major',
          )} · ${reviewState.bpm} BPM`}
          report={reviewState.report}
          pitchTrace={reviewState.pitchTrace}
          targetNotes={reviewState.targetNotes}
          notation={notation}
          keyRootMidi={reviewState.rootMidi}
          scaleType={reviewState.exercise.scaleType ?? 'major'}
          difficulty={difficulty}
          playbackTimeMs={playbackTimeMs}
          isPlayingPlayback={isPlayingPlayback}
          onTogglePlayback={handleTogglePlayback}
          onSeekPlayback={handleSeekPlayback}
          playbackVocalMix={playbackVocalMix}
          onPlaybackVocalMixChange={handlePlaybackMixChange}
          hasAudioRecording={Boolean(reviewState.vocalBlob && reviewState.vocalBlob.size > 0)}
          onSaveTake={() => void handleSaveTake()}
          isSaved={reviewState.saved}
          onRetry={handleRetryReview}
          onClose={handleCloseReview}
        />
      )}
    </div>
  );
}
