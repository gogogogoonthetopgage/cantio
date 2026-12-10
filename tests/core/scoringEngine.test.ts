import { describe, expect, it } from 'vitest';
import {
  evaluateContourTake,
  evaluateFreeformTake,
  evaluateTake,
  getToleranceConfig,
  TOLERANCE_PRESETS,
} from '../../src/core/scoringEngine';
import { midiToHz } from '../../src/core/musicTheory';
import type { NoteEvent, PitchSample, ReferencePitchPoint } from '../../src/types/models';

function makeSamples(
  startMs: number,
  endMs: number,
  stepMs: number,
  midiFn: (t: number) => {
    midi: number | null;
    vibratoHz?: number | null;
    vibratoCents?: number | null;
    centerMidi?: number | null;
  }
): PitchSample[] {
  const samples: PitchSample[] = [];
  for (let t = startMs; t <= endMs; t += stepMs) {
    const info = midiFn(t);
    const midi = info.midi;
    samples.push({
      timeMs: t,
      hz: midi !== null ? midiToHz(midi) : null,
      midi,
      cents: midi !== null ? (midi - Math.round(midi)) * 100 : null,
      clarity: midi !== null ? 0.94 : 0.05,
      rms: midi !== null ? 0.25 : 0.002,
      ...(info.vibratoHz !== undefined ? { vibratoHz: info.vibratoHz } : {}),
      ...(info.vibratoCents !== undefined ? { vibratoCents: info.vibratoCents } : {}),
      ...(info.centerMidi !== undefined ? { centerMidi: info.centerMidi } : {}),
    });
  }
  return samples;
}

