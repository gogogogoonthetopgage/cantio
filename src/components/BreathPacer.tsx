import React, { useEffect, useRef, useState } from 'react';
import type {
  BreathPattern,
  DifficultyPreset,
  PitchNotation,
  PitchSample,
} from '../types/models';
import { centsToStatus, clamp, formatMidiLabel } from './pitchFormat';
import './studio-components.css';

export type BreathPhase = 'inhale' | 'hold' | 'exhale' | 'rest' | 'idle' | 'complete';

export interface BreathPacerProps {
  pattern?: BreathPattern;
  isActive?: boolean;
  /** Optional controlled overrides when parent manages timing externally. */
  phase?: BreathPhase;
  phaseProgress?: number; // 0..1
  remainingSec?: number;
  currentCycle?: number;
  totalCycles?: number;
  /** Optional live vocal sample for pitch stability ring during sustain holds/exhales. */
  sample?: PitchSample | null;
  targetMidi?: number | null;
  difficulty?: DifficultyPreset;
  notation?: PitchNotation;
  keyRootMidi?: number;
  onPhaseChange?: (phase: BreathPhase, cycle: number) => void;
  onComplete?: () => void;
  cueText?: string;
  size?: number;
  className?: string;
}

const DEFAULT_PATTERN: BreathPattern = {
  inhaleSec: 4,
  holdSec: 4,
  exhaleSec: 8,
  restSec: 2,
  cycles: 4,
};

interface PhaseStep {
  phase: 'inhale' | 'hold' | 'exhale' | 'rest';
  label: string;
  durationSec: number;
}

function buildSteps(pattern: BreathPattern): PhaseStep[] {
  const steps: PhaseStep[] = [];
  if (pattern.inhaleSec > 0) steps.push({ phase: 'inhale', label: 'Inhale', durationSec: pattern.inhaleSec });
  if (pattern.holdSec > 0) steps.push({ phase: 'hold', label: 'Hold', durationSec: pattern.holdSec });
  if (pattern.exhaleSec > 0) steps.push({ phase: 'exhale', label: 'Exhale', durationSec: pattern.exhaleSec });
  if (pattern.restSec && pattern.restSec > 0) {
    steps.push({ phase: 'rest', label: 'Rest', durationSec: pattern.restSec });
  }
  return steps.length > 0 ? steps : [{ phase: 'exhale', label: 'Exhale', durationSec: 4 }];
}

function getPhaseLabel(phase: BreathPhase): string {
  switch (phase) {
    case 'inhale':
      return 'Inhale';
    case 'hold':
      return 'Hold';
    case 'exhale':
      return 'Exhale';
    case 'rest':
      return 'Rest';
    case 'complete':
      return 'Complete';
    case 'idle':
    default:
      return 'Ready';
  }
}

