import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import mime from 'mime-types';
import { GetObjectCommand, PutObjectCommand, HeadBucketCommand, HeadObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { extractRelationRef, toText } from '../utils/tenant-scope';
import { getSharedS3Client } from './storage-s3-client-manager';
import { runWithStorageScheduler } from './storage-s3-scheduler';
import { writePendingFile } from './storage-pending';
import { enqueueStorageSyncJob } from './storage-sync-queue';
import { applyS3DownloadBandwidthLimit, applyS3UploadBandwidthLimit, buildStorageResourceGroupKey, disposeS3TransferBody } from './storage-bandwidth-limiter';

const FILE_ASSET_UID = 'api::file-asset.file-asset';
const TENANT_STORAGE_UID = 'api::tenant-storage.tenant-storage';
const DEFAULT_ALLOWED_CREDENTIAL_REFS = ['VIETTEL_OBJECT_STORAGE', 'VIETTEL_S3_CREDENTIALS', 'STORAGE_S3_CREDENTIALS'];

type UploadedFileLike = {
  filepath?: string;
  path?: string;
  tempFilePath?: string;
  originalFilename?: string;
  newFilename?: string;
  mimetype?: string;
  type?: string;
  size?: number;
  name?: string;
  buffer?: Buffer;
};

type UploadLocalFileOptions = {
  tenant: {
    id?: number | string | null;
    code?: string | null;
    storageDefaultConfigId?: number | string | null;
  };
  file: UploadedFileLike;
  moduleKey: unknown;
  entityType?: unknown;
  entityId?: unknown;
  uploadedBy?: unknown;
  isPublic?: boolean;
  metadata?: unknown;
};

function resolveStorageProvider() {
  return toText(process.env.STORAGE_PROVIDER).toLowerCase() || 'local';
}

function resolveStorageRoot() {
  const configuredRoot = toText(process.env.STORAGE_ROOT) || './storage';
  return path.isAbsolute(configuredRoot)
    ? configuredRoot
    : path.resolve(process.cwd(), configuredRoot);
}

function sanitizeSegment(value: unknown, fallback = 'item') {
  const text = toText(value)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();

  return text || fallback;
}

function validateModuleKey(value: unknown): string {
  const moduleKey = toText(value);
  if (!moduleKey) {
    throw new Error('moduleKey is required');
  }

  if (moduleKey.includes('../') || moduleKey.includes('..\\')) {
    throw new Error('moduleKey must not contain path traversal');
  }

  return moduleKey;
}

function getFileSourcePath(file: UploadedFileLike): string {
  return toText(file.filepath || file.path || file.tempFilePath);
}

function getOriginalFileName(file: UploadedFileLike): string {
  return toText(file.originalFilename || file.newFilename || file.name) || 'file';
}

function getMimeType(file: UploadedFileLike): string {
  return toText(file.mimetype || file.type).toLowerCase() || 'application/octet-stream';
}

function getFileSize(file: UploadedFileLike): number {
  if (file.buffer && Buffer.isBuffer(file.buffer)) return file.buffer.length;
  const size = Number(file.size || 0);
  return Number.isFinite(size) && size >= 0 ? Math.floor(size) : 0;
}

async function getActualFileSize(file: UploadedFileLike): Promise<number> {
  if (file.buffer && Buffer.isBuffer(file.buffer)) return file.buffer.length;
  const sourcePath = getFileSourcePath(file);
  if (sourcePath) {
    try {
      const stats = await fs.stat(sourcePath);
      if (stats.isFile()) {
        return Math.max(0, Math.floor(Number(stats.size || 0)));
      }
    } catch {
      // fallback to file.size when temp file is unavailable
    }
  }
  return getFileSize(file);
}

async function readUploadedFileBuffer(file: UploadedFileLike) {
  if (file.buffer && Buffer.isBuffer(file.buffer)) return file.buffer;
  const sourcePath = getFileSourcePath(file);
  if (!sourcePath) throw new Error('Uploaded file source path is missing');
  return fs.readFile(sourcePath);
}

function getFileExtension(fileName: string, mimeType: string): string {
  const rawExtension = path.extname(fileName).toLowerCase();
  if (rawExtension) return rawExtension;

  const mimeExtension = mime.extension(mimeType);
  return mimeExtension ? `.${mimeExtension}` : '';
}

function buildStoredFileName(originalName: string, mimeType: string) {
  const extension = getFileExtension(originalName, mimeType);
  const baseName = sanitizeSegment(path.basename(originalName, extension), 'file');
  const timestamp = Date.now();
  const randomSuffix = crypto.randomBytes(3).toString('hex');
  return {
    fileName: `${baseName}-${timestamp}-${randomSuffix}${extension}`,
    extension: extension ? extension.replace(/^\./, '') : '',
  };
}

function buildRelativePath(options: { tenantCode: string; moduleKey: string; fileName: string; now: Date }) {
  const year = String(options.now.getFullYear());
  const month = String(options.now.getMonth() + 1).padStart(2, '0');
  return path.posix.join('tenants', options.tenantCode, options.moduleKey, year, month, options.fileName);
}

function normalizeRelationRef(value: unknown): string | number | null {
  return extractRelationRef(value);
}

function toBoolean(value: unknown, fallback = false): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (normalized === 'true') return true;
    if (normalized === 'false') return false;
  }
  return fallback;
}

function normalizePlainObject(value: unknown): Record<string, any> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {};
  }
  return value as Record<string, any>;
}

function getAllowedCredentialRefs(): Set<string> {
  const configured = toText(process.env.STORAGE_ALLOWED_CREDENTIAL_REFS)
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

  const values = configured.length ? configured : DEFAULT_ALLOWED_CREDENTIAL_REFS;
  return new Set(values.map((item) => item.toUpperCase()));
}

