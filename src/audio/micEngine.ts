/**
 * Cantio — Microphone Capture Engine & Integrated Simulated Voice Engine.
 *
 * Features:
 * - Hardware microphone input with Raw Singing Mode vs Speaker Mode constraints
 * - Device enumeration + hot-plug 'devicechange' subscriptions
 * - AudioWorklet ('./worklets/pitch-processor.js') with automatic AnalyserNode + rAF fallback
 * - Optional Headphone Vocal Monitor (subtle procedural studio room reverb + dry gain,
 *   strictly OFF unless headphoneMonitor === true)
 * - Integrated SimulatedVoiceEngine generating harmonic vocal-formant waveforms routed
 *   through the exact same detectPitch + PitchSmoother DSP pipeline, plus a synthetic
 *   MediaStreamDestination so RecorderEngine can record simulated takes.
 */

import {
  DEFAULT_AUDIO_SETTINGS,
  type AudioSettings,
  type MicDevice,
  type MicLevelState,
  type PitchSample,
  type SimulatedVoiceConfig,
} from '../types/models';
import {
  DEFAULT_YIN_WINDOW,
  PitchSmoother,
  computeRms,
  detectPitch,
  midiToHz,
  rmsToDbfs,
} from './pitchDetector';

export const DEFAULT_SIMULATED_VOICE_CONFIG: SimulatedVoiceConfig = {
  enabled: false,
  targetMidi: null,
  accuracyCents: 4,
  vibratoEnabled: false,
  vibratoRateHz: 5.5,
  vibratoDepthCents: 32,
  volume: 0.35,
  driftCents: 0,
};

const WORKLET_URL = './worklets/pitch-processor.js';
const loadedWorkletContexts = new WeakSet<AudioContext>();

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

/**
 * Create a subtle procedural stereo studio room impulse response (~0.75 s)
 * for low-latency headphone vocal monitoring.
 */
function createMonitorImpulseBuffer(ctx: AudioContext, durationSec = 0.75): AudioBuffer {
  const sampleRate = ctx.sampleRate;
  const length = Math.max(1, Math.floor(sampleRate * durationSec));
  const buffer = ctx.createBuffer(2, length, sampleRate);

  // Deterministic pseudo-random generator for smooth acoustic tail
  let seed = 0x51a7c3;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };

  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    let lp = 0;
    const damp = 0.72;
    for (let i = 0; i < length; i++) {
      const t = i / sampleRate;
      const env = Math.exp(-t * 6.5);
      const raw = nextRand() * env;
      lp = lp * damp + raw * (1 - damp);
      data[i] = lp * 0.45;
    }
    // Add subtle early studio reflections
    const earlyTapMs = ch === 0 ? [11, 21, 34] : [13, 25, 39];
    const earlyGains = [0.35, 0.22, 0.14];
    for (let k = 0; k < earlyTapMs.length; k++) {
      const idx = Math.floor((earlyTapMs[k] / 1000) * sampleRate);
      if (idx < length) {
        data[idx] += earlyGains[k];
      }
    }
  }

  return buffer;
}

/**
 * Synthesizes realistic harmonic vocal-formant waveforms (fundamental + 2nd/3rd/4th
 * harmonics, optional vibrato modulation, intentional cents offset/drift) and emits
 * PCM frames for the real detectPitch + PitchSmoother pipeline.
 *
 * Also exposes a synthetic Web Audio MediaStream so RecorderEngine can record takes
 * without a physical microphone.
 */
export class SimulatedVoiceEngine {
  private config: SimulatedVoiceConfig;
  private sampleRate: number;
  private phase = 0;
  private simTimeSec = 0;
  private ringBuffer: Float32Array;
  private ringWriteIndex = 0;
  private ringFilled = false;

  private running = false;
  private timerId: ReturnType<typeof setInterval> | null = null;
  private startPerfMs = 0;
  private lastTickPerfMs = 0;

