import { app } from 'electron';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { CantioStateSnapshot } from '../src/types/models';

const STATE_FILENAME = 'state.json';
const BLOBS_DIRNAME = 'blobs';
const MAX_KEY_LENGTH = 180;
const SAFE_KEY_PATTERN = /^[a-zA-Z0-9_-][a-zA-Z0-9._-]*$/;

export interface BinaryMetaRecord {
  key: string;
  mimeType: string;
  byteLength: number;
  updatedAt: string;
}

export interface StoredBinaryFile {
  data: Uint8Array;
  mimeType: string;
}

function resolveUserDataDir(baseDir?: string): string {
  return path.resolve(baseDir ?? app.getPath('userData'));
}

/**
 * Strictly validates and sanitizes a binary storage key so that resulting paths
 * can never escape the `blobs/` directory under Electron's userData folder.
 */
export function sanitizeBinaryKey(rawKey: string): string {
  if (typeof rawKey !== 'string') {
    throw new Error('Binary storage key must be a string.');
  }

  const key = rawKey.trim();
  if (key.length === 0) {
    throw new Error('Binary storage key must not be empty.');
  }
  if (key.length > MAX_KEY_LENGTH) {
    throw new Error(`Binary storage key exceeds maximum length (${MAX_KEY_LENGTH}).`);
  }
  if (
    key.includes('..') ||
    key.includes('/') ||
    key.includes('\\') ||
    key.includes('\0') ||
    key.startsWith('.')
  ) {
    throw new Error(`Invalid binary storage key (path traversal rejected): "${rawKey}"`);
  }
  if (!SAFE_KEY_PATTERN.test(key)) {
    throw new Error(
      `Invalid binary storage key (only alphanumeric, ".", "_", "-" allowed): "${rawKey}"`,
    );
  }

  return key;
}

function resolveBlobPaths(
  rawKey: string,
  baseDir?: string,
): { safeKey: string; blobsDir: string; binPath: string; metaPath: string } {
  const safeKey = sanitizeBinaryKey(rawKey);
  const rootDir = resolveUserDataDir(baseDir);
  const blobsDir = path.resolve(rootDir, BLOBS_DIRNAME);
  const binPath = path.resolve(blobsDir, `${safeKey}.bin`);
  const metaPath = path.resolve(blobsDir, `${safeKey}.meta.json`);

  const prefix = blobsDir.endsWith(path.sep) ? blobsDir : `${blobsDir}${path.sep}`;
  if (!binPath.startsWith(prefix) || !metaPath.startsWith(prefix)) {
    throw new Error(`Resolved blob path escaped userData blobs directory for key "${rawKey}".`);
  }

  return { safeKey, blobsDir, binPath, metaPath };
}

/**
 * Atomically writes a file by writing to a unique sibling temp file and renaming
 * into place, preventing torn or half-written state/blob files on crash or exit.
 */
async function atomicWriteFile(filePath: string, content: string | Uint8Array): Promise<void> {
  const dir = path.dirname(filePath);
  await fs.mkdir(dir, { recursive: true });

  const suffix = `${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  const tmpPath = `${filePath}.${suffix}`;

  try {
    await fs.writeFile(tmpPath, content);
    await fs.rename(tmpPath, filePath);
  } catch (err) {
    await fs.unlink(tmpPath).catch(() => {
      // Best-effort cleanup if rename or write failed.
    });
    throw err;
  }
}

function isEnoent(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as NodeJS.ErrnoException).code === 'ENOENT'
  );
}

/**
 * Loads the persisted CantioStateSnapshot from `<userData>/state.json`.
 * Returns `null` if no state file exists yet or if the file cannot be parsed.
 */
export async function loadState(baseDir?: string): Promise<CantioStateSnapshot | null> {
  const statePath = path.join(resolveUserDataDir(baseDir), STATE_FILENAME);
  try {
    const raw = await fs.readFile(statePath, 'utf8');
    if (!raw.trim()) {
      return null;
    }
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return null;
    }
    return parsed as CantioStateSnapshot;
  } catch (err) {
    if (isEnoent(err)) {
      return null;
    }
    console.warn('[Cantio storage] Failed to read or parse state.json:', err);
    return null;
  }
}

/**
 * Atomically saves the full CantioStateSnapshot to `<userData>/state.json`.
 */
export async function saveState(state: CantioStateSnapshot, baseDir?: string): Promise<void> {
  const statePath = path.join(resolveUserDataDir(baseDir), STATE_FILENAME);
  const serialized = JSON.stringify(state, null, 2);
  await atomicWriteFile(statePath, serialized);
}

/**
 * Saves a binary asset (vocal recording, audio track, or MIDI file) to
 * `<userData>/blobs/<sanitized-key>.bin` along with a companion `.meta.json`.
 */
export async function saveBinaryFile(
  key: string,
  data: Uint8Array | Buffer,
  mimeType = 'application/octet-stream',
  baseDir?: string,
): Promise<{ key: string; filePath: string }> {
  const { safeKey, binPath, metaPath } = resolveBlobPaths(key, baseDir);
  const bytes =
    data instanceof Uint8Array
      ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
      : new Uint8Array(data);

  const meta: BinaryMetaRecord = {
    key: safeKey,
    mimeType: mimeType || 'application/octet-stream',
    byteLength: bytes.byteLength,
    updatedAt: new Date().toISOString(),
  };

  await atomicWriteFile(binPath, bytes);
  await atomicWriteFile(metaPath, JSON.stringify(meta, null, 2));

  return { key: safeKey, filePath: binPath };
}

/**
 * Loads a binary asset and its MIME metadata from `<userData>/blobs/`.
 * Returns `null` if the asset does not exist.
 */
export async function loadBinaryFile(
  key: string,
  baseDir?: string,
): Promise<StoredBinaryFile | null> {
  const { binPath, metaPath } = resolveBlobPaths(key, baseDir);

  let buf: Buffer;
  try {
    buf = await fs.readFile(binPath);
  } catch (err) {
    if (isEnoent(err)) {
      return null;
    }
    throw err;
  }

  let mimeType = 'application/octet-stream';
  try {
    const rawMeta = await fs.readFile(metaPath, 'utf8');
    const parsedMeta = JSON.parse(rawMeta) as Partial<BinaryMetaRecord>;
    if (typeof parsedMeta.mimeType === 'string' && parsedMeta.mimeType.length > 0) {
      mimeType = parsedMeta.mimeType;
    }
  } catch (err) {
    if (!isEnoent(err)) {
      console.warn(`[Cantio storage] Could not parse metadata for blob "${key}":`, err);
    }
  }

  // Copy into a fresh, unpooled Uint8Array so IPC / Web Audio receive exact bytes.
  const data = new Uint8Array(buf.byteLength);
  data.set(buf);

  return { data, mimeType };
}

/**
 * Deletes both `<sanitized-key>.bin` and `<sanitized-key>.meta.json` if present.
 */
export async function deleteBinaryFile(key: string, baseDir?: string): Promise<boolean> {
  const { binPath, metaPath } = resolveBlobPaths(key, baseDir);

  await Promise.all([
    fs.unlink(binPath).catch((err) => {
      if (!isEnoent(err)) throw err;
    }),
    fs.unlink(metaPath).catch((err) => {
      if (!isEnoent(err)) throw err;
    }),
  ]);

  return true;
}
