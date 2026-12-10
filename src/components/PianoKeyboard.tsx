import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { PitchNotation, VocalRange } from '../types/models';
import {
  clamp,
  formatMidiLabel,
  formatRangeSpan,
  isBlackKey,
  mod12,
} from './pitchFormat';
import './studio-components.css';

export interface PianoKeyboardProps {
  startMidi?: number;
  endMidi?: number;
  vocalRange?: VocalRange | null;
  targetMidi?: number | null;
  sungMidi?: number | null;
  activeNotes?: number[];
  notation?: PitchNotation;
  keyRootMidi?: number;
  showLabels?: boolean;
  height?: number;
  onNoteOn?: (midi: number) => void;
  onNoteOff?: (midi: number) => void;
  className?: string;
}

const BLACK_KEY_OFFSETS: Record<number, number> = {
  1: -0.06, // C#
  3: 0.06, // D#
  6: -0.07, // F#
  8: 0, // G#
  10: 0.07, // A#
};

function normalizeWhiteBoundary(midi: number, direction: 'down' | 'up'): number {
  const clamped = clamp(Math.round(midi), 24, 96);
  if (!isBlackKey(clamped)) return clamped;
  return direction === 'down' ? clamped - 1 : clamped + 1;
}

export const PianoKeyboard: React.FC<PianoKeyboardProps> = ({
  startMidi,
  endMidi,
  vocalRange = null,
  targetMidi = null,
  sungMidi = null,
  activeNotes = [],
  notation = 'note',
  keyRootMidi = 0,
  showLabels = true,
  height = 122,
  onNoteOn,
  onNoteOff,
  className = '',
}) => {
  const [pressedNotes, setPressedNotes] = useState<Set<number>>(() => new Set());
  const pointerNoteMapRef = useRef<Map<number, number>>(new Map());
  const onNoteOffRef = useRef(onNoteOff);
  onNoteOffRef.current = onNoteOff;

  useEffect(() => {
    const activeMap = pointerNoteMapRef.current;
    return () => {
      activeMap.forEach((midi) => onNoteOffRef.current?.(midi));
      activeMap.clear();
    };
  }, []);

  // Compute keyboard bounds dynamically around vocalRange if explicit bounds omitted
  const { loMidi, hiMidi } = useMemo(() => {
    let rawLo = startMidi;
    let rawHi = endMidi;
    if (rawLo === undefined || rawHi === undefined) {
      if (vocalRange) {
        const autoLo = Math.min(vocalRange.lowMidi - 3, 48);
        const autoHi = Math.max(vocalRange.highMidi + 3, 72);
        rawLo = rawLo ?? autoLo;
        rawHi = rawHi ?? autoHi;
      } else {
        rawLo = rawLo ?? 48; // C3
        rawHi = rawHi ?? 79; // G5
      }
    }
    const lo = normalizeWhiteBoundary(rawLo, 'down');
    const hi = normalizeWhiteBoundary(Math.max(lo + 12, rawHi), 'up');
    return { loMidi: lo, hiMidi: hi };
  }, [startMidi, endMidi, vocalRange]);

  const { whiteKeys, blackKeys, midiToPositionPct } = useMemo(() => {
    const whites: number[] = [];
    for (let m = loMidi; m <= hiMidi; m++) {
      if (!isBlackKey(m)) whites.push(m);
    }

    const whiteCount = Math.max(1, whites.length);
    const whiteWidthPct = 100 / whiteCount;
    const blackWidthPct = whiteWidthPct * 0.62;

    const blacks: { midi: number; leftPct: number; widthPct: number }[] = [];
    const posMap = new Map<number, number>();

    whites.forEach((m, idx) => {
      posMap.set(m, (idx + 0.5) * whiteWidthPct);
    });

    let whiteIdxBefore = -1;
    for (let m = loMidi; m <= hiMidi; m++) {
      if (!isBlackKey(m)) {
        whiteIdxBefore += 1;
      } else if (whiteIdxBefore >= 0 && whiteIdxBefore < whiteCount - 1) {
        const seamPct = (whiteIdxBefore + 1) * whiteWidthPct;
        const fineOffset = (BLACK_KEY_OFFSETS[mod12(m)] ?? 0) * whiteWidthPct;
        const centerPct = seamPct + fineOffset;
        blacks.push({
          midi: m,
          leftPct: centerPct - blackWidthPct / 2,
          widthPct: blackWidthPct,
        });
        posMap.set(m, centerPct);
      }
    }

    const getPosPct = (midi: number): number => {
      const clamped = clamp(Math.round(midi), loMidi, hiMidi);
      const exact = posMap.get(clamped);
      if (exact !== undefined) return exact;
      return ((clamped - loMidi) / Math.max(1, hiMidi - loMidi)) * 100;
    };

    return { whiteKeys: whites, blackKeys: blacks, midiToPositionPct: getPosPct };
  }, [loMidi, hiMidi]);

  const roundedTarget = targetMidi !== null && Number.isFinite(targetMidi) ? Math.round(targetMidi) : null;
  const roundedSung = sungMidi !== null && Number.isFinite(sungMidi) ? Math.round(sungMidi) : null;
  const activeNoteSet = useMemo(() => new Set(activeNotes.map((n) => Math.round(n))), [activeNotes]);

  const triggerNoteOn = (midi: number, pointerId: number) => {
    pointerNoteMapRef.current.set(pointerId, midi);
    setPressedNotes((prev) => {
      if (prev.has(midi)) return prev;
      const next = new Set(prev);
      next.add(midi);
      return next;
    });
    onNoteOn?.(midi);
  };

  const triggerNoteOff = (pointerId: number) => {
    const midi = pointerNoteMapRef.current.get(pointerId);
    if (midi === undefined) return;
    pointerNoteMapRef.current.delete(pointerId);
    setPressedNotes((prev) => {
      if (!prev.has(midi)) return prev;
      const next = new Set(prev);
      next.delete(midi);
      return next;
    });
    onNoteOff?.(midi);
  };

  const handleKeyPointerDown = (midi: number) => (e: React.PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    triggerNoteOn(midi, e.pointerId);
  };

  const handleKeyPointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    triggerNoteOff(e.pointerId);
  };

  const isInVocalRange = (midi: number) =>
    Boolean(vocalRange && midi >= vocalRange.lowMidi && midi <= vocalRange.highMidi);

  const rangeMetrics = useMemo(() => {
    if (!vocalRange) return null;
    const fullStart = clamp(midiToPositionPct(vocalRange.lowMidi), 0, 100);
    const fullEnd = clamp(midiToPositionPct(vocalRange.highMidi), 0, 100);
    const comfStart = clamp(midiToPositionPct(vocalRange.comfortableLowMidi), 0, 100);
    const comfEnd = clamp(midiToPositionPct(vocalRange.comfortableHighMidi), 0, 100);
    return {
      fullLeft: Math.min(fullStart, fullEnd),
      fullWidth: Math.max(2, Math.abs(fullEnd - fullStart)),
      comfLeft: Math.min(comfStart, comfEnd),
      comfWidth: Math.max(2, Math.abs(comfEnd - comfStart)),
    };
  }, [vocalRange, midiToPositionPct]);

  return (
    <div className={`piano-wrap ${className}`.trim()}>
      <div className="piano-bed" role="group" aria-label="Interactive reference piano keyboard">
        <div className="piano-keys-stage" style={{ height }}>
          <div className="piano-white-row">
            {whiteKeys.map((midi) => {
              const isTarget = roundedTarget === midi;
              const isSung = roundedSung === midi;
              const isPressed = pressedNotes.has(midi) || activeNoteSet.has(midi);
              const inRange = isInVocalRange(midi);
              const isC = mod12(midi) === 0;
              const label = formatMidiLabel(midi, notation, keyRootMidi);

              const classes = [
                'piano-white-key',
                inRange ? 'in-range' : '',
                isTarget ? 'is-target' : '',
                isSung ? 'is-sung' : '',
                isPressed ? 'is-pressed' : '',
              ]
                .filter(Boolean)
                .join(' ');

              return (
                <button
                  key={midi}
                  type="button"
                  className={classes}
                  aria-label={`Play ${label}`}
                  onPointerDown={handleKeyPointerDown(midi)}
                  onPointerUp={handleKeyPointerUp}
                  onPointerCancel={handleKeyPointerUp}
                >
                  {isSung && <span className="piano-key-dot sung" aria-hidden="true" />}
                  {!isSung && isTarget && (
                    <span className="piano-key-dot target" aria-hidden="true" />
                  )}
                  {showLabels && (isC || isTarget || isSung || whiteKeys.length <= 16) && (
                    <span className="piano-key-label">{label}</span>
                  )}
                </button>
              );
            })}
          </div>

          {blackKeys.map(({ midi, leftPct, widthPct }) => {
            const isTarget = roundedTarget === midi;
            const isSung = roundedSung === midi;
            const isPressed = pressedNotes.has(midi) || activeNoteSet.has(midi);
            const label = formatMidiLabel(midi, notation, keyRootMidi);

            const classes = [
              'piano-black-key',
              isTarget ? 'is-target' : '',
              isSung ? 'is-sung' : '',
              isPressed ? 'is-pressed' : '',
            ]
              .filter(Boolean)
              .join(' ');

            return (
              <button
                key={midi}
                type="button"
                className={classes}
                style={{
                  left: `${leftPct}%`,
                  width: `${widthPct}%`,
                  height: `${Math.round(height * 0.61)}px`,
                }}
                aria-label={`Play ${label}`}
                onPointerDown={handleKeyPointerDown(midi)}
                onPointerUp={handleKeyPointerUp}
                onPointerCancel={handleKeyPointerUp}
              >
                {isSung && <span className="piano-key-dot sung" aria-hidden="true" />}
                {!isSung && isTarget && (
                  <span className="piano-key-dot target" aria-hidden="true" />
                )}
                {showLabels && (isTarget || isSung) && (
                  <span className="piano-key-label">{label}</span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {vocalRange && rangeMetrics && (
        <div className="piano-range-strip" aria-label="Calibrated vocal range">
          <div className="piano-range-track">
            <div
              className="piano-range-full"
              style={{
                left: `${rangeMetrics.fullLeft}%`,
                width: `${rangeMetrics.fullWidth}%`,
              }}
            />
            <div
              className="piano-range-comfort"
              style={{
                left: `${rangeMetrics.comfLeft}%`,
                width: `${rangeMetrics.comfWidth}%`,
              }}
            />
          </div>
          <div className="piano-range-legend">
            <span>
              <strong className="text-primary">{vocalRange.voiceType}</strong> · Full{' '}
              <span className="mono">{formatRangeSpan(vocalRange.lowMidi, vocalRange.highMidi)}</span>
            </span>
            <span>
              Comfortable{' '}
              <span className="mono text-accent">
                {formatRangeSpan(vocalRange.comfortableLowMidi, vocalRange.comfortableHighMidi)}
              </span>
            </span>
          </div>
        </div>
      )}
    </div>
  );
};
