import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Award,
  Check,
  Edit3,
  FileAudio,
  FileMusic,
  FileText,
  Music,
  Play,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import type {
  LrcLine,
  NoteEvent,
  ParsedMidi,
  PitchSample,
  ReferencePitchPoint,
  SavedRecording,
  ScaleType,
  SongDefinition,
  TakeReport,
} from '../types/models';
import type { SharedAudioProps } from './EarTrainingView';
import {
  RecorderEngine,
  SyncedTakePlayer,
  extractReferencePitchContour,
  getBackingTrackEngine,
  getMicEngine,
  getSynthEngine,
} from '../audio';
import {
  BUILTIN_SONGS,
  buildSongFromMidi,
  computeAutoTranspose,
  evaluateContourTake,
  evaluateFreeformTake,
  evaluateTake,
  formatKeySignature,
  getMilestoneById,
  midiToNoteName,
  parseLrc,
  parseMidiFile,
  transposeNotes,
} from '../core';
import { useCantioStore } from '../storage';
import {
  AudioMixerBar,
  KaraokeLyrics,
  PitchHighwayCanvas,
  TakeReviewModal,
  TunerGauge,
  clamp,
  formatTimeMs,
  mod12,
} from '../components';
import './song-views.css';

type LibraryTab = 'builtin' | 'custom';

interface MidiPickerState {
  parsed: ParsedMidi;
  selectedTrackIndex: number;
  customTitle: string;
  attachToAudioSongId?: string;
}

interface ReviewModalState {
  title: string;
  subtitle: string;
  report: TakeReport;
  pitchTrace: PitchSample[];
  targetNotes?: NoteEvent[];
  referenceContour?: ReferencePitchPoint[];
  vocalBlob: Blob | null;
  mimeType: string;
  songId: string;
  backingAudioFileId?: string;
  bpm: number;
  transposeSemitones: number;
  keyRootMidi: number;
  scaleType: ScaleType;
  saved: boolean;
}

const KEY_ROOT_OPTIONS = [
  { pc: 0, label: 'C' },
  { pc: 1, label: 'C# / Db' },
  { pc: 2, label: 'D' },
  { pc: 3, label: 'Eb' },
  { pc: 4, label: 'E' },
  { pc: 5, label: 'F' },
  { pc: 6, label: 'F# / Gb' },
  { pc: 7, label: 'G' },
  { pc: 8, label: 'Ab' },
  { pc: 9, label: 'A' },
  { pc: 10, label: 'Bb' },
  { pc: 11, label: 'B' },
];

const SCALE_OPTIONS: Array<{ value: ScaleType; label: string }> = [
  { value: 'major', label: 'Major' },
  { value: 'minor', label: 'Minor' },
  { value: 'dorian', label: 'Dorian' },
  { value: 'pentatonic', label: 'Pentatonic' },
  { value: 'chromatic', label: 'Chromatic' },
];

function inferAudioMimeType(filename: string, provided?: string): string {
  if (provided && provided.startsWith('audio/')) return provided;
  const lower = filename.toLowerCase();
  if (lower.endsWith('.wav')) return 'audio/wav';
  if (lower.endsWith('.m4a') || lower.endsWith('.aac')) return 'audio/mp4';
  if (lower.endsWith('.ogg')) return 'audio/ogg';
  return 'audio/mpeg';
}

function cleanFileTitle(filename: string): string {
  return (
    filename
      .replace(/\.[^/.]+$/, '')
      .replace(/[_-]+/g, ' ')
      .trim() || 'Imported Track'
  );
}

function findActiveNoteMidi(notes: NoteEvent[], timeMs: number): number | null {
  for (let i = 0; i < notes.length; i++) {
    const n = notes[i];
    if (n.startMs > timeMs) break;
    if (timeMs >= n.startMs && timeMs <= n.startMs + n.durationMs) {
      return n.midi;
    }
  }
  return null;
}

function findNearestContourMidi(contour: ReferencePitchPoint[], timeMs: number): number | null {
  if (contour.length === 0) return null;
  let lo = 0;
  let hi = contour.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (contour[mid].timeMs < timeMs) lo = mid + 1;
    else hi = mid;
  }
  let best = contour[lo];
  let bestDiff = Math.abs(best.timeMs - timeMs);
  if (lo > 0) {
    const prev = contour[lo - 1];
    const d = Math.abs(prev.timeMs - timeMs);
    if (d < bestDiff) {
      best = prev;
      bestDiff = d;
    }
  }
  return bestDiff <= 180 ? best.midi : null;
}

function resolveSongMilestoneId(songId: string, explicitId?: string): string | undefined {
  if (explicitId) return explicitId;
  switch (songId) {
    case 'song-row-your-boat':
    case 'song-ode-to-joy':
      return 'ms-1-first-song';
    case 'song-amazing-grace':
      return 'ms-2-amazing-grace';
    case 'song-scarborough-fair':
    case 'song-auld-lang-syne':
      return 'ms-3-folk-classics';
    case 'song-greensleeves':
      return 'ms-4-greensleeves';
    case 'song-danny-boy':
      return 'ms-4-danny-boy';
    default:
      return undefined;
  }
}

