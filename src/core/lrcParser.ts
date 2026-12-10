/**
 * Cantio — LRC Timed Lyrics Parser, Serializer & Synchronizer.
 * Pure TypeScript, zero external dependencies.
 */

import type { LrcLine } from '../types/models';

export interface ParsedLrc {
  lines: LrcLine[];
  title?: string;
  artist?: string;
  offsetMs: number;
}

const TIMESTAMP_REGEX = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
const META_TAG_REGEX = /^\s*\[([a-zA-Z]+)\s*:\s*(.*?)\]\s*$/;
const INLINE_WORD_TAG_REGEX = /<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>/g;

function parseFractionToMs(fractionStr: string | undefined): number {
  if (!fractionStr) return 0;
  const num = Number.parseInt(fractionStr, 10);
  if (Number.isNaN(num)) return 0;
  if (fractionStr.length === 1) return num * 100;
  if (fractionStr.length === 2) return num * 10;
  return num;
}

/**
 * Parses standard and multi-timestamp LRC lyric strings.
 * Supports [mm:ss.xx], [mm:ss.xxx], [mm:ss], multiple timestamps per line,
 * and [ti:], [ar:], [offset:] metadata tags. Returns chronologically sorted lines.
 */
export function parseLrc(content: string): ParsedLrc {
  let title: string | undefined;
  let artist: string | undefined;
  let offsetMs = 0;

  const rawEntries: Array<{ rawTimeMs: number; text: string; order: number }> = [];
  let orderCounter = 0;

  const rawLines = content.split(/\r?\n/);

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    // Check for timestamp tags on this line first
    TIMESTAMP_REGEX.lastIndex = 0;
    const timestamps: number[] = [];
    let match: RegExpExecArray | null;
    while ((match = TIMESTAMP_REGEX.exec(trimmed)) !== null) {
      const minutes = Number.parseInt(match[1], 10);
      const seconds = Number.parseInt(match[2], 10);
      const fractionMs = parseFractionToMs(match[3]);
      timestamps.push(minutes * 60_000 + seconds * 1_000 + fractionMs);
    }

    if (timestamps.length > 0) {
      // Remove all timestamp tags and optional enhanced-LRC inline word tags
      TIMESTAMP_REGEX.lastIndex = 0;
      const text = trimmed
        .replace(TIMESTAMP_REGEX, '')
        .replace(INLINE_WORD_TAG_REGEX, '')
        .trim();

      if (text.length > 0) {
        for (const rawTimeMs of timestamps) {
          rawEntries.push({ rawTimeMs, text, order: orderCounter++ });
        }
      }
      continue;
    }

    // Check for metadata tag ([ti:...], [ar:...], [offset:...])
    const metaMatch = META_TAG_REGEX.exec(trimmed);
    if (metaMatch) {
      const key = metaMatch[1].toLowerCase();
      const value = metaMatch[2].trim();
      if (key === 'ti' && value) {
        title = value;
      } else if (key === 'ar' && value) {
        artist = value;
      } else if (key === 'offset' && value) {
        const parsedOffset = Number.parseInt(value, 10);
        if (Number.isFinite(parsedOffset)) {
          offsetMs = parsedOffset;
        }
      }
    }
  }

  // Apply global offset after full scan so [offset:] works regardless of placement
  const lines: LrcLine[] = rawEntries
    .map((entry) => ({
      timeMs: Math.max(0, Math.round(entry.rawTimeMs + offsetMs)),
      text: entry.text,
      order: entry.order,
    }))
    .sort((a, b) => (a.timeMs !== b.timeMs ? a.timeMs - b.timeMs : a.order - b.order))
    .map(({ timeMs, text }) => ({ timeMs, text }));

  return {
    lines,
    ...(title !== undefined ? { title } : {}),
    ...(artist !== undefined ? { artist } : {}),
    offsetMs,
  };
}

/** Formats milliseconds as [mm:ss.xx] (or [mm:ss.xxx] when non-multiple of 10ms). */
export function formatLrcTimestamp(timeMs: number): string {
  const clamped = Math.max(0, Math.round(timeMs));
  const minutes = Math.floor(clamped / 60_000);
  const seconds = Math.floor((clamped % 60_000) / 1_000);
  const ms = clamped % 1_000;

  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');

  if (ms % 10 === 0) {
    const cs = String(ms / 10).padStart(2, '0');
    return `[${mm}:${ss}.${cs}]`;
  }
  const mmm = String(ms).padStart(3, '0');
  return `[${mm}:${ss}.${mmm}]`;
}

/** Serializes timed LrcLine entries and optional title/artist metadata into LRC format. */
export function serializeLrc(
  lines: LrcLine[],
  metadata?: { title?: string; artist?: string }
): string {
  const output: string[] = [];

  if (metadata?.title) {
    output.push(`[ti:${metadata.title}]`);
  }
  if (metadata?.artist) {
    output.push(`[ar:${metadata.artist}]`);
  }

  const sorted = [...lines].sort((a, b) => a.timeMs - b.timeMs);
  for (const line of sorted) {
    const text = line.text.trim();
    if (!text) continue;
    output.push(`${formatLrcTimestamp(line.timeMs)}${text}`);
  }

  return output.join('\n');
}

/**
 * Finds the active lyric line index for `timeMs` using binary search.
 * Assumes `lines` is sorted chronologically by `timeMs`.
 * Returns -1 when `lines` is empty or `timeMs` precedes the first line.
 */
export function findActiveLrcLineIndex(lines: LrcLine[], timeMs: number): number {
  if (lines.length === 0 || timeMs < lines[0].timeMs) {
    return -1;
  }

  let lo = 0;
  let hi = lines.length - 1;
  let result = 0;

  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (lines[mid].timeMs <= timeMs) {
      result = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  return result;
}

/**
 * Pairs user-tapped timestamps with plain text lyric lines to create timed LrcLine[].
 */
export function buildTapSyncedLrc(rawLines: string[], timestampsMs: number[]): LrcLine[] {
  const cleanedLines = rawLines
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  const count = Math.min(cleanedLines.length, timestampsMs.length);
  const result: LrcLine[] = [];

  for (let i = 0; i < count; i++) {
    const rawTime = timestampsMs[i];
    if (!Number.isFinite(rawTime)) continue;
    result.push({
      timeMs: Math.max(0, Math.round(rawTime)),
      text: cleanedLines[i],
    });
  }

  return result.sort((a, b) => a.timeMs - b.timeMs);
}
