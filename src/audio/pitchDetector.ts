/**
 * Cantio — Pure TypeScript Real-Time Vocal Pitch DSP Engine.
 *
 * Implements the YIN fundamental frequency estimator (de Cheveigné & Kawahara, 2002)
 * with Cumulative Mean Normalized Difference Function (CMNDF) and parabolic interpolation
 * on the difference function, paired with a stateful PitchSmoother (3-frame median filter,
 * octave-jump guard, and sliding 600 ms vibrato analyzer).
 *
 * Pure TypeScript with zero DOM/Web Audio dependencies so it runs identically in
 * browsers, AudioWorklets, Electron, Node/Vitest, and offline pitch extraction.
 */

import type { PitchSample } from '../types/models';

export const DEFAULT_YIN_WINDOW = 2048;
export const DEFAULT_MIN_HZ = 65; // ~C2 (65.41 Hz)
export const DEFAULT_MAX_HZ = 1320; // ~E6 (1318.51 Hz)
export const DEFAULT_NOISE_GATE_DB = -45;
export const DEFAULT_YIN_THRESHOLD = 0.15;

export interface PitchDetectorOptions {
  /** Minimum input level in dBFS required to attempt pitch detection (default -45 dB). */
  noiseGateDb?: number;
  /** YIN CMNDF absolute threshold in (0, 1) (default 0.15). */
  threshold?: number;
  /** Lowest vocal frequency to detect in Hz (default 65 Hz / C2). */
  minHz?: number;
  /** Highest vocal frequency to detect in Hz (default 1320 Hz / E6). */
  maxHz?: number;
  /** Timestamp in milliseconds to stamp onto the returned PitchSample (default 0). */
  timeMs?: number;
}

export interface PitchSmootherOptions {
  /** Sliding vibrato analysis window duration in milliseconds (default 600 ms). */
  vibratoWindowMs?: number;
  /** Minimum vibrato oscillation rate in Hz (default 4.5 Hz). */
  minVibratoHz?: number;
  /** Maximum vibrato oscillation rate in Hz (default 8.0 Hz). */
  maxVibratoHz?: number;
  /** Minimum peak-to-peak vibrato extent in cents (default 20 cents). */
  minVibratoCents?: number;
  /** Maximum peak-to-peak vibrato extent in cents (default 120 cents). */
  maxVibratoCents?: number;
  /** Consecutive frames required to confirm a ~1-octave jump (default 2). */
  octaveConfirmFrames?: number;
  /** Silence gap in ms after which smoother and vibrato history reset (default 180 ms). */
  resetGapMs?: number;
}

/**
 * Convert frequency in Hz to fractional MIDI note number (A4 = 440 Hz = MIDI 69).
 */
export function hzToMidi(hz: number): number {
  return 69 + 12 * Math.log2(hz / 440);
}

/**
 * Convert fractional MIDI note number to frequency in Hz.
 */
export function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/**
 * Compute linear Root Mean Square (RMS) amplitude of an audio frame in [0, 1+].
 */
export function computeRms(frame: Float32Array): number {
  const len = frame.length;
  if (len === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < len; i++) {
    const v = frame[i];
    sumSq += v * v;
  }
  return Math.sqrt(sumSq / len);
}

/**
 * Convert linear RMS amplitude to decibels relative to full scale (dBFS).
 * Clamped at -120 dBFS for zero / near-zero inputs.
 */
export function rmsToDbfs(rms: number): number {
  if (!Number.isFinite(rms) || rms <= 1e-6) {
    return -120;
  }
  return 20 * Math.log10(rms);
}

/**
 * Convert dBFS value to linear RMS amplitude.
 */
export function dbfsToRms(dbfs: number): number {
  return Math.pow(10, dbfs / 20);
}

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

function unvoicedSample(timeMs: number, rms: number, clarity = 0): PitchSample {
  return {
    timeMs,
    hz: null,
    midi: null,
    cents: null,
    clarity,
    rms,
    vibratoHz: null,
    vibratoCents: null,
    centerMidi: null,
  };
}

/**
 * Detect fundamental frequency from a mono PCM frame using the YIN algorithm
 * (difference function + CMNDF + absolute threshold + parabolic interpolation).
 */