  // Optional Web Audio synthetic MediaStream graph for RecorderEngine
  private streamCtx: AudioContext | null = null;
  private mediaStreamDest: MediaStreamAudioDestinationNode | null = null;
  private oscNodes: OscillatorNode[] = [];
  private oscGains: GainNode[] = [];
  private masterGain: GainNode | null = null;
  private vibratoOsc: OscillatorNode | null = null;
  private vibratoGain: GainNode | null = null;

  constructor(
    initialConfig: Partial<SimulatedVoiceConfig> = {},
    sampleRate = 48000
  ) {
    this.config = { ...DEFAULT_SIMULATED_VOICE_CONFIG, ...initialConfig };
    this.sampleRate = sampleRate;
    this.ringBuffer = new Float32Array(DEFAULT_YIN_WINDOW);
  }

  getConfig(): SimulatedVoiceConfig {
    return { ...this.config };
  }

  setConfig(partial: Partial<SimulatedVoiceConfig>): void {
    this.config = { ...this.config, ...partial };
    this.updateWebAudioSynth();
  }

  setTarget(midi: number | null): void {
    this.config.targetMidi = midi;
    this.updateWebAudioSynth();
  }

  isRunning(): boolean {
    return this.running;
  }

  getMediaStream(): MediaStream | null {
    return this.mediaStreamDest ? this.mediaStreamDest.stream : null;
  }

  resetPhase(): void {
    this.phase = 0;
    this.simTimeSec = 0;
    this.ringBuffer.fill(0);
    this.ringWriteIndex = 0;
    this.ringFilled = false;
  }

  /**
   * Pure deterministic synthesis of a single vocal-formant Float32Array frame.
   * Advances continuous oscillator phase so back-to-back calls remain glitch-free.
   */
  generateFrame(
    windowSize = DEFAULT_YIN_WINDOW,
    sampleRate = this.sampleRate,
    startTimeSec?: number
  ): Float32Array {
    const out = new Float32Array(windowSize);
    const {
      targetMidi,
      accuracyCents,
      vibratoEnabled,
      vibratoRateHz = 5.5,
      vibratoDepthCents = 32,
      volume = 0.35,
      driftCents = 0,
    } = this.config;

    const dt = 1 / sampleRate;
    let t = startTimeSec ?? this.simTimeSec;

    if (targetMidi === null || !Number.isFinite(targetMidi)) {
      this.simTimeSec = t + windowSize * dt;
      return out;
    }

    const baseMidi = targetMidi + (accuracyCents + driftCents) / 100;
    const amp = clamp(volume, 0, 1) / 1.97; // Normalized across harmonic weights (1 + 0.55 + 0.28 + 0.14)
    const twoPi = 2 * Math.PI;
    let phase = this.phase;

    for (let i = 0; i < windowSize; i++) {
      const vibCents = vibratoEnabled
        ? vibratoDepthCents * Math.sin(twoPi * vibratoRateHz * t)
        : 0;
      const instHz = midiToHz(baseMidi + vibCents / 100);
      phase += (twoPi * instHz) / sampleRate;
      if (phase > twoPi) {
        phase -= twoPi * Math.floor(phase / twoPi);
      }

      // Vocal formant harmonic profile (rich fundamental + 2nd/3rd/4th harmonics)
      out[i] =
        amp *
        (1.0 * Math.sin(phase) +
          0.55 * Math.sin(2 * phase + 0.14) +
          0.28 * Math.sin(3 * phase + 0.29) +
          0.14 * Math.sin(4 * phase + 0.43));

      t += dt;
    }

    this.phase = phase;
    this.simTimeSec = t;
    return out;
  }