function isAllowedCredentialRef(ref: string): boolean {
  return getAllowedCredentialRefs().has(ref.toUpperCase());
}

function resolveStorageMode(storageConfig: any, provider: string): 'LOCAL' | 'S3_SYNC' | 'S3_WRITE_BACK' {
  const explicit = toText(storageConfig?.storageMode || storageConfig?.storage_mode).toUpperCase();
  if (explicit === 'LOCAL' || explicit === 'S3_SYNC' || explicit === 'S3_WRITE_BACK') return explicit as any;
  if (provider === 'local') return 'LOCAL';
  return 'S3_SYNC';
}

export function readStorageConfigMaxFileSizeBytes(storageConfig: any): number | null {
  const rawValue = storageConfig?.maxFileSizeBytes ?? storageConfig?.max_file_size_bytes;
  if (rawValue === null || rawValue === undefined || rawValue === '') return null;
  const parsed = Number(rawValue);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return Math.floor(parsed);
}

export function isStorageFileSizeLimitExceededError(error: any) {
  const code = toText(error?.code || error?.Code || error?.name).toUpperCase();
  return code === 'STORAGE_FILE_SIZE_LIMIT_EXCEEDED';
}

export function isStoragePendingAdmissionError(error: any) {
  const code = toText(error?.code || error?.Code || error?.name).toUpperCase();
  return code === 'STORAGE_PENDING_MIN_FREE_BYTES'
    || code === 'STORAGE_PENDING_QUOTA_EXCEEDED'
    || code === 'STORAGE_PENDING_ADMISSION_REJECTED';
}

function assertStorageFileSizeWithinLimit(input: {
  storageConfig: any;
  fileSizeBytes: number;
}) {
  const maxFileSizeBytes = readStorageConfigMaxFileSizeBytes(input.storageConfig);
  const fileSizeBytes = Math.max(0, Math.floor(Number(input.fileSizeBytes || 0)));
  if (!maxFileSizeBytes || fileSizeBytes <= maxFileSizeBytes) return;

  throw Object.assign(new Error(`Tệp vượt quá giới hạn ${maxFileSizeBytes} bytes của cấu hình storage`), {
    code: 'STORAGE_FILE_SIZE_LIMIT_EXCEEDED',
    status: 413,
    maxFileSizeBytes,
    fileSizeBytes,
  });
}

export function resolveCredentialFromAlias(alias: string): { accessKeyId: string; secretAccessKey: string } {
  const normalizedAlias = toText(alias).trim();
  if (!normalizedAlias) {
    throw new Error('S3 credentialRef is required');
  }

  if (!isAllowedCredentialRef(normalizedAlias)) {
    throw new Error(`credentialRef "${normalizedAlias}" is not allowed for server-side credential resolution`);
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
      // ignore malformed JSON and fall through to env field patterns
    }
  }

  const accessKeyId = toText(process.env[`${normalizedAlias}_ACCESS_KEY_ID`] || process.env[`${normalizedAlias}_ACCESS_KEY`] || process.env[`${normalizedAlias}_KEY`]).trim();
  const secretAccessKey = toText(process.env[`${normalizedAlias}_SECRET_ACCESS_KEY`] || process.env[`${normalizedAlias}_SECRET_KEY`] || process.env[`${normalizedAlias}_SECRET`]).trim();

  if (!accessKeyId || !secretAccessKey) {
    throw new Error(`S3 credentialRef "${normalizedAlias}" is not configured in backend environment variables`);
  }

  return { accessKeyId, secretAccessKey };
}

function resolveTenantStorageConfigForUpload(tenant: { id?: number | string | null; storageDefaultConfigId?: number | string | null; code?: string | null } | null | undefined) {
  const tenantId = normalizeRelationRef(tenant?.id);
  if (!tenantId) {
    return null;
  }

  return strapi.db.query(TENANT_STORAGE_UID).findOne({
    where: {
      id: normalizeRelationRef(tenant?.storageDefaultConfigId) || undefined,
      tenant: {
        id: {
          $eq: tenantId,
        },
      },
    },
    populate: {
      tenant: { select: ['id', 'code'] },
    },
  });
}

async function resolveDefaultTenantStorageConfig(tenant: { id?: number | string | null; storageDefaultConfigId?: number | string | null; code?: string | null } | null | undefined) {
  const tenantId = normalizeRelationRef(tenant?.id);
  if (!tenantId) {
    return null;
  }

  const defaultConfigId = normalizeRelationRef(tenant?.storageDefaultConfigId);
  if (defaultConfigId) {
    const configured = await strapi.db.query(TENANT_STORAGE_UID).findOne({
      where: {
        id: defaultConfigId,
        tenant: {
          id: {
            $eq: tenantId,
          },
        },
      },
      populate: {
        tenant: { select: ['id', 'code'] },
      },
    });

    if (configured?.id) {
      return configured;
    }
  }

  const fallback = await strapi.db.query(TENANT_STORAGE_UID).findMany({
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
    orderBy: [{ isDefault: 'desc' }, { id: 'asc' }],
    populate: {
      tenant: { select: ['id', 'code'] },
    },
  });

  return Array.isArray(fallback) && fallback.length > 0 ? fallback[0] : null;
}

async function ensureTenantStorageQuota(storageConfig: any, fileSize: number) {
  if (!storageConfig?.id) return;
  const quotaGb = Number(storageConfig.quotaGB || 0);
  if (!Number.isFinite(quotaGb) || quotaGb <= 0) return;
  const activeFiles = await strapi.db.query(FILE_ASSET_UID).findMany({
    where: {
      tenant: { id: { $eq: storageConfig.tenant?.id || storageConfig.tenant } },
      status: { $ne: 'DELETED' },
    },
    select: ['size'],
  } as any);
  const usedBytes = (activeFiles || []).reduce((sum: number, item: any) => sum + Number(item.size || 0), 0);
  const quotaBytes = quotaGb * 1024 ** 3;
  if (usedBytes + fileSize > quotaBytes) {
    throw new Error('Tenant storage quota exceeded');
  }
}

