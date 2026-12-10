import type { PlatformInfo } from '../types/ipc';
import type { CantioStateSnapshot } from '../types/models';
import { createBrowserStorage } from './browserStorage';
import { createElectronStorage } from './electronStorage';

export interface BinaryAsset {
  data: Uint8Array;
  mimeType: string;
}

export interface StorageAdapter {
  readonly isElectron: boolean;
  loadState(): Promise<CantioStateSnapshot | null>;
  saveState(state: CantioStateSnapshot): Promise<void>;
  saveBinary(key: string, data: Uint8Array, mimeType: string): Promise<void>;
  loadBinary(key: string): Promise<BinaryAsset | null>;
  deleteBinary(key: string): Promise<void>;
  getPlatformInfo(): Promise<PlatformInfo>;
}

/**
 * Picks the Electron filesystem IPC adapter when `window.cantioAPI` is exposed by
 * Electron's preload script; otherwise falls back to browser localStorage + IndexedDB.
 */
export function createStorageAdapter(): StorageAdapter {
  if (typeof window !== 'undefined' && window.cantioAPI) {
    return createElectronStorage(window.cantioAPI);
  }
  return createBrowserStorage();
}
