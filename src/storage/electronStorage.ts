import type { CantioElectronAPI, PlatformInfo } from '../types/ipc';
import type { CantioStateSnapshot } from '../types/models';
import type { BinaryAsset, StorageAdapter } from './storageAdapter';

function toUint8Array(data: Uint8Array | ArrayBuffer | ArrayLike<number>): Uint8Array {
  if (data instanceof Uint8Array) {
    const copy = new Uint8Array(data.byteLength);
    copy.set(data);
    return copy;
  }
  if (data instanceof ArrayBuffer) {
    return new Uint8Array(data.slice(0));
  }
  return Uint8Array.from(data);
}

/**
 * StorageAdapter backed by Electron's `window.cantioAPI` preload IPC bridge.
 */
export function createElectronStorage(api: CantioElectronAPI): StorageAdapter {
  return {
    isElectron: true,

    async loadState(): Promise<CantioStateSnapshot | null> {
      return api.loadState();
    },

    async saveState(state: CantioStateSnapshot): Promise<void> {
      const result = await api.saveState(state);
      if (!result.ok) {
        throw new Error(result.error || 'Failed to save Cantio state via Electron IPC.');
      }
    },

    async saveBinary(key: string, data: Uint8Array, mimeType: string): Promise<void> {
      const result = await api.saveBinaryFile(key, data, mimeType);
      if (!result.ok) {
        throw new Error(result.error || `Failed to save binary asset "${key}" via Electron IPC.`);
      }
    },

    async loadBinary(key: string): Promise<BinaryAsset | null> {
      const result = await api.loadBinaryFile(key);
      if (!result) {
        return null;
      }
      return {
        data: toUint8Array(result.data),
        mimeType: result.mimeType || 'application/octet-stream',
      };
    },

    async deleteBinary(key: string): Promise<void> {
      const result = await api.deleteBinaryFile(key);
      if (!result.ok) {
        throw new Error(`Failed to delete binary asset "${key}" via Electron IPC.`);
      }
    },

    async getPlatformInfo(): Promise<PlatformInfo> {
      return api.getPlatformInfo();
    },
  };
}