function buildS3ObjectRoot(basePath: string | null | undefined, tenantCode: string): string {
  const cleanedBasePath = toText(basePath).replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!cleanedBasePath) {
    return path.posix.join('tenants', tenantCode);
  }

  const normalizedBase = cleanedBasePath.replace(/\/+/g, '/');
  const normalizedTenantCode = sanitizeSegment(tenantCode, 'tenant');
  const lowerBase = normalizedBase.toLowerCase();
  const tenantMarker = `tenants/${normalizedTenantCode}`.toLowerCase();

  if (lowerBase === tenantMarker || lowerBase.endsWith(`/${normalizedTenantCode}`)) {
    return normalizedBase;
  }

  return path.posix.join(normalizedBase, normalizedTenantCode);
}

export function readS3ConfigFromStorage(storageConfig: any) {
  const config = normalizePlainObject(storageConfig?.settings);
  const providerOptions = normalizePlainObject(config?.providerOptions);
  const s3Options = normalizePlainObject(providerOptions?.s3Options ?? config?.s3Options);
  const params = normalizePlainObject(s3Options?.params);

  const endpoint = toText(s3Options?.endpoint || config?.endpoint || process.env.VIETTEL_S3_ENDPOINT || '').trim();
  const region = toText(s3Options?.region || config?.region || process.env.VIETTEL_S3_REGION || '').trim();
  const bucket = toText(params?.Bucket || s3Options?.bucket || config?.bucket || process.env.VIETTEL_S3_BUCKET || '').trim();
  const forcePathStyle = toBoolean(s3Options?.forcePathStyle ?? config?.forcePathStyle ?? process.env.VIETTEL_S3_FORCE_PATH_STYLE ?? 'true', true);
  const credentialRef = toText(s3Options?.credentialRef || config?.credentialRef || process.env.VIETTEL_S3_CREDENTIAL_REF || 'VIETTEL_OBJECT_STORAGE').trim();
  const rootPath = toText(providerOptions?.rootPath || s3Options?.rootPath || config?.rootPath || '').trim();

  return {
    endpoint,
    region,
    bucket,
    forcePathStyle,
    credentialRef,
    rootPath,
    publicBaseUrl: toText(storageConfig?.publicBaseUrl || config?.publicBaseUrl || '').trim(),
  };
}

function buildS3ClientFromSettings(settings: { endpoint: string; region: string; bucket: string; forcePathStyle: boolean; credentialRef: string }, overrideBucket?: string) {
  const endpoint = toText(settings.endpoint).trim();
  const region = toText(settings.region).trim();
  const bucket = toText(overrideBucket || settings.bucket).trim();
  if (!endpoint || !region || !bucket) {
    throw new Error('S3 storage is misconfigured: endpoint, region, and bucket are required');
  }

  const credentials = resolveCredentialFromAlias(settings.credentialRef || 'VIETTEL_OBJECT_STORAGE');

  return {
    client: getSharedS3Client({
      identity: {
        endpoint,
        region,
        forcePathStyle: settings.forcePathStyle,
        credentialRef: settings.credentialRef,
      },
      credentials,
    }),
    bucket,
    endpoint,
    region,
  };
}

async function sendS3Command<T>(input: {
  operation: 'GET' | 'HEAD' | 'PUT' | 'DELETE' | 'LIST' | 'UNKNOWN';
  queue: 'foreground' | 'background';
  tenantCode?: string | null;
  sourceModule?: string | null;
  correlationId?: string | null;
  requestOrigin?: string | null;
  run: () => Promise<T>;
}) {
  return runWithStorageScheduler({
    operation: input.operation,
    queue: input.queue,
    tenantCode: input.tenantCode,
    sourceModule: input.sourceModule,
    correlationId: input.correlationId,
    requestOrigin: input.requestOrigin,
    run: async () => input.run(),
  });
}

export function resolveS3ClientForStorageConfig(storageConfig: any, overrideBucket?: string) {
  const settings = readS3ConfigFromStorage(storageConfig);
  const { client, bucket, endpoint, region } = buildS3ClientFromSettings({
    endpoint: settings.endpoint,
    region: settings.region,
    bucket: settings.bucket,
    forcePathStyle: settings.forcePathStyle,
    credentialRef: settings.credentialRef,
  }, overrideBucket);

  return {
    client,
    bucket,
    endpoint,
    region,
    forcePathStyle: settings.forcePathStyle,
    credentialRef: settings.credentialRef,
    settings,
  };
}

