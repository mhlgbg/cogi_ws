import { mergeTenantWhere, parseOptionalPositiveInt, toText } from '../../../utils/tenant-scope';

const RESOURCE_CATEGORY_UID = 'api::resource-category.resource-category';
const RESOURCE_UID = 'api::resource.resource';

export class ResourceCategoryError extends Error {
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

function toBoolean(value: unknown, fallback = true): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  const normalized = toText(value).toLowerCase();
  if (!normalized) return fallback;
  return ['1', 'true', 'yes', 'on'].includes(normalized);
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

function extractPayload(input: any): Record<string, unknown> {
  if (input?.data && typeof input.data === 'object' && !Array.isArray(input.data)) {
    return input.data as Record<string, unknown>;
  }
  if (input && typeof input === 'object' && !Array.isArray(input)) {
    return input as Record<string, unknown>;
  }
  return {};
}

function normalizeCategoryRecord(row: any) {
  return {
    id: row.id,
    documentId: row.documentId || null,
    name: row.name || '',
    code: row.code || '',
    slug: row.slug || '',
    description: row.description || '',
    sortOrder: Number(row.sortOrder || 0),
    isActive: row.isActive !== false,
    parentId: Number(row?.parent?.id || 0) || null,
    tenantId: Number(row?.tenant?.id || 0) || null,
    createdAt: row.createdAt || null,
    updatedAt: row.updatedAt || null,
  };
}

async function findCategoryById(id: unknown, tenantId: number | string) {
  const numericId = parseOptionalPositiveInt(id);
  if (!numericId) return null;

  return strapi.db.query(RESOURCE_CATEGORY_UID).findOne({
    where: mergeTenantWhere({ id: { $eq: numericId } }, tenantId),
    populate: {
      tenant: { select: ['id'] },
      parent: { select: ['id'] },
    },
  });
}

async function assertUniqueKeys(input: { tenantId: number | string; name: string; code: string; slug: string; existingId?: number }) {
  if (!input.code && !input.slug) return;

  const where: Record<string, unknown> = mergeTenantWhere({
    $or: [
      ...(input.code ? [{ code: input.code }] : []),
      ...(input.slug ? [{ slug: input.slug }] : []),
    ],
  }, input.tenantId) as Record<string, unknown>;

  const rows = await strapi.db.query(RESOURCE_CATEGORY_UID).findMany({
    where,
    select: ['id', 'code', 'slug'],
  });

  const duplicate = (rows || []).find((row: any) => Number(row?.id || 0) !== Number(input.existingId || 0));
  if (duplicate?.code === input.code && input.code) {
    throw new ResourceCategoryError(409, 'Category code already exists in this tenant');
  }
  if (duplicate?.slug === input.slug && input.slug) {
    throw new ResourceCategoryError(409, 'Category slug already exists in this tenant');
  }
}

export function detectParentCycle(assignments: Map<number, number | null>, startId: number, parentId: number | null): boolean {
  if (!parentId) return false;
  if (parentId === startId) return true;

  const visited = new Set<number>([startId]);
  let current: number | null = parentId;
  while (current) {
    if (visited.has(current)) return true;
    visited.add(current);
    current = assignments.get(current) ?? null;
  }
  return false;
}

export function buildCategoryTree(rows: any[]) {
  const nodes = (rows || []).map((row: any) => ({ ...normalizeCategoryRecord(row), children: [] as any[] }));
  const byId = new Map<number, any>();
  const roots: any[] = [];

  for (const node of nodes) byId.set(Number(node.id), node);
  for (const node of nodes) {
    const parentId = Number(node.parentId || 0);
    if (parentId > 0) {
      const parent = byId.get(parentId);
      if (parent) {
        parent.children.push(node);
        continue;
      }
    }
    roots.push(node);
  }

  const sortNodes = (list: any[]) => {
    list.sort((a, b) => {
      if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
      return String(a.name || '').localeCompare(String(b.name || ''));
    });
    for (const item of list) sortNodes(item.children || []);
  };
  sortNodes(roots);
  return roots;
}

async function assertParentTenantAndNoCycle(params: {
  tenantId: number | string;
  targetId?: number | null;
  parentId: number | null;
}) {
  if (!params.parentId) return;

  const parent = await findCategoryById(params.parentId, params.tenantId);
  if (!parent?.id) {
    throw new ResourceCategoryError(400, 'Parent category is invalid for this tenant');
  }

  if (!params.targetId) return;

  const rows = await strapi.db.query(RESOURCE_CATEGORY_UID).findMany({
    where: mergeTenantWhere({}, params.tenantId),
    select: ['id'],
    populate: { parent: { select: ['id'] } },
  });
  const assignments = new Map<number, number | null>();
  for (const row of rows || []) {
    assignments.set(Number(row.id), Number(row?.parent?.id || 0) || null);
  }
  assignments.set(Number(params.targetId), Number(params.parentId || 0) || null);
  if (detectParentCycle(assignments, Number(params.targetId), Number(params.parentId))) {
    throw new ResourceCategoryError(400, 'Parent category causes a cycle');
  }
}

function toMutationData(payload: Record<string, unknown>) {
  const name = toText(payload.name);
  if (!name) throw new ResourceCategoryError(400, 'name is required');

  return {
    name,
    code: toText(payload.code) || slugify(name),
    slug: toText(payload.slug) || slugify(name),
    description: toText(payload.description) || null,
    sortOrder: Number(payload.sortOrder || 0) || 0,
    isActive: toBoolean(payload.isActive, true),
    parentId: parseOptionalPositiveInt(payload.parent),
  };
}

export async function listResourceCategories(query: any, tenantId: number | string) {
  const q = toText(query?.q).toLowerCase();
  const parentId = parseOptionalPositiveInt(query?.parentId);
  const page = toPositiveInt(query?.pagination?.page ?? query?.page, 1);
  const pageSize = Math.min(500, toPositiveInt(query?.pagination?.pageSize ?? query?.pageSize, 20));
  const isActiveRaw = toText(query?.isActive).toLowerCase();

  const andClauses: any[] = [];
  if (q) {
    andClauses.push({
      $or: [
        { name: { $containsi: q } },
        { code: { $containsi: q } },
        { slug: { $containsi: q } },
      ],
    });
  }
  if (parentId) andClauses.push({ parent: { id: { $eq: parentId } } });
  if (isActiveRaw === 'true' || isActiveRaw === 'false') andClauses.push({ isActive: isActiveRaw === 'true' });

  const where = andClauses.length > 0 ? { $and: andClauses } : {};
  const offset = (page - 1) * pageSize;
  const [rows, total] = await Promise.all([
    strapi.db.query(RESOURCE_CATEGORY_UID).findMany({
      where: mergeTenantWhere(where, tenantId),
      offset,
      limit: pageSize,
      populate: {
        tenant: { select: ['id'] },
        parent: { select: ['id'] },
      },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }, { id: 'asc' }],
    }),
    strapi.db.query(RESOURCE_CATEGORY_UID).count({
      where: mergeTenantWhere(where, tenantId),
    }),
  ]);

  return {
    data: (rows || []).map(normalizeCategoryRecord),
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

export async function getResourceCategoryTree(query: any, tenantId: number | string) {
  const onlyActive = toText(query?.isActive).toLowerCase() === 'true';
  const where = onlyActive ? { isActive: true } : {};
  const rows = await strapi.db.query(RESOURCE_CATEGORY_UID).findMany({
    where: mergeTenantWhere(where, tenantId),
    populate: {
      tenant: { select: ['id'] },
      parent: { select: ['id'] },
    },
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }, { id: 'asc' }],
  });

  return {
    data: buildCategoryTree(rows || []),
    meta: {},
  };
}

