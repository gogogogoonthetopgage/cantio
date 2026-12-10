/**
 * Cantio — Built-In Public-Domain Sing-Along Song Library (8 complete arrangements).
 * Each song features an authentic melody with syllable lyrics, harmonic chord + bass
 * accompaniment, key/scale metadata, and melody-locked timed LRC karaoke lines.
 */

import type {
  LrcLine,
  NoteEvent,
  ScaleType,
  SkillLevel,
  SongDefinition,
} from '../types/models';
import { noteNameToMidi } from './musicTheory';

type MelodyStep = readonly [note: string | null, beats: number, lyric?: string];

interface PhraseSpec {
  lineText: string;
  steps: readonly MelodyStep[];
}

type AccompStep = readonly [chordNotes: readonly string[] | null, beats: number, velocity?: number];

interface SongBlueprint {
  id: string;
  title: string;
  artistOrOrigin: string;
  difficulty: SkillLevel;
  bpm: number;
  keyRootMidi: number;
  scaleType: ScaleType;
  description: string;
  phrases: readonly PhraseSpec[];
  accompaniment: readonly AccompStep[];
}

function buildSong(spec: SongBlueprint): SongDefinition {
  const beatMs = 60_000 / spec.bpm;
  const melody: NoteEvent[] = [];
  const lyrics: LrcLine[] = [];

  let cursorBeats = 0;

  for (const phrase of spec.phrases) {
    let phraseStartMs: number | null = null;

    for (const [noteName, beats, lyric] of phrase.steps) {
      const startMs = Math.round(cursorBeats * beatMs);
      const rawDurMs = beats * beatMs;

      if (noteName !== null) {
        if (phraseStartMs === null) {
          phraseStartMs = startMs;
        }
        melody.push({
          midi: noteNameToMidi(noteName),
          startMs,
          durationMs: Math.max(80, Math.round(rawDurMs * 0.94)),
          ...(lyric !== undefined ? { lyric } : {}),
          velocity: 0.82,
        });
      }
      cursorBeats += beats;
    }

    if (phraseStartMs !== null && phrase.lineText.trim().length > 0) {
      lyrics.push({
        timeMs: phraseStartMs,
        text: phrase.lineText.trim(),
      });
    }
  }

  const accompaniment: NoteEvent[] = [];
  let accBeats = 0;
  for (const [chordNotes, beats, velocity] of spec.accompaniment) {
    const startMs = Math.round(accBeats * beatMs);
    const durMs = Math.max(100, Math.round(beats * beatMs * 0.94));
    if (chordNotes && chordNotes.length > 0) {
      for (let i = 0; i < chordNotes.length; i++) {
        accompaniment.push({
          midi: noteNameToMidi(chordNotes[i]),
          startMs,
          durationMs: durMs,
          velocity: velocity ?? (i === 0 ? 0.56 : 0.44),
        });
      }
    }
    accBeats += beats;
  }

  accompaniment.sort((a, b) =>
    a.startMs !== b.startMs ? a.startMs - b.startMs : a.midi - b.midi
  );

  const melodyEnd = melody.reduce(
    (max, n) => Math.max(max, n.startMs + n.durationMs),
    0
  );
  const accEnd = accompaniment.reduce(
    (max, n) => Math.max(max, n.startMs + n.durationMs),
    0
  );
  const durationMs = Math.max(melodyEnd, accEnd);

  return {
    id: spec.id,
    title: spec.title,
    artistOrOrigin: spec.artistOrOrigin,
    source: 'builtin',
    difficulty: spec.difficulty,
    bpm: spec.bpm,
    keyRootMidi: spec.keyRootMidi,
    scaleType: spec.scaleType,
    melody,
    accompaniment,
    lyrics,
    durationMs,
    description: spec.description,
  };
}

// ---------------------------------------------------------------------------
// 1. Row, Row, Row Your Boat (C Major, Beginner, ~23s)
// ---------------------------------------------------------------------------
const ROW_VERSE_PHRASES: readonly PhraseSpec[] = [
  {
    lineText: 'Row, row, row your boat,',
    steps: [
      ['C4', 1, 'Row,'],
      ['C4', 1, 'row,'],
      ['C4', 2 / 3, 'row'],
      ['D4', 1 / 3, 'your'],
      ['E4', 1, 'boat,'],
    ],
  },
  {
    lineText: 'Gently down the stream.',
    steps: [
      ['E4', 2 / 3, 'Gent-'],
      ['D4', 1 / 3, 'ly'],
      ['E4', 2 / 3, 'down'],
      ['F4', 1 / 3, 'the'],
      ['G4', 1.75, 'stream.'],
      [null, 0.25],
    ],
  },
  {
    lineText: 'Merrily, merrily, merrily, merrily,',
    steps: [
      ['C5', 1 / 3, 'Mer-'],
      ['C5', 1 / 3, 'ri-'],
      ['C5', 1 / 3, 'ly,'],
      ['G4', 1 / 3, 'mer-'],
      ['G4', 1 / 3, 'ri-'],
      ['G4', 1 / 3, 'ly,'],
      ['E4', 1 / 3, 'mer-'],
      ['E4', 1 / 3, 'ri-'],
      ['E4', 1 / 3, 'ly,'],
      ['C4', 1 / 3, 'mer-'],
      ['C4', 1 / 3, 'ri-'],
      ['C4', 1 / 3, 'ly,'],
    ],
  },
  {
    lineText: 'Life is but a dream.',
    steps: [
      ['G4', 2 / 3, 'Life'],
      ['F4', 1 / 3, 'is'],
      ['E4', 2 / 3, 'but'],
      ['D4', 1 / 3, 'a'],
      ['C4', 1.75, 'dream.'],
      [null, 0.25],
    ],
  },
];

