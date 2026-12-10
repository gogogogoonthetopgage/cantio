import { describe, expect, it } from 'vitest';
import { buildSongFromMidi, parseMidiFile } from '../../src/core/midiParser';

// ---------------------------------------------------------------------------
// Synthetic Standard MIDI File (.mid) Binary Builder Helpers for Tests
// ---------------------------------------------------------------------------

function writeUint16BE(val: number): number[] {
  return [(val >> 8) & 0xff, val & 0xff];
}

function writeUint32BE(val: number): number[] {
  return [(val >>> 24) & 0xff, (val >>> 16) & 0xff, (val >>> 8) & 0xff, val & 0xff];
}

function writeVLQ(value: number): number[] {
  let v = value >>> 0;
  const bytes = [v & 0x7f];
  v >>>= 7;
  while (v > 0) {
    bytes.unshift((v & 0x7f) | 0x80);
    v >>>= 7;
  }
  return bytes;
}

function asciiBytes(str: string): number[] {
  return Array.from(str).map((c) => c.charCodeAt(0) & 0xff);
}

function buildTrackChunk(eventsBytes: number[]): number[] {
  // Append End of Track (0x00 0xFF 0x2F 0x00)
  const body = [...eventsBytes, 0x00, 0xff, 0x2f, 0x00];
  return [...asciiBytes('MTrk'), ...writeUint32BE(body.length), ...body];
}

function buildMidiBuffer(
  format: number,
  ticksPerQuarter: number,
  trackChunks: number[][]
): Uint8Array {
  const header = [
    ...asciiBytes('MThd'),
    ...writeUint32BE(6),
    ...writeUint16BE(format),
    ...writeUint16BE(trackChunks.length),
    ...writeUint16BE(ticksPerQuarter),
  ];
  const all: number[] = [...header];
  for (const chunk of trackChunks) {
    all.push(...chunk);
  }
  return new Uint8Array(all);
}

function metaEvent(deltaTicks: number, metaType: number, payload: number[]): number[] {
  return [...writeVLQ(deltaTicks), 0xff, metaType, ...writeVLQ(payload.length), ...payload];
}

function tempoEvent(deltaTicks: number, bpm: number): number[] {
  const us = Math.round(60_000_000 / bpm);
  return metaEvent(deltaTicks, 0x51, [(us >> 16) & 0xff, (us >> 8) & 0xff, us & 0xff]);
}

function textMeta(deltaTicks: number, metaType: number, text: string): number[] {
  return metaEvent(deltaTicks, metaType, asciiBytes(text));
}

