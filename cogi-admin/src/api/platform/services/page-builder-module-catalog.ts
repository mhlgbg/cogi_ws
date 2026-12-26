type RegistryDefinition = {
  code: string;
  name: string;
  description: string;
  icon: string;
  group: string;
  version: string;
  contractVersion: number;
  schemaVersion: number;
  configSchema: Record<string, unknown>;
  parameterSchema: Record<string, unknown>;
  defaultConfig: Record<string, unknown>;
  defaultParams?: Record<string, unknown>;
};

export const PAGE_BUILDER_MODULE_CATALOG: RegistryDefinition[] = [
  { code: 'custom-html', name: 'Custom HTML', description: 'Hiển thị HTML tùy chỉnh hoặc Shared HTML đã publish.', icon: 'cilCode', group: 'Nội dung tĩnh', version: '1.0.0', contractVersion: 1, schemaVersion: 1, configSchema: { source: { type: 'enum', enum: ['inline', 'shared'], default: 'inline' }, html: { type: 'html', default: '' }, sharedCode: { type: 'slug', requiredIf: { source: 'shared' } } }, parameterSchema: {}, defaultConfig: { source: 'inline', html: '', sharedCode: '' } },
  { code: 'menu', name: 'Menu', description: 'Menu đa cấp với nguồn inline, tenant config hoặc Shared Menu.', icon: 'cilMenu', group: 'Điều hướng', version: '1.0.0', contractVersion: 1, schemaVersion: 1, configSchema: { source: { type: 'enum', enum: ['inline', 'tenant-config', 'shared'], default: 'inline' }, configKey: { type: 'string', default: 'menuJournal' }, sharedCode: { type: 'slug', requiredIf: { source: 'shared' } }, inlineItems: { type: 'json', default: [] }, layout: { type: 'enum', enum: ['horizontal', 'vertical'], default: 'horizontal' }, align: { type: 'enum', enum: ['left', 'center', 'right'], default: 'left' }, maxWidth: { type: 'string', default: '1280px' }, sticky: { type: 'boolean', default: false }, showHomeIcon: { type: 'boolean', default: false }, showAccount: { type: 'boolean', default: false }, backgroundColor: { type: 'color', default: '#16458b' }, textColor: { type: 'color', default: '#ffffff' }, hoverBackgroundColor: { type: 'color', default: '#2563eb' }, hoverTextColor: { type: 'color', default: '#ffffff' }, submenuBackgroundColor: { type: 'color', default: '#ffffff' }, submenuTextColor: { type: 'color', default: '#16458b' }, itemHeight: { type: 'string', default: '48px' }, itemSpacing: { type: 'string', default: '16px' }, fontSize: { type: 'string', default: '14px' }, fontWeight: { type: 'string', default: '600' } }, parameterSchema: {}, defaultConfig: { source: 'inline', configKey: 'menuJournal', sharedCode: '', inlineItems: [], layout: 'horizontal', align: 'left', maxWidth: '1280px', sticky: false, showHomeIcon: false, showAccount: false, backgroundColor: '#16458b', textColor: '#ffffff', hoverBackgroundColor: '#2563eb', hoverTextColor: '#ffffff', submenuBackgroundColor: '#ffffff', submenuTextColor: '#16458b', itemHeight: '48px', itemSpacing: '16px', fontSize: '14px', fontWeight: '600' } },
  { code: 'image', name: 'Image', description: 'Hiển thị ảnh từ cấu hình inline hoặc Shared Image.', icon: 'cilImage', group: 'Media', version: '1.0.0', contractVersion: 1, schemaVersion: 1, configSchema: { source: { type: 'enum', enum: ['inline', 'shared'], default: 'inline' }, sharedCode: { type: 'slug', requiredIf: { source: 'shared' } }, media: { type: 'json', default: null }, url: { type: 'url', default: '' }, title: { type: 'string', default: '' }, alt: { type: 'string', default: '' }, caption: { type: 'string', default: '' }, objectFit: { type: 'enum', enum: ['cover', 'contain', 'fill', 'none'], default: 'contain' }, objectPosition: { type: 'enum', enum: ['center', 'top', 'bottom', 'left', 'right'], default: 'center' }, align: { type: 'enum', enum: ['left', 'center', 'right'], default: 'center' }, width: { type: 'string', default: '100%' }, maxWidth: { type: 'string', default: '' }, aspectRatio: { type: 'enum', enum: ['auto', '1:1', '4:3', '16:9', '3:1', '4:1', 'custom'], default: 'auto' }, customAspectRatio: { type: 'string', default: '' }, borderRadius: { type: 'string', default: '0px' }, showTitle: { type: 'boolean', default: false }, showCaption: { type: 'boolean', default: false }, link: { type: 'url', default: '' }, openInNewTab: { type: 'boolean', default: false }, lazy: { type: 'boolean', default: true } }, parameterSchema: { fileAssetUrl: { type: 'url', allowedSources: ['fixed'], writable: false } }, defaultConfig: { source: 'inline', sharedCode: '', media: null, url: '', title: '', alt: '', caption: '', objectFit: 'contain', objectPosition: 'center', align: 'center', width: '100%', maxWidth: '', aspectRatio: 'auto', customAspectRatio: '', borderRadius: '0px', showTitle: false, showCaption: false, link: '', openInNewTab: false, lazy: true } },
  { code: 'image-slider', name: 'Image Slider', description: 'Slider ảnh từ cấu hình inline hoặc Shared Slider.', icon: 'cilCarousel', group: 'Media', version: '1.0.0', contractVersion: 1, schemaVersion: 1, configSchema: { source: { type: 'enum', enum: ['inline', 'shared'], default: 'inline' }, sharedCode: { type: 'slug', requiredIf: { source: 'shared' } }, items: { type: 'json', default: [] }, width: { type: 'string', default: '100%' }, maxWidth: { type: 'string', default: '' }, align: { type: 'enum', enum: ['left', 'center', 'right'], default: 'center' }, aspectRatio: { type: 'enum', enum: ['auto', '1:1', '4:3', '16:9', '3:1', '4:1', 'custom'], default: '3:1' }, customAspectRatio: { type: 'string', default: '' }, objectFit: { type: 'enum', enum: ['cover', 'contain', 'fill', 'none'], default: 'cover' }, objectPosition: { type: 'enum', enum: ['center', 'top', 'bottom', 'left', 'right'], default: 'center' }, borderRadius: { type: 'string', default: '0px' }, autoplay: { type: 'boolean', default: true }, pauseOnHover: { type: 'boolean', default: true }, pauseOnFocus: { type: 'boolean', default: true }, showArrows: { type: 'boolean', default: true }, showDots: { type: 'boolean', default: true }, showTitle: { type: 'boolean', default: false }, showCaption: { type: 'boolean', default: false }, transition: { type: 'enum', enum: ['slide', 'fade'], default: 'slide' }, overlayOpacity: { type: 'integer', default: 0, min: 0, max: 100 }, titleColor: { type: 'color', default: '#ffffff' }, arrowColor: { type: 'color', default: '#ffffff' }, dotColor: { type: 'color', default: '#ffffff' }, showPlayPauseButton: { type: 'boolean', default: true }, playPauseButtonSize: { type: 'integer', default: 24, min: 16, max: 48 }, playPauseButtonOffset: { type: 'integer', default: 12, min: 0, max: 48 }, playPausePlayingBgColor: { type: 'color', default: '#dc2626' }, playPausePausedBgColor: { type: 'color', default: '#64748b' }, playPauseIconColor: { type: 'color', default: '#ffffff' }, loop: { type: 'boolean', default: true }, interval: { type: 'integer', default: 4000, min: 1000, max: 30000 } }, parameterSchema: {}, defaultConfig: { source: 'inline', sharedCode: '', items: [], width: '100%', maxWidth: '', align: 'center', aspectRatio: '3:1', customAspectRatio: '', objectFit: 'cover', objectPosition: 'center', borderRadius: '0px', autoplay: true, pauseOnHover: true, pauseOnFocus: true, showArrows: true, showDots: true, showTitle: false, showCaption: false, transition: 'slide', overlayOpacity: 0, titleColor: '#ffffff', arrowColor: '#ffffff', dotColor: '#ffffff', showPlayPauseButton: true, playPauseButtonSize: 24, playPauseButtonOffset: 12, playPausePlayingBgColor: '#dc2626', playPausePausedBgColor: '#64748b', playPauseIconColor: '#ffffff', loop: true, interval: 4000 } },
  { code: 'category-article-list', name: 'Article List', description: 'Danh sách bài viết với nhiều chế độ hiển thị và điều hướng cấu hình.', icon: 'cilList', group: 'Nội dung động', version: '1.0.0', contractVersion: 1, schemaVersion: 1, configSchema: { displayMode: { type: 'enum', enum: ['featured', 'list', 'text-list', 'grid'], default: 'list' }, pageSize: { type: 'integer', default: 10, min: 1, max: 100 }, showSearch: { type: 'boolean', default: true }, showPagination: { type: 'boolean', default: true }, showModuleTitle: { type: 'boolean', default: false }, showCover: { type: 'boolean', default: true }, showSummary: { type: 'boolean', default: true } }, parameterSchema: { categorySlug: { type: 'slug', allowedSources: ['fixed', 'route', 'pageQuery', 'instanceQuery'], writable: true }, q: { type: 'string', default: '', maxLength: 200, allowedSources: ['instanceQuery'], writable: true }, page: { type: 'integer', default: 1, min: 1, allowedSources: ['instanceQuery'], writable: true } }, defaultConfig: { displayMode: 'list', pageSize: 10, showSearch: true, showPagination: true, showModuleTitle: false, showCover: true, showSummary: true }, defaultParams: { categorySlug: '', q: '', page: 1 } },
  { code: 'article-detail', name: 'Article Detail', description: 'Hiển thị chi tiết bài viết từ API Article.', icon: 'cilNotes', group: 'Nội dung động', version: '1.0.0', contractVersion: 1, schemaVersion: 1, configSchema: { showTitle: { type: 'boolean', default: true }, showPublishedAt: { type: 'boolean', default: true }, showUpdatedAt: { type: 'boolean', default: false }, showAuthor: { type: 'boolean', default: false }, showCategory: { type: 'boolean', default: false }, showSummary: { type: 'boolean', default: false }, showCover: { type: 'boolean', default: false }, showContent: { type: 'boolean', default: true } }, parameterSchema: { articleSlug: { type: 'slug', required: true, allowedSources: ['fixed', 'route', 'pageQuery', 'instanceQuery'], writable: true } }, defaultConfig: { showTitle: true, showPublishedAt: true, showUpdatedAt: false, showAuthor: false, showCategory: false, showSummary: false, showCover: false, showContent: true }, defaultParams: { articleSlug: '' } },
  { code: 'resource-list', name: 'Resource List', description: 'Danh sách tài nguyên công khai.', icon: 'cilFolder', group: 'Nội dung động', version: '1.0.0', contractVersion: 1, schemaVersion: 1, configSchema: { pageSize: { type: 'integer', default: 10, min: 1, max: 100 } }, parameterSchema: { resourceCategorySlug: { type: 'slug', allowedSources: ['fixed', 'route', 'pageQuery', 'instanceQuery'], writable: true }, q: { type: 'string', default: '', maxLength: 200, allowedSources: ['instanceQuery'], writable: true }, page: { type: 'integer', default: 1, min: 1, allowedSources: ['instanceQuery'], writable: true } }, defaultConfig: { pageSize: 10 } },
];

