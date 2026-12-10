/**
 * Cantio — Real-Time Audio & Pitch DSP Engine barrel exports and shared singletons.
 */

export {
  DEFAULT_MAX_HZ,
  DEFAULT_MIN_HZ,
  DEFAULT_NOISE_GATE_DB,
  DEFAULT_YIN_THRESHOLD,
  DEFAULT_YIN_WINDOW,
  PitchSmoother,
  computeRms,
  dbfsToRms,
  detectPitch,
  hzToMidi,
  midiToHz,
  rmsToDbfs,
} from './pitchDetector';
export type { PitchDetectorOptions, PitchSmootherOptions } from './pitchDetector';

export {
  DEFAULT_SIMULATED_VOICE_CONFIG,
  MicEngine,
  SimulatedVoiceEngine,
} from './micEngine';
export type { DeviceListListener, LevelListener, PitchListener } from './micEngine';

export { SynthEngine } from './synthEngine';
export type {
  SequenceConfig,
  SequencerTickInfo,
  SynthMixerSettings,
} from './synthEngine';

export {
  BackingTrackEngine,
  extractReferencePitchContour,
} from './backingTrackEngine';
export type {
  BackingTrackTickListener,
  ExtractContourOptions,
  LoadedBackingTrack,
} from './backingTrackEngine';

export {
  RecorderEngine,
  SyncedTakePlayer,
  selectSupportedRecorderMimeType,
} from './recorderEngine';
export type {
  RecordedTakeResult,
  RecorderStartOptions,
  SyncedTakeLoadOptions,
  SyncedTimeListener,
  SynthBackingSpec,
} from './recorderEngine';

import { BackingTrackEngine } from './backingTrackEngine';
import { MicEngine } from './micEngine';
import { SynthEngine } from './synthEngine';

let micEngineSingleton: MicEngine | null = null;
let synthEngineSingleton: SynthEngine | null = null;
let backingTrackEngineSingleton: BackingTrackEngine | null = null;

export function getMicEngine(): MicEngine {
  if (!micEngineSingleton) {
    micEngineSingleton = new MicEngine();
  }
  return micEngineSingleton;
}

export function getSynthEngine(): SynthEngine {
  if (!synthEngineSingleton) {
    synthEngineSingleton = new SynthEngine();
  }
  return synthEngineSingleton;
}

export function getBackingTrackEngine(): BackingTrackEngine {
  if (!backingTrackEngineSingleton) {
    backingTrackEngineSingleton = new BackingTrackEngine();
  }
  return backingTrackEngineSingleton;
}

/** Dispose and clear shared audio engine singletons (useful for clean shutdown/tests). */
export function disposeAudioEngines(): void {
  micEngineSingleton?.stop();
  micEngineSingleton = null;

  synthEngineSingleton?.dispose();
  synthEngineSingleton = null;

  backingTrackEngineSingleton?.dispose();
  backingTrackEngineSingleton = null;
}
