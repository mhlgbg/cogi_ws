import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';
import { getStorageRuntimeConfig } from './storage-runtime-config';

type CacheIdentity = {
  tenantIdentity: string;
  providerIdentity: string;
  bucket: string;
  objectKey: string;
  objectVersion: string;
};

type CacheReadResult =
  | { hit: true; path: string; size: number; lastModified: Date }
  | { hit: false };

type CacheStats = {
  enabled: boolean;
  rootDir: string;
  sizeBytes: number;
  entryCount: number;
  hit: number;
  miss: number;
  evictionCount: number;
  lastCleanupAt: string | null;
};

const singleFlight = new Map<string, Promise<string>>();
const state: CacheStats = {
  enabled: getStorageRuntimeConfig().cacheEnabled,
  rootDir: '',
  sizeBytes: 0,
  entryCount: 0,
  hit: 0,
  miss: 0,
  evictionCount: 0,
  lastCleanupAt: null,
};

let rootDirCache: string | null = null;

function toText(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value).trim();
}

function hashKey(input: string): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

function encodeIdentity(identity: CacheIdentity): string {
  return hashKey(JSON.stringify(identity));
}

function resolveRootDir() {
  if (rootDirCache) return rootDirCache;
  const config = getStorageRuntimeConfig();
  const configured = toText(config.cacheDir) || './storage/cache';
  rootDirCache = path.isAbsolute(configured)
    ? configured
    : path.resolve(process.cwd(), configured);
  state.rootDir = rootDirCache;
  return rootDirCache;
}

function ensureInsideRoot(rootDir: string, candidatePath: string) {
  const relative = path.relative(rootDir, candidatePath);
  return !relative.startsWith('..') && !path.isAbsolute(relative);
}

function resolveFilePath(identity: CacheIdentity) {
  const rootDir = resolveRootDir();
  const key = encodeIdentity(identity);
  const tenantKey = hashKey(identity.tenantIdentity).slice(0, 16);
  const shardA = key.slice(0, 2);
  const shardB = key.slice(2, 4);
  const filePath = path.join(rootDir, 'tenants', tenantKey, shardA, shardB, `${key}.bin`);
  if (!ensureInsideRoot(rootDir, filePath)) {
    throw new Error('Storage cache path escape detected');
  }
  return { rootDir, key, tenantKey, filePath };
}

