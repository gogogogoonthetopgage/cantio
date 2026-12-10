/**
 * Cantio — Pure TypeScript Standard MIDI File (.mid) Format 0 & Format 1 Parser.
 * Zero external dependencies. Parses tempo maps, multi-track note events, running status,
 * percussion channels, lyrics/text meta events, and recommends the vocal melody track.
 */

import type {
  LrcLine,
  MidiTrackInfo,
  NoteEvent,
  ParsedMidi,
  ScaleType,
  SkillLevel,
  SongDefinition,
} from '../types/models';
import { SCALE_INTERVALS } from './musicTheory';

const DEFAULT_US_PER_QUARTER = 500_000; // 120 BPM
const PERCUSSION_CHANNEL = 9; // MIDI Channel 10 (0-indexed 9)

interface TempoChange {
  tick: number;
  usPerQuarter: number;
}

interface TempoSegment {
  startTick: number;
  startMs: number;
  usPerQuarter: number;
}

interface RawNote {
  midi: number;
  startTick: number;
  endTick: number;
  velocity: number;
  channel: number;
}

interface RawLyricEvent {
  tick: number;
  text: string;
  isLyricMeta: boolean;
  trackIndex: number;
}

interface RawTrack {
  index: number;
  name: string;
  notes: RawNote[];
  channels: Set<number>;
}

const VOCAL_NAME_REGEX =
  /\b(vocal|vox|voice|melody|lead|singer|soprano|alto|tenor|baritone|lyrics|main|choir|solo)\b/i;
const NON_VOCAL_NAME_REGEX =
  /\b(bass|drum|perc|kit|chord|pad|string|organ|accompan|backing|rhythm|click|metro|fx|sfx|piano\s*lh|left\s*hand)\b/i;

function readUint16BE(data: Uint8Array, offset: number): number {
  return ((data[offset] << 8) | data[offset + 1]) >>> 0;
}

function readUint32BE(data: Uint8Array, offset: number): number {
  return (
    ((data[offset] << 24) |
      (data[offset + 1] << 16) |
      (data[offset + 2] << 8) |
      data[offset + 3]) >>>
    0
  );
}

function readAscii(data: Uint8Array, offset: number, length: number): string {
  let out = '';
  const end = Math.min(data.length, offset + length);
  for (let i = offset; i < end; i++) {
    out += String.fromCharCode(data[i]);
  }
  return out;
}

function decodeTextBytes(bytes: Uint8Array): string {
  if (typeof TextDecoder !== 'undefined') {
    try {
      return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    } catch {
      // Fall through to Latin-1 decoding
    }
  }
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += String.fromCharCode(bytes[i]);
  }
  return out;
}

function readVLQ(
  data: Uint8Array,
  startOffset: number,
  limit: number
): { value: number; nextOffset: number } {
  let value = 0;
  let offset = startOffset;
  let bytesRead = 0;

  while (offset < limit && bytesRead < 4) {
    const byte = data[offset++];
    value = (value << 7) | (byte & 0x7f);
    bytesRead++;
    if ((byte & 0x80) === 0) break;
  }

  return { value, nextOffset: offset };
}

function buildTempoSegments(
  changes: TempoChange[],
  ticksPerQuarter: number
): TempoSegment[] {
  const sorted = [...changes].sort((a, b) => a.tick - b.tick);
  // Deduplicate same-tick tempo events (keep last at each tick)
  const deduped: TempoChange[] = [];
  for (const ch of sorted) {
    if (deduped.length > 0 && deduped[deduped.length - 1].tick === ch.tick) {
      deduped[deduped.length - 1] = ch;
    } else {
      deduped.push(ch);
    }
  }

  if (deduped.length === 0 || deduped[0].tick > 0) {
    deduped.unshift({ tick: 0, usPerQuarter: DEFAULT_US_PER_QUARTER });
  }

  const segments: TempoSegment[] = [];
  let currentMs = 0;

  for (let i = 0; i < deduped.length; i++) {
    const curr = deduped[i];
    if (i > 0) {
      const prev = deduped[i - 1];
      const deltaTicks = curr.tick - prev.tick;
      currentMs += (deltaTicks * prev.usPerQuarter) / (ticksPerQuarter * 1000);
    }
    segments.push({
      startTick: curr.tick,
      startMs: currentMs,
      usPerQuarter: curr.usPerQuarter,
    });
  }

  return segments;
}

