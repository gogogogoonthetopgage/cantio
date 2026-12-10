/**
 * Cantio — Vocal Take Recorder & Synchronized Take Review Player.
 *
 * - RecorderEngine: wraps MediaRecorder (selecting the best supported codec:
 *   audio/webm;codecs=opus -> audio/webm -> audio/mp4) while recording a
 *   synchronized timestamped PitchSample[] trace.
 * - SyncedTakePlayer: replays a recorded vocal Blob alongside an optional backing
 *   audio Blob or SynthEngine note sequence with independent vocal & backing
 *   volumes, seek/play/pause, and 60fps requestAnimationFrame timeline sync.
 */

import type { NoteEvent, PitchSample } from '../types/models';
import { SynthEngine } from './synthEngine';

export interface RecordedTakeResult {
  blob: Blob;
  mimeType: string;
  durationMs: number;
  pitchTrace: PitchSample[];
}

export interface RecorderStartOptions {
  /** MediaRecorder chunk timeslice in ms (default 250 ms). */
  timesliceMs?: number;
  /** Optional song timeline offset in ms when starting recording mid-song. */
  startTimeOffsetMs?: number;
}

export interface SynthBackingSpec {
  melody?: NoteEvent[];
  accompaniment?: NoteEvent[];
  bpm: number;
  transposeSemitones?: number;
  speedMultiplier?: number;
}

export interface SyncedTakeLoadOptions {
  vocalBlob?: Blob | null;
  backingBlob?: Blob | null;
  synthBacking?: SynthBackingSpec | null;
  /** Authoritative or fallback take duration in milliseconds. */
  durationMs?: number;
  vocalVolume?: number;
  backingVolume?: number;
}

export type SyncedTimeListener = (
  currentTimeMs: number,
  durationMs: number,
  isPlaying: boolean
) => void;

const PREFERRED_MIME_TYPES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/mp4;codecs=mp4a.40.2',
  'audio/mp4',
  'audio/ogg;codecs=opus',
];

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

/** Pick the best supported MediaRecorder audio MIME type in the current runtime. */
export function selectSupportedRecorderMimeType(): string {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return 'audio/webm';
  }
  for (const mime of PREFERRED_MIME_TYPES) {
    try {
      if (MediaRecorder.isTypeSupported(mime)) {
        return mime;
      }
    } catch {
      // ignore
    }
  }
  return '';
}

/**
 * Records vocal audio via MediaRecorder alongside a synchronized PitchSample[] trace.
 * Gracefully degrades to trace-only recording (returning an empty audio Blob) if
 * MediaRecorder or a MediaStream is unavailable in the environment.
 */
export class RecorderEngine {
  private mediaRecorder: MediaRecorder | null = null;
  private chunks: BlobPart[] = [];
  private mimeType = 'audio/webm';
  private recording = false;
  private startPerfMs = 0;
  private startOffsetMs = 0;
  private pitchTrace: PitchSample[] = [];

  start(stream: MediaStream | null, options: RecorderStartOptions = {}): void {
    this.cancel();

    this.recording = true;
    this.chunks = [];
    this.pitchTrace = [];
    this.startPerfMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    this.startOffsetMs = options.startTimeOffsetMs ?? 0;

    const chosenMime = selectSupportedRecorderMimeType();
    this.mimeType = chosenMime || 'audio/webm';

    if (
      stream &&
      typeof MediaRecorder !== 'undefined' &&
      stream.getAudioTracks().length > 0
    ) {
      try {
        const recOptions: MediaRecorderOptions = chosenMime ? { mimeType: chosenMime } : {};
        const recorder = new MediaRecorder(stream, recOptions);
        this.mimeType = recorder.mimeType || this.mimeType;

        recorder.ondataavailable = (ev: BlobEvent) => {
          if (ev.data && ev.data.size > 0) {
            this.chunks.push(ev.data);
          }
        };

        recorder.start(options.timesliceMs ?? 250);
        this.mediaRecorder = recorder;
      } catch {
        this.mediaRecorder = null;
      }
    }
  }

  /**
   * Append a live pitch sample while recording.
   * If `overrideTimeMs` is omitted, timestamps are normalized to elapsed recording ms.
   */
  pushPitchSample(sample: PitchSample, overrideTimeMs?: number): void {
    if (!this.recording) return;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const timeMs =
      overrideTimeMs !== undefined
        ? overrideTimeMs
        : Math.max(0, now - this.startPerfMs + this.startOffsetMs);

    this.pitchTrace.push({
      ...sample,
      timeMs,
    });
  }

