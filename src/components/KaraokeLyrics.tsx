import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Clock,
  Edit3,
  Minus,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import type { LrcLine } from '../types/models';
import { formatTimeMs, formatTimePreciseMs } from './pitchFormat';
import './studio-components.css';

export interface KaraokeLyricsProps {
  lyrics: LrcLine[];
  currentTimeMs: number;
  onSaveLyrics?: (lines: LrcLine[]) => void;
  onSeek?: (timeMs: number) => void;
  isPlaying?: boolean;
  onTogglePlayback?: () => void;
  editable?: boolean;
  title?: string;
  className?: string;
}

interface DraftSyncLine {
  id: number;
  timeMs: number | null;
  text: string;
}

function parsePlainOrLrcText(raw: string): DraftSyncLine[] {
  const lines = raw.split(/\r?\n/);
  const result: DraftSyncLine[] = [];
  let nextId = 1;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    // Support optional [mm:ss.xx] prefix when pasting .lrc text
    const lrcMatch = trimmed.match(/^\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]\s*(.*)$/);
    if (lrcMatch) {
      const mins = Number(lrcMatch[1]);
      const secs = Number(lrcMatch[2]);
      const fracStr = lrcMatch[3] ?? '0';
      const msFrac =
        fracStr.length === 1
          ? Number(fracStr) * 100
          : fracStr.length === 2
            ? Number(fracStr) * 10
            : Number(fracStr);
      const timeMs = mins * 60000 + secs * 1000 + msFrac;
      const text = lrcMatch[4].trim();
      if (text) {
        result.push({ id: nextId++, timeMs, text });
      }
    } else {
      result.push({ id: nextId++, timeMs: null, text: trimmed });
    }
  }
  return result;
}