  /**
   * Advance the internal ring buffer by `hopSize` new synthesized samples and
   * return a chronological `windowSize` Float32Array frame (identical cadence to AudioWorklet).
   */
  generateHopFrame(
    windowSize = DEFAULT_YIN_WINDOW,
    hopSize = 512,
    sampleRate = this.sampleRate
  ): Float32Array {
    if (this.ringBuffer.length !== windowSize) {
      this.ringBuffer = new Float32Array(windowSize);
      this.ringWriteIndex = 0;
      this.ringFilled = false;
    }

    // Pre-fill ring buffer on very first frame so detection starts immediately
    if (!this.ringFilled) {
      const initial = this.generateFrame(windowSize, sampleRate);
      this.ringBuffer.set(initial);
      this.ringWriteIndex = 0;
      this.ringFilled = true;
      return initial;
    }

    const hopSamples = this.generateFrame(hopSize, sampleRate);
    for (let i = 0; i < hopSamples.length; i++) {
      this.ringBuffer[this.ringWriteIndex] = hopSamples[i];
      this.ringWriteIndex = (this.ringWriteIndex + 1) % windowSize;
    }

    const ordered = new Float32Array(windowSize);
    const tailLen = windowSize - this.ringWriteIndex;
    ordered.set(this.ringBuffer.subarray(this.ringWriteIndex), 0);
    if (this.ringWriteIndex > 0) {
      ordered.set(this.ringBuffer.subarray(0, this.ringWriteIndex), tailLen);
    }
    return ordered;
  }

  /**
   * Start streaming simulated vocal PCM frames at ~50 fps (20 ms hops)
   * and initialize synthetic MediaStreamDestination when Web Audio is available.
   */
  start(
    onFrame: (frame: Float32Array, sampleRate: number, timeMs: number) => void,
    audioContext?: AudioContext | null
  ): void {
    this.stop();
    this.running = true;
    this.resetPhase();
    this.sampleRate = audioContext?.sampleRate || 48000;
    this.startPerfMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    this.lastTickPerfMs = this.startPerfMs;

    this.setupWebAudioSynth(audioContext ?? null);

    // Emit an immediate initial frame so UI & tests see live pitch without waiting
    const initialFrame = this.generateHopFrame(DEFAULT_YIN_WINDOW, 512, this.sampleRate);
    onFrame(initialFrame, this.sampleRate, 0);

    this.timerId = setInterval(() => {
      if (!this.running) return;
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const dtMs = clamp(now - this.lastTickPerfMs, 8, 50);
      this.lastTickPerfMs = now;
      const elapsedMs = now - this.startPerfMs;
      const hopSamples = clamp(Math.round((dtMs / 1000) * this.sampleRate), 256, DEFAULT_YIN_WINDOW);
      const frame = this.generateHopFrame(DEFAULT_YIN_WINDOW, hopSamples, this.sampleRate);
      onFrame(frame, this.sampleRate, elapsedMs);
    }, 20);
  }

  stop(): void {
    this.running = false;
    if (this.timerId !== null) {
      clearInterval(this.timerId);
      this.timerId = null;
    }
    this.teardownWebAudioSynth();
  }

  private setupWebAudioSynth(ctx: AudioContext | null): void {
    this.teardownWebAudioSynth();
    if (!ctx || typeof ctx.createMediaStreamDestination !== 'function') {
      return;
    }

    try {
      this.streamCtx = ctx;
      const dest = ctx.createMediaStreamDestination();
      const master = ctx.createGain();
      master.gain.value = 0;
      master.connect(dest);

      const harmonicMultipliers = [1, 2, 3, 4];
      const harmonicAmps = [0.5, 0.27, 0.14, 0.07];

      const vibOsc = ctx.createOscillator();
      vibOsc.type = 'sine';
      vibOsc.frequency.value = this.config.vibratoRateHz ?? 5.5;
      const vibGain = ctx.createGain();
      vibGain.gain.value = 0;
      vibOsc.connect(vibGain);
      vibOsc.start();

      const oscs: OscillatorNode[] = [];
      const gains: GainNode[] = [];

      for (let i = 0; i < harmonicMultipliers.length; i++) {
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.value = 261.63 * harmonicMultipliers[i];
        const g = ctx.createGain();
        g.gain.value = harmonicAmps[i];
        vibGain.connect(osc.detune);
        osc.connect(g);
        g.connect(master);
        osc.start();
        oscs.push(osc);
        gains.push(g);
      }

      this.mediaStreamDest = dest;
      this.masterGain = master;
      this.oscNodes = oscs;
      this.oscGains = gains;
      this.vibratoOsc = vibOsc;
      this.vibratoGain = vibGain;

      this.updateWebAudioSynth();
    } catch {
      this.teardownWebAudioSynth();
    }
  }

