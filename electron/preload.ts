import { contextBridge, ipcRenderer } from 'electron';
import type { IpcRendererEvent } from 'electron';
import { IPC_CHANNELS } from '../src/types/ipc';
import type {
  CantioElectronAPI,
  ExportDialogResult,
  FileDialogBinaryResult,
  FileDialogTextResult,
  MicPermissionStatus,
  PlatformInfo,
  TransportShortcutAction,
} from '../src/types/ipc';
import type { AppView, CantioStateSnapshot, ResolvedTheme } from '../src/types/models';

/**
 * Converts a Node Buffer, ArrayBuffer, or subarray view into a clean, unpooled
 * Uint8Array so contextBridge passes exact bytes to/from the renderer safely.
 */
function toPlainUint8Array(input: Uint8Array | ArrayBuffer | ArrayBufferView): Uint8Array {
  if (input instanceof ArrayBuffer) {
    return new Uint8Array(input.slice(0));
  }
  const view = new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  const copy = new Uint8Array(view.byteLength);
  copy.set(view);
  return copy;
}

const cantioAPI: CantioElectronAPI = {
  loadState: async (): Promise<CantioStateSnapshot | null> => {
    return (await ipcRenderer.invoke(IPC_CHANNELS.LOAD_STATE)) as CantioStateSnapshot | null;
  },

  saveState: async (state: CantioStateSnapshot): Promise<{ ok: boolean; error?: string }> => {
    return (await ipcRenderer.invoke(IPC_CHANNELS.SAVE_STATE, state)) as {
      ok: boolean;
      error?: string;
    };
  },

  saveBinaryFile: async (
    key: string,
    data: Uint8Array,
    mimeType?: string,
  ): Promise<{ ok: boolean; key: string; error?: string }> => {
    const cleanBytes = toPlainUint8Array(data);
    return (await ipcRenderer.invoke(
      IPC_CHANNELS.SAVE_BINARY_FILE,
      key,
      cleanBytes,
      mimeType,
    )) as { ok: boolean; key: string; error?: string };
  },

  loadBinaryFile: async (
    key: string,
  ): Promise<{ data: Uint8Array; mimeType?: string } | null> => {
    const result = (await ipcRenderer.invoke(IPC_CHANNELS.LOAD_BINARY_FILE, key)) as {
      data: Uint8Array | ArrayBuffer | ArrayBufferView;
      mimeType?: string;
    } | null;
    if (!result) {
      return null;
    }
    return {
      data: toPlainUint8Array(result.data),
      mimeType: result.mimeType,
    };
  },

  deleteBinaryFile: async (key: string): Promise<{ ok: boolean }> => {
    return (await ipcRenderer.invoke(IPC_CHANNELS.DELETE_BINARY_FILE, key)) as { ok: boolean };
  },

  openAudioFileDialog: async (): Promise<FileDialogBinaryResult | null> => {
    const result = (await ipcRenderer.invoke(IPC_CHANNELS.OPEN_AUDIO_DIALOG)) as
      | (Omit<FileDialogBinaryResult, 'data'> & {
          data: Uint8Array | ArrayBuffer | ArrayBufferView;
        })
      | null;
    if (!result) {
      return null;
    }
    return {
      ...result,
      data: toPlainUint8Array(result.data),
    };
  },

  openMidiFileDialog: async (): Promise<FileDialogBinaryResult | null> => {
    const result = (await ipcRenderer.invoke(IPC_CHANNELS.OPEN_MIDI_DIALOG)) as
      | (Omit<FileDialogBinaryResult, 'data'> & {
          data: Uint8Array | ArrayBuffer | ArrayBufferView;
        })
      | null;
    if (!result) {
      return null;
    }
    return {
      ...result,
      data: toPlainUint8Array(result.data),
    };
  },

  openLrcFileDialog: async (): Promise<FileDialogTextResult | null> => {
    return (await ipcRenderer.invoke(IPC_CHANNELS.OPEN_LRC_DIALOG)) as FileDialogTextResult | null;
  },

  exportJsonDialog: async (
    defaultFilename: string,
    jsonContent: string,
  ): Promise<ExportDialogResult> => {
    return (await ipcRenderer.invoke(
      IPC_CHANNELS.EXPORT_JSON_DIALOG,
      defaultFilename,
      jsonContent,
    )) as ExportDialogResult;
  },

  importJsonDialog: async (): Promise<FileDialogTextResult | null> => {
    return (await ipcRenderer.invoke(
      IPC_CHANNELS.IMPORT_JSON_DIALOG,
    )) as FileDialogTextResult | null;
  },

  getMicPermissionStatus: async (): Promise<MicPermissionStatus> => {
    return (await ipcRenderer.invoke(IPC_CHANNELS.GET_MIC_PERMISSION)) as MicPermissionStatus;
  },

  requestMicPermission: async (): Promise<boolean> => {
    return (await ipcRenderer.invoke(IPC_CHANNELS.REQUEST_MIC_PERMISSION)) as boolean;
  },

  getPlatformInfo: async (): Promise<PlatformInfo> => {
    return (await ipcRenderer.invoke(IPC_CHANNELS.GET_PLATFORM_INFO)) as PlatformInfo;
  },

  onThemeChanged: (callback: (theme: ResolvedTheme) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, theme: ResolvedTheme) => {
      callback(theme);
    };
    ipcRenderer.on(IPC_CHANNELS.THEME_CHANGED, listener);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.THEME_CHANGED, listener);
    };
  },

  onNavigateShortcut: (callback: (view: AppView) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, view: AppView) => {
      callback(view);
    };
    ipcRenderer.on(IPC_CHANNELS.NAVIGATE_SHORTCUT, listener);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.NAVIGATE_SHORTCUT, listener);
    };
  },

  onTransportShortcut: (callback: (action: TransportShortcutAction) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, action: TransportShortcutAction) => {
      callback(action);
    };
    ipcRenderer.on(IPC_CHANNELS.TRANSPORT_SHORTCUT, listener);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.TRANSPORT_SHORTCUT, listener);
    };
  },
};

contextBridge.exposeInMainWorld('cantioAPI', cantioAPI);
