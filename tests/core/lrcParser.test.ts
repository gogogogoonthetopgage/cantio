import { describe, expect, it } from 'vitest';
import {
  buildTapSyncedLrc,
  findActiveLrcLineIndex,
  parseLrc,
  serializeLrc,
} from '../../src/core/lrcParser';

describe('lrcParser', () => {
  it('parses [mm:ss.xx], [mm:ss.xxx], [mm:ss], metadata tags, and multi-timestamp lines', () => {
    const raw = [
      '[ti:Amazing Grace]',
      '[ar:Traditional]',
      '[00:05.50]Amazing grace, how sweet the sound,',
      '[00:12.250][00:40.00]Chorus refrain line',
      '[00:20]Whole second timestamp',
      '[00:02.1]Tenths timestamp',
    ].join('\n');

    const parsed = parseLrc(raw);
    expect(parsed.title).toBe('Amazing Grace');
    expect(parsed.artist).toBe('Traditional');
    expect(parsed.offsetMs).toBe(0);
    expect(parsed.lines).toEqual([
      { timeMs: 2100, text: 'Tenths timestamp' },
      { timeMs: 5500, text: 'Amazing grace, how sweet the sound,' },
      { timeMs: 12250, text: 'Chorus refrain line' },
      { timeMs: 20000, text: 'Whole second timestamp' },
      { timeMs: 40000, text: 'Chorus refrain line' },
    ]);
  });

  it('applies positive and negative [offset:] adjustments and clamps at 0ms', () => {
    const plusOffset = parseLrc('[offset:+500]\n[00:01.00]First\n[00:03.50]Second');
    expect(plusOffset.offsetMs).toBe(500);
    expect(plusOffset.lines).toEqual([
      { timeMs: 1500, text: 'First' },
      { timeMs: 4000, text: 'Second' },
    ]);

    const minusOffset = parseLrc('[00:00.20]Too early\n[00:02.00]Later\n[offset:-500]');
    expect(minusOffset.offsetMs).toBe(-500);
    expect(minusOffset.lines).toEqual([
      { timeMs: 0, text: 'Too early' },
      { timeMs: 1500, text: 'Later' },
    ]);
  });

  it('finds active lyric line index using binary search', () => {
    const lines = [
      { timeMs: 1000, text: 'Line 1' },
      { timeMs: 3500, text: 'Line 2' },
      { timeMs: 7000, text: 'Line 3' },
      { timeMs: 12000, text: 'Line 4' },
    ];

    expect(findActiveLrcLineIndex([], 1000)).toBe(-1);
    expect(findActiveLrcLineIndex(lines, 0)).toBe(-1);
    expect(findActiveLrcLineIndex(lines, 999)).toBe(-1);
    expect(findActiveLrcLineIndex(lines, 1000)).toBe(0);
    expect(findActiveLrcLineIndex(lines, 3499)).toBe(0);
    expect(findActiveLrcLineIndex(lines, 3500)).toBe(1);
    expect(findActiveLrcLineIndex(lines, 9500)).toBe(2);
    expect(findActiveLrcLineIndex(lines, 50000)).toBe(3);
  });

  it('round-trips serializeLrc -> parseLrc losslessly', () => {
    const original = [
      { timeMs: 0, text: 'Intro line' },
      { timeMs: 12500, text: 'Centisecond precision' },
      { timeMs: 18743, text: 'Exact millisecond precision' },
      { timeMs: 65020, text: 'Past one minute' },
    ];

    const serialized = serializeLrc(original, {
      title: 'Cantio Ballad',
      artist: 'Studio',
    });
    expect(serialized).toContain('[ti:Cantio Ballad]');
    expect(serialized).toContain('[ar:Studio]');
    expect(serialized).toContain('[00:12.50]Centisecond precision');
    expect(serialized).toContain('[00:18.743]Exact millisecond precision');

    const reparsed = parseLrc(serialized);
    expect(reparsed.title).toBe('Cantio Ballad');
    expect(reparsed.artist).toBe('Studio');
    expect(reparsed.lines).toEqual(original);
  });

  it('builds chronologically sorted LRC lines from tap-synced lyrics', () => {
    const result = buildTapSyncedLrc(
      ['  First phrase  ', '', 'Second phrase', 'Third phrase'],
      [4200, 1100, -50]
    );
    expect(result).toEqual([
      { timeMs: 0, text: 'Third phrase' },
      { timeMs: 1100, text: 'Second phrase' },
      { timeMs: 4200, text: 'First phrase' },
    ]);
  });
});
