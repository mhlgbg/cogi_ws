import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

type PendingAdmission = {
  accepted: boolean;
  reason?: string;
  details?: Record<string, unknown> | null;
};

const pendingReservations = new Map<string, number>();

function toText(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value).trim();
}

function toInt(value: unknown, fallback: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.floor(parsed);
}

function resolvePendingRoot() {
  const configured = toText(process.env.STORAGE_PENDING_DIR) || './storage/pending';
  return path.isAbsolute(configured)
    ? configured
    : path.resolve(process.cwd(), configured);
}

function resolvePendingConfig() {
  return {
    maxBytes: Math.max(1024 ** 2, toInt(process.env.STORAGE_PENDING_MAX_BYTES, 20 * 1024 ** 3)),
    warningBytes: Math.max(1024 ** 2, toInt(process.env.STORAGE_PENDING_WARNING_BYTES, 15 * 1024 ** 3)),
    minFreeBytes: Math.max(1024 ** 2, toInt(process.env.STORAGE_PENDING_MIN_FREE_BYTES, 5 * 1024 ** 3)),
  };
}

function ensureInsideRoot(root: string, candidate: string) {
  const relative = path.relative(root, candidate);
  return !relative.startsWith('..') && !path.isAbsolute(relative);
}

function sanitizeSegment(input: string, fallback = 'segment') {
  const normalized = toText(input)
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
  return normalized || fallback;
}

function buildPendingRelativePath(input: {
  tenantCode: string;
  objectKey: string;
  checksum: string;
}) {
  const tenantCode = sanitizeSegment(input.tenantCode, 'tenant');
  const objectHash = crypto.createHash('sha1').update(toText(input.objectKey)).digest('hex');
  const checksum = sanitizeSegment(input.checksum || objectHash, objectHash);
  const year = String(new Date().getFullYear());
  const month = String(new Date().getMonth() + 1).padStart(2, '0');
  return path.posix.join('tenants', tenantCode, year, month, `${objectHash}-${checksum}.pending`);
}

async function ensurePendingRoot() {
  const root = resolvePendingRoot();
  await fs.mkdir(root, { recursive: true });
  return root;
}

async function scanPendingUsage() {
  const root = await ensurePendingRoot();
  let totalBytes = 0;
  let fileCount = 0;
  const stack = [root];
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
      if (!ensureInsideRoot(root, full)) continue;
      if (row.isDirectory()) {
        stack.push(full);
        continue;
      }
      if (!row.isFile()) continue;
      try {
        const stats = await fs.stat(full);
        totalBytes += Number(stats.size || 0);
        fileCount += 1;
      } catch {
        // ignore
      }
    }
  }
  return { root, totalBytes, fileCount };
}

async function reservePendingSpace(key: string, bytes: number) {
  const usage = await scanPendingUsage();
  const config = resolvePendingConfig();
  let measuredFreeBytes: number | null = null;
  try {
    const stats = await (fs as any).statfs(usage.root as any);
    const freeBytes = Number((stats as any)?.bavail || 0) * Number((stats as any)?.bsize || 0);
    measuredFreeBytes = Number.isFinite(freeBytes) && freeBytes >= 0 ? freeBytes : null;
    if (Number.isFinite(freeBytes) && freeBytes > 0 && freeBytes < config.minFreeBytes) {
      return {
        accepted: false,
        reason: 'STORAGE_PENDING_MIN_FREE_BYTES',
        details: {
          freeBytes,
          minFreeBytes: config.minFreeBytes,
        },
      } as PendingAdmission;
    }
  } catch {
    // skip free-space rejection if platform does not expose statfs
  }
  const reserved = Array.from(pendingReservations.values()).reduce((sum, value) => sum + value, 0);
  if (usage.totalBytes + reserved + bytes > config.maxBytes) {
    return {
      accepted: false,
      reason: 'STORAGE_PENDING_QUOTA_EXCEEDED',
      details: {
        maxBytes: config.maxBytes,
        usageBytes: usage.totalBytes + reserved,
        requestedBytes: bytes,
        freeBytes: measuredFreeBytes,
      },
    } as PendingAdmission;
  }
  pendingReservations.set(key, bytes);
  return { accepted: true } as PendingAdmission;
}

function releasePendingReservation(key: string) {
  pendingReservations.delete(key);
}

