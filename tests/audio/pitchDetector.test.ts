import { describe, expect, it } from 'vitest';
import {
  DEFAULT_YIN_WINDOW,
  PitchSmoother,
  SimulatedVoiceEngine,
  computeRms,
  dbfsToRms,
  detectPitch,
  extractReferencePitchContour,
  hzToMidi,
  midiToHz,
  rmsToDbfs,
} from '../../src/audio';
import type { PitchSample } from '../../src/types/models';

function centsError(detectedHz: number, expectedHz: number): number {
  return 1200 * Math.log2(detectedHz / expectedHz);
}

function generateSineFrame(
  hz: number,
  sampleRate: number,
  length = DEFAULT_YIN_WINDOW,
  amplitude = 0.5,
  phaseOffset = 0
): Float32Array {
  const frame = new Float32Array(length);
  const inc = (2 * Math.PI * hz) / sampleRate;
  for (let i = 0; i < length; i++) {
    frame[i] = amplitude * Math.sin(phaseOffset + i * inc);
  }
  return frame;
}

function generateVocalHarmonicFrame(
  hz: number,
  sampleRate: number,
  length = DEFAULT_YIN_WINDOW,
  amplitude = 0.45,
  harmonics = [1.0, 0.65, 0.35, 0.18]
): Float32Array {
  const frame = new Float32Array(length);
  const weightSum = harmonics.reduce((acc, w) => acc + w, 0);
  const scale = amplitude / weightSum;
  const inc = (2 * Math.PI * hz) / sampleRate;
  for (let i = 0; i < length; i++) {
    let val = 0;
    for (let h = 0; h < harmonics.length; h++) {
      val += harmonics[h] * Math.sin((h + 1) * i * inc + h * 0.23);
    }
    frame[i] = val * scale;
  }
  return frame;
}

function makeRawSample(midi: number | null, timeMs: number, rms = 0.25): PitchSample {
  if (midi === null) {
    return {
      timeMs,
      hz: null,
      midi: null,
      cents: null,
      clarity: 0,
      rms: 0.0001,
      vibratoHz: null,
      vibratoCents: null,
      centerMidi: null,
    };
  }
  const hz = midiToHz(midi);
  const nearest = Math.round(midi);
  return {
    timeMs,
    hz,
    midi,
    cents: (midi - nearest) * 100,
    clarity: 0.98,
    rms,
    vibratoHz: null,
    vibratoCents: null,
    centerMidi: midi,
  };
}

describe('RMS / dBFS utilities', () => {
  it('computes accurate RMS and dBFS conversions', () => {
    const silence = new Float32Array(1024);
    expect(computeRms(silence)).toBe(0);
    expect(rmsToDbfs(0)).toBe(-120);

    const fullSine = generateSineFrame(440, 48000, 4800, 1.0);
    const rms = computeRms(fullSine);
    expect(rms).toBeCloseTo(Math.SQRT1_2, 2);
    expect(rmsToDbfs(rms)).toBeCloseTo(-3.01, 1);
    expect(rmsToDbfs(dbfsToRms(-45))).toBeCloseTo(-45, 5);
  });
});

