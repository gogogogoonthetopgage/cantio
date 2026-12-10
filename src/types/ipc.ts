import type { AppView, CantioStateSnapshot, ResolvedTheme } from './models';

export type MicPermissionStatus =
  | 'granted'
  | 'denied'
  | 'restricted'
  | 'not-determined'
  | 'unknown';

export type TransportShortcutAction = 'play-pause' | 'record';

export interface FileDialogBinaryResult {
  name: string;
  filePath: string;
  mimeType: string;
  data: Uint8Array;
}

export interface FileDialogTextResult {
  name: string;
  filePath: string;
  content: string;
}

export interface ExportDialogResult {
  canceled: boolean;
  ok: boolean;
  filePath?: string;
  error?: string;
}

export interface PlatformInfo {
  platform: string;
  arch: string;
  isElectron: boolean;
  appVersion: string;
  userDataPath?: string;
  systemTheme: ResolvedTheme;
}

export const IPC_CHANNELS = {
  LOAD_STATE: 'cantio:load-state',
  SAVE_STATE: 'cantio:save-state',
  SAVE_BINARY_FILE: 'cantio:save-binary-file',
  LOAD_BINARY_FILE: 'cantio:load-binary-file',
  DELETE_BINARY_FILE: 'cantio:delete-binary-file',
  OPEN_AUDIO_DIALOG: 'cantio:open-audio-dialog',
  OPEN_MIDI_DIALOG: 'cantio:open-midi-dialog',
  OPEN_LRC_DIALOG: 'cantio:open-lrc-dialog',
  EXPORT_JSON_DIALOG: 'cantio:export-json-dialog',
  IMPORT_JSON_DIALOG: 'cantio:import-json-dialog',
  GET_MIC_PERMISSION: 'cantio:get-mic-permission',
  REQUEST_MIC_PERMISSION: 'cantio:request-mic-permission',
  GET_PLATFORM_INFO: 'cantio:get-platform-info',
  THEME_CHANGED: 'cantio:theme-changed',
  NAVIGATE_SHORTCUT: 'cantio:navigate-shortcut',
  TRANSPORT_SHORTCUT: 'cantio:transport-shortcut',
} as const;

export interface CantioElectronAPI {
  loadState: () => Promise<CantioStateSnapshot | null>;
  saveState: (state: CantioStateSnapshot) => Promise<{ ok: boolean; error?: string }>;
  saveBinaryFile: (
    key: string,
    data: Uint8Array,
    mimeType?: string,
  ) => Promise<{ ok: boolean; key: string; error?: string }>;
  loadBinaryFile: (
    key: string,
  ) => Promise<{ data: Uint8Array; mimeType?: string } | null>;
  deleteBinaryFile: (key: string) => Promise<{ ok: boolean }>;
  openAudioFileDialog: () => Promise<FileDialogBinaryResult | null>;
  openMidiFileDialog: () => Promise<FileDialogBinaryResult | null>;
  openLrcFileDialog: () => Promise<FileDialogTextResult | null>;
  exportJsonDialog: (
    defaultFilename: string,
    jsonContent: string,
  ) => Promise<ExportDialogResult>;
  importJsonDialog: () => Promise<FileDialogTextResult | null>;
  getMicPermissionStatus: () => Promise<MicPermissionStatus>;
  requestMicPermission: () => Promise<boolean>;
  getPlatformInfo: () => Promise<PlatformInfo>;
  onThemeChanged: (callback: (theme: ResolvedTheme) => void) => () => void;
  onNavigateShortcut: (callback: (view: AppView) => void) => () => void;
  onTransportShortcut?: (callback: (action: TransportShortcutAction) => void) => () => void;
}

declare global {
  interface Window {
    cantioAPI?: CantioElectronAPI;
  }
}