export async function writePendingFile(input: {
  tenantCode: string;
  objectKey: string;
  checksum: string;
  buffer: Buffer;
}) {
  if (!Buffer.isBuffer(input.buffer) || input.buffer.length <= 0) {
    throw new Error('Pending payload is empty');
  }

  const reservationKey = `${Date.now()}-${Math.random()}`;
  const admission = await reservePendingSpace(reservationKey, input.buffer.length);
  if (!admission.accepted) {
    const reason = admission.reason || 'STORAGE_PENDING_ADMISSION_REJECTED';
    const defaultMessage = reason === 'STORAGE_PENDING_MIN_FREE_BYTES'
      ? 'Pending storage free space is below the minimum safety threshold'
      : reason === 'STORAGE_PENDING_QUOTA_EXCEEDED'
        ? 'Pending storage quota exceeded'
        : 'Pending storage capacity exceeded';
    throw Object.assign(new Error(defaultMessage), {
      code: reason,
      status: 507,
      details: (admission as any).details || null,
    });
  }

  try {
    const root = await ensurePendingRoot();
    const relativePath = buildPendingRelativePath(input);
    const absolutePath = path.join(root, ...relativePath.split('/'));
    if (!ensureInsideRoot(root, absolutePath)) {
      throw new Error('Pending path escape detected');
    }
    await fs.mkdir(path.dirname(absolutePath), { recursive: true });

    const tmpPath = `${absolutePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    await fs.writeFile(tmpPath, input.buffer);
    const handle = await fs.open(tmpPath, 'r+');
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
    await fs.rename(tmpPath, absolutePath);

    const stats = await fs.stat(absolutePath);
    if (!stats.isFile()) {
      throw new Error('Pending file durability verification failed');
    }
    return {
      pendingRelativePath: relativePath,
      size: Number(stats.size || input.buffer.length),
      checksum: crypto.createHash('sha256').update(input.buffer).digest('hex'),
    };
  } finally {
    releasePendingReservation(reservationKey);
  }
}

export async function readPendingFileBuffer(pendingRelativePath: string) {
  const root = await ensurePendingRoot();
  const normalized = toText(pendingRelativePath).replace(/^\/+/, '');
  if (!normalized || normalized.includes('..')) {
    throw new Error('Invalid pending file path');
  }
  const absolutePath = path.join(root, ...normalized.split('/'));
  if (!ensureInsideRoot(root, absolutePath)) throw new Error('Invalid pending file path');
  return fs.readFile(absolutePath);
}

export async function createPendingReadStream(pendingRelativePath: string) {
  const root = await ensurePendingRoot();
  const normalized = toText(pendingRelativePath).replace(/^\/+/, '');
  if (!normalized || normalized.includes('..')) {
    throw new Error('Invalid pending file path');
  }
  const absolutePath = path.join(root, ...normalized.split('/'));
  if (!ensureInsideRoot(root, absolutePath)) throw new Error('Invalid pending file path');
  const stats = await fs.stat(absolutePath);
  return {
    absolutePath,
    size: Number(stats.size || 0),
    lastModified: new Date(stats.mtime),
  };
}

export async function openPendingFileReadStream(pendingRelativePath: string) {
  const pending = await createPendingReadStream(pendingRelativePath);
  return {
    ...pending,
    stream: createReadStream(pending.absolutePath),
  };
}

export async function deletePendingFile(pendingRelativePath: string) {
  const root = await ensurePendingRoot();
  const normalized = toText(pendingRelativePath).replace(/^\/+/, '');
  if (!normalized || normalized.includes('..')) return false;
  const absolutePath = path.join(root, ...normalized.split('/'));
  if (!ensureInsideRoot(root, absolutePath)) return false;
  try {
    await fs.unlink(absolutePath);
    return true;
  } catch {
    return false;
  }
}

export async function getPendingStorageSnapshot() {
  const usage = await scanPendingUsage();
  const config = resolvePendingConfig();
  const reservationBytes = Array.from(pendingReservations.values()).reduce((sum, value) => sum + value, 0);
  let freeBytes: number | null = null;
  try {
    const stats = await (fs as any).statfs(usage.root as any);
    const measured = Number((stats as any)?.bavail || 0) * Number((stats as any)?.bsize || 0);
    freeBytes = Number.isFinite(measured) && measured >= 0 ? measured : null;
  } catch {
    freeBytes = null;
  }

  const effectiveUsageBytes = usage.totalBytes + reservationBytes;
  const quotaRemainingBytes = Math.max(0, config.maxBytes - effectiveUsageBytes);
  return {
    rootDir: usage.root,
    totalSize: usage.totalBytes,
    sizeBytes: usage.totalBytes,
    fileCount: usage.fileCount,
    maxBytes: config.maxBytes,
    warningBytes: config.warningBytes,
    minFreeBytes: config.minFreeBytes,
    reservationBytes,
    effectiveUsageBytes,
    quotaRemainingBytes,
    warningExceeded: effectiveUsageBytes >= config.warningBytes,
    freeBytes,
    belowMinFreeBytes: freeBytes !== null ? freeBytes < config.minFreeBytes : null,
    scope: 'process',
  };
}