export const BreathPacer: React.FC<BreathPacerProps> = ({
  pattern = DEFAULT_PATTERN,
  isActive = false,
  phase: controlledPhase,
  phaseProgress: controlledProgress,
  remainingSec: controlledRemainingSec,
  currentCycle: controlledCycle,
  totalCycles: controlledTotalCycles,
  sample = null,
  targetMidi = null,
  difficulty = 'standard',
  notation = 'note',
  keyRootMidi = 0,
  onPhaseChange,
  onComplete,
  cueText,
  size = 240,
  className = '',
}) => {
  const isControlled = controlledPhase !== undefined;
  const steps = buildSteps(pattern);
  const totalCycles = controlledTotalCycles ?? Math.max(1, pattern.cycles);

  const [internalState, setInternalState] = useState<{
    phase: BreathPhase;
    progress: number;
    remainingSec: number;
    cycle: number;
  }>({
    phase: 'idle',
    progress: 0,
    remainingSec: steps[0]?.durationSec ?? 4,
    cycle: 1,
  });

  const onPhaseChangeRef = useRef(onPhaseChange);
  const onCompleteRef = useRef(onComplete);
  onPhaseChangeRef.current = onPhaseChange;
  onCompleteRef.current = onComplete;

  useEffect(() => {
    if (isControlled) return;
    if (!isActive) {
      setInternalState({
        phase: 'idle',
        progress: 0,
        remainingSec: steps[0]?.durationSec ?? 4,
        cycle: 1,
      });
      return;
    }

    const cycleDurationSec = steps.reduce((acc, s) => acc + s.durationSec, 0);
    const totalDurationSec = cycleDurationSec * totalCycles;
    const startTs = performance.now();
    let rafId = 0;
    let lastNotifiedKey = '';

    const tick = (now: number) => {
      const elapsedSec = (now - startTs) / 1000;
      if (elapsedSec >= totalDurationSec) {
        setInternalState({
          phase: 'complete',
          progress: 1,
          remainingSec: 0,
          cycle: totalCycles,
        });
        if (lastNotifiedKey !== 'complete') {
          lastNotifiedKey = 'complete';
          onPhaseChangeRef.current?.('complete', totalCycles);
          onCompleteRef.current?.();
        }
        return;
      }

      const cycleIdx = Math.min(totalCycles - 1, Math.floor(elapsedSec / cycleDurationSec));
      const inCycleSec = elapsedSec - cycleIdx * cycleDurationSec;

      let acc = 0;
      let activeStep = steps[0];
      for (const step of steps) {
        if (inCycleSec < acc + step.durationSec) {
          activeStep = step;
          break;
        }
        acc += step.durationSec;
      }

      const stepElapsed = Math.max(0, inCycleSec - acc);
      const progress = clamp(stepElapsed / Math.max(0.001, activeStep.durationSec), 0, 1);
      const remainingSec = Math.max(0, activeStep.durationSec - stepElapsed);
      const cycleNum = cycleIdx + 1;

      const key = `${activeStep.phase}:${cycleNum}`;
      if (key !== lastNotifiedKey) {
        lastNotifiedKey = key;
        onPhaseChangeRef.current?.(activeStep.phase, cycleNum);
      }

      setInternalState({
        phase: activeStep.phase,
        progress,
        remainingSec,
        cycle: cycleNum,
      });

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [
    isControlled,
    isActive,
    pattern.inhaleSec,
    pattern.holdSec,
    pattern.exhaleSec,
    pattern.restSec,
    totalCycles,
  ]);

  const activePhase = isControlled ? controlledPhase : internalState.phase;
  const progress = clamp(
    isControlled ? (controlledProgress ?? 0) : internalState.progress,
    0,
    1,
  );
  const remainingSec = isControlled
    ? (controlledRemainingSec ?? 0)
    : internalState.remainingSec;
  const currentCycle = isControlled ? (controlledCycle ?? 1) : internalState.cycle;

  // Inner organic breath radius scale (smooth expansion on inhale, steady on hold, contraction on exhale)
  let breathScale = 0.58;
  if (activePhase === 'inhale') {
    breathScale = 0.56 + 0.34 * progress;
  } else if (activePhase === 'hold') {
    breathScale = 0.9;
  } else if (activePhase === 'exhale') {
    breathScale = 0.9 - 0.34 * progress;
  } else if (activePhase === 'rest') {
    breathScale = 0.56;
  } else if (activePhase === 'complete') {
    breathScale = 0.72;
  }

  // Live pitch sustain stability evaluation
  const voicedMidi =
    sample && sample.midi !== null && Number.isFinite(sample.midi)
      ? (sample.centerMidi ?? sample.midi)
      : null;

  let pitchCents: number | null = null;
  if (voicedMidi !== null) {
    if (targetMidi !== null && Number.isFinite(targetMidi)) {
      pitchCents = (voicedMidi - targetMidi) * 100;
    } else if (sample && sample.cents !== null) {
      pitchCents = sample.cents;
    } else {
      pitchCents = (voicedMidi - Math.round(voicedMidi)) * 100;
    }
  }
  const pitchStatus = centsToStatus(pitchCents, difficulty);
  const showPitchRing = sample !== null || targetMidi !== null;

  const center = size / 2;
  const outerPitchRadius = size / 2 - 8;
  const mainRadius = size / 2 - 20;
  const circumference = 2 * Math.PI * mainRadius;
  const dashOffset = circumference * (1 - progress);
  const innerRadius = (mainRadius - 14) * breathScale;

  const phaseStroke =
    activePhase === 'exhale'
      ? 'var(--pitch-good)'
      : activePhase === 'hold'
        ? 'var(--pitch-close)'
        : activePhase === 'rest' || activePhase === 'idle'
          ? 'var(--border-strong)'
          : 'var(--accent)';

  const innerFill =
    activePhase === 'exhale' ? 'var(--pitch-good-soft)' : 'var(--accent-subtle)';

  const pitchRingColor =
    pitchStatus === 'in-tune'
      ? 'var(--pitch-good)'
      : pitchStatus === 'close'
        ? 'var(--pitch-close)'
        : pitchStatus === 'off-pitch'
          ? 'var(--pitch-off)'
          : 'var(--border-subtle)';

  const displayCue = cueText ?? pattern.cueText;

  return (
    <section className={`breath-pacer ${className}`.trim()} aria-label="Breath and sustain pacer">
      <div className="breath-pacer-stage" style={{ width: size, height: size }}>
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
          {/* Optional outer pitch stability ring for sustain drills */}
          {showPitchRing && (
            <circle
              cx={center}
              cy={center}
              r={outerPitchRadius}
              fill="none"
              stroke={pitchRingColor}
              strokeWidth={pitchStatus === 'silent' ? 2 : 3.5}
              strokeDasharray={pitchStatus === 'silent' ? '4 6' : undefined}
              style={{ transition: 'stroke 120ms ease' }}
            />
          )}

          {/* Track ring */}
          <circle
            cx={center}
            cy={center}
            r={mainRadius}
            fill="none"
            stroke="var(--border-subtle)"
            strokeWidth={6}
          />

          {/* Animated inner breath volume circle */}
          <circle
            cx={center}
            cy={center}
            r={Math.max(24, innerRadius)}
            fill={innerFill}
            stroke={phaseStroke}
            strokeOpacity={0.35}
            strokeWidth={1.5}
          />

          {/* Main phase progress arc */}
          <circle
            cx={center}
            cy={center}
            r={mainRadius}
            fill="none"
            stroke={phaseStroke}
            strokeWidth={6}
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={activePhase === 'idle' ? circumference : dashOffset}
            transform={`rotate(-90 ${center} ${center})`}
          />
        </svg>

        <div className="breath-pacer-center">
          <span className="breath-pacer-cycle">
            Cycle {Math.min(currentCycle, totalCycles)} of {totalCycles}
          </span>
          <span className="breath-pacer-phase">{getPhaseLabel(activePhase)}</span>
          <span
            className={`breath-pacer-timer${activePhase === 'exhale' ? ' exhale' : ''}`}
            aria-live="off"
          >
            {activePhase === 'complete'
              ? 'Done'
              : `${Math.ceil(remainingSec)}s`}
          </span>

          {showPitchRing && (
            <span className="breath-pacer-pitch">
              {voicedMidi !== null
                ? `${formatMidiLabel(Math.round(voicedMidi), notation, keyRootMidi)} · ${
                    pitchStatus === 'in-tune'
                      ? 'Steady'
                      : pitchStatus === 'close'
                        ? 'Adjust'
                        : 'Drift'
                  }`
                : targetMidi !== null
                  ? `Hold ${formatMidiLabel(targetMidi, notation, keyRootMidi)}`
                  : 'Listening...'}
            </span>
          )}
        </div>
      </div>

      {displayCue && <p className="breath-pacer-cue">{displayCue}</p>}

      <div className="breath-pacer-steps" aria-label="Breath cycle phases">
        {steps.map((step) => (
          <span
            key={step.phase}
            className={`breath-pacer-step${activePhase === step.phase ? ' active' : ''}`}
          >
            <span>{step.label}</span>
            <span className="mono">{step.durationSec}s</span>
          </span>
        ))}
      </div>
    </section>
  );
};
