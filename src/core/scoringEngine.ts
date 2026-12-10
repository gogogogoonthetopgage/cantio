/**
 * Cantio — Vibrato-Tolerant Vocal Scoring & Coaching Diagnostics Engine.
 * Pure TypeScript, zero external dependencies.
 */

import type {
  CoachingTip,
  DifficultyPreset,
  IntervalEvaluation,
  NoteAccuracyStatus,
  NoteEvent,
  NoteScore,
  PitchSample,
  ReferencePitchPoint,
  ScaleType,
  TakeReport,
  ToleranceConfig,
} from '../types/models';
import { getIntervalInfo, SCALE_INTERVALS } from './musicTheory';

export const TOLERANCE_PRESETS: Readonly<Record<DifficultyPreset, ToleranceConfig>> = {
  beginner: {
    preset: 'beginner',
    inTuneCents: 40,
    closeCents: 70,
    minVoicedRatio: 0.25,
    label: 'Beginner (±40¢)',
  },
  standard: {
    preset: 'standard',
    inTuneCents: 25,
    closeCents: 50,
    minVoicedRatio: 0.3,
    label: 'Standard (±25¢)',
  },
  strict: {
    preset: 'strict',
    inTuneCents: 15,
    closeCents: 35,
    minVoicedRatio: 0.35,
    label: 'Strict (±15¢)',
  },
};

export function getToleranceConfig(preset: DifficultyPreset): ToleranceConfig {
  return TOLERANCE_PRESETS[preset];
}

export interface EvaluateTakeOptions {
  difficulty?: DifficultyPreset;
  durationMs?: number;
}