describe('detectPitch (YIN + CMNDF + parabolic interpolation)', () => {
  const vocalNotes: Array<{ name: string; hz: number }> = [
    { name: 'E2', hz: 82.4069 },
    { name: 'A2', hz: 110.0 },
    { name: 'C3', hz: 130.8128 },
    { name: 'G3', hz: 195.9977 },
    { name: 'A3', hz: 220.0 },
    { name: 'C4', hz: 261.6256 },
    { name: 'E4', hz: 329.6276 },
    { name: 'A4', hz: 440.0 },
    { name: 'E5', hz: 659.2551 },
    { name: 'A5', hz: 880.0 },
    { name: 'C6', hz: 1046.5023 },
  ];

  it.each([44100, 48000])(
    'detects pure sine waves from E2 (82.41 Hz) through C6 (1046.5 Hz) within ±2.5 cents at %d Hz',
    (sampleRate) => {
      for (const note of vocalNotes) {
        const frame = generateSineFrame(note.hz, sampleRate, DEFAULT_YIN_WINDOW, 0.5, 0.37);
        const result = detectPitch(frame, sampleRate, { timeMs: 100 });

        expect(result.hz, `${note.name} at ${sampleRate} Hz`).not.toBeNull();
        expect(result.midi).not.toBeNull();
        expect(result.cents).not.toBeNull();
        expect(result.clarity).toBeGreaterThan(0.95);
        expect(result.timeMs).toBe(100);

        const errCents = Math.abs(centsError(result.hz!, note.hz));
        expect(errCents, `${note.name} error was ${errCents.toFixed(2)} cents`).toBeLessThanOrEqual(
          2.5
        );
      }
    }
  );

  it.each([44100, 48000])(
    'detects multi-harmonic vocal waveforms from E2 through C6 within ±2.5 cents at %d Hz',
    (sampleRate) => {
      for (const note of vocalNotes) {
        const frame = generateVocalHarmonicFrame(note.hz, sampleRate, DEFAULT_YIN_WINDOW, 0.45);
        const result = detectPitch(frame, sampleRate);

        expect(result.hz, `${note.name} harmonic at ${sampleRate} Hz`).not.toBeNull();
        expect(result.clarity).toBeGreaterThan(0.9);

        const errCents = Math.abs(centsError(result.hz!, note.hz));
        expect(
          errCents,
          `${note.name} harmonic error was ${errCents.toFixed(2)} cents`
        ).toBeLessThanOrEqual(2.5);
      }
    }
  );

  it('returns hz: null and midi: null for silence and quiet noise below noiseGateDb', () => {
    const sampleRate = 48000;

    // Complete silence
    const silent = detectPitch(new Float32Array(DEFAULT_YIN_WINDOW), sampleRate);
    expect(silent.hz).toBeNull();
    expect(silent.midi).toBeNull();
    expect(silent.cents).toBeNull();
    expect(silent.centerMidi).toBeNull();

    // DC offset with no AC signal
    const dcOnly = new Float32Array(DEFAULT_YIN_WINDOW).fill(0.4);
    const dcRes = detectPitch(dcOnly, sampleRate);
    expect(dcRes.hz).toBeNull();
    expect(dcRes.midi).toBeNull();

    // Quiet noise around -56 dBFS (well below default -45 dB gate)
    const quietNoise = new Float32Array(DEFAULT_YIN_WINDOW);
    let seed = 1337;
    const quietAmp = dbfsToRms(-56) * Math.sqrt(3);
    for (let i = 0; i < quietNoise.length; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      quietNoise[i] = ((seed / 0xffffffff) * 2 - 1) * quietAmp;
    }
    const quietRes = detectPitch(quietNoise, sampleRate, { noiseGateDb: -45 });
    expect(quietRes.hz).toBeNull();
    expect(quietRes.midi).toBeNull();

    // Quiet sine at -50 dBFS rejected by -45 dB gate, accepted when gate is lowered to -60 dB
    const quietSine = generateSineFrame(440, sampleRate, DEFAULT_YIN_WINDOW, dbfsToRms(-50) * Math.SQRT2);
    expect(detectPitch(quietSine, sampleRate, { noiseGateDb: -45 }).hz).toBeNull();
    const gatedIn = detectPitch(quietSine, sampleRate, { noiseGateDb: -60 });
    expect(gatedIn.hz).not.toBeNull();
    expect(Math.abs(centsError(gatedIn.hz!, 440))).toBeLessThanOrEqual(2.5);
  });
});