describe('midiParser', () => {
  it('parses a Format 0 MIDI file with tempo, running status, velocity-0 Note Off, and percussion split', () => {
    const ppq = 480;
    const events: number[] = [
      ...textMeta(0, 0x03, 'Format0 Demo'),
      ...tempoEvent(0, 120), // 500ms per quarter note (480 ticks)
      // Melody on channel 0 using running status + velocity 0 Note Off
      ...writeVLQ(0), 0x90, 60, 100, // C4 on at tick 0 (0ms)
      ...writeVLQ(480), 60, 0, // running status 0x90 vel 0 -> C4 off at 500ms
      ...writeVLQ(0), 64, 96, // E4 on at 500ms
      ...writeVLQ(480), 64, 0, // E4 off at 1000ms
      ...writeVLQ(0), 67, 100, // G4 on at 1000ms
      ...writeVLQ(480), 67, 0, // G4 off at 1500ms
      // Percussion hits on channel 9 (GM drums)
      ...writeVLQ(0), 0x99, 36, 110, // Kick on at 1500ms
      ...writeVLQ(240), 0x89, 36, 0, // Kick off at 1750ms
    ];

    const buf = buildMidiBuffer(0, ppq, [buildTrackChunk(events)]);
    const parsed = parseMidiFile(buf, 'format0_demo.mid');

    expect(parsed.format).toBe(0);
    expect(parsed.bpm).toBe(120);
    expect(parsed.ticksPerQuarter).toBe(480);
    expect(parsed.tracks).toHaveLength(2);

    const melodyTrack = parsed.tracks.find((t) => !t.isPercussion)!;
    const drumTrack = parsed.tracks.find((t) => t.isPercussion)!;
    expect(drumTrack.channel).toBe(9);
    expect(parsed.recommendedVocalTrackIndex).toBe(melodyTrack.index);

    const melodyNotes = parsed.trackNotes[melodyTrack.index];
    expect(melodyNotes).toHaveLength(3);
    expect(melodyNotes[0]).toMatchObject({ midi: 60, startMs: 0, durationMs: 500 });
    expect(melodyNotes[1]).toMatchObject({ midi: 64, startMs: 500, durationMs: 500 });
    expect(melodyNotes[2]).toMatchObject({ midi: 67, startMs: 1000, durationMs: 500 });
  });

  it('parses a multi-track Format 1 MIDI with tempo change, lyrics, percussion flagging, and vocal track recommendation', () => {
    const ppq = 480;

    // Track 0: Conductor track with initial 100 BPM (600ms/quarter) and tempo change to 120 BPM at tick 960
    const conductorEvents = [
      ...textMeta(0, 0x03, 'Starlight Ballad'),
      ...tempoEvent(0, 100),
      ...tempoEvent(960, 120),
    ];

    // Track 1: Low Bass (Ch 1, MIDI 36..41)
    const bassEvents = [
      ...textMeta(0, 0x03, 'Acoustic Bass'),
      ...writeVLQ(0), 0x91, 36, 95,
      ...writeVLQ(960), 0x81, 36, 0,
      ...writeVLQ(0), 0x91, 41, 95,
      ...writeVLQ(960), 0x81, 41, 0,
    ];

    // Track 2: Polyphonic Piano Chords (Ch 2, 3 simultaneous notes)
    const pianoEvents = [
      ...textMeta(0, 0x03, 'Piano Chords'),
      ...writeVLQ(0), 0x92, 48, 80,
      ...writeVLQ(0), 0x92, 52, 80,
      ...writeVLQ(0), 0x92, 55, 80,
      ...writeVLQ(960), 0x82, 48, 0,
      ...writeVLQ(0), 0x82, 52, 0,
      ...writeVLQ(0), 0x82, 55, 0,
      ...writeVLQ(0), 0x92, 53, 80,
      ...writeVLQ(0), 0x92, 57, 80,
      ...writeVLQ(0), 0x92, 60, 80,
      ...writeVLQ(960), 0x82, 53, 0,
      ...writeVLQ(0), 0x82, 57, 0,
      ...writeVLQ(0), 0x82, 60, 0,
    ];

    // Track 3: Monophonic Lead Vocal (Ch 0, MIDI 60..67, with 0x05 Lyric meta events)
    const vocalEvents = [
      ...textMeta(0, 0x03, 'Lead Vocal'),
      ...textMeta(0, 0x05, 'Star-'),
      ...writeVLQ(0), 0x90, 60, 105, // tick 0 -> 0ms
      ...writeVLQ(480), 0x80, 60, 0, // tick 480 -> 600ms (at 100 BPM)
      ...textMeta(0, 0x05, 'light'),
      ...writeVLQ(0), 0x90, 64, 105, // tick 480 -> 600ms
      ...writeVLQ(480), 0x80, 64, 0, // tick 960 -> 1200ms
      ...textMeta(0, 0x05, '/Shine'),
      ...writeVLQ(0), 0x90, 67, 108, // tick 960 -> 1200ms (now 120 BPM = 500ms/beat!)
      ...writeVLQ(480), 0x80, 67, 0, // tick 1440 -> 1700ms
      ...textMeta(0, 0x05, 'bright'),
      ...writeVLQ(0), 0x90, 65, 100, // tick 1440 -> 1700ms
      ...writeVLQ(480), 0x80, 65, 0, // tick 1920 -> 2200ms
    ];

    // Track 4: Drums on Channel 9
    const drumEvents = [
      ...textMeta(0, 0x03, 'Drum Kit'),
      ...writeVLQ(0), 0x99, 36, 110,
      ...writeVLQ(480), 0x89, 36, 0,
      ...writeVLQ(0), 0x99, 38, 110,
      ...writeVLQ(480), 0x89, 38, 0,
    ];

    const buf = buildMidiBuffer(1, ppq, [
      buildTrackChunk(conductorEvents),
      buildTrackChunk(bassEvents),
      buildTrackChunk(pianoEvents),
      buildTrackChunk(vocalEvents),
      buildTrackChunk(drumEvents),
    ]);

    const parsed = parseMidiFile(buf);
    expect(parsed.format).toBe(1);
    expect(parsed.name).toBe('Starlight Ballad');
    expect(parsed.bpm).toBe(100);
    expect(parsed.tracks).toHaveLength(4); // Conductor had 0 notes

    const vocalTrack = parsed.tracks.find((t) => t.name === 'Lead Vocal')!;
    const drumTrack = parsed.tracks.find((t) => t.name === 'Drum Kit')!;
    expect(drumTrack.isPercussion).toBe(true);
    expect(vocalTrack.isPercussion).toBe(false);
    expect(parsed.recommendedVocalTrackIndex).toBe(vocalTrack.index);
    expect(vocalTrack.recommendedVocal).toBe(true);

    // Verify tempo change math: beats 1-2 at 100 BPM (600ms), beats 3-4 at 120 BPM (500ms)
    const vNotes = parsed.trackNotes[vocalTrack.index];
    expect(vNotes).toHaveLength(4);
    expect(vNotes[0]).toMatchObject({ midi: 60, startMs: 0, durationMs: 600, lyric: 'Star-' });
    expect(vNotes[1]).toMatchObject({ midi: 64, startMs: 600, durationMs: 600, lyric: 'light' });
    expect(vNotes[2]).toMatchObject({ midi: 67, startMs: 1200, durationMs: 500, lyric: 'Shine' });
    expect(vNotes[3]).toMatchObject({ midi: 65, startMs: 1700, durationMs: 500, lyric: 'bright' });

    // Lyrics split on '/' into two karaoke lines
    expect(parsed.lyrics).toEqual([
      { timeMs: 0, text: 'Star-light' },
      { timeMs: 1200, text: 'Shine bright' },
    ]);

    // buildSongFromMidi merges non-vocal non-percussion tracks into accompaniment
    const song = buildSongFromMidi(parsed, vocalTrack.index);
    expect(song.source).toBe('midi');
    expect(song.title).toBe('Starlight Ballad');
    expect(song.melody).toHaveLength(4);
    // Bass (2 notes) + Piano (6 notes) = 8 accompaniment notes; Drums excluded!
    expect(song.accompaniment).toHaveLength(8);
    expect(song.lyrics).toHaveLength(2);
    expect(song.durationMs).toBe(2200);
  });

  it('recommends a monophonic vocal-range track even without vocal track names', () => {
    const ppq = 480;
    // Track A: Polyphonic chord track with generic name
    const chords = [
      ...textMeta(0, 0x03, 'Track A'),
      ...writeVLQ(0), 0x90, 48, 80,
      ...writeVLQ(0), 0x90, 52, 80,
      ...writeVLQ(0), 0x90, 55, 80,
      ...writeVLQ(0), 0x90, 60, 80,
      ...writeVLQ(960), 0x80, 48, 0,
      ...writeVLQ(0), 0x80, 52, 0,
      ...writeVLQ(0), 0x80, 55, 0,
      ...writeVLQ(0), 0x80, 60, 0,
    ];
    // Track B: Clean monophonic melody in vocal range (C4..G4) with generic name
    const melody = [
      ...textMeta(0, 0x03, 'Track B'),
      ...writeVLQ(0), 0x91, 60, 95,
      ...writeVLQ(240), 0x81, 60, 0,
      ...writeVLQ(0), 0x91, 62, 95,
      ...writeVLQ(240), 0x81, 62, 0,
      ...writeVLQ(0), 0x91, 64, 95,
      ...writeVLQ(240), 0x81, 64, 0,
      ...writeVLQ(0), 0x91, 67, 95,
      ...writeVLQ(240), 0x81, 67, 0,
    ];

    const buf = buildMidiBuffer(1, ppq, [buildTrackChunk(chords), buildTrackChunk(melody)]);
    const parsed = parseMidiFile(buf);
    const recommended = parsed.tracks[parsed.recommendedVocalTrackIndex];
    expect(recommended.name).toBe('Track B');
  });

  it('rejects malformed or non-MIDI binary buffers', () => {
    expect(() => parseMidiFile(new Uint8Array([1, 2, 3]))).toThrow(/too short/i);
    expect(() =>
      parseMidiFile(new Uint8Array(asciiBytes('RIFF0000WAVEfmt 1234')))
    ).toThrow(/expected "MThd"/i);
  });
});