export const KaraokeLyrics: React.FC<KaraokeLyricsProps> = ({
  lyrics,
  currentTimeMs,
  onSaveLyrics,
  onSeek,
  isPlaying = false,
  onTogglePlayback,
  editable = true,
  title = 'Lyrics Prompter',
  className = '',
}) => {
  const [editorOpen, setEditorOpen] = useState(false);
  const [pasteMode, setPasteMode] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [draftLines, setDraftLines] = useState<DraftSyncLine[]>([]);
  const [cursorIndex, setCursorIndex] = useState(0);

  const prompterRef = useRef<HTMLDivElement | null>(null);
  const syncListRef = useRef<HTMLDivElement | null>(null);
  const lineRefs = useRef<Map<number, HTMLButtonElement>>(new Map());
  const syncRowRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const currentTimeRef = useRef(currentTimeMs);
  currentTimeRef.current = currentTimeMs;

  const sortedLyrics = useMemo(
    () => [...lyrics].sort((a, b) => a.timeMs - b.timeMs),
    [lyrics],
  );

  // Active lyric index (with subtle 80ms visual anticipation)
  const activeIndex = useMemo(() => {
    if (sortedLyrics.length === 0) return -1;
    let idx = -1;
    for (let i = 0; i < sortedLyrics.length; i++) {
      if (sortedLyrics[i].timeMs <= currentTimeMs + 80) {
        idx = i;
      } else {
        break;
      }
    }
    return idx;
  }, [sortedLyrics, currentTimeMs]);

  // Smoothly keep active line centered in the prompter container without scrolling the page
  useEffect(() => {
    if (editorOpen) return;
    const container = prompterRef.current;
    if (!container) return;
    const targetIdx = activeIndex >= 0 ? activeIndex : 0;
    const el = lineRefs.current.get(targetIdx);
    if (!el) return;

    const desiredTop = Math.max(0, el.offsetTop - container.clientHeight * 0.32);
    container.scrollTo({ top: desiredTop, behavior: 'smooth' });
  }, [activeIndex, editorOpen]);

  // Keep current tap-to-sync cursor row visible inside editor scroll list
  useEffect(() => {
    if (!editorOpen || pasteMode) return;
    const container = syncListRef.current;
    const row = syncRowRefs.current.get(cursorIndex);
    if (!container || !row) return;
    const desiredTop = Math.max(0, row.offsetTop - container.clientHeight * 0.35);
    container.scrollTo({ top: desiredTop, behavior: 'smooth' });
  }, [cursorIndex, editorOpen, pasteMode]);

  const openEditor = () => {
    if (sortedLyrics.length > 0) {
      setDraftLines(
        sortedLyrics.map((l, idx) => ({
          id: idx + 1,
          timeMs: l.timeMs,
          text: l.text,
        })),
      );
      setPasteMode(false);
      setCursorIndex(0);
    } else {
      setDraftLines([]);
      setPasteText('');
      setPasteMode(true);
      setCursorIndex(0);
    }
    setEditorOpen(true);
  };

  const handleLoadFromPaste = () => {
    const parsed = parsePlainOrLrcText(pasteText);
    setDraftLines(parsed);
    const firstUnstamped = parsed.findIndex((l) => l.timeMs === null);
    setCursorIndex(firstUnstamped >= 0 ? firstUnstamped : 0);
    setPasteMode(false);
  };

  const handleStampNext = useCallback(() => {
    setDraftLines((prev) => {
      if (prev.length === 0 || cursorIndex >= prev.length) return prev;
      const next = [...prev];
      next[cursorIndex] = {
        ...next[cursorIndex],
        timeMs: Math.max(0, Math.round(currentTimeRef.current)),
      };
      return next;
    });
    setCursorIndex((idx) => Math.min(draftLines.length, idx + 1));
  }, [cursorIndex, draftLines.length]);

  // Keyboard shortcut: press 'T' to stamp next line while sync editor is open
  useEffect(() => {
    if (!editorOpen || pasteMode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }
      if ((e.key === 't' || e.key === 'T') && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        handleStampNext();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editorOpen, pasteMode, handleStampNext]);

  const nudgeLineTime = (index: number, deltaMs: number) => {
    setDraftLines((prev) =>
      prev.map((line, i) => {
        if (i !== index) return line;
        const base = line.timeMs ?? Math.round(currentTimeRef.current);
        return { ...line, timeMs: Math.max(0, base + deltaMs) };
      }),
    );
  };

  const updateLineText = (index: number, text: string) => {
    setDraftLines((prev) =>
      prev.map((line, i) => (i === index ? { ...line, text } : line)),
    );
  };

  const clearLineTime = (index: number) => {
    setDraftLines((prev) =>
      prev.map((line, i) => (i === index ? { ...line, timeMs: null } : line)),
    );
    setCursorIndex(index);
  };

  const clearAllTimestamps = () => {
    setDraftLines((prev) => prev.map((line) => ({ ...line, timeMs: null })));
    setCursorIndex(0);
  };

  const removeDraftLine = (index: number) => {
    setDraftLines((prev) => prev.filter((_, i) => i !== index));
    setCursorIndex((c) => Math.max(0, Math.min(c, draftLines.length - 2)));
  };

  const addEmptyDraftLine = () => {
    setDraftLines((prev) => {
      const maxId = prev.reduce((acc, l) => Math.max(acc, l.id), 0);
      return [...prev, { id: maxId + 1, timeMs: null, text: '' }];
    });
  };

  const handleSave = () => {
    if (!onSaveLyrics) {
      setEditorOpen(false);
      return;
    }
    // Preserve unstamped lines spaced cleanly after the previous timestamp so no user text is lost
    let lastTime = 0;
    const finalized: LrcLine[] = [];
    for (const line of draftLines) {
      const cleaned = line.text.trim();
      if (!cleaned) continue;
      const t = line.timeMs !== null ? line.timeMs : lastTime + 3000;
      lastTime = t;
      finalized.push({ timeMs: Math.max(0, Math.round(t)), text: cleaned });
    }
    finalized.sort((a, b) => a.timeMs - b.timeMs);
    onSaveLyrics(finalized);
    setEditorOpen(false);
  };

  const canEdit = editable && Boolean(onSaveLyrics);

  return (
    <section className={`karaoke-card ${className}`.trim()} aria-label="Karaoke lyrics">
      <div className="karaoke-header">
        <div className="row-sm">
          <span className="karaoke-title">{editorOpen ? 'Tap-to-Sync Lyrics Editor' : title}</span>
          {!editorOpen && sortedLyrics.length > 0 && (
            <span className="badge badge-neutral mono">
              {activeIndex >= 0 ? `${activeIndex + 1}/${sortedLyrics.length}` : `${sortedLyrics.length} lines`}
            </span>
          )}
        </div>

        <div className="row-sm">
          {!editorOpen && canEdit && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={openEditor}
            >
              <Edit3 size={13} />
              Edit / Sync Lyrics
            </button>
          )}
          {editorOpen && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setEditorOpen(false)}
              aria-label="Close lyrics editor"
            >
              <X size={14} />
              Cancel
            </button>
          )}
        </div>
      </div>

      {!editorOpen ? (
        sortedLyrics.length === 0 ? (
          <div className="karaoke-empty">
            <span>No synced lyrics for this track yet.</span>
            {canEdit && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={openEditor}
              >
                <Edit3 size={13} />
                Paste &amp; Sync Lyrics
              </button>
            )}
          </div>
        ) : (
          <div ref={prompterRef} className="karaoke-prompter" role="region" aria-label="Synced lyrics prompter">
            {sortedLyrics.map((line, index) => {
              const delta = index - activeIndex;
              let stateClass = 'karaoke-line-far';
              if (activeIndex === -1) {
                stateClass = index < 2 ? 'karaoke-line-next' : 'karaoke-line-far';
              } else if (delta === 0) {
                stateClass = 'karaoke-line-active';
              } else if (delta === -1) {
                stateClass = 'karaoke-line-prev';
              } else if (delta === 1 || delta === 2) {
                stateClass = 'karaoke-line-next';
              }

              return (
                <button
                  key={`${line.timeMs}-${index}`}
                  ref={(node) => {
                    if (node) lineRefs.current.set(index, node);
                    else lineRefs.current.delete(index);
                  }}
                  type="button"
                  className={`karaoke-line ${stateClass}${onSeek ? ' clickable' : ''}`}
                  onClick={() => onSeek?.(line.timeMs)}
                  disabled={!onSeek}
                  aria-current={delta === 0 ? 'true' : undefined}
                >
                  <span className="karaoke-line-time">{formatTimeMs(line.timeMs)}</span>
                  <span className="selectable">{line.text}</span>
                </button>
              );
            })}
          </div>
        )
      ) : (
        <div className="karaoke-editor">
          {pasteMode ? (
            <div className="stack-sm">
              <label className="field-label" htmlFor="karaoke-paste-input">
                Paste plain lyrics (one line per phrase) or .lrc timestamps
              </label>
              <textarea
                id="karaoke-paste-input"
                className="textarea-input"
                rows={7}
                placeholder={'Amazing grace, how sweet the sound\nThat saved a wretch like me\n...'}
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
              />
              <div className="row-between">
                <span className="field-hint">
                  Tip: Paste lines first, then play the track and tap T to stamp each line in real time.
                </span>
                <div className="row-sm">
                  {draftLines.length > 0 && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => setPasteMode(false)}
                    >
                      Back to Sync
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={handleLoadFromPaste}
                    disabled={!pasteText.trim()}
                  >
                    Load Lines for Sync
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <>
              <div className="karaoke-sync-toolbar">
                <div className="row-sm">
                  {onTogglePlayback && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={onTogglePlayback}
                    >
                      {isPlaying ? <Pause size={13} /> : <Play size={13} />}
                      {isPlaying ? 'Pause' : 'Play'}
                    </button>
                  )}
                  <span className="badge badge-neutral mono">
                    <Clock size={12} />
                    {formatTimePreciseMs(currentTimeMs)}
                  </span>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={handleStampNext}
                    disabled={draftLines.length === 0 || cursorIndex >= draftLines.length}
                  >
                    Tap to Stamp Next Line <span className="kbd">T</span>
                  </button>
                </div>

                <div className="row-sm">
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => {
                      setPasteText(
                        draftLines
                          .map((l) =>
                            l.timeMs !== null
                              ? `[${formatTimePreciseMs(l.timeMs)}] ${l.text}`
                              : l.text,
                          )
                          .join('\n'),
                      );
                      setPasteMode(true);
                    }}
                  >
                    Paste Text
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={clearAllTimestamps}
                    title="Clear all timestamps"
                  >
                    <RotateCcw size={13} />
                    Reset Times
                  </button>
                </div>
              </div>

              <div ref={syncListRef} className="karaoke-sync-list">
                {draftLines.map((line, index) => {
                  const isCursor = index === cursorIndex;
                  return (
                    <div
                      key={line.id}
                      ref={(node) => {
                        if (node) syncRowRefs.current.set(index, node);
                        else syncRowRefs.current.delete(index);
                      }}
                      className={`karaoke-sync-row${isCursor ? ' cursor' : ''}`}
                    >
                      <span className="karaoke-sync-index">{index + 1}</span>
                      <button
                        type="button"
                        className={`karaoke-sync-time${line.timeMs === null ? ' unstamped' : ''}`}
                        onClick={() => setCursorIndex(index)}
                        title="Click to target this line for next stamp"
                      >
                        {line.timeMs !== null ? formatTimePreciseMs(line.timeMs) : '--:--.-'}
                      </button>

                      <div className="row-sm" style={{ gap: 2 }}>
                        <button
                          type="button"
                          className="mixer-stepper-btn"
                          onClick={() => nudgeLineTime(index, -200)}
                          title="Shift earlier by 0.2s"
                          aria-label={`Shift line ${index + 1} earlier by 200ms`}
                        >
                          <Minus size={11} />
                        </button>
                        <button
                          type="button"
                          className="mixer-stepper-btn"
                          onClick={() => nudgeLineTime(index, 200)}
                          title="Shift later by 0.2s"
                          aria-label={`Shift line ${index + 1} later by 200ms`}
                        >
                          <Plus size={11} />
                        </button>
                      </div>

                      <input
                        type="text"
                        className="karaoke-sync-text-input"
                        value={line.text}
                        onChange={(e) => updateLineText(index, e.target.value)}
                        onFocus={() => setCursorIndex(index)}
                        placeholder="Lyric line..."
                        aria-label={`Lyric line ${index + 1}`}
                      />

                      <button
                        type="button"
                        className="mixer-stepper-btn"
                        onClick={() => clearLineTime(index)}
                        title="Clear timestamp"
                        aria-label={`Clear timestamp for line ${index + 1}`}
                      >
                        <RotateCcw size={12} />
                      </button>
                      <button
                        type="button"
                        className="mixer-stepper-btn"
                        onClick={() => removeDraftLine(index)}
                        title="Remove line"
                        aria-label={`Remove line ${index + 1}`}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  );
                })}
              </div>

              <div className="row-between">
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={addEmptyDraftLine}
                >
                  <Plus size={13} />
                  Add Line
                </button>
                <div className="row-sm">
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setEditorOpen(false)}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={handleSave}
                  >
                    <Save size={13} />
                    Save Synced Lyrics
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
};
