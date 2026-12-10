import type { PlatformInfo } from '../types/ipc';
import type { CantioStateSnapshot, ResolvedTheme } from '../types/models';
import type { BinaryAsset, StorageAdapter } from './storageAdapter';

export const BROWSER_STATE_STORAGE_KEY = 'cantio_state_v1';
export const BROWSER_IDB_NAME = 'cantio_media_v1';
export const BROWSER_IDB_STORE_NAME = 'blobs';
const BROWSER_IDB_VERSION = 1;

interface IndexedDbBlobRecord {
  key: string;
  data: Uint8Array | ArrayBuffer;
  mimeType: string;
  updatedAt: string;
}

const memoryStateFallback = new Map<string, string>();
const memoryBinaryFallback = new Map<string, BinaryAsset>();

/**
 * Clears in-memory fallback caches (primarily useful in unit test isolation).
 */
export function clearBrowserMemoryFallback(): void {
  memoryStateFallback.clear();
  memoryBinaryFallback.clear();
}

function cloneBytes(bytes: Uint8Array): Uint8Array {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy;
}

function detectBrowserTheme(): ResolvedTheme {
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    try {
      return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    } catch {
      return 'dark';
    }
  }
  return 'dark';
}

function getLocalStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Blocked or unavailable (e.g. restricted sandbox)
  }
  return null;
}

function hasIndexedDb(): boolean {
  try {
    return typeof indexedDB !== 'undefined' && indexedDB !== null;
  } catch {
    return false;
  }
}

function openMediaDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!hasIndexedDb()) {
      reject(new Error('IndexedDB unavailable'));
      return;
    }

    const request = indexedDB.open(BROWSER_IDB_NAME, BROWSER_IDB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(BROWSER_IDB_STORE_NAME)) {
        db.createObjectStore(BROWSER_IDB_STORE_NAME, { keyPath: 'key' });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Failed to open IndexedDB'));
  });
}

async function idbPutBlob(record: IndexedDbBlobRecord): Promise<void> {
  const db = await openMediaDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(BROWSER_IDB_STORE_NAME, 'readwrite');
      const store = tx.objectStore(BROWSER_IDB_STORE_NAME);
      store.put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB put transaction failed'));
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB put transaction aborted'));
    });
  } finally {
    db.close();
  }
}

async function idbGetBlob(key: string): Promise<BinaryAsset | null> {
  const db = await openMediaDatabase();
  try {
    return await new Promise<BinaryAsset | null>((resolve, reject) => {
      const tx = db.transaction(BROWSER_IDB_STORE_NAME, 'readonly');
      const store = tx.objectStore(BROWSER_IDB_STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => {
        const record = req.result as IndexedDbBlobRecord | undefined;
        if (!record) {
          resolve(null);
          return;
        }
        const raw =
          record.data instanceof Uint8Array
            ? cloneBytes(record.data)
            : new Uint8Array(record.data.slice(0));
        resolve({
          data: raw,
          mimeType: record.mimeType || 'application/octet-stream',
        });
      };
      req.onerror = () => reject(req.error ?? new Error('IndexedDB get failed'));
    });
  } finally {
    db.close();
  }
}

async function idbDeleteBlob(key: string): Promise<void> {
  const db = await openMediaDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(BROWSER_IDB_STORE_NAME, 'readwrite');
      const store = tx.objectStore(BROWSER_IDB_STORE_NAME);
      store.delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB delete transaction failed'));
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB delete transaction aborted'));
    });
  } finally {
    db.close();
  }
}

/**
 * Browser / web fallback StorageAdapter:
 * - State JSON persisted in `localStorage` under `'cantio_state_v1'`
 * - Binary assets persisted in IndexedDB `'cantio_media_v1'` / store `'blobs'`
 * - Automatic in-memory Map fallback when IndexedDB (or localStorage) is unavailable
 *   (e.g. jsdom unit tests or privacy-restricted browsers).
 */
export function createBrowserStorage(storageKey = BROWSER_STATE_STORAGE_KEY): StorageAdapter {
  let idbDisabled = !hasIndexedDb();

  return {
    isElectron: false,

    async loadState(): Promise<CantioStateSnapshot | null> {
      const ls = getLocalStorage();
      let raw: string | null = null;

      if (ls) {
        try {
          raw = ls.getItem(storageKey);
        } catch {
          raw = memoryStateFallback.get(storageKey) ?? null;
        }
      } else {
        raw = memoryStateFallback.get(storageKey) ?? null;
      }

      if (!raw || !raw.trim()) {
        return null;
      }

      try {
        const parsed = JSON.parse(raw) as unknown;
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
          return null;
        }
        return parsed as CantioStateSnapshot;
      } catch {
        return null;
      }
    },

    async saveState(state: CantioStateSnapshot): Promise<void> {
      const serialized = JSON.stringify(state);
      memoryStateFallback.set(storageKey, serialized);

      const ls = getLocalStorage();
      if (ls) {
        try {
          ls.setItem(storageKey, serialized);
        } catch {
          // Quota exceeded or disabled; memory fallback retains state for the session.
        }
      }
    },

    async saveBinary(key: string, data: Uint8Array, mimeType: string): Promise<void> {
      const copy = cloneBytes(data);
      const safeMime = mimeType || 'application/octet-stream';

      if (!idbDisabled) {
        try {
          await idbPutBlob({
            key,
            data: copy,
            mimeType: safeMime,
            updatedAt: new Date().toISOString(),
          });
          return;
        } catch {
          idbDisabled = true;
        }
      }

      memoryBinaryFallback.set(key, { data: copy, mimeType: safeMime });
    },

    async loadBinary(key: string): Promise<BinaryAsset | null> {
      if (!idbDisabled) {
        try {
          const fromIdb = await idbGetBlob(key);
          if (fromIdb) {
            return fromIdb;
          }
        } catch {
          idbDisabled = true;
        }
      }

      const mem = memoryBinaryFallback.get(key);
      if (!mem) {
        return null;
      }
      return {
        data: cloneBytes(mem.data),
        mimeType: mem.mimeType,
      };
    },

    async deleteBinary(key: string): Promise<void> {
      memoryBinaryFallback.delete(key);

      if (!idbDisabled) {
        try {
          await idbDeleteBlob(key);
        } catch {
          idbDisabled = true;
        }
      }
    },

    async getPlatformInfo(): Promise<PlatformInfo> {
      const navPlatform =
        typeof navigator !== 'undefined' && navigator.platform ? navigator.platform : 'web';
      return {
        platform: navPlatform,
        arch: 'browser',
        isElectron: false,
        appVersion: '1.0.0',
        systemTheme: detectBrowserTheme(),
      };
    },
  };
}