  isRecording(): boolean {
    return this.recording;
  }

  getElapsedMs(): number {
    if (!this.recording) return 0;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    return Math.max(0, now - this.startPerfMs);
  }

  getPitchTrace(): PitchSample[] {
    return this.pitchTrace.slice();
  }

  async stop(): Promise<RecordedTakeResult> {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const elapsedMs = this.recording ? Math.max(0, now - this.startPerfMs) : 0;
    this.recording = false;

    const recorder = this.mediaRecorder;
    this.mediaRecorder = null;

    if (recorder && recorder.state !== 'inactive') {
      await new Promise<void>((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          resolve();
        };
        recorder.addEventListener('stop', finish, { once: true });
        recorder.addEventListener('error', finish, { once: true });
        try {
          recorder.stop();
        } catch {
          finish();
        }
        setTimeout(finish, 1200);
      });
    }

    const finalMime = this.mimeType || 'audio/webm';
    const blob = new Blob(this.chunks, { type: finalMime });
    const trace = this.pitchTrace.slice();
    const lastTraceMs = trace.length > 0 ? trace[trace.length - 1].timeMs : 0;
    const durationMs = Math.max(elapsedMs, lastTraceMs);

    this.chunks = [];

    return {
      blob,
      mimeType: finalMime,
      durationMs,
      pitchTrace: trace,
    };
  }

  cancel(): void {
    this.recording = false;
    if (this.mediaRecorder) {
      try {
        if (this.mediaRecorder.state !== 'inactive') {
          this.mediaRecorder.stop();
        }
      } catch {
        // ignore
      }
      this.mediaRecorder = null;
    }
    this.chunks = [];
    this.pitchTrace = [];
  }
}

/**
 * Replays a recorded vocal Blob alongside an optional backing audio Blob or
 * SynthEngine note sequence with independent vocal/backing volume controls and
 * 60fps requestAnimationFrame timeline emission for scrolling take review.
 */
export class SyncedTakePlayer {
  private vocalEl: HTMLAudioElement | null = null;
  private vocalUrl: string | null = null;
  private hasPlayableVocal = false;

  private backingEl: HTMLAudioElement | null = null;
  private backingUrl: string | null = null;
  private hasPlayableBacking = false;

  private synth: SynthEngine | null = null;
  private ownsSynth = false;
  private hasSynthBacking = false;

  private vocalVolume = 0.9;
  private backingVolume = 0.65;
  private durationMs = 0;

  private playing = false;
  private currentMs = 0;
  private clockStartPerfMs = 0;
  private clockAnchorMs = 0;
  private rafId: number | null = null;

  private timeListeners = new Set<SyncedTimeListener>();
  private endedListeners = new Set<() => void>();

  constructor(sharedSynth?: SynthEngine) {
    if (sharedSynth) {
      this.synth = sharedSynth;
      this.ownsSynth = false;
    }
  }

  async load(options: SyncedTakeLoadOptions): Promise<{ durationMs: number }> {
    this.stop();
    this.cleanupMedia();

    if (options.vocalVolume !== undefined) {
      this.vocalVolume = clamp(options.vocalVolume, 0, 1);
    }
    if (options.backingVolume !== undefined) {
      this.backingVolume = clamp(options.backingVolume, 0, 1);
    }

    let measuredDurationMs = Math.max(0, options.durationMs ?? 0);

    if (options.vocalBlob && options.vocalBlob.size > 0 && typeof document !== 'undefined') {
      const loaded = await this.createAudioFromBlob(options.vocalBlob, this.vocalVolume);
      if (loaded) {
        this.vocalEl = loaded.el;
        this.vocalUrl = loaded.url;
        this.hasPlayableVocal = true;
        if (loaded.durationMs > measuredDurationMs) {
          measuredDurationMs = loaded.durationMs;
        }
      }
    }

    if (options.backingBlob && options.backingBlob.size > 0 && typeof document !== 'undefined') {
      const loaded = await this.createAudioFromBlob(options.backingBlob, this.backingVolume);
      if (loaded) {
        this.backingEl = loaded.el;
        this.backingUrl = loaded.url;
        this.hasPlayableBacking = true;
        if (loaded.durationMs > measuredDurationMs && measuredDurationMs === 0) {
          measuredDurationMs = loaded.durationMs;
        }
      }
    }

    if (options.synthBacking && !this.hasPlayableBacking) {
      if (!this.synth) {
        this.synth = new SynthEngine();
        this.ownsSynth = true;
      }
      this.synth.setMixer({
        pianoVolume: this.backingVolume * 0.7,
        guideVolume: 0,
        backingVolume: this.backingVolume,
        metronomeEnabled: false,
      });
      this.synth.scheduleSequence({
        melody: options.synthBacking.melody ?? [],
        accompaniment: options.synthBacking.accompaniment,
        bpm: options.synthBacking.bpm,
        transposeSemitones: options.synthBacking.transposeSemitones ?? 0,
        speedMultiplier: options.synthBacking.speedMultiplier ?? 1,
        countInBeats: 0,
      });
      this.hasSynthBacking = true;
      if (this.synth.getDurationMs() > measuredDurationMs && measuredDurationMs === 0) {
        measuredDurationMs = this.synth.getDurationMs();
      }
    }

    this.durationMs = measuredDurationMs;
    this.currentMs = 0;
    this.clockAnchorMs = 0;
    this.emitTime();

    return { durationMs: this.durationMs };
  }

