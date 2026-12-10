import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Waves } from 'lucide-react';
import type {
  DifficultyPreset,
  NoteEvent,
  PitchNotation,
  PitchSample,
  ReferencePitchPoint,
  ScaleType,
  VocalRange,
} from '../types/models';
import {
  centsToStatus,
  clamp,
  formatMidiLabel,
  formatTimeMs,
  isBlackKey,
  isScaleTone,
  isTonicTone,
  mod12,
} from './pitchFormat';
import './studio-components.css';

export type PitchHighwayMode = 'live-scroll' | 'highway' | 'review';

export interface PitchHighwayCanvasProps {
  pitchTrace: PitchSample[];
  currentTimeMs: number;
  targetNotes?: NoteEvent[];
  referenceContour?: ReferencePitchPoint[];
  minMidi?: number;
  maxMidi?: number;
  windowMs?: number;
  mode?: PitchHighwayMode;
  notation?: PitchNotation;
  keyRootMidi?: number;
  scaleType?: ScaleType;
  showInKeyShading?: boolean;
  difficulty?: DifficultyPreset;
  loopRangeMs?: [number, number] | null;
  totalDurationMs?: number;
  onSeek?: (timeMs: number) => void;
  height?: number;
  label?: string;
  vocalRange?: VocalRange | null;
  className?: string;
}

interface CanvasThemePalette {
  bg: string;
  gutterBg: string;
  borderSubtle: string;
  laneInKey: string;
  laneOutKey: string;
  laneTonic: string;
  gridLine: string;
  gridStrong: string;
  noteBlock: string;
  noteBlockBorder: string;
  noteBlockActive: string;
  playhead: string;
  label: string;
  labelStrong: string;
  refContour: string;
  accent: string;
  accentSubtle: string;
  pitchGood: string;
  pitchClose: string;
  pitchOff: string;
  textPrimary: string;
  textOnAccent: string;
  fontSans: string;
  fontMono: string;
  isLight: boolean;
}

const GUTTER_W = 58;
const PAD_Y = 12;

