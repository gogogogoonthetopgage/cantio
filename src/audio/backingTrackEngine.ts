/**
 * Cantio — Imported Backing Track Engine & Offline Reference Pitch Contour Extractor.
 *
 * Features:
 * - Loads user-imported .mp3 / .wav / .m4a / .ogg audio blobs
 * - Pitch-preserving tempo control (0.6x–1.3x) via HTMLAudioElement preservesPitch
 * - Real-Time Center-Channel Vocal Reducer (preserves <200 Hz mono bass, cancels
 *   L - R center vocal across 200 Hz–4000 Hz, smooth dry/wet crossfade 0..1)
 * - A-B loop playback, transport controls, and smooth time subscriptions
 * - Non-blocking offline reference pitch contour extraction via detectPitch + PitchSmoother
 */

import type { ReferencePitchPoint } from '../types/models';
import {
  DEFAULT_YIN_WINDOW,
  PitchSmoother,
  detectPitch,
} from './pitchDetector';

interface PitchPreservingAudioElement extends HTMLAudioElement {
  webkitPreservesPitch?: boolean;
  mozPreservesPitch?: boolean;
}

export interface LoadedBackingTrack {
  durationMs: number;
  audioBuffer?: AudioBuffer;
}

export interface ExtractContourOptions {
  /** Frame step interval in milliseconds (default 25 ms -> 40 points/sec). */
  hopMs?: number;
  /** Minimum noise gate in dBFS (default -42 dB). */
  noiseGateDb?: number;
  /** Minimum YIN clarity in [0, 1] required to keep a contour point (default 0.72). */
  minClarity?: number;
  /** Optional AbortSignal to cancel long extractions cleanly. */
  signal?: AbortSignal;
}

export type BackingTrackTickListener = (
  timeMs: number,
  durationMs: number,
  isPlaying: boolean
) => void;

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function createAudioContextSafe(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    return new Ctor();
  } catch {
    return null;
  }
}

function applyPreservesPitch(el: PitchPreservingAudioElement): void {
  el.preservesPitch = true;
  el.webkitPreservesPitch = true;
  el.mozPreservesPitch = true;
}

/**
 * Plays user-imported audio tracks with pitch-preserving speed (0.6x–1.3x),
 * real-time center-channel vocal reduction, and A-B loop control.
 */
export class BackingTrackEngine {
  private ctx: AudioContext | null = null;
  private audioEl: PitchPreservingAudioElement | null = null;
  private objectUrl: string | null = null;
  private audioBuffer: AudioBuffer | null = null;
  private durationMs = 0;

  // Web Audio graph nodes
  private sourceNode: MediaElementAudioSourceNode | null = null;
  private dryGain: GainNode | null = null;
  private wetMasterGain: GainNode | null = null;
  private masterGain: GainNode | null = null;
  private graphNodes: AudioNode[] = [];

  // Parameters & transport state
  private volume = 0.75;
  private speed = 1.0;
  private vocalReduction = 0;
  private loopStartMs: number | null = null;
  private loopEndMs: number | null = null;
  private playing = false;
  private rafId: number | null = null;

  private tickListeners = new Set<BackingTrackTickListener>();
  private endedListeners = new Set<() => void>();