const ROW_VERSE_ACCOMP: readonly AccompStep[] = [
  [['C3', 'E3', 'G3'], 1],
  [['G2', 'E3', 'G3'], 1],
  [['C3', 'E3', 'G3'], 1],
  [['C3', 'E3', 'G3'], 1],
  [['C3', 'E3', 'G3'], 1],
  [['G2', 'D3', 'F3'], 1],
  [['C3', 'E3', 'G3'], 2],
  [['C3', 'E3', 'G3'], 1],
  [['C3', 'E3', 'G3'], 1],
  [['C3', 'E3', 'G3'], 1],
  [['C3', 'E3', 'G3'], 1],
  [['G2', 'B2', 'D3', 'F3'], 1],
  [['G2', 'B2', 'D3', 'F3'], 1],
  [['C3', 'E3', 'G3'], 2],
];

const SONG_ROW_YOUR_BOAT = buildSong({
  id: 'song-row-your-boat',
  title: 'Row, Row, Row Your Boat',
  artistOrOrigin: 'Traditional English Round',
  difficulty: 'beginner',
  bpm: 84,
  keyRootMidi: 0, // C
  scaleType: 'major',
  description:
    'A gentle one-octave C-major folk round ideal for building relaxed pitch accuracy, triad leaps, and smooth phrasing.',
  phrases: [...ROW_VERSE_PHRASES, ...ROW_VERSE_PHRASES],
  accompaniment: [...ROW_VERSE_ACCOMP, ...ROW_VERSE_ACCOMP],
});

// ---------------------------------------------------------------------------
// 2. Ode to Joy (C Major, Beginner, ~35.6s)
// ---------------------------------------------------------------------------
const SONG_ODE_TO_JOY = buildSong({
  id: 'song-ode-to-joy',
  title: 'Ode to Joy',
  artistOrOrigin: 'Ludwig van Beethoven (Symphony No. 9)',
  difficulty: 'beginner',
  bpm: 108,
  keyRootMidi: 0, // C
  scaleType: 'major',
  description:
    'Beethoven’s uplifting stepwise melody with Henry van Dyke’s public-domain lyrics — perfect for steady breath flow and diatonic tuning.',
  phrases: [
    {
      lineText: 'Joyful, joyful, we adore Thee, God of glory, Lord of love;',
      steps: [
        ['E4', 1, 'Joy-'],
        ['E4', 1, 'ful,'],
        ['F4', 1, 'joy-'],
        ['G4', 1, 'ful,'],
        ['G4', 1, 'we'],
        ['F4', 1, 'a-'],
        ['E4', 1, 'dore'],
        ['D4', 1, 'Thee,'],
        ['C4', 1, 'God'],
        ['C4', 1, 'of'],
        ['D4', 1, 'glo-'],
        ['E4', 1, 'ry,'],
        ['E4', 1.5, 'Lord'],
        ['D4', 0.5, 'of'],
        ['D4', 2, 'love;'],
      ],
    },
    {
      lineText: 'Hearts unfold like flow’rs before Thee, Op’ning to the sun above.',
      steps: [
        ['E4', 1, 'Hearts'],
        ['E4', 1, 'un-'],
        ['F4', 1, 'fold'],
        ['G4', 1, 'like'],
        ['G4', 1, 'flow’rs'],
        ['F4', 1, 'be-'],
        ['E4', 1, 'fore'],
        ['D4', 1, 'Thee,'],
        ['C4', 1, 'Op’-'],
        ['C4', 1, 'ning'],
        ['D4', 1, 'to'],
        ['E4', 1, 'the'],
        ['D4', 1.5, 'sun'],
        ['C4', 0.5, 'a-'],
        ['C4', 2, 'bove.'],
      ],
    },
    {
      lineText: 'Melt the clouds of sin and sadness; Drive the dark of doubt away;',
      steps: [
        ['D4', 1, 'Melt'],
        ['D4', 1, 'the'],
        ['E4', 1, 'clouds'],
        ['C4', 1, 'of'],
        ['D4', 1, 'sin'],
        ['E4', 0.5, 'and'],
        ['F4', 0.5, '~'],
        ['E4', 1, 'sad-'],
        ['C4', 1, 'ness;'],
        ['D4', 1, 'Drive'],
        ['E4', 0.5, 'the'],
        ['F4', 0.5, '~'],
        ['E4', 1, 'dark'],
        ['D4', 1, 'of'],
        ['C4', 1, 'doubt'],
        ['D4', 1, 'a-'],
        ['G3', 2, 'way;'],
      ],
    },
    {
      lineText: 'Giver of immortal gladness, Fill us with the light of day!',
      steps: [
        ['E4', 1, 'Gi-'],
        ['E4', 1, 'ver'],
        ['F4', 1, 'of'],
        ['G4', 1, 'im-'],
        ['G4', 1, 'mor-'],
        ['F4', 1, 'tal'],
        ['E4', 1, 'glad-'],
        ['D4', 1, 'ness,'],
        ['C4', 1, 'Fill'],
        ['C4', 1, 'us'],
        ['D4', 1, 'with'],
        ['E4', 1, 'the'],
        ['D4', 1.5, 'light'],
        ['C4', 0.5, 'of'],
        ['C4', 2, 'day!'],
      ],
    },
  ],
  accompaniment: [
    // Phrase 1 (16 beats)
    [['C3', 'E3', 'G3'], 2],
    [['G2', 'B2', 'D3'], 2],
    [['C3', 'E3', 'G3'], 2],
    [['G2', 'B2', 'D3'], 2],
    [['C3', 'E3', 'G3'], 2],
    [['F2', 'A2', 'C3'], 2],
    [['C3', 'E3', 'G3'], 2],
    [['G2', 'B2', 'D3'], 2],
    // Phrase 2 (16 beats)
    [['C3', 'E3', 'G3'], 2],
    [['G2', 'B2', 'D3'], 2],
    [['C3', 'E3', 'G3'], 2],
    [['G2', 'B2', 'D3'], 2],
    [['C3', 'E3', 'G3'], 2],
    [['F2', 'A2', 'C3'], 2],
    [['G2', 'B2', 'D3'], 2],
    [['C3', 'E3', 'G3'], 2],
    // Phrase 3 (16 beats)
    [['G2', 'B2', 'D3'], 2],
    [['C3', 'E3', 'G3'], 2],
    [['G2', 'B2', 'D3'], 2],
    [['C3', 'E3', 'G3'], 2],
    [['G2', 'B2', 'D3'], 2],
    [['A2', 'C3', 'E3'], 2],
    [['F2', 'A2', 'D3'], 2],
    [['G2', 'B2', 'D3'], 2],
    // Phrase 4 (16 beats)
    [['C3', 'E3', 'G3'], 2],
    [['G2', 'B2', 'D3'], 2],
    [['C3', 'E3', 'G3'], 2],
    [['G2', 'B2', 'D3'], 2],
    [['C3', 'E3', 'G3'], 2],
    [['F2', 'A2', 'C3'], 2],
    [['G2', 'B2', 'D3', 'F3'], 2],
    [['C3', 'E3', 'G3'], 2],
  ],
});

