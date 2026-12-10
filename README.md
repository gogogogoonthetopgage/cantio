# Cantio

**Cantio** is a standalone, 100% offline macOS desktop singing trainer and real-time song sing-along studio built with Electron, React 19, TypeScript, Vite, Vanilla CSS, and the Web Audio API (with zero native C++ Node addons).

## Features at a Glance

- **Vocal Range Finder** — Guided 3-step calibration wizard with auto-hold detection and voice-type classification.
- **Live Pitch Studio** — 60fps scrolling pitch highway (YIN DSP + vibrato detection), acoustic tuner gauge, drone pad, interactive studio piano, and take recording.
- **Warmups, Breath & Scales** — 15 guided exercises across Breath & Sustain, Warmups, Scales, and Agility with automatic range transposition.
- **Ear Training** — Pitch Match, Interval Sing-Back, and Melodic Phrase Echo with an interval mastery heatmap.
- **Sing-Along Studio** — 8 built-in arrangements plus offline `.mp3`/`.wav`/`.m4a`/`.ogg`/`.flac`, `.mid`/`.midi` (multi-track vocal picker), and `.lrc` imports, pitch-preserving speed control (`0.6x–1.3x`), real-time center-channel vocal reduction, A–B looping, tap-to-sync lyrics, and synced take playback review.
- **Adaptive Daily Workout & Skill Path** — 4-chapter, 16-milestone curriculum and daily sessions weighted toward your weakest intervals.
- **Simulated Voice Mode** — Built-in vocal synthesizer in **Settings** for testing or practicing UI flows without a physical microphone.

---

## Prerequisites

- **macOS 12+** (Apple Silicon `arm64` or Intel `x64`)
- **Node.js 20+** (Node 22 recommended) and `npm`

---

## Running Cantio in Development (macOS)

Install dependencies and launch the Electron desktop app alongside Vite:

```bash
npm install
npm run dev
```

To run the web-only studio preview in a browser (using `localStorage` + IndexedDB fallback storage):

```bash
npm run dev:web
```

---

## Running Checks & Tests

```bash
# Type-check both renderer (tsconfig.json) and Electron main/preload (tsconfig.electron.json)
npm run typecheck

# Run all Vitest unit tests (DSP pitch detector, music theory/scoring/MIDI/LRC/curriculum, storage)
npm test

# Run Playwright end-to-end tests
npm run test:e2e
```

---

## Building & Packaging for macOS (`.dmg` and `.zip`)

Compile both the Vite renderer (`dist/`) and Electron CommonJS bundles (`dist-electron/`):

```bash
npm run build
```

Package standalone universal macOS installers (`arm64` and `x64` `.dmg` and `.zip`) into `release/` using `electron-builder.yml` and `build/entitlements.mac.plist`:

```bash
npm run dist:mac
```

> **Note on macOS Signing & Gatekeeper:** Unsigned local builds (`gatekeeperAssess: false`) can be opened on your Mac by right-clicking `Cantio.app` → **Open** on first launch, or configured with your Apple Developer ID credentials for notarized distribution.

---

## macOS Microphone Permissions

Cantio processes all microphone audio **100% locally and offline**—no audio is ever uploaded.

1. On first microphone activation (or via **Settings → Microphone Permission**), macOS prompts you to allow microphone access (`NSMicrophoneUsageDescription` and `com.apple.security.device.audio-input` entitlement are preconfigured).
2. If you previously denied access, re-enable it in **System Settings → Privacy & Security → Microphone → Cantio** (or your terminal app when running via `npm run dev`) and restart Cantio.
3. **Headphones tip:** Keep **Raw Singing Mode** enabled when using headphones for the cleanest pitch tracking. Switch to **Speaker Mode (Echo Cancel)** if playing piano/backing tracks through your Mac's speakers, and only enable **Headphone Vocal Monitor** when wearing wired headphones to avoid feedback.

---

## Local Data, Recordings & Backups

Cantio stores all progress, preferences, imported tracks, and recorded takes locally on your Mac:

- **macOS Desktop App (Electron):**
  ```
  ~/Library/Application Support/Cantio/
  ├── state.json                  # Profile, vocal range, streaks, sessions, settings, custom song metadata (atomic writes)
  └── blobs/
      ├── <asset-key>.bin         # Saved vocal recordings and imported audio/MIDI files
      └── <asset-key>.meta.json   # MIME type & size metadata
  ```
- **Browser Preview (`npm run dev:web`):**
  - Application state is stored in `localStorage` under `cantio_state_v1`.
  - Binary audio/MIDI assets are stored in IndexedDB (`cantio_media_v1` / object store `blobs`).
- **Portable Backups:** Use **Settings → Export Progress Backup** (or **File → Export Progress Backup…**, `⌘⇧E`) to save a versioned JSON backup anywhere on disk, and **Import Progress Backup** to restore it on any Mac.

---

## Keyboard Shortcuts (macOS)

| Action | Shortcut |
| --- | --- |
| Navigate views (Home → Settings) | `⌘1` – `⌘8` |
| Preferences / Settings | `⌘,` |
| Play / Pause | `Space` (in studio) or `⌘P` |
| Record Take | `⌘⇧R` |
| Import Audio Track / Import MIDI | `⌘O` / `⌘⇧O` |
| Export Progress Backup | `⌘⇧E` |