export interface EvaluateFreeformOptions {
  keyRootMidi?: number;
  scaleType?: ScaleType;
  difficulty?: DifficultyPreset;
  durationMs?: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function round1(value: number): number {
  const r = Math.round(value * 10) / 10;
  return Object.is(r, -0) ? 0 : r;
}

function mean(values: number[]): number {
  if (values.length === 0) return 0;
  let sum = 0;
  for (const v of values) sum += v;
  return sum / values.length;
}

function stdDev(values: number[]): number {
  if (values.length <= 1) return 0;
  const avg = mean(values);
  let sumSq = 0;
  for (const v of values) {
    const d = v - avg;
    sumSq += d * d;
  }
  return Math.sqrt(sumSq / values.length);
}

function isVoiced(sample: PitchSample): boolean {
  return sample.midi !== null && Number.isFinite(sample.midi);
}

/**
 * Returns the vibrato-compensated MIDI value for fair intonation scoring:
 * uses `sample.centerMidi` when steady vibrato (`vibratoHz > 0`) is detected,
 * otherwise falls back to `sample.midi`.
 */
function getEffectiveMidi(sample: PitchSample): number {
  if (
    sample.vibratoHz != null &&
    sample.vibratoHz > 0 &&
    sample.centerMidi != null &&
    Number.isFinite(sample.centerMidi)
  ) {
    return sample.centerMidi;
  }
  return sample.midi as number;
}

/**
 * Computes a smooth 0..100 accuracy score for a single cents error under the given tolerance.
 */
function scoreCentsError(absCents: number, tolerance: ToleranceConfig): number {
  if (absCents <= tolerance.inTuneCents) {
    // Gentle gradient from 100 at 0¢ to 85 at exact in-tune boundary
    const ratio = absCents / Math.max(1, tolerance.inTuneCents);
    return 100 - 15 * ratio;
  }
  if (absCents <= tolerance.closeCents) {
    const span = Math.max(1, tolerance.closeCents - tolerance.inTuneCents);
    const ratio = (absCents - tolerance.inTuneCents) / span;
    return 85 - 30 * ratio;
  }
  const outerMax = tolerance.closeCents * 2.5;
  if (absCents <= outerMax) {
    const span = Math.max(1, outerMax - tolerance.closeCents);
    const ratio = (absCents - tolerance.closeCents) / span;
    return 55 * (1 - ratio);
  }
  return 0;
}

function classifyNoteStatus(
  meanCentsError: number,
  errors: number[],
  tolerance: ToleranceConfig
): NoteAccuracyStatus {
  const absMean = Math.abs(meanCentsError);
  const rmsErr = Math.sqrt(mean(errors.map((e) => e * e)));
  const evalErr = Math.max(absMean, rmsErr * 0.85);
  if (evalErr <= tolerance.inTuneCents) return 'in-tune';
  if (evalErr <= tolerance.closeCents) return 'close';
  return 'off-pitch';
}

interface VibratoSummary {
  vibratoDetected: boolean;
  vibratoRateHz: number | null;
  vibratoExtentCents: number | null;
}

function summarizeVibrato(voicedSamples: PitchSample[]): VibratoSummary {
  const vibSamples = voicedSamples.filter(
    (s) => s.vibratoHz != null && s.vibratoHz >= 4.0 && s.vibratoHz <= 8.5
  );

  if (vibSamples.length === 0) {
    return { vibratoDetected: false, vibratoRateHz: null, vibratoExtentCents: null };
  }

  // Require either >= 3 vibrato frames or >= 15% of voiced trace
  const ratio = vibSamples.length / Math.max(1, voicedSamples.length);
  if (vibSamples.length < 3 && ratio < 0.15) {
    return { vibratoDetected: false, vibratoRateHz: null, vibratoExtentCents: null };
  }

  const rates = vibSamples.map((s) => s.vibratoHz as number);
  const extents = vibSamples
    .map((s) => s.vibratoCents)
    .filter((v): v is number => v != null && Number.isFinite(v) && v > 0);

  return {
    vibratoDetected: true,
    vibratoRateHz: round1(mean(rates)),
    vibratoExtentCents: extents.length > 0 ? round1(mean(extents)) : null,
  };
}

function buildIntervalEvaluations(
  noteScores: NoteScore[],
  tolerance: ToleranceConfig
): IntervalEvaluation[] {
  const results: IntervalEvaluation[] = [];
  for (let i = 1; i < noteScores.length; i++) {
    const prev = noteScores[i - 1];
    const curr = noteScores[i];
    if (prev.status === 'missed' || curr.status === 'missed') {
      continue;
    }
    const semitones = Math.round(curr.targetMidi - prev.targetMidi);
    const info = getIntervalInfo(semitones);
    const intervalCentsError = round1(curr.meanCentsError - prev.meanCentsError);
    const accurate =
      Math.abs(intervalCentsError) <= tolerance.inTuneCents &&
      Math.abs(curr.meanCentsError) <= tolerance.closeCents;

    results.push({
      intervalKey: info.key,
      semitones: info.semitones,
      label: info.label,
      accurate,
      centsError: intervalCentsError,
    });
  }
  return results;
}

function buildCoachingTips(params: {
  overallScore: number;
  pitchAccuracyPct: number;
  stabilityPct: number;
  meanBiasCents: number;
  noteScores: NoteScore[];
  intervalResults: IntervalEvaluation[];
  vibrato: VibratoSummary;
  tolerance: ToleranceConfig;
  voicedCount: number;
}): CoachingTip[] {
  const {
    overallScore,
    stabilityPct,
    meanBiasCents,
    noteScores,
    intervalResults,
    vibrato,
    tolerance,
    voicedCount,
  } = params;

  const tips: CoachingTip[] = [];

  if (voicedCount === 0) {
    tips.push({
      id: 'tip-no-voice',
      severity: 'info',
      category: 'breath',
      title: 'No Vocal Pitch Detected',
      message:
        'Try singing closer to your microphone, lowering the noise gate in Settings, or enabling Simulated Voice Mode to preview live pitch scoring.',
    });
    return tips;
  }

  const sungNotes = noteScores.filter((n) => n.status !== 'missed');
  const biasThreshold = Math.max(12, tolerance.inTuneCents * 0.55);

  // 1. Overall sharp or flat bias
  if (meanBiasCents > biasThreshold) {
    tips.push({
      id: 'tip-bias-sharp',
      severity: 'focus',
      category: 'intonation',
      title: `Trending Sharp (+${Math.round(meanBiasCents)}¢)`,
      message:
        'Your vocal center sat slightly above the target notes. Relax your jaw and tongue root, and let the airflow stay smooth rather than pushing.',
    });
  } else if (meanBiasCents < -biasThreshold) {
    tips.push({
      id: 'tip-bias-flat',
      severity: 'focus',
      category: 'intonation',
      title: `Trending Flat (${Math.round(meanBiasCents)}¢)`,
      message:
        'Your pitches leaned slightly under center. Gently lift your soft palate and keep steady lower-rib breath engagement as you sustain each note.',
    });
  }

  // 2. High-note flat tendency
  if (sungNotes.length >= 4) {
    const midis = sungNotes.map((n) => n.targetMidi);
    const minMidi = Math.min(...midis);
    const maxMidi = Math.max(...midis);
    if (maxMidi - minMidi >= 5) {
      const sortedByPitch = [...sungNotes].sort((a, b) => b.targetMidi - a.targetMidi);
      const topCount = Math.max(1, Math.ceil(sortedByPitch.length * 0.25));
      const highNotes = sortedByPitch.slice(0, topCount);
      const lowerNotes = sortedByPitch.slice(topCount);
      const highMeanBias = mean(highNotes.map((n) => n.meanCentsError));
      const lowerMeanBias = mean(lowerNotes.map((n) => n.meanCentsError));

      if (highMeanBias < -15 && highMeanBias < lowerMeanBias - 10) {
        tips.push({
          id: 'tip-high-notes-flat',
          severity: 'focus',
          category: 'range',
          title: 'High Notes Pulling Slightly Flat',
          message:
            'Your upper notes averaged flatter than your mid-range. Try keeping a taller vowel shape and buoyant breath support just before ascending leaps.',
        });
      }
    }
  }

  // 3. Attack scoop detection
  const scoopNotes = sungNotes.filter(
    (n) =>
      n.scoopCents !== undefined &&
      n.scoopCents < -25 &&
      n.scoopCents < n.meanCentsError - 12
  );
  if (
    scoopNotes.length >= 2 ||
    (sungNotes.length > 0 && scoopNotes.length / sungNotes.length >= 0.35 && scoopNotes.length >= 1)
  ) {
    const avgScoop = Math.round(mean(scoopNotes.map((n) => n.scoopCents as number)));
    tips.push({
      id: 'tip-attack-scoop',
      severity: 'focus',
      category: 'attack',
      title: `Upward Attack Scoops (${avgScoop}¢)`,
      message:
        'Several notes started below pitch and slid upward into center. Silently hear the target note before inhaling so your vocal folds meet right on pitch.',
    });
  }

  // 4. Sustain drift (breath support on note endings)
  const driftValues = sungNotes
    .map((n) => n.driftCents)
    .filter((d): d is number => d !== undefined && Number.isFinite(d));
  if (driftValues.length > 0) {
    const saggingCount = driftValues.filter((d) => d < -15).length;
    const avgDrift = mean(driftValues);
    if (saggingCount >= 2 || avgDrift < -15) {
      tips.push({
        id: 'tip-sustain-sag',
        severity: 'focus',
        category: 'breath',
        title: 'Pitch Sagging at Note Endings',
        message:
          'Longer notes dipped slightly in the final third. Keep your ribs gently expanded through the release rather than collapsing breath support early.',
      });
    } else if (avgDrift > 18) {
      tips.push({
        id: 'tip-sustain-sharp-drift',
        severity: 'info',
        category: 'stability',
        title: 'Slight Upward Drift on Holds',
        message:
          'Sustained notes crept slightly sharp toward the end. Try keeping throat tension light and airflow even from start to finish.',
      });
    }
  }

  // 5. Vibrato recognition & praise
  if (vibrato.vibratoDetected && vibrato.vibratoRateHz !== null) {
    const healthyRate = vibrato.vibratoRateHz >= 4.5 && vibrato.vibratoRateHz <= 7.5;
    const healthyExtent =
      vibrato.vibratoExtentCents === null || vibrato.vibratoExtentCents <= 110;
    if (healthyRate && healthyExtent) {
      tips.push({
        id: 'tip-vibrato-praise',
        severity: 'positive',
        category: 'vibrato',
        title: `Balanced Natural Vibrato (${vibrato.vibratoRateHz} Hz)`,
        message:
          'Nice free vocal oscillation! Cantio scored your vibrato from its pitch center so natural expressiveness works in your favor.',
      });
    } else {
      tips.push({
        id: 'tip-vibrato-balance',
        severity: 'info',
        category: 'vibrato',
        title: `Wide or Fast Vibrato (${vibrato.vibratoRateHz} Hz)`,
        message:
          'Practice a few straight-tone long holds before letting vibrato bloom naturally to keep your oscillation relaxed and centered.',
      });
    }
  }

  // 6. Weakest interval callout
  if (intervalResults.length > 0) {
    const byKey = new Map<
      string,
      { label: string; attempts: number; hits: number; absErrorSum: number }
    >();
    for (const r of intervalResults) {
      if (r.semitones === 0) continue;
      const entry = byKey.get(r.intervalKey) ?? {
        label: r.label,
        attempts: 0,
        hits: 0,
        absErrorSum: 0,
      };
      entry.attempts += 1;
      if (r.accurate) entry.hits += 1;
      entry.absErrorSum += Math.abs(r.centsError);
      byKey.set(r.intervalKey, entry);
    }

    let weakest: { label: string; acc: number; avgErr: number } | null = null;
    for (const stats of byKey.values()) {
      const acc = (stats.hits / stats.attempts) * 100;
      const avgErr = stats.absErrorSum / stats.attempts;
      if (acc < 75 && (!weakest || acc < weakest.acc || (acc === weakest.acc && avgErr > weakest.avgErr))) {
        weakest = { label: stats.label, acc, avgErr };
      }
    }

    if (weakest) {
      tips.push({
        id: 'tip-weak-interval',
        severity: 'focus',
        category: 'intonation',
        title: `Drill Your ${weakest.label}`,
        message: `Transitions across the ${weakest.label.toLowerCase()} drifted by an average of ${Math.round(weakest.avgErr)}¢. A quick Ear Training round on this interval will lock it in.`,
      });
    }
  }

  // 7. Always include warm overall encouragement / stability praise
  if (overallScore >= 85) {
    tips.unshift({
      id: 'tip-overall-strong',
      severity: 'positive',
      category: 'intonation',
      title: 'Confident, Centered Singing',
      message: `You scored ${overallScore}% overall with ${Math.round(stabilityPct)}% tone stability. Ready to step up the difficulty preset or tackle the next phrase!`,
    });
  } else if (overallScore >= 65) {
    tips.push({
      id: 'tip-overall-solid',
      severity: 'positive',
      category: 'intonation',
      title: 'Solid Musical Progress',
      message: `Good work hitting ${overallScore}% overall. Slowing the tempo slightly on the trickier leaps will turn those "close" notes bright green.`,
    });
  } else {
    tips.push({
      id: 'tip-overall-encourage',
      severity: 'info',
      category: 'intonation',
      title: 'Great Warmup Rep — Keep Going',
      message:
        'Every take trains your ear-to-voice connection. Try looping one short phrase with the Vocal Guide voice turned up so you can match its center.',
    });
  }

  return tips;
}

/**
 * Evaluates a vocal pitch trace against target timed NoteEvents.
 * Vibrato-tolerant (uses centerMidi when vibratoHz is detected), ignores initial 60ms
 * attack transient for core sustain accuracy, and computes scoop, drift, intervals, and coaching tips.
 */
export function evaluateTake(
  pitchTrace: PitchSample[],
  targetNotes: NoteEvent[],
  options: EvaluateTakeOptions = {}
): TakeReport {
  const difficulty = options.difficulty ?? 'standard';
  const tolerance = getToleranceConfig(difficulty);

  const traceMaxMs =
    pitchTrace.length > 0 ? pitchTrace[pitchTrace.length - 1].timeMs : 0;
  const notesMaxMs =
    targetNotes.length > 0
      ? Math.max(...targetNotes.map((n) => n.startMs + n.durationMs))
      : 0;
  const durationMs = options.durationMs ?? Math.max(traceMaxMs, notesMaxMs, 0);

  if (targetNotes.length === 0) {
    return evaluateFreeformTake(pitchTrace, { difficulty, durationMs });
  }

  const allVoiced = pitchTrace.filter(isVoiced);
  const noteScores: NoteScore[] = [];

  for (let noteIndex = 0; noteIndex < targetNotes.length; noteIndex++) {
    const note = targetNotes[noteIndex];
    const startMs = note.startMs;
    const endMs = note.startMs + note.durationMs;

    const isAdjacentToNext =
      noteIndex < targetNotes.length - 1 &&
      targetNotes[noteIndex + 1].startMs <= endMs;
    const windowSamples = pitchTrace.filter(
      (s) =>
        s.timeMs >= startMs &&
        (isAdjacentToNext ? s.timeMs < endMs : s.timeMs <= endMs)
    );
    const windowVoiced = windowSamples.filter(isVoiced);
    const voicedRatio =
      windowSamples.length > 0 ? windowVoiced.length / windowSamples.length : 0;

    const minVoicedRatio = tolerance.minVoicedRatio ?? 0.25;
    if (windowVoiced.length === 0 || voicedRatio < minVoicedRatio) {
      noteScores.push({
        noteIndex,
        targetMidi: note.midi,
        startMs,
        durationMs: note.durationMs,
        ...(note.lyric !== undefined ? { lyric: note.lyric } : {}),
        accuracyPct: 0,
        meanCentsError: 0,
        stabilityCents: 0,
        voicedRatio: round1(voicedRatio * 100) / 100,
        status: 'missed',
      });
      continue;
    }

    // Ignore initial 60ms attack transient for core sustain scoring when note is long enough
    const attackTrimMs = note.durationMs > 120 ? Math.min(60, note.durationMs * 0.25) : 0;
    const coreStartMs = startMs + attackTrimMs;
    const coreVoicedCandidates = windowVoiced.filter((s) => s.timeMs >= coreStartMs);
    const coreVoiced =
      coreVoicedCandidates.length > 0 ? coreVoicedCandidates : windowVoiced;

    const coreErrors = coreVoiced.map((s) => (getEffectiveMidi(s) - note.midi) * 100);
    const meanCentsError = round1(mean(coreErrors));
    const stabilityCents = round1(stdDev(coreErrors));
    const sampleScores = coreErrors.map((err) =>
      scoreCentsError(Math.abs(err), tolerance)
    );
    const accuracyPct = round1(mean(sampleScores));
    const status = classifyNoteStatus(meanCentsError, coreErrors, tolerance);

    // Measure scoopCents: first 120ms (using raw midi to capture pre-vibrato onset slide)
    let scoopCents: number | undefined;
    if (note.durationMs >= 200) {
      const attackEnd = startMs + Math.min(120, note.durationMs * 0.4);
      const attackVoiced = windowVoiced.filter((s) => s.timeMs <= attackEnd);
      if (attackVoiced.length > 0) {
        const attackErrors = attackVoiced.map(
          (s) => ((s.midi as number) - note.midi) * 100
        );
        scoopCents = round1(mean(attackErrors));
      }
    }

    // Measure driftCents: last 30% vs middle 40%
    let driftCents: number | undefined;
    if (note.durationMs >= 300) {
      const midStart = startMs + note.durationMs * 0.3;
      const midEnd = startMs + note.durationMs * 0.7;
      const midSamples = windowVoiced.filter(
        (s) => s.timeMs >= midStart && s.timeMs <= midEnd
      );
      const tailSamples = windowVoiced.filter((s) => s.timeMs > midEnd);
      if (midSamples.length > 0 && tailSamples.length > 0) {
        const midMean = mean(midSamples.map(getEffectiveMidi));
        const tailMean = mean(tailSamples.map(getEffectiveMidi));
        driftCents = round1((tailMean - midMean) * 100);
      }
    }

    noteScores.push({
      noteIndex,
      targetMidi: note.midi,
      startMs,
      durationMs: note.durationMs,
      ...(note.lyric !== undefined ? { lyric: note.lyric } : {}),
      accuracyPct,
      meanCentsError,
      stabilityCents,
      voicedRatio: round1(voicedRatio * 100) / 100,
      status,
      ...(scoopCents !== undefined ? { scoopCents } : {}),
      ...(driftCents !== undefined ? { driftCents } : {}),
    });
  }

  // Duration-weighted aggregates
  let totalTargetDur = 0;
  let weightedAccSum = 0;
  let sungDur = 0;
  let weightedBiasSum = 0;
  let weightedStabSum = 0;

  for (const ns of noteScores) {
    const w = Math.max(1, ns.durationMs);
    totalTargetDur += w;
    weightedAccSum += ns.accuracyPct * w;
    if (ns.status !== 'missed') {
      sungDur += w;
      weightedBiasSum += ns.meanCentsError * w;
      weightedStabSum += ns.stabilityCents * w;
    }
  }

  const pitchAccuracyPct =
    totalTargetDur > 0 ? round1(weightedAccSum / totalTargetDur) : 0;
  const meanBiasCents = sungDur > 0 ? round1(weightedBiasSum / sungDur) : 0;
  const meanStabilityCents = sungDur > 0 ? weightedStabSum / sungDur : 0;
  const stabilityPct =
    sungDur > 0 ? round1(clamp(100 - meanStabilityCents * 1.6, 0, 100)) : 0;
  const coverageRatio = totalTargetDur > 0 ? sungDur / totalTargetDur : 0;

  const overallScore =
    sungDur > 0
      ? Math.round(clamp(pitchAccuracyPct * 0.8 + stabilityPct * 0.2 * coverageRatio, 0, 100))
      : 0;

  const vibrato = summarizeVibrato(allVoiced);
  const intervalResults = buildIntervalEvaluations(noteScores, tolerance);
  const tips = buildCoachingTips({
    overallScore,
    pitchAccuracyPct,
    stabilityPct,
    meanBiasCents,
    noteScores,
    intervalResults,
    vibrato,
    tolerance,
    voicedCount: allVoiced.length,
  });

  return {
    overallScore,
    pitchAccuracyPct,
    stabilityPct,
    meanBiasCents,
    vibratoDetected: vibrato.vibratoDetected,
    vibratoRateHz: vibrato.vibratoRateHz,
    vibratoExtentCents: vibrato.vibratoExtentCents,
    noteScores,
    intervalResults,
    tips,
    durationMs,
  };
}

function findNearestReferencePoint(
  sortedContour: ReferencePitchPoint[],
  timeMs: number,
  maxGapMs = 150
): ReferencePitchPoint | null {
  if (sortedContour.length === 0) return null;
  let lo = 0;
  let hi = sortedContour.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (sortedContour[mid].timeMs < timeMs) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }

