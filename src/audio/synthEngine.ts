/**
 * Cantio — 100% Offline Procedural Web Audio Synthesizer & Lookahead Sequencer.
 *
 * Provides:
 * - Warm acoustic/electric studio piano (layered harmonics + subtle hammer transient
 *   + velocity-shaped lowpass filter envelope + stereo room impulse reverb)
 * - Soft breathy flute-like Vocal Guide Voice with gentle delayed vibrato
 * - Warm Root/Fifth Drone Pad for intonation and ear-training grounding
 * - Crisp wooden Metronome click
 * - Zero-drift AudioContext.currentTime lookahead NoteEvent[] sequencer supporting
 *   melody, accompaniment, BPM, speedMultiplier, transposeSemitones, A-B looping,
 *   and count-in beats.
 */

import type { NoteEvent } from '../types/models';
import { midiToHz } from './pitchDetector';

export interface SynthMixerSettings {
  pianoVolume?: number;
  guideVolume?: number;
  backingVolume?: number;
  metronomeEnabled?: boolean;
  masterVolume?: number;
}

export interface SequencerTickInfo {
  /** Current song playback position in unscaled song milliseconds (negative during count-in). */
  currentTimeMs: number;
  /** Total sequence duration in song milliseconds. */
  durationMs: number;
  isPlaying: boolean;
  isCountIn: boolean;
  /** 1-indexed count-in beat while counting in, otherwise 0. */
  countInBeat: number;
  /** Melody notes active at currentTimeMs (already transposed by transposeSemitones). */
  activeMelodyNotes: NoteEvent[];
}

export interface SequenceConfig {
  melody: NoteEvent[];
  accompaniment?: NoteEvent[];
  bpm: number;
  speedMultiplier?: number;
  transposeSemitones?: number;
  loopRangeMs?: [number, number] | null;
  countInBeats?: number;
  durationMs?: number;
  onTick?: (info: SequencerTickInfo) => void;
  onComplete?: () => void;
}

interface SustainedVoice {
  stop: (releaseSec?: number) => void;
}

interface DroneVoice {
  rootOsc: OscillatorNode;
  fifthOsc: OscillatorNode;
  subOsc: OscillatorNode;
  detuneOsc: OscillatorNode;
  filter: BiquadFilterNode;
  gain: GainNode;
  rootMidi: number;
}

const LOOKAHEAD_SEC = 0.12;
const SCHEDULER_INTERVAL_MS = 25;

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

/** Synthesize a warm acoustic studio room stereo impulse response (~1.15 s). */
function createStudioReverbBuffer(ctx: AudioContext, durationSec = 1.15): AudioBuffer {
  const sr = ctx.sampleRate;
  const length = Math.max(1, Math.floor(sr * durationSec));
  const buffer = ctx.createBuffer(2, length, sr);

  let seed = 0x2f6e2b1;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };

  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < length; i++) {
      const t = i / sr;
      const decay = Math.exp(-t * 4.2);
      const noise = nextRand() * decay;
      // Progressive high-frequency absorption like a wood-paneled vocal room
      const damp = clamp(0.6 + t * 0.25, 0.6, 0.9);
      lp = lp * damp + noise * (1 - damp);
      data[i] = lp * 0.5;
    }

    // Early room reflections
    const tapsMs = ch === 0 ? [12, 23, 37, 54] : [15, 27, 41, 61];
    const gains = [0.42, 0.28, 0.18, 0.1];
    for (let k = 0; k < tapsMs.length; k++) {
      const idx = Math.floor((tapsMs[k] / 1000) * sr);
      if (idx < length) {
        data[idx] += gains[k];
      }
    }
  }
  return buffer;
}

/** Synthesize a short white-noise buffer for piano hammer transients & flute breath. */
function createNoiseBuffer(ctx: AudioContext, durationSec = 0.08): AudioBuffer {
  const sr = ctx.sampleRate;
  const length = Math.max(1, Math.floor(sr * durationSec));
  const buffer = ctx.createBuffer(1, length, sr);
  const data = buffer.getChannelData(0);
  let seed = 0x91827364;
  for (let i = 0; i < length; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    data[i] = (seed / 0xffffffff) * 2 - 1;
  }
  return buffer;
}

