import { randomUUID } from 'node:crypto';
import { buildSoftDeleteData, mergeTenantSoftDeleteWhere } from '../../../utils/soft-delete';
import { mergeTenantWhere, parseOptionalPositiveInt, toText, whereByParam } from '../../../utils/tenant-scope';

const PAGE_BUILDER_PAGE_UID = 'api::page-builder-page.page-builder-page';
const PAGE_SLUG_PATTERN = /^[a-z0-9-]+$/;
const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;
const MAX_ROW_DEPTH = 5;

type PageStatus = 'draft' | 'published' | 'archived';
type CopyMode = 'full' | 'layout';

type LayoutCell = {
  id: string;
  cellType?: 'module' | 'layout';
  style: Record<string, unknown>;
  responsive: Record<string, unknown>;
  bindings: Record<string, unknown>;
  slot: string;
  actions: Record<string, unknown>[];
  moduleType: string | null;
  moduleConfig: Record<string, unknown>;
  params: Record<string, unknown>;
  instanceId: string;
  rows?: LayoutRow[];
};

type LayoutColumn = {
  id: string;
  style: Record<string, unknown>;
  responsive: Record<string, unknown>;
  cells: LayoutCell[];
};

type LayoutRow = {
  id: string;
  style: Record<string, unknown>;
  responsive: Record<string, unknown>;
  cells?: LayoutCell[];
  columns?: LayoutColumn[];
};

type PageLayout = {
  pageStyle: Record<string, unknown>;
  style: Record<string, unknown>;
  responsive: Record<string, unknown>;
  rows: LayoutRow[];
};

type NormalizeLayoutOptions = {
  existingLayout?: unknown;
  forceNewInstanceId?: boolean;
  copyMode?: CopyMode;
};

type PageRecord = {
  id: number;
  documentId?: string | null;
  title?: string | null;
  slug?: string | null;
  summary?: string | null;
  status?: PageStatus | null;
  isHome?: boolean | null;
  isTemplate?: boolean | null;
  templateName?: string | null;
  layout?: unknown;
  seoTitle?: string | null;
  seoDescription?: string | null;
  seoKeywords?: string | null;
  seoImage?: any;
  publishedAt?: string | null;
  isDeleted?: boolean | null;
  deletedAt?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
};

export class PageBuilderPageError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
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

function sanitizeSlug(value: unknown): string {
  return toText(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, (char) => (char === 'Đ' ? 'D' : 'd'))
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9-]+/g, '')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 160);
}

function toBoolean(value: unknown, fallback = false): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  const normalized = toText(value).toLowerCase();
  if (!normalized) return fallback;
  return ['true', '1', 'yes', 'on'].includes(normalized);
}

function toPageStatus(value: unknown, fallback: PageStatus = 'draft'): PageStatus {
  const normalized = toText(value).toLowerCase();
  if (normalized === 'published' || normalized === 'archived') return normalized;
  if (normalized === 'draft') return 'draft';
  return fallback;
}

function toNullableText(value: unknown): string | null {
  const normalized = toText(value);
  return normalized || null;
}

function toPositiveInt(value: unknown, fallback: number): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) return fallback;
  return parsed;
}

function clampSpan(value: unknown, fallback = 12): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed)) return fallback;
  return Math.max(1, Math.min(12, parsed));
}

function createInstanceId(): string {
  return `m${randomUUID().replace(/-/g, '').slice(0, 12)}`;
}

function buildInstanceIdMap(layout: unknown): Map<string, string> {
  const map = new Map<string, string>();
  const layoutObject = isObject(layout) ? layout : {};
  const walkRows = (rows: unknown[], depth: number, scope: string) => {
    for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
      const row = isObject(rows[rowIndex]) ? rows[rowIndex] as Record<string, unknown> : {};
      const rowId = toText(row.id) || `row-${depth}-${rowIndex + 1}`;
      const rowScope = `${scope}/row:${rowId}`;
      const cells = Array.isArray(row.cells) ? row.cells : [];
      for (let cellIndex = 0; cellIndex < cells.length; cellIndex += 1) {
        const cell = isObject(cells[cellIndex]) ? cells[cellIndex] : {};
        const cellId = toText(cell.id) || `cell-${depth}-${rowIndex + 1}-${cellIndex + 1}`;
        const cellScope = `${rowScope}/cell:${cellId}`;
        const instanceId = toText(cell.instanceId);
        if (instanceId) map.set(cellScope, instanceId);
        const nestedRows = Array.isArray(cell.rows) ? cell.rows : [];
        if (nestedRows.length > 0) walkRows(nestedRows, depth + 1, cellScope);
      }
    }
  };
  walkRows(Array.isArray(layoutObject.rows) ? layoutObject.rows : [], 0, 'root');
  return map;
}