  let best = sortedContour[lo];
  let bestDiff = Math.abs(best.timeMs - timeMs);

  if (lo > 0) {
    const prev = sortedContour[lo - 1];
    const prevDiff = Math.abs(prev.timeMs - timeMs);
    if (prevDiff <= bestDiff) {
      best = prev;
      bestDiff = prevDiff;
    }
  }

  return bestDiff <= maxGapMs ? best : null;
}

/**
 * Segments a continuous extracted reference pitch contour into discrete phrase/note buckets
 * so audio-based sing-along takes still produce informative per-segment NoteScores & intervals.
 */
function segmentReferenceContour(sortedContour: ReferencePitchPoint[]): NoteEvent[] {
  if (sortedContour.length === 0) return [];
  const notes: NoteEvent[] = [];

  let segStart = sortedContour[0].timeMs;
  let segLast = sortedContour[0].timeMs;
  let segMidis: number[] = [sortedContour[0].midi];

  const flush = () => {
    const dur = Math.max(120, segLast - segStart);
    notes.push({
      midi: Math.round(mean(segMidis)),
      startMs: segStart,
      durationMs: dur,
    });
  };

  for (let i = 1; i < sortedContour.length; i++) {
    const pt = sortedContour[i];
    const segMean = mean(segMidis);
    const timeGap = pt.timeMs - segLast;
    const pitchDiff = Math.abs(pt.midi - segMean);

    if (timeGap > 220 || pitchDiff > 0.75) {
      flush();
      segStart = pt.timeMs;
      segLast = pt.timeMs;
      segMidis = [pt.midi];
    } else {
      segLast = pt.timeMs;
      segMidis.push(pt.midi);
    }
  }
  flush();

  return notes;
}

