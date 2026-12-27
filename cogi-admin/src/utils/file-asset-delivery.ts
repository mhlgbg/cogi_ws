import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import { GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { getSharedS3Client } from '../services/storage-s3-client-manager';
import { runWithStorageScheduler } from '../services/storage-s3-scheduler';
import { getStorageRuntimeConfig } from '../services/storage-runtime-config';
import { readStorageCache, writeStorageCache } from '../services/storage-cache';
import { sanitizeStorageLogValue } from '../services/storage-log-sanitizer';
import { createPendingReadStream } from '../services/storage-pending';
import { applyS3DownloadBandwidthLimit, buildStorageResourceGroupKey } from '../services/storage-bandwidth-limiter';

function toText(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value).trim();
}

function normalizeObject(value: unknown): Record<string, any> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return value as Record<string, any>;
}

function readStorageS3Settings(storageConfig: any) {
  const settings = normalizeObject(storageConfig?.settings);
  const providerOptions = normalizeObject(settings?.providerOptions);
  const s3Options = normalizeObject(providerOptions?.s3Options || settings?.s3Options);
  const params = normalizeObject(s3Options?.params);

  return {
    endpoint: toText(s3Options?.endpoint || settings?.endpoint || '').trim(),
    region: toText(s3Options?.region || settings?.region || '').trim(),
    bucket: toText(params?.Bucket || s3Options?.bucket || settings?.bucket || '').trim(),
    forcePathStyle: s3Options?.forcePathStyle ?? settings?.forcePathStyle,
    credentialRef: toText(s3Options?.credentialRef || settings?.credentialRef || '').trim(),
    rootPath: toText(providerOptions?.rootPath || s3Options?.rootPath || settings?.rootPath || '').trim(),
  };
}

async function resolveFileStorageConfig(fileMeta: Record<string, any>) {
  if (fileMeta?.storageConfig?.id) return fileMeta.storageConfig;

  const tenantId = Number(fileMeta?.tenant?.id || fileMeta?.tenant || 0);
  if (!Number.isInteger(tenantId) || tenantId <= 0) return null;

  const storageConfig = await strapi.db.query('api::tenant-storage.tenant-storage').findOne({
    where: {
      tenant: {
        id: {
          $eq: tenantId,
        },
      },
      isActive: {
        $ne: false,
      },
      isDefault: {
        $eq: true,
      },
    },
  });
  if (storageConfig?.id) return storageConfig;

  return strapi.db.query('api::tenant-storage.tenant-storage').findOne({
    where: {
      tenant: {
        id: {
          $eq: tenantId,
        },
      },
      isActive: {
        $ne: false,
      },
    },
    orderBy: [{ id: 'asc' }],
  });
}

async function withResolvedStorageConfig(fileMeta: any) {
  const normalized = normalizeObject(fileMeta);
  if (normalized?.storageConfig?.id) return normalized;
  const storageConfig = await resolveFileStorageConfig(normalized);
  return storageConfig?.id ? { ...normalized, storageConfig } : normalized;
}

function resolveS3CredentialsFromAlias(alias: string) {
  const normalizedAlias = toText(alias).trim();
  if (!normalizedAlias) {
    throw new Error('S3 credentialRef is required');
  }

  const directValue = process.env[normalizedAlias];
  if (directValue) {
    try {
      const parsed = JSON.parse(directValue);
      const accessKeyId = toText(parsed?.accessKeyId || parsed?.access_key_id || parsed?.accessKey || parsed?.keyId);
      const secretAccessKey = toText(parsed?.secretAccessKey || parsed?.secret_access_key || parsed?.secretKey || parsed?.secret);
      if (accessKeyId && secretAccessKey) {
        return { accessKeyId, secretAccessKey };
      }
    } catch {
      // ignore malformed JSON and continue with env-based fallback
    }
  }

  const accessKeyId = toText(process.env[`${normalizedAlias}_ACCESS_KEY_ID`] || process.env[`${normalizedAlias}_ACCESS_KEY`] || process.env[`${normalizedAlias}_KEY`] || '').trim();
  const secretAccessKey = toText(process.env[`${normalizedAlias}_SECRET_ACCESS_KEY`] || process.env[`${normalizedAlias}_SECRET_KEY`] || process.env[`${normalizedAlias}_SECRET`] || '').trim();

  if (!accessKeyId || !secretAccessKey) {
    throw new Error(`S3 credentialRef "${normalizedAlias}" is not configured in backend environment variables`);
  }

  return { accessKeyId, secretAccessKey };
}