// ---------------------------------------------------------------------------
// 3. Amazing Grace (G Major, Beginner, ~36.9s)
// ---------------------------------------------------------------------------
const SONG_AMAZING_GRACE = buildSong({
  id: 'song-amazing-grace',
  title: 'Amazing Grace',
  artistOrOrigin: 'Traditional Hymn (New Britain / John Newton)',
  difficulty: 'beginner',
  bpm: 78,
  keyRootMidi: 7, // G
  scaleType: 'major',
  description:
    'Beloved 3/4 pentatonic hymn in G major — an ideal study for lyrical legato singing, sustained vowel tone, and clean perfect-fourth pickups.',
  phrases: [
    {
      lineText: 'Amazing grace, how sweet the sound,',
      steps: [
        ['D4', 1, 'A-'],
        ['G4', 2, 'ma-'],
        ['B4', 0.5, '~'],
        ['G4', 0.5, 'zing'],
        ['B4', 2, 'grace,'],
        ['A4', 1, 'how'],
        ['G4', 2, 'sweet'],
        ['E4', 1, 'the'],
        ['D4', 2, 'sound,'],
      ],
    },
    {
      lineText: 'That saved a wretch like me!',
      steps: [
        ['D4', 1, 'That'],
        ['G4', 2, 'saved'],
        ['B4', 0.5, '~'],
        ['G4', 0.5, 'a'],
        ['B4', 2, 'wretch'],
        ['A4', 1, 'like'],
        ['D5', 4.5, 'me!'],
        [null, 0.5],
      ],
    },
    {
      lineText: 'I once was lost, but now am found,',
      steps: [
        ['B4', 1, 'I'],
        ['D5', 1.5, 'once'],
        ['B4', 0.5, '~'],
        ['D5', 0.5, 'was'],
        ['B4', 0.5, '~'],
        ['G4', 2, 'lost,'],
        ['D4', 1, 'but'],
        ['E4', 1.5, 'now'],
        ['G4', 0.5, '~'],
        ['G4', 0.5, 'am'],
        ['E4', 0.5, '~'],
        ['D4', 2, 'found,'],
      ],
    },
    {
      lineText: 'Was blind, but now I see.',
      steps: [
        ['D4', 1, 'Was'],
        ['G4', 2, 'blind,'],
        ['B4', 0.5, '~'],
        ['G4', 0.5, 'but'],
        ['B4', 2, 'now'],
        ['A4', 1, 'I'],
        ['G4', 5, 'see.'],
      ],
    },
  ],
  accompaniment: [
    [null, 1], // 1-beat pickup
    [['G2', 'B2', 'D3', 'G3'], 3],
    [['G2', 'B2', 'D3', 'G3'], 3],
    [['C3', 'E3', 'G3'], 3],
    [['G2', 'B2', 'D3', 'G3'], 3],
    [['G2', 'B2', 'D3', 'G3'], 3],
    [['E2', 'B2', 'E3', 'G3'], 3],
    [['D3', 'F#3', 'A3'], 3],
    [['D3', 'F#3', 'A3', 'C4'], 3],
    [['G2', 'B2', 'D3', 'G3'], 3],
    [['G2', 'B2', 'D3', 'G3'], 3],
    [['C3', 'E3', 'G3'], 3],
    [['G2', 'B2', 'D3', 'G3'], 3],
    [['G2', 'B2', 'D3', 'G3'], 3],
    [['D3', 'F#3', 'A3', 'C4'], 3],
    [['G2', 'B2', 'D3', 'G3'], 5],
  ],
});

