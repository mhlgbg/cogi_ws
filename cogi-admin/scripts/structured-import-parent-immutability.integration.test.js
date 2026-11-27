const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')

let app
let previewService
let confirmService

const TREE_UID = 'api::structured-tree.structured-tree'
const NODE_UID = 'api::structured-node.structured-node'
const NODE_TYPE_UID = 'api::structured-node-type.structured-node-type'

function loadService(relativePath) {
  const modulePath = path.join(__dirname, '..', 'dist', ...relativePath.split('/'))
  delete require.cache[require.resolve(modulePath)]
  const loaded = require(modulePath)
  return loaded?.default || loaded
}

function createCtx(body = {}) {
  return {
    request: { body },
    state: { user: { id: 1 } },
    body: null,
    badRequest(payload) {
      const err = new Error(typeof payload === 'string' ? payload : payload?.message || 'badRequest')
      err.kind = 'badRequest'
      err.payload = payload
      throw err
    },
    notFound(payload) {
      const err = new Error(typeof payload === 'string' ? payload : payload?.message || 'notFound')
      err.kind = 'notFound'
      err.payload = payload
      throw err
    },
    internalServerError(payload) {
      const err = new Error(typeof payload === 'string' ? payload : payload?.message || 'internalServerError')
      err.kind = 'internalServerError'
      err.payload = payload
      throw err
    },
  }
}

async function destroyEntity(uid, id) {
  if (!id) return
  try {
    await app.db.query(uid).delete({ where: { id } })
  } catch {
    // ignore cleanup failures in local dev DB
  }
}

before(async () => {
  const { createStrapi, compileStrapi } = require('@strapi/strapi')
  const appContext = await compileStrapi()
  app = await createStrapi(appContext).load()
  global.strapi = app
  previewService = loadService('src/api/platform-structured-import/services/preview-service.js')
  confirmService = loadService('src/api/platform-structured-import/services/confirm-service.js')
})

after(async () => {
  if (app) await app.destroy()
})

test('preview/confirm body-only update keeps existing parent unchanged', async () => {
  const cleanup = []
  const key = `import-immutability-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`

  const sectionType = await app.db.query(NODE_TYPE_UID).findOne({
    where: { typeCode: 'section' },
    select: ['id'],
  })

  test('preview rejects parent change for existing node', async () => {
    const cleanup = []
    const key = `import-parent-conflict-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`

    const sectionType = await app.db.query(NODE_TYPE_UID).findOne({
      where: { typeCode: 'section' },
      select: ['id'],
    })
    assert.ok(sectionType?.id)

    const tree = await app.db.query(TREE_UID).create({
      data: {
        treeCode: key,
        title: key,
        status: 'draft',
      },
      select: ['id', 'treeCode'],
    })
    cleanup.push(() => destroyEntity(TREE_UID, tree.id))

    const rootA = await app.db.query(NODE_UID).create({
      data: { tree: tree.id, keyCode: `${key}-ROOT-A`, title: 'Root A', body: '', nodeType: sectionType.id, parent: null, sortOrder: 1, status: 'draft' },
      select: ['id', 'keyCode'],
    })
    cleanup.push(() => destroyEntity(NODE_UID, rootA.id))

    const rootB = await app.db.query(NODE_UID).create({
      data: { tree: tree.id, keyCode: `${key}-ROOT-B`, title: 'Root B', body: '', nodeType: sectionType.id, parent: null, sortOrder: 2, status: 'draft' },
      select: ['id', 'keyCode'],
    })
    cleanup.push(() => destroyEntity(NODE_UID, rootB.id))

    const child = await app.db.query(NODE_UID).create({
      data: { tree: tree.id, keyCode: `${key}-I`, title: 'I', body: 'body', nodeType: sectionType.id, parent: rootA.id, sortOrder: 1, status: 'draft' },
      select: ['id', 'keyCode'],
    })
    cleanup.push(() => destroyEntity(NODE_UID, child.id))

    try {
      const previewCtx = createCtx({
        treeId: tree.id,
        nodes: [
          {
            keyCode: child.keyCode,
            nodeTypeCode: 'section',
            parentKeyCode: rootB.keyCode,
          },
        ],
      })
      await previewService.preview(previewCtx)

      assert.equal(previewCtx.body?.summary?.conflicts, 1)
      const firstError = previewCtx.body?.validationErrors?.[0]
      assert.ok(firstError)
      assert.match(String((firstError.errors || [])[0] || ''), /Parent change is not allowed/)
    } finally {
      for (const fn of cleanup.reverse()) {
        await fn()
      }
    }
  })
  assert.ok(sectionType?.id)

  const tree = await app.db.query(TREE_UID).create({
    data: {
      treeCode: key,
      title: key,
      status: 'draft',
    },
    select: ['id', 'treeCode'],
  })
  cleanup.push(() => destroyEntity(TREE_UID, tree.id))

  const root = await app.db.query(NODE_UID).create({
    data: {
      tree: tree.id,
      keyCode: `${key}-ROOT`,
      title: 'Root',
      body: '',
      nodeType: sectionType.id,
      parent: null,
      sortOrder: 1,
      status: 'draft',
    },
    select: ['id', 'keyCode'],
  })
  cleanup.push(() => destroyEntity(NODE_UID, root.id))

  const child = await app.db.query(NODE_UID).create({
    data: {
      tree: tree.id,
      keyCode: `${key}-I`,
      title: 'I',
      body: 'before body',
      nodeType: sectionType.id,
      parent: root.id,
      sortOrder: 1,
      status: 'draft',
    },
    populate: { parent: { select: ['id', 'keyCode'] } },
    select: ['id', 'keyCode', 'body'],
  })
  cleanup.push(() => destroyEntity(NODE_UID, child.id))

  try {
    const previewCtx = createCtx({
      treeId: tree.id,
      nodes: [
        {
          keyCode: child.keyCode,
          nodeTypeCode: 'section',
          body: 'after body',
        },
      ],
    })
    await previewService.preview(previewCtx)
    assert.ok(previewCtx.body?.previewId)
    assert.equal(previewCtx.body?.summary?.conflicts, 0)
    assert.equal(previewCtx.body?.summary?.updated, 1)

    const confirmCtx = createCtx({
      previewId: previewCtx.body.previewId,
      batchCode: `${key}-batch`,
    })
    await confirmService.confirm(confirmCtx)
    assert.equal(confirmCtx.body?.status, 'completed')

    const updated = await app.db.query(NODE_UID).findOne({
      where: { id: child.id },
      populate: { parent: { select: ['id', 'keyCode'] } },
      select: ['id', 'body'],
    })

    assert.equal(updated?.body, 'after body')
    assert.equal(updated?.parent?.id, root.id)
    assert.equal(updated?.parent?.keyCode, root.keyCode)
  } finally {
    for (const fn of cleanup.reverse()) {
      await fn()
    }
  }
})

