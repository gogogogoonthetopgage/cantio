import React, { useCallback, useRef } from 'react';
import type { MicLevelState } from '../types/models';
import { clamp } from './pitchFormat';
import './studio-components.css';

export interface LevelMeterProps {
  level?: MicLevelState | null;
  dbfs?: number;
  peakDbfs?: number;
  clipping?: boolean;
  noiseGateDb?: number;
  onNoiseGateChange?: (db: number) => void;
  segments?: number;
  showScale?: boolean;
  label?: string;
  compact?: boolean;
  className?: string;
}

const MIN_DB = -60;
const MAX_DB = 0;

function dbToRatio(db: number): number {
  return clamp((db - MIN_DB) / (MAX_DB - MIN_DB), 0, 1);
}

function ratioToDb(ratio: number): number {
  return Math.round(MIN_DB + clamp(ratio, 0, 1) * (MAX_DB - MIN_DB));
}

export const LevelMeter: React.FC<LevelMeterProps> = ({
  level = null,
  dbfs,
  peakDbfs,
  clipping,
  noiseGateDb = -45,
  onNoiseGateChange,
  segments = 36,
  showScale = true,
  label = 'Input Level',
  compact = false,
  className = '',
}) => {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);

  const liveDbfs = level ? level.dbfs : (dbfs ?? MIN_DB);
  const livePeak = level ? level.peakDbfs : (peakDbfs ?? liveDbfs);
  const isClipping = level ? level.clipping : Boolean(clipping || liveDbfs >= -0.8);

  const clampedDbfs = clamp(liveDbfs, MIN_DB, MAX_DB);
  const clampedPeak = clamp(livePeak, MIN_DB, MAX_DB);
  const clampedGate = clamp(noiseGateDb, MIN_DB, -6);

  const fillRatio = dbToRatio(clampedDbfs);
  const peakRatio = dbToRatio(clampedPeak);
  const gateRatio = dbToRatio(clampedGate);

  const litCount = Math.round(fillRatio * segments);
  const peakIdx = clampedPeak > MIN_DB + 1 ? Math.min(segments - 1, Math.floor(peakRatio * segments)) : -1;

  const updateGateFromClientX = useCallback(
    (clientX: number) => {
      if (!onNoiseGateChange || !trackRef.current) return;
      const rect = trackRef.current.getBoundingClientRect();
      if (rect.width <= 0) return;
      const ratio = clamp((clientX - rect.left) / rect.width, 0, 0.9);
      const nextDb = clamp(ratioToDb(ratio), MIN_DB, -6);
      onNoiseGateChange(nextDb);
    },
    [onNoiseGateChange],
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!onNoiseGateChange) return;
    draggingRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    updateGateFromClientX(e.clientX);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    updateGateFromClientX(e.clientX);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const isInteractive = Boolean(onNoiseGateChange);

  return (
    <div className={`level-meter${compact ? ' compact' : ''} ${className}`.trim()}>
      <div className="level-meter-header">
        <span className="level-meter-title">{label}</span>
        <div className="level-meter-readouts">
          <span>
            {clampedDbfs <= MIN_DB + 0.5 ? '−∞ dB' : `${clampedDbfs.toFixed(1)} dB`}
          </span>
          <span className="text-tertiary">Gate {Math.round(clampedGate)} dB</span>
          <span
            className={`level-meter-clip${isClipping ? ' active' : ''}`}
            aria-label={isClipping ? 'Input clipping' : 'No clipping'}
          >
            CLIP
          </span>
        </div>
      </div>

      <div
        ref={trackRef}
        className={`level-meter-track-wrap${isInteractive ? ' interactive' : ''}`}
        role={isInteractive ? 'slider' : 'meter'}
        aria-label={isInteractive ? 'Input level meter and noise gate threshold' : 'Input audio level'}
        aria-valuemin={MIN_DB}
        aria-valuemax={MAX_DB}
        aria-valuenow={isInteractive ? Math.round(clampedGate) : Math.round(clampedDbfs)}
        title={isInteractive ? 'Click or drag to adjust noise gate threshold' : undefined}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      >
        <div
          className="level-meter-segments"
          style={{ gridTemplateColumns: `repeat(${segments}, minmax(0, 1fr))` }}
          aria-hidden="true"
        >
          {Array.from({ length: segments }, (_, i) => {
            const segDb = MIN_DB + ((i + 0.5) / segments) * (MAX_DB - MIN_DB);
            const isLit = i < litCount;
            const isPeak = i === peakIdx && !isLit;
            const zoneClass =
              segDb >= -3 ? 'zone-hot' : segDb >= -12 ? 'zone-close' : 'zone-good';
            return (
              <span
                key={i}
                className={`level-meter-seg${isLit ? ` lit ${zoneClass}` : ''}${isPeak ? ' peak-hold' : ''}`}
              />
            );
          })}
        </div>

        <div
          className="level-meter-gate-line"
          style={{ left: `${gateRatio * 100}%` }}
          aria-hidden="true"
        >
          <span className="level-meter-gate-cap" />
        </div>
      </div>

      {showScale && (
        <div className="level-meter-scale" aria-hidden="true">
          <span>-60</span>
          <span>-45</span>
          <span>-30</span>
          <span>-18</span>
          <span>-6</span>
          <span>0 dB</span>
        </div>
      )}
    </div>
  );
};
