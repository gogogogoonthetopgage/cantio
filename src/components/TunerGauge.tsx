import React from 'react';
import { Waves } from 'lucide-react';
import type { DifficultyPreset, PitchNotation, PitchSample } from '../types/models';
import {
  centsToStatus,
  clamp,
  formatMidiLabel,
  formatSignedCents,
  getPitchDirectionHint,
  getToleranceCents,
  midiToFrequency,
} from './pitchFormat';
import './studio-components.css';

export interface TunerGaugeProps {
  sample: PitchSample | null;
  targetMidi?: number | null;
  notation?: PitchNotation;
  keyRootMidi?: number;
  difficulty?: DifficultyPreset;
  compact?: boolean;
  className?: string;
}

const SCALE_TICKS = Array.from({ length: 21 }, (_, idx) => {
  const cents = -50 + idx * 5;
  const isMajor = cents % 25 === 0;
  return { cents, isMajor, pct: ((cents + 50) / 100) * 100 };
});

export const TunerGauge: React.FC<TunerGaugeProps> = ({
  sample,
  targetMidi = null,
  notation = 'note',
  keyRootMidi = 0,
  difficulty = 'standard',
  compact = false,
  className = '',
}) => {
  const voicedMidi =
    sample && sample.midi !== null && Number.isFinite(sample.midi)
      ? (sample.centerMidi ?? sample.midi)
      : null;

  const hasTarget = targetMidi !== null && Number.isFinite(targetMidi);

  let signedCents: number | null = null;
  if (voicedMidi !== null) {
    if (hasTarget && targetMidi !== null) {
      signedCents = (voicedMidi - targetMidi) * 100;
    } else if (sample && sample.cents !== null && Number.isFinite(sample.cents)) {
      signedCents = sample.cents;
    } else {
      signedCents = (voicedMidi - Math.round(voicedMidi)) * 100;
    }
  }

  const status = centsToStatus(signedCents, difficulty);
  const { inTuneCents } = getToleranceCents(difficulty);
  const clampedInTune = clamp(inTuneCents, 5, 50);
  const zoneWidthPct = (clampedInTune * 2) / 100 * 100;
  const zoneLeftPct = 50 - zoneWidthPct / 2;

  const needleCents = signedCents !== null ? clamp(signedCents, -50, 50) : 0;
  const needleLeftPct = ((needleCents + 50) / 100) * 100;

  const displayNote =
    voicedMidi !== null
      ? formatMidiLabel(Math.round(voicedMidi), notation, keyRootMidi)
      : '—';

  const displayHz =
    sample && sample.hz !== null && Number.isFinite(sample.hz)
      ? `${sample.hz.toFixed(1)} Hz`
      : voicedMidi !== null
        ? `${midiToFrequency(voicedMidi).toFixed(1)} Hz`
        : '— Hz';

  const clarityPct = sample ? Math.round(clamp(sample.clarity, 0, 1) * 100) : 0;
  const directionHint = getPitchDirectionHint(signedCents, difficulty);

  const hasVibrato =
    sample !== null &&
    sample.vibratoHz !== undefined &&
    sample.vibratoHz !== null &&
    sample.vibratoHz > 0;

  return (
    <section
      className={`tuner-gauge${compact ? ' compact' : ''} ${className}`.trim()}
      aria-label="Live pitch tuner"
    >
      <div className="tuner-header">
        <div className="row-sm">
          <span className="badge badge-neutral">
            Tolerance ±{inTuneCents}¢
          </span>
          {hasTarget && targetMidi !== null && (
            <span className="badge badge-accent mono">
              Target {formatMidiLabel(targetMidi, notation, keyRootMidi)}
            </span>
          )}
        </div>

        {hasVibrato && sample?.vibratoHz && (
          <span className="badge badge-accent mono" title="Steady vocal vibrato detected">
            <Waves size={12} />
            {sample.vibratoHz.toFixed(1)} Hz
            {sample.vibratoCents ? ` · ±${Math.round(sample.vibratoCents / 2)}¢` : ''}
          </span>
        )}
      </div>

      <div className="tuner-note-block">
        <div className={`tuner-note-primary ${status}`} aria-live="polite">
          {displayNote}
        </div>
        <div className="tuner-hz-row">
          <span>{displayHz}</span>
          <span className="tuner-clarity-inline" title={`Pitch clarity ${clarityPct}%`}>
            <span>Clarity</span>
            <span className="tuner-clarity-bar" aria-hidden="true">
              <span
                className="tuner-clarity-fill"
                style={{ width: `${voicedMidi !== null ? clarityPct : 0}%` }}
              />
            </span>
            <span>{voicedMidi !== null ? `${clarityPct}%` : '—'}</span>
          </span>
        </div>
      </div>

      <div className="tuner-scale-wrap">
        <div
          className="tuner-scale-track"
          role="meter"
          aria-label="Cents deviation from pitch"
          aria-valuemin={-50}
          aria-valuemax={50}
          aria-valuenow={signedCents !== null ? Math.round(clamp(signedCents, -50, 50)) : 0}
        >
          <div
            className="tuner-scale-zone"
            style={{ left: `${zoneLeftPct}%`, width: `${zoneWidthPct}%` }}
            aria-hidden="true"
          />
          <div className="tuner-scale-centerline" aria-hidden="true" />
          <div className="tuner-scale-ticks" aria-hidden="true">
            {SCALE_TICKS.map((tick) => (
              <span
                key={tick.cents}
                className={`tuner-tick ${tick.isMajor ? 'major' : 'minor'}`}
                style={{ left: `${tick.pct}%` }}
              />
            ))}
          </div>
          <div
            className={`tuner-needle ${status}`}
            style={{ left: `${needleLeftPct}%` }}
            aria-hidden="true"
          >
            <span className="tuner-needle-cap" />
          </div>
        </div>

        <div className="tuner-scale-labels" aria-hidden="true">
          <span>-50¢</span>
          <span>-25¢</span>
          <span>0¢</span>
          <span>+25¢</span>
          <span>+50¢</span>
        </div>
      </div>

      <div className="tuner-footer">
        <span
          className={`tuner-cents-readout ${
            status === 'in-tune'
              ? 'text-good'
              : status === 'close'
                ? 'text-close'
                : status === 'off-pitch'
                  ? 'text-off'
                  : 'text-tertiary'
          }`}
        >
          {formatSignedCents(signedCents)}
        </span>
        <span className={`tuner-nudge ${status}`}>{directionHint}</span>
      </div>
    </section>
  );
};
