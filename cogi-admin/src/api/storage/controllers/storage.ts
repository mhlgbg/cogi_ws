import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import fs from 'node:fs/promises';
import storageService from '../../../services/storage-service';
import { sendStoredFileResponse } from '../../../utils/file-asset-delivery';
import { findEntityByRef, resolveCurrentTenantId } from '../../../utils/tenant-scope';
import { verifyAssessmentRuntimeFileAssetToken } from '../../assessment-runtime/services/assessment-runtime';
import { buildStorageErrorLog, classifyStorageError } from '../../../services/storage-error-taxonomy';

const TENANT_UID = 'api::tenant.tenant';
const TENANT_STORAGE_UID = 'api::tenant-storage.tenant-storage';
const FILE_ASSET_UID = 'api::file-asset.file-asset';
const USER_TENANT_UID = 'api::user-tenant.user-tenant';
const ADMISSION_APPLICATION_UID = 'api::admission-application.admission-application';
const ADMISSION_FILE_ENTITY_TYPE = 'api::admission-application.admission-application';

function toText(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value).trim();
}

function toPositiveInt(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function toBoolean(value: unknown, fallback = true): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (normalized === 'true') return true;
    if (normalized === 'false') return false;
  }

  return fallback;
}

function resolveUploadFile(value: any): any {
  if (Array.isArray(value)) return value[0] || null;
  return value || null;
}

async function cleanupUploadedTempFile(file: any) {
  const filePath = toText(file?.filepath || file?.path || file?.tempFilePath);
  if (!filePath) return;
  try {
    await fs.unlink(filePath);
  } catch {
    // ignore temp cleanup failures
  }
}

function isPrivateAddress(address: string): boolean {
  if (net.isIPv4(address)) {
    const parts = address.split('.').map(Number);
    return parts[0] === 10
      || parts[0] === 127
      || (parts[0] === 169 && parts[1] === 254)
      || (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31)
      || (parts[0] === 192 && parts[1] === 168)
      || parts[0] === 0
      || parts[0] >= 224;
  }
  const lower = address.toLowerCase();
  return lower === '::1' || lower === '::' || lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80') || lower.startsWith('ff');
}

async function assertSafeExternalUrl(rawUrl: string): Promise<URL> {
  let url: URL;
  try {
    url = new URL(String(rawUrl || '').trim());
  } catch {
    throw Object.assign(new Error('URL ảnh không hợp lệ'), { status: 400 });
  }
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw Object.assign(new Error('Chỉ chấp nhận URL HTTP hoặc HTTPS'), { status: 400 });
  }
  const hostname = url.hostname.toLowerCase();
  if (hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local')) {
    throw Object.assign(new Error('URL nguồn bị chặn vì trỏ tới địa chỉ nội bộ'), { status: 400 });
  }
  const dnsRows = await dns.lookup(hostname, { all: true, verbatim: true });
  if (!dnsRows.length || dnsRows.some((row) => isPrivateAddress(row.address))) {
    throw Object.assign(new Error('URL nguồn bị chặn vì trỏ tới mạng nội bộ hoặc metadata endpoint'), { status: 400 });
  }
  return url;
}

function isValidImagePayload(buffer: Buffer, contentType: string): string {
  const normalizedType = toText(contentType).split(';')[0].toLowerCase();
  const png = buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  const jpeg = buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  const gif = buffer.length >= 6 && /^GIF8[7,9]a/.test(buffer.subarray(0, 6).toString('ascii'));
  const webp = buffer.length >= 12 && buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP';
  const bmp = buffer.length >= 2 && buffer.subarray(0, 2).toString('ascii') === 'BM';
  const avif = buffer.length >= 12 && buffer.subarray(4, 12).toString('ascii').includes('ftyp');
  if (png) return 'image/png';
  if (jpeg) return 'image/jpeg';
  if (gif) return 'image/gif';
  if (webp) return 'image/webp';
  if (bmp) return 'image/bmp';
  if (avif) return 'image/avif';
  if (normalizedType === 'image/svg+xml') {
    const text = buffer.subarray(0, Math.min(buffer.length, 4096)).toString('utf8').trimStart().toLowerCase();
    if (text.includes('<svg')) return 'image/svg+xml';
  }
  throw Object.assign(new Error('Nội dung tải về không phải ảnh hợp lệ'), { status: 400 });
}