function resolveCellType(cell: Record<string, unknown>): 'module' | 'layout' {
  const raw = toText(cell.cellType).toLowerCase();
  if (raw === 'layout') return 'layout';
  if (raw === 'module') return 'module';
  const hasNested = Array.isArray(cell.rows) && cell.rows.length > 0;
  const hasModule = toText(cell.moduleType).length > 0;
  return hasNested && !hasModule ? 'layout' : 'module';
}

function normalizeCell(input: unknown, context: {
  rowId: string;
  depth: number;
  scope: string;
  rowIndex: number;
  cellIndex: number;
  existingMap: Map<string, string>;
  forceNewInstanceId: boolean;
  copyMode: CopyMode;
}): LayoutCell {
  const cell = isObject(input) ? input : {};
  const baseCellId = `cell-${context.depth}-${context.rowIndex + 1}-${context.cellIndex + 1}`;
  const cellId = toText(cell.id) || baseCellId;
  const key = `${context.scope}/row:${context.rowId}/cell:${cellId}`;
  const currentInstanceId = toText(cell.instanceId);
  const reusedInstanceId = context.forceNewInstanceId ? '' : context.existingMap.get(key) || '';
  const instanceId = context.forceNewInstanceId ? createInstanceId() : (currentInstanceId || reusedInstanceId || createInstanceId());
  const copyAsLayoutOnly = context.copyMode === 'layout';
  const cellType = resolveCellType(cell);
  const nestedRows = Array.isArray(cell.rows) ? cell.rows : [];

  const normalized: LayoutCell = {
    id: cellId,
    cellType,
    style: isObject(cell.style) ? cell.style : {},
    responsive: {
      ...(isObject(cell.responsive) ? cell.responsive : {}),
      desktopSpan: clampSpan(isObject(cell.responsive) ? cell.responsive.desktopSpan : undefined, 12),
      tabletSpan: clampSpan(isObject(cell.responsive) ? cell.responsive.tabletSpan : (isObject(cell.responsive) ? cell.responsive.desktopSpan : undefined), 12),
      mobileSpan: clampSpan(isObject(cell.responsive) ? cell.responsive.mobileSpan : undefined, 12),
    },
    bindings: copyAsLayoutOnly || cellType === 'layout' ? {} : (isObject(cell.bindings) ? cell.bindings : {}),
    slot: toNullableText(cell.slot) || '',
    actions: copyAsLayoutOnly || cellType === 'layout'
      ? []
      : (Array.isArray(cell.actions)
        ? cell.actions.filter((action) => isObject(action)).map((action) => ({ ...action as Record<string, unknown> }))
        : []),
    moduleType: copyAsLayoutOnly || cellType === 'layout' ? null : toNullableText(cell.moduleType),
    moduleConfig: copyAsLayoutOnly || cellType === 'layout' ? {} : (isObject(cell.moduleConfig) ? cell.moduleConfig : {}),
    params: copyAsLayoutOnly || cellType === 'layout' ? {} : (isObject(cell.params) ? cell.params : {}),
    instanceId,
  };
  if (cellType === 'layout' && context.depth < MAX_ROW_DEPTH) {
    normalized.rows = normalizeRows(nestedRows, {
      depth: context.depth + 1,
      scope: key,
      existingMap: context.existingMap,
      forceNewInstanceId: context.forceNewInstanceId,
      copyMode: context.copyMode,
    });
  } else {
    normalized.rows = [];
  }
  return normalized;
}

function normalizeRows(input: unknown[], context: {
  depth: number;
  scope: string;
  existingMap: Map<string, string>;
  forceNewInstanceId: boolean;
  copyMode: CopyMode;
}): LayoutRow[] {
  const rows = Array.isArray(input) ? input : [];
  return rows.map((rowInput, rowIndex) => {
    const row = isObject(rowInput) ? rowInput : {};
    const rowId = toText(row.id) || `row-${context.depth}-${rowIndex + 1}`;
    const normalizedRow: LayoutRow = {
      id: rowId,
      style: isObject(row.style) ? row.style : {},
      responsive: {
        ...(isObject(row.responsive) ? row.responsive : {}),
        widthMode: toText(isObject(row.responsive) ? row.responsive.widthMode : '') || 'full',
        contentWidthMode: toText(isObject(row.responsive) ? row.responsive.contentWidthMode : '') || 'inherit-page',
        contentAlign: toText(isObject(row.responsive) ? row.responsive.contentAlign : '') || 'inherit-page',
        gutterMode: toText(isObject(row.responsive) ? row.responsive.gutterMode : '') || 'inherit-page',
        cellGap: toText(isObject(row.responsive) ? row.responsive.cellGap : '') || '0px',
        verticalAlign: toText(isObject(row.responsive) ? row.responsive.verticalAlign : '') || 'top',
      },
      cells: [],
    };

    const directCells = Array.isArray(row.cells) ? row.cells : [];
    normalizedRow.cells = directCells.map((cell, cellIndex) => normalizeCell(cell, {
      rowId,
      depth: context.depth,
      scope: context.scope,
      rowIndex,
      cellIndex,
      existingMap: context.existingMap,
      forceNewInstanceId: context.forceNewInstanceId,
      copyMode: context.copyMode,
    }));

    return normalizedRow;
  });
}

