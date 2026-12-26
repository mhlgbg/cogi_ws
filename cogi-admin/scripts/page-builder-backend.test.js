const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

function loadTsModule(filePath, stubs = {}) {
  const source = fs.readFileSync(filePath, 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
    fileName: filePath,
  }).outputText;

  const module = { exports: {} };
  const localRequire = (request) => {
    if (Object.prototype.hasOwnProperty.call(stubs, request)) {
      return stubs[request];
    }
    return require(request);
  };
  const wrapper = new Function('require', 'module', 'exports', '__filename', '__dirname', transpiled);
  wrapper(localRequire, module, module.exports, filePath, path.dirname(filePath));
  return module.exports;
}

const routesPath = path.join(__dirname, '..', 'src', 'api', 'page-builder-page', 'routes', 'page-builder-page.ts');
const servicePath = path.join(__dirname, '..', 'src', 'api', 'page-builder-page', 'services', 'page-builder-page.ts');
const tenantScopePath = path.join(__dirname, '..', 'src', 'utils', 'tenant-scope.ts');

test('nested populate object resolves relation names instead of [object Object]', () => {
  const tenantScope = loadTsModule(tenantScopePath);
  assert.deepEqual(
    tenantScope.normalizePopulateInput({
      cover: { fields: ['url'] },
      author: { fields: ['name'] },
      category: { fields: ['name', 'slug'] },
    }),
    ['cover', 'author', 'category'],
  );
});

test('page builder routes expose management and public endpoints', async () => {
  const routeModule = loadTsModule(routesPath);
  const routes = routeModule.default.routes;
  const routeKeys = new Set(routes.map((item) => `${item.method} ${item.path}`));

  const required = [
    'GET /page-builder/templates',
    'POST /page-builder/templates',
    'GET /page-builder/pages',
    'POST /page-builder/pages',
    'GET /page-builder/pages/:id',
    'PUT /page-builder/pages/:id',
    'DELETE /page-builder/pages/:id',
    'POST /page-builder/pages/:id/publish',
    'POST /page-builder/pages/:id/draft',
    'POST /page-builder/pages/:id/copy',
    'POST /page-builder/pages/:id/template',
    'GET /public/page-builder/pages/:slug',
    'GET /public/page-builder/pages/home',
  ];

  for (const key of required) {
    assert.equal(routeKeys.has(key), true, `Missing route ${key}`);
  }

  const securedRoutes = routes.filter((item) => item.path.startsWith('/page-builder/pages'));
  for (const route of securedRoutes) {
    assert.equal(route.config?.policies?.[0]?.config?.key, 'page-builder.manage');
  }
});

test('layout normalization keeps existing instanceId and fills missing values', async () => {
  const serviceModule = loadTsModule(servicePath, {
    '../../../utils/soft-delete': {
      buildSoftDeleteData: () => ({}),
      mergeTenantSoftDeleteWhere: (where) => where,
    },
    '../../../utils/tenant-scope': {
      mergeTenantWhere: (where) => where,
      parseOptionalPositiveInt: (value) => {
        const parsed = Number(value);
        return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
      },
      toText: (value) => (value === null || value === undefined ? '' : String(value).trim()),
      whereByParam: () => ({ id: 1 }),
    },
  });

  const { normalizePageLayout } = serviceModule;
  const existing = {
    pageStyle: {},
    rows: [
      {
        id: 'hero',
        cells: [
          { id: 'main', instanceId: 'm-existing' },
        ],
      },
    ],
  };

  const incoming = {
    rows: [
      {
        id: 'hero',
        cells: [
          { id: 'main', moduleType: 'menu' },
          { id: 'secondary', moduleType: 'html' },
        ],
      },
    ],
  };

  const normalized = normalizePageLayout(incoming, { existingLayout: existing });
  assert.equal(normalized.rows[0].cells[0].instanceId, 'm-existing');
  assert.equal(typeof normalized.rows[0].cells[1].instanceId, 'string');
  assert.equal(normalized.rows[0].cells[1].instanceId.length > 3, true);
});