export function detectPitch(
  frame: Float32Array,
  sampleRate: number,
  options: PitchDetectorOptions = {}
): PitchSample {
  const timeMs = options.timeMs ?? 0;
  const noiseGateDb = options.noiseGateDb ?? DEFAULT_NOISE_GATE_DB;
  const threshold = options.threshold ?? DEFAULT_YIN_THRESHOLD;
  const minHz = options.minHz ?? DEFAULT_MIN_HZ;
  const maxHz = options.maxHz ?? DEFAULT_MAX_HZ;

  const n = frame.length;
  if (n < 32 || !Number.isFinite(sampleRate) || sampleRate <= 0) {
    return unvoicedSample(timeMs, 0, 0);
  }

  // Remove DC offset while computing exact AC RMS
  let dcSum = 0;
  for (let i = 0; i < n; i++) {
    dcSum += frame[i];
  }
  const dcMean = dcSum / n;

  let acSumSq = 0;
  const centered = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const v = frame[i] - dcMean;
    centered[i] = v;
    acSumSq += v * v;
  }
  const rms = Math.sqrt(acSumSq / n);
  const dbfs = rmsToDbfs(rms);

  if (dbfs < noiseGateDb) {
    return unvoicedSample(timeMs, rms, 0);
  }

  // Compute lag bounds [minTau, maxTau] for vocal range [minHz, maxHz]
  const minTau = Math.max(2, Math.floor(sampleRate / maxHz));
  const desiredMaxTau = Math.ceil(sampleRate / minHz) + 1;

  // Integration window W: ideally N/2, reduced only if needed to accommodate desiredMaxTau
  let integrationLen = Math.floor(n / 2);
  let maxTau = Math.min(desiredMaxTau, n - integrationLen - 1);
  if (maxTau < desiredMaxTau) {
    const minWindow = Math.max(32, Math.floor(n / 4));
    maxTau = Math.min(desiredMaxTau, n - minWindow - 1);
    integrationLen = n - maxTau - 1;
  }

  if (maxTau <= minTau + 1 || integrationLen < 16) {
    return unvoicedSample(timeMs, rms, 0);
  }

  // Step 2 & 3: Difference function d(tau) and Cumulative Mean Normalized Difference d'(tau)
  // Must start at tau = 1 so the cumulative running sum matches exact YIN CMNDF definition.
  const diff = new Float64Array(maxTau + 1);
  const cmndf = new Float64Array(maxTau + 1);
  cmndf[0] = 1;

  let runningSum = 0;
  for (let tau = 1; tau <= maxTau; tau++) {
    let sum = 0;
    for (let j = 0; j < integrationLen; j++) {
      const delta = centered[j] - centered[j + tau];
      sum += delta * delta;
    }
    diff[tau] = sum;
    runningSum += sum;
    cmndf[tau] = runningSum > 0 ? (sum * tau) / runningSum : 1;
  }

  // Step 4: Absolute threshold — locate first local minimum of CMNDF below threshold
  let tauEstimate = -1;
  let globalMinCmndf = 1;

  for (let tau = minTau; tau < maxTau; tau++) {
    const val = cmndf[tau];
    if (val < globalMinCmndf) {
      globalMinCmndf = val;
    }
    if (val < threshold) {
      let bestTau = tau;
      while (bestTau + 1 < maxTau && cmndf[bestTau + 1] < cmndf[bestTau]) {
        bestTau++;
      }
      tauEstimate = bestTau;
      break;
    }
  }

  if (tauEstimate < 0) {
    const unvoicedClarity = clamp(1 - globalMinCmndf, 0, 1);
    return unvoicedSample(timeMs, rms, unvoicedClarity);
  }

  const bestCmndf = cmndf[tauEstimate];

  // Step 5: Parabolic interpolation on the raw difference function d(tau)
  // (Per de Cheveigné & Kawahara 2002, interpolating d(tau) avoids slope skew from CMNDF normalization)
  let refinedTau = tauEstimate;
  if (refinedTau > minTau && refinedTau < maxTau) {
    // Ensure we sit at the exact integer local minimum of diff near tauEstimate
    if (diff[refinedTau - 1] < diff[refinedTau] && refinedTau - 1 >= minTau) {
      refinedTau--;
    } else if (diff[refinedTau + 1] < diff[refinedTau] && refinedTau + 1 < maxTau) {
      refinedTau++;
    }
  }

  let betterTau = refinedTau;
  if (refinedTau > 1 && refinedTau < maxTau) {
    const y0 = diff[refinedTau - 1];
    const y1 = diff[refinedTau];
    const y2 = diff[refinedTau + 1];
    const denom = 2 * (y0 - 2 * y1 + y2);
    if (denom > 1e-12) {
      const shift = clamp((y0 - y2) / denom, -0.5, 0.5);
      betterTau = refinedTau + shift;
    }
  }

  const hz = sampleRate / betterTau;
  if (!Number.isFinite(hz) || hz < minHz || hz > maxHz) {
    return unvoicedSample(timeMs, rms, clamp(1 - bestCmndf, 0, 1));
  }

  const midi = hzToMidi(hz);
  const nearestMidi = Math.round(midi);
  const cents = (midi - nearestMidi) * 100;
  const clarity = clamp(1 - bestCmndf, 0, 1);

  return {
    timeMs,
    hz,
    midi,
    cents,
    clarity,
    rms,
    vibratoHz: null,
    vibratoCents: null,
    centerMidi: midi,
  };
}