export class SynthEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private pianoGain: GainNode | null = null;
  private guideGain: GainNode | null = null;
  private backingGain: GainNode | null = null;
  private metronomeGain: GainNode | null = null;
  private reverbSend: GainNode | null = null;
  private reverbConvolver: ConvolverNode | null = null;
  private reverbReturn: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private mixer: Required<SynthMixerSettings> = {
    pianoVolume: 0.72,
    guideVolume: 0.55,
    backingVolume: 0.65,
    metronomeEnabled: false,
    masterVolume: 0.9,
  };

  private sustainedNotes = new Map<number, SustainedVoice>();
  private drone: DroneVoice | null = null;

  // Lookahead sequencer state
  private seqConfig: SequenceConfig | null = null;
  private sortedMelody: NoteEvent[] = [];
  private sortedAccompaniment: NoteEvent[] = [];
  private seqDurationMs = 0;
  private seqPlaying = false;
  private seqSpeed = 1;
  private seqTranspose = 0;
  private seqLoopRange: [number, number] | null = null;

  // Timeline anchor: songTimeMs(ctxTime) = anchorSongMs + (ctxTime - anchorCtxTime) * 1000 * seqSpeed
  private anchorCtxTime = 0;
  private anchorSongMs = 0;
  private pausedSongMs = 0;
  private lastScheduledSongMs = -Infinity;
  private lastScheduledBeatIndex = -Infinity;

  private schedulerTimer: ReturnType<typeof setInterval> | null = null;
  private tickRafId: number | null = null;

  private ensureGraph(): AudioContext | null {
    if (this.ctx && this.ctx.state !== 'closed') {
      return this.ctx;
    }

    const ctx = createAudioContextSafe();
    if (!ctx) return null;

    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -10;
    compressor.knee.value = 18;
    compressor.ratio.value = 4;
    compressor.attack.value = 0.004;
    compressor.release.value = 0.16;

    const masterGain = ctx.createGain();
    masterGain.gain.value = this.mixer.masterVolume;

    const pianoGain = ctx.createGain();
    pianoGain.gain.value = this.mixer.pianoVolume;

    const guideGain = ctx.createGain();
    guideGain.gain.value = this.mixer.guideVolume;

    const backingGain = ctx.createGain();
    backingGain.gain.value = this.mixer.backingVolume;

    const metronomeGain = ctx.createGain();
    metronomeGain.gain.value = 0.5;

    const reverbSend = ctx.createGain();
    reverbSend.gain.value = 0.24;

    const reverbConvolver = ctx.createConvolver();
    reverbConvolver.buffer = createStudioReverbBuffer(ctx, 1.15);

    const reverbReturn = ctx.createGain();
    reverbReturn.gain.value = 0.65;

    pianoGain.connect(compressor);
    pianoGain.connect(reverbSend);

    guideGain.connect(compressor);
    guideGain.connect(reverbSend);

    backingGain.connect(compressor);
    backingGain.connect(reverbSend);

    metronomeGain.connect(compressor);

    reverbSend.connect(reverbConvolver);
    reverbConvolver.connect(reverbReturn);
    reverbReturn.connect(compressor);

    compressor.connect(masterGain);
    masterGain.connect(ctx.destination);

    this.ctx = ctx;
    this.compressor = compressor;
    this.masterGain = masterGain;
    this.pianoGain = pianoGain;
    this.guideGain = guideGain;
    this.backingGain = backingGain;
    this.metronomeGain = metronomeGain;
    this.reverbSend = reverbSend;
    this.reverbConvolver = reverbConvolver;
    this.reverbReturn = reverbReturn;
    this.noiseBuffer = createNoiseBuffer(ctx, 0.08);

    return ctx;
  }

  async resume(): Promise<void> {
    const ctx = this.ensureGraph();
    if (ctx && ctx.state === 'suspended') {
      await ctx.resume().catch(() => {});
    }
  }

  getAudioContext(): AudioContext | null {
    return this.ctx;
  }

  getMixer(): Required<SynthMixerSettings> {
    return { ...this.mixer };
  }

  setMixer(partial: SynthMixerSettings): void {
    this.mixer = { ...this.mixer, ...partial };
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;

    if (this.pianoGain) {
      this.pianoGain.gain.setTargetAtTime(clamp(this.mixer.pianoVolume, 0, 1.5), now, 0.015);
    }
    if (this.guideGain) {
      this.guideGain.gain.setTargetAtTime(clamp(this.mixer.guideVolume, 0, 1.5), now, 0.015);
    }
    if (this.backingGain) {
      this.backingGain.gain.setTargetAtTime(clamp(this.mixer.backingVolume, 0, 1.5), now, 0.015);
    }
    if (this.masterGain) {
      this.masterGain.gain.setTargetAtTime(clamp(this.mixer.masterVolume, 0, 1.5), now, 0.015);
    }
  }

  // ---------------------------------------------------------------------------
  // Warm Acoustic / Electric Studio Piano
  // ---------------------------------------------------------------------------

  /**
   * Play a warm studio piano note at `when` (AudioContext time in seconds, defaults to now).
   */
  playNote(
    midi: number,
    durationSec = 0.7,
    velocity = 0.78,
    when?: number,
    destinationBus: 'piano' | 'backing' = 'piano'
  ): void {
    const ctx = this.ensureGraph();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }

    const bus = destinationBus === 'backing' ? this.backingGain : this.pianoGain;
    if (!bus) return;

    const startTime = Math.max(ctx.currentTime, when ?? ctx.currentTime);
    const dur = Math.max(0.05, durationSec);
    const vel = clamp(velocity, 0.05, 1);
    const freq = midiToHz(midi);

    const voiceGain = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 0.85;

    // Velocity-shaped brightness envelope
    const peakCutoff = clamp(freq * (2.6 + vel * 5.2), 420, 7800);
    const sustainCutoff = clamp(freq * 1.9, 320, 2600);
    filter.frequency.setValueAtTime(peakCutoff, startTime);
    filter.frequency.exponentialRampToValueAtTime(sustainCutoff, startTime + Math.min(0.45, dur * 0.75 + 0.08));

    // Warm piano ADSR
    const peakGain = 0.24 * vel;
    const sustainGain = Math.max(0.001, peakGain * 0.42);
    const releaseTime = Math.min(0.24, Math.max(0.08, dur * 0.35));
    const stopTime = startTime + dur + releaseTime;

    voiceGain.gain.setValueAtTime(0.0001, startTime);
    voiceGain.gain.linearRampToValueAtTime(peakGain, startTime + 0.006);
    voiceGain.gain.exponentialRampToValueAtTime(sustainGain, startTime + Math.min(dur, 0.38));
    voiceGain.gain.setValueAtTime(sustainGain, startTime + dur);
    voiceGain.gain.exponentialRampToValueAtTime(0.0001, stopTime);

    filter.connect(voiceGain);
    voiceGain.connect(bus);

    // Layered harmonic oscillators (warm fundamental + body + subtle stretch 2nd/3rd partials)
    const oscFund = ctx.createOscillator();
    oscFund.type = 'triangle';
    oscFund.frequency.setValueAtTime(freq, startTime);
    const gFund = ctx.createGain();
    gFund.gain.value = 0.62;

    const oscSine = ctx.createOscillator();
    oscSine.type = 'sine';
    oscSine.frequency.setValueAtTime(freq, startTime);
    const gSine = ctx.createGain();
    gSine.gain.value = 0.48;

    const osc2 = ctx.createOscillator();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(freq * 2, startTime);
    osc2.detune.setValueAtTime(0.9, startTime);
    const g2 = ctx.createGain();
    g2.gain.value = midi > 76 ? 0.14 : 0.24;

    const osc3 = ctx.createOscillator();
    osc3.type = 'sine';
    osc3.frequency.setValueAtTime(freq * 3, startTime);
    osc3.detune.setValueAtTime(1.8, startTime);
    const g3 = ctx.createGain();
    g3.gain.value = midi > 72 ? 0.04 : 0.09;

    oscFund.connect(gFund);
    oscSine.connect(gSine);
    osc2.connect(g2);
    osc3.connect(g3);
    gFund.connect(filter);
    gSine.connect(filter);
    g2.connect(filter);
    g3.connect(filter);

    oscFund.start(startTime);
    oscSine.start(startTime);
    osc2.start(startTime);
    osc3.start(startTime);

    oscFund.stop(stopTime + 0.02);
    oscSine.stop(stopTime + 0.02);
    osc2.stop(stopTime + 0.02);
    osc3.stop(stopTime + 0.02);

    // Subtle hammer felt click transient
    if (this.noiseBuffer) {
      const hammer = ctx.createBufferSource();
      hammer.buffer = this.noiseBuffer;
      const hammerFilter = ctx.createBiquadFilter();
      hammerFilter.type = 'bandpass';
      hammerFilter.frequency.setValueAtTime(clamp(freq * 4.5, 900, 4200), startTime);
      hammerFilter.Q.value = 1.6;
      const hammerGain = ctx.createGain();
      hammerGain.gain.setValueAtTime(0.055 * vel, startTime);
      hammerGain.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.016);

      hammer.connect(hammerFilter);
      hammerFilter.connect(hammerGain);
      hammerGain.connect(bus);
      hammer.start(startTime);
      hammer.stop(startTime + 0.022);
    }
  }

  /** Start a sustained interactive piano note (for on-screen clickable keyboard). */
  startSustainedNote(midi: number, velocity = 0.78): void {
    const key = Math.round(midi);
    this.stopSustainedNote(key);

    const ctx = this.ensureGraph();
    if (!ctx || !this.pianoGain) return;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }

    const now = ctx.currentTime;
    const vel = clamp(velocity, 0.05, 1);
    const freq = midiToHz(midi);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 0.8;
    filter.frequency.setValueAtTime(clamp(freq * (2.6 + vel * 5.0), 450, 7400), now);
    filter.frequency.exponentialRampToValueAtTime(clamp(freq * 1.9, 320, 2400), now + 0.45);

    const voiceGain = ctx.createGain();
    const peakGain = 0.24 * vel;
    voiceGain.gain.setValueAtTime(0.0001, now);
    voiceGain.gain.linearRampToValueAtTime(peakGain, now + 0.007);
    voiceGain.gain.exponentialRampToValueAtTime(peakGain * 0.45, now + 0.55);

    filter.connect(voiceGain);
    voiceGain.connect(this.pianoGain);

    const oscs: OscillatorNode[] = [];
    const specs: Array<{ type: OscillatorType; mult: number; gain: number; detune: number }> = [
      { type: 'triangle', mult: 1, gain: 0.6, detune: 0 },
      { type: 'sine', mult: 1, gain: 0.45, detune: 0 },
      { type: 'sine', mult: 2, gain: 0.22, detune: 0.9 },
      { type: 'sine', mult: 3, gain: 0.07, detune: 1.8 },
    ];

    for (const s of specs) {
      const osc = ctx.createOscillator();
      osc.type = s.type;
      osc.frequency.setValueAtTime(freq * s.mult, now);
      osc.detune.setValueAtTime(s.detune, now);
      const g = ctx.createGain();
      g.gain.value = s.gain;
      osc.connect(g);
      g.connect(filter);
      osc.start(now);
      oscs.push(osc);
    }

    const voice: SustainedVoice = {
      stop: (releaseSec = 0.16) => {
        const stopAt = ctx.currentTime;
        try {
          voiceGain.gain.cancelScheduledValues(stopAt);
          voiceGain.gain.setValueAtTime(Math.max(0.0001, voiceGain.gain.value), stopAt);
          voiceGain.gain.exponentialRampToValueAtTime(0.0001, stopAt + releaseSec);
          for (const osc of oscs) {
            osc.stop(stopAt + releaseSec + 0.02);
          }
        } catch {
          // ignore
        }
      },
    };

    this.sustainedNotes.set(key, voice);
  }

  /** Stop a sustained piano note started via startSustainedNote. */
  stopSustainedNote(midi: number): void {
    const key = Math.round(midi);
    const voice = this.sustainedNotes.get(key);
    if (voice) {
      voice.stop(0.16);
      this.sustainedNotes.delete(key);
    }
  }

  stopAllNotes(): void {
    for (const voice of this.sustainedNotes.values()) {
      voice.stop(0.08);
    }
    this.sustainedNotes.clear();
  }

  // ---------------------------------------------------------------------------
  // Soft Breathy Vocal Guide Voice
  // ---------------------------------------------------------------------------

  /**
   * Play a soft, breathy flute-like vocal guide tone with gentle delayed vibrato.
   */
  playGuideNote(
    midi: number,
    durationSec = 0.7,
    velocity = 0.75,
    when?: number
  ): void {
    if (this.mixer.guideVolume <= 0.001) return;
    const ctx = this.ensureGraph();
    if (!ctx || !this.guideGain) return;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }

    const startTime = Math.max(ctx.currentTime, when ?? ctx.currentTime);
    const dur = Math.max(0.06, durationSec);
    const vel = clamp(velocity, 0.05, 1);
    const freq = midiToHz(midi);

    const voiceGain = ctx.createGain();
    const peakGain = 0.19 * vel;
    const attack = Math.min(0.045, dur * 0.25);
    const release = Math.min(0.12, Math.max(0.045, dur * 0.2));
    const stopTime = startTime + dur + release;

    voiceGain.gain.setValueAtTime(0.0001, startTime);
    voiceGain.gain.linearRampToValueAtTime(peakGain, startTime + attack);
    voiceGain.gain.setValueAtTime(peakGain * 0.92, startTime + dur);
    voiceGain.gain.exponentialRampToValueAtTime(0.0001, stopTime);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(clamp(freq * 3.4, 900, 5200), startTime);

    filter.connect(voiceGain);
    voiceGain.connect(this.guideGain);

    const osc1 = ctx.createOscillator();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(freq, startTime);
    const g1 = ctx.createGain();
    g1.gain.value = 0.8;

    const osc2 = ctx.createOscillator();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(freq * 2, startTime);
    const g2 = ctx.createGain();
    g2.gain.value = 0.18;

    // Gentle delayed vocal vibrato LFO (5.2 Hz, ±11 cents)
    const vibOsc = ctx.createOscillator();
    vibOsc.type = 'sine';
    vibOsc.frequency.setValueAtTime(5.2, startTime);
    const vibDepth = ctx.createGain();
    vibDepth.gain.setValueAtTime(0, startTime);
    if (dur > 0.22) {
      vibDepth.gain.setValueAtTime(0, startTime + 0.15);
      vibDepth.gain.linearRampToValueAtTime(11, startTime + Math.min(dur, 0.4));
    }

    vibOsc.connect(vibDepth);
    vibDepth.connect(osc1.detune);
    vibDepth.connect(osc2.detune);

    osc1.connect(g1);
    osc2.connect(g2);
    g1.connect(filter);
    g2.connect(filter);

    osc1.start(startTime);
    osc2.start(startTime);
    vibOsc.start(startTime);

    osc1.stop(stopTime + 0.02);
    osc2.stop(stopTime + 0.02);
    vibOsc.stop(stopTime + 0.02);

    // Subtle breathy air onset
    if (this.noiseBuffer) {
      const breath = ctx.createBufferSource();
      breath.buffer = this.noiseBuffer;
      const breathFilter = ctx.createBiquadFilter();
      breathFilter.type = 'bandpass';
      breathFilter.frequency.setValueAtTime(clamp(freq * 2.2, 650, 3200), startTime);
      breathFilter.Q.value = 2.4;
      const breathGain = ctx.createGain();
      breathGain.gain.setValueAtTime(0.0001, startTime);
      breathGain.gain.linearRampToValueAtTime(0.022 * vel, startTime + 0.015);
      breathGain.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.065);

      breath.connect(breathFilter);
      breathFilter.connect(breathGain);
      breathGain.connect(this.guideGain);
      breath.start(startTime);
      breath.stop(startTime + 0.075);
    }
  }

  // ---------------------------------------------------------------------------
  // Root / Fifth Drone Pad
  // ---------------------------------------------------------------------------

  startDrone(rootMidi: number, volume = 0.28): void {
    const ctx = this.ensureGraph();
    if (!ctx || !this.compressor) return;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }

    if (this.drone) {
      this.setDronePitch(rootMidi);
      this.setDroneVolume(volume);
      return;
    }

    const now = ctx.currentTime;
    const rootHz = midiToHz(rootMidi);
    const fifthHz = midiToHz(rootMidi + 7);
    const subHz = rootMidi >= 48 ? rootHz * 0.5 : rootHz;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(clamp(rootHz * 3.2, 520, 1400), now);
    filter.Q.value = 0.6;

    const droneGain = ctx.createGain();
    droneGain.gain.setValueAtTime(0.0001, now);
    droneGain.gain.linearRampToValueAtTime(clamp(volume, 0, 1) * 0.24, now + 0.28);

    const rootOsc = ctx.createOscillator();
    rootOsc.type = 'triangle';
    rootOsc.frequency.setValueAtTime(rootHz, now);
    const rootG = ctx.createGain();
    rootG.gain.value = 0.55;

    const detuneOsc = ctx.createOscillator();
    detuneOsc.type = 'sine';
    detuneOsc.frequency.setValueAtTime(rootHz, now);
    detuneOsc.detune.setValueAtTime(3.5, now);
    const detuneG = ctx.createGain();
    detuneG.gain.value = 0.35;

    const fifthOsc = ctx.createOscillator();
    fifthOsc.type = 'sine';
    fifthOsc.frequency.setValueAtTime(fifthHz, now);
    const fifthG = ctx.createGain();
    fifthG.gain.value = 0.28;

    const subOsc = ctx.createOscillator();
    subOsc.type = 'sine';
    subOsc.frequency.setValueAtTime(subHz, now);
    const subG = ctx.createGain();
    subG.gain.value = 0.25;

    rootOsc.connect(rootG);
    detuneOsc.connect(detuneG);
    fifthOsc.connect(fifthG);
    subOsc.connect(subG);

    rootG.connect(filter);
    detuneG.connect(filter);
    fifthG.connect(filter);
    subG.connect(filter);

    filter.connect(droneGain);
    droneGain.connect(this.compressor);
    if (this.reverbSend) {
      droneGain.connect(this.reverbSend);
    }

    rootOsc.start(now);
    detuneOsc.start(now);
    fifthOsc.start(now);
    subOsc.start(now);

    this.drone = {
      rootOsc,
      fifthOsc,
      subOsc,
      detuneOsc,
      filter,
      gain: droneGain,
      rootMidi,
    };
  }

  setDronePitch(rootMidi: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.drone) return;
    const now = ctx.currentTime;
    const rootHz = midiToHz(rootMidi);
    const fifthHz = midiToHz(rootMidi + 7);
    const subHz = rootMidi >= 48 ? rootHz * 0.5 : rootHz;

    this.drone.rootOsc.frequency.setTargetAtTime(rootHz, now, 0.05);
    this.drone.detuneOsc.frequency.setTargetAtTime(rootHz, now, 0.05);
    this.drone.fifthOsc.frequency.setTargetAtTime(fifthHz, now, 0.05);
    this.drone.subOsc.frequency.setTargetAtTime(subHz, now, 0.05);
    this.drone.filter.frequency.setTargetAtTime(clamp(rootHz * 3.2, 520, 1400), now, 0.05);
    this.drone.rootMidi = rootMidi;
  }

  setDroneVolume(volume: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.drone) return;
    this.drone.gain.gain.setTargetAtTime(clamp(volume, 0, 1) * 0.24, ctx.currentTime, 0.04);
  }

  stopDrone(): void {
    const ctx = this.ctx;
    const active = this.drone;
    if (!ctx || !active) return;
    this.drone = null;

    const now = ctx.currentTime;
    try {
      active.gain.gain.cancelScheduledValues(now);
      active.gain.gain.setValueAtTime(Math.max(0.0001, active.gain.gain.value), now);
      active.gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
      const stopAt = now + 0.22;
      active.rootOsc.stop(stopAt);
      active.detuneOsc.stop(stopAt);
      active.fifthOsc.stop(stopAt);
      active.subOsc.stop(stopAt);
    } catch {
      // ignore
    }
  }

  isDroneActive(): boolean {
    return this.drone !== null;
  }

  // ---------------------------------------------------------------------------
  // Metronome Click
  // ---------------------------------------------------------------------------

  playMetronomeBeat(isDownbeat: boolean, when?: number): void {
    const ctx = this.ensureGraph();
    if (!ctx || !this.metronomeGain) return;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }

    const startTime = Math.max(ctx.currentTime, when ?? ctx.currentTime);
    const freq = isDownbeat ? 1320 : 920;
    const peak = isDownbeat ? 0.42 : 0.26;

    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, startTime);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.72, startTime + 0.022);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, startTime);
    g.gain.linearRampToValueAtTime(peak, startTime + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.032);

    osc.connect(g);
    g.connect(this.metronomeGain);
    osc.start(startTime);
    osc.stop(startTime + 0.04);
  }

  // ---------------------------------------------------------------------------
  // Lookahead NoteEvent[] Sequencer (Zero setInterval Drift)
  // ---------------------------------------------------------------------------

  scheduleSequence(config: SequenceConfig): void {
    this.stop();
    this.seqConfig = config;
    this.seqSpeed = clamp(config.speedMultiplier ?? 1, 0.5, 1.6);
    this.seqTranspose = config.transposeSemitones ?? 0;
    this.seqLoopRange = config.loopRangeMs ?? null;

    this.sortedMelody = [...config.melody].sort((a, b) => a.startMs - b.startMs);
    this.sortedAccompaniment = [...(config.accompaniment ?? [])].sort(
      (a, b) => a.startMs - b.startMs
    );

    let maxEnd = config.durationMs ?? 0;
    for (const n of this.sortedMelody) {
      if (n.startMs + n.durationMs > maxEnd) maxEnd = n.startMs + n.durationMs;
    }
    for (const n of this.sortedAccompaniment) {
      if (n.startMs + n.durationMs > maxEnd) maxEnd = n.startMs + n.durationMs;
    }
    this.seqDurationMs = maxEnd;
    this.pausedSongMs = 0;
    this.anchorSongMs = 0;
  }

  async play(): Promise<void> {
    if (!this.seqConfig) return;
    const ctx = this.ensureGraph();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      await ctx.resume().catch(() => {});
    }
    if (this.seqPlaying) return;

    const beatMs = 60000 / Math.max(20, this.seqConfig.bpm);
    const countInBeats = Math.max(0, Math.floor(this.seqConfig.countInBeats ?? 0));

    let startSongMs = this.pausedSongMs;
    if (startSongMs >= this.seqDurationMs && this.seqDurationMs > 0) {
      startSongMs = this.seqLoopRange ? this.seqLoopRange[0] : 0;
    }
    if (startSongMs === 0 && countInBeats > 0) {
      startSongMs = -countInBeats * beatMs;
    }

    this.anchorCtxTime = ctx.currentTime;
    this.anchorSongMs = startSongMs;
    this.lastScheduledSongMs = startSongMs - 0.001;
    this.lastScheduledBeatIndex = Math.floor(startSongMs / beatMs) - 1;
    this.seqPlaying = true;

    this.runLookaheadPass();
    this.schedulerTimer = setInterval(() => this.runLookaheadPass(), SCHEDULER_INTERVAL_MS);
    this.startTickLoop();
  }

  pause(): void {
    if (!this.seqPlaying) return;
    this.pausedSongMs = Math.max(0, this.getCurrentTimeMs());
    this.seqPlaying = false;
    this.clearSequencerTimers();
    this.emitTick();
  }

  stop(): void {
    this.seqPlaying = false;
    this.pausedSongMs = 0;
    this.anchorSongMs = 0;
    this.lastScheduledSongMs = -Infinity;
    this.lastScheduledBeatIndex = -Infinity;
    this.clearSequencerTimers();
    this.emitTick();
  }

  seek(timeMs: number): void {
    const clamped = clamp(timeMs, 0, Math.max(0, this.seqDurationMs));
    this.pausedSongMs = clamped;
    if (this.seqPlaying && this.ctx && this.seqConfig) {
      const beatMs = 60000 / Math.max(20, this.seqConfig.bpm);
      this.anchorCtxTime = this.ctx.currentTime;
      this.anchorSongMs = clamped;
      this.lastScheduledSongMs = clamped - 0.001;
      this.lastScheduledBeatIndex = Math.floor(clamped / beatMs) - 1;
    }
    this.emitTick();
  }

  setSpeed(speedMultiplier: number): void {
    const next = clamp(speedMultiplier, 0.5, 1.6);
    if (this.seqPlaying && this.ctx) {
      const curMs = this.getCurrentTimeMs();
      this.anchorCtxTime = this.ctx.currentTime;
      this.anchorSongMs = curMs;
    }
    this.seqSpeed = next;
  }

  setTranspose(transposeSemitones: number): void {
    this.seqTranspose = transposeSemitones;
  }

  setLoopRange(range: [number, number] | null): void {
    if (range && range[1] > range[0]) {
      this.seqLoopRange = [range[0], range[1]];
    } else {
      this.seqLoopRange = null;
    }
  }

  isPlaying(): boolean {
    return this.seqPlaying;
  }

  getDurationMs(): number {
    return this.seqDurationMs;
  }

  getCurrentTimeMs(): number {
    if (!this.seqPlaying || !this.ctx) {
      return this.pausedSongMs;
    }
    const elapsedCtxSec = this.ctx.currentTime - this.anchorCtxTime;
    const rawSongMs = this.anchorSongMs + elapsedCtxSec * 1000 * this.seqSpeed;
    if (this.seqLoopRange && rawSongMs >= this.seqLoopRange[1]) {
      const [loopStart, loopEnd] = this.seqLoopRange;
      const span = Math.max(1, loopEnd - loopStart);
      return loopStart + ((rawSongMs - loopStart) % span);
    }
    return rawSongMs;
  }

  dispose(): void {
    this.stop();
    this.stopDrone();
    this.stopAllNotes();
    if (this.ctx && this.ctx.state !== 'closed') {
      void this.ctx.close().catch(() => {});
    }
    this.ctx = null;
  }

  private clearSequencerTimers(): void {
    if (this.schedulerTimer !== null) {
      clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
    if (this.tickRafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.tickRafId);
      this.tickRafId = null;
    }
  }

  private songMsToCtxTime(songMs: number): number {
    return this.anchorCtxTime + (songMs - this.anchorSongMs) / (1000 * this.seqSpeed);
  }

  private runLookaheadPass(): void {
    if (!this.seqPlaying || !this.ctx || !this.seqConfig) return;

    const nowCtx = this.ctx.currentTime;
    const currentSongMs = this.anchorSongMs + (nowCtx - this.anchorCtxTime) * 1000 * this.seqSpeed;
    const horizonSongMs = currentSongMs + LOOKAHEAD_SEC * 1000 * this.seqSpeed;

    // Handle A-B loop wraparound seamlessly inside lookahead window
    if (this.seqLoopRange && currentSongMs >= this.seqLoopRange[1]) {
      const [loopStart, loopEnd] = this.seqLoopRange;
      const overshootMs = currentSongMs - loopEnd;
      this.anchorCtxTime = nowCtx;
      this.anchorSongMs = loopStart + overshootMs;
      this.lastScheduledSongMs = loopStart - 0.001;
      const beatMs = 60000 / Math.max(20, this.seqConfig.bpm);
      this.lastScheduledBeatIndex = Math.floor(loopStart / beatMs) - 1;
      this.scheduleWindow(loopStart - 0.001, loopStart + LOOKAHEAD_SEC * 1000 * this.seqSpeed);
      return;
    }

    const windowEnd = this.seqLoopRange
      ? Math.min(horizonSongMs, this.seqLoopRange[1])
      : horizonSongMs;

    this.scheduleWindow(this.lastScheduledSongMs, windowEnd);
    this.lastScheduledSongMs = windowEnd;

    // Check song completion when not looping
    if (!this.seqLoopRange && this.seqDurationMs > 0 && currentSongMs >= this.seqDurationMs + 80) {
      const onComplete = this.seqConfig.onComplete;
      this.pausedSongMs = this.seqDurationMs;
      this.seqPlaying = false;
      this.clearSequencerTimers();
      this.emitTick();
      if (onComplete) {
        onComplete();
      }
    }
  }

  private scheduleWindow(fromExclusiveMs: number, toInclusiveMs: number): void {
    if (!this.seqConfig || toInclusiveMs <= fromExclusiveMs) return;

    const beatMs = 60000 / Math.max(20, this.seqConfig.bpm);
    const countInBeats = Math.max(0, Math.floor(this.seqConfig.countInBeats ?? 0));

    // Schedule metronome beats (always audible during count-in, and during song if metronomeEnabled)
    const firstBeatIdx = Math.max(
      this.lastScheduledBeatIndex + 1,
      Math.ceil(fromExclusiveMs / beatMs)
    );
    const lastBeatIdx = Math.floor(toInclusiveMs / beatMs);

    for (let b = firstBeatIdx; b <= lastBeatIdx; b++) {
      const beatSongMs = b * beatMs;
      if (beatSongMs <= fromExclusiveMs || beatSongMs > toInclusiveMs) continue;
      const isCountInBeat = b < 0 && b >= -countInBeats;
      if (isCountInBeat || (b >= 0 && this.mixer.metronomeEnabled && beatSongMs <= this.seqDurationMs)) {
        const when = this.songMsToCtxTime(beatSongMs);
        const isDownbeat = isCountInBeat
          ? (b + countInBeats) % 4 === 0
          : b % 4 === 0;
        this.playMetronomeBeat(isDownbeat, when);
      }
      this.lastScheduledBeatIndex = b;
    }

    // Schedule melody notes (to piano and guide voice buses)
    for (const note of this.sortedMelody) {
      if (note.startMs <= fromExclusiveMs) continue;
      if (note.startMs > toInclusiveMs) break;
      const when = this.songMsToCtxTime(note.startMs);
      const durSec = Math.max(0.06, note.durationMs / (1000 * this.seqSpeed));
      const midi = note.midi + this.seqTranspose;
      const vel = note.velocity ?? 0.8;

      if (this.mixer.pianoVolume > 0.001) {
        this.playNote(midi, durSec, vel * 0.88, when, 'piano');
      }
      if (this.mixer.guideVolume > 0.001) {
        this.playGuideNote(midi, durSec * 0.96, vel, when);
      }
    }

    // Schedule accompaniment notes (to backing bus)
    if (this.mixer.backingVolume > 0.001) {
      for (const note of this.sortedAccompaniment) {
        if (note.startMs <= fromExclusiveMs) continue;
        if (note.startMs > toInclusiveMs) break;
        const when = this.songMsToCtxTime(note.startMs);
        const durSec = Math.max(0.08, note.durationMs / (1000 * this.seqSpeed));
        const midi = note.midi + this.seqTranspose;
        const vel = (note.velocity ?? 0.62) * (midi < 52 ? 0.88 : 0.72);
        this.playNote(midi, durSec, vel, when, 'backing');
      }
    }
  }

  private startTickLoop(): void {
    const loop = () => {
      if (!this.seqPlaying) return;
      this.emitTick();
      if (typeof requestAnimationFrame === 'function') {
        this.tickRafId = requestAnimationFrame(loop);
      }
    };
    if (typeof requestAnimationFrame === 'function') {
      this.tickRafId = requestAnimationFrame(loop);
    }
  }

  private emitTick(): void {
    if (!this.seqConfig?.onTick) return;
    const currentTimeMs = this.getCurrentTimeMs();
    const beatMs = 60000 / Math.max(20, this.seqConfig.bpm);
    const countInBeats = Math.max(0, Math.floor(this.seqConfig.countInBeats ?? 0));
    const isCountIn = currentTimeMs < 0;
    const countInBeat = isCountIn
      ? clamp(Math.floor((currentTimeMs + countInBeats * beatMs) / beatMs) + 1, 1, Math.max(1, countInBeats))
      : 0;

    const activeMelodyNotes: NoteEvent[] = [];
    if (!isCountIn) {
      for (const n of this.sortedMelody) {
        if (n.startMs > currentTimeMs) break;
        if (currentTimeMs >= n.startMs && currentTimeMs <= n.startMs + n.durationMs) {
          activeMelodyNotes.push({
            ...n,
            midi: n.midi + this.seqTranspose,
          });
        }
      }
    }

    this.seqConfig.onTick({
      currentTimeMs,
      durationMs: this.seqDurationMs,
      isPlaying: this.seqPlaying,
      isCountIn,
      countInBeat,
      activeMelodyNotes,
    });
  }
}