test('copy layout assigns new instance ids and supports layout-only mode', async () => {
  const serviceModule = loadTsModule(servicePath, {
    '../../../utils/soft-delete': {
      buildSoftDeleteData: () => ({}),
      mergeTenantSoftDeleteWhere: (where) => where,
    },
    '../../../utils/tenant-scope': {
      mergeTenantWhere: (where) => where,
      parseOptionalPositiveInt: (value) => {
        const parsed = Number(value);
        return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
      },
      toText: (value) => (value === null || value === undefined ? '' : String(value).trim()),
      whereByParam: () => ({ id: 1 }),
    },
  });

  const { clonePageLayoutForCopy } = serviceModule;
  const original = {
    rows: [
      {
        id: 'r1',
        cells: [
          { id: 'c1', moduleType: 'category', moduleConfig: { a: 1 }, params: { q: '' }, instanceId: 'm-one' },
        ],
      },
    ],
  };

  const fullCopy = clonePageLayoutForCopy(original, 'full');
  assert.notEqual(fullCopy.rows[0].cells[0].instanceId, 'm-one');
  assert.equal(fullCopy.rows[0].cells[0].moduleType, 'category');

  const layoutOnlyCopy = clonePageLayoutForCopy(original, 'layout');
  assert.equal(layoutOnlyCopy.rows[0].cells[0].moduleType, null);
  assert.deepEqual(layoutOnlyCopy.rows[0].cells[0].moduleConfig, {});
  assert.deepEqual(layoutOnlyCopy.rows[0].cells[0].params, {});
});

test('action binding rejects missing target and accepts independent params update', async () => {
  const serviceModule = loadTsModule(servicePath, {
    '../../../utils/soft-delete': {
      buildSoftDeleteData: () => ({}),
      mergeTenantSoftDeleteWhere: (where) => where,
    },
    '../../../utils/tenant-scope': {
      mergeTenantWhere: (where) => where,
      parseOptionalPositiveInt: (value) => {
        const parsed = Number(value);
        return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
      },
      toText: (value) => (value === null || value === undefined ? '' : String(value).trim()),
      whereByParam: () => ({ id: 1 }),
    },
  });
  const { validatePageLayoutActions } = serviceModule;
  assert.throws(() => validatePageLayoutActions({
    rows: [{
      id: 'r1',
      cells: [{
        id: 'c1',
        instanceId: 'm-source',
        moduleType: 'category-article-list',
        actions: [{ event: 'categorySelected', kind: 'UPDATE_PARAMS', targetInstanceId: 'missing', mapping: { categorySlug: { fromPayload: 'slug' } } }],
      }],
    }],
  }), /target/i);

  const valid = validatePageLayoutActions({
    rows: [
      {
        id: 'r1',
        cells: [
          {
            id: 'c1',
            instanceId: 'm-source',
            moduleType: 'article-category',
            actions: [{ event: 'categorySelected', kind: 'UPDATE_PARAMS', targetInstanceId: 'm-target', mapping: { categorySlug: { fromPayload: 'slug' }, page: { constant: 1 } } }],
          },
          {
            id: 'c2',
            instanceId: 'm-target',
            moduleType: 'category-article-list',
          },
        ],
      },
    ],
  });
  assert.equal(valid.rows[0].cells[1].instanceId, 'm-target');
});

test('copy remaps action targets to new instance ids', async () => {
  const serviceModule = loadTsModule(servicePath, {
    '../../../utils/soft-delete': { buildSoftDeleteData: () => ({}) },
    '../../../utils/tenant-scope': {
      mergeTenantWhere: (where) => where,
      parseOptionalPositiveInt: (value) => Number(value) > 0 ? Number(value) : null,
      toText: (value) => (value === null || value === undefined ? '' : String(value).trim()),
      whereByParam: () => ({ id: 1 }),
    },
  });
  const { clonePageLayoutForCopy } = serviceModule;
  const copied = clonePageLayoutForCopy({
    rows: [{
      id: 'r1',
      cells: [
        { id: 'c1', instanceId: 'm-source', moduleType: 'article-category', actions: [{ event: 'categorySelected', kind: 'UPDATE_PARAMS', targetInstanceId: 'm-target', mapping: { categorySlug: { fromPayload: 'slug' } } }] },
        { id: 'c2', instanceId: 'm-target', moduleType: 'category-article-list' },
      ],
    }],
  }, 'full');
  assert.notEqual(copied.rows[0].cells[0].instanceId, 'm-source');
  assert.notEqual(copied.rows[0].cells[1].instanceId, 'm-target');
  assert.equal(copied.rows[0].cells[0].actions[0].targetInstanceId, copied.rows[0].cells[1].instanceId);
});

