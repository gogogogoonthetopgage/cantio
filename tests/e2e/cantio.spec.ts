import fs from 'node:fs';
import path from 'node:path';
import { test, expect, type BrowserContext, type Page } from '@playwright/test';

const SCREENSHOT_DIR =
  '/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/36442d4e-6115-43e6-864f-b348b62d0962/screenshots';

// ---------------------------------------------------------------------------
// Synthetic Binary Fixture Generators (Valid Multi-Track MIDI + PCM WAV)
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

function buildTrackChunk(eventsBytes: number[]): number[] {
  const body = [...eventsBytes, 0x00, 0xff, 0x2f, 0x00];
  return [...asciiBytes('MTrk'), ...writeUint32BE(body.length), ...body];
}

function createSyntheticMultiTrackMidi(): Buffer {
  const ppq = 480;

  const conductorEvents = [
    ...textMeta(0, 0x03, 'Twilight Serenade'),
    ...tempoEvent(0, 110),
  ];

  // Track 1: Polyphonic Piano Chords (Ch 1)
  const pianoEvents = [
    ...textMeta(0, 0x03, 'Studio Piano'),
    ...writeVLQ(0), 0x91, 48, 78,
    ...writeVLQ(0), 0x91, 52, 78,
    ...writeVLQ(0), 0x91, 55, 78,
    ...writeVLQ(960), 0x81, 48, 0,
    ...writeVLQ(0), 0x81, 52, 0,
    ...writeVLQ(0), 0x81, 55, 0,
    ...writeVLQ(0), 0x91, 53, 78,
    ...writeVLQ(0), 0x91, 57, 78,
    ...writeVLQ(0), 0x91, 60, 78,
    ...writeVLQ(960), 0x81, 53, 0,
    ...writeVLQ(0), 0x81, 57, 0,
    ...writeVLQ(0), 0x81, 60, 0,
  ];

  // Track 2: Monophonic Lead Vocal with embedded lyrics (Ch 0)
  const vocalEvents = [
    ...textMeta(0, 0x03, 'Lead Vocal'),
    ...textMeta(0, 0x05, 'Twi-'),
    ...writeVLQ(0), 0x90, 60, 102,
    ...writeVLQ(480), 0x80, 60, 0,
    ...textMeta(0, 0x05, 'light'),
    ...writeVLQ(0), 0x90, 64, 102,
    ...writeVLQ(480), 0x80, 64, 0,
    ...textMeta(0, 0x05, '/gen-'),
    ...writeVLQ(0), 0x90, 67, 104,
    ...writeVLQ(480), 0x80, 67, 0,
    ...textMeta(0, 0x05, 'tle'),
    ...writeVLQ(0), 0x90, 65, 100,
    ...writeVLQ(480), 0x80, 65, 0,
  ];

  // Track 3: Percussion (Ch 9)
  const drumEvents = [
    ...textMeta(0, 0x03, 'Drum Kit'),
    ...writeVLQ(0), 0x99, 36, 100,
    ...writeVLQ(480), 0x89, 36, 0,
    ...writeVLQ(0), 0x99, 38, 100,
    ...writeVLQ(480), 0x89, 38, 0,
  ];

  const chunks = [
    buildTrackChunk(conductorEvents),
    buildTrackChunk(pianoEvents),
    buildTrackChunk(vocalEvents),
    buildTrackChunk(drumEvents),
  ];

  const header = [
    ...asciiBytes('MThd'),
    ...writeUint32BE(6),
    ...writeUint16BE(1),
    ...writeUint16BE(chunks.length),
    ...writeUint16BE(ppq),
  ];

  const all: number[] = [...header];
  for (const chunk of chunks) {
    all.push(...chunk);
  }
  return Buffer.from(all);
}

/**
 * Generates a valid 2.0-second stereo 16-bit PCM WAV buffer containing a clear
 * vocal-formant melodic line (A4 440 Hz -> C5 523.25 Hz) so decodeAudioData and
 * offline YIN pitch contour extraction work deterministically.
 */