export async function createResourceCategory(body: any, tenantId: number | string) {
  const payload = extractPayload(body);
  const normalized = toMutationData(payload);
  await assertParentTenantAndNoCycle({ tenantId, parentId: normalized.parentId });
  await assertUniqueKeys({
    tenantId,
    name: normalized.name,
    code: normalized.code,
    slug: normalized.slug,
  });

  const created = await strapi.db.query(RESOURCE_CATEGORY_UID).create({
    data: {
      tenant: tenantId,
      name: normalized.name,
      code: normalized.code,
      slug: normalized.slug,
      description: normalized.description,
      sortOrder: normalized.sortOrder,
      isActive: normalized.isActive,
      parent: normalized.parentId || null,
    },
    populate: {
      tenant: { select: ['id'] },
      parent: { select: ['id'] },
    },
  });

  return { data: normalizeCategoryRecord(created), meta: {} };
}

export async function updateResourceCategory(id: unknown, body: any, tenantId: number | string) {
  const existing = await findCategoryById(id, tenantId);
  if (!existing?.id) throw new ResourceCategoryError(404, 'Resource category not found');

  const payload = extractPayload(body);
  const normalized = toMutationData({
    name: Object.prototype.hasOwnProperty.call(payload, 'name') ? payload.name : existing.name,
    code: Object.prototype.hasOwnProperty.call(payload, 'code') ? payload.code : existing.code,
    slug: Object.prototype.hasOwnProperty.call(payload, 'slug') ? payload.slug : existing.slug,
    description: Object.prototype.hasOwnProperty.call(payload, 'description') ? payload.description : existing.description,
    sortOrder: Object.prototype.hasOwnProperty.call(payload, 'sortOrder') ? payload.sortOrder : existing.sortOrder,
    isActive: Object.prototype.hasOwnProperty.call(payload, 'isActive') ? payload.isActive : existing.isActive,
    parent: Object.prototype.hasOwnProperty.call(payload, 'parent') ? payload.parent : existing?.parent?.id,
  });

  await assertParentTenantAndNoCycle({
    tenantId,
    targetId: Number(existing.id),
    parentId: normalized.parentId,
  });
  await assertUniqueKeys({
    tenantId,
    name: normalized.name,
    code: normalized.code,
    slug: normalized.slug,
    existingId: Number(existing.id),
  });

  const updated = await strapi.db.query(RESOURCE_CATEGORY_UID).update({
    where: { id: Number(existing.id) },
    data: {
      tenant: tenantId,
      name: normalized.name,
      code: normalized.code,
      slug: normalized.slug,
      description: normalized.description,
      sortOrder: normalized.sortOrder,
      isActive: normalized.isActive,
      parent: normalized.parentId || null,
    },
    populate: {
      tenant: { select: ['id'] },
      parent: { select: ['id'] },
    },
  });

  return { data: normalizeCategoryRecord(updated), meta: {} };
}