describe('PitchSmoother', () => {
  it('suppresses isolated 1-frame octave jumps (2x and 0.5x spikes) while tracking true pitch changes', () => {
    const smoother = new PitchSmoother();

    // Steady A4 (MIDI 69)
    for (let i = 0; i < 4; i++) {
      const out = smoother.process(makeRawSample(69, i * 15));
      expect(out.midi).toBeCloseTo(69, 2);
    }

    // Isolated 1-frame 2x harmonic spike to A5 (MIDI 81)
    const spikeUp = smoother.process(makeRawSample(81, 4 * 15));
    expect(spikeUp.midi).toBeCloseTo(69, 2);

    // Back to A4
    const afterUp = smoother.process(makeRawSample(69, 5 * 15));
    expect(afterUp.midi).toBeCloseTo(69, 2);

    // Isolated 1-frame 0.5x subharmonic dip to A3 (MIDI 57)
    const spikeDown = smoother.process(makeRawSample(57, 6 * 15));
    expect(spikeDown.midi).toBeCloseTo(69, 2);

    const afterDown = smoother.process(makeRawSample(69, 7 * 15));
    expect(afterDown.midi).toBeCloseTo(69, 2);

    // True non-octave pitch change: A4 (69) -> C5 (72) -> D5 (74)
    smoother.process(makeRawSample(72, 8 * 15));
    const movedC5 = smoother.process(makeRawSample(72, 9 * 15));
    expect(movedC5.midi).toBeCloseTo(72, 2);

    smoother.process(makeRawSample(74, 10 * 15));
    const movedD5 = smoother.process(makeRawSample(74, 11 * 15));
    expect(movedD5.midi).toBeCloseTo(74, 2);

    // Sustained true octave leap: D5 (74) -> D4 (62) held for 2+ frames
    const firstOctaveFrame = smoother.process(makeRawSample(62, 12 * 15));
    expect(firstOctaveFrame.midi).toBeCloseTo(74, 2); // 1-frame confirmation guard
    const secondOctaveFrame = smoother.process(makeRawSample(62, 13 * 15));
    expect(secondOctaveFrame.midi).toBeCloseTo(62, 2); // Confirmed and accepted!
  });

  it('detects 5.5 Hz ±45 cents vibrato and computes centerMidi within ±5 cents of true center', () => {
    const sampleRate = 48000;
    const hopSize = 512; // ~10.67 ms per frame
    const totalDurationSec = 0.95;
    const totalSamples = Math.floor(sampleRate * totalDurationSec);
    const centerMidi = 64.25; // E4 + 25 cents
    const vibRateHz = 5.5;
    const vibHalfDepthCents = 45; // 90 cents peak-to-peak

    // Synthesize continuous multi-harmonic vocal signal with 5.5 Hz ±45 cents vibrato
    const signal = new Float32Array(totalSamples);
    let phase = 0;
    const twoPi = 2 * Math.PI;
    for (let i = 0; i < totalSamples; i++) {
      const t = i / sampleRate;
      const instMidi = centerMidi + (vibHalfDepthCents * Math.sin(twoPi * vibRateHz * t)) / 100;
      const instHz = midiToHz(instMidi);
      phase += (twoPi * instHz) / sampleRate;
      signal[i] =
        0.22 *
        (1.0 * Math.sin(phase) +
          0.55 * Math.sin(2 * phase + 0.1) +
          0.25 * Math.sin(3 * phase + 0.2));
    }

    const smoother = new PitchSmoother();
    const settledOutputs: PitchSample[] = [];

    for (let offset = 0; offset + DEFAULT_YIN_WINDOW <= totalSamples; offset += hopSize) {
      const frame = signal.subarray(offset, offset + DEFAULT_YIN_WINDOW);
      const timeMs = ((offset + DEFAULT_YIN_WINDOW * 0.5) / sampleRate) * 1000;
      const raw = detectPitch(frame, sampleRate, { timeMs });
      const smoothed = smoother.process(raw);
      if (timeMs >= 650) {
        settledOutputs.push(smoothed);
      }
    }

    expect(settledOutputs.length).toBeGreaterThan(10);

    const last = settledOutputs[settledOutputs.length - 1];
    expect(last.vibratoHz).not.toBeNull();
    expect(last.vibratoCents).not.toBeNull();
    expect(last.centerMidi).not.toBeNull();

    // Verify vibrato rate near 5.5 Hz, peak-to-peak extent near 90 cents (within 20–120 cents)
    expect(Math.abs(last.vibratoHz! - vibRateHz)).toBeLessThanOrEqual(0.45);
    expect(last.vibratoCents!).toBeGreaterThanOrEqual(72);
    expect(last.vibratoCents!).toBeLessThanOrEqual(108);

    // Verify centerMidi across ALL settled frames is within ±5 cents (±0.05 semitones) of true center
    for (const s of settledOutputs) {
      expect(s.vibratoHz).not.toBeNull();
      const centerErrCents = Math.abs((s.centerMidi! - centerMidi) * 100);
      expect(
        centerErrCents,
        `centerMidi error at t=${s.timeMs.toFixed(0)}ms was ${centerErrCents.toFixed(2)} cents`
      ).toBeLessThanOrEqual(5);
    }
  });

  it('does not trigger false vibrato on a steady pitch tone', () => {
    const sampleRate = 48000;
    const hopSize = 512;
    const smoother = new PitchSmoother();
    const totalSamples = Math.floor(sampleRate * 0.8);
    const signal = generateVocalHarmonicFrame(329.63, sampleRate, totalSamples, 0.4);

    let last: PitchSample | null = null;
    for (let offset = 0; offset + DEFAULT_YIN_WINDOW <= totalSamples; offset += hopSize) {
      const frame = signal.subarray(offset, offset + DEFAULT_YIN_WINDOW);
      const timeMs = (offset / sampleRate) * 1000;
      last = smoother.process(detectPitch(frame, sampleRate, { timeMs }));
    }

    expect(last).not.toBeNull();
    expect(last!.vibratoHz).toBeNull();
    expect(last!.vibratoCents).toBeNull();
    expect(last!.centerMidi).toBeCloseTo(last!.midi!, 5);
  });
});