function readCanvasTheme(): CanvasThemePalette {
  const root = document.documentElement;
  const cs = getComputedStyle(root);
  const v = (name: string, fallback: string) => cs.getPropertyValue(name).trim() || fallback;
  const themeAttr = root.getAttribute('data-theme');
  const isLight = themeAttr === 'light';

  return {
    bg: v('--canvas-bg', isLight ? '#FBF9F5' : '#100F0E'),
    gutterBg: v('--bg-surface-2', isLight ? '#EFEAE0' : '#1B1917'),
    borderSubtle: v('--border-subtle', isLight ? 'rgba(30,27,24,0.09)' : 'rgba(243,239,232,0.08)'),
    laneInKey: v('--canvas-lane-in-key', isLight ? 'rgba(181,117,28,0.065)' : 'rgba(212,148,58,0.055)'),
    laneOutKey: v('--canvas-lane-out-key', isLight ? 'rgba(30,27,24,0.025)' : 'rgba(243,239,232,0.015)'),
    laneTonic: v('--canvas-lane-tonic', isLight ? 'rgba(181,117,28,0.13)' : 'rgba(212,148,58,0.12)'),
    gridLine: v('--canvas-grid-line', isLight ? 'rgba(30,27,24,0.075)' : 'rgba(243,239,232,0.06)'),
    gridStrong: v('--canvas-grid-strong', isLight ? 'rgba(30,27,24,0.16)' : 'rgba(243,239,232,0.14)'),
    noteBlock: v('--canvas-note-block', isLight ? 'rgba(181,117,28,0.22)' : 'rgba(212,148,58,0.26)'),
    noteBlockBorder: v('--canvas-note-block-border', isLight ? 'rgba(181,117,28,0.72)' : 'rgba(212,148,58,0.72)'),
    noteBlockActive: v('--canvas-note-block-active', isLight ? 'rgba(181,117,28,0.38)' : 'rgba(212,148,58,0.45)'),
    playhead: v('--canvas-playhead', isLight ? '#1E1B18' : '#F3EFE8'),
    label: v('--canvas-label', isLight ? '#746B60' : '#9C9488'),
    labelStrong: v('--canvas-label-strong', isLight ? '#1E1B18' : '#E6DFD3'),
    refContour: v('--canvas-ref-contour', isLight ? 'rgba(181,117,28,0.55)' : 'rgba(212,148,58,0.55)'),
    accent: v('--accent', isLight ? '#B5751C' : '#D4943A'),
    accentSubtle: v('--accent-subtle', isLight ? 'rgba(181,117,28,0.11)' : 'rgba(212,148,58,0.14)'),
    pitchGood: v('--pitch-good', isLight ? '#1F8F60' : '#34B37E'),
    pitchClose: v('--pitch-close', isLight ? '#C47F16' : '#E5A53D'),
    pitchOff: v('--pitch-off', isLight ? '#C9453B' : '#E05A4F'),
    textPrimary: v('--text-primary', isLight ? '#1E1B18' : '#F3EFE8'),
    textOnAccent: v('--text-on-accent', isLight ? '#FFFFFF' : '#161310'),
    fontSans: v('--font-sans', '-apple-system, BlinkMacSystemFont, system-ui, sans-serif'),
    fontMono: v('--font-mono', 'ui-monospace, SFMono-Regular, Menlo, monospace'),
    isLight,
  };
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function findReferenceMidiAtTime(
  timeMs: number,
  targetNotes?: NoteEvent[],
  referenceContour?: ReferencePitchPoint[],
): number | null {
  if (targetNotes && targetNotes.length > 0) {
    const graceMs = 55;
    // Fast binary search assuming startMs-sorted notes, scanning small neighborhood for overlap
    let lo = 0;
    let hi = targetNotes.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (targetNotes[mid].startMs <= timeMs + graceMs) {
        lo = mid;
      } else {
        hi = mid - 1;
      }
    }
    for (let i = Math.max(0, lo - 2); i <= Math.min(targetNotes.length - 1, lo + 1); i++) {
      const n = targetNotes[i];
      if (timeMs >= n.startMs - graceMs && timeMs <= n.startMs + n.durationMs + graceMs) {
        return n.midi;
      }
    }
  }

  if (referenceContour && referenceContour.length > 0) {
    // Binary search for closest reference point
    let lo = 0;
    let hi = referenceContour.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (referenceContour[mid].timeMs < timeMs) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    const right = referenceContour[lo];
    const left = lo > 0 ? referenceContour[lo - 1] : null;

    if (left && right && right.timeMs - left.timeMs <= 220 && timeMs >= left.timeMs && timeMs <= right.timeMs) {
      const ratio = (timeMs - left.timeMs) / Math.max(1, right.timeMs - left.timeMs);
      return left.midi + (right.midi - left.midi) * ratio;
    }
    if (right && Math.abs(right.timeMs - timeMs) <= 150) {
      return right.midi;
    }
    if (left && Math.abs(left.timeMs - timeMs) <= 150) {
      return left.midi;
    }
  }

  return null;
}

