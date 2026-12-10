import { BrowserWindow, app, dialog, ipcMain, nativeTheme, session, systemPreferences } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { IPC_CHANNELS } from '../src/types/ipc';
import type {
  ExportDialogResult,
  FileDialogBinaryResult,
  FileDialogTextResult,
  MicPermissionStatus,
  PlatformInfo,
  TransportShortcutAction,
} from '../src/types/ipc';
import {
  CURRENT_SCHEMA_VERSION,
  createDefaultStateSnapshot,
  type AppView,
  type CantioBackupData,
  type CantioStateSnapshot,
  type ResolvedTheme,
} from '../src/types/models';
import { setupApplicationMenu } from './menu';
import {
  deleteBinaryFile,
  loadBinaryFile,
  loadState,
  saveBinaryFile,
  saveState,
} from './storage';

const DARK_BG = '#121110';
const LIGHT_BG = '#F6F3EC';

app.setName('Cantio');

let mainWindow: BrowserWindow | null = null;
let ipcRegistered = false;

function getResolvedSystemTheme(): ResolvedTheme {
  return nativeTheme.shouldUseDarkColors ? 'dark' : 'light';
}

function getWindowBackgroundColor(): string {
  return nativeTheme.shouldUseDarkColors ? DARK_BG : LIGHT_BG;
}

function getActiveWindow(): BrowserWindow | null {
  return BrowserWindow.getFocusedWindow() ?? mainWindow ?? BrowserWindow.getAllWindows()[0] ?? null;
}

function inferAudioMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  switch (ext) {
    case '.mp3':
      return 'audio/mpeg';
    case '.wav':
      return 'audio/wav';
    case '.m4a':
      return 'audio/mp4';
    case '.ogg':
      return 'audio/ogg';
    case '.flac':
      return 'audio/flac';
    default:
      return 'application/octet-stream';
  }
}

function normalizeIncomingBytes(input: unknown): Uint8Array {
  if (input instanceof Uint8Array) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  }
  if (input instanceof ArrayBuffer) {
    return new Uint8Array(input);
  }
  if (ArrayBuffer.isView(input)) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  }
  throw new Error('Expected binary payload (Uint8Array, Buffer, or ArrayBuffer).');
}

function normalizeMicStatus(status: string): MicPermissionStatus {
  switch (status) {
    case 'granted':
    case 'denied':
    case 'restricted':
    case 'not-determined':
    case 'unknown':
      return status;
    default:
      return 'unknown';
  }
}

function broadcastToWindows(channel: string, ...args: unknown[]): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send(channel, ...args);
    }
  }
}

function sendNavigate(view: AppView): void {
  const target = getActiveWindow();
  if (target && !target.isDestroyed()) {
    if (target.isMinimized()) {
      target.restore();
    }
    target.focus();
    target.webContents.send(IPC_CHANNELS.NAVIGATE_SHORTCUT, view);
  }
}

function sendTransport(action: TransportShortcutAction): void {
  const target = getActiveWindow();
  if (target && !target.isDestroyed()) {
    target.webContents.send(IPC_CHANNELS.TRANSPORT_SHORTCUT, action);
  }
}