describe('SimulatedVoiceEngine', () => {
  it('synthesizes clean harmonic frames matching targetMidi + accuracyCents through detectPitch', () => {
    const sampleRate = 48000;
    const cases = [
      { targetMidi: 48, accuracyCents: 0 }, // C3 exact
      { targetMidi: 60, accuracyCents: 0 }, // C4 exact
      { targetMidi: 64, accuracyCents: 18 }, // E4 +18 cents
      { targetMidi: 69, accuracyCents: -22 }, // A4 -22 cents
      { targetMidi: 76, accuracyCents: 7 }, // E5 +7 cents
    ];

    for (const c of cases) {
      const sim = new SimulatedVoiceEngine(
        {
          enabled: true,
          targetMidi: c.targetMidi,
          accuracyCents: c.accuracyCents,
          vibratoEnabled: false,
          volume: 0.4,
        },
        sampleRate
      );

      const frame = sim.generateFrame(DEFAULT_YIN_WINDOW, sampleRate);
      const detected = detectPitch(frame, sampleRate);

      expect(detected.hz).not.toBeNull();
      expect(detected.midi).not.toBeNull();
      expect(detected.clarity).toBeGreaterThan(0.92);

      const expectedMidi = c.targetMidi + c.accuracyCents / 100;
      const errCents = Math.abs((detected.midi! - expectedMidi) * 100);
      expect(
        errCents,
        `MIDI ${c.targetMidi} (${c.accuracyCents}c) error was ${errCents.toFixed(2)} cents`
      ).toBeLessThanOrEqual(2.5);
    }

    // Null target outputs silence -> unvoiced sample
    const silentSim = new SimulatedVoiceEngine(
      { enabled: true, targetMidi: null, accuracyCents: 0, vibratoEnabled: false },
      sampleRate
    );
    const silentRes = detectPitch(silentSim.generateFrame(DEFAULT_YIN_WINDOW, sampleRate), sampleRate);
    expect(silentRes.hz).toBeNull();
    expect(silentRes.midi).toBeNull();
  });

  it('produces detectable vibrato when vibratoEnabled is true', () => {
    const sampleRate = 48000;
    const hopSize = 512;
    const sim = new SimulatedVoiceEngine(
      {
        enabled: true,
        targetMidi: 67, // G4
        accuracyCents: 10,
        vibratoEnabled: true,
        vibratoRateHz: 5.5,
        vibratoDepthCents: 40,
        volume: 0.4,
      },
      sampleRate
    );
    const smoother = new PitchSmoother();
    let finalSample: PitchSample | null = null;

    for (let step = 0; step < 80; step++) {
      const frame = sim.generateHopFrame(DEFAULT_YIN_WINDOW, hopSize, sampleRate);
      const timeMs = (step * hopSize * 1000) / sampleRate;
      finalSample = smoother.process(detectPitch(frame, sampleRate, { timeMs }));
    }

    expect(finalSample).not.toBeNull();
    expect(finalSample!.vibratoHz).not.toBeNull();
    expect(Math.abs(finalSample!.vibratoHz! - 5.5)).toBeLessThanOrEqual(0.5);
    const expectedCenterMidi = 67.1;
    expect(Math.abs((finalSample!.centerMidi! - expectedCenterMidi) * 100)).toBeLessThanOrEqual(5);
  });
});

describe('extractReferencePitchContour', () => {
  it('extracts accurate pitch contour points and reports progress from 0 to 100', async () => {
    const sampleRate = 44100;
    const noteDurSamples = Math.floor(sampleRate * 0.35);
    const totalSamples = noteDurSamples * 2;
    const channelData = new Float32Array(totalSamples);

    const firstNote = generateVocalHarmonicFrame(midiToHz(60), sampleRate, noteDurSamples, 0.45);
    const secondNote = generateVocalHarmonicFrame(midiToHz(67), sampleRate, noteDurSamples, 0.45);
    channelData.set(firstNote, 0);
    channelData.set(secondNote, noteDurSamples);

    const mockAudioBuffer = {
      sampleRate,
      length: totalSamples,
      duration: totalSamples / sampleRate,
      numberOfChannels: 1,
      getChannelData: () => channelData,
    } as unknown as AudioBuffer;

    const progressValues: number[] = [];
    const contour = await extractReferencePitchContour(mockAudioBuffer, (pct) => {
      progressValues.push(pct);
    });

    expect(progressValues[0]).toBe(0);
    expect(progressValues[progressValues.length - 1]).toBe(100);
    expect(contour.length).toBeGreaterThan(10);

    // Early points match C4 (MIDI 60) and late points match G4 (MIDI 67)
    const earlyPoints = contour.filter((p) => p.timeMs >= 80 && p.timeMs <= 260);
    const latePoints = contour.filter((p) => p.timeMs >= 440 && p.timeMs <= 620);

    expect(earlyPoints.length).toBeGreaterThan(3);
    expect(latePoints.length).toBeGreaterThan(3);

    for (const pt of earlyPoints) {
      expect(Math.abs((pt.midi - 60) * 100)).toBeLessThanOrEqual(5);
      expect(Math.abs(hzToMidi(pt.hz!) - 60)).toBeLessThanOrEqual(0.1);
    }
    for (const pt of latePoints) {
      expect(Math.abs((pt.midi - 67) * 100)).toBeLessThanOrEqual(5);
    }
  });
});