function getS3ClientFromMetadata(fileMeta: Record<string, any>, override: Record<string, any> = {}) {
  const metadata = normalizeObject(fileMeta?.metadata || fileMeta?.settings || {});
  const storageS3Settings = readStorageS3Settings(fileMeta?.storageConfig);
  const endpoint = toText(override.endpoint || metadata.endpoint || storageS3Settings.endpoint || process.env.VIETTEL_S3_ENDPOINT || '').trim();
  const region = toText(override.region || metadata.region || storageS3Settings.region || process.env.VIETTEL_S3_REGION || 'us-east-1').trim();
  const bucket = toText(override.bucket || metadata.bucket || storageS3Settings.bucket || process.env.VIETTEL_S3_BUCKET || '').trim();
  const forcePathStyleValue = override.forcePathStyle ?? metadata.forcePathStyle ?? storageS3Settings.forcePathStyle ?? process.env.VIETTEL_S3_FORCE_PATH_STYLE ?? 'true';
  const forcePathStyle = Boolean(forcePathStyleValue === true || String(forcePathStyleValue).toLowerCase() === 'true');
  const credentialRef = toText(override.credentialRef || metadata.credentialRef || storageS3Settings.credentialRef || process.env.VIETTEL_S3_CREDENTIAL_REF || 'VIETTEL_OBJECT_STORAGE').trim();

  if (!endpoint || !bucket || !region) {
    throw new Error('S3 object metadata is incomplete: endpoint, bucket, and region are required');
  }

  const client = getSharedS3Client({
    identity: {
      endpoint,
      region,
      forcePathStyle,
      credentialRef,
    },
    credentials: resolveS3CredentialsFromAlias(credentialRef),
  });

  return { client, bucket, endpoint, region, forcePathStyle, credentialRef };
}

function isNotModified(ctx: any, etag: string | null, lastModified: string | null) {
  const ifNoneMatch = toText(ctx.request?.headers?.['if-none-match']);
  if (etag && ifNoneMatch && ifNoneMatch === etag) return true;

  const ifModifiedSince = toText(ctx.request?.headers?.['if-modified-since']);
  if (lastModified && ifModifiedSince) {
    const req = new Date(ifModifiedSince).getTime();
    const src = new Date(lastModified).getTime();
    if (Number.isFinite(req) && Number.isFinite(src) && req >= src) return true;
  }
  return false;
}

function applyHttpCacheHeaders(ctx: any, input: { etag?: string | null; lastModified?: string | null; isPublic?: boolean }) {
  if (!getStorageRuntimeConfig().httpCacheEnabled) return false;
  const etag = toText(input.etag) || null;
  const lastModified = toText(input.lastModified) || null;
  const isPublic = input.isPublic === true;
  if (etag) ctx.set('ETag', etag);
  if (lastModified) ctx.set('Last-Modified', lastModified);
  ctx.set('Cache-Control', isPublic ? 'public, max-age=300' : 'private, max-age=60');

  if (isNotModified(ctx, etag, lastModified)) {
    ctx.status = 304;
    return true;
  }
  return false;
}

function toNodeStream(body: any): Readable {
  if (!body) throw new Error('Empty S3 response body');
  if (typeof body.pipe === 'function') return body as Readable;
  if (typeof body.transformToWebStream === 'function') {
    return Readable.fromWeb(body.transformToWebStream());
  }
  if (Symbol.asyncIterator in Object(body)) {
    return Readable.from(body as AsyncIterable<any>);
  }
  throw new Error('Unsupported S3 response body stream type');
}