  private updateWebAudioSynth(): void {
    const ctx = this.streamCtx;
    if (!ctx || !this.masterGain || this.oscNodes.length === 0) return;

    const now = ctx.currentTime;
    const {
      targetMidi,
      accuracyCents,
      driftCents = 0,
      vibratoEnabled,
      vibratoRateHz = 5.5,
      vibratoDepthCents = 32,
      volume = 0.35,
    } = this.config;

    if (targetMidi === null || !Number.isFinite(targetMidi)) {
      this.masterGain.gain.setTargetAtTime(0, now, 0.015);
      return;
    }

    const baseHz = midiToHz(targetMidi + (accuracyCents + driftCents) / 100);
    const multipliers = [1, 2, 3, 4];
    for (let i = 0; i < this.oscNodes.length; i++) {
      this.oscNodes[i].frequency.setTargetAtTime(baseHz * multipliers[i], now, 0.012);
    }

    if (this.vibratoOsc && this.vibratoGain) {
      this.vibratoOsc.frequency.setTargetAtTime(vibratoRateHz, now, 0.02);
      this.vibratoGain.gain.setTargetAtTime(vibratoEnabled ? vibratoDepthCents : 0, now, 0.02);
    }

    this.masterGain.gain.setTargetAtTime(clamp(volume, 0, 1), now, 0.015);
  }

  private teardownWebAudioSynth(): void {
    for (const osc of this.oscNodes) {
      try {
        osc.stop();
        osc.disconnect();
      } catch {
        // ignore already stopped
      }
    }
    for (const g of this.oscGains) {
      try {
        g.disconnect();
      } catch {
        // ignore
      }
    }
    if (this.vibratoOsc) {
      try {
        this.vibratoOsc.stop();
        this.vibratoOsc.disconnect();
      } catch {
        // ignore
      }
    }
    if (this.vibratoGain) {
      try {
        this.vibratoGain.disconnect();
      } catch {
        // ignore
      }
    }
    if (this.masterGain) {
      try {
        this.masterGain.disconnect();
      } catch {
        // ignore
      }
    }
    this.oscNodes = [];
    this.oscGains = [];
    this.vibratoOsc = null;
    this.vibratoGain = null;
    this.masterGain = null;
    this.mediaStreamDest = null;
    this.streamCtx = null;
  }
}

export type PitchListener = (sample: PitchSample) => void;
export type LevelListener = (level: MicLevelState) => void;
export type DeviceListListener = (devices: MicDevice[]) => void;

/**
 * Primary audio capture controller for Cantio.
 * Manages hardware microphone capture, Raw vs Speaker constraints, AudioWorklet /
 * AnalyserNode fallback, Headphone Vocal Monitor, and integrated SimulatedVoiceEngine.
 */
export class MicEngine {
  private settings: AudioSettings = { ...DEFAULT_AUDIO_SETTINGS };
  private smoother = new PitchSmoother();
  private simulatedEngine = new SimulatedVoiceEngine();

  private audioContext: AudioContext | null = null;
  private mediaStream: MediaStream | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private silentSinkGain: GainNode | null = null;

  // Analyser fallback state
  private analyserNode: AnalyserNode | null = null;
  private analyserBuffer: Float32Array<ArrayBuffer> | null = null;
  private analyserRafId: number | null = null;

  // Optional Headphone Vocal Monitor graph (strictly OFF unless headphoneMonitor === true)
  private monitorDryGain: GainNode | null = null;
  private monitorWetGain: GainNode | null = null;
  private monitorConvolver: ConvolverNode | null = null;
  private monitorMasterGain: GainNode | null = null;
  private monitorConnected = false;

  private running = false;
  private startPerfMs = 0;
  private peakDbfs = -120;
  private lastPitch: PitchSample | null = null;
  private lastLevel: MicLevelState = {
    rms: 0,
    dbfs: -120,
    peakDbfs: -120,
    clipping: false,
    aboveGate: false,
  };