// ---------------------------------------------------------------------------
// 4. Auld Lang Syne (F Major, Beginner, ~40.9s)
// ---------------------------------------------------------------------------
const SONG_AULD_LANG_SYNE = buildSong({
  id: 'song-auld-lang-syne',
  title: 'Auld Lang Syne',
  artistOrOrigin: 'Traditional Scottish / Robert Burns',
  difficulty: 'beginner',
  bpm: 94,
  keyRootMidi: 5, // F
  scaleType: 'major',
  description:
    'Warm Scottish pentatonic classic in F major featuring verse and chorus — great practice for dotted rhythms and expressive major-sixth swells.',
  phrases: [
    {
      lineText: 'Should auld acquaintance be forgot, And never brought to mind?',
      steps: [
        ['C4', 1, 'Should'],
        ['F4', 1.5, 'auld'],
        ['F4', 0.5, 'ac-'],
        ['F4', 1, 'quain-'],
        ['A4', 1, 'tance'],
        ['G4', 1.5, 'be'],
        ['F4', 0.5, 'for-'],
        ['G4', 1, 'got,'],
        ['A4', 1, 'And'],
        ['F4', 1.5, 'ne-'],
        ['F4', 0.5, 'ver'],
        ['A4', 1, 'brought'],
        ['C5', 1, 'to'],
        ['D5', 3, 'mind?'],
      ],
    },
    {
      lineText: 'Should auld acquaintance be forgot, And days of auld lang syne?',
      steps: [
        ['D5', 1, 'Should'],
        ['C5', 1.5, 'auld'],
        ['A4', 0.5, 'ac-'],
        ['A4', 1, 'quain-'],
        ['F4', 1, 'tance'],
        ['G4', 1.5, 'be'],
        ['F4', 0.5, 'for-'],
        ['G4', 1, 'got,'],
        ['A4', 1, 'And'],
        ['F4', 1.5, 'days'],
        ['D4', 0.5, 'of'],
        ['D4', 1, 'auld'],
        ['C4', 1, 'lang'],
        ['F4', 3, 'syne?'],
      ],
    },
    {
      lineText: 'For auld lang syne, my dear, For auld lang syne,',
      steps: [
        ['D5', 1, 'For'],
        ['C5', 1.5, 'auld'],
        ['A4', 0.5, 'lang'],
        ['A4', 1, 'syne,'],
        ['F4', 1, 'my'],
        ['G4', 1.5, 'dear,'],
        ['F4', 0.5, '~'],
        ['G4', 1, '~'],
        ['A4', 1, 'For'],
        ['C5', 1.5, 'auld'],
        ['A4', 0.5, 'lang'],
        ['A4', 1, '~'],
        ['C5', 1, '~'],
        ['D5', 3, 'syne,'],
      ],
    },
    {
      lineText: 'We’ll take a cup of kindness yet, For the sake of auld lang syne.',
      steps: [
        ['D5', 1, 'We’ll'],
        ['C5', 1.5, 'take'],
        ['A4', 0.5, 'a'],
        ['A4', 1, 'cup'],
        ['F4', 1, 'of'],
        ['G4', 1.5, 'kind-'],
        ['F4', 0.5, 'ness'],
        ['G4', 1, 'yet,'],
        ['A4', 0.5, 'For'],
        ['G4', 0.5, 'the'],
        ['F4', 1.5, 'sake'],
        ['D4', 0.5, 'of'],
        ['D4', 1, 'auld'],
        ['C4', 1, 'lang'],
        ['F4', 3, 'syne.'],
      ],
    },
  ],
  accompaniment: [
    [null, 1], // pickup
    // Verse half 1 (16 beats)
    [['F2', 'A2', 'C3', 'F3'], 4],
    [['C3', 'E3', 'G3', 'Bb3'], 4],
    [['F2', 'A2', 'C3', 'F3'], 4],
    [['Bb2', 'D3', 'F3'], 4],
    // Verse half 2 (16 beats)
    [['F2', 'A2', 'C3', 'F3'], 4],
    [['C3', 'E3', 'G3', 'Bb3'], 4],
    [['D3', 'F3', 'A3'], 2],
    [['Bb2', 'D3', 'F3'], 2],
    [['F2', 'A2', 'C3', 'F3'], 4],
    // Chorus half 1 (16 beats)
    [['F2', 'A2', 'C3', 'F3'], 4],
    [['C3', 'E3', 'G3', 'Bb3'], 4],
    [['D3', 'F3', 'A3'], 2],
    [['F2', 'A2', 'C3'], 2],
    [['Bb2', 'D3', 'F3'], 4],
    // Chorus half 2 (15 beats)
    [['F2', 'A2', 'C3', 'F3'], 4],
    [['C3', 'E3', 'G3', 'Bb3'], 4],
    [['D3', 'F3', 'A3'], 2],
    [['C3', 'E3', 'G3', 'Bb3'], 2],
    [['F2', 'A2', 'C3', 'F3'], 3],
  ],
});