export async function testS3StorageConnection(storageConfig: any) {
  const configId = normalizeRelationRef(storageConfig?.id);
  const { client, bucket, endpoint, region, credentialRef } = resolveS3ClientForStorageConfig(storageConfig);
  const resourceGroupKey = buildStorageResourceGroupKey({ endpoint, region, bucket, credentialRef });
  const testObjectKey = `tenant-storage-tests/${new Date().toISOString().slice(0, 10)}/${crypto.randomBytes(6).toString('hex')}/connection-check.txt`;
  const payload = Buffer.from(`cogi-s3-connection-test-${Date.now()}\n`);

  const steps: Record<string, { status: 'PASS' | 'FAIL' | 'UNVERIFIED'; message: string }> = {
    configuration: { status: 'PASS', message: `endpoint=${endpoint}; region=${region}; bucket=${bucket}` },
    authentication: { status: 'PASS', message: `credentialRef=${credentialRef}` },
    bucketAccess: { status: 'FAIL', message: 'HeadBucket not verified yet' },
    upload: { status: 'FAIL', message: 'Upload not verified yet' },
    download: { status: 'FAIL', message: 'Download not verified yet' },
    delete: { status: 'FAIL', message: 'Delete not verified yet' },
  };

  try {
    await sendS3Command({
      operation: 'HEAD',
      queue: 'foreground',
      sourceModule: 'storage-connection-test',
      run: () => client.send(new HeadBucketCommand({ Bucket: bucket })),
    });
    steps.bucketAccess = { status: 'PASS', message: `Bucket ${bucket} is reachable` };
  } catch (error: any) {
    const message = String(error?.message || 'HeadBucket failed');
    steps.bucketAccess = { status: 'UNVERIFIED', message: `HeadBucket check was not verified: ${message}` };
  }

  try {
    const limitedBody = applyS3UploadBandwidthLimit({
      body: payload,
      resourceGroupKey,
    });
    await sendS3Command({
      operation: 'PUT',
      queue: 'foreground',
      sourceModule: 'storage-connection-test',
      run: async () => {
        try {
          return await client.send(new PutObjectCommand({
            Bucket: bucket,
            Key: testObjectKey,
            Body: limitedBody,
            ContentLength: payload.length,
            ContentType: 'text/plain; charset=utf-8',
          }));
        } finally {
          disposeS3TransferBody(limitedBody);
        }
      },
    });
    steps.upload = { status: 'PASS', message: `Uploaded to ${testObjectKey}` };
  } catch (error: any) {
    const message = String(error?.message || 'Upload failed');
    steps.upload = { status: 'FAIL', message: `Upload failed: ${message}` };
  }

  if (steps.upload.status === 'PASS') {
    try {
      const response = await sendS3Command({
        operation: 'GET',
        queue: 'foreground',
        sourceModule: 'storage-connection-test',
        run: () => client.send(new GetObjectCommand({
          Bucket: bucket,
          Key: testObjectKey,
        })),
      });
      const body = response.Body as any;
      const limitedBody = applyS3DownloadBandwidthLimit({
        bodyStream: body,
        resourceGroupKey,
      }) || body;
      const output = limitedBody && typeof (limitedBody as any).transformToByteArray === 'function'
        ? Buffer.from(await (limitedBody as any).transformToByteArray())
        : Buffer.from(await (async () => {
            const chunks: Buffer[] = [];
            for await (const chunk of limitedBody as AsyncIterable<any>) {
              chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
            }
            return Buffer.concat(chunks);
          })());

      if (output.length === payload.length) {
        steps.download = { status: 'PASS', message: `Downloaded ${output.length} bytes from ${testObjectKey}` };
      } else {
        steps.download = { status: 'FAIL', message: `Downloaded ${output.length} bytes, expected ${payload.length}` };
      }
    } catch (error: any) {
      const message = String(error?.message || 'Download failed');
      steps.download = { status: 'FAIL', message: `Download failed: ${message}` };
    }
  }

  if (steps.upload.status === 'PASS') {
    try {
      await sendS3Command({
        operation: 'DELETE',
        queue: 'foreground',
        sourceModule: 'storage-connection-test',
        run: () => client.send(new DeleteObjectCommand({
          Bucket: bucket,
          Key: testObjectKey,
        })),
      });
      steps.delete = { status: 'PASS', message: `Deleted ${testObjectKey}` };
    } catch (error: any) {
      const message = String(error?.message || 'Delete failed');
      steps.delete = { status: 'FAIL', message: `Delete failed: ${message}` };
    }
  }

  const statuses = Object.values(steps).map((entry) => entry.status);
  const summary = statuses.every((status) => status === 'PASS')
    ? 'PASS'
    : statuses.some((status) => status === 'UNVERIFIED')
      ? 'UNVERIFIED'
      : 'FAIL';

  return {
    provider: 's3',
    storageConfigId: configId,
    summary,
    endpoint,
    region,
    bucket,
    steps,
  };
}

async function removeFileIfExists(filePath: string) {
  try {
    await fs.unlink(filePath);
  } catch {
    // ignore cleanup errors
  }
}