function tickToMs(
  tick: number,
  segments: TempoSegment[],
  ticksPerQuarter: number
): number {
  let lo = 0;
  let hi = segments.length - 1;
  let idx = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (segments[mid].startTick <= tick) {
      idx = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  const seg = segments[idx];
  return (
    seg.startMs +
    ((tick - seg.startTick) * seg.usPerQuarter) / (ticksPerQuarter * 1000)
  );
}

function computePolyphonyRatio(notes: NoteEvent[]): number {
  if (notes.length <= 1) return 0;
  const sorted = [...notes].sort((a, b) => a.startMs - b.startMs);
  let overlappingCount = 0;
  let activeEnd = sorted[0].startMs + sorted[0].durationMs;

  for (let i = 1; i < sorted.length; i++) {
    const curr = sorted[i];
    // Overlap by more than 40ms indicates genuine polyphony/chords rather than legato overlap
    if (curr.startMs < activeEnd - 40) {
      overlappingCount++;
    }
    activeEnd = Math.max(activeEnd, curr.startMs + curr.durationMs);
  }

  return overlappingCount / (sorted.length - 1);
}

function scoreVocalTrackCandidate(
  track: MidiTrackInfo,
  notes: NoteEvent[],
  hasTrackLyrics: boolean
): number {
  if (track.isPercussion || notes.length === 0) {
    return -10_000;
  }

  let score = 0;

  // 1. Track name heuristic
  if (VOCAL_NAME_REGEX.test(track.name)) {
    score += 45;
  }
  if (NON_VOCAL_NAME_REGEX.test(track.name)) {
    score -= 25;
  }

  // 2. Lyrics attached to this track
  if (hasTrackLyrics) {
    score += 25;
  }

  // 3. Vocal pitch range fit (MIDI 45..84 = A2..C6)
  const inRangeCount = notes.filter((n) => n.midi >= 45 && n.midi <= 84).length;
  const inRangeRatio = inRangeCount / notes.length;
  score += inRangeRatio * 20;

  const sortedMidis = notes.map((n) => n.midi).sort((a, b) => a - b);
  const medianMidi = sortedMidis[Math.floor(sortedMidis.length / 2)];
  if (medianMidi >= 52 && medianMidi <= 79) {
    score += 12;
  } else if (medianMidi < 45) {
    score -= 25; // Likely bass line
  } else if (medianMidi > 88) {
    score -= 15; // High piccolo/bells
  }

  // 4. Monophonic melodic character (melodies overlap rarely; chord pads overlap constantly)
  const polyRatio = computePolyphonyRatio(notes);
  score += (1 - polyRatio) * 30;

  // 5. Reasonable melodic density & duration
  if (notes.length >= 4) {
    score += Math.min(10, Math.log2(notes.length) * 2);
  }
  const avgDur =
    notes.reduce((sum, n) => sum + n.durationMs, 0) / notes.length;
  if (avgDur >= 150 && avgDur <= 2200) {
    score += 6;
  }

  return score;
}

function buildLyricsFromEvents(
  rawEvents: RawLyricEvent[],
  segments: TempoSegment[],
  ticksPerQuarter: number
): LrcLine[] {
  const lyricMetaEvents = rawEvents.filter((e) => e.isLyricMeta);
  const sourceEvents =
    lyricMetaEvents.length > 0
      ? lyricMetaEvents
      : rawEvents.filter((e) => {
          const t = e.text.trim();
          // Skip common MIDI karaoke header tags in Text events
          return (
            t.length > 0 &&
            !t.startsWith('@') &&
            !/^copyright/i.test(t)
          );
        });

  if (sourceEvents.length === 0) return [];

  const timed = sourceEvents
    .map((e) => ({
      timeMs: Math.round(tickToMs(e.tick, segments, ticksPerQuarter)),
      text: e.text,
    }))
    .sort((a, b) => a.timeMs - b.timeMs);

  const lines: LrcLine[] = [];
  let currentLineText = '';
  let currentLineStartMs = timed[0].timeMs;
  let prevEventMs = timed[0].timeMs;

  const flushLine = () => {
    const cleaned = currentLineText.replace(/\s+/g, ' ').trim();
    if (cleaned.length > 0) {
      lines.push({ timeMs: currentLineStartMs, text: cleaned });
    }
    currentLineText = '';
  };

  for (const ev of timed) {
    let text = ev.text;
    const startsNewLine =
      text.startsWith('\n') ||
      text.startsWith('\r') ||
      text.startsWith('/') ||
      text.startsWith('\\');

    text = text.replace(/^[\r\n/\\]+/, '').replace(/[\r\n]+/g, ' ');

    const timeGap = ev.timeMs - prevEventMs;
    const tooLong = currentLineText.length >= 48 && !text.startsWith('-');

    if (
      currentLineText.length > 0 &&
      (startsNewLine || timeGap > 1800 || tooLong)
    ) {
      flushLine();
      currentLineStartMs = ev.timeMs;
    } else if (currentLineText.length === 0) {
      currentLineStartMs = ev.timeMs;
    }

    if (text.length > 0) {
      if (
        currentLineText.length > 0 &&
        !currentLineText.endsWith(' ') &&
        !currentLineText.endsWith('-') &&
        !text.startsWith(' ') &&
        !text.startsWith('-') &&
        !/^[,.;!?']/.test(text)
      ) {
        currentLineText += ' ';
      }
      currentLineText += text;
    }
    prevEventMs = ev.timeMs;
  }
  flushLine();

  return lines;
}

function attachSyllablesToNotes(
  notes: NoteEvent[],
  rawEvents: RawLyricEvent[],
  segments: TempoSegment[],
  ticksPerQuarter: number
): void {
  const syllableEvents = rawEvents
    .filter((e) => e.isLyricMeta)
    .map((e) => ({
      timeMs: Math.round(tickToMs(e.tick, segments, ticksPerQuarter)),
      text: e.text.replace(/^[\r\n/\\]+/, '').trim(),
    }))
    .filter((e) => e.text.length > 0);

  if (syllableEvents.length === 0 || notes.length === 0) return;

  for (const syl of syllableEvents) {
    let closestNote: NoteEvent | null = null;
    let bestDiff = 90;
    for (const n of notes) {
      const diff = Math.abs(n.startMs - syl.timeMs);
      if (diff < bestDiff && !n.lyric) {
        bestDiff = diff;
        closestNote = n;
      }
    }
    if (closestNote) {
      closestNote.lyric = syl.text;
    }
  }
}

function stripFileExtension(filename: string): string {
  return filename.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ').trim();
}

/**
 * Parses a Standard MIDI File (.mid) Format 0 or Format 1 binary buffer into structured tracks,
 * tempo-resolved NoteEvent lists, lyrics, percussion flags, and a recommended vocal track index.
 */
export function parseMidiFile(data: Uint8Array, filename?: string): ParsedMidi {
  if (data.length < 14) {
    throw new Error('Invalid MIDI file: buffer too short for MThd header.');
  }

  const headerTag = readAscii(data, 0, 4);
  if (headerTag !== 'MThd') {
    throw new Error(`Invalid MIDI file: expected "MThd" header, got "${headerTag}".`);
  }

  const headerLen = readUint32BE(data, 4);
  if (headerLen < 6 || 8 + headerLen > data.length) {
    throw new Error('Invalid MIDI file: malformed MThd header length.');
  }

  const format = readUint16BE(data, 8);
  const declaredTrackCount = readUint16BE(data, 10);
  const rawDivision = readUint16BE(data, 12);

  // Determine ticksPerQuarter (handle both PPQ and SMPTE time division)
  let ticksPerQuarter: number;
  if ((rawDivision & 0x8000) === 0) {
    ticksPerQuarter = Math.max(1, rawDivision);
  } else {
    const fpsByte = (rawDivision >> 8) & 0xff;
    const fps = fpsByte > 127 ? 256 - fpsByte : fpsByte;
    const ticksPerFrame = rawDivision & 0xff;
    ticksPerQuarter = Math.max(1, Math.round((fps * ticksPerFrame) / 2));
  }

  const tempoChanges: TempoChange[] = [];
  const rawLyrics: RawLyricEvent[] = [];
  const rawTracks: RawTrack[] = [];
  let songNameFromTrack0 = '';

  let offset = 8 + headerLen;
  let trackCounter = 0;

  while (offset + 8 <= data.length) {
    const chunkTag = readAscii(data, offset, 4);
    const chunkLen = readUint32BE(data, offset + 4);
    const chunkStart = offset + 8;
    const chunkEnd = Math.min(data.length, chunkStart + chunkLen);

    if (chunkTag !== 'MTrk') {
      offset = chunkEnd;
      continue;
    }

    const trackIndex = trackCounter++;
    let trackName = '';
    const notes: RawNote[] = [];
    const channels = new Set<number>();
    // Map "channel:midi" -> stack of active note-on events
    const activeNotes = new Map<string, Array<{ startTick: number; velocity: number }>>();

    let cursor = chunkStart;
    let tick = 0;
    let runningStatus = 0;

    while (cursor < chunkEnd) {
      const vlq = readVLQ(data, cursor, chunkEnd);
      tick += vlq.value;
      cursor = vlq.nextOffset;
      if (cursor >= chunkEnd) break;

      let status: number;
      const peek = data[cursor];
      if ((peek & 0x80) !== 0) {
        status = data[cursor++];
        if (status < 0xf0) {
          runningStatus = status;
        }
      } else {
        if (runningStatus === 0) {
          // Malformed byte without running status — advance safely
          cursor++;
          continue;
        }
        status = runningStatus;
      }

      if (status === 0xff) {
        // Meta event
        if (cursor >= chunkEnd) break;
        const metaType = data[cursor++];
        const lenVlq = readVLQ(data, cursor, chunkEnd);
        const metaStart = lenVlq.nextOffset;
        const metaEnd = Math.min(chunkEnd, metaStart + lenVlq.value);
        const metaBytes = data.subarray(metaStart, metaEnd);
        cursor = metaEnd;

        if (metaType === 0x51 && metaBytes.length >= 3) {
          const usPerQuarter =
            ((metaBytes[0] << 16) | (metaBytes[1] << 8) | metaBytes[2]) >>> 0;
          if (usPerQuarter > 0) {
            tempoChanges.push({ tick, usPerQuarter });
          }
        } else if (metaType === 0x03) {
          const decoded = decodeTextBytes(metaBytes).trim();
          if (decoded) {
            trackName = decoded;
            if (trackIndex === 0 && !songNameFromTrack0) {
              songNameFromTrack0 = decoded;
            }
          }
        } else if (metaType === 0x05 || metaType === 0x01) {
          const decoded = decodeTextBytes(metaBytes);
          if (decoded.trim().length > 0) {
            rawLyrics.push({
              tick,
              text: decoded,
              isLyricMeta: metaType === 0x05,
              trackIndex,
            });
          }
        } else if (metaType === 0x2f) {
          // End of Track
          break;
        }
      } else if (status === 0xf0 || status === 0xf7) {
        // SysEx event clears running status per SMF specification
        runningStatus = 0;
        const lenVlq = readVLQ(data, cursor, chunkEnd);
        cursor = Math.min(chunkEnd, lenVlq.nextOffset + lenVlq.value);
      } else {
        // Channel voice message
        const messageType = status & 0xf0;
        const channel = status & 0x0f;

        if (messageType === 0x80 || messageType === 0x90) {
          if (cursor + 2 > chunkEnd) break;
          const midi = data[cursor++];
          const velocity = data[cursor++];
          channels.add(channel);
          const key = `${channel}:${midi}`;

          if (messageType === 0x90 && velocity > 0) {
            // Note On
            const stack = activeNotes.get(key) ?? [];
            stack.push({ startTick: tick, velocity: velocity / 127 });
            activeNotes.set(key, stack);
          } else {
            // Note Off (either 0x80 or 0x90 with velocity 0)
            const stack = activeNotes.get(key);
            if (stack && stack.length > 0) {
              const started = stack.shift()!;
              const endTick = Math.max(started.startTick + 1, tick);
              notes.push({
                midi,
                startTick: started.startTick,
                endTick,
                velocity: started.velocity,
                channel,
              });
            }
          }
        } else if (
          messageType === 0xa0 ||
          messageType === 0xb0 ||
          messageType === 0xe0
        ) {
          cursor = Math.min(chunkEnd, cursor + 2);
        } else if (messageType === 0xc0 || messageType === 0xd0) {
          cursor = Math.min(chunkEnd, cursor + 1);
        } else {
          break;
        }
      }
    }

    // Close any unclosed hanging notes at track end
    for (const [key, stack] of activeNotes.entries()) {
      const [chStr, midiStr] = key.split(':');
      const channel = Number(chStr);
      const midi = Number(midiStr);
      for (const started of stack) {
        const endTick = Math.max(
          started.startTick + Math.round(ticksPerQuarter / 2),
          tick
        );
        notes.push({
          midi,
          startTick: started.startTick,
          endTick,
          velocity: started.velocity,
          channel,
        });
      }
    }

    rawTracks.push({
      index: trackIndex,
      name: trackName,
      notes,
      channels,
    });

    offset = chunkEnd;
  }

  // Silence unused variable warning if file had fewer chunks than header declared
  void declaredTrackCount;

  const tempoSegments = buildTempoSegments(tempoChanges, ticksPerQuarter);
  const primaryUsPerQuarter = tempoSegments[0].usPerQuarter;
  const bpm = Math.round(60_000_000 / primaryUsPerQuarter);

  // Build normalized logical tracks.
  // For Format 0 files with notes on multiple channels, split by channel so percussion
  // (channel 9) and melody/accompaniment channels can be chosen independently!
  interface LogicalTrack {
    name: string;
    channel: number | undefined;
    isPercussion: boolean;
    sourceTrackIndex: number;
    notes: NoteEvent[];
  }

  const logicalTracks: LogicalTrack[] = [];

  const convertNotes = (rawList: RawNote[]): NoteEvent[] =>
    rawList
      .map((rn) => {
        const startMs = Math.round(tickToMs(rn.startTick, tempoSegments, ticksPerQuarter));
        const endMs = Math.round(tickToMs(rn.endTick, tempoSegments, ticksPerQuarter));
        return {
          midi: rn.midi,
          startMs,
          durationMs: Math.max(25, endMs - startMs),
          velocity: Math.round(rn.velocity * 100) / 100,
        };
      })
      .sort((a, b) => (a.startMs !== b.startMs ? a.startMs - b.startMs : a.midi - b.midi));

  if (format === 0 && rawTracks.length === 1) {
    const t0 = rawTracks[0];
    const byChannel = new Map<number, RawNote[]>();
    for (const n of t0.notes) {
      const list = byChannel.get(n.channel) ?? [];
      list.push(n);
      byChannel.set(n.channel, list);
    }

    if (byChannel.size <= 1) {
      const onlyChannel = byChannel.size === 1 ? [...byChannel.keys()][0] : undefined;
      if (t0.notes.length > 0) {
        logicalTracks.push({
          name:
            t0.name ||
            (onlyChannel === PERCUSSION_CHANNEL ? 'Percussion' : 'Track 1'),
          channel: onlyChannel,
          isPercussion: onlyChannel === PERCUSSION_CHANNEL,
          sourceTrackIndex: 0,
          notes: convertNotes(t0.notes),
        });
      }
    } else {
      const sortedChannels = [...byChannel.keys()].sort((a, b) => a - b);
      for (const ch of sortedChannels) {
        const chNotes = byChannel.get(ch)!;
        const isPerc = ch === PERCUSSION_CHANNEL;
        logicalTracks.push({
          name: isPerc
            ? 'Percussion (Ch 10)'
            : t0.name
              ? `${t0.name} (Ch ${ch + 1})`
              : `Channel ${ch + 1}`,
          channel: ch,
          isPercussion: isPerc,
          sourceTrackIndex: 0,
          notes: convertNotes(chNotes),
        });
      }
    }
  } else {
    for (const rt of rawTracks) {
      if (rt.notes.length === 0) continue;
      const chCounts = new Map<number, number>();
      for (const n of rt.notes) {
        chCounts.set(n.channel, (chCounts.get(n.channel) ?? 0) + 1);
      }
      let dominantChannel: number | undefined;
      let maxCount = -1;
      for (const [ch, count] of chCounts.entries()) {
        if (count > maxCount) {
          maxCount = count;
          dominantChannel = ch;
        }
      }
      const isPercussion =
        dominantChannel === PERCUSSION_CHANNEL ||
        rt.notes.every((n) => n.channel === PERCUSSION_CHANNEL);

      logicalTracks.push({
        name:
          rt.name ||
          (isPercussion ? 'Percussion' : `Track ${logicalTracks.length + 1}`),
        channel: dominantChannel,
        isPercussion,
        sourceTrackIndex: rt.index,
        notes: convertNotes(rt.notes),
      });
    }
  }

  const tracks: MidiTrackInfo[] = [];
  const trackNotes: Record<number, NoteEvent[]> = {};
  let durationMs = 0;

  let bestScore = -Infinity;
  let recommendedVocalTrackIndex = -1;

  for (let i = 0; i < logicalTracks.length; i++) {
    const lt = logicalTracks[i];
    let minMidi = 127;
    let maxMidi = 0;
    for (const n of lt.notes) {
      if (n.midi < minMidi) minMidi = n.midi;
      if (n.midi > maxMidi) maxMidi = n.midi;
      const end = n.startMs + n.durationMs;
      if (end > durationMs) durationMs = end;
    }

    const info: MidiTrackInfo = {
      index: i,
      name: lt.name,
      noteCount: lt.notes.length,
      minMidi: lt.notes.length > 0 ? minMidi : 0,
      maxMidi: lt.notes.length > 0 ? maxMidi : 0,
      isPercussion: lt.isPercussion,
      ...(lt.channel !== undefined ? { channel: lt.channel } : {}),
    };

    const hasTrackLyrics = rawLyrics.some(
      (ev) => ev.trackIndex === lt.sourceTrackIndex && ev.isLyricMeta
    );
    const score = scoreVocalTrackCandidate(info, lt.notes, hasTrackLyrics);
    if (!info.isPercussion && score > bestScore) {
      bestScore = score;
      recommendedVocalTrackIndex = i;
    }

    tracks.push(info);
    trackNotes[i] = lt.notes;
  }

  // Fallback if only percussion tracks exist
  if (recommendedVocalTrackIndex === -1 && tracks.length > 0) {
    recommendedVocalTrackIndex = 0;
  }

  if (recommendedVocalTrackIndex >= 0 && tracks[recommendedVocalTrackIndex]) {
    tracks[recommendedVocalTrackIndex].recommendedVocal = true;
    attachSyllablesToNotes(
      trackNotes[recommendedVocalTrackIndex],
      rawLyrics,
      tempoSegments,
      ticksPerQuarter
    );
  }

  const lyrics = buildLyricsFromEvents(rawLyrics, tempoSegments, ticksPerQuarter);
  const resolvedName =
    (filename ? stripFileExtension(filename) : '') ||
    songNameFromTrack0 ||
    'Imported MIDI';

  return {
    name: resolvedName,
    format,
    ticksPerQuarter,
    bpm,
    durationMs,
    tracks,
    trackNotes,
    lyrics,
    recommendedVocalTrackIndex,
  };
}

function estimateKeyAndScale(notes: NoteEvent[]): {
  keyRootMidi: number;
  scaleType: ScaleType;
} {
  if (notes.length === 0) {
    return { keyRootMidi: 0, scaleType: 'major' };
  }

  // Duration-weighted pitch class histogram
  const weights = new Array<number>(12).fill(0);
  for (const n of notes) {
    const pc = ((n.midi % 12) + 12) % 12;
    weights[pc] += Math.max(50, n.durationMs);
  }

  const lastPc = ((notes[notes.length - 1].midi % 12) + 12) % 12;
  let bestRoot = 0;
  let bestScale: ScaleType = 'major';
  let bestScore = -Infinity;

  for (const scaleType of ['major', 'minor'] as const) {
    const intervals = SCALE_INTERVALS[scaleType];
    for (let root = 0; root < 12; root++) {
      let score = 0;
      for (let pc = 0; pc < 12; pc++) {
        const rel = ((pc - root) % 12 + 12) % 12;
        if (intervals.includes(rel)) {
          score += weights[pc];
        } else {
          score -= weights[pc] * 0.6;
        }
      }
      // Tonic cadence bonus
      if (root === lastPc) {
        score += weights[root] * 0.35;
      }
      if (score > bestScore) {
        bestScore = score;
        bestRoot = root;
        bestScale = scaleType;
      }
    }
  }

  return { keyRootMidi: bestRoot, scaleType: bestScale };
}

function estimateDifficulty(melody: NoteEvent[], bpm: number): SkillLevel {
  if (melody.length === 0) return 'beginner';
  let minMidi = 127;
  let maxMidi = 0;
  let largeLeaps = 0;
  for (let i = 0; i < melody.length; i++) {
    const m = melody[i].midi;
    if (m < minMidi) minMidi = m;
    if (m > maxMidi) maxMidi = m;
    if (i > 0 && Math.abs(m - melody[i - 1].midi) >= 7) {
      largeLeaps++;
    }
  }
  const span = maxMidi - minMidi;
  const leapRatio = largeLeaps / Math.max(1, melody.length - 1);

  if (span > 16 || leapRatio > 0.25 || bpm > 135) return 'advanced';
  if (span > 11 || leapRatio > 0.1) return 'intermediate';
  return 'beginner';
}

function slugify(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'track'
  );
}

/**
 * Converts a parsed MIDI file and chosen vocal track into a playable Cantio SongDefinition.
 * Keeps `vocalTrackIndex` as `melody` and merges all other non-percussion tracks into `accompaniment`.
 */
export function buildSongFromMidi(
  parsed: ParsedMidi,
  vocalTrackIndex: number,
  title?: string
): SongDefinition {
  const melody: NoteEvent[] = (parsed.trackNotes[vocalTrackIndex] ?? []).map(
    (n) => ({ ...n })
  );
  melody.sort((a, b) => (a.startMs !== b.startMs ? a.startMs - b.startMs : a.midi - b.midi));

  const accompaniment: NoteEvent[] = [];
  for (const track of parsed.tracks) {
    if (track.index === vocalTrackIndex || track.isPercussion) continue;
    const notes = parsed.trackNotes[track.index] ?? [];
    for (const n of notes) {
      accompaniment.push({ ...n });
    }
  }
  accompaniment.sort((a, b) =>
    a.startMs !== b.startMs ? a.startMs - b.startMs : a.midi - b.midi
  );

  const songTitle = (title ?? parsed.name).trim() || 'Imported MIDI';
  const { keyRootMidi, scaleType } = estimateKeyAndScale(melody);
  const difficulty = estimateDifficulty(melody, parsed.bpm);

  const melodyEnd = melody.reduce(
    (max, n) => Math.max(max, n.startMs + n.durationMs),
    0
  );
  const accEnd = accompaniment.reduce(
    (max, n) => Math.max(max, n.startMs + n.durationMs),
    0
  );
  const durationMs = Math.max(parsed.durationMs, melodyEnd, accEnd);

  return {
    id: `midi-${slugify(songTitle)}-${vocalTrackIndex}-${Math.round(durationMs)}`,
    title: songTitle,
    artistOrOrigin: 'Imported MIDI',
    source: 'midi',
    difficulty,
    bpm: parsed.bpm,
    keyRootMidi,
    scaleType,
    melody,
    ...(accompaniment.length > 0 ? { accompaniment } : {}),
    lyrics: parsed.lyrics.map((line) => ({ ...line })),
    durationMs,
    description: `Imported Standard MIDI File (Format ${parsed.format}, ${parsed.tracks.length} tracks).`,
    createdAt: new Date().toISOString(),
    midiTrackIndex: vocalTrackIndex,
  };
}