// ---------------------------------------------------------------------------
// 5. Scarborough Fair (D Dorian, Intermediate, ~32.0s)
// ---------------------------------------------------------------------------
const SONG_SCARBOROUGH_FAIR = buildSong({
  id: 'song-scarborough-fair',
  title: 'Scarborough Fair',
  artistOrOrigin: 'Traditional English Ballad',
  difficulty: 'intermediate',
  bpm: 90,
  keyRootMidi: 2, // D
  scaleType: 'dorian',
  description:
    'Haunting English modal ballad in D Dorian — trains clean fifth leaps, lyrical 3/4 phrasing, and the signature raised Dorian sixth (B natural).',
  phrases: [
    {
      lineText: 'Are you going to Scarborough Fair?',
      steps: [
        ['D4', 2, 'Are'],
        ['D4', 1, 'you'],
        ['A4', 2, 'go-'],
        ['A4', 1, 'ing'],
        ['E4', 1, 'to'],
        ['F4', 1, 'Scar-'],
        ['E4', 1, 'brough'],
        ['D4', 3, 'Fair?'],
      ],
    },
    {
      lineText: 'Parsley, sage, rosemary, and thyme;',
      steps: [
        [null, 1],
        ['A4', 1, 'Pars-'],
        ['C5', 1, 'ley,'],
        ['D5', 2, 'sage,'],
        ['C5', 1, 'rose-'],
        ['A4', 1, 'ma-'],
        ['B4', 1, 'ry,'],
        ['G4', 1, 'and'],
        ['A4', 3, 'thyme;'],
      ],
    },
    {
      lineText: 'Remember me to one who lives there,',
      steps: [
        [null, 1],
        ['D5', 1, 'Re-'],
        ['D5', 1, 'mem-'],
        ['D5', 1, 'ber'],
        ['C5', 1, 'me'],
        ['A4', 1, 'to'],
        ['A4', 1, 'one'],
        ['G4', 1, 'who'],
        ['F4', 1, 'lives'],
        ['E4', 3, 'there,'],
      ],
    },
    {
      lineText: 'She once was a true love of mine.',
      steps: [
        ['D4', 2, 'She'],
        ['A4', 1, 'once'],
        ['G4', 2, 'was'],
        ['F4', 1, 'a'],
        ['E4', 1, 'true'],
        ['D4', 1, 'love'],
        ['C4', 1, 'of'],
        ['D4', 3, 'mine.'],
      ],
    },
  ],
  accompaniment: [
    // Phrase 1 (12 beats)
    [['D3', 'F3', 'A3'], 3],
    [['D3', 'F3', 'A3'], 3],
    [['C3', 'E3', 'G3'], 3],
    [['D3', 'F3', 'A3'], 3],
    // Phrase 2 (12 beats)
    [['F3', 'A3', 'C4'], 3],
    [['D3', 'F3', 'A3'], 3],
    [['G2', 'B2', 'D3', 'G3'], 3],
    [['D3', 'F3', 'A3'], 3],
    // Phrase 3 (12 beats)
    [['D3', 'F3', 'A3'], 3],
    [['F3', 'A3', 'C4'], 3],
    [['C3', 'E3', 'G3'], 3],
    [['A2', 'C3', 'E3'], 3],
    // Phrase 4 (12 beats)
    [['D3', 'F3', 'A3'], 3],
    [['G2', 'B2', 'D3'], 3],
    [['C3', 'E3', 'G3'], 3],
    [['D3', 'F3', 'A3'], 3],
  ],
});

// ---------------------------------------------------------------------------
// 6. Swing Low, Sweet Chariot (F Major, Intermediate, ~41.7s)
// ---------------------------------------------------------------------------
const SONG_SWING_LOW = buildSong({
  id: 'song-swing-low',
  title: 'Swing Low, Sweet Chariot',
  artistOrOrigin: 'Traditional Spiritual',
  difficulty: 'intermediate',
  bpm: 92,
  keyRootMidi: 5, // F
  scaleType: 'major',
  description:
    'Rich African-American spiritual in F major blending warm soulful syncopation with expressive call-and-response phrasing.',
  phrases: [
    {
      lineText: 'Swing low, sweet chariot, Coming for to carry me home,',
      steps: [
        ['A4', 1, 'Swing'],
        ['F4', 2, 'low,'],
        ['A4', 1, 'sweet'],
        ['F4', 0.5, 'cha-'],
        ['F4', 0.5, 'ri-'],
        ['D4', 1, 'ot,'],
        ['C4', 1, '~'],
        ['F4', 0.5, 'Com-'],
        ['F4', 0.5, 'ing'],
        ['F4', 0.5, 'for'],
        ['F4', 0.5, 'to'],
        ['A4', 1, 'car-'],
        ['A4', 1, 'ry'],
        ['C5', 1, 'me'],
        ['C5', 3, 'home,'],
        [null, 1],
      ],
    },
    {
      lineText: 'Swing low, sweet chariot, Coming for to carry me home.',
      steps: [
        ['A4', 1, 'Swing'],
        ['F4', 2, 'low,'],
        ['A4', 1, 'sweet'],
        ['F4', 0.5, 'cha-'],
        ['F4', 0.5, 'ri-'],
        ['D4', 1, 'ot,'],
        ['C4', 1, '~'],
        ['F4', 0.5, 'Com-'],
        ['F4', 0.5, 'ing'],
        ['F4', 0.5, 'for'],
        ['F4', 0.5, 'to'],
        ['A4', 1, 'car-'],
        ['G4', 1, 'ry'],
        ['F4', 1, 'me'],
        ['F4', 3, 'home.'],
        [null, 1],
      ],
    },
    {
      lineText: 'I looked over Jordan, and what did I see? Coming for to carry me home,',
      steps: [
        ['A4', 0.5, 'I'],
        ['C5', 0.5, 'looked'],
        ['C5', 1, 'o-'],
        ['C5', 0.5, 'ver'],
        ['A4', 0.5, 'Jor-'],
        ['A4', 1, 'dan,'],
        ['F4', 0.5, 'and'],
        ['F4', 0.5, 'what'],
        ['D4', 0.5, 'did'],
        ['C4', 0.5, 'I'],
        ['C4', 1, 'see?'],
        ['F4', 0.5, 'Com-'],
        ['F4', 0.5, 'ing'],
        ['F4', 0.5, 'for'],
        ['F4', 0.5, 'to'],
        ['A4', 1, 'car-'],
        ['A4', 1, 'ry'],
        ['C5', 1, 'me'],
        ['C5', 3, 'home,'],
        [null, 1],
      ],
    },
    {
      lineText: 'A band of angels coming after me, Coming for to carry me home.',
      steps: [
        ['A4', 0.5, 'A'],
        ['C5', 0.5, 'band'],
        ['C5', 1, 'of'],
        ['C5', 0.5, 'an-'],
        ['A4', 0.5, 'gels'],
        ['A4', 0.5, 'com-'],
        ['F4', 0.5, 'ing'],
        ['F4', 0.5, 'af-'],
        ['F4', 0.5, 'ter'],
        ['D4', 1, 'me,'],
        ['C4', 1, '~'],
        ['F4', 0.5, 'Com-'],
        ['F4', 0.5, 'ing'],
        ['F4', 0.5, 'for'],
        ['F4', 0.5, 'to'],
        ['A4', 1, 'car-'],
        ['G4', 1, 'ry'],
        ['F4', 1, 'me'],
        ['F4', 3, 'home.'],
      ],
    },
  ],
  accompaniment: [
    [null, 1],
    // Chorus 1 (16 beats)
    [['F2', 'A2', 'C3', 'F3'], 4],
    [['Bb2', 'D3', 'F3'], 2],
    [['F2', 'A2', 'C3', 'F3'], 2],
    [['F2', 'A2', 'C3', 'F3'], 4],
    [['C3', 'E3', 'G3', 'Bb3'], 4],
    // Chorus 2 (16 beats)
    [['F2', 'A2', 'C3', 'F3'], 4],
    [['Bb2', 'D3', 'F3'], 2],
    [['F2', 'A2', 'C3', 'F3'], 2],
    [['F2', 'A2', 'C3'], 2],
    [['C3', 'E3', 'G3', 'Bb3'], 2],
    [['F2', 'A2', 'C3', 'F3'], 4],
    // Verse 1a (16 beats)
    [['F2', 'A2', 'C3', 'F3'], 4],
    [['Bb2', 'D3', 'F3'], 2],
    [['F2', 'A2', 'C3', 'F3'], 2],
    [['F2', 'A2', 'C3', 'F3'], 4],
    [['C3', 'E3', 'G3', 'Bb3'], 4],
    // Verse 1b (15 beats)
    [['F2', 'A2', 'C3', 'F3'], 4],
    [['Bb2', 'D3', 'F3'], 2],
    [['F2', 'A2', 'C3', 'F3'], 2],
    [['F2', 'A2', 'C3'], 2],
    [['C3', 'E3', 'G3', 'Bb3'], 2],
    [['F2', 'A2', 'C3', 'F3'], 3],
  ],
});