  /**
   * Load an imported audio Blob (.mp3, .wav, .m4a, .ogg) for playback and optional
   * offline contour extraction.
   */
  async loadAudioBlob(blob: Blob): Promise<LoadedBackingTrack> {
    this.stop();
    this.revokeUrl();
    this.audioBuffer = null;
    this.durationMs = 0;

    if (typeof document === 'undefined' || typeof URL === 'undefined') {
      return { durationMs: 0 };
    }

    const url = URL.createObjectURL(blob);
    this.objectUrl = url;

    const audio = this.ensureAudioElement();
    audio.src = url;
    audio.playbackRate = this.speed;
    applyPreservesPitch(audio);
    audio.load();

    // Wait for metadata so we have an authoritative duration
    const metaDurationMs = await new Promise<number>((resolve) => {
      let settled = false;
      const finish = (ms: number) => {
        if (settled) return;
        settled = true;
        audio.removeEventListener('loadedmetadata', onMeta);
        audio.removeEventListener('error', onErr);
        resolve(ms);
      };
      const onMeta = () => {
        const d = Number.isFinite(audio.duration) ? audio.duration * 1000 : 0;
        finish(d);
      };
      const onErr = () => finish(0);

      if (audio.readyState >= 1 && Number.isFinite(audio.duration)) {
        finish(audio.duration * 1000);
        return;
      }
      audio.addEventListener('loadedmetadata', onMeta);
      audio.addEventListener('error', onErr);
      setTimeout(() => finish(Number.isFinite(audio.duration) ? audio.duration * 1000 : 0), 3000);
    });

    // Decode into AudioBuffer when Web Audio is available (for contour extraction & exact duration)
    let decoded: AudioBuffer | undefined;
    const ctx = this.ensureAudioGraph();
    if (ctx && typeof blob.arrayBuffer === 'function') {
      try {
        const arrayBuf = await blob.arrayBuffer();
        // Copy buffer because decodeAudioData detaches its input
        decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
        this.audioBuffer = decoded;
      } catch {
        decoded = undefined;
      }
    }

    const decodedMs = decoded ? decoded.duration * 1000 : 0;
    this.durationMs = Math.max(metaDurationMs, decodedMs);

    return {
      durationMs: this.durationMs,
      audioBuffer: decoded,
    };
  }

  getAudioBuffer(): AudioBuffer | null {
    return this.audioBuffer;
  }

  getDurationMs(): number {
    if (this.audioEl && Number.isFinite(this.audioEl.duration) && this.audioEl.duration > 0) {
      return Math.max(this.durationMs, this.audioEl.duration * 1000);
    }
    return this.durationMs;
  }

  getCurrentTimeMs(): number {
    if (!this.audioEl) return 0;
    const t = this.audioEl.currentTime;
    return Number.isFinite(t) ? t * 1000 : 0;
  }

  isPlaying(): boolean {
    return this.playing;
  }

  getVocalReduction(): number {
    return this.vocalReduction;
  }

  getLoopRange(): [number, number] | null {
    if (
      this.loopStartMs !== null &&
      this.loopEndMs !== null &&
      this.loopEndMs > this.loopStartMs
    ) {
      return [this.loopStartMs, this.loopEndMs];
    }
    return null;
  }

  setLoopRange(startMs: number | null, endMs: number | null): void {
    if (
      startMs !== null &&
      endMs !== null &&
      Number.isFinite(startMs) &&
      Number.isFinite(endMs) &&
      endMs > startMs
    ) {
      this.loopStartMs = Math.max(0, startMs);
      this.loopEndMs = endMs;
    } else {
      this.loopStartMs = null;
      this.loopEndMs = null;
    }
  }