  setVocalVolume(volume: number): void {
    this.vocalVolume = clamp(volume, 0, 1);
    if (this.vocalEl) {
      this.vocalEl.volume = this.vocalVolume;
    }
  }

  setBackingVolume(volume: number): void {
    this.backingVolume = clamp(volume, 0, 1);
    if (this.backingEl) {
      this.backingEl.volume = this.backingVolume;
    }
    if (this.hasSynthBacking && this.synth) {
      this.synth.setMixer({
        pianoVolume: this.backingVolume * 0.7,
        guideVolume: 0,
        backingVolume: this.backingVolume,
      });
    }
  }

  async play(): Promise<void> {
    if (this.playing) return;
    if (this.durationMs > 0 && this.currentMs >= this.durationMs - 20) {
      this.seek(0);
    }

    const startSec = this.currentMs / 1000;
    this.clockAnchorMs = this.currentMs;
    this.clockStartPerfMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    this.playing = true;

    const playPromises: Array<Promise<unknown>> = [];

    if (this.vocalEl && this.hasPlayableVocal) {
      try {
        this.vocalEl.currentTime = startSec;
        this.vocalEl.volume = this.vocalVolume;
        playPromises.push(this.vocalEl.play().catch(() => {}));
      } catch {
        // fallback to virtual clock
      }
    }

    if (this.backingEl && this.hasPlayableBacking) {
      try {
        this.backingEl.currentTime = startSec;
        this.backingEl.volume = this.backingVolume;
        playPromises.push(this.backingEl.play().catch(() => {}));
      } catch {
        // ignore
      }
    } else if (this.hasSynthBacking && this.synth) {
      this.synth.seek(this.currentMs);
      playPromises.push(this.synth.play().catch(() => {}));
    }

    if (playPromises.length > 0) {
      await Promise.all(playPromises);
    }

    this.startRaf();
    this.emitTime();
  }

  pause(): void {
    if (!this.playing) return;
    this.currentMs = this.getCurrentTimeMs();
    this.clockAnchorMs = this.currentMs;
    this.playing = false;

    this.vocalEl?.pause();
    this.backingEl?.pause();
    if (this.hasSynthBacking) {
      this.synth?.pause();
    }

    this.stopRaf();
    this.emitTime();
  }

  stop(): void {
    this.playing = false;
    this.currentMs = 0;
    this.clockAnchorMs = 0;

    if (this.vocalEl) {
      this.vocalEl.pause();
      try {
        this.vocalEl.currentTime = 0;
      } catch {
        // ignore
      }
    }
    if (this.backingEl) {
      this.backingEl.pause();
      try {
        this.backingEl.currentTime = 0;
      } catch {
        // ignore
      }
    }
    if (this.hasSynthBacking) {
      this.synth?.stop();
    }

    this.stopRaf();
    this.emitTime();
  }

  seek(ms: number): void {
    const clamped = clamp(ms, 0, Math.max(0, this.durationMs));
    this.currentMs = clamped;
    this.clockAnchorMs = clamped;
    this.clockStartPerfMs = typeof performance !== 'undefined' ? performance.now() : Date.now();

    if (this.vocalEl && this.hasPlayableVocal) {
      try {
        this.vocalEl.currentTime = clamped / 1000;
      } catch {
        // ignore
      }
    }
    if (this.backingEl && this.hasPlayableBacking) {
      try {
        this.backingEl.currentTime = clamped / 1000;
      } catch {
        // ignore
      }
    }
    if (this.hasSynthBacking) {
      this.synth?.seek(clamped);
    }

    this.emitTime();
  }