/**
 * Evaluates a vocal pitch trace against a continuous extracted ReferencePitchPoint[] contour
 * (used for imported MP3/WAV/M4A custom audio sing-along tracks).
 */
export function evaluateContourTake(
  pitchTrace: PitchSample[],
  contour: ReferencePitchPoint[],
  options: EvaluateTakeOptions = {}
): TakeReport {
  const difficulty = options.difficulty ?? 'standard';
  const tolerance = getToleranceConfig(difficulty);

  const sortedContour = [...contour].sort((a, b) => a.timeMs - b.timeMs);
  const traceMaxMs =
    pitchTrace.length > 0 ? pitchTrace[pitchTrace.length - 1].timeMs : 0;
  const contourMaxMs =
    sortedContour.length > 0 ? sortedContour[sortedContour.length - 1].timeMs : 0;
  const durationMs = options.durationMs ?? Math.max(traceMaxMs, contourMaxMs, 0);

  if (sortedContour.length === 0) {
    return evaluateFreeformTake(pitchTrace, { difficulty, durationMs });
  }

  const allVoiced = pitchTrace.filter(isVoiced);
  const paired: Array<{ centsErr: number; refMidi: number; timeMs: number }> = [];

  for (const sample of allVoiced) {
    const ref = findNearestReferencePoint(sortedContour, sample.timeMs, 160);
    if (!ref) continue;
    const centsErr = (getEffectiveMidi(sample) - ref.midi) * 100;
    paired.push({ centsErr, refMidi: ref.midi, timeMs: sample.timeMs });
  }

  // Derive segmented note scores so take review displays phrase-level diagnostics
  const syntheticNotes = segmentReferenceContour(sortedContour);
  const segmentedReport = evaluateTake(pitchTrace, syntheticNotes, {
    difficulty,
    durationMs,
  });

  if (paired.length === 0) {
    return {
      ...segmentedReport,
      overallScore: 0,
      pitchAccuracyPct: 0,
      stabilityPct: 0,
      meanBiasCents: 0,
      durationMs,
    };
  }

  const pairedErrors = paired.map((p) => p.centsErr);
  const frameScores = pairedErrors.map((err) =>
    scoreCentsError(Math.abs(err), tolerance)
  );
  const pitchAccuracyPct = round1(mean(frameScores));
  const meanBiasCents = round1(mean(pairedErrors));

  // Measure frame-to-frame error smoothness across steady reference pitch regions
  const errorDiffs: number[] = [];
  for (let i = 1; i < paired.length; i++) {
    const prev = paired[i - 1];
    const curr = paired[i];
    if (curr.timeMs - prev.timeMs <= 120 && Math.abs(curr.refMidi - prev.refMidi) <= 0.5) {
      errorDiffs.push(curr.centsErr - prev.centsErr);
    }
  }
  const jitterCents = errorDiffs.length > 0 ? stdDev(errorDiffs) : stdDev(pairedErrors);
  const stabilityPct = round1(clamp(100 - jitterCents * 1.4, 0, 100));

  // Coverage against contour points that had nearby voiced singing
  let coveredContourPts = 0;
  for (const ref of sortedContour) {
    // Check if any voiced sample is close
    const hasMatch = allVoiced.some((s) => Math.abs(s.timeMs - ref.timeMs) <= 220);
    if (hasMatch) coveredContourPts++;
  }
  const coverageRatio = coveredContourPts / Math.max(1, sortedContour.length);

  const overallScore = Math.round(
    clamp(
      pitchAccuracyPct * (0.65 + 0.15 * coverageRatio) +
        stabilityPct * 0.2 * Math.min(1, coverageRatio * 1.15),
      0,
      100
    )
  );

  const vibrato = summarizeVibrato(allVoiced);
  const tips = buildCoachingTips({
    overallScore,
    pitchAccuracyPct,
    stabilityPct,
    meanBiasCents,
    noteScores: segmentedReport.noteScores,
    intervalResults: segmentedReport.intervalResults,
    vibrato,
    tolerance,
    voicedCount: pairedErrors.length,
  });

  return {
    overallScore,
    pitchAccuracyPct,
    stabilityPct,
    meanBiasCents,
    vibratoDetected: vibrato.vibratoDetected,
    vibratoRateHz: vibrato.vibratoRateHz,
    vibratoExtentCents: vibrato.vibratoExtentCents,
    noteScores: segmentedReport.noteScores,
    intervalResults: segmentedReport.intervalResults,
    tips,
    durationMs,
  };
}