export function normalizePageLayout(input: unknown, options: NormalizeLayoutOptions = {}): PageLayout {
  const source = isObject(input) ? input : {};
  const rows = Array.isArray(source.rows) ? source.rows : [];
  const existingMap = buildInstanceIdMap(options.existingLayout);
  const copyMode = options.copyMode || 'full';

  return {
    pageStyle: {
      ...(isObject(source.pageStyle) ? source.pageStyle : {}),
      backgroundColor: toText(isObject(source.pageStyle) ? source.pageStyle.backgroundColor : '') || '#f4f6f9',
      defaultContentWidthMode: toText(isObject(source.pageStyle) ? source.pageStyle.defaultContentWidthMode : '') || 'custom',
      defaultContentMaxWidth: toText(isObject(source.pageStyle) ? source.pageStyle.defaultContentMaxWidth : '') || '1280px',
      defaultContentAlign: toText(isObject(source.pageStyle) ? source.pageStyle.defaultContentAlign : '') || 'center',
      defaultRowGap: toText(isObject(source.pageStyle) ? source.pageStyle.defaultRowGap : '') || '0px',
      defaultHorizontalGutter: toText(isObject(source.pageStyle) ? source.pageStyle.defaultHorizontalGutter : '') || '16px',
      mobileHorizontalGutter: toText(isObject(source.pageStyle) ? source.pageStyle.mobileHorizontalGutter : '') || '12px',
    },
    style: isObject(source.style)
      ? source.style
      : (isObject(source.pageStyle) ? source.pageStyle : {}),
    responsive: isObject(source.responsive) ? source.responsive : {},
    rows: normalizeRows(rows, {
      depth: 0,
      scope: 'root',
      existingMap,
      forceNewInstanceId: options.forceNewInstanceId === true,
      copyMode,
    }),
  };
}

export function clonePageLayoutForCopy(layout: unknown, copyMode: CopyMode = 'full'): PageLayout {
  const cloned = normalizePageLayout(layout, {
    forceNewInstanceId: true,
    copyMode,
  });
  remapCopiedActionTargets(layout, cloned);
  return cloned;
}

const WRITABLE_ACTION_PARAMS: Record<string, Set<string>> = {
  'category-article-list': new Set(['categorySlug', 'q', 'page']),
  'article-detail': new Set(['articleSlug']),
  'resource-list': new Set(['resourceCategorySlug', 'q', 'page']),
};

function collectModuleCellsFromRows(rows: LayoutRow[], output: LayoutCell[] = [], depth = 0): LayoutCell[] {
  if (depth > MAX_ROW_DEPTH) {
    throw new PageBuilderPageError(400, `Layout depth exceeds maximum ${MAX_ROW_DEPTH}`);
  }
  for (const row of rows || []) {
    const cells = Array.isArray(row?.cells) ? row.cells : [];
    for (const cell of cells) {
      const cellType = toText(cell.cellType).toLowerCase() || (Array.isArray(cell.rows) && cell.rows.length > 0 ? 'layout' : 'module');
      const hasModule = Boolean(toText(cell.moduleType));
      const nestedRows = Array.isArray(cell.rows) ? cell.rows : [];
      const hasNested = nestedRows.length > 0;
      if (cellType === 'layout') {
        if (hasModule) {
          throw new PageBuilderPageError(400, `Layout cell ${cell.id} cannot contain moduleType`);
        }
        collectModuleCellsFromRows(nestedRows as LayoutRow[], output, depth + 1);
      } else {
        if (hasNested) {
          throw new PageBuilderPageError(400, `Module cell ${cell.id} cannot contain nested rows`);
        }
        output.push(cell);
      }
    }
  }
  return output;
}