async function uploadS3File(options: UploadLocalFileOptions, storageConfig: any) {
  const tenantId = normalizeRelationRef(options.tenant?.id);
  const tenantCode = sanitizeSegment(options.tenant?.code, 'tenant');
  if (!tenantId) {
    throw new Error('tenant.id is required');
  }
  if (!toText(options.tenant?.code)) {
    throw new Error('tenant.code is required');
  }

  const file = options.file;
  if (!file || typeof file !== 'object') {
    throw new Error('file is required');
  }

  const originalName = getOriginalFileName(file);
  const mimeType = getMimeType(file);
  const reportedSize = getFileSize(file);
  if (reportedSize < 0) {
    throw new Error('file size must be non-negative');
  }

  const moduleKey = validateModuleKey(options.moduleKey);
  const safeModuleKey = sanitizeSegment(moduleKey, 'module');
  const now = new Date();
  const { fileName, extension } = buildStoredFileName(originalName, mimeType);
  const s3Settings = readS3ConfigFromStorage(storageConfig);
  const objectRoot = buildS3ObjectRoot(storageConfig?.basePath || s3Settings.rootPath, tenantCode);
  const objectKey = path.posix.join(objectRoot, safeModuleKey, String(now.getFullYear()), String(now.getMonth() + 1).padStart(2, '0'), fileName);

  const { client, bucket, endpoint, region } = buildS3ClientFromSettings({
    endpoint: s3Settings.endpoint,
    region: s3Settings.region,
    bucket: s3Settings.bucket,
    forcePathStyle: s3Settings.forcePathStyle,
    credentialRef: s3Settings.credentialRef,
  });
  const resourceGroupKey = buildStorageResourceGroupKey({
    endpoint,
    region,
    bucket,
    credentialRef: s3Settings.credentialRef,
  });

  const key = objectKey.replace(/\\/g, '/').replace(/^\/+/, '');
  const payload = await readUploadedFileBuffer(file);
  const size = payload.length;
  const checksum = crypto.createHash('sha256').update(payload).digest('hex');

  const storageMode = resolveStorageMode(storageConfig, 's3');
  if (storageMode === 'S3_WRITE_BACK') {
    const pending = await writePendingFile({
      tenantCode,
      objectKey: key,
      checksum,
      buffer: payload,
    });

    const uploadedByRef = normalizeRelationRef(options.uploadedBy);
    const storageConfigRef = normalizeRelationRef(options.tenant?.storageDefaultConfigId);
    const basePublicUrl = toText(s3Settings.publicBaseUrl || storageConfig?.publicBaseUrl || '').trim();
    const url = basePublicUrl
      ? `${basePublicUrl.replace(/\/+$/, '')}/${key.replace(/^\/+/, '')}`
      : `s3://${bucket}/${key}`;

    const created = await strapi.db.connection.transaction(async (trx: any) => {
      const fileAsset = await strapi.db.query(FILE_ASSET_UID).create({
        data: {
          tenant: tenantId,
          storageConfig: storageConfigRef || null,
          moduleKey,
          entityType: toText(options.entityType) || null,
          entityId: toText(options.entityId) || null,
          originalName,
          fileName,
          extension: extension || null,
          mimeType,
          size: String(size),
          checksum,
          provider: 's3',
          relativePath: key,
          url,
          uploadedBy: uploadedByRef || null,
          isPublic: options.isPublic !== false,
          status: 'ACTIVE',
          storageSyncStatus: 'PENDING',
          pendingRelativePath: pending.pendingRelativePath,
          storageSyncUpdatedAt: new Date().toISOString(),
          metadata: {
            provider: 's3',
            bucket,
            objectKey: key,
            endpoint,
            region,
            forcePathStyle: s3Settings.forcePathStyle,
            credentialRef: s3Settings.credentialRef,
            storageConfigId: storageConfigRef || null,
            tenantCode,
            moduleKey: safeModuleKey,
            storageMode,
            acceptedDurableAt: new Date().toISOString(),
          },
        },
        populate: {
          tenant: { select: ['id', 'code', 'name'] },
          storageConfig: { select: ['id', 'name', 'provider'] },
          uploadedBy: { select: ['id', 'username', 'email'] },
        },
        transacting: trx,
      } as any);

      await enqueueStorageSyncJob({
        trx,
        tenantId: Number(tenantId),
        fileAssetId: Number(fileAsset.id),
        storageConfigId: storageConfigRef ? Number(storageConfigRef) : null,
        storageConfigMode: storageMode,
        objectKey: key,
        pendingRelativePath: pending.pendingRelativePath,
        checksum,
        fileSize: pending.size,
        operation: 'UPLOAD',
        priority: 100,
      });

      return fileAsset;
    });
    return created;
  }

  const limitedPutBody = applyS3UploadBandwidthLimit({
    body: payload,
    resourceGroupKey,
  });
  const putCommand = new PutObjectCommand({
    Bucket: bucket,
    Key: key,
    Body: limitedPutBody,
    ContentLength: payload.length,
    ContentType: mimeType,
  });

  await sendS3Command({
    operation: 'PUT',
    queue: 'foreground',
    tenantCode,
    sourceModule: moduleKey,
    run: async () => {
      try {
        return await client.send(putCommand);
      } finally {
        disposeS3TransferBody(limitedPutBody);
      }
    },
  });

  const uploadedByRef = normalizeRelationRef(options.uploadedBy);
  const storageConfigRef = normalizeRelationRef(options.tenant?.storageDefaultConfigId);
  const basePublicUrl = toText(s3Settings.publicBaseUrl || storageConfig?.publicBaseUrl || '').trim();
  const url = basePublicUrl
    ? `${basePublicUrl.replace(/\/+$/, '')}/${key.replace(/^\/+/, '')}`
    : `s3://${bucket}/${key}`;

  try {
    const created = await strapi.db.query(FILE_ASSET_UID).create({
      data: {
        tenant: tenantId,
        storageConfig: storageConfigRef || null,
        moduleKey,
        entityType: toText(options.entityType) || null,
        entityId: toText(options.entityId) || null,
        originalName,
        fileName,
        extension: extension || null,
        mimeType,
        size: String(size),
        checksum,
        provider: 's3',
        relativePath: key,
        url,
        uploadedBy: uploadedByRef || null,
        isPublic: options.isPublic !== false,
        status: 'ACTIVE',
        metadata: {
          provider: 's3',
          bucket,
          objectKey: key,
          endpoint,
          region,
          forcePathStyle: s3Settings.forcePathStyle,
          credentialRef: s3Settings.credentialRef,
          storageConfigId: storageConfigRef || null,
          tenantCode,
          moduleKey: safeModuleKey,
          storageMode,
        },
      },
      populate: {
        tenant: { select: ['id', 'code', 'name'] },
        storageConfig: { select: ['id', 'name', 'provider'] },
        uploadedBy: { select: ['id', 'username', 'email'] },
      },
    });

    return created;
  } catch (error) {
    try {
      await sendS3Command({
        operation: 'DELETE',
        queue: 'foreground',
        tenantCode,
        sourceModule: moduleKey,
        run: () => client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key })),
      });
    } catch {
      // ignore cleanup errors
    }
    throw error;
  }
}