// ---------------------------------------------------------------------------
// 7. Greensleeves (A Minor, Intermediate, ~43.6s)
// ---------------------------------------------------------------------------
const SONG_GREENSLEEVES = buildSong({
  id: 'song-greensleeves',
  title: 'Greensleeves',
  artistOrOrigin: 'Traditional English Renaissance Ballad',
  difficulty: 'intermediate',
  bpm: 132,
  keyRootMidi: 9, // A
  scaleType: 'minor',
  description:
    'Expressive Elizabethan ballad in A minor weaving natural, melodic, and harmonic minor inflections (F#, G#) through verse and refrain.',
  phrases: [
    {
      lineText: 'Alas, my love, you do me wrong, To cast me off discourteously,',
      steps: [
        ['A3', 1, 'A-'],
        ['C4', 2, 'las,'],
        ['D4', 1, 'my'],
        ['E4', 1.5, 'love,'],
        ['F4', 0.5, 'you'],
        ['E4', 1, 'do'],
        ['D4', 2, 'me'],
        ['B3', 1, 'wrong,'],
        ['G3', 1.5, 'To'],
        ['A3', 0.5, 'cast'],
        ['B3', 1, 'me'],
        ['C4', 2, 'off'],
        ['A3', 1, 'dis-'],
        ['A3', 1.5, 'cour-'],
        ['G#3', 0.5, 'teous-'],
        ['A3', 1, 'ly,'],
        ['B3', 2, 'And'],
        ['G#3', 1, 'I'],
        ['E3', 2, 'have'],
      ],
    },
    {
      lineText: 'And I have loved you oh so long, Delighting in your company.',
      steps: [
        ['A3', 1, 'loved'],
        ['C4', 2, 'you'],
        ['D4', 1, 'oh'],
        ['E4', 1.5, 'so'],
        ['F4', 0.5, '~'],
        ['E4', 1, 'long,'],
        ['D4', 2, 'De-'],
        ['B3', 1, 'light-'],
        ['G3', 1.5, 'ing'],
        ['A3', 0.5, 'in'],
        ['B3', 1, 'your'],
        ['C4', 1.5, 'com-'],
        ['B3', 0.5, 'pa-'],
        ['A3', 1, 'ny,'],
        ['G#3', 1.5, 'in'],
        ['F#3', 0.5, 'your'],
        ['G#3', 1, 'com-'],
        ['A3', 3, 'pa-'],
        ['A3', 2, 'ny.'],
        [null, 1],
      ],
    },
    {
      lineText: 'Greensleeves was all my joy, Greensleeves was my delight,',
      steps: [
        ['G4', 3, 'Green-'],
        ['G4', 1.5, 'sleeves'],
        ['F#4', 0.5, 'was'],
        ['E4', 1, 'all'],
        ['D4', 2, 'my'],
        ['B3', 1, 'joy,'],
        ['G3', 1.5, 'Green-'],
        ['A3', 0.5, 'sleeves'],
        ['B3', 1, 'was'],
        ['C4', 2, 'my'],
        ['A3', 1, 'de-'],
        ['A3', 1.5, 'light,'],
        ['G#3', 0.5, '~'],
        ['A3', 1, '~'],
        ['B3', 2, 'my'],
        ['G#3', 1, 'de-'],
        ['E3', 3, 'light,'],
      ],
    },
    {
      lineText: 'Greensleeves was my heart of gold, And who but my Lady Greensleeves.',
      steps: [
        ['G4', 3, 'Green-'],
        ['G4', 1.5, 'sleeves'],
        ['F#4', 0.5, 'was'],
        ['E4', 1, 'my'],
        ['D4', 2, 'heart'],
        ['B3', 1, 'of'],
        ['G3', 1.5, 'gold,'],
        ['A3', 0.5, 'And'],
        ['B3', 1, 'who'],
        ['C4', 1.5, 'but'],
        ['B3', 0.5, 'my'],
        ['A3', 1, 'La-'],
        ['G#3', 1.5, 'dy'],
        ['F#3', 0.5, 'Green-'],
        ['G#3', 1, '~'],
        ['A3', 3, 'sleeves.'],
        ['A3', 3, '~'],
      ],
    },
  ],
  accompaniment: [
    [null, 1], // pickup
    // Verse half 1 (24 beats)
    [['A2', 'C3', 'E3'], 3],
    [['A2', 'C3', 'E3'], 3],
    [['G2', 'B2', 'D3'], 3],
    [['G2', 'B2', 'D3'], 3],
    [['F2', 'A2', 'C3'], 3],
    [['F2', 'A2', 'C3'], 3],
    [['E2', 'G#2', 'B2', 'E3'], 3],
    [['E2', 'G#2', 'B2', 'E3'], 3],
    // Verse half 2 (24 beats)
    [['A2', 'C3', 'E3'], 3],
    [['A2', 'C3', 'E3'], 3],
    [['G2', 'B2', 'D3'], 3],
    [['G2', 'B2', 'D3'], 3],
    [['F2', 'A2', 'C3'], 3],
    [['E2', 'G#2', 'B2', 'E3'], 3],
    [['A2', 'C3', 'E3'], 3],
    [['A2', 'C3', 'E3'], 3],
    // Refrain half 1 (24 beats)
    [['C3', 'E3', 'G3'], 3],
    [['C3', 'E3', 'G3'], 3],
    [['G2', 'B2', 'D3'], 3],
    [['G2', 'B2', 'D3'], 3],
    [['A2', 'C3', 'E3'], 3],
    [['A2', 'C3', 'E3'], 3],
    [['E2', 'G#2', 'B2', 'E3'], 3],
    [['E2', 'G#2', 'B2', 'E3'], 3],
    // Refrain half 2 (23 beats)
    [['C3', 'E3', 'G3'], 3],
    [['C3', 'E3', 'G3'], 3],
    [['G2', 'B2', 'D3'], 3],
    [['G2', 'B2', 'D3'], 3],
    [['A2', 'C3', 'E3'], 3],
    [['E2', 'G#2', 'B2', 'E3'], 3],
    [['A2', 'C3', 'E3'], 5],
  ],
});