export function validatePageLayoutActions(layout: unknown): PageLayout {
  const normalized = normalizePageLayout(layout);
  const cells = collectModuleCellsFromRows(normalized.rows);
  const byId = new Map(cells.map((cell) => [cell.instanceId, cell]));
  if (byId.size !== cells.length) {
    throw new PageBuilderPageError(400, 'Module instanceId must be unique within a page');
  }

  for (const source of cells) {
    for (const action of source.actions || []) {
      const kind = toText(action.kind).toUpperCase();
      if (kind === 'NAVIGATE') {
        const destination = isObject(action.destination) ? action.destination : {};
        const destinationType = toText(destination.type).toLowerCase();
        if (!['internal', 'external'].includes(destinationType)) {
          throw new PageBuilderPageError(400, `Action on ${source.instanceId} has invalid navigation destination`);
        }
        if (destinationType === 'external') {
          const url = toText(destination.url);
          try {
            const parsed = new URL(url);
            if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error();
          } catch {
            throw new PageBuilderPageError(400, `Action on ${source.instanceId} has unsafe external URL`);
          }
        }
        continue;
      }
      if (kind !== 'UPDATE_PARAMS') {
        throw new PageBuilderPageError(400, `Action on ${source.instanceId} has unsupported kind`);
      }
      const targetId = toText(action.targetInstanceId);
      const target = targetId ? byId.get(targetId) : null;
      if (!target) throw new PageBuilderPageError(400, `Action target ${targetId || '(missing)'} not found`);
      const writable = WRITABLE_ACTION_PARAMS[toText(target.moduleType)] || new Set<string>();
      const mapping = isObject(action.mapping) ? action.mapping : {};
      for (const [paramName, mappingRule] of Object.entries(mapping)) {
        if (!writable.has(paramName)) {
          throw new PageBuilderPageError(400, `Target ${target.instanceId} parameter ${paramName} is not writable`);
        }
        if (!isObject(mappingRule)) {
          throw new PageBuilderPageError(400, `Invalid mapping for ${target.instanceId}.${paramName}`);
        }
        if (paramName === 'page') {
          const constant = (mappingRule as any).constant;
          if (constant !== undefined && (!Number.isInteger(Number(constant)) || Number(constant) < 1)) {
            throw new PageBuilderPageError(400, `Target ${target.instanceId}.page must be a positive integer`);
          }
        }
      }
    }
  }
  return normalized;
}

function collectInstanceIdPairs(source: unknown, cloned: unknown): Map<string, string> {
  const pairs = new Map<string, string>();
  const sourceRows = isObject(source) && Array.isArray(source.rows) ? source.rows : [];
  const clonedRows = isObject(cloned) && Array.isArray(cloned.rows) ? cloned.rows : [];
  const walkRows = (leftRows: any[], rightRows: any[]) => {
    for (let rowIndex = 0; rowIndex < leftRows.length; rowIndex += 1) {
      const sourceRow = isObject(leftRows[rowIndex]) ? leftRows[rowIndex] : {};
      const clonedRow = isObject(rightRows[rowIndex]) ? rightRows[rowIndex] : {};
      const sourceCells = Array.isArray(sourceRow.cells) ? sourceRow.cells : [];
      const clonedCells = Array.isArray(clonedRow.cells) ? clonedRow.cells : [];
      for (let cellIndex = 0; cellIndex < sourceCells.length; cellIndex += 1) {
        const sourceCell = isObject(sourceCells[cellIndex]) ? sourceCells[cellIndex] : {};
        const clonedCell = isObject(clonedCells[cellIndex]) ? clonedCells[cellIndex] : {};
        const oldId = toText(sourceCell.instanceId);
        const newId = toText(clonedCell.instanceId);
        if (oldId && newId) pairs.set(oldId, newId);
        const sourceNested = Array.isArray(sourceCell.rows) ? sourceCell.rows : [];
        const clonedNested = Array.isArray(clonedCell.rows) ? clonedCell.rows : [];
        if (sourceNested.length > 0 && clonedNested.length > 0) {
          walkRows(sourceNested, clonedNested);
        }
      }
    }
  };
  walkRows(sourceRows, clonedRows);
  return pairs;
}

function remapCopiedActionTargets(source: unknown, cloned: PageLayout) {
  const pairs = collectInstanceIdPairs(source, cloned);
  const walkRows = (rows: LayoutRow[]) => {
    for (const row of rows || []) {
      for (const cell of Array.isArray(row.cells) ? row.cells : []) {
        if (Array.isArray(cell.actions)) {
          for (const action of cell.actions) {
            const target = toText(action.targetInstanceId);
            if (target && pairs.has(target)) action.targetInstanceId = pairs.get(target);
          }
        }
        if (Array.isArray(cell.rows) && cell.rows.length > 0) {
          walkRows(cell.rows);
        }
      }
    }
  };
  walkRows(cloned.rows || []);
}

