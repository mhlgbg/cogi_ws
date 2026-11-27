const assert = require('node:assert/strict')
const path = require('node:path')
const { after, before, test } = require('node:test')

const TREE_UID = 'api::structured-tree.structured-tree'
const NODE_UID = 'api::structured-node.structured-node'
const NODE_TYPE_UID = 'api::structured-node-type.structured-node-type'
const BATCH_UID = 'api::structured-import-batch.structured-import-batch'

let app
let previewService
let confirmService

function loadDistService(relativePath) {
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
      const error = new Error(typeof payload === 'string' ? payload : payload?.message || 'badRequest')
      error.payload = payload
      throw error
    },
    notFound(payload) {
      throw new Error(typeof payload === 'string' ? payload : 'notFound')
    },
    internalServerError(payload) {
      throw new Error(typeof payload === 'string' ? payload : 'internalServerError')
    },
  }
}

before(async () => {
  const { compileStrapi, createStrapi } = require('@strapi/strapi')
  const appContext = await compileStrapi()
  app = await createStrapi(appContext).load()
  global.strapi = app
  previewService = loadDistService('src/api/platform-structured-import/services/preview-service.js')
  confirmService = loadDistService('src/api/platform-structured-import/services/confirm-service.js')
})

after(async () => {
  if (app) await app.destroy()
})

test('preview and confirm create missing Node Types, preserve existing definitions, and are idempotent', async () => {
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  const treeCode = `IMPORT-NODE-TYPES-${suffix}`
  const missingTypeCode = `roundtrip_missing_${suffix}`
  const existingTypeCode = `roundtrip_existing_${suffix}`
  let tree = null

  try {
    tree = await app.db.query(TREE_UID).create({
      data: {
        treeCode,
        title: 'Temporary import Node Type test',
        status: 'draft',
      },
      select: ['id', 'treeCode'],
    })

    const existingType = await app.db.query(NODE_TYPE_UID).create({
      data: {
        typeCode: existingTypeCode,
        title: 'Existing title',
        description: 'Existing description',
        status: 'active',
        metadata: { owner: 'preserved' },
      },
      select: ['id', 'typeCode', 'title', 'description', 'status', 'metadata'],
    })

    const nodes = [
      {
        keyCode: `${suffix}-ROOT`,
        parentKeyCode: null,
        nodeTypeCode: missingTypeCode,
        title: 'Created type root',
        body: 'Latest plain text body',
        bodyFormat: 'text',
        sortOrder: 1,
      },
      {
        keyCode: `${suffix}-CHILD`,
        parentKeyCode: `${suffix}-ROOT`,
        nodeTypeCode: existingTypeCode,
        title: 'Existing type child',
        body: 'Child body',
        bodyFormat: 'text',
        sortOrder: 1,
      },
    ]

    const nodeTypes = [
      {
        typeCode: missingTypeCode,
        title: 'Missing type title',
        description: 'Created by import',
        status: 'active',
        allowedParentTypes: [],
        metadata: { source: 'export' },
      },
      {
        typeCode: existingTypeCode,
        title: 'Different export title',
        description: 'Different export description',
        status: 'inactive',
        metadata: { owner: 'different' },
      },
    ]

    const previewCtx = createCtx({
      treeId: tree.id,
      treeCode: 'MATH2018',
      nodeTypes,
      nodes,
    })
    await previewService.preview(previewCtx)

    assert.equal(previewCtx.body.totalNodes, 2)
    assert.equal(previewCtx.body.summary.conflicts, 0)
    assert.deepEqual(previewCtx.body.nodeTypeSummary.missing.map((item) => item.typeCode), [missingTypeCode])
    assert.equal(previewCtx.body.nodeTypeSummary.conflicts.some((item) => item.typeCode === existingTypeCode), true)
    assert.equal(previewCtx.body.treeCodeMismatch.exportedTreeCode, 'MATH2018')
    assert.equal(previewCtx.body.treeCodeMismatch.selectedTreeCode, treeCode)

    const confirmCtx = createCtx({
      previewId: previewCtx.body.previewId,
      batchCode: `node-types-${suffix}`,
    })
    await confirmService.confirm(confirmCtx)

    assert.equal(confirmCtx.body.status, 'completed')
    const createdType = await app.db.query(NODE_TYPE_UID).findOne({
      where: { typeCode: missingTypeCode },
      select: ['id', 'typeCode', 'title', 'description', 'status', 'metadata'],
    })
    assert.ok(createdType)
    assert.equal(createdType.title, 'Missing type title')
    assert.equal(createdType.description, 'Created by import')

    const preservedType = await app.db.query(NODE_TYPE_UID).findOne({
      where: { id: existingType.id },
      select: ['id', 'typeCode', 'title', 'description', 'status', 'metadata'],
    })
    assert.equal(preservedType.title, 'Existing title')
    assert.equal(preservedType.description, 'Existing description')
    assert.equal(preservedType.status, 'active')
    assert.deepEqual(preservedType.metadata, { owner: 'preserved' })

    const importedNodeCount = await app.db.query(NODE_UID).count({
      where: { tree: tree.id, keyCode: { $in: [`${suffix}-ROOT`, `${suffix}-CHILD`] } },
    })
    assert.equal(importedNodeCount, 2)

    const secondPreviewCtx = createCtx({
      treeId: tree.id,
      treeCode: 'MATH2018',
      nodeTypes,
      nodes,
    })
    await previewService.preview(secondPreviewCtx)
    assert.equal(secondPreviewCtx.body.summary.conflicts, 0)
    assert.equal(secondPreviewCtx.body.summary.unchanged, 2)
  } finally {
    if (tree?.id) {
      await app.db.query(BATCH_UID).deleteMany({ where: { tree: tree.id } }).catch(() => {})
      const nodes = await app.db.query(NODE_UID).findMany({
        where: { tree: tree.id },
        select: ['id'],
        orderBy: { id: 'desc' },
      }).catch(() => [])
      for (const node of nodes || []) {
        await app.db.query(NODE_UID).delete({ where: { id: node.id } }).catch(() => {})
      }
      await app.db.query(TREE_UID).delete({ where: { id: tree.id } }).catch(() => {})
    }

    await app.db.query(NODE_TYPE_UID).deleteMany({
      where: { typeCode: { $in: [missingTypeCode, existingTypeCode] } },
    }).catch(() => {})
  }
})