test('preview/confirm resolves same-file parent keys without requiring DB order', async () => {
  const cleanup = []
  const key = `import-same-file-parent-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  const sectionType = await app.db.query(NODE_TYPE_UID).findOne({
    where: { typeCode: 'section' },
    select: ['id'],
  })
  assert.ok(sectionType?.id)

  const tree = await app.db.query(TREE_UID).create({
    data: {
      treeCode: key,
      title: key,
      status: 'draft',
    },
    select: ['id', 'treeCode'],
  })
  cleanup.push(() => destroyEntity(TREE_UID, tree.id))

  try {
    const previewCtx = createCtx({
      treeId: tree.id,
      nodes: [
        {
          keyCode: `${key}-CHILD`,
          nodeTypeCode: 'section',
          parentKeyCode: `${key}-ROOT`,
          title: 'Child node',
          body: 'child body',
          sortOrder: 1,
        },
        {
          keyCode: `${key}-ROOT`,
          nodeTypeCode: 'section',
          title: 'Root node',
          body: 'root body',
          sortOrder: 0,
        },
      ],
    })

    await previewService.preview(previewCtx)
    assert.equal(previewCtx.body?.summary?.conflicts, 0)
    assert.equal(previewCtx.body?.summary?.new, 2)
    assert.ok(previewCtx.body?.previewId)

    const confirmCtx = createCtx({
      previewId: previewCtx.body.previewId,
      batchCode: `${key}-batch`,
    })
    await confirmService.confirm(confirmCtx)
    assert.equal(confirmCtx.body?.status, 'completed')

    const root = await app.db.query(NODE_UID).findOne({
      where: { tree: tree.id, keyCode: `${key}-ROOT` },
      populate: { parent: { select: ['id', 'keyCode'] } },
      select: ['id', 'keyCode'],
    })
    const child = await app.db.query(NODE_UID).findOne({
      where: { tree: tree.id, keyCode: `${key}-CHILD` },
      populate: { parent: { select: ['id', 'keyCode'] } },
      select: ['id', 'keyCode'],
    })

    assert.ok(root)
    assert.ok(child)
    assert.equal(child.parent?.id, root.id)
    assert.equal(child.parent?.keyCode, root.keyCode)
  } finally {
    for (const fn of cleanup.reverse()) {
      await fn()
    }
  }
})