function normalizeMedia(media: any) {
  if (!media) return null;
  const url = media?.url || media?.attributes?.url || media?.data?.attributes?.url || '';
  return {
    id: media?.id || media?.data?.id || null,
    name: media?.name || media?.attributes?.name || media?.data?.attributes?.name || '',
    url: url || '',
    mime: media?.mime || media?.attributes?.mime || media?.data?.attributes?.mime || '',
  };
}

function normalizePageRecord(row: PageRecord) {
  return {
    id: row.id,
    documentId: row.documentId || null,
    title: row.title || '',
    slug: row.slug || '',
    summary: row.summary || '',
    status: toPageStatus(row.status, 'draft'),
    isHome: row.isHome === true,
    isTemplate: row.isTemplate === true,
    templateName: row.templateName || '',
    layout: normalizePageLayout(row.layout),
    seoTitle: row.seoTitle || '',
    seoDescription: row.seoDescription || '',
    seoKeywords: row.seoKeywords || '',
    seoImage: normalizeMedia(row.seoImage),
    publishedAt: row.publishedAt || null,
    isDeleted: row.isDeleted === true,
    deletedAt: row.deletedAt || null,
    createdAt: row.createdAt || null,
    updatedAt: row.updatedAt || null,
  };
}

function extractPayload(input: any): Record<string, unknown> {
  if (isObject(input?.data)) return input.data;
  if (isObject(input)) return input;
  return {};
}

async function slugExists(tenantId: number | string, slug: string, ignoreId?: number) {
  if (!slug) return false;
  const rows = await strapi.db.query(PAGE_BUILDER_PAGE_UID).findMany({
    where: mergeTenantWhere({ slug }, tenantId),
    select: ['id'],
  });

  return (rows || []).some((item: any) => Number(item?.id || 0) !== Number(ignoreId || 0));
}

async function ensureUniqueSlug(params: { tenantId: number | string; slug: string; ignoreId?: number }) {
  if (!params.slug) {
    throw new PageBuilderPageError(400, 'slug is required');
  }
  if (!PAGE_SLUG_PATTERN.test(params.slug)) {
    throw new PageBuilderPageError(400, 'slug is invalid');
  }
  if (await slugExists(params.tenantId, params.slug, params.ignoreId)) {
    throw new PageBuilderPageError(409, 'Page slug already exists in this tenant');
  }
}

async function buildCopySlug(baseSlug: string, tenantId: number | string) {
  const normalizedBase = sanitizeSlug(baseSlug) || 'page-copy';
  let candidate = normalizedBase;
  let index = 2;

  while (await slugExists(tenantId, candidate)) {
    candidate = `${normalizedBase}-${index}`;
    index += 1;
    if (index > 1000) {
      throw new PageBuilderPageError(409, 'Could not generate unique slug for copied page');
    }
  }

  return candidate;
}

async function findPageByIdOrThrow(id: unknown, tenantId: number | string, options: { includeDeleted?: boolean } = {}) {
  const whereById = whereByParam(id);
  if (!whereById) {
    throw new PageBuilderPageError(404, 'Page not found');
  }

  const row = await strapi.db.query(PAGE_BUILDER_PAGE_UID).findOne({
    where: mergeTenantSoftDeleteWhere(whereById, tenantId, { includeDeleted: options.includeDeleted === true }),
    populate: {
      tenant: { select: ['id'] },
      seoImage: true,
    },
  });

  if (!row?.id) {
    throw new PageBuilderPageError(404, 'Page not found');
  }
  return row as PageRecord;
}

async function releaseOtherHomePages(pageId: number | null, tenantId: number | string) {
  const where = mergeTenantWhere({
    isHome: true,
    ...(pageId ? { id: { $ne: pageId } } : {}),
  }, tenantId);

  await strapi.db.query(PAGE_BUILDER_PAGE_UID).updateMany({
    where,
    data: { isHome: false },
  });
}

type MutationResult = {
  title: string;
  slug: string;
  summary: string | null;
  status: PageStatus;
  isHome: boolean;
  isTemplate: boolean;
  templateName: string | null;
  layout: PageLayout;
  seoTitle: string | null;
  seoDescription: string | null;
  seoKeywords: string | null;
  seoImage: unknown;
  publishedAt: string | null;
};