export async function uploadLocalFile(options: UploadLocalFileOptions) {
  const tenantId = normalizeRelationRef(options.tenant?.id);
  const tenantCode = sanitizeSegment(options.tenant?.code, 'tenant');
  const storageConfig = await resolveDefaultTenantStorageConfig(options.tenant);
  const provider = toText(storageConfig?.provider || resolveStorageProvider()).toLowerCase() || 'local';
  const storageMode = resolveStorageMode(storageConfig, provider);
  const actualFileSize = await getActualFileSize(options.file);
  assertStorageFileSizeWithinLimit({
    storageConfig,
    fileSizeBytes: actualFileSize,
  });
  const payload = await readUploadedFileBuffer(options.file);
  const checksum = crypto.createHash('sha256').update(payload).digest('hex');
  const existing = await findFileAssetByTenantChecksum(tenantId, checksum);
  if (existing?.id) {
    return existing;
  }
  await ensureTenantStorageQuota(storageConfig, actualFileSize);

  if (provider === 's3' && storageMode !== 'LOCAL') {
    return uploadS3File(options, storageConfig);
  }

  if (provider !== 'local' && storageMode !== 'LOCAL') {
    throw new Error(`Unsupported storage provider: ${provider}`);
  }
  if (!tenantId) {
    throw new Error('tenant.id is required');
  }
  if (!toText(options.tenant?.code)) {
    throw new Error('tenant.code is required');
  }

  const moduleKey = validateModuleKey(options.moduleKey);
  const safeModuleKey = sanitizeSegment(moduleKey, 'module');
  const file = options.file;
  if (!file || typeof file !== 'object') {
    throw new Error('file is required');
  }

  const originalName = getOriginalFileName(file);
  const mimeType = getMimeType(file);
  const reportedSize = getFileSize(file);
  if (reportedSize < 0) {
    throw new Error('file size must be non-negative');
  }

  const now = new Date();
  const { fileName, extension } = buildStoredFileName(originalName, mimeType);
  const relativePath = buildRelativePath({
    tenantCode,
    moduleKey: safeModuleKey,
    fileName,
    now,
  });

  if (relativePath.includes('../') || relativePath.includes('..\\')) {
    throw new Error('relativePath must not contain path traversal');
  }

  const storageRoot = resolveStorageRoot();
  const absolutePath = path.join(storageRoot, ...relativePath.split('/'));
  const absoluteDir = path.dirname(absolutePath);
  const url = `/storage/${relativePath.replace(/\\/g, '/')}`;
  if (url.includes('../') || url.includes('..\\')) {
    throw new Error('url must not contain path traversal');
  }

  await fs.mkdir(absoluteDir, { recursive: true });
  await fs.writeFile(absolutePath, payload);
  const size = payload.length;

  const uploadedByRef = normalizeRelationRef(options.uploadedBy);
  const storageConfigRef = normalizeRelationRef(options.tenant?.storageDefaultConfigId);

  try {
    const created = await strapi.db.query(FILE_ASSET_UID).create({
      data: {
        tenant: tenantId,
        storageConfig: storageConfigRef || null,
        moduleKey,
        entityType: toText(options.entityType) || null,
        entityId: toText(options.entityId) || null,
        originalName,
        fileName,
        extension: extension || null,
        mimeType,
        size: String(size),
        checksum,
        provider: 'local',
        relativePath,
        url,
        uploadedBy: uploadedByRef || null,
        isPublic: options.isPublic !== false,
        status: 'ACTIVE',
        storageSyncStatus: 'SYNCED',
        pendingRelativePath: null,
        storageSyncErrorCode: null,
        storageSyncUpdatedAt: new Date().toISOString(),
        metadata: options.metadata ?? null,
      },
      populate: {
        tenant: { select: ['id', 'code', 'name'] },
        storageConfig: { select: ['id', 'name', 'provider'] },
        uploadedBy: { select: ['id', 'username', 'email'] },
      },
    });

    return created;
  } catch (error) {
    await removeFileIfExists(absolutePath);
    throw error;
  }
}

export async function uploadLocalFiles(optionsList: UploadLocalFileOptions[]) {
  const normalizedList = Array.isArray(optionsList) ? optionsList : []
  const results = []

  for (const options of normalizedList) {
    results.push(await uploadLocalFile(options))
  }

  return results
}

export async function findFileAssetByTenantChecksum(tenantId: number | string, checksum: string) {
  if (!tenantId || !toText(checksum)) return null;

  return strapi.db.query(FILE_ASSET_UID).findOne({
    where: {
      tenant: tenantId,
      checksum: toText(checksum),
      status: {
        $ne: 'DELETED',
      },
    },
    populate: {
      tenant: { select: ['id', 'code', 'name'] },
      storageConfig: { select: ['id', 'name', 'provider'] },
    },
  });
}

export async function findFileAssetByTenantObjectKey(tenantId: number | string, objectKey: string) {
  if (!tenantId || !toText(objectKey)) return null;

  return strapi.db.query(FILE_ASSET_UID).findOne({
    where: {
      tenant: tenantId,
      relativePath: toText(objectKey),
      status: {
        $ne: 'DELETED',
      },
    },
  });
}

export async function headS3ObjectAtKey(tenant: { id?: number | string | null; code?: string | null; storageDefaultConfigId?: number | string | null }, objectKey: string) {
  const tenantId = normalizeRelationRef(tenant?.id);
  const key = toText(objectKey).replace(/^\/+/, '');
  if (!tenantId || !key) {
    throw new Error('tenant and objectKey are required');
  }

  const storageConfig = await resolveDefaultTenantStorageConfig(tenant);
  if (!storageConfig || toText(storageConfig.provider).toLowerCase() !== 's3') {
    return { status: 'NOT_S3', exists: false };
  }

  const settings = readS3ConfigFromStorage(storageConfig);
  const { client, bucket } = buildS3ClientFromSettings({
    endpoint: settings.endpoint,
    region: settings.region,
    bucket: settings.bucket,
    forcePathStyle: settings.forcePathStyle,
    credentialRef: settings.credentialRef,
  });

  try {
    const result = await sendS3Command({
      operation: 'HEAD',
      queue: 'background',
      tenantCode: toText(tenant?.code) || null,
      sourceModule: 'storage-head',
      run: () => client.send(new HeadObjectCommand({ Bucket: bucket, Key: key })),
    });
    return {
      status: 'SUCCESS',
      exists: true,
      size: Number(result?.ContentLength || 0),
      mimeType: toText(result?.ContentType) || 'application/octet-stream',
      bucket,
      objectKey: key,
      metadata: result?.Metadata || {},
    };
  } catch (error: any) {
    const name = toText(error?.name);
    const status = Number(error?.$metadata?.httpStatusCode || 0);
    if (name === 'NotFound' || status === 404) {
      return {
        status: 'NOT_FOUND',
        exists: false,
        bucket,
        objectKey: key,
      };
    }
    return {
      status: 'ERROR',
      exists: false,
      error: error,
      bucket,
      objectKey: key,
    };
  }
}