async function runExportJsonDialog(
  defaultFilename: string,
  jsonContent: string,
): Promise<ExportDialogResult> {
  const targetWin = getActiveWindow();
  const options: Electron.SaveDialogOptions = {
    title: 'Export Cantio Progress Backup',
    defaultPath: defaultFilename || 'cantio-backup.json',
    filters: [{ name: 'JSON Backup', extensions: ['json'] }],
  };

  const result = targetWin
    ? await dialog.showSaveDialog(targetWin, options)
    : await dialog.showSaveDialog(options);

  if (result.canceled || !result.filePath) {
    return { canceled: true, ok: false };
  }

  try {
    await fs.writeFile(result.filePath, jsonContent, 'utf8');
    return { canceled: false, ok: true, filePath: result.filePath };
  } catch (err) {
    return {
      canceled: false,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function exportCurrentStateFromMenu(): Promise<void> {
  try {
    const persisted = await loadState();
    const snapshot = persisted ?? createDefaultStateSnapshot();
    const backup: CantioBackupData = {
      app: 'Cantio',
      schemaVersion: CURRENT_SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      state: snapshot,
    };
    const dateSlug = new Date().toISOString().slice(0, 10);
    await runExportJsonDialog(`cantio-backup-${dateSlug}.json`, JSON.stringify(backup, null, 2));
  } catch (err) {
    console.error('[Cantio main] Menu export failed:', err);
    sendNavigate('settings');
  }
}

function configureMediaPermissions(): void {
  const defaultSession = session.defaultSession;

  defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    const perm = permission as string;
    if (perm === 'media' || perm === 'audioCapture') {
      callback(true);
      return;
    }
    callback(false);
  });

  defaultSession.setPermissionCheckHandler((_webContents, permission) => {
    const perm = permission as string;
    return perm === 'media' || perm === 'audioCapture';
  });
}

function registerIpcHandlers(): void {
  if (ipcRegistered) {
    return;
  }
  ipcRegistered = true;

  // --- Persistence ---
  ipcMain.handle(IPC_CHANNELS.LOAD_STATE, async (): Promise<CantioStateSnapshot | null> => {
    return loadState();
  });

  ipcMain.handle(
    IPC_CHANNELS.SAVE_STATE,
    async (_event, state: CantioStateSnapshot): Promise<{ ok: boolean; error?: string }> => {
      try {
        if (!state || typeof state !== 'object') {
          return { ok: false, error: 'Invalid state snapshot payload.' };
        }
        await saveState(state);
        return { ok: true };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.SAVE_BINARY_FILE,
    async (
      _event,
      key: string,
      rawData: unknown,
      mimeType?: string,
    ): Promise<{ ok: boolean; key: string; error?: string }> => {
      try {
        const bytes = normalizeIncomingBytes(rawData);
        const saved = await saveBinaryFile(key, bytes, mimeType);
        return { ok: true, key: saved.key };
      } catch (err) {
        return {
          ok: false,
          key: typeof key === 'string' ? key : '',
          error: err instanceof Error ? err.message : String(err),
        };
      }
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.LOAD_BINARY_FILE,
    async (_event, key: string): Promise<{ data: Uint8Array; mimeType?: string } | null> => {
      try {
        return await loadBinaryFile(key);
      } catch (err) {
        console.warn('[Cantio main] loadBinaryFile rejected:', err);
        return null;
      }
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.DELETE_BINARY_FILE,
    async (_event, key: string): Promise<{ ok: boolean }> => {
      try {
        await deleteBinaryFile(key);
        return { ok: true };
      } catch (err) {
        console.warn('[Cantio main] deleteBinaryFile failed:', err);
        return { ok: false };
      }
    },
  );

  // --- Native File Dialogs ---
  ipcMain.handle(IPC_CHANNELS.OPEN_AUDIO_DIALOG, async (): Promise<FileDialogBinaryResult | null> => {
    const targetWin = getActiveWindow();
    const options: Electron.OpenDialogOptions = {
      title: 'Import Audio Track',
      properties: ['openFile'],
      filters: [{ name: 'Audio Files', extensions: ['mp3', 'wav', 'm4a', 'ogg', 'flac'] }],
    };
    const result = targetWin
      ? await dialog.showOpenDialog(targetWin, options)
      : await dialog.showOpenDialog(options);

    if (result.canceled || result.filePaths.length === 0) {
      return null;
    }

    const filePath = result.filePaths[0];
    const buf = await fs.readFile(filePath);
    const data = new Uint8Array(buf.byteLength);
    data.set(buf);

    return {
      name: path.basename(filePath),
      filePath,
      mimeType: inferAudioMimeType(filePath),
      data,
    };
  });

  ipcMain.handle(IPC_CHANNELS.OPEN_MIDI_DIALOG, async (): Promise<FileDialogBinaryResult | null> => {
    const targetWin = getActiveWindow();
    const options: Electron.OpenDialogOptions = {
      title: 'Import MIDI File',
      properties: ['openFile'],
      filters: [{ name: 'MIDI Files', extensions: ['mid', 'midi'] }],
    };
    const result = targetWin
      ? await dialog.showOpenDialog(targetWin, options)
      : await dialog.showOpenDialog(options);

    if (result.canceled || result.filePaths.length === 0) {
      return null;
    }

    const filePath = result.filePaths[0];
    const buf = await fs.readFile(filePath);
    const data = new Uint8Array(buf.byteLength);
    data.set(buf);

    return {
      name: path.basename(filePath),
      filePath,
      mimeType: 'audio/midi',
      data,
    };
  });

  ipcMain.handle(IPC_CHANNELS.OPEN_LRC_DIALOG, async (): Promise<FileDialogTextResult | null> => {
    const targetWin = getActiveWindow();
    const options: Electron.OpenDialogOptions = {
      title: 'Import Synchronized Lyrics',
      properties: ['openFile'],
      filters: [{ name: 'Lyrics Files', extensions: ['lrc', 'txt'] }],
    };
    const result = targetWin
      ? await dialog.showOpenDialog(targetWin, options)
      : await dialog.showOpenDialog(options);

    if (result.canceled || result.filePaths.length === 0) {
      return null;
    }

    const filePath = result.filePaths[0];
    const content = await fs.readFile(filePath, 'utf8');
    return {
      name: path.basename(filePath),
      filePath,
      content,
    };
  });

  ipcMain.handle(
    IPC_CHANNELS.EXPORT_JSON_DIALOG,
    async (_event, defaultFilename: string, jsonContent: string): Promise<ExportDialogResult> => {
      return runExportJsonDialog(defaultFilename, jsonContent);
    },
  );

  ipcMain.handle(IPC_CHANNELS.IMPORT_JSON_DIALOG, async (): Promise<FileDialogTextResult | null> => {
    const targetWin = getActiveWindow();
    const options: Electron.OpenDialogOptions = {
      title: 'Import Cantio Progress Backup',
      properties: ['openFile'],
      filters: [{ name: 'JSON Backup', extensions: ['json'] }],
    };
    const result = targetWin
      ? await dialog.showOpenDialog(targetWin, options)
      : await dialog.showOpenDialog(options);

    if (result.canceled || result.filePaths.length === 0) {
      return null;
    }

    const filePath = result.filePaths[0];
    const content = await fs.readFile(filePath, 'utf8');
    return {
      name: path.basename(filePath),
      filePath,
      content,
    };
  });

  // --- macOS Microphone Permissions ---
  ipcMain.handle(IPC_CHANNELS.GET_MIC_PERMISSION, async (): Promise<MicPermissionStatus> => {
    if (process.platform === 'darwin') {
      return normalizeMicStatus(systemPreferences.getMediaAccessStatus('microphone'));
    }
    return 'granted';
  });

  ipcMain.handle(IPC_CHANNELS.REQUEST_MIC_PERMISSION, async (): Promise<boolean> => {
    if (process.platform === 'darwin') {
      return systemPreferences.askForMediaAccess('microphone');
    }
    return true;
  });

  // --- Platform & Environment Metadata ---
  ipcMain.handle(IPC_CHANNELS.GET_PLATFORM_INFO, async (): Promise<PlatformInfo> => {
    return {
      platform: process.platform,
      arch: process.arch,
      isElectron: true,
      appVersion: app.getVersion(),
      userDataPath: app.getPath('userData'),
      systemTheme: getResolvedSystemTheme(),
    };
  });
}

async function createMainWindow(): Promise<BrowserWindow> {
  const isMac = process.platform === 'darwin';

  const win = new BrowserWindow({
    width: 1320,
    height: 840,
    minWidth: 1040,
    minHeight: 680,
    title: 'Cantio',
    titleBarStyle: isMac ? 'hiddenInset' : 'default',
    ...(isMac ? { trafficLightPosition: { x: 16, y: 16 } } : {}),
    backgroundColor: getWindowBackgroundColor(),
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  win.once('ready-to-show', () => {
    win.show();
  });

  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  win.on('closed', () => {
    if (mainWindow === win) {
      mainWindow = null;
    }
  });

  mainWindow = win;

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  const indexHtmlUrl = pathToFileURL(path.join(__dirname, '../dist/index.html')).toString();

  if (devServerUrl) {
    await win.loadURL(devServerUrl);
  } else if (!app.isPackaged) {
    try {
      await win.loadURL('http://127.0.0.1:5173');
    } catch {
      await win.loadURL(indexHtmlUrl);
    }
  } else {
    await win.loadURL(indexHtmlUrl);
  }

  return win;
}

app.whenReady().then(async () => {
  configureMediaPermissions();
  registerIpcHandlers();

  setupApplicationMenu({
    onNavigate: sendNavigate,
    onTransport: sendTransport,
    onImportAudio: () => sendNavigate('singalong'),
    onImportMidi: () => sendNavigate('singalong'),
    onExportBackup: () => {
      void exportCurrentStateFromMenu();
    },
  });

  nativeTheme.on('updated', () => {
    const resolved = getResolvedSystemTheme();
    const bg = getWindowBackgroundColor();
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.setBackgroundColor(bg);
      }
    }
    broadcastToWindows(IPC_CHANNELS.THEME_CHANGED, resolved);
  });

  await createMainWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      void createMainWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