function toMutationData(
  payload: Record<string, unknown>,
  existing?: PageRecord,
  options: { forceStatus?: PageStatus; forcePublishedAt?: string | null; copyMode?: CopyMode; forceNewLayoutInstances?: boolean } = {},
): MutationResult {
  const resolvedTitle = toText(Object.prototype.hasOwnProperty.call(payload, 'title') ? payload.title : existing?.title);
  if (!resolvedTitle) {
    throw new PageBuilderPageError(400, 'title is required');
  }

  const rawSlug = Object.prototype.hasOwnProperty.call(payload, 'slug')
    ? payload.slug
    : (existing?.slug || resolvedTitle);
  const resolvedSlug = sanitizeSlug(rawSlug || resolvedTitle);
  if (!resolvedSlug) {
    throw new PageBuilderPageError(400, 'slug is required');
  }

  const fallbackStatus = toPageStatus(existing?.status, 'draft');
  const resolvedStatus = options.forceStatus || toPageStatus(
    Object.prototype.hasOwnProperty.call(payload, 'status') ? payload.status : existing?.status,
    fallbackStatus,
  );
  const isHome = toBoolean(
    Object.prototype.hasOwnProperty.call(payload, 'isHome') ? payload.isHome : existing?.isHome,
    false,
  );
  const isTemplate = toBoolean(
    Object.prototype.hasOwnProperty.call(payload, 'isTemplate') ? payload.isTemplate : existing?.isTemplate,
    false,
  );
  const templateName = toNullableText(
    Object.prototype.hasOwnProperty.call(payload, 'templateName')
      ? payload.templateName
      : existing?.templateName,
  );

  const hasLayoutPayload = Object.prototype.hasOwnProperty.call(payload, 'layout');
  const layoutSource = hasLayoutPayload ? payload.layout : existing?.layout;
  const layout = normalizePageLayout(layoutSource, {
    existingLayout: existing?.layout,
    forceNewInstanceId: options.forceNewLayoutInstances === true,
    copyMode: options.copyMode || 'full',
  });
  validatePageLayoutActions(layout);

  let publishedAt = toNullableText(
    Object.prototype.hasOwnProperty.call(payload, 'publishedAt') ? payload.publishedAt : existing?.publishedAt,
  );

  if (options.forcePublishedAt !== undefined) {
    publishedAt = options.forcePublishedAt;
  } else if (resolvedStatus === 'published' && !publishedAt) {
    publishedAt = new Date().toISOString();
  } else if (resolvedStatus !== 'published') {
    publishedAt = null;
  }

  return {
    title: resolvedTitle,
    slug: resolvedSlug,
    summary: toNullableText(Object.prototype.hasOwnProperty.call(payload, 'summary') ? payload.summary : existing?.summary),
    status: resolvedStatus,
    isHome,
    isTemplate,
    templateName,
    layout,
    seoTitle: toNullableText(Object.prototype.hasOwnProperty.call(payload, 'seoTitle') ? payload.seoTitle : existing?.seoTitle),
    seoDescription: toNullableText(Object.prototype.hasOwnProperty.call(payload, 'seoDescription') ? payload.seoDescription : existing?.seoDescription),
    seoKeywords: toNullableText(Object.prototype.hasOwnProperty.call(payload, 'seoKeywords') ? payload.seoKeywords : existing?.seoKeywords),
    seoImage: Object.prototype.hasOwnProperty.call(payload, 'seoImage') ? payload.seoImage : (existing?.seoImage ?? null),
    publishedAt,
  };
}

function buildQueryWhere(query: any) {
  const q = toText(query?.q).toLowerCase();
  const status = toText(query?.status).toLowerCase();
  const showTemplates = toText(query?.templates).toLowerCase();
  const whereClauses: Array<Record<string, unknown>> = [];

  if (q) {
    whereClauses.push({
      $or: [
        { title: { $containsi: q } },
        { slug: { $containsi: q } },
        { summary: { $containsi: q } },
        { templateName: { $containsi: q } },
      ],
    });
  }
  if (status && status !== 'all') {
    whereClauses.push({ status });
  }
  if (showTemplates === 'only') {
    whereClauses.push({ isTemplate: true });
  } else if (showTemplates === 'exclude') {
    whereClauses.push({ isTemplate: false });
  }

  if (toText(query?.isHome).toLowerCase() === 'true') {
    whereClauses.push({ isHome: true });
  }

  if (whereClauses.length === 0) return {};
  if (whereClauses.length === 1) return whereClauses[0];
  return { $and: whereClauses };
}

