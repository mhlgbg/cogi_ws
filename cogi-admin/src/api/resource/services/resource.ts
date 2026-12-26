import { mergeTenantWhere, parseOptionalPositiveInt, toText } from '../../../utils/tenant-scope';

const sanitizeHtml = require('sanitize-html');

const RESOURCE_UID = 'api::resource.resource';
const RESOURCE_CATEGORY_UID = 'api::resource-category.resource-category';
const FILE_ASSET_UID = 'api::file-asset.file-asset';

export class ResourceError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function toPositiveInt(value: unknown, fallback: number): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) return fallback;
  return parsed;
}

function slugify(value: unknown): string {
  return toText(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, (char) => (char === 'Đ' ? 'D' : 'd'))
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-')
    .slice(0, 160);
}

function isValidHttpUrl(value: unknown): boolean {
  const normalized = toText(value);
  if (!normalized) return true;
  try {
    const url = new URL(normalized);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

function parseDate(value: unknown): string | null {
  const normalized = toText(value);
  if (!normalized) return null;
  const parsed = new Date(normalized);
  if (Number.isNaN(parsed.getTime())) throw new ResourceError(400, 'Invalid date value');
  return parsed.toISOString();
}

function parseIssuedDate(value: unknown): string | null {
  const normalized = toText(value);
  if (!normalized) return null;
  const parsed = new Date(normalized);
  if (Number.isNaN(parsed.getTime())) throw new ResourceError(400, 'Invalid issuedDate');
  return parsed.toISOString().slice(0, 10);
}

function extractPayload(input: any): Record<string, unknown> {
  if (input?.data && typeof input.data === 'object' && !Array.isArray(input.data)) {
    return input.data as Record<string, unknown>;
  }
  if (input && typeof input === 'object' && !Array.isArray(input)) {
    return input as Record<string, unknown>;
  }
  return {};
}

function sanitizeResourceDescription(value: unknown): string | null {
  const source = toText(value);
  if (!source) return null;
  return sanitizeHtml(source, {
    allowedTags: [
      'p', 'br', 'strong', 'b', 'em', 'i', 'u', 's', 'sup', 'sub',
      'h2', 'h3', 'h4', 'ul', 'ol', 'li', 'div', 'span', 'blockquote',
      'a', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td',
    ],
    allowedAttributes: {
      '*': ['class', 'style'],
      a: ['href', 'target', 'rel', 'title'],
      th: ['colspan', 'rowspan'],
      td: ['colspan', 'rowspan'],
    },
    allowedSchemes: ['http', 'https', 'mailto', 'tel'],
    allowedSchemesAppliedToAttributes: ['href'],
  }).trim() || null;
}

function extractRelationId(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number' || typeof value === 'string') {
    return parseOptionalPositiveInt(value);
  }
  if (typeof value !== 'object') return null;
  const maybeObject = value as any;
  return parseOptionalPositiveInt(
    maybeObject?.id
    ?? maybeObject?.connect?.[0]?.id
    ?? maybeObject?.connect?.id
    ?? maybeObject?.set?.[0]?.id
    ?? maybeObject?.set?.id
    ?? null,
  );
}

function extractRelationIds(value: unknown): number[] {
  if (Array.isArray(value)) {
    return Array.from(new Set(value.map((item) => extractRelationId(item)).filter((id): id is number => Boolean(id))));
  }

  if (value && typeof value === 'object') {
    const relation = value as any;
    if (Array.isArray(relation.connect)) {
      return Array.from(new Set(relation.connect.map((item: any) => extractRelationId(item)).filter((id: number | null): id is number => Boolean(id))));
    }
    if (Array.isArray(relation.set)) {
      return Array.from(new Set(relation.set.map((item: any) => extractRelationId(item)).filter((id: number | null): id is number => Boolean(id))));
    }
  }

  const single = extractRelationId(value);
  return single ? [single] : [];
}

function normalizeResourceRecord(row: any) {
  return {
    id: row.id,
    documentId: row.documentId || null,
    title: row.title || '',
    code: row.code || '',
    slug: row.slug || '',
    description: row.description || '',
    category: row.category
      ? {
          id: row.category.id,
          name: row.category.name || '',
          code: row.category.code || '',
          slug: row.category.slug || '',
        }
      : null,
    files: Array.isArray(row.files)
      ? row.files.map((file: any) => ({
          id: file.id,
          fileName: file.fileName || '',
          originalName: file.originalName || '',
          mimeType: file.mimeType || '',
          url: file.url || '',
          size: file.size || '0',
        }))
      : [],
    documentNumber: row.documentNumber || '',
    issuingAuthority: row.issuingAuthority || '',
    issuedDate: row.issuedDate || null,
    publicAt: row.publicAt || null,
    sourceUrl: row.sourceUrl || '',
    externalUrl: row.externalUrl || '',
    sortOrder: Number(row.sortOrder || 0),
    publishedAt: row.publishedAt || null,
    createdAt: row.createdAt || null,
    updatedAt: row.updatedAt || null,
  };
}

async function findResourceById(id: unknown, tenantId: number | string) {
  const numericId = parseOptionalPositiveInt(id);
  if (!numericId) return null;
  return strapi.db.query(RESOURCE_UID).findOne({
    where: mergeTenantWhere({ id: { $eq: numericId } }, tenantId),
    populate: {
      tenant: { select: ['id'] },
      category: { select: ['id', 'name', 'code', 'slug'] },
      files: { select: ['id', 'fileName', 'originalName', 'mimeType', 'url', 'size'] },
    },
  });
}

async function assertCategoryTenant(categoryId: number | null, tenantId: number | string) {
  if (!categoryId) return;
  const category = await strapi.db.query(RESOURCE_CATEGORY_UID).findOne({
    where: mergeTenantWhere({ id: { $eq: categoryId } }, tenantId),
    select: ['id'],
  });
  if (!category?.id) throw new ResourceError(400, 'Category is invalid for this tenant');
}

async function assertFilesTenant(fileIds: number[], tenantId: number | string) {
  if (fileIds.length === 0) return;
  const rows = await strapi.db.query(FILE_ASSET_UID).findMany({
    where: {
      $and: [
        {
          id: { $in: fileIds },
        },
        {
          tenant: {
            id: {
              $eq: tenantId,
            },
          },
        },
        {
          status: {
            $ne: 'DELETED',
          },
        },
      ],
    },
    select: ['id'],
  });
  const found = new Set((rows || []).map((row: any) => Number(row.id)));
  if (fileIds.some((id) => !found.has(id))) {
    throw new ResourceError(400, 'One or more files are invalid for this tenant');
  }
}

async function assertUniqueResourceKeys(input: { tenantId: number | string; code: string; slug: string; existingId?: number }) {
  if (!input.code && !input.slug) return;
  const rows = await strapi.db.query(RESOURCE_UID).findMany({
    where: mergeTenantWhere({
      $or: [
        ...(input.code ? [{ code: input.code }] : []),
        ...(input.slug ? [{ slug: input.slug }] : []),
      ],
    }, input.tenantId),
    select: ['id', 'code', 'slug'],
  });

  const duplicate = (rows || []).find((row: any) => Number(row?.id || 0) !== Number(input.existingId || 0));
  if (duplicate?.code === input.code && input.code) throw new ResourceError(409, 'Resource code already exists in this tenant');
  if (duplicate?.slug === input.slug && input.slug) throw new ResourceError(409, 'Resource slug already exists in this tenant');
}

function toMutationData(payload: Record<string, unknown>, fallback?: any) {
  const title = toText(Object.prototype.hasOwnProperty.call(payload, 'title') ? payload.title : fallback?.title);
  if (!title) throw new ResourceError(400, 'title is required');

  const code = toText(Object.prototype.hasOwnProperty.call(payload, 'code') ? payload.code : fallback?.code) || slugify(title);
  const slug = toText(Object.prototype.hasOwnProperty.call(payload, 'slug') ? payload.slug : fallback?.slug) || slugify(title);
  const sourceUrl = toText(Object.prototype.hasOwnProperty.call(payload, 'sourceUrl') ? payload.sourceUrl : fallback?.sourceUrl);
  const externalUrl = toText(Object.prototype.hasOwnProperty.call(payload, 'externalUrl') ? payload.externalUrl : fallback?.externalUrl);
  if (!isValidHttpUrl(sourceUrl)) throw new ResourceError(400, 'sourceUrl must be http/https URL');
  if (!isValidHttpUrl(externalUrl)) throw new ResourceError(400, 'externalUrl must be http/https URL');

  return {
    title,
    code,
    slug,
    description: sanitizeResourceDescription(Object.prototype.hasOwnProperty.call(payload, 'description') ? payload.description : fallback?.description),
    categoryId: Object.prototype.hasOwnProperty.call(payload, 'category')
      ? extractRelationId(payload.category)
      : extractRelationId(fallback?.category),
    fileIds: Object.prototype.hasOwnProperty.call(payload, 'files')
      ? extractRelationIds(payload.files)
      : extractRelationIds(fallback?.files || []),
    documentNumber: toText(Object.prototype.hasOwnProperty.call(payload, 'documentNumber') ? payload.documentNumber : fallback?.documentNumber) || null,
    issuingAuthority: toText(Object.prototype.hasOwnProperty.call(payload, 'issuingAuthority') ? payload.issuingAuthority : fallback?.issuingAuthority) || null,
    issuedDate: parseIssuedDate(Object.prototype.hasOwnProperty.call(payload, 'issuedDate') ? payload.issuedDate : fallback?.issuedDate),
    publicAt: parseDate(Object.prototype.hasOwnProperty.call(payload, 'publicAt') ? payload.publicAt : fallback?.publicAt),
    sourceUrl: sourceUrl || null,
    externalUrl: externalUrl || null,
    sortOrder: Number(Object.prototype.hasOwnProperty.call(payload, 'sortOrder') ? payload.sortOrder : fallback?.sortOrder) || 0,
  };
}

export async function listResources(query: any, tenantId: number | string) {
  const page = toPositiveInt(query?.pagination?.page ?? query?.page, 1);
  const pageSize = Math.min(100, toPositiveInt(query?.pagination?.pageSize ?? query?.pageSize, 20));
  const q = toText(query?.q).toLowerCase();
  const categoryId = parseOptionalPositiveInt(query?.categoryId);
  const includeDescendants = toText(query?.includeDescendants).toLowerCase() === 'true';
  const status = toText(query?.status || 'all').toLowerCase();
  const offset = (page - 1) * pageSize;

  const andClauses: any[] = [];
  if (q) {
    andClauses.push({
      $or: [
        { title: { $containsi: q } },
        { code: { $containsi: q } },
        { slug: { $containsi: q } },
        { documentNumber: { $containsi: q } },
        { issuingAuthority: { $containsi: q } },
      ],
    });
  }
  if (categoryId) {
    if (includeDescendants) {
      const categoryRows = await strapi.db.query(RESOURCE_CATEGORY_UID).findMany({
        where: mergeTenantWhere({}, tenantId),
        select: ['id'],
        populate: { parent: { select: ['id'] } },
      });
      const descendants = new Set<number>([categoryId]);
      let changed = true;
      while (changed) {
        changed = false;
        for (const category of categoryRows || []) {
          const parentId = Number(category?.parent?.id || 0);
          if (parentId && descendants.has(parentId) && !descendants.has(Number(category.id))) {
            descendants.add(Number(category.id));
            changed = true;
          }
        }
      }
      andClauses.push({ category: { id: { $in: Array.from(descendants) } } });
    } else {
      andClauses.push({ category: { id: { $eq: categoryId } } });
    }
  }
  if (status === 'published') andClauses.push({ publishedAt: { $notNull: true } });
  if (status === 'draft') andClauses.push({ publishedAt: { $null: true } });

  const where = andClauses.length > 0 ? { $and: andClauses } : {};

  const [rows, total] = await Promise.all([
    strapi.db.query(RESOURCE_UID).findMany({
      where: mergeTenantWhere(where, tenantId),
      offset,
      limit: pageSize,
      populate: {
        category: { select: ['id', 'name', 'code', 'slug'] },
        files: { select: ['id', 'fileName', 'originalName', 'mimeType', 'url', 'size'] },
      },
      orderBy: [{ sortOrder: 'asc' }, { updatedAt: 'desc' }, { id: 'desc' }],
    }),
    strapi.db.query(RESOURCE_UID).count({
      where: mergeTenantWhere(where, tenantId),
    }),
  ]);

  return {
    data: (rows || []).map(normalizeResourceRecord),
    meta: {
      pagination: {
        page,
        pageSize,
        pageCount: Math.max(1, Math.ceil(total / pageSize)),
        total,
      },
    },
  };
}

export async function getResourceById(id: unknown, tenantId: number | string) {
  const row = await findResourceById(id, tenantId);
  if (!row?.id) throw new ResourceError(404, 'Resource not found');
  return { data: normalizeResourceRecord(row), meta: {} };
}

export async function createResource(body: any, tenantId: number | string, publish = false) {
  const payload = extractPayload(body);
  const normalized = toMutationData(payload);
  await assertCategoryTenant(normalized.categoryId, tenantId);
  await assertFilesTenant(normalized.fileIds, tenantId);
  await assertUniqueResourceKeys({
    tenantId,
    code: normalized.code,
    slug: normalized.slug,
  });

  const created = await strapi.db.query(RESOURCE_UID).create({
    data: {
      tenant: tenantId,
      title: normalized.title,
      code: normalized.code,
      slug: normalized.slug,
      description: normalized.description,
      category: normalized.categoryId,
      files: normalized.fileIds,
      documentNumber: normalized.documentNumber,
      issuingAuthority: normalized.issuingAuthority,
      issuedDate: normalized.issuedDate,
      publicAt: normalized.publicAt,
      sourceUrl: normalized.sourceUrl,
      externalUrl: normalized.externalUrl,
      sortOrder: normalized.sortOrder,
      publishedAt: null,
    },
    populate: {
      category: { select: ['id', 'name', 'code', 'slug'] },
      files: { select: ['id', 'fileName', 'originalName', 'mimeType', 'url', 'size'] },
    },
  });

  if (publish && created?.id) {
    return publishResource(Number(created.id), tenantId);
  }

  return { data: normalizeResourceRecord(created), meta: {} };
}

export async function updateResource(id: unknown, body: any, tenantId: number | string, requestedStatus?: unknown) {
  const existing = await findResourceById(id, tenantId);
  if (!existing?.id) throw new ResourceError(404, 'Resource not found');

  const payload = extractPayload(body);
  const normalized = toMutationData(payload, existing);
  await assertCategoryTenant(normalized.categoryId, tenantId);
  await assertFilesTenant(normalized.fileIds, tenantId);
  await assertUniqueResourceKeys({
    tenantId,
    code: normalized.code,
    slug: normalized.slug,
    existingId: Number(existing.id),
  });

  const updated = await strapi.db.query(RESOURCE_UID).update({
    where: { id: Number(existing.id) },
    data: {
      tenant: tenantId,
      title: normalized.title,
      code: normalized.code,
      slug: normalized.slug,
      description: normalized.description,
      category: normalized.categoryId,
      files: normalized.fileIds,
      documentNumber: normalized.documentNumber,
      issuingAuthority: normalized.issuingAuthority,
      issuedDate: normalized.issuedDate,
      publicAt: normalized.publicAt,
      sourceUrl: normalized.sourceUrl,
      externalUrl: normalized.externalUrl,
      sortOrder: normalized.sortOrder,
    },
    populate: {
      category: { select: ['id', 'name', 'code', 'slug'] },
      files: { select: ['id', 'fileName', 'originalName', 'mimeType', 'url', 'size'] },
    },
  });

  if (toText(requestedStatus).toLowerCase() === 'published') {
    return publishResource(Number(existing.id), tenantId);
  }
  if (toText(requestedStatus).toLowerCase() === 'draft') {
    return draftResource(Number(existing.id), tenantId);
  }

  return { data: normalizeResourceRecord(updated), meta: {} };
}

export async function deleteResource(id: unknown, tenantId: number | string) {
  const existing = await findResourceById(id, tenantId);
  if (!existing?.id) throw new ResourceError(404, 'Resource not found');
  await strapi.db.query(RESOURCE_UID).delete({
    where: { id: Number(existing.id) },
  });
  return { data: { id: Number(existing.id), deleted: true }, meta: {} };
}

export async function publishResource(id: unknown, tenantId: number | string) {
  const existing = await findResourceById(id, tenantId);
  if (!existing?.id) throw new ResourceError(404, 'Resource not found');

  const updated = await strapi.db.query(RESOURCE_UID).update({
    where: { id: Number(existing.id) },
    data: {
      publishedAt: new Date().toISOString(),
      publicAt: existing.publicAt || new Date().toISOString(),
    },
    populate: {
      category: { select: ['id', 'name', 'code', 'slug'] },
      files: { select: ['id', 'fileName', 'originalName', 'mimeType', 'url', 'size'] },
    },
  });

  const relatedFileIds = Array.isArray(existing?.files)
    ? existing.files.map((file: any) => Number(file?.id || 0)).filter((fileId: number) => fileId > 0)
    : [];
  if (relatedFileIds.length > 0) {
    await strapi.db.query(FILE_ASSET_UID).updateMany({
      where: {
        id: { $in: relatedFileIds },
        tenant: { id: { $eq: tenantId } },
        status: { $ne: 'DELETED' },
      },
      data: { isPublic: true },
    });
  }

  return { data: normalizeResourceRecord(updated), meta: {} };
}

export async function draftResource(id: unknown, tenantId: number | string) {
  const existing = await findResourceById(id, tenantId);
  if (!existing?.id) throw new ResourceError(404, 'Resource not found');

  const updated = await strapi.db.query(RESOURCE_UID).update({
    where: { id: Number(existing.id) },
    data: { publishedAt: null },
    populate: {
      category: { select: ['id', 'name', 'code', 'slug'] },
      files: { select: ['id', 'fileName', 'originalName', 'mimeType', 'url', 'size'] },
    },
  });

  return { data: normalizeResourceRecord(updated), meta: {} };
}

export async function listPublicResources(query: any, tenantId: number | string) {
  const page = toPositiveInt(query?.pagination?.page ?? query?.page, 1);
  const pageSize = Math.min(100, toPositiveInt(query?.pagination?.pageSize ?? query?.pageSize, 20));
  const q = toText(query?.q).toLowerCase();
  const categorySlug = toText(query?.categorySlug).toLowerCase();
  const year = Number.parseInt(toText(query?.year), 10);
  const fileType = toText(query?.fileType).toLowerCase();
  const nowIso = new Date().toISOString();
  const offset = (page - 1) * pageSize;

  const andClauses: any[] = [
    { publishedAt: { $notNull: true } },
    {
      $or: [
        { publicAt: { $null: true } },
        { publicAt: { $lte: nowIso } },
      ],
    },
  ];

  if (q) {
    andClauses.push({
      $or: [
        { title: { $containsi: q } },
        { code: { $containsi: q } },
        { documentNumber: { $containsi: q } },
      ],
    });
  }
  if (categorySlug) {
    andClauses.push({ category: { slug: { $eq: categorySlug } } });
  }
  if (Number.isInteger(year) && year >= 1900 && year <= 9999) {
    andClauses.push({
      issuedDate: {
        $gte: `${year}-01-01`,
        $lte: `${year}-12-31`,
      },
    });
  }
  if (fileType === 'pdf') andClauses.push({ files: { mimeType: { $containsi: 'pdf' } } });
  if (fileType === 'image') andClauses.push({ files: { mimeType: { $containsi: 'image/' } } });
  if (fileType === 'office') {
    andClauses.push({
      files: {
        mimeType: {
          $in: [
            'application/msword',
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            'application/vnd.ms-excel',
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            'application/vnd.ms-powerpoint',
            'application/vnd.openxmlformats-officedocument.presentationml.presentation',
          ],
        },
      },
    });
  }
  if (fileType === 'archive') {
    andClauses.push({ files: { mimeType: { $containsi: 'zip' } } });
  }

  const where = { $and: andClauses };

  const [rows, total] = await Promise.all([
    strapi.db.query(RESOURCE_UID).findMany({
      where: mergeTenantWhere(where, tenantId),
      offset,
      limit: pageSize,
      populate: {
        category: { select: ['id', 'name', 'code', 'slug'] },
        files: { select: ['id', 'fileName', 'originalName', 'mimeType', 'url', 'size'] },
      },
      orderBy: [{ sortOrder: 'asc' }, { publicAt: 'desc' }, { publishedAt: 'desc' }, { id: 'desc' }],
    }),
    strapi.db.query(RESOURCE_UID).count({
      where: mergeTenantWhere(where, tenantId),
    }),
  ]);

  return {
    data: (rows || []).map(normalizeResourceRecord),
    meta: {
      pagination: {
        page,
        pageSize,
        pageCount: Math.max(1, Math.ceil(total / pageSize)),
        total,
      },
    },
  };
}

export async function getPublicResourceBySlug(slug: unknown, tenantId: number | string) {
  const normalizedSlug = toText(slug).toLowerCase();
  if (!normalizedSlug) throw new ResourceError(404, 'Resource not found');

  const nowIso = new Date().toISOString();
  const row = await strapi.db.query(RESOURCE_UID).findOne({
    where: mergeTenantWhere({
      slug: { $eq: normalizedSlug },
      publishedAt: { $notNull: true },
      $or: [
        { publicAt: { $null: true } },
        { publicAt: { $lte: nowIso } },
      ],
    }, tenantId),
    populate: {
      category: { select: ['id', 'name', 'code', 'slug'] },
      files: { select: ['id', 'fileName', 'originalName', 'mimeType', 'url', 'size'] },
    },
  });

  if (!row?.id) throw new ResourceError(404, 'Resource not found');
  return { data: normalizeResourceRecord(row), meta: {} };
}