function computeDesiredMidiRange(params: {
  minMidi?: number;
  maxMidi?: number;
  mode: PitchHighwayMode;
  currentTimeMs: number;
  tStart: number;
  tEnd: number;
  targetNotes?: NoteEvent[];
  referenceContour?: ReferencePitchPoint[];
  pitchTrace: PitchSample[];
  vocalRange?: VocalRange | null;
}): [number, number] {
  const {
    minMidi,
    maxMidi,
    mode,
    tStart,
    tEnd,
    targetNotes,
    referenceContour,
    pitchTrace,
    vocalRange,
  } = params;

  if (minMidi !== undefined && maxMidi !== undefined && maxMidi > minMidi) {
    return [minMidi - 0.5, maxMidi + 0.5];
  }

  let lo = Infinity;
  let hi = -Infinity;

  const include = (m: number) => {
    if (!Number.isFinite(m)) return;
    if (m < lo) lo = m;
    if (m > hi) hi = m;
  };

  if (mode === 'review') {
    targetNotes?.forEach((n) => include(n.midi));
    referenceContour?.forEach((p) => include(p.midi));
    pitchTrace.forEach((s) => {
      if (s.midi !== null) include(s.midi);
    });
  } else {
    // Prefer target notes in or near the visible window
    if (targetNotes && targetNotes.length > 0) {
      let foundNear = false;
      for (const n of targetNotes) {
        if (n.startMs + n.durationMs >= tStart - 1500 && n.startMs <= tEnd + 2000) {
          include(n.midi);
          foundNear = true;
        }
      }
      if (!foundNear) {
        targetNotes.forEach((n) => include(n.midi));
      }
    }

    if (referenceContour && referenceContour.length > 0) {
      let foundNear = false;
      for (const p of referenceContour) {
        if (p.timeMs >= tStart - 1000 && p.timeMs <= tEnd + 1500) {
          include(p.midi);
          foundNear = true;
        }
      }
      if (!foundNear) {
        referenceContour.forEach((p) => include(p.midi));
      }
    }

    // Include recent voiced samples so singer never flies off-screen
    for (let i = pitchTrace.length - 1; i >= 0; i--) {
      const s = pitchTrace[i];
      if (s.timeMs < tStart - 500) break;
      if (s.midi !== null && s.timeMs <= tEnd + 500) {
        include(s.midi);
      }
    }

    if (!Number.isFinite(lo) && vocalRange) {
      include(vocalRange.lowMidi);
      include(vocalRange.highMidi);
    }
  }

  if (!Number.isFinite(lo) || !Number.isFinite(hi)) {
    lo = 52; // E3
    hi = 69; // A4
  }

  // Pad comfortably and enforce minimum span of 14 semitones (max 32 if auto)
  lo = Math.floor(lo) - 2.5;
  hi = Math.ceil(hi) + 2.5;
  const minSpan = 14;
  if (hi - lo < minSpan) {
    const mid = (lo + hi) / 2;
    lo = mid - minSpan / 2;
    hi = mid + minSpan / 2;
  }

  const finalLo = minMidi !== undefined ? minMidi - 0.5 : clamp(lo, 28, 92);
  const finalHi = maxMidi !== undefined ? maxMidi + 0.5 : clamp(hi, finalLo + 8, 100);
  return [finalLo, finalHi];
}