export async function buildS3SignedUrl(fileMeta: any, expiresInSeconds = 300) {
  const resolvedFileMeta = await withResolvedStorageConfig(fileMeta);
  const metadata = normalizeObject(resolvedFileMeta?.metadata || {});
  const storageS3Settings = readStorageS3Settings(resolvedFileMeta?.storageConfig);
  const bucket = toText(metadata.bucket || fileMeta?.bucket || storageS3Settings.bucket || process.env.VIETTEL_S3_BUCKET || '').trim();
  const objectKey = toText(metadata.objectKey || resolvedFileMeta?.objectKey || resolvedFileMeta?.relativePath || '').trim();
  if (!bucket || !objectKey) {
    throw new Error('S3 file metadata is missing bucket or objectKey');
  }

  const { client, endpoint, region } = getS3ClientFromMetadata(resolvedFileMeta, { bucket });
  const command = new GetObjectCommand({
    Bucket: bucket,
    Key: objectKey,
  });

  return getSignedUrl(client, command, { expiresIn: expiresInSeconds });
}

export function resolveStorageRoot() {
  const configuredRoot = String(process.env.STORAGE_ROOT || './storage').trim() || './storage';
  return path.isAbsolute(configuredRoot)
    ? configuredRoot
    : path.resolve(process.cwd(), configuredRoot);
}

export function isPathInsideRoot(rootPath: string, absolutePath: string) {
  const relativePath = path.relative(rootPath, absolutePath);
  if (!relativePath) return true;
  return !relativePath.startsWith('..') && !path.isAbsolute(relativePath);
}

export function guessStoredFileContentType(filePath: string, fallbackMimeType?: unknown) {
  const normalizedFallback = toText(fallbackMimeType).toLowerCase();
  if (normalizedFallback) return normalizedFallback;

  const extension = path.extname(filePath).toLowerCase();
  if (extension === '.pdf') return 'application/pdf';
  if (extension === '.png') return 'image/png';
  if (extension === '.jpg' || extension === '.jpeg') return 'image/jpeg';
  if (extension === '.gif') return 'image/gif';
  if (extension === '.webp') return 'image/webp';
  if (extension === '.svg') return 'image/svg+xml';
  if (extension === '.txt') return 'text/plain; charset=utf-8';
  if (extension === '.mp3') return 'audio/mpeg';
  if (extension === '.wav') return 'audio/wav';
  if (extension === '.ogg') return 'audio/ogg';
  if (extension === '.m4a') return 'audio/mp4';
  return 'application/octet-stream';
}

export function resolveStoredFileAbsolutePath(relativePathValue: unknown) {
  const relativePath = toText(relativePathValue);
  if (!relativePath) throw new Error('File path missing');
  const storageRoot = resolveStorageRoot();
  const absolutePath = path.resolve(storageRoot, ...relativePath.split('/').filter(Boolean));
  if (!isPathInsideRoot(storageRoot, absolutePath)) throw new Error('Forbidden');
  return { storageRoot, relativePath, absolutePath };
}