interface MidiHistoryPoint {
  timeMs: number;
  midi: number;
}

interface VibratoEstimate {
  vibratoHz: number | null;
  vibratoCents: number | null;
  centerMidi: number;
}

/**
 * Stateful pitch post-processor:
 * 1. Octave-jump guard rejecting isolated single-frame 2x/0.5x harmonic slips
 *    unless sustained for >= octaveConfirmFrames (default 2).
 * 2. 3-frame median filter suppressing frame-to-frame pitch jitter.
 * 3. Sliding ~600 ms vibrato analyzer detecting periodic pitch oscillation
 *    (4.5–8.0 Hz, 20–120 cents peak-to-peak) and computing unbiased centerMidi.
 */
export class PitchSmoother {
  private readonly vibratoWindowMs: number;
  private readonly minVibratoHz: number;
  private readonly maxVibratoHz: number;
  private readonly minVibratoCents: number;
  private readonly maxVibratoCents: number;
  private readonly octaveConfirmFrames: number;
  private readonly resetGapMs: number;

  private medianBuffer: number[] = [];
  private lastAcceptedMidi: number | null = null;
  private lastVoicedTimeMs: number | null = null;
  private pendingOctaveJump: { midi: number; count: number } | null = null;
  private history: MidiHistoryPoint[] = [];

  constructor(options: PitchSmootherOptions = {}) {
    this.vibratoWindowMs = options.vibratoWindowMs ?? 600;
    this.minVibratoHz = options.minVibratoHz ?? 4.5;
    this.maxVibratoHz = options.maxVibratoHz ?? 8.0;
    this.minVibratoCents = options.minVibratoCents ?? 20;
    this.maxVibratoCents = options.maxVibratoCents ?? 120;
    this.octaveConfirmFrames = Math.max(2, options.octaveConfirmFrames ?? 2);
    this.resetGapMs = options.resetGapMs ?? 180;
  }

  /** Clear all internal smoothing, octave-guard, and vibrato state. */
  reset(): void {
    this.medianBuffer = [];
    this.lastAcceptedMidi = null;
    this.lastVoicedTimeMs = null;
    this.pendingOctaveJump = null;
    this.history = [];
  }

  /** Process one PitchSample and return a smoothed, vibrato-annotated PitchSample. */
  process(sample: PitchSample): PitchSample {
    const timeMs = sample.timeMs;

    // Handle silence / unvoiced frames
    if (sample.midi === null || sample.hz === null) {
      if (this.lastVoicedTimeMs !== null && timeMs - this.lastVoicedTimeMs > this.resetGapMs) {
        this.reset();
      } else {
        this.pendingOctaveJump = null;
      }
      return {
        ...sample,
        hz: null,
        midi: null,
        cents: null,
        vibratoHz: null,
        vibratoCents: null,
        centerMidi: null,
      };
    }

    // Reset state if there was a long unvoiced pause or time went backwards
    if (
      this.lastVoicedTimeMs !== null &&
      (timeMs - this.lastVoicedTimeMs > this.resetGapMs || timeMs < this.lastVoicedTimeMs)
    ) {
      this.reset();
    }

    let midiToAccept = sample.midi;

    // 1. Octave-jump guard (rejects isolated 1-frame ~±12 or ~±24 semitone harmonic slips)
    if (this.lastAcceptedMidi !== null) {
      const diff = sample.midi - this.lastAcceptedMidi;
      const absDiff = Math.abs(diff);
      const isOctaveSlip =
        Math.abs(absDiff - 12) <= 1.5 || Math.abs(absDiff - 24) <= 1.5;

      if (isOctaveSlip) {
        if (
          this.pendingOctaveJump !== null &&
          Math.abs(sample.midi - this.pendingOctaveJump.midi) <= 1.5
        ) {
          this.pendingOctaveJump.count += 1;
          this.pendingOctaveJump.midi = sample.midi;
          if (this.pendingOctaveJump.count >= this.octaveConfirmFrames) {
            // Sustained true octave change — commit and re-seed median buffer cleanly
            midiToAccept = sample.midi;
            this.medianBuffer = [sample.midi];
            this.history = [];
            this.pendingOctaveJump = null;
          } else {
            midiToAccept = this.lastAcceptedMidi;
          }
        } else {
          // First frame of a potential octave slip — suppress it and hold previous pitch
          this.pendingOctaveJump = { midi: sample.midi, count: 1 };
          midiToAccept = this.lastAcceptedMidi;
        }
      } else {
        this.pendingOctaveJump = null;
      }
    }

    this.lastAcceptedMidi = midiToAccept;
    this.lastVoicedTimeMs = timeMs;

    // 2. 3-frame median filter
    this.medianBuffer.push(midiToAccept);
    if (this.medianBuffer.length > 3) {
      this.medianBuffer.shift();
    }
    const smoothedMidi = this.computeMedian3(this.medianBuffer);
    const smoothedHz = midiToHz(smoothedMidi);
    const nearestMidi = Math.round(smoothedMidi);
    const smoothedCents = (smoothedMidi - nearestMidi) * 100;

    // 3. Update sliding vibrato window
    // If there is a melodic note step (> 1.8 semitones) since previous point, start a fresh vibrato segment
    if (
      this.history.length > 0 &&
      Math.abs(smoothedMidi - this.history[this.history.length - 1].midi) > 1.8
    ) {
      this.history = [];
    }

    this.history.push({ timeMs, midi: smoothedMidi });
    const cutoffMs = timeMs - this.vibratoWindowMs;
    while (this.history.length > 0 && this.history[0].timeMs < cutoffMs) {
      this.history.shift();
    }

    const vibrato = this.analyzeVibrato(smoothedMidi);

    return {
      ...sample,
      hz: smoothedHz,
      midi: smoothedMidi,
      cents: smoothedCents,
      vibratoHz: vibrato.vibratoHz,
      vibratoCents: vibrato.vibratoCents,
      centerMidi: vibrato.centerMidi,
    };
  }