export const PitchHighwayCanvas: React.FC<PitchHighwayCanvasProps> = ({
  pitchTrace,
  currentTimeMs,
  targetNotes,
  referenceContour,
  minMidi,
  maxMidi,
  windowMs = 6000,
  mode = 'live-scroll',
  notation = 'note',
  keyRootMidi = 0,
  scaleType = 'major',
  showInKeyShading = true,
  difficulty = 'standard',
  loopRangeMs = null,
  totalDurationMs,
  onSeek,
  height = 300,
  label,
  vocalRange = null,
  className = '',
}) => {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [canvasWidth, setCanvasWidth] = useState(720);
  const [themeRevision, setThemeRevision] = useState(0);
  const themeRef = useRef<CanvasThemePalette | null>(null);
  const smoothedRangeRef = useRef<[number, number] | null>(null);
  const draggingRef = useRef(false);

  // Observe container resize for razor-sharp HiDPI canvas rendering
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const updateWidth = () => {
      const w = Math.floor(el.getBoundingClientRect().width);
      if (w > 0) setCanvasWidth(w);
    };
    updateWidth();

    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(updateWidth);
      observer.observe(el);
      return () => observer.disconnect();
    }
    window.addEventListener('resize', updateWidth);
    return () => window.removeEventListener('resize', updateWidth);
  }, []);

  // Re-read CSS custom properties automatically when [data-theme] changes
  useEffect(() => {
    themeRef.current = readCanvasTheme();
    setThemeRevision((r) => r + 1);

    const observer = new MutationObserver(() => {
      themeRef.current = readCanvasTheme();
      setThemeRevision((r) => r + 1);
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'class', 'style'],
    });
    return () => observer.disconnect();
  }, []);

  // Effective review duration
  const effectiveTotalDurationMs = useMemo(() => {
    let maxMs = totalDurationMs ?? 0;
    if (targetNotes && targetNotes.length > 0) {
      const last = targetNotes[targetNotes.length - 1];
      maxMs = Math.max(maxMs, last.startMs + last.durationMs + 400);
    }
    if (referenceContour && referenceContour.length > 0) {
      maxMs = Math.max(maxMs, referenceContour[referenceContour.length - 1].timeMs + 200);
    }
    if (pitchTrace.length > 0) {
      maxMs = Math.max(maxMs, pitchTrace[pitchTrace.length - 1].timeMs + 200);
    }
    return Math.max(maxMs, 1000);
  }, [totalDurationMs, targetNotes, referenceContour, pitchTrace]);

  // Compute time window [tStart, tEnd]
  const hasGuides = Boolean(
    (targetNotes && targetNotes.length > 0) ||
      (referenceContour && referenceContour.length > 0),
  );
  const playheadRatio =
    mode === 'highway' ? 0.28 : mode === 'live-scroll' ? (hasGuides ? 0.28 : 0.78) : 0;

  const { tStart, tEnd } = useMemo(() => {
    if (mode === 'review') {
      return { tStart: 0, tEnd: effectiveTotalDurationMs };
    }
    const span = Math.max(1500, windowMs);
    const start = currentTimeMs - span * playheadRatio;
    return { tStart: start, tEnd: start + span };
  }, [mode, effectiveTotalDurationMs, windowMs, currentTimeMs, playheadRatio]);

  // Latest active vibrato readout for overlay chip
  const activeVibrato = useMemo(() => {
    if (pitchTrace.length === 0) return null;
    // Inspect last voiced sample near currentTimeMs
    for (let i = pitchTrace.length - 1; i >= 0; i--) {
      const s = pitchTrace[i];
      if (mode === 'review' && s.timeMs > currentTimeMs + 150) continue;
      if (Math.abs(s.timeMs - currentTimeMs) > 600 && mode !== 'live-scroll') break;
      if (s.midi !== null) {
        if (s.vibratoHz && s.vibratoHz > 0) {
          return { hz: s.vibratoHz, cents: s.vibratoCents ?? null };
        }
        return null;
      }
    }
    return null;
  }, [pitchTrace, currentTimeMs, mode]);

  // Scrubbing interaction for review / highway modes
  const seekFromClientX = useCallback(
    (clientX: number) => {
      if (!onSeek || !canvasRef.current) return;
      const rect = canvasRef.current.getBoundingClientRect();
      const plotW = Math.max(1, rect.width - GUTTER_W);
      const relX = clamp((clientX - rect.left - GUTTER_W) / plotW, 0, 1);
      const nextMs = tStart + relX * (tEnd - tStart);
      const clampedMs =
        mode === 'review'
          ? clamp(nextMs, 0, effectiveTotalDurationMs)
          : Math.max(0, nextMs);
      onSeek(Math.round(clampedMs));
    },
    [onSeek, tStart, tEnd, mode, effectiveTotalDurationMs],
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!onSeek) return;
    draggingRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    seekFromClientX(e.clientX);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!draggingRef.current) return;
    seekFromClientX(e.clientX);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  // Main 60fps Canvas 2D renderer
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;

    const renderFrame = () => {
      const palette = themeRef.current ?? readCanvasTheme();
      themeRef.current = palette;

      const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
      const cssW = Math.max(200, canvasWidth);
      const cssH = Math.max(140, height);

      if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
        canvas.width = Math.round(cssW * dpr);
        canvas.height = Math.round(cssH * dpr);
      }

      ctx.save();
      ctx.scale(dpr, dpr);

      const plotW = Math.max(1, cssW - GUTTER_W);
      const plotH = Math.max(1, cssH - PAD_Y * 2);

      // Desired vertical MIDI range + smooth camera lerp
      const desired = computeDesiredMidiRange({
        minMidi,
        maxMidi,
        mode,
        currentTimeMs,
        tStart,
        tEnd,
        targetNotes,
        referenceContour,
        pitchTrace,
        vocalRange,
      });

      let needsMoreFrames = false;
      if (
        !smoothedRangeRef.current ||
        mode === 'review' ||
        (minMidi !== undefined && maxMidi !== undefined)
      ) {
        smoothedRangeRef.current = desired;
      } else {
        const [curLo, curHi] = smoothedRangeRef.current;
        const nextLo = curLo + (desired[0] - curLo) * 0.16;
        const nextHi = curHi + (desired[1] - curHi) * 0.16;
        if (Math.abs(desired[0] - nextLo) > 0.03 || Math.abs(desired[1] - nextHi) > 0.03) {
          needsMoreFrames = true;
          smoothedRangeRef.current = [nextLo, nextHi];
        } else {
          smoothedRangeRef.current = desired;
        }
      }

      const [viewMinMidi, viewMaxMidi] = smoothedRangeRef.current;
      const midiSpan = Math.max(4, viewMaxMidi - viewMinMidi);
      const rowH = plotH / midiSpan;
      const timeSpan = Math.max(1, tEnd - tStart);

      const timeToX = (ms: number) => GUTTER_W + ((ms - tStart) / timeSpan) * plotW;
      const midiToY = (m: number) => PAD_Y + ((viewMaxMidi - m) / midiSpan) * plotH;

      // 1. Canvas Background
      ctx.fillStyle = palette.bg;
      ctx.fillRect(0, 0, cssW, cssH);

      // 2. Horizontal Piano-Key & Scale Lanes (clipped to plot area)
      ctx.save();
      ctx.beginPath();
      ctx.rect(GUTTER_W, 0, plotW, cssH);
      ctx.clip();

      const firstMidi = Math.floor(viewMinMidi);
      const lastMidi = Math.ceil(viewMaxMidi);

      for (let m = firstMidi; m <= lastMidi; m++) {
        const yCenter = midiToY(m);
        const yTop = yCenter - rowH / 2;
        const black = isBlackKey(m);
        const inScale = showInKeyShading && isScaleTone(m, keyRootMidi, scaleType);
        const tonic = showInKeyShading && isTonicTone(m, keyRootMidi);

        if (tonic) {
          ctx.fillStyle = palette.laneTonic;
          ctx.fillRect(GUTTER_W, yTop, plotW, rowH);
        } else if (inScale) {
          ctx.fillStyle = palette.laneInKey;
          ctx.fillRect(GUTTER_W, yTop, plotW, rowH);
        } else if (black) {
          ctx.fillStyle = palette.isLight
            ? 'rgba(30, 27, 24, 0.035)'
            : 'rgba(0, 0, 0, 0.24)';
          ctx.fillRect(GUTTER_W, yTop, plotW, rowH);
        } else {
          ctx.fillStyle = palette.laneOutKey;
          ctx.fillRect(GUTTER_W, yTop, plotW, rowH);
        }

        // Subtle horizontal lane centerline
        ctx.strokeStyle = mod12(m) === 0 || tonic ? palette.gridStrong : palette.gridLine;
        ctx.lineWidth = mod12(m) === 0 ? 1 : 0.75;
        ctx.beginPath();
        ctx.moveTo(GUTTER_W, Math.round(yCenter) + 0.5);
        ctx.lineTo(cssW, Math.round(yCenter) + 0.5);
        ctx.stroke();
      }

      // 3. Subtle Time Reference Ticks (clean bottom markers, not a busy grid)
      const stepMs =
        timeSpan > 60000 ? 10000 : timeSpan > 20000 ? 5000 : timeSpan > 9000 ? 2000 : 1000;
      const firstTick = Math.ceil(Math.max(0, tStart) / stepMs) * stepMs;
      ctx.font = `500 10px ${palette.fontMono}`;
      ctx.fillStyle = palette.label;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';

      for (let t = firstTick; t <= tEnd; t += stepMs) {
        const x = Math.round(timeToX(t)) + 0.5;
        ctx.strokeStyle = palette.gridLine;
        ctx.lineWidth = 0.75;
        ctx.beginPath();
        ctx.moveTo(x, cssH - 18);
        ctx.lineTo(x, cssH);
        ctx.stroke();
        if (x > GUTTER_W + 24 && x < cssW - 24) {
          ctx.fillText(formatTimeMs(t), x, cssH - 4);
        }
      }

      // 4. Optional A-B Loop Region
      if (loopRangeMs && loopRangeMs[1] > loopRangeMs[0]) {
        const lx1 = timeToX(loopRangeMs[0]);
        const lx2 = timeToX(loopRangeMs[1]);
        const clampedX1 = Math.max(GUTTER_W, lx1);
        const clampedX2 = Math.min(cssW, lx2);
        if (clampedX2 > clampedX1) {
          ctx.fillStyle = palette.accentSubtle;
          ctx.fillRect(clampedX1, 0, clampedX2 - clampedX1, cssH);

          ctx.strokeStyle = palette.accent;
          ctx.lineWidth = 1.5;
          if (lx1 >= GUTTER_W && lx1 <= cssW) {
            ctx.beginPath();
            ctx.moveTo(lx1, 0);
            ctx.lineTo(lx1, cssH);
            ctx.stroke();
            ctx.fillStyle = palette.accent;
            drawRoundedRect(ctx, lx1 + 3, 6, 16, 15, 3);
            ctx.fill();
            ctx.fillStyle = palette.textOnAccent;
            ctx.font = `700 10px ${palette.fontMono}`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText('A', lx1 + 11, 13.5);
          }
          if (lx2 >= GUTTER_W && lx2 <= cssW) {
            ctx.beginPath();
            ctx.moveTo(lx2, 0);
            ctx.lineTo(lx2, cssH);
            ctx.stroke();
            ctx.fillStyle = palette.accent;
            drawRoundedRect(ctx, lx2 - 19, 6, 16, 15, 3);
            ctx.fill();
            ctx.fillStyle = palette.textOnAccent;
            ctx.font = `700 10px ${palette.fontMono}`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText('B', lx2 - 11, 13.5);
          }
        }
      }

      // 5. Reference Pitch Contour (for audio-only tracks)
      if (referenceContour && referenceContour.length > 1) {
        const drawContourPass = (strokeStyle: string, lineWidth: number, alpha: number) => {
          ctx.save();
          ctx.globalAlpha = alpha;
          ctx.strokeStyle = strokeStyle;
          ctx.lineWidth = lineWidth;
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          ctx.beginPath();
          let started = false;
          let prevPt: ReferencePitchPoint | null = null;

          for (let i = 0; i < referenceContour.length; i++) {
            const pt = referenceContour[i];
            if (pt.timeMs < tStart - 250) {
              prevPt = pt;
              continue;
            }
            if (pt.timeMs > tEnd + 250) break;

            const x = timeToX(pt.timeMs);
            const y = midiToY(pt.midi);
            const broken =
              !started ||
              !prevPt ||
              pt.timeMs - prevPt.timeMs > 240 ||
              Math.abs(pt.midi - prevPt.midi) > 10;

            if (broken) {
              ctx.moveTo(x, y);
              started = true;
            } else {
              ctx.lineTo(x, y);
            }
            prevPt = pt;
          }
          ctx.stroke();
          ctx.restore();
        };

        // Soft studio guide ribbon + crisp center hairline
        drawContourPass(palette.refContour, Math.max(8, Math.min(14, rowH * 0.65)), 0.24);
        drawContourPass(palette.refContour, 1.75, 0.72);
      }

      // 6. Target NoteEvent Bars
      if (targetNotes && targetNotes.length > 0) {
        const barH = clamp(rowH * 0.78, 10, 26);
        const radius = Math.min(6, barH / 2);

        for (let i = 0; i < targetNotes.length; i++) {
          const note = targetNotes[i];
          const noteEnd = note.startMs + note.durationMs;
          if (noteEnd < tStart || note.startMs > tEnd) continue;

          const x1 = timeToX(note.startMs);
          const x2 = timeToX(noteEnd);
          const w = Math.max(4, x2 - x1);
          const y = midiToY(note.midi) - barH / 2;

          const isActive = currentTimeMs >= note.startMs && currentTimeMs <= noteEnd;

          drawRoundedRect(ctx, x1, y, w, barH, radius);
          ctx.fillStyle = isActive ? palette.noteBlockActive : palette.noteBlock;
          ctx.fill();

          ctx.strokeStyle = isActive ? palette.accent : palette.noteBlockBorder;
          ctx.lineWidth = isActive ? 1.6 : 1;
          ctx.stroke();

          // Syllable lyric or compact pitch label inside bar
          if (w >= 26) {
            const insideText =
              note.lyric?.trim() || formatMidiLabel(note.midi, notation, keyRootMidi);
            ctx.save();
            drawRoundedRect(ctx, x1 + 3, y, Math.max(0, w - 6), barH, radius);
            ctx.clip();
            ctx.font = `600 ${barH >= 18 ? 11 : 10}px ${palette.fontSans}`;
            ctx.fillStyle = palette.textPrimary;
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            ctx.fillText(insideText, x1 + 7, y + barH / 2 + 0.5);
            ctx.restore();
          }
        }
      }

      // 7. User's Sung Pitch Trace (segment-by-segment accuracy color coding)
      let activeDotSample: {
        x: number;
        y: number;
        midi: number;
        color: string;
      } | null = null;
      let bestDotDist = Infinity;

      if (pitchTrace.length > 0) {
        const resolveColor = (sample: PitchSample): string => {
          const sungMidi = sample.centerMidi ?? sample.midi;
          if (sungMidi === null) return palette.accent;
          const refMidi = findReferenceMidiAtTime(sample.timeMs, targetNotes, referenceContour);
          if (refMidi === null) {
            return palette.accent;
          }
          const centsErr = (sungMidi - refMidi) * 100;
          const status = centsToStatus(centsErr, difficulty);
          if (status === 'in-tune') return palette.pitchGood;
          if (status === 'close') return palette.pitchClose;
          return palette.pitchOff;
        };

        let prevSample: PitchSample | null = null;
        let prevX = 0;
        let prevY = 0;

        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';

        for (let i = 0; i < pitchTrace.length; i++) {
          const s = pitchTrace[i];
          if (s.timeMs < tStart - 250) {
            prevSample = s.midi !== null ? s : null;
            if (prevSample && prevSample.midi !== null) {
              prevX = timeToX(prevSample.timeMs);
              prevY = midiToY(prevSample.midi);
            }
            continue;
          }
          if (s.timeMs > tEnd + 250) break;

          if (s.midi === null || !Number.isFinite(s.midi)) {
            prevSample = null;
            continue;
          }

          const x = timeToX(s.timeMs);
          const y = midiToY(s.midi);
          const segColor = resolveColor(s);

          // Track closest voiced sample to playhead for active indicator dot
          const distToPlayhead = Math.abs(s.timeMs - currentTimeMs);
          if (distToPlayhead < bestDotDist && distToPlayhead <= 260) {
            bestDotDist = distToPlayhead;
            // In freeform mode, give the active dot semantic nearest-semitone tuning color
            let dotColor = segColor;
            if (!hasGuides && s.cents !== null) {
              const freeStatus = centsToStatus(s.cents, difficulty);
              dotColor =
                freeStatus === 'in-tune'
                  ? palette.pitchGood
                  : freeStatus === 'close'
                    ? palette.pitchClose
                    : palette.pitchOff;
            }
            activeDotSample = { x, y, midi: s.midi, color: dotColor };
          }

          if (
            prevSample &&
            prevSample.midi !== null &&
            s.timeMs - prevSample.timeMs <= 190 &&
            Math.abs(s.midi - prevSample.midi) <= 9
          ) {
            // Subtle readability halo
            ctx.save();
            ctx.globalAlpha = 0.16;
            ctx.strokeStyle = segColor;
            ctx.lineWidth = 6.5;
            ctx.beginPath();
            ctx.moveTo(prevX, prevY);
            ctx.lineTo(x, y);
            ctx.stroke();
            ctx.restore();

            // Crisp primary vocal pitch line
            ctx.strokeStyle = segColor;
            ctx.lineWidth = 2.75;
            ctx.beginPath();
            ctx.moveTo(prevX, prevY);
            ctx.lineTo(x, y);
            ctx.stroke();
          } else {
            // Isolated single voiced frame dot
            ctx.fillStyle = segColor;
            ctx.beginPath();
            ctx.arc(x, y, 2, 0, Math.PI * 2);
            ctx.fill();
          }

          prevSample = s;
          prevX = x;
          prevY = y;
        }
      }

      // 8. Playhead Line & Top Handle
      const playheadX = Math.round(timeToX(currentTimeMs)) + 0.5;
      if (playheadX >= GUTTER_W && playheadX <= cssW) {
        ctx.strokeStyle = palette.playhead;
        ctx.globalAlpha = 0.85;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(playheadX, 0);
        ctx.lineTo(playheadX, cssH);
        ctx.stroke();

        // Subtle studio triangle head at top of playhead
        ctx.fillStyle = palette.playhead;
        ctx.beginPath();
        ctx.moveTo(playheadX - 5, 0);
        ctx.lineTo(playheadX + 5, 0);
        ctx.lineTo(playheadX, 7);
        ctx.closePath();
        ctx.fill();
        ctx.globalAlpha = 1;
      }

      // 9. Active Live Pitch Dot at Playhead
      if (activeDotSample) {
        const { x, y, midi, color } = activeDotSample;
        ctx.save();
        ctx.globalAlpha = 0.24;
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(x, y, 10, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(x, y, 5, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = palette.bg;
        ctx.lineWidth = 1.5;
        ctx.stroke();

        // Small crisp note tag next to live dot
        const noteTag = formatMidiLabel(Math.round(midi), notation, keyRootMidi);
        ctx.font = `600 10px ${palette.fontMono}`;
        const tagW = Math.max(28, ctx.measureText(noteTag).width + 10);
        const tagH = 17;
        const placeLeft = x + 12 + tagW > cssW - 8;
        const tagX = placeLeft ? x - 12 - tagW : x + 12;
        const tagY = clamp(y - tagH / 2, 6, cssH - tagH - 6);

        drawRoundedRect(ctx, tagX, tagY, tagW, tagH, 4);
        ctx.fillStyle = palette.gutterBg;
        ctx.fill();
        ctx.strokeStyle = color;
        ctx.lineWidth = 1;
        ctx.stroke();

        ctx.fillStyle = palette.textPrimary;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(noteTag, tagX + tagW / 2, tagY + tagH / 2 + 0.5);
      }

      ctx.restore(); // End plot area clip

      // 10. Left Pitch Gutter (drawn on top so scrolled graphics clip cleanly under it)
      ctx.fillStyle = palette.gutterBg;
      ctx.fillRect(0, 0, GUTTER_W, cssH);

      ctx.strokeStyle = palette.borderSubtle;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(GUTTER_W - 0.5, 0);
      ctx.lineTo(GUTTER_W - 0.5, cssH);
      ctx.stroke();

      const labelSkipBlack = rowH < 13.5;
      const labelOnlyMajor = rowH < 9.5;

      for (let m = firstMidi; m <= lastMidi; m++) {
        const yCenter = midiToY(m);
        if (yCenter < 8 || yCenter > cssH - 8) continue;

        const black = isBlackKey(m);
        const isC = mod12(m) === 0;
        const tonic = showInKeyShading && isTonicTone(m, keyRootMidi);

        // Mini piano key pip along right edge of gutter
        const pipH = Math.max(2, rowH - 2);
        ctx.fillStyle = black
          ? palette.isLight
            ? 'rgba(30, 27, 24, 0.45)'
            : 'rgba(10, 9, 8, 0.85)'
          : tonic
            ? palette.accent
            : palette.isLight
              ? 'rgba(30, 27, 24, 0.1)'
              : 'rgba(243, 239, 232, 0.14)';
        ctx.fillRect(GUTTER_W - 5, yCenter - pipH / 2, 4, pipH);

        if (labelOnlyMajor && !isC && !tonic) continue;
        if (labelSkipBlack && black && !tonic) continue;

        const text = formatMidiLabel(m, notation, keyRootMidi);
        ctx.font = `${isC || tonic ? '650' : '500'} 10.5px ${palette.fontMono}`;
        ctx.fillStyle = tonic
          ? palette.accent
          : isC
            ? palette.labelStrong
            : palette.label;
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, GUTTER_W - 10, yCenter + 0.5);
      }

      ctx.restore();

      if (needsMoreFrames) {
        rafId = requestAnimationFrame(renderFrame);
      }
    };

    rafId = requestAnimationFrame(renderFrame);
    return () => cancelAnimationFrame(rafId);
  }, [
    canvasWidth,
    height,
    themeRevision,
    pitchTrace,
    currentTimeMs,
    targetNotes,
    referenceContour,
    minMidi,
    maxMidi,
    mode,
    tStart,
    tEnd,
    notation,
    keyRootMidi,
    scaleType,
    showInKeyShading,
    difficulty,
    loopRangeMs,
    vocalRange,
    hasGuides,
  ]);

  const scrubbable = Boolean(onSeek);

  return (
    <div
      ref={wrapRef}
      className={`pitch-highway-wrap ${className}`.trim()}
      style={{ height }}
    >
      <canvas
        ref={canvasRef}
        className={`pitch-highway-canvas${scrubbable ? ' scrubbable' : ''}`}
        aria-label={label ? `Pitch highway: ${label}` : 'Real-time pitch highway'}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      />

      {(label || activeVibrato) && (
        <div className="pitch-highway-overlay-top">
          <div>
            {label && <span className="pitch-highway-chip">{label}</span>}
          </div>
          {activeVibrato && (
            <span className="pitch-highway-chip pitch-highway-vibrato">
              <Waves size={12} />
              Vibrato {activeVibrato.hz.toFixed(1)} Hz
              {activeVibrato.cents ? ` · ±${Math.round(activeVibrato.cents / 2)}¢` : ''}
            </span>
          )}
        </div>
      )}

      {scrubbable && mode === 'review' && (
        <span className="pitch-highway-scrub-hint">Click or drag to scrub</span>
      )}
    </div>
  );
};