  private pitchListeners = new Set<PitchListener>();
  private levelListeners = new Set<LevelListener>();
  private deviceListeners = new Set<DeviceListListener>();
  private deviceChangeBound = false;

  private readonly handleDeviceChange = () => {
    void this.listInputDevices().then((devices) => {
      for (const cb of this.deviceListeners) {
        cb(devices);
      }
    });
  };

  /** Enumerate audio input devices cleanly across Electron, Chrome, and jsdom. */
  async listInputDevices(): Promise<MicDevice[]> {
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.enumerateDevices !== 'function'
    ) {
      return [];
    }

    try {
      const raw = await navigator.mediaDevices.enumerateDevices();
      const audioInputs = raw.filter((d) => d.kind === 'audioinput');
      return audioInputs.map((d, idx) => ({
        deviceId: d.deviceId,
        label: d.label?.trim() || (d.deviceId === 'default' ? 'System Default Microphone' : `Microphone ${idx + 1}`),
        groupId: d.groupId || undefined,
        isDefault: d.deviceId === 'default' || idx === 0,
      }));
    } catch {
      return [];
    }
  }

  /** Subscribe to microphone hot-plug / device list updates. */
  onDevicesChange(cb: DeviceListListener): () => void {
    this.deviceListeners.add(cb);
    if (
      !this.deviceChangeBound &&
      typeof navigator !== 'undefined' &&
      navigator.mediaDevices &&
      typeof navigator.mediaDevices.addEventListener === 'function'
    ) {
      navigator.mediaDevices.addEventListener('devicechange', this.handleDeviceChange);
      this.deviceChangeBound = true;
    }

    return () => {
      this.deviceListeners.delete(cb);
      if (
        this.deviceListeners.size === 0 &&
        this.deviceChangeBound &&
        typeof navigator !== 'undefined' &&
        navigator.mediaDevices &&
        typeof navigator.mediaDevices.removeEventListener === 'function'
      ) {
        navigator.mediaDevices.removeEventListener('devicechange', this.handleDeviceChange);
        this.deviceChangeBound = false;
      }
    };
  }

  onPitch(cb: PitchListener): () => void {
    this.pitchListeners.add(cb);
    return () => {
      this.pitchListeners.delete(cb);
    };
  }

  onLevel(cb: LevelListener): () => void {
    this.levelListeners.add(cb);
    return () => {
      this.levelListeners.delete(cb);
    };
  }

  isRunning(): boolean {
    return this.running;
  }

  getSettings(): AudioSettings {
    return { ...this.settings };
  }

  getLastPitch(): PitchSample | null {
    return this.lastPitch;
  }

  getLastLevel(): MicLevelState {
    return { ...this.lastLevel };
  }

  getAudioContext(): AudioContext | null {
    return this.audioContext;
  }

  /** Returns active hardware MediaStream, or synthetic MediaStream in simulated voice mode. */
  getMediaStream(): MediaStream | null {
    if (this.settings.simulatedVoiceMode) {
      return this.simulatedEngine.getMediaStream();
    }
    return this.mediaStream;
  }

  resetSmoother(): void {
    this.smoother.reset();
  }

  /** Drive the simulated voice pitch target directly (MIDI note or null for silence). */
  setSimulatedTarget(midi: number | null): void {
    this.simulatedEngine.setTarget(midi);
  }

  /** Update simulated voice synthesis settings (targetMidi, accuracyCents, vibrato, etc.). */
  setSimulatedConfig(partial: Partial<SimulatedVoiceConfig>): void {
    this.simulatedEngine.setConfig(partial);
    if (partial.accuracyCents !== undefined) {
      this.settings.simulatedAccuracyCents = partial.accuracyCents;
    }
    if (partial.vibratoEnabled !== undefined) {
      this.settings.simulatedVibrato = partial.vibratoEnabled;
    }
    if (partial.enabled !== undefined) {
      this.settings.simulatedVoiceMode = partial.enabled;
    }
  }

  getSimulatedConfig(): SimulatedVoiceConfig {
    return this.simulatedEngine.getConfig();
  }

  getSimulatedEngine(): SimulatedVoiceEngine {
    return this.simulatedEngine;
  }

  /**
   * Start real-time pitch tracking using either SimulatedVoiceEngine or hardware mic.
   */
  async start(settings?: Partial<AudioSettings>): Promise<void> {
    if (settings) {
      this.settings = { ...this.settings, ...settings };
    }

    this.stop();
    this.smoother.reset();
    this.peakDbfs = -120;
    this.startPerfMs = typeof performance !== 'undefined' ? performance.now() : Date.now();

    // Sync AudioSettings fields into SimulatedVoiceEngine config
    this.simulatedEngine.setConfig({
      enabled: this.settings.simulatedVoiceMode,
      accuracyCents: this.settings.simulatedAccuracyCents,
      vibratoEnabled: this.settings.simulatedVibrato,
    });

    if (this.settings.simulatedVoiceMode) {
      this.startSimulatedMode();
      return;
    }

    await this.startHardwareMicMode();
  }

  /**
   * Update audio settings live; seamlessly restarts hardware/simulated pipeline
   * if input source or audio constraints changed.
   */
  async updateSettings(partial: Partial<AudioSettings>): Promise<void> {
    const prev = { ...this.settings };
    this.settings = { ...this.settings, ...partial };

    this.simulatedEngine.setConfig({
      enabled: this.settings.simulatedVoiceMode,
      accuracyCents: this.settings.simulatedAccuracyCents,
      vibratoEnabled: this.settings.simulatedVibrato,
    });

    const structuralChange =
      prev.simulatedVoiceMode !== this.settings.simulatedVoiceMode ||
      (!this.settings.simulatedVoiceMode &&
        (prev.deviceId !== this.settings.deviceId ||
          prev.rawVoiceMode !== this.settings.rawVoiceMode ||
          prev.speakerEchoCancel !== this.settings.speakerEchoCancel));

    if (this.running && structuralChange) {
      await this.start(this.settings);
      return;
    }

    if (this.running && !this.settings.simulatedVoiceMode) {
      this.syncHeadphoneMonitor();
    }
  }

  /** Stop all capture, monitor routing, timers, and microphone tracks cleanly. */
  stop(): void {
    this.running = false;
    this.simulatedEngine.stop();

    if (this.analyserRafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.analyserRafId);
      this.analyserRafId = null;
    }

    if (this.workletNode) {
      try {
        this.workletNode.port.postMessage({ type: 'stop' });
        this.workletNode.port.onmessage = null;
        this.workletNode.disconnect();
      } catch {
        // ignore
      }
      this.workletNode = null;
    }

    if (this.analyserNode) {
      try {
        this.analyserNode.disconnect();
      } catch {
        // ignore
      }
      this.analyserNode = null;
      this.analyserBuffer = null;
    }

    if (this.silentSinkGain) {
      try {
        this.silentSinkGain.disconnect();
      } catch {
        // ignore
      }
      this.silentSinkGain = null;
    }

    this.teardownHeadphoneMonitor();

    if (this.sourceNode) {
      try {
        this.sourceNode.disconnect();
      } catch {
        // ignore
      }
      this.sourceNode = null;
    }

    if (this.mediaStream) {
      for (const track of this.mediaStream.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
      this.mediaStream = null;
    }

    this.lastLevel = {
      rms: 0,
      dbfs: -120,
      peakDbfs: -120,
      clipping: false,
      aboveGate: false,
    };
  }

  private ensureAudioContext(): AudioContext | null {
    if (!this.audioContext || this.audioContext.state === 'closed') {
      this.audioContext = createAudioContextSafe();
    }
    if (this.audioContext && this.audioContext.state === 'suspended') {
      void this.audioContext.resume().catch(() => {});
    }
    return this.audioContext;
  }

  private startSimulatedMode(): void {
    const ctx = this.ensureAudioContext();
    this.running = true;
    this.simulatedEngine.start((frame, sampleRate, timeMs) => {
      if (!this.running) return;
      this.processFrame(frame, sampleRate, timeMs);
    }, ctx);
  }

  private async startHardwareMicMode(): Promise<void> {
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      throw new Error('Microphone capture is unavailable in this environment.');
    }

    const echoCancellation = this.settings.speakerEchoCancel
      ? true
      : !this.settings.rawVoiceMode;
    const noiseSuppression = !this.settings.rawVoiceMode && !this.settings.speakerEchoCancel;
    const autoGainControl = !this.settings.rawVoiceMode && !this.settings.speakerEchoCancel;

    const audioConstraints: MediaTrackConstraints = {
      echoCancellation,
      noiseSuppression,
      autoGainControl,
      channelCount: 1,
    };

    if (this.settings.deviceId && this.settings.deviceId !== 'default') {
      audioConstraints.deviceId = { ideal: this.settings.deviceId };
    }

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: audioConstraints,
      video: false,
    });

    const ctx = this.ensureAudioContext();
    if (!ctx) {
      for (const track of stream.getTracks()) track.stop();
      throw new Error('Web Audio AudioContext is not supported.');
    }

    if (ctx.state === 'suspended') {
      await ctx.resume().catch(() => {});
    }

    this.mediaStream = stream;
    this.sourceNode = ctx.createMediaStreamSource(stream);
    this.running = true;

    this.setupHeadphoneMonitor(ctx, this.sourceNode);

    // Attempt AudioWorklet first; fall back seamlessly to AnalyserNode + rAF
    const workletReady = await this.tryAttachWorklet(ctx, this.sourceNode);
    if (!workletReady) {
      this.attachAnalyserFallback(ctx, this.sourceNode);
    }
  }

  private async tryAttachWorklet(
    ctx: AudioContext,
    source: MediaStreamAudioSourceNode
  ): Promise<boolean> {
    if (!ctx.audioWorklet || typeof AudioWorkletNode === 'undefined') {
      return false;
    }

    try {
      if (!loadedWorkletContexts.has(ctx)) {
        await ctx.audioWorklet.addModule(WORKLET_URL);
        loadedWorkletContexts.add(ctx);
      }
      if (!this.running) return false;

      const node = new AudioWorkletNode(ctx, 'cantio-pitch-processor', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        channelCount: 1,
        processorOptions: {
          windowSize: DEFAULT_YIN_WINDOW,
          hopSize: 512,
        },
      });

      // Silent sink keeps Chromium's audio graph pulling frames without outputting raw mic audio
      const silentSink = ctx.createGain();
      silentSink.gain.value = 0;

      node.port.onmessage = (event: MessageEvent) => {
        if (!this.running) return;
        const data = event.data as {
          type?: string;
          frame?: Float32Array;
          rms?: number;
          peak?: number;
          sampleRate?: number;
        };
        if (data?.type === 'frame' && data.frame) {
          const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
          const timeMs = now - this.startPerfMs;
          this.processFrame(data.frame, data.sampleRate || ctx.sampleRate, timeMs, data.peak);
        }
      };

      source.connect(node);
      node.connect(silentSink);
      silentSink.connect(ctx.destination);

      this.workletNode = node;
      this.silentSinkGain = silentSink;
      return true;
    } catch {
      return false;
    }
  }

  private attachAnalyserFallback(
    ctx: AudioContext,
    source: MediaStreamAudioSourceNode
  ): void {
    const analyser = ctx.createAnalyser();
    analyser.fftSize = DEFAULT_YIN_WINDOW;
    analyser.smoothingTimeConstant = 0;
    source.connect(analyser);

    const buffer = new Float32Array(analyser.fftSize);
    this.analyserNode = analyser;
    this.analyserBuffer = buffer;

    const tick = () => {
      if (!this.running || !this.analyserNode || !this.analyserBuffer) return;
      this.analyserNode.getFloatTimeDomainData(this.analyserBuffer);
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const timeMs = now - this.startPerfMs;
      this.processFrame(this.analyserBuffer, ctx.sampleRate, timeMs);

      if (typeof requestAnimationFrame === 'function') {
        this.analyserRafId = requestAnimationFrame(tick);
      }
    };

    if (typeof requestAnimationFrame === 'function') {
      this.analyserRafId = requestAnimationFrame(tick);
    }
  }

  private setupHeadphoneMonitor(
    ctx: AudioContext,
    source: MediaStreamAudioSourceNode
  ): void {
    this.teardownHeadphoneMonitor();

    const dryGain = ctx.createGain();
    dryGain.gain.value = 0.82;

    const wetGain = ctx.createGain();
    wetGain.gain.value = 0.24;

    const convolver = ctx.createConvolver();
    convolver.buffer = createMonitorImpulseBuffer(ctx, 0.72);

    const masterGain = ctx.createGain();
    masterGain.gain.value = 0;

    source.connect(dryGain);
    source.connect(convolver);
    convolver.connect(wetGain);
    dryGain.connect(masterGain);
    wetGain.connect(masterGain);

    this.monitorDryGain = dryGain;
    this.monitorWetGain = wetGain;
    this.monitorConvolver = convolver;
    this.monitorMasterGain = masterGain;
    this.monitorConnected = false;

    this.syncHeadphoneMonitor();
  }

  /** Strictly enforces that Headphone Vocal Monitor is OFF unless headphoneMonitor === true. */
  private syncHeadphoneMonitor(): void {
    const ctx = this.audioContext;
    const master = this.monitorMasterGain;
    if (!ctx || !master) return;

    const enabled = Boolean(this.settings.headphoneMonitor);
    const volume = clamp(this.settings.monitorVolume, 0, 1);

    if (enabled && volume > 0.001) {
      if (!this.monitorConnected) {
        master.connect(ctx.destination);
        this.monitorConnected = true;
      }
      master.gain.setTargetAtTime(volume * 0.85, ctx.currentTime, 0.015);
    } else {
      master.gain.setTargetAtTime(0, ctx.currentTime, 0.01);
      if (this.monitorConnected) {
        try {
          master.disconnect(ctx.destination);
        } catch {
          // ignore
        }
        this.monitorConnected = false;
      }
    }
  }

  private teardownHeadphoneMonitor(): void {
    for (const node of [
      this.monitorDryGain,
      this.monitorWetGain,
      this.monitorConvolver,
      this.monitorMasterGain,
    ]) {
      if (node) {
        try {
          node.disconnect();
        } catch {
          // ignore
        }
      }
    }
    this.monitorDryGain = null;
    this.monitorWetGain = null;
    this.monitorConvolver = null;
    this.monitorMasterGain = null;
    this.monitorConnected = false;
  }

  private processFrame(
    frame: Float32Array,
    sampleRate: number,
    timeMs: number,
    precomputedPeak?: number
  ): void {
    const rms = computeRms(frame);
    const dbfs = rmsToDbfs(rms);

    let peak = precomputedPeak ?? 0;
    if (precomputedPeak === undefined) {
      for (let i = 0; i < frame.length; i++) {
        const a = frame[i] < 0 ? -frame[i] : frame[i];
        if (a > peak) peak = a;
      }
    }

    // Smooth peak-hold decay (~0.9 dB per frame)
    this.peakDbfs = Math.max(dbfs, this.peakDbfs - 0.9);
    if (this.peakDbfs < -120) this.peakDbfs = -120;

    const level: MicLevelState = {
      rms,
      dbfs,
      peakDbfs: this.peakDbfs,
      clipping: peak >= 0.98 || dbfs >= -0.5,
      aboveGate: dbfs >= this.settings.noiseGateDb,
    };
    this.lastLevel = level;

    for (const cb of this.levelListeners) {
      cb(level);
    }

    const rawPitch = detectPitch(frame, sampleRate, {
      noiseGateDb: this.settings.noiseGateDb,
      timeMs,
    });
    const smoothed = this.smoother.process(rawPitch);
    this.lastPitch = smoothed;

    for (const cb of this.pitchListeners) {
      cb(smoothed);
    }
  }
}