  getCurrentTimeMs(): number {
    if (!this.playing) {
      return this.currentMs;
    }

    // Prefer vocal HTMLAudioElement clock when actively advancing
    if (
      this.vocalEl &&
      this.hasPlayableVocal &&
      !this.vocalEl.paused &&
      Number.isFinite(this.vocalEl.currentTime)
    ) {
      return this.vocalEl.currentTime * 1000;
    }

    // Fallback to monotonic performance clock
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    return this.clockAnchorMs + Math.max(0, now - this.clockStartPerfMs);
  }

  getDurationMs(): number {
    return this.durationMs;
  }

  isPlaying(): boolean {
    return this.playing;
  }

  onTimeUpdate(cb: SyncedTimeListener): () => void {
    this.timeListeners.add(cb);
    return () => {
      this.timeListeners.delete(cb);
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
    this.cleanupMedia();
    if (this.ownsSynth && this.synth) {
      this.synth.dispose();
      this.synth = null;
    }
  }

  private async createAudioFromBlob(
    blob: Blob,
    volume: number
  ): Promise<{ el: HTMLAudioElement; url: string; durationMs: number } | null> {
    if (typeof URL === 'undefined' || typeof document === 'undefined') return null;

    const url = URL.createObjectURL(blob);
    const el = document.createElement('audio');
    el.preload = 'auto';
    el.volume = clamp(volume, 0, 1);
    el.src = url;
    el.load();

    const durationMs = await new Promise<number>((resolve) => {
      let settled = false;
      const finish = (ms: number) => {
        if (settled) return;
        settled = true;
        el.removeEventListener('loadedmetadata', onMeta);
        el.removeEventListener('error', onErr);
        resolve(ms);
      };
      const onMeta = () => {
        const d = Number.isFinite(el.duration) ? el.duration * 1000 : 0;
        finish(d);
      };
      const onErr = () => finish(0);

      if (el.readyState >= 1 && Number.isFinite(el.duration)) {
        finish(el.duration * 1000);
        return;
      }
      el.addEventListener('loadedmetadata', onMeta);
      el.addEventListener('error', onErr);
      setTimeout(() => finish(Number.isFinite(el.duration) ? el.duration * 1000 : 0), 1500);
    });

    return { el, url, durationMs };
  }

  private cleanupMedia(): void {
    if (this.vocalEl) {
      this.vocalEl.pause();
      this.vocalEl.src = '';
      this.vocalEl = null;
    }
    if (this.vocalUrl && typeof URL !== 'undefined') {
      try {
        URL.revokeObjectURL(this.vocalUrl);
      } catch {
        // ignore
      }
      this.vocalUrl = null;
    }
    this.hasPlayableVocal = false;

    if (this.backingEl) {
      this.backingEl.pause();
      this.backingEl.src = '';
      this.backingEl = null;
    }
    if (this.backingUrl && typeof URL !== 'undefined') {
      try {
        URL.revokeObjectURL(this.backingUrl);
      } catch {
        // ignore
      }
      this.backingUrl = null;
    }
    this.hasPlayableBacking = false;

    if (this.hasSynthBacking && this.synth) {
      this.synth.stop();
    }
    this.hasSynthBacking = false;
  }

  private startRaf(): void {
    this.stopRaf();
    const tick = () => {
      if (!this.playing) return;
      const cur = this.getCurrentTimeMs();
      this.currentMs = cur;

      if (this.durationMs > 0 && cur >= this.durationMs) {
        this.currentMs = this.durationMs;
        this.playing = false;
        this.vocalEl?.pause();
        this.backingEl?.pause();
        if (this.hasSynthBacking) {
          this.synth?.stop();
        }
        this.stopRaf();
        this.emitTime();
        for (const cb of this.endedListeners) {
          cb();
        }
        return;
      }

      this.emitTime();

      if (typeof requestAnimationFrame === 'function') {
        this.rafId = requestAnimationFrame(tick);
      }
    };

    if (typeof requestAnimationFrame === 'function') {
      this.rafId = requestAnimationFrame(tick);
    }
  }

  private stopRaf(): void {
    if (this.rafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private emitTime(): void {
    for (const cb of this.timeListeners) {
      cb(this.currentMs, this.durationMs, this.playing);
    }
  }
}