type AdmissionAccessTokenPayload = {
  tenantId: string;
  tenantCode: string;
  campaignId: number;
  campaignCode: string;
  applicationId: number;
  studentCode: string;
  parentUserId: number;
  email: string;
  parentFullName?: string;
  parentPhone?: string;
  iat: number;
  exp: number;
};

function resolveTokenSecret(): string {
  const explicitSecret = toText(process.env.ADMISSION_V1_TOKEN_SECRET);
  if (explicitSecret) return explicitSecret;

  const appKeys = (strapi as any).config?.get?.('server.app.keys');
  if (Array.isArray(appKeys) && typeof appKeys[0] === 'string' && appKeys[0].trim()) {
    return appKeys[0].trim();
  }

  if (typeof appKeys === 'string' && appKeys.trim()) {
    return appKeys.split(',')[0].trim();
  }

  return 'admission-v1-dev-secret';
}

function fromBase64Url(input: string): string {
  return Buffer.from(input, 'base64url').toString('utf8');
}

function verifyAdmissionAccessToken(token: string): AdmissionAccessTokenPayload {
  const trimmedToken = toText(token);
  if (!trimmedToken || !trimmedToken.includes('.')) {
    throw new Error('token is invalid');
  }

  const [encodedPayload, signature] = trimmedToken.split('.');
  const expectedSignature = crypto.createHmac('sha256', resolveTokenSecret()).update(encodedPayload).digest('base64url');
  if (signature.length !== expectedSignature.length) {
    throw new Error('token is invalid');
  }

  const isValid = crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expectedSignature));
  if (!isValid) {
    throw new Error('token is invalid');
  }

  const parsed = JSON.parse(fromBase64Url(encodedPayload)) as AdmissionAccessTokenPayload;
  if (!parsed?.exp || parsed.exp < Math.floor(Date.now() / 1000)) {
    throw new Error('token has expired');
  }

  return parsed;
}

async function resolveAuthenticatedUserFromJwt(jwtToken: string) {
  const jwtService = strapi.plugin('users-permissions')?.service('jwt');
  if (!jwtService) return null;

  const decoded = await jwtService.verify(jwtToken);
  const userId = toPositiveInt(decoded?.id);
  if (!userId) return null;

  return strapi.db.query('plugin::users-permissions.user').findOne({
    where: { id: userId },
    select: ['id', 'blocked'],
  });
}

async function hasActiveTenantMembership(userId: number, tenantId: number) {
  const membership = await strapi.db.query(USER_TENANT_UID).findOne({
    where: {
      user: userId,
      tenant: tenantId,
      userTenantStatus: 'active',
    },
    select: ['id'],
  });

  return Boolean(membership?.id);
}

async function findFileAssetForDownloadOrThrow(fileAssetRef: unknown) {
  const fileAsset = await findEntityByRef(FILE_ASSET_UID, fileAssetRef, {
    tenant: { select: ['id', 'code'] },
    storageConfig: { select: ['id', 'provider', 'settings', 'publicBaseUrl'] },
  });

  if (!fileAsset?.id || toText(fileAsset?.status).toUpperCase() === 'DELETED') {
    throw new Error('FileAsset not found');
  }

  return fileAsset;
}

function fileAssetMatchesRef(fileAsset: any, ref: unknown) {
  const normalizedRef = toText(ref);
  if (!normalizedRef) return false;
  return normalizedRef === toText(fileAsset?.id) || normalizedRef === toText(fileAsset?.documentId);
}