function createSyntheticPcmWav(durationSec = 2.0, sampleRate = 44100): Buffer {
  const numChannels = 2;
  const bitsPerSample = 16;
  const bytesPerSample = bitsPerSample / 8;
  const numFrames = Math.floor(durationSec * sampleRate);
  const dataSize = numFrames * numChannels * bytesPerSample;
  const buf = Buffer.alloc(44 + dataSize);

  // RIFF header
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8, 'ascii');

  // fmt subchunk
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16); // PCM chunk size
  buf.writeUInt16LE(1, 20); // PCM format
  buf.writeUInt16LE(numChannels, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * numChannels * bytesPerSample, 28);
  buf.writeUInt16LE(numChannels * bytesPerSample, 32);
  buf.writeUInt16LE(bitsPerSample, 34);

  // data subchunk
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataSize, 40);

  let phase = 0;
  const twoPi = 2 * Math.PI;
  for (let i = 0; i < numFrames; i++) {
    const t = i / sampleRate;
    const freq = t < durationSec * 0.5 ? 440.0 : 523.251; // A4 -> C5
    phase += (twoPi * freq) / sampleRate;
    if (phase > twoPi) phase -= twoPi;

    // Smooth fade-in/out envelope
    const fade = Math.min(1, t / 0.04, (durationSec - t) / 0.04);
    const vocal =
      fade *
      0.42 *
      (Math.sin(phase) + 0.45 * Math.sin(2 * phase) + 0.2 * Math.sin(3 * phase));

    // Centered vocal in both L & R channels
    const sampleInt = Math.max(-32767, Math.min(32767, Math.round(vocal * 32767)));
    const offset = 44 + i * numChannels * bytesPerSample;
    buf.writeInt16LE(sampleInt, offset);
    buf.writeInt16LE(sampleInt, offset + 2);
  }

  return buf;
}

// ---------------------------------------------------------------------------
// Canvas & Layout Verification Helpers
// ---------------------------------------------------------------------------

async function assertCanvasRenderedNonBlank(page: Page, selector = 'canvas') {
  const stats = await page.locator(selector).first().evaluate((el) => {
    const canvas = el as HTMLCanvasElement;
    const ctx = canvas.getContext('2d');
    if (!ctx || canvas.width === 0 || canvas.height === 0) {
      return { width: canvas.width, height: canvas.height, distinctColors: 0, nonTransparent: 0 };
    }
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    const colors = new Set<string>();
    let nonTransparent = 0;
    // Sample stride across the full canvas for fast, thorough color coverage verification
    const stride = 4 * 17;
    for (let i = 0; i < img.length; i += stride) {
      const a = img[i + 3];
      if (a > 0) {
        nonTransparent++;
        if (colors.size < 40) {
          // Quantize slightly to count visually distinct tones
          const r = img[i] >> 3;
          const g = img[i + 1] >> 3;
          const b = img[i + 2] >> 3;
          colors.add(`${r},${g},${b}`);
        }
      }
    }
    return {
      width: canvas.width,
      height: canvas.height,
      distinctColors: colors.size,
      nonTransparent,
    };
  });

  expect(stats.width).toBeGreaterThan(200);
  expect(stats.height).toBeGreaterThan(100);
  expect(stats.nonTransparent).toBeGreaterThan(100);
  expect(stats.distinctColors).toBeGreaterThanOrEqual(4);
}

async function assertNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => {
    const docOverflow = document.documentElement.scrollWidth - document.documentElement.clientWidth;
    const stage = document.querySelector('.stage-scroll') as HTMLElement | null;
    const stageOverflow = stage ? stage.scrollWidth - stage.clientWidth : 0;
    return { docOverflow, stageOverflow };
  });
  expect(overflow.docOverflow).toBeLessThanOrEqual(2);
  expect(overflow.stageOverflow).toBeLessThanOrEqual(2);
}