  private computeMedian3(buf: number[]): number {
    if (buf.length === 1) return buf[0];
    if (buf.length === 2) return (buf[0] + buf[1]) * 0.5;
    const a = buf[0];
    const b = buf[1];
    const c = buf[2];
    if ((a <= b && b <= c) || (c <= b && b <= a)) return b;
    if ((b <= a && a <= c) || (c <= a && a <= b)) return a;
    return c;
  }

  private analyzeVibrato(fallbackMidi: number): VibratoEstimate {
    const count = this.history.length;
    if (count < 12) {
      return { vibratoHz: null, vibratoCents: null, centerMidi: fallbackMidi };
    }

    const t0 = this.history[0].timeMs;
    const tEnd = this.history[count - 1].timeMs;
    const spanMs = tEnd - t0;

    // Need at least ~360 ms (~1.6–2.8 cycles) to distinguish true periodic vibrato
    if (spanMs < 360) {
      return { vibratoHz: null, vibratoCents: null, centerMidi: fallbackMidi };
    }

    // Resample onto a uniform 10 ms time grid via linear interpolation
    const dtMs = 10;
    const numSteps = Math.floor(spanMs / dtMs) + 1;
    if (numSteps < 36) {
      return { vibratoHz: null, vibratoCents: null, centerMidi: fallbackMidi };
    }

    const gridMidi = new Float64Array(numSteps);
    let srcIdx = 0;
    let sumMidi = 0;

    for (let i = 0; i < numSteps; i++) {
      const t = t0 + i * dtMs;
      while (srcIdx + 1 < count && this.history[srcIdx + 1].timeMs < t) {
        srcIdx++;
      }
      const p0 = this.history[srcIdx];
      const p1 = this.history[Math.min(srcIdx + 1, count - 1)];
      let m = p0.midi;
      if (p1.timeMs > p0.timeMs) {
        const frac = clamp((t - p0.timeMs) / (p1.timeMs - p0.timeMs), 0, 1);
        m = p0.midi + frac * (p1.midi - p0.midi);
      }
      gridMidi[i] = m;
      sumMidi += m;
    }

    const rawMeanMidi = sumMidi / numSteps;

    // Linearly detrend in cents so slow pitch drift does not mimic vibrato
    const yCents = new Float64Array(numSteps);
    let tMean = 0;
    for (let i = 0; i < numSteps; i++) {
      tMean += i;
    }
    tMean /= numSteps;

    let sTT = 0;
    let sTY = 0;
    for (let i = 0; i < numSteps; i++) {
      const dt = i - tMean;
      const val = (gridMidi[i] - rawMeanMidi) * 100;
      sTT += dt * dt;
      sTY += dt * val;
    }
    const slope = sTT > 0 ? sTY / sTT : 0;

    let sst = 0;
    let minC = Infinity;
    let maxC = -Infinity;
    for (let i = 0; i < numSteps; i++) {
      const v = (gridMidi[i] - rawMeanMidi) * 100 - slope * (i - tMean);
      yCents[i] = v;
      sst += v * v;
      if (v < minC) minC = v;
      if (v > maxC) maxC = v;
    }

    // Reject if signal is nearly flat or wildly wider than vocal vibrato
    const rawExtent = maxC - minC;
    if (sst < 1e-6 || rawExtent < this.minVibratoCents * 0.7 || rawExtent > this.maxVibratoCents * 2.2) {
      return { vibratoHz: null, vibratoCents: null, centerMidi: fallbackMidi };
    }

    // Coarse sinusoidal least-squares scan across 2.5–10.5 Hz so out-of-band oscillations
    // do not falsely pin at the 4.5 Hz or 8.0 Hz edges.
    const dtSec = dtMs / 1000;
    let bestFreq = 0;
    let bestR2 = -1;
    let bestAmp = 0;

    const evaluateFreq = (freqHz: number) => {
      const omega = 2 * Math.PI * freqHz * dtSec;
      let sCC = 0;
      let sSS = 0;
      let sCS = 0;
      let sCY = 0;
      let sSY = 0;
      for (let i = 0; i < numSteps; i++) {
        const angle = omega * i;
        const c = Math.cos(angle);
        const s = Math.sin(angle);
        const y = yCents[i];
        sCC += c * c;
        sSS += s * s;
        sCS += c * s;
        sCY += c * y;
        sSY += s * y;
      }
      const det = sCC * sSS - sCS * sCS;
      if (Math.abs(det) < 1e-12) {
        return { r2: 0, amp: 0 };
      }
      const a = (sSS * sCY - sCS * sSY) / det;
      const b = (sCC * sSY - sCS * sCY) / det;
      // Explained sum of squares: a*sCY + b*sSY (since y is zero-mean and detrended)
      const explained = a * sCY + b * sSY;
      const r2 = clamp(explained / sst, 0, 1);
      const amp = Math.hypot(a, b);
      return { r2, amp };
    };

    for (let f = 2.5; f <= 10.5 + 1e-6; f += 0.2) {
      const res = evaluateFreq(f);
      if (res.r2 > bestR2) {
        bestR2 = res.r2;
        bestFreq = f;
        bestAmp = res.amp;
      }
    }

    // Fine scan around the global peak (±0.25 Hz in 0.05 Hz steps)
    const fineLow = Math.max(2.0, bestFreq - 0.25);
    const fineHigh = Math.min(11.0, bestFreq + 0.25);
    for (let f = fineLow; f <= fineHigh + 1e-6; f += 0.05) {
      const res = evaluateFreq(f);
      if (res.r2 > bestR2) {
        bestR2 = res.r2;
        bestFreq = f;
        bestAmp = res.amp;
      }
    }

    const peakToPeakCents = 2 * bestAmp;

    // Require strong sinusoidal periodicity (R^2 >= 0.5) and in-range rate & peak-to-peak extent
    const inRateRange = bestFreq >= this.minVibratoHz && bestFreq <= this.maxVibratoHz;
    const inExtentRange =
      peakToPeakCents >= this.minVibratoCents && peakToPeakCents <= this.maxVibratoCents;

    if (!inRateRange || !inExtentRange || bestR2 < 0.5) {
      return { vibratoHz: null, vibratoCents: null, centerMidi: fallbackMidi };
    }

    // Compute unbiased rolling mean MIDI across the largest whole number of vibrato cycles
    // inside the sliding window to avoid fractional-cycle phase bias.
    const periodMs = 1000 / bestFreq;
    const completeCycles = Math.floor(spanMs / periodMs);
    let centerMidi = rawMeanMidi;

    if (completeCycles >= 1) {
      const cycleSpanSteps = Math.max(1, Math.round((completeCycles * periodMs) / dtMs));
      const startIdx = Math.max(0, numSteps - cycleSpanSteps);
      let cycleSum = 0;
      let cycleCount = 0;
      for (let i = startIdx; i < numSteps; i++) {
        cycleSum += gridMidi[i];
        cycleCount++;
      }
      if (cycleCount > 0) {
        centerMidi = cycleSum / cycleCount;
      }
    }

    return {
      vibratoHz: Math.round(bestFreq * 100) / 100,
      vibratoCents: Math.round(peakToPeakCents * 10) / 10,
      centerMidi,
    };
  }
}