test('draft page list remains tenant scoped and includes draft status', async () => {
  const serviceModule = loadTsModule(servicePath, {
    '../../../utils/soft-delete': {
      buildSoftDeleteData: () => ({}),
      mergeTenantSoftDeleteWhere: (where, tenantId) => ({ $and: [where, { tenant: { id: { $eq: tenantId } } }] }),
    },
    '../../../utils/tenant-scope': {
      mergeTenantWhere: (where, tenantId) => ({ $and: [where, { tenant: { id: { $eq: tenantId } } }] }),
      parseOptionalPositiveInt: (value) => {
        const parsed = Number(value);
        return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
      },
      toText: (value) => (value === null || value === undefined ? '' : String(value).trim()),
      whereByParam: (value) => ({ id: Number(value) }),
    },
  });

  global.strapi = {
    db: {
      query(uid) {
        assert.equal(uid, 'api::page-builder-page.page-builder-page');
        return {
          async findMany({ where }) {
            assert.ok(JSON.stringify(where).includes('dhcd') || JSON.stringify(where).includes('3'));
            return [{
              id: 3,
              documentId: 'trang-chu-document',
              title: 'Trang chủ',
              slug: 'trang-chu',
              status: 'draft',
              isHome: false,
              isTemplate: false,
              layout: { rows: [{ id: 'row-1', cells: [{ id: 'cell-1', instanceId: 'm-1', moduleType: 'custom-html', params: { html: 'Header' } }] }] },
              tenant: { id: 3, code: 'dhcd' },
            }];
          },
          async count() {
            return 1;
          },
        };
      },
    },
  };

  const result = await serviceModule.listPageBuilderPages({ page: 1, pageSize: 100 }, 3);
  assert.equal(result.data.length, 1);
  assert.equal(result.data[0].slug, 'trang-chu');
  assert.equal(result.data[0].status, 'draft');
  assert.equal(result.data[0].isDeleted, false);
});

test('public page lookup by slug accepts published status even when publishedAt is null', async () => {
  let capturedWhere = null;
  const serviceModule = loadTsModule(servicePath, {
    '../../../utils/soft-delete': {
      buildSoftDeleteData: () => ({}),
      mergeTenantSoftDeleteWhere: (where, tenantId) => ({ ...where, tenant: tenantId }),
    },
    '../../../utils/tenant-scope': {
      mergeTenantWhere: (where) => where,
      parseOptionalPositiveInt: (value) => {
        const parsed = Number(value);
        return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
      },
      toText: (value) => (value === null || value === undefined ? '' : String(value).trim()),
      whereByParam: (value) => ({ id: Number(value) }),
    },
  });

  global.strapi = {
    db: {
      query(uid) {
        assert.equal(uid, 'api::page-builder-page.page-builder-page');
        return {
          async findOne({ where }) {
            capturedWhere = where;
            return {
              id: 21,
              documentId: 'home-doc',
              title: 'Trang chủ',
              slug: 'trang-chu',
              status: 'published',
              publishedAt: null,
              layout: { rows: [] },
            };
          },
        };
      },
    },
  };

  const result = await serviceModule.getPublicPageBuilderPageBySlug('trang-chu', 3);
  assert.equal(result.data.slug, 'trang-chu');
  assert.equal(result.data.status, 'published');
  assert.equal(JSON.stringify(capturedWhere).includes('publishedAt'), false);
});
