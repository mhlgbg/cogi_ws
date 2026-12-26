import { mergeTenantSoftDeleteWhere } from '../../../utils/soft-delete';
import { mergeTenantWhere, parseOptionalPositiveInt, toText } from '../../../utils/tenant-scope';

const UID = 'api::shared-content.shared-content';
const PAGE_UID = 'api::page-builder-page.page-builder-page';
const SHARED_CONTENT_TYPES = new Set(['html', 'menu', 'image-slider', 'image']);

type SharedContentType = 'html' | 'menu' | 'image-slider' | 'image';

type SharedUsagePage = {
  id: number;
  documentId: string;
  title: string;
  slug: string;
  status: string;
  isTemplate: boolean;
  updatedAt: string | null;
  instanceCount: number;
};

type SharedUsage = {
  pageCount: number;
  instanceCount: number;
  pages: SharedUsagePage[];
};

type SharedUsageMap = Map<string, {
  pageKeys: Set<string>;
  pageMap: Map<string, SharedUsagePage>;
  instanceCount: number;
}>;

const MODULE_TO_SHARED_TYPE: Record<string, SharedContentType> = {
  'custom-html': 'html',
  menu: 'menu',
  'image-slider': 'image-slider',
  image: 'image',
};

export class SharedContentError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function extractPayload(body: any) {
  return body?.data && typeof body.data === 'object' && !Array.isArray(body.data) ? body.data : (body || {});
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeCode(value: unknown) {
  return toText(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
}

function normalizeType(value: unknown): SharedContentType | '' {
  const normalized = toText(value).toLowerCase();
  return SHARED_CONTENT_TYPES.has(normalized) ? normalized as SharedContentType : '';
}

function normalizeStatus(value: unknown, fallback = 'draft') {
  return toText(value).toLowerCase() === 'published' ? 'published' : fallback;
}

function stripSensitiveQuery(raw: unknown) {
  const text = toText(raw);
  if (!text) return '';
  try {
    const parsed = /^https?:\/\//i.test(text) ? new URL(text) : new URL(text, 'http://localhost');
    parsed.searchParams.delete('jwt');
    parsed.searchParams.delete('token');
    parsed.searchParams.delete('mediaToken');
    if (/^https?:\/\//i.test(text)) {
      return `${parsed.origin}${parsed.pathname}${parsed.search}`;
    }
    return `${parsed.pathname}${parsed.search}`;
  } catch {
    return text.replace(/([?&])(jwt|token|mediaToken)=[^&]*/gi, '').replace(/[?&]$/, '');
  }
}

function parseFileAssetIdFromDownloadUrl(raw: unknown) {
  const text = stripSensitiveQuery(raw);
  const match = text.match(/\/api\/storage\/files\/(\d+)\/download(?:$|[?#])/i);
  if (!match) return 0;
  const parsed = Number(match[1]);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 0;
}

function toPublicFileAssetPath(fileAssetId: unknown) {
  const parsed = Number(fileAssetId);
  return Number.isInteger(parsed) && parsed > 0 ? `/api/storage/files/${parsed}/download` : '';
}

function normalizeMediaReference(value: unknown) {
  if (!value) return null;
  if (typeof value === 'string') {
    const cleanedUrl = stripSensitiveQuery(value);
    if (!cleanedUrl) return null;
    const fileAssetId = parseFileAssetIdFromDownloadUrl(cleanedUrl);
    if (fileAssetId > 0) {
      return { kind: 'file-asset', fileAssetId, url: toPublicFileAssetPath(fileAssetId) };
    }
    if (/^(https?:\/\/|\/)/i.test(cleanedUrl)) {
      return { kind: 'external', url: cleanedUrl };
    }
    return null;
  }

  if (!isObject(value)) return null;
  const rawUrl = stripSensitiveQuery(value.url ?? value.imageUrl);
  const fileAssetId = Number(value.fileAssetId || parseFileAssetIdFromDownloadUrl(rawUrl));
  if (Number.isInteger(fileAssetId) && fileAssetId > 0) {
    return {
      kind: 'file-asset',
      fileAssetId,
      url: toPublicFileAssetPath(fileAssetId),
      isPublic: value.isPublic === true,
      mimeType: toText(value.mimeType),
      provider: toText(value.provider),
      originalName: toText(value.originalName || value.name),
    };
  }
  if (rawUrl && /^(https?:\/\/|\/)/i.test(rawUrl)) {
    return { kind: 'external', url: rawUrl };
  }
  return null;
}

function normalizeImageContent(value: unknown) {
  const source = isObject(value) ? value : {};
  const media = normalizeMediaReference(source.media ?? source.url);
  return {
    media,
    url: media?.kind === 'file-asset' ? toPublicFileAssetPath(media.fileAssetId) : toText(media?.url || source.url),
    title: toText(source.title),
    alt: toText(source.alt),
    caption: toText(source.caption),
    link: stripSensitiveQuery(source.link),
    openInNewTab: source.openInNewTab === true,
  };
}

function normalizeImageSliderContent(value: unknown) {
  const source = isObject(value) ? value : {};
  const items = Array.isArray(source.items) ? source.items : [];
  return {
    items: items.map((item) => {
      const row = isObject(item) ? item : {};
      const media = normalizeMediaReference(row.media ?? row.imageUrl ?? row.url);
      return {
        media,
        imageUrl: media?.kind === 'file-asset' ? toPublicFileAssetPath(media.fileAssetId) : toText(media?.url || row.imageUrl || row.url),
        title: toText(row.title),
        alt: toText(row.alt),
        caption: toText(row.caption || row.description),
        link: stripSensitiveQuery(row.link),
        openInNewTab: row.openInNewTab === true,
      };
    }).filter((item) => Boolean(item.media || item.imageUrl)),
  };
}

function normalizeContentByType(type: SharedContentType, value: unknown) {
  if (type === 'image') return normalizeImageContent(value);
  if (type === 'image-slider') return normalizeImageSliderContent(value);
  if (type === 'menu') {
    const source = isObject(value) ? value : {};
    const items = Array.isArray(source.items)
      ? source.items
      : (Array.isArray(source.menuJournal) ? source.menuJournal : []);
    return { items, menuJournal: items };
  }
  return isObject(value) ? value : null;
}

function normalize(row: any, usage?: SharedUsage) {
  return {
    id: row.id,
    documentId: row.documentId || null,
    type: row.type,
    code: row.code || '',
    name: row.name || '',
    content: normalizeContentByType(normalizeType(row.type) || 'html', row.content || null),
    html: row.html || '',
    status: row.status || 'draft',
    publishedAt: row.publishedAt || null,
    createdAt: row.createdAt || null,
    updatedAt: row.updatedAt || null,
    usage: usage || { pageCount: 0, instanceCount: 0, pages: [] },
  };
}

function collectCells(layout: unknown): Array<Record<string, unknown>> {
  if (!isObject(layout)) return [];
  const rows = Array.isArray(layout.rows) ? layout.rows : [];
  const cells: Array<Record<string, unknown>> = [];
  const walkRows = (inputRows: unknown[]) => {
    for (const rowValue of inputRows) {
      if (!isObject(rowValue)) continue;
      const rowCells = Array.isArray(rowValue.cells) ? rowValue.cells : [];
      for (const cellValue of rowCells) {
        if (isObject(cellValue)) cells.push(cellValue);
        const nestedRows = isObject(cellValue) && Array.isArray(cellValue.rows) ? cellValue.rows : [];
        if (nestedRows.length > 0) walkRows(nestedRows);
      }
    }
  };
  walkRows(rows);
  return cells;
}

function extractSharedReference(cell: Record<string, unknown>): { type: SharedContentType; code: string } | null {
  const moduleType = toText(cell.moduleType).toLowerCase();
  const sharedType = MODULE_TO_SHARED_TYPE[moduleType];
  if (!sharedType) return null;

  const moduleConfig = isObject(cell.moduleConfig) ? cell.moduleConfig : {};
  const params = isObject(cell.params) ? cell.params : {};
  const source = toText(moduleConfig.source ?? params.source).toLowerCase();
  if (source !== 'shared') return null;

  const code = normalizeCode(moduleConfig.sharedCode ?? params.sharedCode);
  if (!code) return null;
  return { type: sharedType, code };
}

async function buildUsageMap(tenantId: number | string): Promise<SharedUsageMap> {
  const pages = await strapi.db.query(PAGE_UID).findMany({
    where: mergeTenantWhere(mergeTenantSoftDeleteWhere({}, tenantId), tenantId),
    select: ['id', 'documentId', 'title', 'slug', 'status', 'isTemplate', 'layout', 'updatedAt'],
  });

  const usage: SharedUsageMap = new Map();
  for (const page of pages || []) {
    const pageId = Number(page?.id || 0);
    if (!pageId) continue;
    const documentId = toText(page?.documentId) || String(pageId);
    const pageKey = documentId;
    const title = toText(page?.title);
    const slug = toText(page?.slug);
    const status = toText(page?.status) || 'draft';
    const isTemplate = Boolean(page?.isTemplate);
    const updatedAt = toText(page?.updatedAt) || null;

    for (const cell of collectCells(page?.layout)) {
      const reference = extractSharedReference(cell);
      if (!reference) continue;
      const refKey = `${reference.type}:${reference.code}`;
      const current = usage.get(refKey) || {
        pageKeys: new Set<string>(),
        pageMap: new Map<string, SharedUsagePage>(),
        instanceCount: 0,
      };
      current.instanceCount += 1;
      current.pageKeys.add(pageKey);

      const existingPage = current.pageMap.get(pageKey);
      if (!existingPage) {
        current.pageMap.set(pageKey, {
          id: pageId,
          documentId,
          title,
          slug,
          status,
          isTemplate,
          updatedAt,
          instanceCount: 1,
        });
      } else {
        existingPage.instanceCount += 1;
      }
      usage.set(refKey, current);
    }
  }

  return usage;
}

function getUsageFromMap(type: SharedContentType, code: string, usageMap: SharedUsageMap): SharedUsage {
  const key = `${type}:${normalizeCode(code)}`;
  const row = usageMap.get(key);
  if (!row) return { pageCount: 0, instanceCount: 0, pages: [] };
  return {
    pageCount: row.pageKeys.size,
    instanceCount: row.instanceCount,
    pages: Array.from(row.pageMap.values()).sort((a, b) => {
      const left = a.updatedAt || '';
      const right = b.updatedAt || '';
      return right.localeCompare(left) || a.title.localeCompare(b.title);
    }),
  };
}

async function findByCode(code: string, tenantId: number | string, excludeId?: number) {
  const rows = await strapi.db.query(UID).findMany({
    where: mergeTenantWhere({ code }, tenantId),
    select: ['id', 'code'],
  });
  return (rows || []).find((row: any) => Number(row.id) !== Number(excludeId || 0)) || null;
}

async function ensureUniqueCode(baseCode: string, tenantId: number | string, excludeId?: number) {
  let code = normalizeCode(baseCode);
  if (!code) throw new SharedContentError(400, 'code is required');

  const taken = await findByCode(code, tenantId, excludeId);
  if (!taken) return code;

  for (let index = 2; index < 1000; index += 1) {
    const nextCode = normalizeCode(`${code}-${index}`);
    const existing = await findByCode(nextCode, tenantId, excludeId);
    if (!existing) return nextCode;
  }
  throw new SharedContentError(409, 'Cannot allocate a unique shared content code');
}

async function findOrThrow(id: unknown, tenantId: number | string) {
  const numericId = parseOptionalPositiveInt(id);
  const row = await strapi.db.query(UID).findOne({
    where: mergeTenantWhere({ ...(numericId ? { id: numericId } : {}) }, tenantId),
  });
  if (!row?.id) throw new SharedContentError(404, 'Shared content not found');
  return row;
}

export async function listSharedContent(query: any, tenantId: number | string) {
  const type = normalizeType(query?.type);
  const status = toText(query?.status).toLowerCase();
  const q = toText(query?.q).toLowerCase();
  const includeUsage = toText(query?.includeUsage).toLowerCase() !== 'false';
  const includeReferencePages = toText(query?.includeReferencePages).toLowerCase() === 'true';

  const and: any[] = [];
  if (type) and.push({ type });
  if (status) and.push({ status });
  if (q) and.push({ $or: [{ name: { $containsi: q } }, { code: { $containsi: q } }] });
  const where = and.length ? { $and: and } : {};

  const rows = await strapi.db.query(UID).findMany({
    where: mergeTenantWhere(where, tenantId),
    orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
  });

  const usageMap = includeUsage ? await buildUsageMap(tenantId) : new Map();
  return {
    data: rows.map((row: any) => {
      const usage = includeUsage ? getUsageFromMap(row.type, row.code, usageMap) : { pageCount: 0, instanceCount: 0, pages: [] };
      return {
        ...normalize(row, includeReferencePages ? usage : { ...usage, pages: [] }),
      };
    }),
    meta: {},
  };
}

export async function createSharedContent(body: any, tenantId: number | string) {
  const payload = extractPayload(body);
  const type = normalizeType(payload.type);
  if (!type) throw new SharedContentError(400, 'Shared content type is not supported');
  const name = toText(payload.name);
  if (!name) throw new SharedContentError(400, 'name is required');
  const code = normalizeCode(payload.code || name);
  if (!code) throw new SharedContentError(400, 'code is required');
  const duplicate = await findByCode(code, tenantId);
  if (duplicate?.id) throw new SharedContentError(409, 'Shared content code already exists in this tenant');

  const status = normalizeStatus(payload.status);
  const normalizedContent = normalizeContentByType(type, payload.content);
  const created = await strapi.db.query(UID).create({
    data: {
      tenant: tenantId,
      type,
      code,
      name,
      content: normalizedContent,
      html: toText(payload.html) || null,
      status,
      publishedAt: status === 'published' ? new Date().toISOString() : null,
    },
  });
  return { data: normalize(created), meta: {} };
}

export async function updateSharedContent(id: unknown, body: any, tenantId: number | string) {
  const existing = await findOrThrow(id, tenantId);
  const payload = extractPayload(body);

  const nextType = normalizeType(payload.type || existing.type);
  if (!nextType) throw new SharedContentError(400, 'Shared content type is not supported');

  const nextName = toText(payload.name || existing.name);
  if (!nextName) throw new SharedContentError(400, 'name is required');

  const nextCode = normalizeCode(payload.code || existing.code);
  if (!nextCode) throw new SharedContentError(400, 'code is required');

  const usageMap = await buildUsageMap(tenantId);
  const existingUsage = getUsageFromMap(existing.type, existing.code, usageMap);
  const hasReferences = existingUsage.instanceCount > 0;
  if (hasReferences) {
    if (existing.type !== nextType) {
      throw new SharedContentError(409, 'Cannot change shared content type while it is referenced by Page Builder');
    }
    if (normalizeCode(existing.code) !== nextCode) {
      throw new SharedContentError(409, 'Cannot change shared content code while it is referenced by Page Builder');
    }
  }

  const duplicate = await findByCode(nextCode, tenantId, Number(existing.id));
  if (duplicate?.id) throw new SharedContentError(409, 'Shared content code already exists in this tenant');

  const status = normalizeStatus(payload.status, normalizeStatus(existing.status));
  const nextContent = Object.prototype.hasOwnProperty.call(payload, 'content')
    ? normalizeContentByType(nextType, payload.content)
    : normalizeContentByType(nextType, existing.content);
  const updated = await strapi.db.query(UID).update({
    where: { id: existing.id },
    data: {
      tenant: tenantId,
      type: nextType,
      code: nextCode,
      name: nextName,
      content: nextContent,
      html: Object.prototype.hasOwnProperty.call(payload, 'html') ? toText(payload.html) : existing.html,
      status,
      publishedAt: status === 'published' ? (existing.publishedAt || new Date().toISOString()) : null,
    },
  });
  return { data: normalize(updated, getUsageFromMap(updated.type, updated.code, usageMap)), meta: {} };
}

export async function detailSharedContent(id: unknown, tenantId: number | string) {
  const row = await findOrThrow(id, tenantId);
  const usageMap = await buildUsageMap(tenantId);
  return { data: normalize(row, getUsageFromMap(row.type, row.code, usageMap)), meta: {} };
}

export async function deleteSharedContent(id: unknown, tenantId: number | string) {
  const existing = await findOrThrow(id, tenantId);
  const usageMap = await buildUsageMap(tenantId);
  const usage = getUsageFromMap(existing.type, existing.code, usageMap);
  if (usage.instanceCount > 0) {
    throw new SharedContentError(409, 'Cannot delete shared content while it is referenced by Page Builder');
  }
  await strapi.db.query(UID).delete({ where: { id: existing.id } });
  return { data: { id: existing.id, deleted: true }, meta: {} };
}

export async function publishSharedContent(id: unknown, tenantId: number | string) {
  const existing = await findOrThrow(id, tenantId);
  const updated = await strapi.db.query(UID).update({
    where: { id: existing.id },
    data: { status: 'published', publishedAt: existing.publishedAt || new Date().toISOString() },
  });
  return { data: normalize(updated), meta: {} };
}

export async function draftSharedContent(id: unknown, tenantId: number | string) {
  const existing = await findOrThrow(id, tenantId);
  const updated = await strapi.db.query(UID).update({
    where: { id: existing.id },
    data: { status: 'draft', publishedAt: null },
  });
  return { data: normalize(updated), meta: {} };
}

export async function copySharedContent(id: unknown, body: any, tenantId: number | string) {
  const existing = await findOrThrow(id, tenantId);
  const payload = extractPayload(body);
  const nextName = toText(payload.name) || `${toText(existing.name) || 'Shared Content'} copy`;
  const requestedCode = toText(payload.code) || `${toText(existing.code) || 'shared'}-copy`;
  const nextCode = await ensureUniqueCode(requestedCode, tenantId);
  const copied = await strapi.db.query(UID).create({
    data: {
      tenant: tenantId,
      type: existing.type,
      code: nextCode,
      name: nextName,
      content: normalizeContentByType(existing.type, existing.content || null),
      html: toText(existing.html) || null,
      status: 'draft',
      publishedAt: null,
    },
  });
  return { data: normalize(copied), meta: {} };
}

export async function sharedContentReferences(id: unknown, tenantId: number | string) {
  const row = await findOrThrow(id, tenantId);
  const usageMap = await buildUsageMap(tenantId);
  return { data: getUsageFromMap(row.type, row.code, usageMap), meta: {} };
}

export async function publicSharedContent(type: unknown, code: unknown, tenantId: number | string) {
  const normalizedType = normalizeType(type);
  const normalizedCode = normalizeCode(code);
  if (!normalizedType || !normalizedCode) throw new SharedContentError(404, 'Shared content not found');

  const row = await strapi.db.query(UID).findOne({
    where: mergeTenantWhere({ type: normalizedType, code: normalizedCode, status: 'published' }, tenantId),
  });
  if (!row?.id) throw new SharedContentError(404, 'Shared content not found');
  return { data: normalize(row), meta: {} };
}