async function assertAdmissionTokenCanAccessFile(token: string, fileAsset: any) {
  const tokenPayload = verifyAdmissionAccessToken(token);
  const fileTenantId = toPositiveInt(fileAsset?.tenant?.id ?? fileAsset?.tenant);
  const tokenTenantId = toPositiveInt(tokenPayload?.tenantId);
  const tokenApplicationId = toPositiveInt(tokenPayload?.applicationId);
  const fileEntityId = toPositiveInt(fileAsset?.entityId);

  if (!fileTenantId || !tokenTenantId || fileTenantId !== tokenTenantId) {
    throw new Error('Forbidden');
  }

  if (toText(fileAsset?.entityType) !== ADMISSION_FILE_ENTITY_TYPE || !fileEntityId || !tokenApplicationId || fileEntityId !== tokenApplicationId) {
    throw new Error('Forbidden');
  }

  const application = await strapi.db.query(ADMISSION_APPLICATION_UID).findOne({
    where: {
      id: tokenApplicationId,
      tenant: {
        id: {
          $eq: tokenTenantId,
        },
      },
    },
    select: ['id'],
  });

  if (!application?.id) {
    throw new Error('Forbidden');
  }
}

async function assertJwtCanAccessFile(jwtToken: string, fileAsset: any) {
  const user = await resolveAuthenticatedUserFromJwt(jwtToken);
  const userId = toPositiveInt(user?.id);
  const fileTenantId = toPositiveInt(fileAsset?.tenant?.id ?? fileAsset?.tenant);

  if (!userId || user?.blocked || !fileTenantId) {
    throw new Error('Forbidden');
  }

  const hasMembership = await hasActiveTenantMembership(userId, fileTenantId);
  if (!hasMembership) {
    throw new Error('Forbidden');
  }
}

async function findCurrentTenantOrThrow(ctx: any) {
  const tenantId = resolveCurrentTenantId(ctx);
  const tenant = await strapi.db.query(TENANT_UID).findOne({
    where: { id: tenantId },
    select: ['id', 'code', 'storageDefaultConfigId'],
  });

  if (!tenant?.id) {
    throw new Error('Tenant not found');
  }

  return tenant;
}

async function resolveSummaryStorageConfig(tenant: any) {
  const storageDefaultConfigId = toPositiveInt(tenant?.storageDefaultConfigId);
  if (storageDefaultConfigId) {
    const storageConfig = await strapi.db.query(TENANT_STORAGE_UID).findOne({
      where: {
        id: storageDefaultConfigId,
        tenant: {
          id: {
            $eq: tenant.id,
          },
        },
      },
      select: ['id', 'provider', 'quotaGB', 'usedBytes', 'maxFileSizeBytes'],
    });

    if (storageConfig?.id) return storageConfig;
  }

  const storageConfigs = await strapi.db.query(TENANT_STORAGE_UID).findMany({
    where: {
      tenant: {
        id: {
          $eq: tenant.id,
        },
      },
    },
    select: ['id', 'provider', 'quotaGB', 'usedBytes', 'maxFileSizeBytes', 'isDefault', 'isActive'],
  });

  return (storageConfigs || []).sort((left: any, right: any) => {
    if (Boolean(left?.isDefault) !== Boolean(right?.isDefault)) return left?.isDefault ? -1 : 1;
    if (Boolean(left?.isActive) !== Boolean(right?.isActive)) return left?.isActive ? -1 : 1;
    return (Number(left?.id || 0) - Number(right?.id || 0));
  })[0] || null;
}

function parseBigInteger(value: unknown): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) return 0;
  return Math.floor(parsed);
}

function buildFileAssetListWhere(tenantId: number, query: any) {
  const keyword = toText(query?.keyword);
  const moduleKey = toText(query?.moduleKey);
  const status = toText(query?.status).toUpperCase();

  const where: Record<string, unknown> = {
    tenant: {
      id: {
        $eq: tenantId,
      },
    },
  };

  const andConditions: unknown[] = [];
  if (keyword) {
    andConditions.push({
      $or: [
        { originalName: { $containsi: keyword } },
        { fileName: { $containsi: keyword } },
        { relativePath: { $containsi: keyword } },
        { url: { $containsi: keyword } },
      ],
    });
  }

  if (moduleKey) {
    andConditions.push({ moduleKey: { $eq: moduleKey } });
  }

  if (status) {
    andConditions.push({ status: { $eq: status } });
  }

  if (andConditions.length === 0) {
    return where;
  }

  return {
    $and: [where, ...andConditions],
  };
}

