const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')

function loadTsModule(filePath, stubs = {}) {
  const source = fs.readFileSync(filePath, 'utf8')
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
    fileName: filePath,
  }).outputText

  const module = { exports: {} }
  const localRequire = (request) => {
    if (Object.prototype.hasOwnProperty.call(stubs, request)) return stubs[request]
    return require(request)
  }
  const wrapper = new Function('require', 'module', 'exports', '__filename', '__dirname', transpiled)
  wrapper(localRequire, module, module.exports, filePath, path.dirname(filePath))
  return module.exports
}

const routesPath = path.join(__dirname, '..', 'src', 'api', 'shared-content', 'routes', 'shared-content.ts')
const servicePath = path.join(__dirname, '..', 'src', 'api', 'shared-content', 'services', 'shared-content.ts')

test('shared content routes expose management endpoints and permission key', async () => {
  const routeModule = loadTsModule(routesPath)
  const routes = routeModule.default.routes
  const routeKeys = new Set(routes.map((item) => `${item.method} ${item.path}`))

  const required = [
    'GET /shared-content',
    'POST /shared-content',
    'GET /shared-content/:id',
    'PUT /shared-content/:id',
    'DELETE /shared-content/:id',
    'POST /shared-content/:id/publish',
    'POST /shared-content/:id/draft',
    'POST /shared-content/:id/copy',
    'GET /shared-content/:id/references',
    'GET /public/shared-content/:type/:code',
  ]

  for (const key of required) {
    assert.equal(routeKeys.has(key), true, `Missing route ${key}`)
  }

  const securedRoutes = routes.filter((item) => item.path.startsWith('/shared-content'))
  for (const route of securedRoutes) {
    assert.equal(route.config?.policies?.[0]?.config?.key, 'shared-content.manage')
  }
})

test('shared content service blocks destructive changes for referenced content', async () => {
  const serviceModule = loadTsModule(servicePath, {
    '../../../utils/soft-delete': {
      mergeTenantSoftDeleteWhere: (where) => where,
    },
    '../../../utils/tenant-scope': {
      mergeTenantWhere: (where) => where,
      parseOptionalPositiveInt: (value) => {
        const parsed = Number(value)
        return Number.isInteger(parsed) && parsed > 0 ? parsed : null
      },
      toText: (value) => (value === null || value === undefined ? '' : String(value).trim()),
    },
  })

  const sharedRows = [{
    id: 11,
    type: 'image',
    code: 'header-main',
    name: 'Header Main',
    status: 'published',
    html: '',
    content: {
      url: 'http://localhost:1339/api/storage/files/287/download?jwt=secret-token',
      alt: 'Header image',
    },
    publishedAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-02T00:00:00.000Z',
  }]

  const pageRows = [{
    id: 21,
    documentId: 'pg-home',
    title: 'Trang chủ',
    slug: 'trang-chu',
    status: 'published',
    isTemplate: false,
    updatedAt: '2026-01-03T00:00:00.000Z',
    layout: {
      rows: [{
        id: 'r1',
        cells: [{
          id: 'c1',
          moduleType: 'image',
          moduleConfig: { source: 'shared', sharedCode: 'header-main' },
        }],
      }],
    },
  }]

  global.strapi = {
    db: {
      query(uid) {
        if (uid === 'api::shared-content.shared-content') {
          return {
            async findOne({ where }) {
              if (where?.id) return sharedRows.find((row) => row.id === where.id) || null
              if (where?.code) return sharedRows.find((row) => row.code === where.code) || null
              return null
            },
            async findMany({ where }) {
              if (where?.code) return sharedRows.filter((row) => row.code === where.code)
              return sharedRows
            },
            async delete() {
              throw new Error('delete should not run when referenced')
            },
          }
        }
        if (uid === 'api::page-builder-page.page-builder-page') {
          return {
            async findMany() {
              return pageRows
            },
          }
        }
        throw new Error(`Unexpected UID ${uid}`)
      },
    },
  }

  await assert.rejects(
    () => serviceModule.updateSharedContent(11, { data: { code: 'header-new' } }, 3),
    /Cannot change shared content code/i,
  )

  await assert.rejects(
    () => serviceModule.deleteSharedContent(11, 3),
    /Cannot delete shared content/i,
  )

  const listed = await serviceModule.listSharedContent({}, 3)
  assert.equal(listed.data.length, 1)
  assert.equal(listed.data[0].usage.pageCount, 1)
  assert.equal(listed.data[0].usage.instanceCount, 1)
  assert.equal(listed.data[0].content.media.fileAssetId, 287)
  assert.equal(listed.data[0].content.url, '/api/storage/files/287/download')
})
