import { parseOptionalPositiveInt, toText } from './tenant-scope';
import crypto from 'node:crypto';

const FILE_ASSET_UID = 'api::file-asset.file-asset';
const UPLOAD_FILE_UID = 'plugin::upload.file';

function toPositiveInt(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function sanitizeHashSegment(value: unknown, fallback: string): string {
  const normalized = toText(value)
    .replace(/\.[^.]+$/, '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
  return normalized || fallback;
}

function normalizeExtension(fileAsset: any): string {
  const extension = toText(fileAsset?.extension || '').toLowerCase();
  if (!extension) return '';
  return extension.startsWith('.') ? extension : `.${extension}`;
}

function buildBridgeHash(fileAsset: any): string {
  const fallback = `file-asset-${Number(fileAsset?.id || 0) || 'unknown'}`;
  const baseHash = sanitizeHashSegment(fileAsset?.fileName || fileAsset?.originalName || fallback, fallback);
  return `${baseHash}-file-asset-${Number(fileAsset?.id || 0) || fallback}`;
}

function parseFileAssetRef(value: unknown): number | null {
  if (typeof value === 'string') {
    const raw = value.trim();
    const prefixed = raw.match(/^fa:(\d+)$/i);
    if (prefixed) return Number(prefixed[1]);
    return null;
  }

  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const relation = value as Record<string, unknown>;
    const fileAssetId = toPositiveInt(relation.fileAssetId);
    if (fileAssetId) return fileAssetId;

    const prefixed = toText(relation.fileAssetRef).match(/^fa:(\d+)$/i);
    if (prefixed) return Number(prefixed[1]);
  }

  return null;
}

async function findTenantFileAssetOrThrow(fileAssetId: number, tenantId: number | string) {
  const fileAsset = await strapi.db.query(FILE_ASSET_UID).findOne({
    where: {
      id: fileAssetId,
      tenant: {
        id: {
          $eq: tenantId,
        },
      },
      status: {
        $ne: 'DELETED',
      },
    },
    select: ['id', 'originalName', 'fileName', 'extension', 'mimeType', 'size', 'provider', 'url', 'relativePath'],
  });

  if (!fileAsset?.id) {
    throw new Error('Article media FileAsset is invalid for current tenant');
  }

  return fileAsset;
}

async function findExistingUploadBridgeByHash(hash: string, provider: string, url: string) {
  if (!hash) return null;

  const existing = await strapi.db.query(UPLOAD_FILE_UID).findOne({
    where: {
      hash: {
        $eq: hash,
      },
      provider: {
        $eq: provider,
      },
      url: {
        $eq: url,
      },
    },
    select: ['id'],
  });

  return existing?.id ? existing : null;
}

export async function bridgeTenantFileAssetToUploadFile(fileAssetRef: unknown, tenantId: number | string): Promise<number | null> {
  const fileAssetId = parseFileAssetRef(fileAssetRef);
  if (!fileAssetId) return null;

  const fileAsset = await findTenantFileAssetOrThrow(fileAssetId, tenantId);
  const provider = toText(fileAsset.provider) || 'local';
  const url = toText(fileAsset.url);
  if (!url) {
    throw new Error('Article media FileAsset is missing URL');
  }

  const ext = normalizeExtension(fileAsset);
  const hash = buildBridgeHash(fileAsset);
  const existingUploadFile = await findExistingUploadBridgeByHash(hash, provider, url);
  if (existingUploadFile?.id) {
    return Number(existingUploadFile.id);
  }

  const fileName = toText(fileAsset.originalName) || toText(fileAsset.fileName) || `article-media-${fileAsset.id}${ext}`;
  const mime = toText(fileAsset.mimeType) || 'application/octet-stream';
  const uploaded = await strapi.db.query(UPLOAD_FILE_UID).create({
    data: {
      name: fileName,
      alternativeText: null,
      caption: null,
      ext,
      folderPath: '/',
      formats: null,
      hash,
      height: null,
      mime,
      previewUrl: null,
      provider,
      provider_metadata: {
        bridgedFromFileAssetId: Number(fileAsset.id),
        relativePath: toText(fileAsset.relativePath) || null,
      },
      size: Math.max(0.001, Number((Number(fileAsset.size || 0) / 1024).toFixed(3))),
      url,
      width: null,
    },
  });

  const uploadId = parseOptionalPositiveInt(uploaded?.id);
  if (!uploadId) {
    throw new Error('Failed to bridge FileAsset to media relation');
  }

  return uploadId;
}

export async function bridgeExternalImageUrlToUploadFile(externalRef: unknown, tenantId: number | string): Promise<number | null> {
  if (!externalRef || typeof externalRef !== 'object' || Array.isArray(externalRef)) return null;
  const source = externalRef as Record<string, unknown>;
  const kind = toText(source.kind).toLowerCase();
  const url = toText(source.url);
  if (kind !== 'external' || !/^https?:\/\//i.test(url)) return null;

  const hash = `external-${crypto.createHash('sha256').update(`${tenantId}:${url}`).digest('hex')}`;
  const existingRows = await strapi.db.query(UPLOAD_FILE_UID).findMany({
    where: {
      hash: { $eq: hash },
      provider: { $eq: 'external-url' },
      url: { $eq: url },
    },
    select: ['id', 'provider_metadata'],
  });
  const existing = (existingRows || []).find((item: any) => {
    const metadata = item?.provider_metadata;
    return metadata && typeof metadata === 'object' && Number(metadata.tenantId) === Number(tenantId);
  });
  if (existing?.id) return Number(existing.id);

  const uploaded = await strapi.db.query(UPLOAD_FILE_UID).create({
    data: {
      name: url.split('/').pop()?.split('?')[0] || 'external-image',
      alternativeText: null,
      caption: null,
      ext: null,
      folderPath: '/external',
      formats: null,
      hash,
      height: null,
      mime: 'image/unknown',
      previewUrl: null,
      provider: 'external-url',
      provider_metadata: {
        tenantId: Number(tenantId),
        externalUrl: url,
        externalDirect: true,
      },
      size: 0,
      url,
      width: null,
    },
  });
  return parseOptionalPositiveInt(uploaded?.id);
}
