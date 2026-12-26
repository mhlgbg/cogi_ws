const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

function loadTsModule(filePath) {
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
  new Function('require', 'module', 'exports', '__filename', '__dirname', transpiled)(
    require,
    module,
    module.exports,
    filePath,
    path.dirname(filePath),
  );
  return module.exports;
}

const platformRoutesPath = path.join(__dirname, '..', 'src', 'api', 'platform', 'routes', 'platform.ts');
const catalogServicePath = path.join(__dirname, '..', 'src', 'api', 'platform', 'services', 'page-builder-module-catalog.ts');
const frontendRegistryPath = path.join(__dirname, '..', '..', 'cogi-framework', 'src', 'modules', 'page-builder', 'moduleRegistry.js');

test('platform routes expose read-only module catalog endpoints under platform admin middleware', () => {
  const routes = loadTsModule(platformRoutesPath).default.routes;
  const list = routes.find((item) => item.method === 'GET' && item.path === '/platform/page-builder/modules');
  const detail = routes.find((item) => item.method === 'GET' && item.path === '/platform/page-builder/modules/:code');
  assert.ok(list);
  assert.ok(detail);
  assert.equal(list.config.middlewares[0], 'global::is-platform-admin');
  assert.equal(detail.config.middlewares[0], 'global::is-platform-admin');
});

test('catalog backend and frontend registry contain the same module codes', () => {
  const backend = loadTsModule(catalogServicePath);
  const frontendSource = fs.readFileSync(frontendRegistryPath, 'utf8');
  const backendCodes = backend.PAGE_BUILDER_MODULE_CATALOG.map((item) => item.code).sort();
  for (const code of backendCodes) {
    assert.match(frontendSource, new RegExp(code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }
  assert.equal(frontendSource.includes('category-article-list'), true);
  assert.equal(frontendSource.includes('resource-list'), true);
});

test('catalog statistics count tenant, page and instance without duplicate documentId', async () => {
  const catalog = loadTsModule(catalogServicePath);
  global.strapi = {
    db: {
      query(uid) {
        assert.equal(uid, 'api::page-builder-page.page-builder-page');
        return {
          async findMany() {
            return [
              {
                id: 10,
                documentId: 'page-a',
                title: 'Page A',
                slug: 'page-a',
                status: 'published',
                isTemplate: false,
                tenant: { id: 1, name: 'DHCD', code: 'dhcd' },
                layout: {
                  rows: [{
                    cells: [
                      { id: 'c1', instanceId: 'm101', moduleType: 'custom-html' },
                      { id: 'c2', instanceId: 'm102', moduleType: 'category-article-list' },
                    ],
                  }],
                },
              },
              {
                id: 11,
                documentId: 'page-a',
                title: 'Page A',
                slug: 'page-a',
                status: 'draft',
                isTemplate: false,
                tenant: { id: 1, name: 'DHCD', code: 'dhcd' },
                layout: {
                  rows: [{
                    cells: [
                      { id: 'c1', instanceId: 'm101', moduleType: 'custom-html' },
                    ],
                  }],
                },
              },
            ];
          },
        };
      },
    },
  };

  const result = await catalog.getPageBuilderModuleCatalog({ code: 'custom-html' });
  assert.equal(result.detail.usage.tenantCount, 1);
  assert.equal(result.detail.usage.pageCount, 1);
  assert.equal(result.detail.usage.instanceCount, 1);
  assert.equal(result.detail.usage.publishedPageCount, 1);
  assert.equal(result.detail.usage.draftPageCount, 0);
});