// ---------------------------------------------------------------------------
// 8. Danny Boy (Eb Major, Intermediate, ~43.6s)
// ---------------------------------------------------------------------------
const SONG_DANNY_BOY = buildSong({
  id: 'song-danny-boy',
  title: 'Danny Boy',
  artistOrOrigin: 'Londonderry Air / Frederic Weatherly',
  difficulty: 'intermediate',
  bpm: 88,
  keyRootMidi: 3, // Eb
  scaleType: 'major',
  description:
    'Soaring Irish lyrical showcase in Eb major — builds sustained breath control, legato arching phrases, and confident upper-register climaxes.',
  phrases: [
    {
      lineText: 'Oh Danny Boy, the pipes, the pipes are calling,',
      steps: [
        ['D4', 0.5, 'Oh'],
        ['Eb4', 0.5, 'Dan-'],
        ['F4', 0.5, 'ny'],
        ['G4', 1.5, 'Boy,'],
        ['F4', 0.5, 'the'],
        ['G4', 0.5, 'pipes,'],
        ['C5', 0.5, 'the'],
        ['Bb4', 0.5, 'pipes'],
        ['G4', 0.5, 'are'],
        ['F4', 0.5, 'call-'],
        ['Eb4', 0.5, '~'],
        ['C4', 1.5, 'ing,'],
      ],
    },
    {
      lineText: 'From glen to glen, and down the mountain side.',
      steps: [
        ['Eb4', 0.5, 'From'],
        ['G4', 0.5, 'glen'],
        ['Ab4', 0.5, 'to'],
        ['Bb4', 1.5, 'glen,'],
        ['C5', 0.5, 'and'],
        ['Bb4', 0.5, 'down'],
        ['G4', 0.5, 'the'],
        ['Eb4', 0.5, 'moun-'],
        ['G4', 0.5, 'tain'],
        ['F4', 2.5, 'side.'],
      ],
    },
    {
      lineText: 'The summer’s gone, and all the roses falling,',
      steps: [
        ['D4', 0.5, 'The'],
        ['Eb4', 0.5, 'sum-'],
        ['F4', 0.5, 'mer’s'],
        ['G4', 1.5, 'gone,'],
        ['F4', 0.5, 'and'],
        ['G4', 0.5, 'all'],
        ['C5', 0.5, 'the'],
        ['Bb4', 0.5, 'ro-'],
        ['G4', 0.5, 'ses'],
        ['F4', 0.5, 'fall-'],
        ['Eb4', 0.5, '~'],
        ['C4', 1.5, 'ing,'],
      ],
    },
    {
      lineText: '’Tis you, ’tis you must go and I must bide.',
      steps: [
        ['D4', 0.5, '’Tis'],
        ['Eb4', 0.5, 'you,'],
        ['F4', 0.5, '’tis'],
        ['G4', 1.5, 'you'],
        ['Ab4', 0.5, 'must'],
        ['G4', 0.5, 'go'],
        ['F4', 0.5, 'and'],
        ['Eb4', 0.5, 'I'],
        ['D4', 0.5, 'must'],
        ['Eb4', 2.5, 'bide.'],
      ],
    },
    {
      lineText: 'But come ye back when summer’s in the meadow,',
      steps: [
        ['Bb4', 0.5, 'But'],
        ['C5', 0.5, 'come'],
        ['D5', 0.5, 'ye'],
        ['Eb5', 1.5, 'back'],
        ['D5', 0.5, 'when'],
        ['D5', 0.5, 'sum-'],
        ['C5', 0.5, 'mer’s'],
        ['Bb4', 0.5, 'in'],
        ['G4', 0.5, 'the'],
        ['F4', 0.5, 'mea-'],
        ['Eb4', 2, 'dow,'],
      ],
    },
    {
      lineText: 'Or when the valley’s hushed and white with snow,',
      steps: [
        ['Bb4', 0.5, 'Or'],
        ['C5', 0.5, 'when'],
        ['D5', 0.5, 'the'],
        ['Eb5', 1.5, 'val-'],
        ['D5', 0.5, 'ley’s'],
        ['D5', 0.5, 'hushed'],
        ['C5', 0.5, 'and'],
        ['Bb4', 0.5, 'white'],
        ['G4', 0.5, 'with'],
        ['F4', 2.5, 'snow,'],
      ],
    },
    {
      lineText: '’Tis I’ll be here in sunshine or in shadow,',
      steps: [
        ['Bb4', 0.5, '’Tis'],
        ['Bb4', 0.5, 'I’ll'],
        ['Bb4', 0.5, 'be'],
        ['G5', 1.5, 'here'],
        ['F5', 0.5, 'in'],
        ['F5', 0.5, 'sun-'],
        ['Eb5', 0.5, 'shine'],
        ['C5', 0.5, 'or'],
        ['Bb4', 0.5, 'in'],
        ['G4', 0.5, 'sha-'],
        ['Eb4', 2, 'dow,'],
      ],
    },
    {
      lineText: 'Oh Danny Boy, oh Danny Boy, I love you so!',
      steps: [
        ['D4', 0.5, 'Oh'],
        ['Eb4', 0.5, 'Dan-'],
        ['F4', 0.5, 'ny'],
        ['G4', 1.5, 'Boy,'],
        ['C5', 0.5, 'oh'],
        ['Bb4', 0.5, 'Dan-'],
        ['G4', 0.5, 'ny'],
        ['F4', 0.5, 'Boy,'],
        ['Eb4', 0.5, 'I'],
        ['C4', 0.5, 'love'],
        ['D4', 0.5, 'you'],
        ['Eb4', 2.5, 'so!'],
      ],
    },
  ],
  accompaniment: [
    [null, 1.5], // 3-eighth pickup
    // A1 (16 beats)
    [['Eb3', 'G3', 'Bb3'], 2],
    [['Eb3', 'G3', 'Bb3', 'Db4'], 2],
    [['Ab2', 'C3', 'Eb3', 'Ab3'], 2],
    [['F2', 'C3', 'F3', 'Ab3'], 2],
    [['Eb3', 'G3', 'Bb3'], 2],
    [['C3', 'Eb3', 'G3'], 2],
    [['Bb2', 'D3', 'F3', 'Ab3'], 4],
    // A2 (16 beats)
    [['Eb3', 'G3', 'Bb3'], 2],
    [['Eb3', 'G3', 'Bb3', 'Db4'], 2],
    [['Ab2', 'C3', 'Eb3', 'Ab3'], 2],
    [['F2', 'C3', 'F3', 'Ab3'], 2],
    [['Eb3', 'G3', 'Bb3'], 2],
    [['Bb2', 'D3', 'F3', 'Ab3'], 2],
    [['Eb3', 'G3', 'Bb3'], 4],
    // B1 (16 beats)
    [['Ab2', 'C3', 'Eb3', 'Ab3'], 2],
    [['Eb3', 'G3', 'Bb3'], 2],
    [['C3', 'Eb3', 'G3'], 2],
    [['Eb3', 'G3', 'Bb3'], 2],
    [['Ab2', 'C3', 'Eb3', 'Ab3'], 2],
    [['Eb3', 'G3', 'Bb3'], 2],
    [['Bb2', 'D3', 'F3', 'Ab3'], 4],
    // B2 (15.5 beats)
    [['Eb3', 'G3', 'Bb3'], 2],
    [['Ab2', 'C3', 'Eb3', 'Ab3'], 2],
    [['C3', 'Eb3', 'G3'], 2],
    [['Eb3', 'G3', 'Bb3'], 2],
    [['Ab2', 'C3', 'Eb3', 'Ab3'], 2],
    [['Bb2', 'D3', 'F3', 'Ab3'], 2],
    [['Eb3', 'G3', 'Bb3'], 3.5],
  ],
});

/**
 * 8 complete public-domain sing-along songs built into Cantio.
 */
export const BUILTIN_SONGS: SongDefinition[] = [
  SONG_ROW_YOUR_BOAT,
  SONG_ODE_TO_JOY,
  SONG_AMAZING_GRACE,
  SONG_AULD_LANG_SYNE,
  SONG_SCARBOROUGH_FAIR,
  SONG_SWING_LOW,
  SONG_GREENSLEEVES,
  SONG_DANNY_BOY,
];

export function getBuiltinSongById(id: string): SongDefinition | undefined {
  return BUILTIN_SONGS.find((song) => song.id === id);
}