async function fileExists(filePath: string) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function updateStateByScan(limit = 5000) {
  const rootDir = resolveRootDir();
  let totalSize = 0;
  let entries = 0;
  const stack = [rootDir];

  while (stack.length > 0) {
    const current = stack.pop() as string;
    let rows: Array<any> = [];
    try {
      rows = await fs.readdir(current, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const row of rows) {
      const full = path.join(current, row.name);
      if (!ensureInsideRoot(rootDir, full)) continue;
      if (row.isDirectory()) {
        stack.push(full);
        continue;
      }
      if (!row.isFile() || !row.name.endsWith('.bin')) continue;
      try {
        const stats = await fs.stat(full);
        totalSize += Number(stats.size || 0);
        entries += 1;
      } catch {
        // ignore
      }
      if (entries >= limit) break;
    }
    if (entries >= limit) break;
  }

  state.sizeBytes = totalSize;
  state.entryCount = entries;
}

async function ensureCacheReady() {
  const config = getStorageRuntimeConfig();
  if (!config.cacheEnabled) return false;
  const rootDir = resolveRootDir();
  try {
    await fs.mkdir(rootDir, { recursive: true });
    return true;
  } catch {
    return false;
  }
}

async function getDiskFreeBytes(rootDir: string): Promise<number> {
  const checkpoint = path.join(rootDir, '.diskcheck');
  try {
    await fs.writeFile(checkpoint, `${Date.now()}`, 'utf8');
    await fs.unlink(checkpoint);
  } catch {
    // ignore write checks; proceed with optimistic fallback
  }

  const platform = os.platform();
  if (platform === 'win32') {
    return Number.MAX_SAFE_INTEGER;
  }
  return Number.MAX_SAFE_INTEGER;
}

function shouldCacheObject(size: number) {
  const config = getStorageRuntimeConfig();
  return size > 0 && size <= config.cacheMaxObjectBytes;
}

export async function readStorageCache(identity: CacheIdentity): Promise<CacheReadResult> {
  const ready = await ensureCacheReady();
  if (!ready) return { hit: false };

  const { filePath } = resolveFilePath(identity);
  try {
    const stats = await fs.stat(filePath);
    if (!stats.isFile()) {
      state.miss += 1;
      return { hit: false };
    }
    const ageSeconds = Math.floor((Date.now() - new Date(stats.mtime).getTime()) / 1000);
    if (ageSeconds > getStorageRuntimeConfig().cacheTtlSeconds) {
      await fs.unlink(filePath).catch(() => undefined);
      state.miss += 1;
      return { hit: false };
    }
    state.hit += 1;
    return {
      hit: true,
      path: filePath,
      size: Number(stats.size || 0),
      lastModified: new Date(stats.mtime),
    };
  } catch {
    state.miss += 1;
    return { hit: false };
  }
}

async function cleanupByWatermark() {
  const config = getStorageRuntimeConfig();
  await updateStateByScan();
  if (state.sizeBytes <= config.cacheHighWatermark) return;

  const rootDir = resolveRootDir();
  const files: Array<{ path: string; mtime: number; size: number }> = [];
  const stack = [rootDir];
  while (stack.length > 0) {
    const current = stack.pop() as string;
    let rows: Array<any> = [];
    try {
      rows = await fs.readdir(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const row of rows) {
      const full = path.join(current, row.name);
      if (!ensureInsideRoot(rootDir, full)) continue;
      if (row.isDirectory()) {
        stack.push(full);
        continue;
      }
      if (!row.isFile() || !row.name.endsWith('.bin')) continue;
      try {
        const stats = await fs.stat(full);
        files.push({ path: full, mtime: new Date(stats.mtime).getTime(), size: Number(stats.size || 0) });
      } catch {
        // ignore
      }
    }
  }

  files.sort((a, b) => a.mtime - b.mtime);
  let currentSize = state.sizeBytes;
  for (const item of files) {
    if (currentSize <= config.cacheLowWatermark) break;
    await fs.unlink(item.path).catch(() => undefined);
    currentSize = Math.max(0, currentSize - item.size);
    state.evictionCount += 1;
  }

  state.sizeBytes = currentSize;
  state.lastCleanupAt = new Date().toISOString();
}

export async function writeStorageCache(identity: CacheIdentity, buffer: Buffer): Promise<string | null> {
  if (!Buffer.isBuffer(buffer) || !shouldCacheObject(buffer.length)) return null;
  const ready = await ensureCacheReady();
  if (!ready) return null;

  const config = getStorageRuntimeConfig();
  const { rootDir, filePath } = resolveFilePath(identity);
  const parentDir = path.dirname(filePath);
  const tempFilePath = `${filePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`;

  try {
    const freeBytes = await getDiskFreeBytes(rootDir);
    if (Number.isFinite(freeBytes) && freeBytes < config.cacheMinFreeBytes) {
      return null;
    }

    await fs.mkdir(parentDir, { recursive: true });
    await fs.writeFile(tempFilePath, buffer);
    await fs.rename(tempFilePath, filePath);
    await cleanupByWatermark();
    return filePath;
  } catch {
    await fs.unlink(tempFilePath).catch(() => undefined);
    return null;
  }
}

export async function writeStorageCacheSingleFlight(identity: CacheIdentity, producer: () => Promise<Buffer>): Promise<{ buffer: Buffer; cachePath: string | null }> {
  const { key } = resolveFilePath(identity);
  const task = singleFlight.get(key);
  if (task) {
    const resolved = await task;
    if (resolved) {
      try {
        return { buffer: await fs.readFile(resolved), cachePath: resolved };
      } catch {
        // fallback to producer
      }
    }
    const buffer = await producer();
    return { buffer, cachePath: null };
  }

  const started = (async () => {
    const buffer = await producer();
    const filePath = await writeStorageCache(identity, buffer);
    return filePath || '';
  })();
  singleFlight.set(key, started);

  try {
    const resolved = await started;
    if (resolved) {
      try {
        return { buffer: await fs.readFile(resolved), cachePath: resolved };
      } catch {
        // fallback
      }
    }
    const buffer = await producer();
    return { buffer, cachePath: null };
  } finally {
    singleFlight.delete(key);
  }
}

export async function invalidateStorageCache(identity: CacheIdentity) {
  const ready = await ensureCacheReady();
  if (!ready) return false;
  const { filePath } = resolveFilePath(identity);
  if (!await fileExists(filePath)) return false;
  await fs.unlink(filePath).catch(() => undefined);
  return true;
}

export async function clearStorageCacheByTenant(tenantIdentity: string) {
  const ready = await ensureCacheReady();
  if (!ready) return { removed: 0 };
  const rootDir = resolveRootDir();
  const tenantKey = hashKey(tenantIdentity).slice(0, 16);
  const tenantDir = path.join(rootDir, 'tenants', tenantKey);
  let removed = 0;
  const stack = [tenantDir];
  while (stack.length > 0) {
    const current = stack.pop() as string;
    let rows: Array<any> = [];
    try {
      rows = await fs.readdir(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const row of rows) {
      const full = path.join(current, row.name);
      if (!ensureInsideRoot(rootDir, full)) continue;
      if (row.isDirectory()) {
        stack.push(full);
      } else if (row.isFile() && row.name.endsWith('.bin')) {
        await fs.unlink(full).catch(() => undefined);
        removed += 1;
      }
    }
  }
  await fs.rm(tenantDir, { recursive: true, force: true }).catch(() => undefined);
  await updateStateByScan();
  return { removed };
}

export async function clearStorageCacheAll() {
  const ready = await ensureCacheReady();
  if (!ready) return { removed: 0 };
  const rootDir = resolveRootDir();
  let removed = 0;
  const stack = [rootDir];
  while (stack.length > 0) {
    const current = stack.pop() as string;
    let rows: Array<any> = [];
    try {
      rows = await fs.readdir(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const row of rows) {
      const full = path.join(current, row.name);
      if (!ensureInsideRoot(rootDir, full)) continue;
      if (row.isDirectory()) {
        stack.push(full);
        continue;
      }
      if (!row.isFile() || !row.name.endsWith('.bin')) continue;
      await fs.unlink(full).catch(() => undefined);
      removed += 1;
    }
  }
  await updateStateByScan();
  return { removed };
}

export async function cleanupExpiredStorageCache() {
  const ready = await ensureCacheReady();
  if (!ready) return { removed: 0 };
  const rootDir = resolveRootDir();
  const ttl = getStorageRuntimeConfig().cacheTtlSeconds;
  let removed = 0;
  const stack = [rootDir];
  while (stack.length > 0) {
    const current = stack.pop() as string;
    let rows: Array<any> = [];
    try {
      rows = await fs.readdir(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const row of rows) {
      const full = path.join(current, row.name);
      if (!ensureInsideRoot(rootDir, full)) continue;
      if (row.isDirectory()) {
        stack.push(full);
        continue;
      }
      if (!row.isFile() || !row.name.endsWith('.bin')) continue;
      try {
        const stats = await fs.stat(full);
        const ageSeconds = Math.floor((Date.now() - new Date(stats.mtime).getTime()) / 1000);
        if (ageSeconds <= ttl) continue;
        await fs.unlink(full).catch(() => undefined);
        removed += 1;
      } catch {
        // ignore
      }
    }
  }
  await updateStateByScan();
  state.lastCleanupAt = new Date().toISOString();
  return { removed };
}

export async function getStorageCacheSnapshot() {
  await updateStateByScan();
  return {
    ...state,
    maxBytes: getStorageRuntimeConfig().cacheMaxBytes,
    highWatermark: getStorageRuntimeConfig().cacheHighWatermark,
    lowWatermark: getStorageRuntimeConfig().cacheLowWatermark,
    ttlSeconds: getStorageRuntimeConfig().cacheTtlSeconds,
    minFreeBytes: getStorageRuntimeConfig().cacheMinFreeBytes,
    maxObjectBytes: getStorageRuntimeConfig().cacheMaxObjectBytes,
    scope: 'process',
  };
}

export async function readStorageCacheBuffer(pathValue: string) {
  return fs.readFile(pathValue);
}