function snapMidiToScale(
  midi: number,
  keyRootMidi?: number,
  scaleType?: ScaleType
): number {
  const nearestSemitone = Math.round(midi);
  if (
    keyRootMidi === undefined ||
    !scaleType ||
    scaleType === 'chromatic'
  ) {
    return nearestSemitone;
  }

  const intervals = SCALE_INTERVALS[scaleType];
  const rootPc = ((Math.round(keyRootMidi) % 12) + 12) % 12;

  let bestNote = nearestSemitone;
  let bestDist = Infinity;

  for (let candidate = nearestSemitone - 2; candidate <= nearestSemitone + 2; candidate++) {
    const rel = (((candidate - rootPc) % 12) + 12) % 12;
    if (!intervals.includes(rel)) continue;
    const dist = Math.abs(candidate - midi);
    if (dist < bestDist) {
      bestDist = dist;
      bestNote = candidate;
    }
  }

  return bestNote;
}

/**
 * Evaluates freeform singing (Live Pitch Studio or audio-only sing-along without a reference
 * melody) by segmenting sustained sung notes against equal-temperament or an optional musical scale.
 */
export function evaluateFreeformTake(
  pitchTrace: PitchSample[],
  options: EvaluateFreeformOptions = {}
): TakeReport {
  const difficulty = options.difficulty ?? 'standard';
  const tolerance = getToleranceConfig(difficulty);
  const traceMaxMs =
    pitchTrace.length > 0 ? pitchTrace[pitchTrace.length - 1].timeMs : 0;
  const durationMs = options.durationMs ?? traceMaxMs;

  const allVoiced = pitchTrace.filter(isVoiced);
  if (allVoiced.length === 0) {
    const vibrato = summarizeVibrato([]);
    return {
      overallScore: 0,
      pitchAccuracyPct: 0,
      stabilityPct: 0,
      meanBiasCents: 0,
      vibratoDetected: false,
      vibratoRateHz: null,
      vibratoExtentCents: null,
      noteScores: [],
      intervalResults: [],
      tips: buildCoachingTips({
        overallScore: 0,
        pitchAccuracyPct: 0,
        stabilityPct: 0,
        meanBiasCents: 0,
        noteScores: [],
        intervalResults: [],
        vibrato,
        tolerance,
        voicedCount: 0,
      }),
      durationMs,
    };
  }

  // Segment voiced samples into consecutive note phrases
  interface Segment {
    targetMidi: number;
    samples: PitchSample[];
  }
  const segments: Segment[] = [];
  let current: Segment | null = null;

  for (const sample of allVoiced) {
    const effMidi = getEffectiveMidi(sample);
    const snapped = snapMidiToScale(effMidi, options.keyRootMidi, options.scaleType);

    if (!current) {
      current = { targetMidi: snapped, samples: [sample] };
      continue;
    }

    const lastTime = current.samples[current.samples.length - 1].timeMs;
    const gapMs = sample.timeMs - lastTime;

    if (gapMs > 180 || snapped !== current.targetMidi) {
      segments.push(current);
      current = { targetMidi: snapped, samples: [sample] };
    } else {
      current.samples.push(sample);
    }
  }
  if (current) segments.push(current);

  // Filter out ultra-brief single-frame glissando blips when longer segments exist
  const substantialSegments = segments.filter((seg) => {
    const span =
      seg.samples[seg.samples.length - 1].timeMs - seg.samples[0].timeMs;
    return seg.samples.length >= 2 || span >= 80;
  });
  const activeSegments =
    substantialSegments.length > 0 ? substantialSegments : segments;

  const targetNotes: NoteEvent[] = activeSegments.map((seg) => {
    const startMs = seg.samples[0].timeMs;
    const endMs = seg.samples[seg.samples.length - 1].timeMs;
    return {
      midi: seg.targetMidi,
      startMs,
      durationMs: Math.max(100, endMs - startMs),
    };
  });

  return evaluateTake(pitchTrace, targetNotes, { difficulty, durationMs });
}