export async function sendStoredFileResponse(ctx: any, fileMeta: any, options: { fallbackRelativePath?: unknown; fallbackMimeType?: unknown; fallbackFileName?: unknown; downloadFileName?: unknown; metadata?: unknown } = {}) {
  const resolvedFileMeta = await withResolvedStorageConfig(fileMeta);
  const provider = toText(resolvedFileMeta?.provider || normalizeObject(resolvedFileMeta?.metadata || options.metadata || {})?.provider || '').toLowerCase();

  if (provider === 's3') {
    const syncStatus = toText(resolvedFileMeta?.storageSyncStatus).toUpperCase();
    const pendingRelativePath = toText(resolvedFileMeta?.pendingRelativePath);
    if (pendingRelativePath && ['PENDING', 'SYNCING', 'RETRY_WAIT', 'FAILED'].includes(syncStatus)) {
      try {
        const pending = await createPendingReadStream(pendingRelativePath);
        if (applyHttpCacheHeaders(ctx, {
          etag: `"pending-${toText(resolvedFileMeta?.checksum || pending.size)}"`,
          lastModified: pending.lastModified.toUTCString(),
          isPublic: resolvedFileMeta?.isPublic === true,
        })) {
          return;
        }

        ctx.type = guessStoredFileContentType(resolvedFileMeta?.fileName || resolvedFileMeta?.originalName || '', resolvedFileMeta?.mimeType || options.fallbackMimeType);
        ctx.length = pending.size;
        const disposition = options.downloadFileName ? 'attachment' : 'inline';
        ctx.set('Content-Disposition', `${disposition}; filename="${toText(options.downloadFileName || resolvedFileMeta?.fileName || resolvedFileMeta?.originalName || options.fallbackFileName || resolvedFileMeta?.id || 'file').replace(/"/g, '')}"`);
        ctx.body = createReadStream(pending.absolutePath);
        return;
      } catch {
        // fallback to cache/S3 resolution if pending file is missing/corrupted
      }
    }

    const metadata = normalizeObject(resolvedFileMeta?.metadata || options.metadata || {});
    const storageS3Settings = readStorageS3Settings(resolvedFileMeta?.storageConfig);
    const bucket = toText(metadata.bucket || resolvedFileMeta?.bucket || storageS3Settings.bucket || process.env.VIETTEL_S3_BUCKET || '').trim();
    const objectKey = toText(metadata.objectKey || resolvedFileMeta?.objectKey || resolvedFileMeta?.relativePath || '').trim();
    if (!bucket || !objectKey) {
      throw new Error('S3 file metadata is incomplete');
    }

    const { client } = getS3ClientFromMetadata(resolvedFileMeta, { bucket, credentialRef: metadata.credentialRef });
    const resourceGroupKey = buildStorageResourceGroupKey({
      endpoint: metadata.endpoint || storageS3Settings.endpoint,
      region: metadata.region || storageS3Settings.region,
      bucket,
      credentialRef: metadata.credentialRef || storageS3Settings.credentialRef,
    });
    const objectVersion = toText(metadata.versionId || metadata.etag || resolvedFileMeta?.checksum || resolvedFileMeta?.updatedAt || '');
    const tenantIdentity = toText(resolvedFileMeta?.tenant?.code || resolvedFileMeta?.tenant?.id || resolvedFileMeta?.tenant || 'tenant');
    const providerIdentity = toText(resolvedFileMeta?.storageConfig?.id || resolvedFileMeta?.storageConfig || 's3');
    const cacheIdentity = {
      tenantIdentity,
      providerIdentity,
      bucket,
      objectKey,
      objectVersion: objectVersion || 'v0',
    };

    const cacheRead = await readStorageCache(cacheIdentity);
    if (cacheRead.hit) {
      const localEtag = `"cache-${toText(resolvedFileMeta?.checksum || cacheRead.size)}"`;
      if (applyHttpCacheHeaders(ctx, {
        etag: localEtag,
        lastModified: cacheRead.lastModified.toUTCString(),
        isPublic: resolvedFileMeta?.isPublic === true,
      })) {
        return;
      }

      ctx.type = guessStoredFileContentType(resolvedFileMeta?.fileName || resolvedFileMeta?.originalName || '', resolvedFileMeta?.mimeType || options.fallbackMimeType);
      ctx.length = cacheRead.size;
      const disposition = options.downloadFileName ? 'attachment' : 'inline';
      ctx.set('Content-Disposition', `${disposition}; filename="${toText(options.downloadFileName || resolvedFileMeta?.fileName || resolvedFileMeta?.originalName || options.fallbackFileName || resolvedFileMeta?.id || 'file').replace(/"/g, '')}"`);
      ctx.body = createReadStream(cacheRead.path);
      return;
    }

    const response = await runWithStorageScheduler({
      operation: 'GET',
      queue: 'foreground',
      tenantCode: tenantIdentity,
      fileAssetId: resolvedFileMeta?.id || null,
      sourceModule: toText(resolvedFileMeta?.moduleKey) || 'storage',
      requestOrigin: toText(ctx.request?.headers?.origin || ''),
      correlationId: toText(ctx.request?.headers?.['x-request-id'] || ''),
      run: () => client.send(new GetObjectCommand({
        Bucket: bucket,
        Key: objectKey,
      })),
    });

    const etag = toText(response?.ETag || metadata?.etag || '');
    const lastModified = response?.LastModified instanceof Date ? response.LastModified.toUTCString() : null;
    if (applyHttpCacheHeaders(ctx, {
      etag: etag || null,
      lastModified,
      isPublic: resolvedFileMeta?.isPublic === true,
    })) {
      return;
    }

    ctx.type = guessStoredFileContentType(resolvedFileMeta?.fileName || resolvedFileMeta?.originalName || '', resolvedFileMeta?.mimeType || options.fallbackMimeType);
    if (Number.isFinite(Number(response?.ContentLength || 0)) && Number(response?.ContentLength || 0) > 0) {
      ctx.length = Number(response?.ContentLength || 0);
    }
    const disposition = options.downloadFileName ? 'attachment' : 'inline';
    ctx.set('Content-Disposition', `${disposition}; filename="${toText(options.downloadFileName || resolvedFileMeta?.fileName || resolvedFileMeta?.originalName || options.fallbackFileName || resolvedFileMeta?.id || 'file').replace(/"/g, '')}"`);
    const upstreamNodeStream = toNodeStream(response.Body as any);
    const nodeStream = applyS3DownloadBandwidthLimit({
      bodyStream: upstreamNodeStream,
      resourceGroupKey,
    }) || upstreamNodeStream;
    const pass = new PassThrough();
    const chunks: Buffer[] = [];
    let total = 0;
    const maxCacheBytes = getStorageRuntimeConfig().cacheMaxObjectBytes;

    nodeStream.on('data', (chunk: any) => {
      if (!Buffer.isBuffer(chunk)) return;
      if (total > maxCacheBytes) return;
      chunks.push(chunk);
      total += chunk.length;
    });
    nodeStream.on('error', (error: any) => {
      strapi.log.warn('[storage.delivery] upstream stream error', sanitizeStorageLogValue({ message: error?.message || 'Unknown stream error' }) as any);
    });
    nodeStream.on('end', async () => {
      if (total <= 0 || total > maxCacheBytes) return;
      try {
        await writeStorageCache(cacheIdentity, Buffer.concat(chunks));
      } catch {
        // cache write failure must not break delivery
      }
    });

    nodeStream.pipe(pass);
    ctx.body = pass;
    return;
  }

  const { absolutePath } = resolveStoredFileAbsolutePath(resolvedFileMeta?.relativePath || options.fallbackRelativePath);

  const stats = await fs.stat(absolutePath);
  if (!stats.isFile()) {
    throw new Error('File not found');
  }

  if (applyHttpCacheHeaders(ctx, {
    etag: `"local-${toText(resolvedFileMeta?.checksum || stats.size)}"`,
    lastModified: new Date(stats.mtime).toUTCString(),
    isPublic: resolvedFileMeta?.isPublic === true,
  })) {
    return;
  }

  ctx.type = guessStoredFileContentType(absolutePath, resolvedFileMeta?.mimeType || options.fallbackMimeType);
  ctx.length = Number(stats.size || 0);
  const disposition = options.downloadFileName ? 'attachment' : 'inline';
  ctx.set('Content-Disposition', `${disposition}; filename="${toText(options.downloadFileName || resolvedFileMeta?.fileName || resolvedFileMeta?.originalName || options.fallbackFileName || resolvedFileMeta?.id || 'file').replace(/"/g, '')}"`);
  ctx.body = createReadStream(absolutePath);
}