export const SingAlongView: React.FC<SharedAudioProps> = ({
  liveSample,
  micActive,
  audioError,
  startAudioInput,
}) => {
  const {
    state,
    navContext,
    clearNavContext,
    addCustomSong,
    updateCustomSong,
    deleteCustomSong,
    loadBinaryAsset,
    recordSession,
    saveRecording,
    markWorkoutStageComplete,
    showToast,
    updateSettings,
    updateAudioSettings,
  } = useCantioStore();

  const allSongs = useMemo(
    () => [...BUILTIN_SONGS, ...state.customSongs],
    [state.customSongs],
  );

  const [libraryTab, setLibraryTab] = useState<LibraryTab>(() => {
    if (navContext?.songId && state.customSongs.some((s) => s.id === navContext.songId)) {
      return 'custom';
    }
    return 'builtin';
  });

  const [selectedSongId, setSelectedSongId] = useState<string>(
    () => navContext?.songId ?? BUILTIN_SONGS[0].id,
  );
  const [workoutMeta, setWorkoutMeta] = useState<{ dateKey: string; stageId: string } | null>(() =>
    navContext?.workoutDateKey && navContext?.workoutStageId
      ? { dateKey: navContext.workoutDateKey, stageId: navContext.workoutStageId }
      : null,
  );
  const [activeMilestoneId, setActiveMilestoneId] = useState<string | undefined>(
    () => navContext?.milestoneId,
  );

  const selectedSong: SongDefinition = useMemo(() => {
    return (
      allSongs.find((s) => s.id === selectedSongId) ??
      BUILTIN_SONGS[0]
    );
  }, [allSongs, selectedSongId]);

  // Playback & musical control state
  const [isPlaying, setIsPlaying] = useState(false);
  const [isCountIn, setIsCountIn] = useState(false);
  const [countInBeat, setCountInBeat] = useState(0);
  const [currentTimeMs, setCurrentTimeMs] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1.0);
  const [transposeSemitones, setTransposeSemitones] = useState(0);
  const [loopPointA, setLoopPointA] = useState<number | null>(null);
  const [loopRangeMs, setLoopRangeMs] = useState<[number, number] | null>(null);
  const [vocalReductionPct, setVocalReductionPct] = useState(0);
  const [guideEnabled, setGuideEnabled] = useState(true);
  const [isRecording, setIsRecording] = useState(false);
  const [recordingDurationMs, setRecordingDurationMs] = useState(0);
  const [pitchTrace, setPitchTrace] = useState<PitchSample[]>([]);
  const [activeTargetMidi, setActiveTargetMidi] = useState<number | null>(null);

  // Audio track loading, metadata editor, contour extraction, lyrics override, drag-drop, MIDI modal
  const [audioLoading, setAudioLoading] = useState(false);
  const [metaEditorOpen, setMetaEditorOpen] = useState(false);
  const [extractingProgress, setExtractingProgress] = useState<number | null>(null);
  const [sessionLyricsOverrides, setSessionLyricsOverrides] = useState<Record<string, LrcLine[]>>({});
  const [dragActive, setDragActive] = useState(false);
  const [midiPicker, setMidiPicker] = useState<MidiPickerState | null>(null);

  // Review Modal + SyncedTakePlayer state
  const [reviewState, setReviewState] = useState<ReviewModalState | null>(null);
  const [reviewPlaybackMs, setReviewPlaybackMs] = useState(0);
  const [reviewPlaying, setReviewPlaying] = useState(false);
  const [reviewVocalMix, setReviewVocalMix] = useState(0.65);

  // Hidden file input refs (browser & Playwright compatible)
  const audioInputRef = useRef<HTMLInputElement | null>(null);
  const midiInputRef = useRef<HTMLInputElement | null>(null);
  const lrcInputRef = useRef<HTMLInputElement | null>(null);
  const attachMidiInputRef = useRef<HTMLInputElement | null>(null);

  // Mutable engine & capture refs
  const recorderRef = useRef<RecorderEngine>(new RecorderEngine());
  const reviewPlayerRef = useRef<SyncedTakePlayer | null>(null);
  const extractAbortRef = useRef<AbortController | null>(null);
  const pitchTraceRef = useRef<PitchSample[]>([]);
  const traceDirtyRef = useRef(false);
  const traceRafRef = useRef<number | null>(null);
  const currentTimeMsRef = useRef(0);
  const isPlayingRef = useRef(false);
  const isCountInRef = useRef(false);
  const isRecordingRef = useRef(false);
  const synthScheduledSongIdRef = useRef<string | null>(null);
  const loadedAudioFileIdRef = useRef<string | null>(null);
  const currentAudioBlobRef = useRef<Blob | null>(null);
  const simModeRef = useRef(state.settings.audio.simulatedVoiceMode);
  simModeRef.current = state.settings.audio.simulatedVoiceMode;

  currentTimeMsRef.current = currentTimeMs;
  isPlayingRef.current = isPlaying;
  isCountInRef.current = isCountIn;
  isRecordingRef.current = isRecording;

  const effectiveTranspose = selectedSong.source === 'audio' ? 0 : transposeSemitones;
  const effectiveKeyRoot = mod12(selectedSong.keyRootMidi + effectiveTranspose);

  const transposedMelody = useMemo(
    () =>
      selectedSong.melody.length > 0
        ? transposeNotes(selectedSong.melody, effectiveTranspose)
        : [],
    [selectedSong.melody, effectiveTranspose],
  );

  const effectiveLyrics = useMemo(() => {
    if (selectedSong.source === 'builtin' && sessionLyricsOverrides[selectedSong.id]) {
      return sessionLyricsOverrides[selectedSong.id];
    }
    return selectedSong.lyrics;
  }, [selectedSong, sessionLyricsOverrides]);

  const transposedMelodyRef = useRef<NoteEvent[]>(transposedMelody);
  transposedMelodyRef.current = transposedMelody;

  const selectedSongRef = useRef<SongDefinition>(selectedSong);
  selectedSongRef.current = selectedSong;

  const effectiveTransposeRef = useRef(effectiveTranspose);
  effectiveTransposeRef.current = effectiveTranspose;

  const effectiveKeyRootRef = useRef(effectiveKeyRoot);
  effectiveKeyRootRef.current = effectiveKeyRoot;

  // Drive Simulated Voice target from current song position
  const updateSimulatedTargetForTime = useCallback((timeMs: number) => {
    if (!simModeRef.current) return;
    if (!isPlayingRef.current || isCountInRef.current || timeMs < 0) {
      getMicEngine().setSimulatedTarget(null);
      return;
    }
    const song = selectedSongRef.current;
    const melody = transposedMelodyRef.current;
    if (melody.length > 0) {
      const midi = findActiveNoteMidi(melody, timeMs);
      getMicEngine().setSimulatedTarget(midi);
      return;
    }
    if (song.referenceContour && song.referenceContour.length > 0) {
      const midi = findNearestContourMidi(song.referenceContour, timeMs);
      getMicEngine().setSimulatedTarget(midi);
      return;
    }
    // Audio-only without extracted contour: sing tonic note gently so mic-free demo works
    getMicEngine().setSimulatedTarget(60 + mod12(song.keyRootMidi));
  }, []);

  // Honor incoming navContext (e.g. from Home Daily Workout or Progress Skill Path)
  useEffect(() => {
    if (!navContext) return;
    if (navContext.songId) {
      const isCustom = state.customSongs.some((s) => s.id === navContext.songId);
      setLibraryTab(isCustom ? 'custom' : 'builtin');
      setSelectedSongId(navContext.songId);
    }
    if (navContext.workoutDateKey && navContext.workoutStageId) {
      setWorkoutMeta({
        dateKey: navContext.workoutDateKey,
        stageId: navContext.workoutStageId,
      });
    }
    if (navContext.milestoneId) {
      setActiveMilestoneId(navContext.milestoneId);
    }
    clearNavContext();
  }, [navContext, state.customSongs, clearNavContext]);

  // Auto-fit transposition and load backing audio whenever selectedSong changes
  useEffect(() => {
    const synth = getSynthEngine();
    const backing = getBackingTrackEngine();
    synth.stop();
    backing.stop();
    recorderRef.current.cancel();
    getMicEngine().setSimulatedTarget(null);

    synthScheduledSongIdRef.current = null;
    setIsPlaying(false);
    setIsCountIn(false);
    setCountInBeat(0);
    setIsRecording(false);
    setRecordingDurationMs(0);
    setCurrentTimeMs(0);
    setLoopPointA(null);
    setLoopRangeMs(null);
    setActiveTargetMidi(null);
    setMetaEditorOpen(false);
    pitchTraceRef.current = [];
    setPitchTrace([]);

    if (selectedSong.source !== 'audio') {
      const autoShift = computeAutoTranspose(selectedSong.melody, state.profile.range);
      setTransposeSemitones(autoShift);
      loadedAudioFileIdRef.current = null;
      currentAudioBlobRef.current = null;
      setAudioLoading(false);
      return;
    }

    setTransposeSemitones(0);

    // Load binary audio blob for custom audio song
    let cancelled = false;
    const audioId = selectedSong.audioFileId;
    if (!audioId) {
      setAudioLoading(false);
      return;
    }

    if (loadedAudioFileIdRef.current === audioId && currentAudioBlobRef.current) {
      setAudioLoading(false);
      return;
    }

    setAudioLoading(true);
    void loadBinaryAsset(audioId)
      .then(async (asset) => {
        if (cancelled) return;
        if (!asset) {
          showToast('Audio file could not be loaded from local storage.', 'warning');
          setAudioLoading(false);
          return;
        }
        const blob = new Blob([asset.data.slice().buffer], {
          type: asset.mimeType || 'audio/mpeg',
        });
        currentAudioBlobRef.current = blob;
        loadedAudioFileIdRef.current = audioId;
        const loaded = await backing.loadAudioBlob(blob);
        if (!cancelled && loaded.durationMs > 0 && Math.abs(loaded.durationMs - selectedSong.durationMs) > 500) {
          updateCustomSong(selectedSong.id, { durationMs: Math.round(loaded.durationMs) });
        }
        if (!cancelled) {
          backing.setVolume(state.settings.backingVolume);
          backing.setSpeed(playbackRate);
          backing.setVocalReduction(vocalReductionPct / 100);
          setAudioLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setAudioLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
    // Intentionally keyed on selectedSong.id & profile.range so live metadata edits don't reset playback
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedSong.id, state.profile.range?.calibratedAt]);

  // Keep SynthEngine & BackingTrackEngine mixer settings synced
  useEffect(() => {
    const synth = getSynthEngine();
    synth.setMixer({
      pianoVolume: state.settings.pianoVolume,
      guideVolume: guideEnabled ? state.settings.guideVolume : 0,
      backingVolume: state.settings.backingVolume,
      metronomeEnabled: state.settings.metronomeEnabled,
    });
    getBackingTrackEngine().setVolume(state.settings.backingVolume);
  }, [
    state.settings.pianoVolume,
    state.settings.guideVolume,
    state.settings.backingVolume,
    state.settings.metronomeEnabled,
    guideEnabled,
  ]);

  // Keep SynthEngine transpose / speed / loop synced live
  useEffect(() => {
    if (selectedSong.source !== 'audio') {
      const synth = getSynthEngine();
      synth.setTranspose(transposeSemitones);
      synth.setSpeed(playbackRate);
      synth.setLoopRange(loopRangeMs);
    } else {
      const backing = getBackingTrackEngine();
      backing.setSpeed(playbackRate);
      backing.setVocalReduction(vocalReductionPct / 100);
      backing.setLoopRange(loopRangeMs?.[0] ?? null, loopRangeMs?.[1] ?? null);
    }
  }, [selectedSong.source, transposeSemitones, playbackRate, loopRangeMs, vocalReductionPct]);

  // Subscribe to full-rate MicEngine pitch samples during playback & flush to React via rAF
  useEffect(() => {
    const mic = getMicEngine();
    const unsub = mic.onPitch((sample) => {
      if (!isPlayingRef.current || isCountInRef.current) return;
      const tMs = Math.max(0, currentTimeMsRef.current);
      pitchTraceRef.current.push({
        ...sample,
        timeMs: tMs,
      });
      if (recorderRef.current.isRecording()) {
        recorderRef.current.pushPitchSample(sample, tMs);
      }
      traceDirtyRef.current = true;
    });

    const flushLoop = () => {
      if (traceDirtyRef.current) {
        traceDirtyRef.current = false;
        setPitchTrace(pitchTraceRef.current.slice());
      }
      if (recorderRef.current.isRecording()) {
        setRecordingDurationMs(recorderRef.current.getElapsedMs());
      }
      if (typeof requestAnimationFrame === 'function') {
        traceRafRef.current = requestAnimationFrame(flushLoop);
      }
    };

    if (typeof requestAnimationFrame === 'function') {
      traceRafRef.current = requestAnimationFrame(flushLoop);
    }

    return () => {
      unsub();
      if (traceRafRef.current !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(traceRafRef.current);
        traceRafRef.current = null;
      }
    };
  }, []);

  // Load SyncedTakePlayer when TakeReviewModal opens
  const openTakeReview = useCallback(
    async (modalData: ReviewModalState) => {
      if (reviewPlayerRef.current) {
        reviewPlayerRef.current.dispose();
        reviewPlayerRef.current = null;
      }

      const player = new SyncedTakePlayer();
      reviewPlayerRef.current = player;

      player.onTimeUpdate((ms, _dur, playing) => {
        setReviewPlaybackMs(ms);
        setReviewPlaying(playing);
      });
      player.onEnded(() => {
        setReviewPlaying(false);
      });

      const song = selectedSongRef.current;
      let backingBlob: Blob | null = null;
      if (modalData.backingAudioFileId && currentAudioBlobRef.current) {
        backingBlob = currentAudioBlobRef.current;
      } else if (modalData.backingAudioFileId) {
        const asset = await loadBinaryAsset(modalData.backingAudioFileId);
        if (asset) {
          backingBlob = new Blob([asset.data.slice().buffer], {
            type: asset.mimeType || 'audio/mpeg',
          });
        }
      }

      const useSynthBacking = !backingBlob && song.source !== 'audio';

      await player.load({
        vocalBlob: modalData.vocalBlob,
        backingBlob,
        synthBacking: useSynthBacking
          ? {
              melody: guideEnabled ? song.melody : [],
              accompaniment: song.accompaniment,
              bpm: song.bpm,
              transposeSemitones: modalData.transposeSemitones,
              speedMultiplier: playbackRate,
            }
          : null,
        durationMs: Math.max(1000, modalData.report.durationMs),
        vocalVolume: clamp(reviewVocalMix * 1.15, 0, 1),
        backingVolume: clamp((1 - reviewVocalMix) * 1.15, 0, 1),
      });

      setReviewPlaybackMs(0);
      setReviewPlaying(false);
      setReviewState(modalData);
    },
    [guideEnabled, loadBinaryAsset, playbackRate, reviewVocalMix],
  );

  // Finish & Evaluate Take (triggered by song completion, Stop Record, or "Finish & Review Take")
  const finishAndReviewTake = useCallback(async () => {
    const synth = getSynthEngine();
    const backing = getBackingTrackEngine();
    synth.pause();
    backing.pause();
    getMicEngine().setSimulatedTarget(null);

    setIsPlaying(false);
    setIsCountIn(false);

    let recordedBlob: Blob | null = null;
    let recordedMime = 'audio/webm';
    let trace = pitchTraceRef.current.slice();
    let measuredDurationMs = Math.max(
      currentTimeMsRef.current,
      trace.length > 0 ? trace[trace.length - 1].timeMs : 0,
      1000,
    );

    if (recorderRef.current.isRecording()) {
      const recResult = await recorderRef.current.stop();
      setIsRecording(false);
      setRecordingDurationMs(0);
      recordedBlob = recResult.blob.size > 0 ? recResult.blob : null;
      recordedMime = recResult.mimeType || 'audio/webm';
      if (recResult.pitchTrace.length > trace.length) {
        trace = recResult.pitchTrace;
      }
      measuredDurationMs = Math.max(measuredDurationMs, recResult.durationMs);
    }

    const song = selectedSongRef.current;
    const melody = transposedMelodyRef.current;
    const difficulty = state.settings.difficulty;

    let report: TakeReport;
    if (melody.length > 0) {
      // Score notes covered up to where the singer sang (or full song if finished)
      const endWindow = Math.max(
        measuredDurationMs + 300,
        trace.length > 0 ? trace[trace.length - 1].timeMs + 300 : 0,
      );
      const coveredNotes = melody.filter((n) => n.startMs <= endWindow);
      const notesToScore = coveredNotes.length > 0 ? coveredNotes : melody;
      report = evaluateTake(trace, notesToScore, {
        difficulty,
        durationMs: measuredDurationMs,
      });
    } else if (song.referenceContour && song.referenceContour.length > 0) {
      report = evaluateContourTake(trace, song.referenceContour, {
        difficulty,
        durationMs: measuredDurationMs,
      });
    } else {
      report = evaluateFreeformTake(trace, {
        keyRootMidi: effectiveKeyRootRef.current,
        scaleType: song.scaleType,
        difficulty,
        durationMs: measuredDurationMs,
      });
    }

    const milestoneId = resolveSongMilestoneId(song.id, activeMilestoneId);
    const milestoneMeta = milestoneId ? getMilestoneById(milestoneId) : undefined;

    recordSession({
      mode: 'singalong',
      title: `Sing-Along · ${song.title}`,
      durationSec: Math.max(1, Math.round(measuredDurationMs / 1000)),
      score: report.overallScore,
      pitchAccuracyPct: report.pitchAccuracyPct,
      meanBiasCents: report.meanBiasCents,
      songId: song.id,
      intervalResults: report.intervalResults,
      ...(milestoneId ? { milestoneId } : {}),
      ...(milestoneMeta ? { milestoneMasteryThreshold: milestoneMeta.minScoreToMaster } : {}),
    });

    if (workoutMeta) {
      markWorkoutStageComplete(workoutMeta.dateKey, workoutMeta.stageId);
    }

    const keyText = formatKeySignature(effectiveKeyRootRef.current, song.scaleType);
    const subtitle = `${song.artistOrOrigin} · ${keyText}${
      effectiveTransposeRef.current !== 0
        ? ` (${effectiveTransposeRef.current > 0 ? '+' : ''}${effectiveTransposeRef.current} st)`
        : ''
    }`;

    await openTakeReview({
      title: song.title,
      subtitle,
      report,
      pitchTrace: trace,
      targetNotes: melody.length > 0 ? melody : undefined,
      referenceContour: song.referenceContour,
      vocalBlob: recordedBlob,
      mimeType: recordedMime,
      songId: song.id,
      backingAudioFileId: song.audioFileId,
      bpm: song.bpm,
      transposeSemitones: effectiveTransposeRef.current,
      keyRootMidi: effectiveKeyRootRef.current,
      scaleType: song.scaleType,
      saved: false,
    });
  }, [
    state.settings.difficulty,
    activeMilestoneId,
    recordSession,
    workoutMeta,
    markWorkoutStageComplete,
    openTakeReview,
  ]);

  // Subscribe to BackingTrackEngine tick & ended events when an audio track is selected
  useEffect(() => {
    const backing = getBackingTrackEngine();
    const unsubTick = backing.onTick((timeMs, _durMs, playing) => {
      if (selectedSongRef.current.source !== 'audio') return;
      setCurrentTimeMs(timeMs);
      setIsPlaying(playing);
      const melody = transposedMelodyRef.current;
      const contour = selectedSongRef.current.referenceContour;
      if (melody.length > 0) {
        setActiveTargetMidi(findActiveNoteMidi(melody, timeMs));
      } else if (contour && contour.length > 0) {
        setActiveTargetMidi(findNearestContourMidi(contour, timeMs));
      } else {
        setActiveTargetMidi(null);
      }
      updateSimulatedTargetForTime(timeMs);
    });

    const unsubEnded = backing.onEnded(() => {
      if (selectedSongRef.current.source !== 'audio') return;
      setIsPlaying(false);
      getMicEngine().setSimulatedTarget(null);
      if (pitchTraceRef.current.length > 0 || recorderRef.current.isRecording()) {
        void finishAndReviewTake();
      }
    });

    return () => {
      unsubTick();
      unsubEnded();
    };
  }, [updateSimulatedTargetForTime, finishAndReviewTake]);

  // Schedule SynthEngine for current built-in or MIDI song
  const ensureSynthScheduled = useCallback(() => {
    const song = selectedSongRef.current;
    if (song.source === 'audio') return;
    const synth = getSynthEngine();
    synth.setMixer({
      pianoVolume: state.settings.pianoVolume,
      guideVolume: guideEnabled ? state.settings.guideVolume : 0,
      backingVolume: state.settings.backingVolume,
      metronomeEnabled: state.settings.metronomeEnabled,
    });
    synth.scheduleSequence({
      melody: song.melody,
      accompaniment: song.accompaniment,
      bpm: song.bpm,
      speedMultiplier: playbackRate,
      transposeSemitones,
      loopRangeMs,
      countInBeats: state.settings.countInBeats,
      durationMs: song.durationMs,
      onTick: (info) => {
        setCurrentTimeMs(info.currentTimeMs);
        setIsPlaying(info.isPlaying);
        setIsCountIn(info.isCountIn);
        setCountInBeat(info.countInBeat);
        const target = info.activeMelodyNotes[0]?.midi ?? null;
        setActiveTargetMidi(target);
        if (simModeRef.current) {
          getMicEngine().setSimulatedTarget(info.isPlaying && !info.isCountIn ? target : null);
        }
      },
      onComplete: () => {
        setIsPlaying(false);
        setIsCountIn(false);
        getMicEngine().setSimulatedTarget(null);
        if (pitchTraceRef.current.length > 0 || recorderRef.current.isRecording()) {
          void finishAndReviewTake();
        }
      },
    });
    synthScheduledSongIdRef.current = song.id;
  }, [
    state.settings.pianoVolume,
    state.settings.guideVolume,
    state.settings.backingVolume,
    state.settings.metronomeEnabled,
    state.settings.countInBeats,
    guideEnabled,
    playbackRate,
    transposeSemitones,
    loopRangeMs,
    finishAndReviewTake,
  ]);

  const handleTogglePlay = useCallback(async () => {
    const song = selectedSongRef.current;

    if (isPlayingRef.current) {
      if (song.source === 'audio') {
        getBackingTrackEngine().pause();
      } else {
        getSynthEngine().pause();
      }
      setIsPlaying(false);
      getMicEngine().setSimulatedTarget(null);
      return;
    }

    // Auto-activate audio input when Simulated Voice Mode is enabled so highway immediately lights up
    if (state.settings.audio.simulatedVoiceMode && !micActive) {
      await startAudioInput();
    }

    if (song.source === 'audio') {
      const backing = getBackingTrackEngine();
      backing.setVolume(state.settings.backingVolume);
      backing.setSpeed(playbackRate);
      backing.setVocalReduction(vocalReductionPct / 100);
      backing.setLoopRange(loopRangeMs?.[0] ?? null, loopRangeMs?.[1] ?? null);
      try {
        await backing.play();
        setIsPlaying(true);
      } catch {
        showToast('Could not start audio track playback.', 'error');
      }
      return;
    }

    const synth = getSynthEngine();
    if (
      synthScheduledSongIdRef.current !== song.id ||
      currentTimeMsRef.current >= song.durationMs - 80
    ) {
      if (currentTimeMsRef.current >= song.durationMs - 80) {
        pitchTraceRef.current = [];
        setPitchTrace([]);
      }
      ensureSynthScheduled();
    }
    await synth.resume();
    await synth.play();
    setIsPlaying(true);
  }, [
    state.settings.audio.simulatedVoiceMode,
    state.settings.backingVolume,
    micActive,
    startAudioInput,
    playbackRate,
    vocalReductionPct,
    loopRangeMs,
    showToast,
    ensureSynthScheduled,
  ]);

  const handleStop = useCallback(() => {
    const song = selectedSongRef.current;
    if (song.source === 'audio') {
      getBackingTrackEngine().stop();
    } else {
      getSynthEngine().stop();
      synthScheduledSongIdRef.current = null;
    }
    if (recorderRef.current.isRecording()) {
      recorderRef.current.cancel();
      setIsRecording(false);
      setRecordingDurationMs(0);
    }
    getMicEngine().setSimulatedTarget(null);
    setIsPlaying(false);
    setIsCountIn(false);
    setCountInBeat(0);
    setCurrentTimeMs(0);
    setActiveTargetMidi(null);
  }, []);

  const handleSeek = useCallback(
    (timeMs: number) => {
      const clamped = clamp(Math.round(timeMs), 0, Math.max(0, selectedSongRef.current.durationMs));
      if (selectedSongRef.current.source === 'audio') {
        getBackingTrackEngine().seek(clamped);
      } else {
        if (synthScheduledSongIdRef.current !== selectedSongRef.current.id) {
          ensureSynthScheduled();
        }
        getSynthEngine().seek(clamped);
      }
      setCurrentTimeMs(clamped);
    },
    [ensureSynthScheduled],
  );

  const handleToggleRecord = useCallback(async () => {
    if (isRecordingRef.current) {
      await finishAndReviewTake();
      return;
    }

    if (!micActive) {
      await startAudioInput();
    }

    // Clear previous trace when starting a fresh take near start
    if (currentTimeMsRef.current <= 250) {
      pitchTraceRef.current = [];
      setPitchTrace([]);
    }

    const stream = getMicEngine().getMediaStream();
    recorderRef.current.start(stream, {
      startTimeOffsetMs: Math.max(0, currentTimeMsRef.current),
    });
    setIsRecording(true);
    setRecordingDurationMs(0);

    if (!isPlayingRef.current) {
      await handleTogglePlay();
    }
  }, [finishAndReviewTake, micActive, startAudioInput, handleTogglePlay]);

  // Keyboard shortcuts: Space (Play/Pause) & R (Record Take) when not typing in an input
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (reviewState || midiPicker) return;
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
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.code === 'Space' || e.key === ' ') {
        e.preventDefault();
        void handleTogglePlay();
      } else if (e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        void handleToggleRecord();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    const unsubTransport = window.cantioAPI?.onTransportShortcut?.((action) => {
      if (action === 'play-pause') void handleTogglePlay();
      if (action === 'record') void handleToggleRecord();
    });

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      unsubTransport?.();
    };
  }, [reviewState, midiPicker, handleTogglePlay, handleToggleRecord]);

  // Clean unmount disposal
  useEffect(() => {
    return () => {
      extractAbortRef.current?.abort();
      getSynthEngine().stop();
      getBackingTrackEngine().stop();
      recorderRef.current.cancel();
      reviewPlayerRef.current?.dispose();
      reviewPlayerRef.current = null;
      getMicEngine().setSimulatedTarget(null);
    };
  }, []);

  // A-B Loop Handlers
  const handleSetLoopA = () => {
    const a = Math.max(0, Math.round(currentTimeMs));
    setLoopPointA(a);
    setLoopRangeMs(null);
  };

  const handleSetLoopB = () => {
    const b = Math.max(1000, Math.round(currentTimeMs));
    const a = loopPointA !== null && loopPointA < b - 300 ? loopPointA : Math.max(0, b - 4000);
    if (b > a + 300) {
      setLoopPointA(a);
      setLoopRangeMs([a, b]);
      showToast(`Looping ${formatTimeMs(a)} – ${formatTimeMs(b)}`, 'info');
    } else {
      showToast('Move playhead past point A before setting point B.', 'warning');
    }
  };

  const handleClearLoop = () => {
    setLoopPointA(null);
    setLoopRangeMs(null);
  };

  const handleFitToRange = () => {
    if (!state.profile.range) {
      showToast('Calibrate your vocal range in Range Finder to auto-fit songs.', 'info');
      return;
    }
    const shift = computeAutoTranspose(selectedSong.melody, state.profile.range);
    setTransposeSemitones(shift);
    showToast(
      shift === 0
        ? `Original key already fits your ${state.profile.range.voiceType} range!`
        : `Transposed ${shift > 0 ? '+' : ''}${shift} st for your ${state.profile.range.voiceType} range.`,
      'success',
    );
  };

  // -------------------------------------------------------------------------
  // Audio / MIDI / LRC Import Handlers (Electron Dialogs + Browser File Input)
  // -------------------------------------------------------------------------

  const importAudioBytes = useCallback(
    async (bytes: Uint8Array, filename: string, mimeType?: string) => {
      const resolvedMime = inferAudioMimeType(filename, mimeType);
      const blob = new Blob([bytes.slice().buffer], { type: resolvedMime });
      const backing = getBackingTrackEngine();
      const loaded = await backing.loadAudioBlob(blob);

      const id = `audio-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const audioFileId = `song-audio-${id}`;
      const newSong: SongDefinition = {
        id,
        title: cleanFileTitle(filename),
        artistOrOrigin: 'Imported Audio Track',
        source: 'audio',
        difficulty: 'intermediate',
        bpm: 100,
        keyRootMidi: 0,
        scaleType: 'major',
        melody: [],
        lyrics: [],
        audioFileId,
        durationMs: Math.max(1000, Math.round(loaded.durationMs || 0)),
        description: `Imported audio track (${filename}).`,
        createdAt: new Date().toISOString(),
      };

      await addCustomSong(newSong, { data: bytes, mimeType: resolvedMime });
      currentAudioBlobRef.current = blob;
      loadedAudioFileIdRef.current = audioFileId;

      setLibraryTab('custom');
      setSelectedSongId(newSong.id);
      showToast(`Imported "${newSong.title}" into My Imported Songs.`, 'success');
    },
    [addCustomSong, showToast],
  );

  const openMidiBytesInPicker = useCallback(
    (bytes: Uint8Array, filename: string, attachToAudioSongId?: string) => {
      try {
        const parsed = parseMidiFile(bytes, filename);
        if (parsed.tracks.length === 0) {
          showToast('No playable note tracks found in this MIDI file.', 'error');
          return;
        }
        setMidiPicker({
          parsed,
          selectedTrackIndex:
            parsed.recommendedVocalTrackIndex >= 0 ? parsed.recommendedVocalTrackIndex : 0,
          customTitle: parsed.name || cleanFileTitle(filename),
          attachToAudioSongId,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to parse MIDI file.';
        showToast(msg, 'error');
      }
    },
    [showToast],
  );

  const importLrcText = useCallback(
    (content: string) => {
      const parsed = parseLrc(content);
      if (parsed.lines.length === 0) {
        showToast('No timed lyric lines found in that .lrc file.', 'warning');
        return;
      }
      const song = selectedSongRef.current;
      if (song.source === 'builtin') {
        setSessionLyricsOverrides((prev) => ({ ...prev, [song.id]: parsed.lines }));
      } else {
        updateCustomSong(song.id, { lyrics: parsed.lines });
      }
      showToast(`Attached ${parsed.lines.length} synced lyric lines.`, 'success');
    },
    [updateCustomSong, showToast],
  );

  const handleClickImportAudio = async () => {
    if (window.cantioAPI?.openAudioFileDialog) {
      const res = await window.cantioAPI.openAudioFileDialog();
      if (res) {
        await importAudioBytes(res.data, res.name, res.mimeType);
      }
      return;
    }
    audioInputRef.current?.click();
  };

  const handleClickImportMidi = async () => {
    if (window.cantioAPI?.openMidiFileDialog) {
      const res = await window.cantioAPI.openMidiFileDialog();
      if (res) {
        openMidiBytesInPicker(res.data, res.name);
      }
      return;
    }
    midiInputRef.current?.click();
  };

  const handleClickAttachMidiGuide = async () => {
    if (window.cantioAPI?.openMidiFileDialog) {
      const res = await window.cantioAPI.openMidiFileDialog();
      if (res) {
        openMidiBytesInPicker(res.data, res.name, selectedSong.id);
      }
      return;
    }
    attachMidiInputRef.current?.click();
  };

  const handleClickImportLrc = async () => {
    if (window.cantioAPI?.openLrcFileDialog) {
      const res = await window.cantioAPI.openLrcFileDialog();
      if (res) {
        importLrcText(res.content);
      }
      return;
    }
    lrcInputRef.current?.click();
  };

  const handleAudioFileInput = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const buf = await file.arrayBuffer();
    await importAudioBytes(new Uint8Array(buf), file.name, file.type);
  };

  const handleMidiFileInput = async (
    e: React.ChangeEvent<HTMLInputElement>,
    attachToAudioSongId?: string,
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const buf = await file.arrayBuffer();
    openMidiBytesInPicker(new Uint8Array(buf), file.name, attachToAudioSongId);
  };

  const handleLrcFileInput = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const text = await file.text();
    importLrcText(text);
  };

  const handleDropFiles = async (e: React.DragEvent) => {
    e.preventDefault();
    setDragActive(false);
    const files = Array.from(e.dataTransfer.files);
    for (const file of files) {
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.mid') || lower.endsWith('.midi')) {
        const buf = await file.arrayBuffer();
        openMidiBytesInPicker(new Uint8Array(buf), file.name);
      } else if (lower.endsWith('.lrc')) {
        const text = await file.text();
        importLrcText(text);
      } else if (
        lower.endsWith('.mp3') ||
        lower.endsWith('.wav') ||
        lower.endsWith('.m4a') ||
        lower.endsWith('.ogg') ||
        file.type.startsWith('audio/')
      ) {
        const buf = await file.arrayBuffer();
        await importAudioBytes(new Uint8Array(buf), file.name, file.type);
      }
    }
  };

  const handlePreviewMidiTrack = (trackIndex: number) => {
    if (!midiPicker) return;
    const notes = (midiPicker.parsed.trackNotes[trackIndex] ?? []).slice(0, 8);
    if (notes.length === 0) return;
    const firstMs = notes[0].startMs;
    const previewNotes = notes.map((n) => ({
      ...n,
      startMs: Math.max(0, n.startMs - firstMs),
      durationMs: Math.min(600, n.durationMs),
    }));
    const synth = getSynthEngine();
    synth.setMixer({
      pianoVolume: Math.max(0.65, state.settings.pianoVolume),
      guideVolume: 0,
      backingVolume: 0,
      metronomeEnabled: false,
    });
    synth.scheduleSequence({
      melody: previewNotes,
      bpm: midiPicker.parsed.bpm,
      countInBeats: 0,
    });
    void synth.resume().then(() => synth.play());
  };

  const handleConfirmMidiImport = async () => {
    if (!midiPicker) return;
    getSynthEngine().stop();

    if (midiPicker.attachToAudioSongId) {
      const melody = midiPicker.parsed.trackNotes[midiPicker.selectedTrackIndex] ?? [];
      const targetSong = state.customSongs.find((s) => s.id === midiPicker.attachToAudioSongId);
      const patch: Partial<SongDefinition> = {
        melody,
        bpm: midiPicker.parsed.bpm || targetSong?.bpm || 100,
        midiTrackIndex: midiPicker.selectedTrackIndex,
      };
      if (targetSong && targetSong.lyrics.length === 0 && midiPicker.parsed.lyrics.length > 0) {
        patch.lyrics = midiPicker.parsed.lyrics;
      }
      updateCustomSong(midiPicker.attachToAudioSongId, patch);
      setMidiPicker(null);
      showToast(`Attached MIDI vocal guide (${melody.length} notes).`, 'success');
      return;
    }

    const song = buildSongFromMidi(
      midiPicker.parsed,
      midiPicker.selectedTrackIndex,
      midiPicker.customTitle,
    );
    await addCustomSong(song);
    setMidiPicker(null);
    setLibraryTab('custom');
    setSelectedSongId(song.id);
    showToast(`Imported MIDI song "${song.title}".`, 'success');
  };

  // Extract Reference Pitch Contour for imported audio track
  const handleExtractPitchContour = async () => {
    if (selectedSong.source !== 'audio') return;
    if (extractingProgress !== null) {
      extractAbortRef.current?.abort();
      setExtractingProgress(null);
      return;
    }

    let audioBuffer = getBackingTrackEngine().getAudioBuffer();

    // Decode from persisted binary asset if buffer isn't already decoded in BackingTrackEngine
    if (!audioBuffer && selectedSong.audioFileId) {
      const asset = await loadBinaryAsset(selectedSong.audioFileId);
      if (asset) {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (AudioCtx) {
          const tempCtx = new AudioCtx();
          try {
            audioBuffer = await tempCtx.decodeAudioData(asset.data.slice().buffer);
          } catch {
            audioBuffer = null;
          } finally {
            void tempCtx.close().catch(() => {});
          }
        }
      }
    }

    if (!audioBuffer) {
      showToast('Unable to decode audio buffer for contour extraction.', 'error');
      return;
    }

    const controller = new AbortController();
    extractAbortRef.current = controller;
    setExtractingProgress(0);

    try {
      const contour = await extractReferencePitchContour(
        audioBuffer,
        (pct) => setExtractingProgress(pct),
        { signal: controller.signal },
      );

      if (controller.signal.aborted) {
        setExtractingProgress(null);
        return;
      }

      updateCustomSong(selectedSong.id, { referenceContour: contour });
      setExtractingProgress(null);
      showToast(
        contour.length > 0
          ? `Extracted ${contour.length} vocal reference pitch points!`
          : 'No clear vocal pitch contour detected in this track.',
        contour.length > 0 ? 'success' : 'warning',
      );
    } catch {
      setExtractingProgress(null);
      showToast('Pitch contour extraction failed.', 'error');
    }
  };

  const handleSaveLyrics = (lines: LrcLine[]) => {
    if (selectedSong.source === 'builtin') {
      setSessionLyricsOverrides((prev) => ({ ...prev, [selectedSong.id]: lines }));
    } else {
      updateCustomSong(selectedSong.id, { lyrics: lines });
    }
    showToast('Synced lyrics saved.', 'success');
  };

  const handleDeleteCustomSong = async (song: SongDefinition) => {
    if (selectedSongId === song.id) {
      handleStop();
      setSelectedSongId(BUILTIN_SONGS[0].id);
      setLibraryTab('builtin');
    }
    await deleteCustomSong(song.id);
    showToast(`Deleted "${song.title}".`, 'info');
  };

  // TakeReviewModal handlers
  const handleCloseReview = () => {
    reviewPlayerRef.current?.dispose();
    reviewPlayerRef.current = null;
    setReviewPlaying(false);
    setReviewState(null);
  };

  const handleToggleReviewPlayback = () => {
    const player = reviewPlayerRef.current;
    if (!player) return;
    if (player.isPlaying()) {
      player.pause();
      setReviewPlaying(false);
    } else {
      void player.play();
      setReviewPlaying(true);
    }
  };

  const handleSeekReviewPlayback = (ms: number) => {
    reviewPlayerRef.current?.seek(ms);
    setReviewPlaybackMs(ms);
  };

  const handleReviewMixChange = (mix: number) => {
    setReviewVocalMix(mix);
    reviewPlayerRef.current?.setVocalVolume(clamp(mix * 1.15, 0, 1));
    reviewPlayerRef.current?.setBackingVolume(clamp((1 - mix) * 1.15, 0, 1));
  };

  const handleSaveTakeToLibrary = async () => {
    if (!reviewState || reviewState.saved) return;
    const recId = `take-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const savedRec: SavedRecording = {
      id: recId,
      title: reviewState.title,
      createdAt: new Date().toISOString(),
      mode: 'singalong',
      durationMs: reviewState.report.durationMs,
      mimeType: reviewState.mimeType,
      pitchTrace: reviewState.pitchTrace,
      ...(reviewState.targetNotes ? { targetNotes: reviewState.targetNotes } : {}),
      ...(reviewState.referenceContour ? { referenceContour: reviewState.referenceContour } : {}),
      report: reviewState.report,
      songId: reviewState.songId,
      audioBlobKey: `rec-${recId}`,
      ...(reviewState.backingAudioFileId
        ? { backingAudioFileId: reviewState.backingAudioFileId }
        : {}),
      bpm: reviewState.bpm,
      transposeSemitones: reviewState.transposeSemitones,
    };

    await saveRecording(savedRec, reviewState.vocalBlob ?? undefined);
    setReviewState((prev) => (prev ? { ...prev, saved: true } : null));
    showToast('Take saved to Recordings Library!', 'success');
  };

  const handleRetryFromReview = () => {
    handleCloseReview();
    handleStop();
    pitchTraceRef.current = [];
    setPitchTrace([]);
  };

  const visibleSongs = libraryTab === 'builtin' ? BUILTIN_SONGS : state.customSongs;
  const keySignatureLabel = formatKeySignature(effectiveKeyRoot, selectedSong.scaleType);

  return (
    <div
      className="view-root sing-view-root"
      data-view="singalong"
      onDragOver={(e) => {
        e.preventDefault();
        setDragActive(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragActive(false);
      }}
      onDrop={(e) => void handleDropFiles(e)}
    >
      {/* Hidden file inputs always mounted for browser & automated testing compatibility */}
      <input
        ref={audioInputRef}
        id="input-import-audio"
        type="file"
        accept=".mp3,.wav,.m4a,.ogg,audio/*"
        className="hidden-file-input"
        onChange={(e) => void handleAudioFileInput(e)}
      />
      <input
        ref={midiInputRef}
        id="input-import-midi"
        type="file"
        accept=".mid,.midi,audio/midi"
        className="hidden-file-input"
        onChange={(e) => void handleMidiFileInput(e)}
      />
      <input
        ref={lrcInputRef}
        id="input-import-lrc"
        type="file"
        accept=".lrc,.txt,text/plain"
        className="hidden-file-input"
        onChange={(e) => void handleLrcFileInput(e)}
      />
      <input
        ref={attachMidiInputRef}
        id="input-attach-midi-guide"
        type="file"
        accept=".mid,.midi,audio/midi"
        className="hidden-file-input"
        onChange={(e) => void handleMidiFileInput(e, selectedSong.id)}
      />

      <header className="page-header sing-page-header">
        <div className="page-header-meta">
          <span className="page-eyebrow">Realtime Song Studio</span>
          <h1 className="page-title">Sing-Along Studio</h1>
        </div>

        <div className="page-actions">
          <span className="badge badge-neutral">
            <span className="kbd">Space</span> Play/Pause
          </span>
          <span className="badge badge-neutral">
            <span className="kbd">R</span> Record Take
          </span>
          {(pitchTrace.length > 0 || isRecording) && (
            <button
              id="btn-finish-review"
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => void finishAndReviewTake()}
            >
              <Award size={14} />
              Finish &amp; Review Take
            </button>
          )}
        </div>
      </header>

      {audioError && (
        <div className="callout callout-off">
          <span>{audioError}</span>
        </div>
      )}

      <div className="sing-layout">
        {/* Left Rail: Song Library & Imports */}
        <aside
          className={`sing-library-panel${dragActive ? ' sing-dropzone-active' : ''}`}
          aria-label="Song library"
        >
          <div className="tabs" role="tablist" style={{ padding: '0 8px' }}>
            <button
              id="tab-builtin-songs"
              type="button"
              role="tab"
              aria-selected={libraryTab === 'builtin'}
              className={`tab-btn${libraryTab === 'builtin' ? ' active' : ''}`}
              onClick={() => setLibraryTab('builtin')}
            >
              Built-in ({BUILTIN_SONGS.length})
            </button>
            <button
              id="tab-custom-songs"
              type="button"
              role="tab"
              aria-selected={libraryTab === 'custom'}
              className={`tab-btn${libraryTab === 'custom' ? ' active' : ''}`}
              onClick={() => setLibraryTab('custom')}
            >
              My Imported ({state.customSongs.length})
            </button>
          </div>

          <div className="sing-library-import-bar">
            <button
              id="btn-import-audio"
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => void handleClickImportAudio()}
            >
              <FileAudio size={13} />
              Import Audio
            </button>
            <button
              id="btn-import-midi"
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => void handleClickImportMidi()}
            >
              <FileMusic size={13} />
              Import MIDI
            </button>
          </div>

          <div className="sing-library-list" role="listbox" aria-label="Songs">
            {visibleSongs.length === 0 ? (
              <div className="empty-state" style={{ border: 'none', borderRadius: 0 }}>
                <div className="empty-state-icon">
                  <Upload size={18} />
                </div>
                <span className="empty-state-title">No Imported Songs Yet</span>
                <p className="empty-state-desc">
                  Import an .mp3, .wav, .m4a, .ogg audio track or multi-track .mid file to sing
                  along.
                </p>
              </div>
            ) : (
              visibleSongs.map((song) => {
                const isSelected = song.id === selectedSong.id;
                const keyText = formatKeySignature(song.keyRootMidi, song.scaleType);
                return (
                  <div
                    key={song.id}
                    className={`sing-song-item${isSelected ? ' active' : ''}`}
                    role="option"
                    aria-selected={isSelected}
                  >
                    <button
                      type="button"
                      className="sing-song-main"
                      onClick={() => setSelectedSongId(song.id)}
                      style={{ textAlign: 'left' }}
                    >
                      <span className="sing-song-title">{song.title}</span>
                      <span className="sing-song-artist">{song.artistOrOrigin}</span>
                      <div className="sing-song-meta">
                        <span
                          className={`badge ${
                            song.difficulty === 'beginner'
                              ? 'badge-good'
                              : song.difficulty === 'intermediate'
                                ? 'badge-close'
                                : 'badge-accent'
                          }`}
                          style={{ height: 18, fontSize: 10, padding: '0 6px' }}
                        >
                          {song.difficulty}
                        </span>
                        <span>{keyText}</span>
                        <span>{Math.round(song.bpm)} BPM</span>
                        <span>{formatTimeMs(song.durationMs)}</span>
                      </div>
                    </button>

                    {song.source !== 'builtin' && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-icon"
                        onClick={() => void handleDeleteCustomSong(song)}
                        title={`Delete ${song.title}`}
                        aria-label={`Delete ${song.title}`}
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>
                );
              })
            )}
          </div>

          <div className="sing-drop-hint">
            Drop .mp3, .wav, .m4a, .ogg, .mid, or .lrc files anywhere here
          </div>
        </aside>

        {/* Right Stage: Real-Time Sing-Along Workspace */}
        <div className="sing-stage">
          {/* Song Header & Song-Specific Tools */}
          <section className="sing-stage-header" aria-label="Selected song details">
            <div className="sing-stage-header-row">
              <div className="sing-stage-title-col">
                <div className="row-sm row-wrap">
                  <h2 style={{ margin: 0 }}>{selectedSong.title}</h2>
                  <span className="badge badge-accent mono">{keySignatureLabel}</span>
                  <span className="badge badge-neutral mono">{Math.round(selectedSong.bpm)} BPM</span>
                  <span className="badge badge-neutral mono">
                    {formatTimeMs(selectedSong.durationMs)}
                  </span>
                  {selectedSong.source === 'audio' && (
                    <span className="badge badge-neutral">Audio Track</span>
                  )}
                  {selectedSong.source === 'midi' && (
                    <span className="badge badge-neutral">MIDI Arrangement</span>
                  )}
                  {audioLoading && <span className="badge badge-close">Loading Audio...</span>}
                </div>
                <span className="field-hint truncate">
                  {selectedSong.artistOrOrigin}
                  {selectedSong.description ? ` — ${selectedSong.description}` : ''}
                </span>
              </div>

              <div className="sing-stage-actions">
                {selectedSong.source !== 'audio' && (
                  <button
                    id="btn-fit-range"
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={handleFitToRange}
                    title="Auto-transpose this song to fit your calibrated vocal range"
                  >
                    <Wand2 size={13} />
                    Fit to My Range
                  </button>
                )}

                <button
                  id="btn-import-lrc"
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => void handleClickImportLrc()}
                >
                  <FileText size={13} />
                  Import .lrc
                </button>

                {selectedSong.source === 'audio' && (
                  <>
                    <button
                      id="btn-attach-midi-guide"
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => void handleClickAttachMidiGuide()}
                    >
                      <FileMusic size={13} />
                      Attach .mid Guide
                    </button>
                    <button
                      id="btn-extract-contour"
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => void handleExtractPitchContour()}
                      disabled={audioLoading}
                    >
                      <Activity size={13} />
                      {extractingProgress !== null
                        ? `Cancel (${extractingProgress}%)`
                        : selectedSong.referenceContour?.length
                          ? 'Re-Extract Pitch Contour'
                          : 'Extract Pitch Contour'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => setMetaEditorOpen((v) => !v)}
                    >
                      <Edit3 size={13} />
                      Edit Info
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* Contour Extraction Progress Bar */}
            {extractingProgress !== null && (
              <div className="sing-extract-bar" role="status" aria-live="polite">
                <div className="row-between">
                  <span className="field-label">
                    Extracting vocal reference pitch contour via YIN DSP...
                  </span>
                  <span className="mono text-accent" style={{ fontSize: 12 }}>
                    {extractingProgress}%
                  </span>
                </div>
                <div className="progress-bar">
                  <div
                    className="progress-bar-fill"
                    style={{ width: `${extractingProgress}%` }}
                  />
                </div>
              </div>
            )}

            {/* Inline Custom Audio Track Metadata Editor */}
            {selectedSong.source === 'audio' && metaEditorOpen && (
              <div className="sing-meta-editor" aria-label="Edit imported track metadata">
                <div className="field-group">
                  <label className="field-label" htmlFor="custom-song-title">
                    Track Title
                  </label>
                  <input
                    id="custom-song-title"
                    type="text"
                    className="text-input"
                    value={selectedSong.title}
                    onChange={(e) =>
                      updateCustomSong(selectedSong.id, { title: e.target.value })
                    }
                  />
                </div>
                <div className="field-group">
                  <label className="field-label" htmlFor="custom-song-artist">
                    Artist / Origin
                  </label>
                  <input
                    id="custom-song-artist"
                    type="text"
                    className="text-input"
                    value={selectedSong.artistOrOrigin}
                    onChange={(e) =>
                      updateCustomSong(selectedSong.id, { artistOrOrigin: e.target.value })
                    }
                  />
                </div>
                <div className="field-group">
                  <label className="field-label" htmlFor="custom-song-key">
                    Key Root
                  </label>
                  <select
                    id="custom-song-key"
                    className="select-input"
                    value={mod12(selectedSong.keyRootMidi)}
                    onChange={(e) =>
                      updateCustomSong(selectedSong.id, {
                        keyRootMidi: Number(e.target.value),
                      })
                    }
                  >
                    {KEY_ROOT_OPTIONS.map((k) => (
                      <option key={k.pc} value={k.pc}>
                        {k.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field-group">
                  <label className="field-label" htmlFor="custom-song-scale">
                    Scale
                  </label>
                  <select
                    id="custom-song-scale"
                    className="select-input"
                    value={selectedSong.scaleType}
                    onChange={(e) =>
                      updateCustomSong(selectedSong.id, {
                        scaleType: e.target.value as ScaleType,
                      })
                    }
                  >
                    {SCALE_OPTIONS.map((s) => (
                      <option key={s.value} value={s.value}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}
          </section>

          {/* 60fps Pitch Highway Canvas */}
          <div className="sing-highway-container">
            <PitchHighwayCanvas
              pitchTrace={pitchTrace}
              currentTimeMs={Math.max(0, currentTimeMs)}
              targetNotes={transposedMelody.length > 0 ? transposedMelody : undefined}
              referenceContour={selectedSong.referenceContour}
              mode="highway"
              windowMs={6400}
              totalDurationMs={selectedSong.durationMs}
              notation={state.settings.notation}
              keyRootMidi={effectiveKeyRoot}
              scaleType={selectedSong.scaleType}
              showInKeyShading={state.settings.showInKeyShading}
              difficulty={state.settings.difficulty}
              loopRangeMs={loopRangeMs}
              onSeek={handleSeek}
              vocalRange={state.profile.range}
              height={236}
              label={
                selectedSong.source === 'audio'
                  ? selectedSong.referenceContour?.length
                    ? 'Audio Backing · Reference Vocal Contour'
                    : transposedMelody.length > 0
                      ? 'Audio Backing · MIDI Vocal Guide'
                      : 'Audio Backing · Freeform Pitch Highway'
                  : `${keySignatureLabel}${
                      effectiveTranspose !== 0
                        ? ` (${effectiveTranspose > 0 ? '+' : ''}${effectiveTranspose} st)`
                        : ''
                    }`
              }
            />

            {isCountIn && countInBeat > 0 && (
              <div className="sing-countin-badge" role="status" aria-live="assertive">
                <span className="sing-countin-num">{countInBeat}</span>
                <span className="sing-countin-label">Count In</span>
              </div>
            )}
          </div>

          {/* Synchronized Transport & Studio Mixer Bar */}
          <AudioMixerBar
            isPlaying={isPlaying}
            onTogglePlay={() => void handleTogglePlay()}
            onStop={handleStop}
            isRecording={isRecording}
            recordingDurationMs={recordingDurationMs}
            onToggleRecord={() => void handleToggleRecord()}
            disableRecord={audioLoading}
            currentTimeMs={Math.max(0, currentTimeMs)}
            totalDurationMs={selectedSong.durationMs}
            playbackRate={playbackRate}
            onPlaybackRateChange={setPlaybackRate}
            transposeSemitones={selectedSong.source !== 'audio' ? transposeSemitones : undefined}
            onTransposeChange={
              selectedSong.source !== 'audio' ? setTransposeSemitones : undefined
            }
            showLoopControls
            loopRangeMs={loopRangeMs}
            loopPointA={loopPointA}
            onSetLoopA={handleSetLoopA}
            onSetLoopB={handleSetLoopB}
            onClearLoop={handleClearLoop}
            vocalReductionPct={selectedSong.source === 'audio' ? vocalReductionPct : undefined}
            onVocalReductionChange={
              selectedSong.source === 'audio' ? setVocalReductionPct : undefined
            }
            backingLabel={selectedSong.source === 'audio' ? 'Track' : 'Backing'}
            backingVolume={state.settings.backingVolume}
            onBackingVolumeChange={(vol) => updateSettings({ backingVolume: vol })}
            guideEnabled={selectedSong.source !== 'audio' ? guideEnabled : undefined}
            onToggleGuide={
              selectedSong.source !== 'audio'
                ? () => setGuideEnabled((g) => !g)
                : undefined
            }
            guideVolume={selectedSong.source !== 'audio' ? state.settings.guideVolume : undefined}
            onGuideVolumeChange={
              selectedSong.source !== 'audio'
                ? (vol) => updateSettings({ guideVolume: vol })
                : undefined
            }
            metronomeEnabled={
              selectedSong.source !== 'audio' ? state.settings.metronomeEnabled : undefined
            }
            onToggleMetronome={
              selectedSong.source !== 'audio'
                ? () => updateSettings({ metronomeEnabled: !state.settings.metronomeEnabled })
                : undefined
            }
            headphoneMonitor={state.settings.audio.headphoneMonitor}
            onToggleHeadphoneMonitor={() =>
              updateAudioSettings({ headphoneMonitor: !state.settings.audio.headphoneMonitor })
            }
            difficulty={state.settings.difficulty}
            onDifficultyChange={(difficulty) => updateSettings({ difficulty })}
            notation={state.settings.notation}
            onNotationChange={(notation) => updateSettings({ notation })}
          />

          {/* Lower Stage: Karaoke Lyrics Prompter + Compact Live Tuner */}
          <div className="sing-lower-grid">
            <KaraokeLyrics
              lyrics={effectiveLyrics}
              currentTimeMs={Math.max(0, currentTimeMs)}
              onSaveLyrics={handleSaveLyrics}
              onSeek={handleSeek}
              isPlaying={isPlaying}
              onTogglePlayback={() => void handleTogglePlay()}
              editable
              title="Karaoke Lyrics & Tap-to-Sync"
            />

            <div className="stack">
              <TunerGauge
                sample={liveSample}
                targetMidi={activeTargetMidi}
                notation={state.settings.notation}
                keyRootMidi={effectiveKeyRoot}
                difficulty={state.settings.difficulty}
                compact
              />

              <div className="studio-card studio-card-compact">
                <div className="row-between">
                  <span className="studio-card-title" style={{ fontSize: 13 }}>
                    <SlidersHorizontal size={13} style={{ display: 'inline', marginRight: 6 }} />
                    Session Capture
                  </span>
                  <span className="badge badge-neutral mono">
                    {pitchTrace.length} pts
                  </span>
                </div>
                <p className="field-hint">
                  {state.settings.audio.simulatedVoiceMode
                    ? 'Simulated Voice Mode is active — press Play or Record to auto-trace this song.'
                    : micActive
                      ? 'Microphone live. Sing along or press Record Take (R) to save audio.'
                      : 'Press Record Take (R) or enable audio input in the sidebar to track your voice.'}
                </p>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={pitchTrace.length === 0 && !isRecording}
                  onClick={() => void finishAndReviewTake()}
                >
                  <Sparkles size={13} />
                  Score &amp; Review Take
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Multi-Track MIDI Picker Modal */}
      {midiPicker && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="midi-picker-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              getSynthEngine().stop();
              setMidiPicker(null);
            }
          }}
        >
          <div className="modal-sheet">
            <header className="modal-header">
              <div className="stack-sm" style={{ gap: 2 }}>
                <h2 id="midi-picker-title" style={{ margin: 0 }}>
                  {midiPicker.attachToAudioSongId
                    ? 'Select Vocal Melody Guide Track'
                    : 'Import Multi-Track MIDI File'}
                </h2>
                <span className="field-hint">
                  Pick the vocal melody track — all remaining non-percussion tracks become piano
                  accompaniment.
                </span>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                onClick={() => {
                  getSynthEngine().stop();
                  setMidiPicker(null);
                }}
                aria-label="Close MIDI track picker"
              >
                <X size={16} />
              </button>
            </header>

            <div className="modal-body">
              {!midiPicker.attachToAudioSongId && (
                <div className="field-group">
                  <label className="field-label" htmlFor="midi-song-title-input">
                    Song Title
                  </label>
                  <input
                    id="midi-song-title-input"
                    type="text"
                    className="text-input"
                    value={midiPicker.customTitle}
                    onChange={(e) =>
                      setMidiPicker((prev) =>
                        prev ? { ...prev, customTitle: e.target.value } : null,
                      )
                    }
                  />
                </div>
              )}

              <div className="row-sm row-wrap">
                <span className="badge badge-neutral mono">
                  Format {midiPicker.parsed.format}
                </span>
                <span className="badge badge-neutral mono">
                  {Math.round(midiPicker.parsed.bpm)} BPM
                </span>
                <span className="badge badge-neutral mono">
                  {formatTimeMs(midiPicker.parsed.durationMs)}
                </span>
                <span className="badge badge-neutral">
                  {midiPicker.parsed.tracks.length} Track
                  {midiPicker.parsed.tracks.length === 1 ? '' : 's'}
                </span>
                {midiPicker.parsed.lyrics.length > 0 && (
                  <span className="badge badge-good">
                    {midiPicker.parsed.lyrics.length} Lyric Lines Embedded
                  </span>
                )}
              </div>

              <div className="midi-track-list" role="radiogroup" aria-label="MIDI tracks">
                {midiPicker.parsed.tracks.map((track) => {
                  const isSelected = track.index === midiPicker.selectedTrackIndex;
                  const rangeLabel =
                    track.noteCount > 0
                      ? `${midiToNoteName(track.minMidi)} – ${midiToNoteName(track.maxMidi)}`
                      : 'Empty';

                  return (
                    <div
                      key={track.index}
                      className={`midi-track-card${isSelected ? ' selected' : ''}`}
                      role="radio"
                      aria-checked={isSelected}
                      tabIndex={0}
                      onClick={() =>
                        setMidiPicker((prev) =>
                          prev ? { ...prev, selectedTrackIndex: track.index } : null,
                        )
                      }
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setMidiPicker((prev) =>
                            prev ? { ...prev, selectedTrackIndex: track.index } : null,
                          );
                        }
                      }}
                    >
                      <div className="row" style={{ minWidth: 0 }}>
                        <span className="midi-track-radio" aria-hidden="true" />
                        <div className="stack-sm" style={{ gap: 2, minWidth: 0 }}>
                          <div className="row-sm row-wrap">
                            <span style={{ fontWeight: 600 }}>{track.name}</span>
                            {track.recommendedVocal && (
                              <span className="badge badge-accent">
                                <Music size={11} />
                                Recommended Vocal
                              </span>
                            )}
                            {track.isPercussion && (
                              <span className="badge badge-off">Percussion</span>
                            )}
                          </div>
                          <span className="field-hint mono">
                            {track.noteCount} notes · Range {rangeLabel}
                            {track.channel !== undefined ? ` · Ch ${track.channel + 1}` : ''}
                          </span>
                        </div>
                      </div>

                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={(e) => {
                          e.stopPropagation();
                          handlePreviewMidiTrack(track.index);
                        }}
                      >
                        <Play size={12} />
                        Preview
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>

            <footer className="modal-footer">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  getSynthEngine().stop();
                  setMidiPicker(null);
                }}
              >
                Cancel
              </button>
              <button
                id="btn-midi-confirm"
                type="button"
                className="btn btn-primary"
                onClick={() => void handleConfirmMidiImport()}
              >
                <Check size={14} />
                {midiPicker.attachToAudioSongId ? 'Attach Vocal Guide' : 'Import Song'}
              </button>
            </footer>
          </div>
        </div>
      )}

      {/* Post-Take Review Modal with SyncedTakePlayer */}
      {reviewState && (
        <TakeReviewModal
          isOpen
          title={reviewState.title}
          subtitle={reviewState.subtitle}
          report={reviewState.report}
          pitchTrace={reviewState.pitchTrace}
          targetNotes={reviewState.targetNotes}
          referenceContour={reviewState.referenceContour}
          notation={state.settings.notation}
          keyRootMidi={reviewState.keyRootMidi}
          scaleType={reviewState.scaleType}
          difficulty={state.settings.difficulty}
          playbackTimeMs={reviewPlaybackMs}
          isPlayingPlayback={reviewPlaying}
          onTogglePlayback={handleToggleReviewPlayback}
          onSeekPlayback={handleSeekReviewPlayback}
          playbackVocalMix={reviewVocalMix}
          onPlaybackVocalMixChange={handleReviewMixChange}
          hasAudioRecording={Boolean(
            (reviewState.vocalBlob && reviewState.vocalBlob.size > 0) ||
              reviewState.backingAudioFileId ||
              selectedSong.source !== 'audio',
          )}
          onSaveTake={() => void handleSaveTakeToLibrary()}
          isSaved={reviewState.saved}
          onRetry={handleRetryFromReview}
          onClose={handleCloseReview}
        />
      )}
    </div>
  );
};