async function findTenantFileAssetOrThrow(tenantId: number, fileAssetId: number) {
  const fileAsset = await strapi.db.query(FILE_ASSET_UID).findOne({
    where: {
      id: fileAssetId,
      tenant: {
        id: {
          $eq: tenantId,
        },
      },
    },
  });

  if (!fileAsset?.id) {
    throw new Error('FileAsset not found');
  }

  return fileAsset;
}

export default {
  async downloadFileAsset(ctx: any) {
    const fileAssetRef = toText(ctx.params?.id);
    if (!fileAssetRef) {
      return ctx.badRequest('Invalid file id');
    }

    try {
      const fileAsset = await findFileAssetForDownloadOrThrow(fileAssetRef);
      if (fileAsset.isPublic === true) {
        await sendStoredFileResponse(ctx, fileAsset);
        return;
      }

      const jwtToken = toText(ctx.request?.query?.jwt);
      const admissionToken = toText(ctx.request?.query?.token);
      const runtimeMediaToken = toText(ctx.request?.query?.mediaToken);

      if (runtimeMediaToken) {
        const tokenPayload = verifyAssessmentRuntimeFileAssetToken(runtimeMediaToken);
        const fileTenantId = toPositiveInt(fileAsset?.tenant?.id ?? fileAsset?.tenant);
        if (!fileTenantId || String(fileTenantId) !== String(tokenPayload?.tenantId || '')) {
          return ctx.forbidden('Forbidden');
        }
        if (!fileAssetMatchesRef(fileAsset, tokenPayload?.fileAssetRef)) {
          return ctx.forbidden('Forbidden');
        }
        await sendStoredFileResponse(ctx, fileAsset);
        return;
      }

      if (jwtToken) {
        await assertJwtCanAccessFile(jwtToken, fileAsset);
        await sendStoredFileResponse(ctx, fileAsset);
        return;
      }

      if (admissionToken) {
        await assertAdmissionTokenCanAccessFile(admissionToken, fileAsset);
        await sendStoredFileResponse(ctx, fileAsset);
        return;
      }

      return ctx.forbidden('Private file requires authenticated download');
    } catch (error: any) {
      if (error?.message === 'FileAsset not found' || error?.message === 'File not found') {
        return ctx.notFound('File not found');
      }
      if (error?.message === 'token is invalid') {
        return ctx.badRequest('token is invalid');
      }
      if (error?.message === 'token has expired') {
        return ctx.unauthorized('token has expired');
      }
      if (error?.message === 'Invalid assessment runtime file asset token') {
        return ctx.badRequest('Invalid assessment runtime file asset token');
      }
      if (error?.message === 'Assessment runtime file asset token expired') {
        return ctx.unauthorized('Assessment runtime file asset token expired');
      }
      if (error?.message === 'Assessment runtime file asset token does not match attempt') {
        return ctx.forbidden('Forbidden');
      }

      if (error?.message === 'Forbidden') {
        return ctx.forbidden('Forbidden');
      }

      strapi.log.error('[storage.downloadFileAsset] unexpected error', buildStorageErrorLog({
        operation: 'GET',
        tenantCode: fileAssetRef,
        fileAssetId: fileAssetRef,
        sourceModule: 'storage.download',
        requestOrigin: toText(ctx.request?.headers?.origin || ''),
        correlationId: toText(ctx.request?.headers?.['x-request-id'] || ''),
        error,
      }) as any);

      const category = classifyStorageError(error);
      if (category === 'THROTTLING' || category === 'PROVIDER_UNAVAILABLE') {
        ctx.status = 503;
        ctx.body = {
          error: {
            message: 'Storage service is temporarily unavailable',
            code: 'STORAGE_TEMPORARILY_UNAVAILABLE',
          },
        };
        return;
      }

      return ctx.internalServerError('Failed to download file');
    }
  },

  async getTenantStorageSummary(ctx: any) {
    try {
      const tenant = await findCurrentTenantOrThrow(ctx);
      const storageConfig = await resolveSummaryStorageConfig(tenant);
      const rows = await strapi.db.query(FILE_ASSET_UID).findMany({
        where: {
          tenant: {
            id: {
              $eq: tenant.id,
            },
          },
        },
        select: ['size', 'status'],
      });

      const fileCount = rows.length;
      const activeFileCount = rows.filter((item: any) => toText(item?.status).toUpperCase() === 'ACTIVE').length;
      const deletedFileCount = rows.filter((item: any) => toText(item?.status).toUpperCase() === 'DELETED').length;
      const usedBytes = rows.reduce((sum: number, item: any) => sum + parseBigInteger(item?.size), 0);
      const quotaGB = Number(storageConfig?.quotaGB ?? 5) || 5;
      const usedGB = Number((usedBytes / (1024 ** 3)).toFixed(3));
      const quotaBytes = quotaGB > 0 ? quotaGB * (1024 ** 3) : 0;
      const percentUsed = quotaBytes > 0 ? Number(((usedBytes / quotaBytes) * 100).toFixed(2)) : 0;

      ctx.body = {
        ok: true,
        data: {
          provider: toText(storageConfig?.provider) || 'local',
          quotaGB,
          usedBytes,
          maxFileSizeBytes: Number(storageConfig?.maxFileSizeBytes || storageConfig?.max_file_size_bytes || 0) || null,
          usedGB,
          percentUsed,
          fileCount,
          activeFileCount,
          deletedFileCount,
        },
      };
    } catch (error: any) {
      if (error?.message === 'Tenant not found') {
        return ctx.notFound('Tenant not found');
      }

      strapi.log.error('[storage.getTenantStorageSummary] unexpected error', error);
      return ctx.internalServerError('Failed to load tenant storage summary');
    }
  },

  async listTenantStorageFiles(ctx: any) {
    try {
      const tenant = await findCurrentTenantOrThrow(ctx);
      const page = Math.max(1, toPositiveInt(ctx.request?.query?.page) || 1);
      const pageSize = Math.max(1, Math.min(100, toPositiveInt(ctx.request?.query?.pageSize) || 10));
      const where = buildFileAssetListWhere(tenant.id, ctx.request?.query || {});

      const [total, rows] = await Promise.all([
        strapi.db.query(FILE_ASSET_UID).count({ where }),
        strapi.db.query(FILE_ASSET_UID).findMany({
          where,
          select: ['id', 'code', 'moduleKey', 'entityType', 'entityId', 'originalName', 'fileName', 'extension', 'mimeType', 'size', 'provider', 'relativePath', 'url', 'downloadCount', 'lastAccessAt', 'status', 'isPublic', 'isDeleted', 'storageSyncStatus', 'storageSyncErrorCode', 'storageSyncUpdatedAt', 'pendingRelativePath', 'storageObjectVersion', 'createdAt', 'updatedAt'],
          populate: {
            uploadedBy: {
              select: ['id', 'username', 'email'],
            },
          },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          offset: (page - 1) * pageSize,
          limit: pageSize,
        }),
      ]);

      ctx.body = {
        ok: true,
        data: rows || [],
        pagination: {
          page,
          pageSize,
          pageCount: total > 0 ? Math.ceil(total / pageSize) : 1,
          total,
        },
      };
    } catch (error: any) {
      if (error?.message === 'Tenant not found') {
        return ctx.notFound('Tenant not found');
      }

      strapi.log.error('[storage.listTenantStorageFiles] unexpected error', error);
      return ctx.internalServerError('Failed to load tenant storage files');
    }
  },

  async uploadTenantStorageFile(ctx: any) {
    try {
      const tenant = await findCurrentTenantOrThrow(ctx);
      const file = resolveUploadFile(ctx.request?.files?.file);
      if (!file) {
        return ctx.badRequest('file is required');
      }

      const moduleKey = ctx.request?.body?.moduleKey;
      if (!toText(moduleKey)) {
        return ctx.badRequest('moduleKey is required');
      }

      const fileAsset = await storageService.uploadLocalFile({
        tenant,
        file,
        moduleKey,
        entityType: ctx.request?.body?.entityType,
        entityId: ctx.request?.body?.entityId,
        uploadedBy: ctx.state?.user?.id || null,
        isPublic: toBoolean(ctx.request?.body?.isPublic, true),
        metadata: null,
      });

      ctx.body = {
        ok: true,
        data: {
          ...fileAsset,
          storageAccepted: true,
          storageSynced: toText(fileAsset?.storageSyncStatus).toUpperCase() === 'SYNCED',
        },
      };
    } catch (error: any) {
      if (storageService.isStorageFileSizeLimitExceededError(error)) {
        await cleanupUploadedTempFile(ctx.request?.files?.file);
        ctx.status = 413;
        ctx.body = {
          error: {
            code: 'STORAGE_FILE_SIZE_LIMIT_EXCEEDED',
            message: String(error?.message || 'Kích thước tệp vượt quá giới hạn của storage'),
            details: {
              maxFileSizeBytes: Number(error?.maxFileSizeBytes || 0) || null,
              fileSizeBytes: Number(error?.fileSizeBytes || 0) || null,
            },
          },
        };
        return;
      }
      if (storageService.isStoragePendingAdmissionError(error)) {
        await cleanupUploadedTempFile(ctx.request?.files?.file);
        const code = String(error?.code || 'STORAGE_PENDING_ADMISSION_REJECTED').trim().toUpperCase();
        const details = error?.details && typeof error.details === 'object' ? error.details : null;
        ctx.status = 507;
        ctx.body = {
          error: {
            code,
            message: code === 'STORAGE_PENDING_MIN_FREE_BYTES'
              ? 'Không đủ dung lượng trống an toàn để nhận tệp mới vào Pending Storage'
              : code === 'STORAGE_PENDING_QUOTA_EXCEEDED'
                ? 'Dung lượng Pending Storage đã đạt ngưỡng cho phép'
                : 'Pending Storage tạm thời không thể nhận thêm dữ liệu',
            details,
          },
        };
        return;
      }

      const message = String(error?.message || '');

      if (
        message === 'Tenant not found'
        || message === 'file is required'
        || message === 'moduleKey is required'
        || message === 'moduleKey must not contain path traversal'
        || message === 'tenant.id is required'
        || message === 'tenant.code is required'
        || message === 'Uploaded file source path is missing'
        || message === 'file size must be non-negative'
        || message.includes('Only local storage provider is supported right now')
      ) {
        return ctx.badRequest(message);
      }

      strapi.log.error('[storage.uploadTenantStorageFile] unexpected error', error);
      return ctx.internalServerError('Failed to upload tenant storage file');
    }
  },

  async importTenantImageUrl(ctx: any) {
    try {
      const tenant = await findCurrentTenantOrThrow(ctx);
      const rawUrl = toText(ctx.request?.body?.url);
      const mode = toText(ctx.request?.body?.mode).toLowerCase() === 'direct' ? 'direct' : 'upload';
      if (mode === 'direct') {
        let directUrl: URL;
        try {
          directUrl = new URL(rawUrl);
        } catch {
          throw Object.assign(new Error('URL ảnh trực tiếp không hợp lệ'), { status: 400 });
        }
        if (!['http:', 'https:'].includes(directUrl.protocol)) {
          throw Object.assign(new Error('Chỉ chấp nhận URL HTTP hoặc HTTPS'), { status: 400 });
        }
        ctx.body = {
          ok: true,
          data: {
            kind: 'external',
            url: directUrl.toString(),
          },
        };
        return;
      }
      const safeUrl = await assertSafeExternalUrl(rawUrl);

      let current = safeUrl;
      let response: globalThis.Response | null = null;
      for (let redirectCount = 0; redirectCount <= 5; redirectCount += 1) {
        await assertSafeExternalUrl(current.toString());
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 15000);
        try {
          response = await fetch(current.toString(), {
            redirect: 'manual',
            signal: controller.signal,
            headers: {
              'User-Agent': 'COGI TenantImagePicker/1.0',
              Accept: 'image/*',
            },
          });
        } finally {
          clearTimeout(timeout);
        }
        if ([301, 302, 303, 307, 308].includes(response.status)) {
          if (redirectCount === 5) throw Object.assign(new Error('Quá nhiều redirect khi tải ảnh'), { status: 400 });
          const location = response.headers.get('location');
          if (!location) throw Object.assign(new Error('Redirect tải ảnh không có Location'), { status: 400 });
          current = new URL(location, current);
          continue;
        }
        break;
      }
      if (!response || !response.ok) {
        throw Object.assign(new Error(`Nguồn ảnh trả về lỗi ${response?.status || 502}`), { status: 502 });
      }

      const contentType = response.headers.get('content-type') || '';
      const arrayBuffer = await response.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);
      if (buffer.length === 0) throw Object.assign(new Error('Nguồn ảnh không có dữ liệu'), { status: 400 });
      if (buffer.length > 10 * 1024 * 1024) throw Object.assign(new Error('Dung lượng ảnh tối đa là 10 MB'), { status: 400 });
      const mimeType = isValidImagePayload(buffer, contentType);
      const checksum = crypto.createHash('sha256').update(buffer).digest('hex');
      const existing = await storageService.findFileAssetByTenantChecksum(tenant.id, checksum);
      const fileAsset = existing?.id
        ? existing
        : await storageService.uploadBufferAtObjectKey({
          tenant,
          objectKey: `tenants/${String(tenant.code || 'tenant').replace(/[^a-z0-9_-]/gi, '-')}/article-images/${checksum}.${mimeType === 'image/jpeg' ? 'jpg' : mimeType.split('/')[1].replace(/[^a-z0-9]/gi, '')}`,
          buffer,
          originalName: decodeURIComponent(current.pathname.split('/').pop() || `image.${mimeType === 'image/jpeg' ? 'jpg' : mimeType.split('/')[1]}`),
          mimeType,
          moduleKey: 'article',
          uploadedBy: ctx.state?.user?.id || null,
          isPublic: true,
          metadata: { provider: 'cogi', checksum, sourceType: 'remote-url', sourceUrl: safeUrl.toString() },
        });

      ctx.body = {
        ok: true,
        data: {
          kind: 'file-asset',
          fileAssetId: Number(fileAsset.id),
          fileAssetRef: `fa:${Number(fileAsset.id)}`,
          url: fileAsset.url,
          name: fileAsset.originalName || fileAsset.fileName,
          mimeType: fileAsset.mimeType,
          size: Number(fileAsset.size || buffer.length),
          storageAccepted: true,
          storageSynced: toText(fileAsset?.storageSyncStatus).toUpperCase() === 'SYNCED',
          storageSyncStatus: toText(fileAsset?.storageSyncStatus || 'SYNCED') || 'SYNCED',
        },
      };
    } catch (error: any) {
      const status = Number(error?.status || 400);
      const message = String(error?.message || 'Không thể tải ảnh từ URL');
      if (status === 502) return ctx.badRequest(message);
      strapi.log.warn(`[storage.importTenantImageUrl] ${message}`);
      return ctx.badRequest(message);
    }
  },

  async deleteTenantStorageFile(ctx: any) {
    const fileAssetId = toPositiveInt(ctx.params?.id);
    if (!fileAssetId) {
      return ctx.badRequest('Invalid file id');
    }

    try {
      const tenant = await findCurrentTenantOrThrow(ctx);
      const fileAsset = await findTenantFileAssetOrThrow(tenant.id, fileAssetId);
      const updated = await strapi.db.query(FILE_ASSET_UID).update({
        where: { id: fileAsset.id },
        data: {
          status: 'DELETED',
          isDeleted: true,
        },
      });

      ctx.body = {
        ok: true,
        data: updated,
      };
    } catch (error: any) {
      if (error?.message === 'Tenant not found') {
        return ctx.notFound('Tenant not found');
      }
      if (error?.message === 'FileAsset not found') {
        return ctx.notFound('FileAsset not found');
      }

      strapi.log.error('[storage.deleteTenantStorageFile] unexpected error', error);
      return ctx.internalServerError('Failed to delete tenant storage file');
    }
  },

  async restoreTenantStorageFile(ctx: any) {
    const fileAssetId = toPositiveInt(ctx.params?.id);
    if (!fileAssetId) {
      return ctx.badRequest('Invalid file id');
    }

    try {
      const tenant = await findCurrentTenantOrThrow(ctx);
      const fileAsset = await findTenantFileAssetOrThrow(tenant.id, fileAssetId);
      const updated = await strapi.db.query(FILE_ASSET_UID).update({
        where: { id: fileAsset.id },
        data: {
          status: 'ACTIVE',
          isDeleted: false,
        },
      });

      ctx.body = {
        ok: true,
        data: updated,
      };
    } catch (error: any) {
      if (error?.message === 'Tenant not found') {
        return ctx.notFound('Tenant not found');
      }
      if (error?.message === 'FileAsset not found') {
        return ctx.notFound('FileAsset not found');
      }

      strapi.log.error('[storage.restoreTenantStorageFile] unexpected error', error);
      return ctx.internalServerError('Failed to restore tenant storage file');
    }
  },

  async uploadTest(ctx: any) {
    try {
      const tenant = await findCurrentTenantOrThrow(ctx);

      const file = resolveUploadFile(ctx.request?.files?.file);
      if (!file) {
        return ctx.badRequest('file is required');
      }

      const fileAsset = await storageService.uploadLocalFile({
        tenant,
        file,
        moduleKey: ctx.request?.body?.moduleKey,
        entityType: ctx.request?.body?.entityType,
        entityId: ctx.request?.body?.entityId,
        uploadedBy: ctx.state?.user?.id || null,
        isPublic: true,
        metadata: null,
      });

      ctx.body = {
        ok: true,
        data: {
          ...fileAsset,
          storageAccepted: true,
          storageSynced: toText(fileAsset?.storageSyncStatus).toUpperCase() === 'SYNCED',
        },
      };
    } catch (error: any) {
      if (storageService.isStorageFileSizeLimitExceededError(error)) {
        await cleanupUploadedTempFile(ctx.request?.files?.file);
        ctx.status = 413;
        ctx.body = {
          error: {
            code: 'STORAGE_FILE_SIZE_LIMIT_EXCEEDED',
            message: String(error?.message || 'Kích thước tệp vượt quá giới hạn của storage'),
            details: {
              maxFileSizeBytes: Number(error?.maxFileSizeBytes || 0) || null,
              fileSizeBytes: Number(error?.fileSizeBytes || 0) || null,
            },
          },
        };
        return;
      }
      if (storageService.isStoragePendingAdmissionError(error)) {
        await cleanupUploadedTempFile(ctx.request?.files?.file);
        const code = String(error?.code || 'STORAGE_PENDING_ADMISSION_REJECTED').trim().toUpperCase();
        const details = error?.details && typeof error.details === 'object' ? error.details : null;
        ctx.status = 507;
        ctx.body = {
          error: {
            code,
            message: code === 'STORAGE_PENDING_MIN_FREE_BYTES'
              ? 'Không đủ dung lượng trống an toàn để nhận tệp mới vào Pending Storage'
              : code === 'STORAGE_PENDING_QUOTA_EXCEEDED'
                ? 'Dung lượng Pending Storage đã đạt ngưỡng cho phép'
                : 'Pending Storage tạm thời không thể nhận thêm dữ liệu',
            details,
          },
        };
        return;
      }

      const message = String(error?.message || '');

      if (
        message === 'Tenant not found'
        || message === 'file is required'
        || message === 'moduleKey is required'
        || message === 'moduleKey must not contain path traversal'
        || message === 'tenant.id is required'
        || message === 'tenant.code is required'
        || message === 'Uploaded file source path is missing'
        || message === 'file size must be non-negative'
        || message.includes('Only local storage provider is supported right now')
      ) {
        return ctx.badRequest(message);
      }

      strapi.log.error('[storage.uploadTest] unexpected error', error);
      return ctx.internalServerError('Failed to upload storage test file');
    }
  },
};