export async function registerExistingS3Object(options: {
  tenant: { id?: number | string | null; code?: string | null; storageDefaultConfigId?: number | string | null };
  objectKey: string;
  originalName: string;
  mimeType?: string;
  size?: number;
  moduleKey: string;
  uploadedBy?: unknown;
  isPublic?: boolean;
  metadata?: unknown;
}) {
  const tenantId = normalizeRelationRef(options.tenant?.id);
  const tenantCode = sanitizeSegment(options.tenant?.code, 'tenant');
  const objectKey = toText(options.objectKey).replace(/^\/+/, '');
  if (!tenantId || !objectKey) throw new Error('tenant and objectKey are required');

  const storageConfig = await resolveDefaultTenantStorageConfig(options.tenant);
  const settings = readS3ConfigFromStorage(storageConfig);
  const basePublicUrl = toText(settings.publicBaseUrl).replace(/\/+$/, '');
  const url = basePublicUrl
    ? `${basePublicUrl}/${objectKey}`
    : `s3://${settings.bucket}/${objectKey}`;
  const existing = await findFileAssetByTenantObjectKey(tenantId, objectKey);
  if (existing?.id) return existing;

  const originalName = getOriginalFileName({ originalFilename: options.originalName });
  const fileName = path.posix.basename(objectKey) || originalName;
  const extension = getFileExtension(fileName, toText(options.mimeType));

  return strapi.db.query(FILE_ASSET_UID).create({
    data: {
      tenant: tenantId,
      storageConfig: normalizeRelationRef(storageConfig?.id) || null,
      moduleKey: validateModuleKey(options.moduleKey),
      entityType: null,
      entityId: null,
      originalName,
      fileName,
      extension: extension ? extension.replace(/^\./, '') : null,
      mimeType: toText(options.mimeType) || 'application/octet-stream',
      size: String(Math.max(0, Number(options.size || 0))),
      provider: 's3',
      relativePath: objectKey,
      url,
      uploadedBy: normalizeRelationRef(options.uploadedBy) || null,
      isPublic: options.isPublic !== false,
      status: 'ACTIVE',
      storageSyncStatus: 'SYNCED',
      pendingRelativePath: null,
      storageSyncErrorCode: null,
      storageSyncUpdatedAt: new Date().toISOString(),
      metadata: options.metadata ?? {
        provider: 's3',
        bucket: settings.bucket,
        objectKey,
        tenantCode,
      },
    },
  });
}