  setVolume(volume: number): void {
    this.volume = clamp(volume, 0, 1.5);
    if (this.ctx && this.masterGain) {
      this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.015);
    } else if (this.audioEl) {
      this.audioEl.volume = clamp(this.volume, 0, 1);
    }
  }

  /** Set playback speed in [0.6, 1.3] while preserving musical pitch. */
  setSpeed(rate: number): void {
    this.speed = clamp(rate, 0.6, 1.3);
    if (this.audioEl) {
      applyPreservesPitch(this.audioEl);
      this.audioEl.playbackRate = this.speed;
    }
  }

  /**
   * Smoothly crossfade Real-Time Center-Channel Vocal Reduction between
   * 0 (original stereo) and 1 (full vocal band L-R cancellation with preserved <200 Hz bass).
   */
  setVocalReduction(amount: number): void {
    this.vocalReduction = clamp(amount, 0, 1);
    if (this.ctx && this.dryGain && this.wetMasterGain) {
      const now = this.ctx.currentTime;
      this.dryGain.gain.setTargetAtTime(1 - this.vocalReduction, now, 0.02);
      this.wetMasterGain.gain.setTargetAtTime(this.vocalReduction, now, 0.02);
    }
  }

  async play(): Promise<void> {
    if (!this.audioEl || !this.objectUrl) return;
    const ctx = this.ensureAudioGraph();
    if (ctx && ctx.state === 'suspended') {
      await ctx.resume().catch(() => {});
    }

    applyPreservesPitch(this.audioEl);
    this.audioEl.playbackRate = this.speed;

    // If inside an A-B loop and currently past the loop end, jump to loop start
    if (
      this.loopStartMs !== null &&
      this.loopEndMs !== null &&
      this.getCurrentTimeMs() >= this.loopEndMs
    ) {
      this.audioEl.currentTime = this.loopStartMs / 1000;
    }

    await this.audioEl.play();
    this.playing = true;
    this.startLoopMonitor();
    this.emitTick();
  }

  pause(): void {
    if (this.audioEl) {
      this.audioEl.pause();
    }
    this.playing = false;
    this.stopLoopMonitor();
    this.emitTick();
  }

  stop(): void {
    if (this.audioEl) {
      this.audioEl.pause();
      try {
        this.audioEl.currentTime = 0;
      } catch {
        // ignore if unloaded
      }
    }
    this.playing = false;
    this.stopLoopMonitor();
    this.emitTick();
  }

  seek(ms: number): void {
    if (!this.audioEl) return;
    const maxMs = this.getDurationMs();
    const clamped = clamp(ms, 0, maxMs > 0 ? maxMs : Math.max(0, ms));
    try {
      this.audioEl.currentTime = clamped / 1000;
    } catch {
      // ignore if media not yet seekable
    }
    this.emitTick();
  }

  onTick(cb: BackingTrackTickListener): () => void {
    this.tickListeners.add(cb);
    return () => {
      this.tickListeners.delete(cb);
    };
  }

  onEnded(cb: () => void): () => void {
    this.endedListeners.add(cb);
    return () => {
      this.endedListeners.delete(cb);
    };
  }

  dispose(): void {
    this.stop();
    this.revokeUrl();
    for (const node of this.graphNodes) {
      try {
        node.disconnect();
      } catch {
        // ignore
      }
    }
    this.graphNodes = [];
    if (this.sourceNode) {
      try {
        this.sourceNode.disconnect();
      } catch {
        // ignore
      }
      this.sourceNode = null;
    }
    if (this.ctx && this.ctx.state !== 'closed') {
      void this.ctx.close().catch(() => {});
    }
    this.ctx = null;
    this.audioEl = null;
    this.audioBuffer = null;
  }

  private ensureAudioElement(): PitchPreservingAudioElement {
    if (this.audioEl) return this.audioEl;
    const el = document.createElement('audio') as PitchPreservingAudioElement;
    el.preload = 'auto';
    el.crossOrigin = 'anonymous';
    applyPreservesPitch(el);

    el.addEventListener('ended', () => {
      if (this.loopStartMs !== null && this.loopEndMs !== null && this.playing) {
        el.currentTime = this.loopStartMs / 1000;
        void el.play().catch(() => {});
        return;
      }
      this.playing = false;
      this.stopLoopMonitor();
      this.emitTick();
      for (const cb of this.endedListeners) {
        cb();
      }
    });

    this.audioEl = el;
    return el;
  }

  /**
   * Build the Real-Time Center-Channel Vocal Reducer Web Audio graph:
   * - Dry stereo path: gain = (1 - vocalReduction)
   * - Wet reduced path: gain = vocalReduction
   *   1) Mono bass preservation (< 200 Hz lowpass summed to mono)
   *   2) Vocal band (200 Hz–4000 Hz) stereo L - R cancellation
   *   3) Subtle high-frequency shimmer (> 4000 Hz)
   */
  private ensureAudioGraph(): AudioContext | null {
    if (this.ctx && this.ctx.state !== 'closed' && this.sourceNode) {
      return this.ctx;
    }

    const ctx = this.ctx && this.ctx.state !== 'closed' ? this.ctx : createAudioContextSafe();
    if (!ctx) return null;
    this.ctx = ctx;

    const audioEl = this.audioEl ?? (typeof document !== 'undefined' ? this.ensureAudioElement() : null);
    if (!audioEl || typeof ctx.createMediaElementSource !== 'function') {
      return ctx;
    }

    try {
      const source = ctx.createMediaElementSource(audioEl);

      // Dry path
      const dryGain = ctx.createGain();
      dryGain.gain.value = 1 - this.vocalReduction;

      // Wet master bus
      const wetMasterGain = ctx.createGain();
      wetMasterGain.gain.value = this.vocalReduction;

      // Master output volume
      const masterGain = ctx.createGain();
      masterGain.gain.value = this.volume;

      // 1. Preserve < 200 Hz mono bass & kick punch
      const bassMonoSum = ctx.createGain();
      bassMonoSum.channelCount = 1;
      bassMonoSum.channelCountMode = 'explicit';
      bassMonoSum.channelInterpretation = 'speakers';

      const bassLowpass = ctx.createBiquadFilter();
      bassLowpass.type = 'lowpass';
      bassLowpass.frequency.value = 200;
      bassLowpass.Q.value = 0.707;

      const bassGain = ctx.createGain();
      bassGain.gain.value = 1.0;

      // 2. Vocal band (200 Hz – 4000 Hz) L - R center-channel cancellation
      const vocalHighpass = ctx.createBiquadFilter();
      vocalHighpass.type = 'highpass';
      vocalHighpass.frequency.value = 200;
      vocalHighpass.Q.value = 0.707;

      const vocalLowpass = ctx.createBiquadFilter();
      vocalLowpass.type = 'lowpass';
      vocalLowpass.frequency.value = 4000;
      vocalLowpass.Q.value = 0.707;

      const splitter = ctx.createChannelSplitter(2);
      const leftGain = ctx.createGain();
      leftGain.gain.value = 0.78;
      const rightInvertGain = ctx.createGain();
      rightInvertGain.gain.value = -0.78;

      const sideSumGain = ctx.createGain();
      sideSumGain.gain.value = 1.0;

      // 3. High-end air / cymbals (> 4000 Hz) slightly attenuated to trim vocal sibilance
      const highAirFilter = ctx.createBiquadFilter();
      highAirFilter.type = 'highpass';
      highAirFilter.frequency.value = 4000;
      highAirFilter.Q.value = 0.707;

      const highAirGain = ctx.createGain();
      highAirGain.gain.value = 0.5;

      // Wire dry branch
      source.connect(dryGain);
      dryGain.connect(masterGain);

      // Wire wet bass branch
      source.connect(bassMonoSum);
      bassMonoSum.connect(bassLowpass);
      bassLowpass.connect(bassGain);
      bassGain.connect(wetMasterGain);

      // Wire wet mid vocal-cancelling branch
      source.connect(vocalHighpass);
      vocalHighpass.connect(vocalLowpass);
      vocalLowpass.connect(splitter);
      splitter.connect(leftGain, 0);
      splitter.connect(rightInvertGain, 1);
      leftGain.connect(sideSumGain);
      rightInvertGain.connect(sideSumGain);
      sideSumGain.connect(wetMasterGain);

      // Wire wet high air branch
      source.connect(highAirFilter);
      highAirFilter.connect(highAirGain);
      highAirGain.connect(wetMasterGain);

      wetMasterGain.connect(masterGain);
      masterGain.connect(ctx.destination);

      this.sourceNode = source;
      this.dryGain = dryGain;
      this.wetMasterGain = wetMasterGain;
      this.masterGain = masterGain;
      this.graphNodes = [
        dryGain,
        wetMasterGain,
        masterGain,
        bassMonoSum,
        bassLowpass,
        bassGain,
        vocalHighpass,
        vocalLowpass,
        splitter,
        leftGain,
        rightInvertGain,
        sideSumGain,
        highAirFilter,
        highAirGain,
      ];
    } catch {
      // Fallback to native HTMLAudioElement playback if MediaElementSource fails
    }

    return ctx;
  }

  private startLoopMonitor(): void {
    this.stopLoopMonitor();
    const tick = () => {
      if (!this.playing) return;

      const currentMs = this.getCurrentTimeMs();
      if (
        this.audioEl &&
        this.loopStartMs !== null &&
        this.loopEndMs !== null &&
        currentMs >= this.loopEndMs
      ) {
        this.audioEl.currentTime = this.loopStartMs / 1000;
      }

      this.emitTick();

      if (typeof requestAnimationFrame === 'function') {
        this.rafId = requestAnimationFrame(tick);
      }
    };

    if (typeof requestAnimationFrame === 'function') {
      this.rafId = requestAnimationFrame(tick);
    }
  }

  private stopLoopMonitor(): void {
    if (this.rafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private emitTick(): void {
    const timeMs = this.getCurrentTimeMs();
    const durMs = this.getDurationMs();
    for (const cb of this.tickListeners) {
      cb(timeMs, durMs, this.playing);
    }
  }

  private revokeUrl(): void {
    if (this.objectUrl && typeof URL !== 'undefined') {
      try {
        URL.revokeObjectURL(this.objectUrl);
      } catch {
        // ignore
      }
      this.objectUrl = null;
    }
  }
}

/**
 * Offline Reference Pitch Contour Extractor.
 *
 * Scans an AudioBuffer in non-blocking event-loop chunks using the exact same
 * YIN detectPitch + PitchSmoother DSP pipeline to produce a ReferencePitchPoint[]
 * vocal target contour for sing-along visualization.
 */
export async function extractReferencePitchContour(
  audioBuffer: AudioBuffer,
  onProgress?: (pct: number) => void,
  options: ExtractContourOptions = {}
): Promise<ReferencePitchPoint[]> {
  const sampleRate = audioBuffer.sampleRate;
  const totalSamples = audioBuffer.length;
  const channels = audioBuffer.numberOfChannels;

  if (totalSamples < DEFAULT_YIN_WINDOW || channels === 0) {
    onProgress?.(100);
    return [];
  }

  // Mix down to mono center channel (lead vocals sit in center L+R sum)
  const mono = new Float32Array(totalSamples);
  if (channels === 1) {
    mono.set(audioBuffer.getChannelData(0));
  } else {
    const left = audioBuffer.getChannelData(0);
    const right = audioBuffer.getChannelData(1);
    for (let i = 0; i < totalSamples; i++) {
      mono[i] = (left[i] + right[i]) * 0.5;
    }
  }

  const hopMs = clamp(options.hopMs ?? 25, 10, 100);
  const hopSize = Math.max(256, Math.round((hopMs / 1000) * sampleRate));
  const noiseGateDb = options.noiseGateDb ?? -42;
  const minClarity = options.minClarity ?? 0.72;
  const totalFrames = Math.max(1, Math.floor((totalSamples - DEFAULT_YIN_WINDOW) / hopSize) + 1);

  const smoother = new PitchSmoother();
  const points: ReferencePitchPoint[] = [];
  const framesPerChunk = 120;

  onProgress?.(0);

  for (let frameIdx = 0; frameIdx < totalFrames; frameIdx++) {
    if (options.signal?.aborted) {
      break;
    }

    const offset = frameIdx * hopSize;
    const slice = mono.subarray(offset, offset + DEFAULT_YIN_WINDOW);
    const timeMs = ((offset + DEFAULT_YIN_WINDOW * 0.5) / sampleRate) * 1000;

    const raw = detectPitch(slice, sampleRate, {
      noiseGateDb,
      timeMs,
    });
    const smoothed = smoother.process(raw);

    if (
      smoothed.midi !== null &&
      smoothed.hz !== null &&
      smoothed.clarity >= minClarity
    ) {
      points.push({
        timeMs: Math.round(timeMs),
        midi: smoothed.centerMidi ?? smoothed.midi,
        hz: smoothed.hz,
        clarity: smoothed.clarity,
      });
    }

    if ((frameIdx + 1) % framesPerChunk === 0) {
      const pct = Math.min(99, Math.round(((frameIdx + 1) / totalFrames) * 100));
      onProgress?.(pct);
      // Yield back to UI event loop so playback and rendering stay smooth
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }

  onProgress?.(100);
  return points;
}