// ---------------------------------------------------------------------------
// End-to-End Verification Suite
// ---------------------------------------------------------------------------

test.describe.serial('Cantio Vocal Studio — Complete End-to-End Verification', () => {
  let context: BrowserContext;
  let page: Page;
  let pageErrors: string[] = [];
  let consoleErrors: string[] = [];

  test.beforeAll(async ({ browser }) => {
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
    context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      acceptDownloads: true,
    });
    page = await context.newPage();

    page.on('pageerror', (err) => {
      pageErrors.push(`pageerror: ${err.message}`);
    });
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(`console.error: ${msg.text()}`);
      }
    });
  });

  test.beforeEach(() => {
    pageErrors = [];
    consoleErrors = [];
  });

  test.afterEach(() => {
    expect(pageErrors, `Unexpected uncaught page errors:\n${pageErrors.join('\n')}`).toEqual([]);
    expect(consoleErrors, `Unexpected console.error logs:\n${consoleErrors.join('\n')}`).toEqual([]);
  });

  test.afterAll(async () => {
    await context.close();
  });

  test('a. Home / Daily Studio renders cleanly with range prompt, 3-stage Daily Workout, and zero errors', async () => {
    await page.goto('/', { waitUntil: 'networkidle' });

    await expect(page.locator('#nav-home')).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('[data-view="home"]')).toBeVisible();
    await expect(page.locator('#btn-home-range-badge')).toContainText('Calibrate Vocal Range');
    await expect(page.locator('#sidebar-range-status')).toContainText('Calibrate Range');

    // Daily Workout 3 stages + start button
    await expect(page.locator('#btn-start-workout')).toBeVisible();
    await expect(page.locator('#btn-workout-stage-warmup')).toBeVisible();
    await expect(page.locator('#btn-workout-stage-drill')).toBeVisible();
    await expect(page.locator('#btn-workout-stage-song')).toBeVisible();

    // Free practice quick-launch cards
    await expect(page.locator('#card-launch-studio')).toBeVisible();
    await expect(page.locator('#card-launch-warmups')).toBeVisible();
    await expect(page.locator('#card-launch-ear')).toBeVisible();
    await expect(page.locator('#card-launch-singalong')).toBeVisible();

    // Sidebar logo image loaded properly
    const logoLoaded = await page.locator('.sidebar-brand-emblem').evaluate((el) => {
      const img = el as HTMLImageElement;
      return img.complete && img.naturalWidth > 0;
    });
    expect(logoLoaded).toBe(true);

    await assertNoHorizontalOverflow(page);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'home-dark.png') });
  });

  test('b. Range Finder calibration completes Steps 1->2->3 with Simulated Voice, updates sidebar, and persists across reload', async () => {
    await page.locator('#nav-range').click();
    await expect(page.locator('[data-view="range"]')).toBeVisible();

    // Step 1: Enable Simulated Voice Mode
    await page.locator('#btn-range-enable-sim').click();
    await expect(page.locator('#sidebar-audio-toggle')).toContainText('Sim Voice', {
      timeout: 5000,
    });
    await page.locator('#btn-range-to-low').click();

    // Step 2: Capture Comfortable Low Note (C3)
    await expect(page.locator('#range-sim-controls')).toBeVisible();
    await page.locator('#btn-sim-preset-c3').click();
    await expect(page.locator('.tuner-note-primary')).toContainText('C3', { timeout: 5000 });
    // Wait for auto-hold lock (~800ms) or confirm capture
    await expect(page.locator('#range-low-note-value')).toContainText('C3', { timeout: 5000 });
    await page.locator('#btn-range-to-high').click();

    // Step 3: Capture Comfortable High Note (G4)
    await page.locator('#btn-sim-preset-g4').click();
    await expect(page.locator('.tuner-note-primary')).toContainText('G4', { timeout: 5000 });
    await expect(page.locator('#range-high-note-value')).toContainText('G4', { timeout: 5000 });

    // Summary panel computes voice type and span
    await expect(page.locator('#range-summary-panel')).toBeVisible();
    await expect(page.locator('#range-summary-full-span')).toContainText('C3');
    await expect(page.locator('#range-summary-full-span')).toContainText('G4');
    const voiceTypeText = (await page.locator('#range-summary-voice-type').textContent())?.trim() ?? '';
    expect(voiceTypeText.length).toBeGreaterThan(2);

    // Save calibrated range & verify sidebar updates
    await page.locator('#btn-save-range').click();
    await expect(page.locator('#range-saved-confirmation')).toBeVisible();
    await expect(page.locator('#sidebar-range-status')).toContainText(voiceTypeText);
    await expect(page.locator('#sidebar-range-status')).toContainText('C3');
    await expect(page.locator('#sidebar-range-status')).toContainText('G4');

    await assertNoHorizontalOverflow(page);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'range-finder-dark.png') });

    // Reload page and confirm range persisted in local storage
    await page.reload({ waitUntil: 'networkidle' });
    await expect(page.locator('#sidebar-range-status')).toContainText(voiceTypeText, {
      timeout: 5000,
    });
    await expect(page.locator('#sidebar-range-status')).toContainText('C3');
    await expect(page.locator('#sidebar-range-status')).toContainText('G4');
  });

  test('c. Live Pitch Studio renders non-blank highway, updates TunerGauge, responds to PianoKeyboard, and opens TakeReviewModal', async () => {
    await page.locator('#nav-studio').click();
    await expect(page.locator('[data-view="studio"]')).toBeVisible();

    // Start simulated voice input
    await page.locator('#btn-studio-toggle-mic').click();
    await expect(page.locator('#sidebar-audio-toggle')).toContainText('Sim Voice', {
      timeout: 5000,
    });

    // Adjust simulated pitch slider to G4 (MIDI 67)
    const simSlider = page.locator('#slider-studio-sim-midi');
    await expect(simSlider).toBeVisible();
    await simSlider.fill('67');
    await simSlider.dispatchEvent('input');

    // Verify TunerGauge updates with live note & cents, and Clarity bar renders visibly
    await expect(page.locator('.tuner-note-primary')).toContainText('G4', { timeout: 5000 });
    await expect(page.locator('.tuner-cents-readout')).not.toHaveText('—');
    const clarityFillWidth = await page.locator('.tuner-clarity-fill').first().evaluate((el) => {
      return el.getBoundingClientRect().width;
    });
    expect(clarityFillWidth).toBeGreaterThan(20);

    // Let scrolling pitch trace populate across the canvas
    await page.waitForTimeout(1000);
    await assertCanvasRenderedNonBlank(page, '[data-view="studio"] canvas');

    // Click a key on PianoKeyboard (C4) and verify target locks
    const c4Key = page.locator('.piano-white-key[aria-label="Play C4"]').first();
    await expect(c4Key).toBeVisible();
    await c4Key.dispatchEvent('pointerdown', { pointerId: 1, bubbles: true });
    await page.waitForTimeout(120);
    await c4Key.dispatchEvent('pointerup', { pointerId: 1, bubbles: true });
    await expect(page.locator('#btn-studio-clear-target')).toBeVisible();

    // Change simulated pitch to C4 (MIDI 60) so trace shows pitch movement & in-tune match
    await simSlider.fill('60');
    await simSlider.dispatchEvent('input');
    await expect(page.locator('.tuner-note-primary')).toContainText('C4', { timeout: 5000 });
    await page.waitForTimeout(700);

    await assertNoHorizontalOverflow(page);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'pitch-studio-dark.png') });

    // Record a short take and verify TakeReviewModal opens with coaching tips
    await page.locator('#btn-studio-record').click();
    await page.waitForTimeout(1200);
    await page.locator('#btn-studio-record').click();

    const modal = page.locator('[role="dialog"][aria-labelledby="take-review-title"]');
    await expect(modal).toBeVisible({ timeout: 8000 });
    await expect(modal.locator('.score-ring-value')).toBeVisible();
    await expect(modal.locator('.take-tips-list .callout').first()).toBeVisible();
    await assertCanvasRenderedNonBlank(page, '[role="dialog"] canvas');

    // Save take to library so ProgressView displays a real saved recording
    await modal.getByRole('button', { name: /Save Take to Library/i }).click();
    await expect(modal.getByRole('button', { name: /Saved to Library/i })).toBeVisible();

    await modal.getByRole('button', { name: 'Done' }).click();
    await expect(modal).toBeHidden();
  });

  test('d. Warmups & Scales filters categories, scores scale exercise in TakeReviewModal, and runs 4-4-8 Breath Pacer', async () => {
    await page.locator('#nav-warmups').click();
    await expect(page.locator('[data-view="warmups"]')).toBeVisible();

    // Filter categories
    await page.locator('#tab-exercises-scale').click();
    await expect(page.locator('#exercise-item-scale-5-note-major')).toBeVisible();
    await expect(page.locator('#exercise-item-breath-box-448')).toHaveCount(0);

    // Select 5-Note Major Scale and run briefly with simulated voice
    await page.locator('#exercise-item-scale-5-note-major').click();
    await expect(page.locator('#warmups-active-title')).toContainText('5-Note Major Scale');

    await page.getByRole('button', { name: 'Start playback' }).click();

    // Wait through count-in until playback captures notes and Finish & Score is enabled
    await expect(page.locator('#btn-exercise-finish')).toBeVisible({ timeout: 10_000 });
    await page.waitForTimeout(3500);
    await assertCanvasRenderedNonBlank(page, '[data-view="warmups"] canvas');

    // Click Finish & Score -> verify TakeReviewModal opens with score & coaching tips
    await page.locator('#btn-exercise-finish').click();
    const modal = page.locator('[role="dialog"][aria-labelledby="take-review-title"]');
    await expect(modal).toBeVisible({ timeout: 8000 });
    await expect(modal.locator('.score-ring-value')).toBeVisible();
    await expect(modal.locator('.take-tips-list .callout').first()).toBeVisible();
    await modal.getByRole('button', { name: 'Done' }).click();
    await expect(modal).toBeHidden();

    // Switch to Breath & Sustain and verify 4-4-8 Box Breathing BreathPacer ticks cleanly
    await page.locator('#tab-exercises-breath').click();
    await page.locator('#exercise-item-breath-box-448').click();
    await expect(page.locator('#warmups-breath-stage')).toBeVisible();
    await expect(page.locator('.breath-pacer-phase')).toHaveText('Ready');

    await page.locator('#btn-breath-toggle').click();
    await expect(page.locator('.breath-pacer-phase')).toHaveText('Inhale', { timeout: 3000 });
    const initialTimer = (await page.locator('.breath-pacer-timer').textContent())?.trim();
    await page.waitForTimeout(1300);
    const laterTimer = (await page.locator('.breath-pacer-timer').textContent())?.trim();
    expect(initialTimer).toBeTruthy();
    expect(laterTimer).toBeTruthy();
    expect(laterTimer).not.toBe(initialTimer);

    // Pause / Complete breath exercise cleanly
    await page.locator('#btn-breath-complete').click();
    await expect(page.locator('#breath-completed-banner')).toBeVisible();
    await assertNoHorizontalOverflow(page);
  });

  test('e. Ear Training progresses Listen -> Sing Back -> Feedback and updates Interval Mastery Heatmap', async () => {
    await page.locator('#nav-ear').click();
    await expect(page.locator('[data-view="ear"]')).toBeVisible();

    // Verify all 25 interval heatmap cells render (Unison + 12 asc + 12 desc)
    await expect(page.locator('.ear-interval-cell')).toHaveCount(25);

    // 1. Pitch Match drill
    await page.locator('#ear-mode-pitch').click();
    await expect(page.locator('.ear-phase-bar')).toHaveAttribute('data-phase', 'ready');
    await page.locator('#btn-ear-play').click();

    // Transitions listening -> singing -> feedback
    await expect(page.locator('.ear-phase-bar')).toHaveAttribute('data-phase', 'singing', {
      timeout: 8000,
    });
    await page.waitForTimeout(900);
    await expect(page.locator('.ear-phase-bar')).toHaveAttribute('data-phase', 'feedback', {
      timeout: 8000,
    });
    await expect(page.locator('#ear-feedback-card')).toBeVisible();

    // 2. Interval Trainer drill
    await page.locator('#ear-mode-interval').click();
    await expect(page.locator('.ear-phase-bar')).toHaveAttribute('data-phase', 'ready');
    await page.locator('#btn-ear-play').click();
    await expect(page.locator('.ear-phase-bar')).toHaveAttribute('data-phase', 'singing', {
      timeout: 8000,
    });
    await expect(page.locator('.ear-phase-bar')).toHaveAttribute('data-phase', 'feedback', {
      timeout: 10_000,
    });
    await expect(page.locator('#ear-feedback-card')).toBeVisible();

    // Heatmap should show at least one practiced interval cell with reps
    await expect(page.locator('.ear-interval-cell .ear-interval-meta', { hasText: /reps/ }).first()).toBeVisible();
    await assertNoHorizontalOverflow(page);
  });

  test('f. Sing-Along Studio: built-in Amazing Grace playback/controls/review, MIDI import picker, WAV+LRC import, vocal cut, contour & lyrics editor', async () => {
    await page.locator('#nav-singalong').click();
    await expect(page.locator('[data-view="singalong"]')).toBeVisible();

    // 1. Select Amazing Grace from built-in library
    await page.locator('.sing-song-main', { hasText: 'Amazing Grace' }).click();
    await expect(page.locator('.sing-stage-header h2')).toHaveText('Amazing Grace');

    // Start playback with Simulated Voice Mode
    await page.getByRole('button', { name: 'Start playback' }).click();

    // Wait past count-in so pitch points capture and lyrics activate
    await expect(page.locator('#btn-finish-review')).toBeVisible({ timeout: 12_000 });
    await page.waitForTimeout(1500);
    await expect(page.locator('.karaoke-line-active')).toBeVisible({ timeout: 6000 });
    await assertCanvasRenderedNonBlank(page, '[data-view="singalong"] canvas');

    // Verify both Pitch Highway and active Karaoke Lyric fit above the 900px fold
    const activeLyricBox = await page.locator('.karaoke-line-active').first().boundingBox();
    expect(activeLyricBox).toBeTruthy();
    expect(activeLyricBox!.y + activeLyricBox!.height).toBeLessThanOrEqual(900);

    await assertNoHorizontalOverflow(page);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'singalong-dark.png') });

    // Test Speed, Transpose, and A-B Loop controls
    await page.getByRole('button', { name: 'Speed up playback' }).click();
    await expect(page.locator('.mixer-stepper[aria-label="Playback speed"] .mixer-stepper-value')).toHaveText('1.05×');

    const transposeBefore =
      (await page.locator('.mixer-stepper[aria-label="Key transposition"] .mixer-stepper-value').textContent())?.trim() ?? '';
    await page.getByRole('button', { name: 'Transpose up one semitone' }).click();
    const transposeAfter =
      (await page.locator('.mixer-stepper[aria-label="Key transposition"] .mixer-stepper-value').textContent())?.trim() ?? '';
    expect(transposeAfter).not.toBe(transposeBefore);

    await page.getByRole('button', { name: /Set A/i }).click();
    await page.waitForTimeout(700);
    await page.getByRole('button', { name: /Set B/i }).click();
    await expect(page.getByRole('button', { name: 'Clear', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Clear', exact: true }).click();

    // Finish & Review Take -> verify TakeReviewModal opens
    await page.locator('#btn-finish-review').click();
    const reviewModal = page.locator('[role="dialog"][aria-labelledby="take-review-title"]');
    await expect(reviewModal).toBeVisible({ timeout: 8000 });
    await expect(reviewModal.locator('.score-ring-value')).toBeVisible();
    await expect(reviewModal.locator('.take-tips-list .callout').first()).toBeVisible();
    await reviewModal.getByRole('button', { name: /Save Take to Library/i }).click();
    await expect(reviewModal.getByRole('button', { name: /Saved to Library/i })).toBeVisible();
    await reviewModal.getByRole('button', { name: 'Done' }).click();
    await expect(reviewModal).toBeHidden();

    // 2. Import synthetic multi-track .mid MIDI file via #input-import-midi
    const midiBuf = createSyntheticMultiTrackMidi();
    await page.locator('#input-import-midi').setInputFiles({
      name: 'Twilight-Serenade.mid',
      mimeType: 'audio/midi',
      buffer: midiBuf,
    });

    const midiModal = page.locator('[role="dialog"][aria-labelledby="midi-picker-title"]');
    await expect(midiModal).toBeVisible({ timeout: 5000 });
    await expect(midiModal).toContainText('Recommended Vocal');
    await expect(midiModal).toContainText('Lead Vocal');
    await expect(midiModal.locator('#midi-song-title-input')).toHaveValue('Twilight Serenade');
    await midiModal.locator('#btn-midi-confirm').click();
    await expect(midiModal).toBeHidden();

    // Verify imported into Custom Songs tab
    await expect(page.locator('#tab-custom-songs')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('.sing-stage-header h2')).toHaveText('Twilight Serenade');
    await expect(page.locator('.sing-library-list')).toContainText('Twilight Serenade');

    // 3. Import synthetic .wav audio file + .lrc lyrics file
    const wavBuf = createSyntheticPcmWav(2.0, 44100);
    await page.locator('#input-import-audio').setInputFiles({
      name: 'vocal-demo.wav',
      mimeType: 'audio/wav',
      buffer: wavBuf,
    });

    await expect(page.locator('.sing-stage-header h2')).toHaveText('vocal demo', {
      timeout: 8000,
    });
    await expect(page.locator('.sing-stage-header')).toContainText('Audio Track');
    await expect(page.locator('.sing-stage-header', { hasText: 'Loading Audio...' })).toHaveCount(0, {
      timeout: 8000,
    });

    // Verify Vocal Reduction slider renders & works
    const vocalCutSlider = page.locator('#mixer-vocal-reduction');
    await expect(vocalCutSlider).toBeVisible();
    await vocalCutSlider.fill('75');
    await vocalCutSlider.dispatchEvent('input');
    await expect(page.locator('label[for="mixer-vocal-reduction"]').locator('..')).toContainText('75%');

    // Import .lrc lyrics file via #input-import-lrc
    const lrcContent = '[00:00.20] Hold the golden tone\n[00:01.00] Rise to the clear high note\n';
    await page.locator('#input-import-lrc').setInputFiles({
      name: 'vocal-demo.lrc',
      mimeType: 'text/plain',
      buffer: Buffer.from(lrcContent, 'utf8'),
    });
    await expect(page.locator('.karaoke-prompter')).toContainText('Hold the golden tone');
    await expect(page.locator('.karaoke-prompter')).toContainText('Rise to the clear high note');

    // Extract Pitch Contour via YIN DSP
    await page.locator('#btn-extract-contour').click();
    await expect(page.locator('#btn-extract-contour')).toContainText('Re-Extract Pitch Contour', {
      timeout: 15_000,
    });
    await assertCanvasRenderedNonBlank(page, '[data-view="singalong"] canvas');

    // Open Tap-to-Sync Lyrics Editor and verify stamping + saving
    await page.locator('.karaoke-card').getByRole('button', { name: /Edit \/ Sync Lyrics/i }).click();
    await expect(page.locator('.karaoke-title')).toHaveText('Tap-to-Sync Lyrics Editor');
    await expect(page.locator('.karaoke-sync-row')).toHaveCount(2);
    await page.locator('.karaoke-card').getByRole('button', { name: /Tap to Stamp Next Line/i }).click();
    await page.locator('.karaoke-card').getByRole('button', { name: /Save Synced Lyrics/i }).click();
    await expect(page.locator('.karaoke-prompter')).toBeVisible();
  });

  test('g. Skill Path & Progress View renders 4 chapters, 16 milestones, analytics, and saved recordings without overflow', async () => {
    await page.locator('#nav-progress').click();
    await expect(page.locator('[data-view="progress"]')).toBeVisible();

    // Confirm view navigation resets scroll position cleanly to top
    const scrollTop = await page.evaluate(() => {
      const el = document.querySelector('.stage-scroll');
      return el ? el.scrollTop : -1;
    });
    expect(scrollTop).toBe(0);

    await expect(page.locator('.prog-chapter-card')).toHaveCount(4);
    await expect(page.locator('[data-milestone-id]')).toHaveCount(16);

    // Populated analytics sections
    await expect(page.locator('.prog-chart-svg')).toBeVisible();
    await expect(page.locator('.prog-range-timeline')).toBeVisible();
    await expect(page.locator('.prog-range-row').first()).toBeVisible();

    // Saved recordings list should contain our saved takes
    await expect(
      page.locator('[aria-label="Saved recordings library"]').getByRole('button', { name: /Review & Replay/i }).first(),
    ).toBeVisible();

    await assertNoHorizontalOverflow(page);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'progress-dark.png') });
  });

  test('h. Settings View toggles Light/Dark theme cleanly, captures Sing-Along Light mode, and exports valid JSON backup', async () => {
    await page.locator('#nav-settings').click();
    await expect(page.locator('[data-view="settings"]')).toBeVisible();

    // Switch to Light theme
    await page.locator('#theme-light').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

    // Inspect Sing-Along Studio in Light theme with Amazing Grace active
    await page.locator('#nav-singalong').click();
    await page.locator('#tab-builtin-songs').click();
    await page.locator('.sing-song-main', { hasText: 'Amazing Grace' }).click();
    await page.getByRole('button', { name: 'Start playback' }).click();
    await expect(page.locator('#btn-finish-review')).toBeVisible({ timeout: 12_000 });
    await page.waitForTimeout(1000);
    await assertCanvasRenderedNonBlank(page, '[data-view="singalong"] canvas');

    // Dismiss any queued toast before screenshot so UI is unobstructed
    while (await page.locator('.toast button[aria-label="Dismiss notification"]').isVisible()) {
      await page.locator('.toast button[aria-label="Dismiss notification"]').click();
      await page.waitForTimeout(80);
    }

    await assertNoHorizontalOverflow(page);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'singalong-light.png') });

    // Stop playback before returning to Settings
    await page.getByRole('button', { name: 'Stop playback' }).click();

    // Return to Settings and toggle back to Dark theme
    await page.locator('#nav-settings').click();
    await page.locator('#theme-dark').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

    // Test Export Backup JSON download
    const downloadPromise = page.waitForEvent('download');
    await page.locator('#btn-export-backup').click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/^cantio-backup-.*\.json$/);

    const downloadedPath = await download.path();
    expect(downloadedPath).toBeTruthy();
    const backupRaw = fs.readFileSync(downloadedPath!, 'utf8');
    const parsedBackup = JSON.parse(backupRaw);
    expect(parsedBackup.app).toBe('Cantio');
    expect(parsedBackup.state.profile.range).toBeTruthy();
    expect(parsedBackup.state.sessions.length).toBeGreaterThan(0);

    await assertNoHorizontalOverflow(page);
  });
});
