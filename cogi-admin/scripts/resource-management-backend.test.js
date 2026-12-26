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

const categoryRoutesPath = path.join(__dirname, '..', 'src', 'api', 'resource-category', 'routes', 'resource-category.ts');
const resourceRoutesPath = path.join(__dirname, '..', 'src', 'api', 'resource', 'routes', 'resource.ts');
const importRoutesPath = path.join(__dirname, '..', 'src', 'api', 'resource-import', 'routes', 'resource-import.ts');
const categoryServicePath = path.join(__dirname, '..', 'src', 'api', 'resource-category', 'services', 'resource-category.ts');
const importServicePath = path.join(__dirname, '..', 'src', 'api', 'resource-import', 'services', 'resource-import.ts');
const uploadPolicyPath = path.join(__dirname, '..', 'src', 'policies', 'tenant-storage-upload-access.ts');

test('resource management routes expose approved frontend endpoints', async () => {
  const categoryRoutes = loadTsModule(categoryRoutesPath).default.routes;
  const resourceRoutes = loadTsModule(resourceRoutesPath).default.routes;
  const importRoutes = loadTsModule(importRoutesPath).default.routes;
  const routeKeys = new Set([
    ...categoryRoutes.map((item) => `${item.method} ${item.path}`),
    ...resourceRoutes.map((item) => `${item.method} ${item.path}`),
    ...importRoutes.map((item) => `${item.method} ${item.path}`),
  ]);

  const required = [
    'GET /resource-categories',
    'POST /resource-categories',
    'GET /resource-categories/tree',
    'PUT /resource-categories/:id',
    'DELETE /resource-categories/:id',
    'POST /resource-categories/reorder',
    'GET /resources',
    'POST /resources',
    'GET /resources/:id',
    'PUT /resources/:id',
    'DELETE /resources/:id',
    'POST /resources/:id/publish',
    'POST /resources/:id/draft',
    'POST /resource-import/url/preview',
    'POST /resource-import/list/preview',
    'POST /resource-import/execute',
    'GET /public/resources',
    'GET /public/resources/:slug',
    'GET /public/resource-categories',
  ];

  for (const key of required) {
    assert.equal(routeKeys.has(key), true, `Missing route ${key}`);
  }
});

test('resource category cycle detector rejects direct/indirect loops', async () => {
  const { detectParentCycle } = loadTsModule(categoryServicePath, {
    '../../../utils/tenant-scope': {
      mergeTenantWhere: (where) => where,
      parseOptionalPositiveInt: (value) => {
        const parsed = Number(value);
        return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
      },
      toText: (value) => (value === null || value === undefined ? '' : String(value).trim()),
    },
  });
  const assignments = new Map([
    [1, null],
    [2, 1],
    [3, 2],
  ]);
  assert.equal(detectParentCycle(assignments, 3, 1), false);
  assert.equal(detectParentCycle(assignments, 2, null), false);
  assert.equal(detectParentCycle(assignments, 1, 3), true);
});

test('resource import private-address detection blocks local networks', async () => {
  const { isPrivateAddress } = loadTsModule(importServicePath, {
    '../../../services/storage-service': {},
    '../../../utils/tenant-scope': {
      mergeTenantWhere: (where) => where,
      parseOptionalPositiveInt: (value) => {
        const parsed = Number(value);
        return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
      },
      toText: (value) => (value === null || value === undefined ? '' : String(value).trim()),
    },
  });
  assert.equal(isPrivateAddress('127.0.0.1'), true);
  assert.equal(isPrivateAddress('10.1.2.3'), true);
  assert.equal(isPrivateAddress('192.168.10.5'), true);
  assert.equal(isPrivateAddress('::1'), true);
  assert.equal(isPrivateAddress('8.8.8.8'), false);
});

test('resource list parser extracts only content candidates and resolves relative URLs', async () => {
  const { extractResourceCandidates } = loadTsModule(importServicePath, {
    '../../../services/storage-service': {},
    '../../../utils/tenant-scope': {
      mergeTenantWhere: (where) => where,
      parseOptionalPositiveInt: (value) => Number(value) > 0 ? Number(value) : null,
      toText: (value) => (value === null || value === undefined ? '' : String(value).trim()),
    },
  });
  const html = `
    <nav><a href="/menu.pdf">Menu link</a></nav>
    <div class="items-leading"><div class="leading">
      <h2 class="contentheading"><a href="/TaiNguyen/Download/decision.html">Quyết định 01</a></h2>
      <p>19/04/2018</p><a href="/TaiNguyen/Download/decision.html"><img src="/download.jpg" /></a>
    </div></div>
    <footer><a href="/footer.pdf">Footer</a></footer>`;
  const result = extractResourceCandidates(html, new URL('https://dhcd.edu.vn/TaiNguyen/list.html'));
  assert.equal(result.length, 1);
  assert.equal(result[0].title, 'Quyết định 01');
  assert.equal(result[0].sourceUrl, 'https://dhcd.edu.vn/TaiNguyen/Download/decision.html');
  assert.equal(result[0].kind, 'detail');
});

test('upload policy allows resource module with resource.manage permission', async () => {
  global.strapi = {
    log: { warn() {}, error() {} },
    plugin() { return null; },
    db: {
      query(uid) {
        if (uid === 'api::user-tenant.user-tenant') {
          return { async findOne() { return { id: 11 }; } };
        }
        if (uid === 'api::user-tenant-role.user-tenant-role') {
          return { async findMany() { return [{ role: { id: 22 } }]; } };
        }
        if (uid === 'api::role-feature.role-feature') {
          return { async findMany() { return [{ feature: { key: 'resource.manage' } }]; } };
        }
        if (uid === 'api::tenant-feature.tenant-feature') {
          return { async findMany() { return [{ feature: { key: 'resource.manage' } }]; } };
        }
        return { async findOne() { return null; }, async findMany() { return []; } };
      },
    },
  };

  const policy = loadTsModule(uploadPolicyPath, {
    '../api/community-config/services/community-config-management': {
      getActiveCommunityConfig: async () => null,
    },
  }).default;

  const ctx = {
    request: {
      body: {
        moduleKey: 'resource',
        featureKey: 'resource.manage',
      },
      headers: {},
      header: {},
    },
    state: {
      user: { id: 5, blocked: false },
      tenantId: 6,
    },
    forbidden(message) {
      this.status = 403;
      this.body = { error: { message } };
      return this.body;
    },
    unauthorized(message) {
      this.status = 401;
      this.body = { error: { message } };
      return this.body;
    },
    throw(status, message) {
      this.status = status;
      this.body = { error: { message } };
      return this.body;
    },
    status: 200,
  };

  const result = await policy({ ctx, state: ctx.state });
  assert.equal(result, true);
  assert.equal(ctx.status, 200);
});