export async function listPageBuilderPages(query: any, tenantId: number | string) {
  const page = toPositiveInt(query?.pagination?.page ?? query?.page, 1);
  const pageSize = Math.min(MAX_PAGE_SIZE, toPositiveInt(query?.pagination?.pageSize ?? query?.pageSize, DEFAULT_PAGE_SIZE));
  const offset = (page - 1) * pageSize;
  const where = mergeTenantSoftDeleteWhere(buildQueryWhere(query), tenantId, query);

  const [rows, total] = await Promise.all([
    strapi.db.query(PAGE_BUILDER_PAGE_UID).findMany({
      where,
      offset,
      limit: pageSize,
      orderBy: [{ isHome: 'desc' }, { updatedAt: 'desc' }, { id: 'desc' }],
      populate: {
        seoImage: true,
      },
    }),
    strapi.db.query(PAGE_BUILDER_PAGE_UID).count({ where }),
  ]);

  return {
    data: (rows || []).map((item: PageRecord) => normalizePageRecord(item)),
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

export async function getPageBuilderPageDetail(id: unknown, tenantId: number | string) {
  const page = await findPageByIdOrThrow(id, tenantId, { includeDeleted: true });
  return { data: normalizePageRecord(page), meta: {} };
}

export async function createPageBuilderPage(body: any, tenantId: number | string) {
  const payload = extractPayload(body);
  const normalized = toMutationData(payload);
  await ensureUniqueSlug({ tenantId, slug: normalized.slug });

  const created = await strapi.db.query(PAGE_BUILDER_PAGE_UID).create({
    data: {
      tenant: tenantId,
      ...normalized,
      isDeleted: false,
    },
    populate: {
      seoImage: true,
    },
  });

  if (normalized.isHome) {
    await releaseOtherHomePages(Number(created?.id || 0), tenantId);
  }

  return { data: normalizePageRecord(created as PageRecord), meta: {} };
}

export async function updatePageBuilderPage(id: unknown, body: any, tenantId: number | string) {
  const existing = await findPageByIdOrThrow(id, tenantId, { includeDeleted: false });
  const payload = extractPayload(body);
  const normalized = toMutationData(payload, existing);
  await ensureUniqueSlug({ tenantId, slug: normalized.slug, ignoreId: Number(existing.id) });

  const updated = await strapi.db.query(PAGE_BUILDER_PAGE_UID).update({
    where: { id: Number(existing.id) },
    data: {
      tenant: tenantId,
      ...normalized,
    },
    populate: {
      seoImage: true,
    },
  });

  if (normalized.isHome) {
    await releaseOtherHomePages(Number(existing.id), tenantId);
  }

  return { data: normalizePageRecord(updated as PageRecord), meta: {} };
}

export async function deletePageBuilderPage(id: unknown, tenantId: number | string, userId?: number | null, reason?: string | null) {
  const existing = await findPageByIdOrThrow(id, tenantId, { includeDeleted: false });
  const deleted = await strapi.db.query(PAGE_BUILDER_PAGE_UID).update({
    where: { id: Number(existing.id) },
    data: {
      ...buildSoftDeleteData(userId || null),
      deleteReason: toNullableText(reason),
      isHome: false,
    },
    populate: {
      seoImage: true,
    },
  });

  return { data: normalizePageRecord(deleted as PageRecord), meta: {} };
}

export async function publishPageBuilderPage(id: unknown, tenantId: number | string) {
  const existing = await findPageByIdOrThrow(id, tenantId, { includeDeleted: false });
  const updated = await strapi.db.query(PAGE_BUILDER_PAGE_UID).update({
    where: { id: Number(existing.id) },
    data: {
      status: 'published',
      publishedAt: new Date().toISOString(),
    },
    populate: {
      seoImage: true,
    },
  });

  return { data: normalizePageRecord(updated as PageRecord), meta: {} };
}

export async function draftPageBuilderPage(id: unknown, tenantId: number | string) {
  const existing = await findPageByIdOrThrow(id, tenantId, { includeDeleted: false });
  const updated = await strapi.db.query(PAGE_BUILDER_PAGE_UID).update({
    where: { id: Number(existing.id) },
    data: {
      status: 'draft',
      publishedAt: null,
    },
    populate: {
      seoImage: true,
    },
  });

  return { data: normalizePageRecord(updated as PageRecord), meta: {} };
}

export async function templatePageBuilderPage(id: unknown, body: any, tenantId: number | string) {
  const existing = await findPageByIdOrThrow(id, tenantId, { includeDeleted: false });
  const payload = extractPayload(body);
  const templateName = toNullableText(payload.templateName) || toText(existing.title) || 'Template';

  const updated = await strapi.db.query(PAGE_BUILDER_PAGE_UID).update({
    where: { id: Number(existing.id) },
    data: {
      isTemplate: true,
      templateName,
    },
    populate: {
      seoImage: true,
    },
  });

  return { data: normalizePageRecord(updated as PageRecord), meta: {} };
}

export async function listPageBuilderTemplates(tenantId: number | string) {
  const [rows, total] = await Promise.all([
    strapi.db.query(PAGE_BUILDER_PAGE_UID).findMany({
      where: mergeTenantSoftDeleteWhere({ isTemplate: true }, tenantId, { includeDeleted: false }),
      populate: { seoImage: true },
      orderBy: [{ templateName: 'asc' }, { title: 'asc' }, { id: 'desc' }],
      limit: 100,
    }),
    strapi.db.query(PAGE_BUILDER_PAGE_UID).count({
      where: mergeTenantSoftDeleteWhere({ isTemplate: true }, tenantId, { includeDeleted: false }),
    }),
  ]);

  return {
    data: (rows || []).map((item: PageRecord) => normalizePageRecord(item)),
    meta: { pagination: { page: 1, pageSize: 100, pageCount: 1, total } },
  };
}

export async function createPageBuilderTemplate(body: any, tenantId: number | string) {
  const payload = extractPayload(body);
  return createPageBuilderPage({
    data: {
      ...payload,
      isTemplate: true,
      status: 'draft',
      isHome: false,
    },
  }, tenantId);
}

export async function copyPageBuilderPage(id: unknown, body: any, tenantId: number | string) {
  const source = await findPageByIdOrThrow(id, tenantId, { includeDeleted: false });
  const payload = extractPayload(body);
  const copyMode: CopyMode = toText(payload.copyMode || payload.mode).toLowerCase() === 'layout' ? 'layout' : 'full';
  const title = toText(payload.title) || `${toText(source.title) || 'Page'} Copy`;
  const requestedSlug = sanitizeSlug(payload.slug || `${toText(source.slug) || slugify(title)}-copy`);
  const slug = await buildCopySlug(requestedSlug || `${slugify(title)}-copy`, tenantId);
  const nowIso = new Date().toISOString();

  const created = await strapi.db.query(PAGE_BUILDER_PAGE_UID).create({
    data: {
      tenant: tenantId,
      title,
      slug,
      summary: toNullableText(payload.summary ?? source.summary),
      status: toPageStatus(payload.status, 'draft'),
      isHome: false,
      isTemplate: toBoolean(payload.isTemplate, source.isTemplate === true),
      templateName: toNullableText(payload.templateName ?? source.templateName),
      layout: clonePageLayoutForCopy(source.layout, copyMode),
      seoTitle: toNullableText(payload.seoTitle ?? source.seoTitle),
      seoDescription: toNullableText(payload.seoDescription ?? source.seoDescription),
      seoKeywords: toNullableText(payload.seoKeywords ?? source.seoKeywords),
      seoImage: Object.prototype.hasOwnProperty.call(payload, 'seoImage') ? payload.seoImage : (source.seoImage ?? null),
      publishedAt: toPageStatus(payload.status, 'draft') === 'published' ? nowIso : null,
      isDeleted: false,
    },
    populate: {
      seoImage: true,
    },
  });

  return { data: normalizePageRecord(created as PageRecord), meta: {} };
}

export async function getPublicPageBuilderPageBySlug(slug: unknown, tenantId: number | string) {
  const normalizedSlug = sanitizeSlug(slug);
  if (!normalizedSlug) {
    throw new PageBuilderPageError(404, 'Page not found');
  }

  const row = await strapi.db.query(PAGE_BUILDER_PAGE_UID).findOne({
    where: mergeTenantSoftDeleteWhere({
      slug: normalizedSlug,
      status: 'published',
    }, tenantId, { includeDeleted: false }),
    populate: {
      seoImage: true,
    },
  });

  if (!row?.id) {
    throw new PageBuilderPageError(404, 'Page not found');
  }

  return { data: normalizePageRecord(row as PageRecord), meta: {} };
}

export async function getPublicPageBuilderHome(tenantId: number | string) {
  const row = await strapi.db.query(PAGE_BUILDER_PAGE_UID).findOne({
    where: mergeTenantSoftDeleteWhere({
      isHome: true,
      status: 'published',
    }, tenantId, { includeDeleted: false }),
    populate: {
      seoImage: true,
    },
    orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
  });

  if (!row?.id) {
    throw new PageBuilderPageError(404, 'Home page not found');
  }

  return { data: normalizePageRecord(row as PageRecord), meta: {} };
}

export async function getAuthenticatedUserIdFromContext(ctx: any): Promise<number | null> {
  const stateUserId = parseOptionalPositiveInt(ctx.state?.user?.id);
  if (stateUserId) return stateUserId;

  try {
    const authHeader = ctx.request?.headers?.authorization || ctx.request?.header?.authorization || '';
    const token = typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
      ? authHeader.slice(7).trim()
      : '';
    if (!token) return null;

    const jwtService = strapi.plugin('users-permissions')?.service('jwt');
    if (!jwtService) return null;
    const decoded = await jwtService.verify(token);
    return parseOptionalPositiveInt(decoded?.id);
  } catch {
    return null;
  }
}