describe('scoringEngine', () => {
  it('exposes exact Beginner, Standard, and Strict tolerance presets', () => {
    expect(TOLERANCE_PRESETS.beginner.inTuneCents).toBe(40);
    expect(TOLERANCE_PRESETS.beginner.closeCents).toBe(70);
    expect(getToleranceConfig('standard')).toMatchObject({
      inTuneCents: 25,
      closeCents: 50,
    });
    expect(getToleranceConfig('strict')).toMatchObject({
      inTuneCents: 15,
      closeCents: 35,
    });
  });

  it('scores tolerances strictly across Beginner, Standard, and Strict presets', () => {
    const targetNotes: NoteEvent[] = [
      { midi: 60, startMs: 0, durationMs: 1000, lyric: 'Do' },
    ];
    // Steady +30 cents sharp
    const trace = makeSamples(0, 1000, 20, () => ({ midi: 60.3 }));

    const beginner = evaluateTake(trace, targetNotes, { difficulty: 'beginner' });
    const standard = evaluateTake(trace, targetNotes, { difficulty: 'standard' });
    const strict = evaluateTake(trace, targetNotes, { difficulty: 'strict' });

    expect(beginner.noteScores[0].status).toBe('in-tune');
    expect(standard.noteScores[0].status).toBe('close');
    expect(strict.noteScores[0].status).toBe('close');

    expect(beginner.overallScore).toBeGreaterThan(standard.overallScore);
    expect(standard.overallScore).toBeGreaterThan(strict.overallScore);

    // At +40 cents, Strict marks off-pitch while Beginner still marks in-tune
    const trace40 = makeSamples(0, 1000, 20, () => ({ midi: 60.4 }));
    expect(evaluateTake(trace40, targetNotes, { difficulty: 'beginner' }).noteScores[0].status).toBe(
      'in-tune'
    );
    expect(evaluateTake(trace40, targetNotes, { difficulty: 'strict' }).noteScores[0].status).toBe(
      'off-pitch'
    );
  });

  it('uses centerMidi for vibrato-tolerant scoring and praises healthy vibrato', () => {
    const targetNotes: NoteEvent[] = [
      { midi: 64, startMs: 0, durationMs: 1200, lyric: 'ah' },
    ];

    // 5.5 Hz ±50 cents vibrato centered right on E4 (64.0)
    const vibratoTrace = makeSamples(0, 1200, 20, (t) => {
      const vibOffset = 0.5 * Math.sin(2 * Math.PI * 5.5 * (t / 1000));
      return {
        midi: 64 + vibOffset,
        vibratoHz: 5.5,
        vibratoCents: 100,
        centerMidi: 64.02,
      };
    });

    const vibReport = evaluateTake(vibratoTrace, targetNotes, { difficulty: 'strict' });
    expect(vibReport.noteScores[0].status).toBe('in-tune');
    expect(vibReport.overallScore).toBeGreaterThanOrEqual(92);
    expect(vibReport.vibratoDetected).toBe(true);
    expect(vibReport.vibratoRateHz).toBeCloseTo(5.5, 1);
    expect(vibReport.vibratoExtentCents).toBeCloseTo(100, 0);
    expect(vibReport.tips.some((t) => t.category === 'vibrato' && t.severity === 'positive')).toBe(
      true
    );

    // Same oscillation WITHOUT vibrato detection is penalized under strict tolerance
    const wobblyTrace = makeSamples(0, 1200, 20, (t) => ({
      midi: 64 + 0.5 * Math.sin(2 * Math.PI * 5.5 * (t / 1000)),
    }));
    const wobblyReport = evaluateTake(wobblyTrace, targetNotes, { difficulty: 'strict' });
    expect(wobblyReport.overallScore).toBeLessThan(vibReport.overallScore - 15);
  });

  it('ignores initial 60ms attack transient while reporting scoopCents and driftCents', () => {
    const targetNotes: NoteEvent[] = [
      { midi: 60, startMs: 0, durationMs: 1000 },
      { midi: 64, startMs: 1000, durationMs: 1000 },
    ];

    // Both notes start -65¢ below target for first 55ms, stay right on pitch in middle,
    // and sag -28¢ in the last 30%
    const trace = makeSamples(0, 2000, 20, (t) => {
      const localT = t < 1000 ? t : t - 1000;
      const base = t < 1000 ? 60 : 64;
      if (localT < 55) return { midi: base - 0.65 };
      if (localT > 700) return { midi: base - 0.28 };
      return { midi: base };
    });

    const report = evaluateTake(trace, targetNotes, { difficulty: 'standard' });
    expect(report.noteScores[0].scoopCents).toBeLessThan(-25);
    expect(report.noteScores[0].driftCents).toBeLessThan(-18);
    expect(report.tips.some((t) => t.category === 'attack')).toBe(true);
    expect(report.tips.some((t) => t.category === 'breath')).toBe(true);
  });

  it('detects sharp/flat bias, high-note flat tendency, and weak interval transitions', () => {
    const targetNotes: NoteEvent[] = [
      { midi: 60, startMs: 0, durationMs: 600 },
      { midi: 62, startMs: 600, durationMs: 600 },
      { midi: 64, startMs: 1200, durationMs: 600 },
      { midi: 67, startMs: 1800, durationMs: 600 },
      { midi: 72, startMs: 2400, durationMs: 600 }, // High note sung flat (-45¢)
    ];

    const flatHighTrace = makeSamples(0, 3000, 20, (t) => {
      if (t < 600) return { midi: 60.0 };
      if (t < 1200) return { midi: 62.0 };
      if (t < 1800) return { midi: 64.0 };
      if (t < 2400) return { midi: 67.0 };
      return { midi: 71.55 }; // -45 cents flat on the ascending P4 (67->72)
    });

    const report = evaluateTake(flatHighTrace, targetNotes, { difficulty: 'standard' });
    expect(report.intervalResults).toHaveLength(4);
    const lastInterval = report.intervalResults[3];
    expect(lastInterval.intervalKey).toBe('asc-5');
    expect(lastInterval.accurate).toBe(false);
    expect(lastInterval.centsError).toBeCloseTo(-45, 0);
    expect(report.tips.some((t) => t.category === 'range')).toBe(true);
    expect(report.tips.some((t) => t.id === 'tip-weak-interval')).toBe(true);

    // Uniformly sharp take triggers sharp bias tip
    const sharpTrace = makeSamples(0, 3000, 20, (t) => {
      const idx = Math.min(4, Math.floor(t / 600));
      return { midi: targetNotes[idx].midi + 0.35 };
    });
    const sharpReport = evaluateTake(sharpTrace, targetNotes, { difficulty: 'standard' });
    expect(sharpReport.meanBiasCents).toBeGreaterThan(25);
    expect(sharpReport.tips.some((t) => t.id === 'tip-bias-sharp')).toBe(true);
  });

  it('evaluates contour-based audio sing-along takes accurately', () => {
    const contour: ReferencePitchPoint[] = [];
    for (let t = 0; t <= 2000; t += 40) {
      contour.push({
        timeMs: t,
        midi: t < 1000 ? 60 : 65,
      });
    }

    const accurateTrace = makeSamples(0, 2000, 20, (t) => ({
      midi: (t < 1000 ? 60 : 65) + 0.05,
    }));
    const goodReport = evaluateContourTake(accurateTrace, contour, {
      difficulty: 'standard',
    });
    expect(goodReport.overallScore).toBeGreaterThanOrEqual(90);
    expect(goodReport.noteScores.length).toBeGreaterThanOrEqual(2);
    expect(goodReport.meanBiasCents).toBeCloseTo(5, 0);

    const flatTrace = makeSamples(0, 2000, 20, (t) => ({
      midi: (t < 1000 ? 60 : 65) - 0.6,
    }));
    const flatReport = evaluateContourTake(flatTrace, contour, {
      difficulty: 'standard',
    });
    expect(flatReport.overallScore).toBeLessThan(goodReport.overallScore - 30);
    expect(flatReport.meanBiasCents).toBeCloseTo(-60, 0);
  });

  it('evaluates freeform studio takes and handles empty traces gracefully', () => {
    const freeformTrace = makeSamples(0, 1500, 25, (t) => ({
      midi: t < 750 ? 60.05 : 67.02,
    }));
    const report = evaluateFreeformTake(freeformTrace, {
      keyRootMidi: 0,
      scaleType: 'major',
      difficulty: 'standard',
    });
    expect(report.overallScore).toBeGreaterThanOrEqual(90);
    expect(report.noteScores).toHaveLength(2);
    expect(report.intervalResults[0].intervalKey).toBe('asc-7');

    const silentReport = evaluateFreeformTake([], { durationMs: 2000 });
    expect(silentReport.overallScore).toBe(0);
    expect(silentReport.tips.some((t) => t.id === 'tip-no-voice')).toBe(true);
  });
});