export async function deleteResourceCategory(id: unknown, tenantId: number | string) {
  const existing = await findCategoryById(id, tenantId);
  if (!existing?.id) throw new ResourceCategoryError(404, 'Resource category not found');

  const [childCount, resourceCount] = await Promise.all([
    strapi.db.query(RESOURCE_CATEGORY_UID).count({
      where: mergeTenantWhere({ parent: { id: { $eq: Number(existing.id) } } }, tenantId),
    }),
    strapi.db.query(RESOURCE_UID).count({
      where: mergeTenantWhere({ category: { id: { $eq: Number(existing.id) } } }, tenantId),
    }),
  ]);

  if (childCount > 0 || resourceCount > 0) {
    throw new ResourceCategoryError(409, 'Cannot delete category that still has child categories or resources');
  }

  await strapi.db.query(RESOURCE_CATEGORY_UID).delete({
    where: { id: Number(existing.id) },
  });

  return { data: { id: Number(existing.id), deleted: true }, meta: {} };
}

export async function reorderResourceCategories(body: any, tenantId: number | string) {
  const payload = extractPayload(body);
  const items = Array.isArray(payload.items) ? payload.items : [];
  if (items.length === 0) throw new ResourceCategoryError(400, 'items is required');

  const rows = await strapi.db.query(RESOURCE_CATEGORY_UID).findMany({
    where: mergeTenantWhere({}, tenantId),
    select: ['id'],
    populate: { parent: { select: ['id'] } },
  });
  const assignments = new Map<number, number | null>();
  for (const row of rows || []) assignments.set(Number(row.id), Number(row?.parent?.id || 0) || null);

  const updates: Array<{ id: number; parentId: number | null; sortOrder: number }> = [];
  for (const item of items) {
    const id = parseOptionalPositiveInt(item?.id);
    if (!id || !assignments.has(id)) throw new ResourceCategoryError(400, 'Invalid category id in reorder payload');
    const parentId = parseOptionalPositiveInt(item?.parentId) || null;
    if (parentId && !assignments.has(parentId)) throw new ResourceCategoryError(400, 'Invalid parentId in reorder payload');
    assignments.set(id, parentId);
    if (detectParentCycle(assignments, id, parentId)) {
      throw new ResourceCategoryError(400, 'Reorder payload causes a category cycle');
    }
    updates.push({
      id,
      parentId,
      sortOrder: Number(item?.sortOrder || 0) || 0,
    });
  }

  for (const item of updates) {
    await strapi.db.query(RESOURCE_CATEGORY_UID).update({
      where: { id: item.id },
      data: {
        parent: item.parentId,
        sortOrder: item.sortOrder,
      },
    });
  }

  const refreshed = await strapi.db.query(RESOURCE_CATEGORY_UID).findMany({
    where: mergeTenantWhere({}, tenantId),
    populate: {
      tenant: { select: ['id'] },
      parent: { select: ['id'] },
    },
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }, { id: 'asc' }],
  });

  return {
    data: buildCategoryTree(refreshed || []),
    meta: {},
  };
}