export async function uploadBufferAtObjectKey(options: {
  tenant: { id?: number | string | null; code?: string | null; storageDefaultConfigId?: number | string | null };
  objectKey: string;
  buffer: Buffer;
  originalName: string;
  mimeType: string;
  moduleKey: string;
  uploadedBy?: unknown;
  isPublic?: boolean;
  metadata?: unknown;
  forceObjectKey?: boolean;
}) {
  const tenantId = normalizeRelationRef(options.tenant?.id);
  const tenantCode = sanitizeSegment(options.tenant?.code, 'tenant');
  const objectKey = toText(options.objectKey).replace(/^\/+/, '');
  if (!tenantId || !objectKey) throw new Error('tenant and objectKey are required');
  if (!Buffer.isBuffer(options.buffer)) throw new Error('buffer is required');

  const storageConfig = await resolveDefaultTenantStorageConfig(options.tenant);
  assertStorageFileSizeWithinLimit({
    storageConfig,
    fileSizeBytes: options.buffer.length,
  });
  const provider = toText(storageConfig?.provider || resolveStorageProvider()).toLowerCase() || 'local';
  const payload = options.buffer;
  const checksum = crypto.createHash('sha256').update(payload).digest('hex');
  if (!options.forceObjectKey) {
    const existing = await findFileAssetByTenantChecksum(tenantId, checksum);
    if (existing?.id) return existing;
  }

  if (provider === 's3') {
    const settings = readS3ConfigFromStorage(storageConfig);
    const storageMode = resolveStorageMode(storageConfig, 's3');
    const { client, bucket, endpoint, region } = buildS3ClientFromSettings({
      endpoint: settings.endpoint,
      region: settings.region,
      bucket: settings.bucket,
      forcePathStyle: settings.forcePathStyle,
      credentialRef: settings.credentialRef,
    });
    const resourceGroupKey = buildStorageResourceGroupKey({
      endpoint,
      region,
      bucket,
      credentialRef: settings.credentialRef,
    });

    if (storageMode === 'S3_WRITE_BACK') {
      const pending = await writePendingFile({
        tenantCode,
        objectKey,
        checksum,
        buffer: payload,
      });

      const basePublicUrl = toText(settings.publicBaseUrl).replace(/\/+$/, '');
      const url = basePublicUrl
        ? `${basePublicUrl}/${objectKey}`
        : `s3://${bucket}/${objectKey}`;
      const fileName = path.posix.basename(objectKey) || getOriginalFileName({ originalFilename: options.originalName });
      const extension = getFileExtension(fileName, options.mimeType);

      return strapi.db.connection.transaction(async (trx: any) => {
        const created = await strapi.db.query(FILE_ASSET_UID).create({
          data: {
            tenant: tenantId,
            storageConfig: normalizeRelationRef(storageConfig?.id) || null,
            moduleKey: validateModuleKey(options.moduleKey),
            originalName: getOriginalFileName({ originalFilename: options.originalName }),
            fileName,
            extension: extension ? extension.replace(/^\./, '') : null,
            mimeType: options.mimeType,
            size: String(payload.length),
            checksum,
            provider: 's3',
            relativePath: objectKey,
            url,
            uploadedBy: normalizeRelationRef(options.uploadedBy) || null,
            isPublic: options.isPublic !== false,
            status: 'ACTIVE',
            storageSyncStatus: 'PENDING',
            pendingRelativePath: pending.pendingRelativePath,
            storageSyncUpdatedAt: new Date().toISOString(),
            metadata: {
              provider: 's3',
              bucket,
              objectKey,
              endpoint,
              region,
              tenantCode,
              credentialRef: settings.credentialRef,
              forcePathStyle: settings.forcePathStyle,
              storageMode,
              ...normalizePlainObject(options.metadata),
            },
          },
          transacting: trx,
        } as any);

        await enqueueStorageSyncJob({
          trx,
          tenantId: Number(tenantId),
          fileAssetId: Number(created.id),
          storageConfigId: normalizeRelationRef(storageConfig?.id) ? Number(normalizeRelationRef(storageConfig?.id)) : null,
          storageConfigMode: storageMode,
          objectKey,
          pendingRelativePath: pending.pendingRelativePath,
          checksum,
          fileSize: pending.size,
          operation: 'UPLOAD',
          priority: 100,
        });
        return created;
      });
    }

    await sendS3Command({
      operation: 'PUT',
      queue: 'background',
      tenantCode,
      sourceModule: toText(options.moduleKey) || 'storage',
      run: async () => {
        const limitedBody = applyS3UploadBandwidthLimit({
          body: payload,
          resourceGroupKey,
        });
        try {
          return await client.send(new PutObjectCommand({
            Bucket: bucket,
            Key: objectKey,
            Body: limitedBody,
            ContentLength: payload.length,
            ContentType: options.mimeType,
          }));
        } finally {
          disposeS3TransferBody(limitedBody);
        }
      },
    });

    const basePublicUrl = toText(settings.publicBaseUrl).replace(/\/+$/, '');
    const url = basePublicUrl
      ? `${basePublicUrl}/${objectKey}`
      : `s3://${bucket}/${objectKey}`;
    const fileName = path.posix.basename(objectKey) || getOriginalFileName({ originalFilename: options.originalName });
    const extension = getFileExtension(fileName, options.mimeType);

    return strapi.db.query(FILE_ASSET_UID).create({
      data: {
        tenant: tenantId,
        storageConfig: normalizeRelationRef(storageConfig?.id) || null,
        moduleKey: validateModuleKey(options.moduleKey),
        originalName: getOriginalFileName({ originalFilename: options.originalName }),
        fileName,
        extension: extension ? extension.replace(/^\./, '') : null,
        mimeType: options.mimeType,
        size: String(payload.length),
        checksum,
        provider: 's3',
        relativePath: objectKey,
        url,
        uploadedBy: normalizeRelationRef(options.uploadedBy) || null,
        isPublic: options.isPublic !== false,
        status: 'ACTIVE',
        storageSyncStatus: 'SYNCED',
        pendingRelativePath: null,
        storageSyncErrorCode: null,
        storageSyncUpdatedAt: new Date().toISOString(),
        metadata: {
          provider: 's3',
          bucket,
          objectKey,
          endpoint,
          region,
          tenantCode,
          credentialRef: settings.credentialRef,
          forcePathStyle: settings.forcePathStyle,
          storageMode,
          ...normalizePlainObject(options.metadata),
        },
      },
    });
  }

  if (provider !== 'local') {
    throw new Error(`Unsupported storage provider: ${provider}`);
  }

  const relativePath = objectKey || path.posix.join('tenants', tenantCode, 'article-import', path.posix.basename(options.originalName));
  const storageRoot = resolveStorageRoot();
  const absolutePath = path.join(storageRoot, ...relativePath.split('/'));
  await fs.mkdir(path.dirname(absolutePath), { recursive: true });
  await fs.writeFile(absolutePath, payload);

  const fileName = path.posix.basename(relativePath);
  const extension = getFileExtension(fileName, options.mimeType);
  const url = `/storage/${relativePath.replace(/\\/g, '/')}`;

  try {
    return await strapi.db.query(FILE_ASSET_UID).create({
      data: {
        tenant: tenantId,
        storageConfig: normalizeRelationRef(options.tenant?.storageDefaultConfigId) || null,
        moduleKey: validateModuleKey(options.moduleKey),
        originalName: getOriginalFileName({ originalFilename: options.originalName }),
        fileName,
        extension: extension ? extension.replace(/^\./, '') : null,
        mimeType: options.mimeType,
        size: String(payload.length),
        checksum,
        provider: 'local',
        relativePath,
        url,
        uploadedBy: normalizeRelationRef(options.uploadedBy) || null,
        isPublic: options.isPublic !== false,
        status: 'ACTIVE',
        storageSyncStatus: 'SYNCED',
        pendingRelativePath: null,
        storageSyncErrorCode: null,
        storageSyncUpdatedAt: new Date().toISOString(),
        metadata: options.metadata ?? null,
      },
    });
  } catch (error) {
    await removeFileIfExists(absolutePath);
    throw error;
  }
}

export default {
  uploadLocalFile,
  uploadLocalFiles,
  testS3StorageConnection,
  readStorageConfigMaxFileSizeBytes,
  isStorageFileSizeLimitExceededError,
  isStoragePendingAdmissionError,
  findFileAssetByTenantChecksum,
  findFileAssetByTenantObjectKey,
  headS3ObjectAtKey,
  registerExistingS3Object,
  uploadBufferAtObjectKey,
};