type LayoutCell = {
  id?: string;
  instanceId?: string;
  moduleType?: string;
  moduleConfig?: Record<string, unknown>;
  params?: Record<string, unknown>;
};

function text(value: unknown): string {
  return value === null || value === undefined ? '' : String(value).trim();
}

function collectCells(layout: unknown): LayoutCell[] {
  if (!layout || typeof layout !== 'object') return [];
  const root = layout as Record<string, unknown>;
  const rows = Array.isArray(root.rows) ? root.rows : [];
  const result: LayoutCell[] = [];
  const walkRows = (inputRows: unknown[]) => {
    for (const rowValue of inputRows) {
      if (!rowValue || typeof rowValue !== 'object') continue;
      const row = rowValue as Record<string, unknown>;
      if (!Array.isArray(row.cells)) continue;
      for (const cellValue of row.cells) {
        if (!cellValue || typeof cellValue !== 'object') continue;
        const cell = cellValue as LayoutCell & { rows?: unknown[] };
        result.push(cell);
        if (Array.isArray(cell.rows) && cell.rows.length > 0) walkRows(cell.rows);
      }
    }
  };
  walkRows(rows);
  return result;
}

export async function getPageBuilderModuleCatalog(query: any) {
  const search = text(query?.q).toLowerCase();
  const group = text(query?.group);
  const code = text(query?.code).toLowerCase();
  const pages = await strapi.db.query('api::page-builder-page.page-builder-page').findMany({
    where: {
      isDeleted: { $ne: true },
    },
    select: ['id', 'documentId', 'title', 'slug', 'status', 'isTemplate', 'layout', 'isDeleted'],
    populate: {
      tenant: { select: ['id', 'name', 'code'] },
    },
  });

  const stats = new Map<string, {
    tenantIds: Set<number>;
    pageIds: Set<string>;
    instanceCount: number;
    draftPages: number;
    publishedPages: number;
    templates: number;
    archivedPages: number;
    details: Array<{ tenantId: number; tenantName: string; tenantCode: string; pageId: number; documentId: string; pageTitle: string; pageSlug: string; pageStatus: string; isTemplate: boolean; instanceId: string }>;
  }>();

  for (const definition of PAGE_BUILDER_MODULE_CATALOG) {
    stats.set(definition.code, {
      tenantIds: new Set(),
      pageIds: new Set(),
      instanceCount: 0,
      draftPages: 0,
      publishedPages: 0,
      templates: 0,
      archivedPages: 0,
      details: [],
    });
  }

  const uniquePages = new Map<string, any>();
  for (const page of pages || []) {
    if (!page?.tenant?.id) continue;
    const documentId = text(page.documentId) || String(page.id);
    const key = `${Number(page.tenant.id)}:${documentId}`;
    const existing = uniquePages.get(key);
    const status = text(page.status).toLowerCase() || 'draft';
    if (!existing || (status === 'published' && text(existing.status).toLowerCase() !== 'published')) {
      uniquePages.set(key, page);
    }
  }

  for (const page of Array.from(uniquePages.values())) {
    if (!page?.tenant?.id) continue;
    const pageId = Number(page.id);
    const documentId = text(page.documentId) || String(pageId);
    const pageKey = documentId;
    const status = text(page.status).toLowerCase() || 'draft';
    const isTemplate = page.isTemplate === true;
    const tenantId = Number(page.tenant.id);
    for (const cell of collectCells(page.layout)) {
      const moduleCode = text(cell.moduleType).toLowerCase();
      if (!moduleCode || !stats.has(moduleCode)) continue;
      const entry = stats.get(moduleCode)!;
      entry.tenantIds.add(tenantId);
      entry.pageIds.add(pageKey);
      entry.instanceCount += 1;
      if (isTemplate) entry.templates += 1;
      if (status === 'published') entry.publishedPages += 1;
      else if (status === 'archived') entry.archivedPages += 1;
      else entry.draftPages += 1;
      entry.details.push({
        tenantId,
        tenantName: text(page.tenant.name),
        tenantCode: text(page.tenant.code),
        pageId,
        documentId,
        pageTitle: text(page.title),
        pageSlug: text(page.slug),
        pageStatus: status,
        isTemplate,
        instanceId: text(cell.instanceId) || text(cell.id),
      });
    }
  }

  const data = PAGE_BUILDER_MODULE_CATALOG
    .filter((definition) => {
      if (code && definition.code.toLowerCase() !== code) return false;
      if (group && definition.group !== group) return false;
      if (!search) return true;
      return [definition.code, definition.name, definition.description, definition.group]
        .some((value) => value.toLowerCase().includes(search));
    })
    .map((definition) => {
      const entry = stats.get(definition.code)!;
      return {
        ...definition,
        usage: {
          tenantCount: entry.tenantIds.size,
          pageCount: entry.pageIds.size,
          instanceCount: entry.instanceCount,
          draftPageCount: entry.draftPages,
          publishedPageCount: entry.publishedPages,
          archivedPageCount: entry.archivedPages,
          templateCount: entry.templates,
        },
      };
    });

  const detailCode = code;
  if (detailCode) {
    const definition = PAGE_BUILDER_MODULE_CATALOG.find((item) => item.code === detailCode);
    if (!definition) return { data: [], detail: null, meta: { total: 0 } };
    const entry = stats.get(definition.code)!;
    return {
      data,
      detail: {
        ...definition,
        usage: {
          tenantCount: entry.tenantIds.size,
          pageCount: entry.pageIds.size,
          instanceCount: entry.instanceCount,
          draftPageCount: entry.draftPages,
          publishedPageCount: entry.publishedPages,
          archivedPageCount: entry.archivedPages,
          templateCount: entry.templates,
        },
        tenants: (() => {
          const tenantMap = new Map<number, any>();
          for (const detail of entry.details) {
            if (!tenantMap.has(detail.tenantId)) {
              tenantMap.set(detail.tenantId, {
                tenantId: detail.tenantId,
                tenantName: detail.tenantName,
                tenantCode: detail.tenantCode,
                pages: [],
                instanceCount: 0,
              });
            }
            const tenant = tenantMap.get(detail.tenantId);
            let page = tenant.pages.find((item: any) => item.documentId === detail.documentId);
            if (!page) {
              page = {
                pageId: detail.pageId,
                documentId: detail.documentId,
                title: detail.pageTitle,
                slug: detail.pageSlug,
                status: detail.pageStatus,
                isTemplate: detail.isTemplate,
                instances: [],
              };
              tenant.pages.push(page);
            }
            page.instances.push(detail.instanceId);
            tenant.instanceCount += 1;
          }
          return Array.from(tenantMap.values());
        })(),
      },
      meta: { total: data.length },
    };
  }

  return { data, detail: null, meta: { total: data.length } };
}
