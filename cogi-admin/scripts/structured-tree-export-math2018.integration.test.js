const assert = require('node:assert/strict')
const path = require('node:path')
const { after, before, test } = require('node:test')

const {
  exportStructuredTree,
} = require('../src/api/structured-tree/services/structured-tree-export')

const TREE_UID = 'api::structured-tree.structured-tree'
const NODE_UID = 'api::structured-node.structured-node'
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
      throw new Error(typeof payload === 'string' ? payload : payload?.message || 'notFound')
    },
    internalServerError(payload) {
      throw new Error(typeof payload === 'string' ? payload : payload?.message || 'internalServerError')
    },
  }
}

function supportedNodeSnapshot(node) {
  return {
    keyCode: node.keyCode,
    parentKeyCode: node.parentKeyCode,
    nodeTypeCode: node.nodeTypeCode,
    title: node.title,
    body: node.body,
    bodyFormat: node.bodyFormat,
    requirement: node.requirement,
    criterion: node.criterion,
    metadata: node.metadata,
    sortOrder: node.sortOrder,
  }
}

function businessPayloadSnapshot(payload) {
  return {
    schemaVersion: payload.schemaVersion,
    treeCode: payload.treeCode,
    title: payload.title,
    description: payload.description,
    body: payload.body,
    status: payload.status,
    nodeTypes: payload.nodeTypes,
    statistics: payload.statistics,
    nodes: payload.nodes,
  }
}

function buildDepthMap(nodes) {
  const parentByKey = new Map(nodes.map((node) => [node.keyCode, node.parentKeyCode]))
  const cache = new Map()
  const getDepth = (keyCode, path = new Set()) => {
    if (cache.has(keyCode)) return cache.get(keyCode)
    assert.equal(path.has(keyCode), false, `cycle at ${keyCode}`)
    const parentKeyCode = parentByKey.get(keyCode)
    if (!parentKeyCode) {
      cache.set(keyCode, 0)
      return 0
    }
    const nextPath = new Set(path)
    nextPath.add(keyCode)
    const depth = getDepth(parentKeyCode, nextPath) + 1
    cache.set(keyCode, depth)
    return depth
  }
  for (const node of nodes) getDepth(node.keyCode)
  return cache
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

test('MATH-2018 export matches the local database and round-trips through current import', async (t) => {
  const sourceTree = await app.db.query(TREE_UID).findOne({
    where: { treeCode: 'MATH-2018' },
    select: ['id', 'treeCode'],
  })
  if (!sourceTree) {
    t.skip('Local MATH-2018 tree is not available')
    return
  }

  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
  const temporaryTreeCode = `MATH-2018-EXPORT-ROUNDTRIP-${suffix}`
  let temporaryTree = null
  let temporaryBatchCode = null

  try {
    const firstExport = await exportStructuredTree(app, sourceTree.id, new Date())
    assert.ok(firstExport)
    const secondExport = await exportStructuredTree(app, sourceTree.id, new Date())
    assert.ok(secondExport)

    const databaseCount = await app.db.query(NODE_UID).count({ where: { tree: sourceTree.id } })
    assert.equal(firstExport.payload.statistics.totalNodes, databaseCount)
    assert.equal(firstExport.payload.nodes.length, databaseCount)
    assert.deepEqual(
      businessPayloadSnapshot(secondExport.payload),
      businessPayloadSnapshot(firstExport.payload),
      'business export content changed between consecutive exports',
    )

    const keyCodes = firstExport.payload.nodes.map((node) => node.keyCode)
    assert.equal(new Set(keyCodes).size, keyCodes.length)
    const depthMap = buildDepthMap(firstExport.payload.nodes)
    const rootCount = [...depthMap.values()].filter((depth) => depth === 0).length
    assert.equal(rootCount, firstExport.payload.statistics.rootNodes)
    for (const node of firstExport.payload.nodes) {
      if (node.parentKeyCode) assert.ok(depthMap.has(node.parentKeyCode), `missing parent ${node.parentKeyCode}`)
    }

    const sourcePreviewCtx = createCtx({
      treeId: sourceTree.id,
      nodes: firstExport.payload.nodes,
    })
    await previewService.preview(sourcePreviewCtx)
    assert.ok(sourcePreviewCtx.body?.previewId)
    assert.equal(sourcePreviewCtx.body?.summary?.conflicts, 0)
    assert.equal(sourcePreviewCtx.body?.totalNodes, databaseCount)

    temporaryTree = await app.db.query(TREE_UID).create({
      data: {
        treeCode: temporaryTreeCode,
        title: 'Temporary structured-tree export round-trip test',
        description: 'Automatically created and removed by the integration test',
        status: 'draft',
      },
      select: ['id', 'treeCode'],
    })

    const targetPreviewCtx = createCtx({
      treeId: temporaryTree.id,
      nodes: firstExport.payload.nodes,
    })
    await previewService.preview(targetPreviewCtx)
    assert.equal(targetPreviewCtx.body?.summary?.conflicts, 0)
    assert.equal(targetPreviewCtx.body?.summary?.new, databaseCount)
    assert.ok(targetPreviewCtx.body?.previewId)

    temporaryBatchCode = `roundtrip-${suffix}`
    const confirmCtx = createCtx({
      previewId: targetPreviewCtx.body.previewId,
      batchCode: temporaryBatchCode,
    })
    await confirmService.confirm(confirmCtx)
    assert.equal(confirmCtx.body?.status, 'completed')

    const targetExport = await exportStructuredTree(app, temporaryTree.id, new Date())
    assert.ok(targetExport)
    const sourceSupportedNodes = firstExport.payload.nodes.map(supportedNodeSnapshot)
    const targetSupportedNodes = targetExport.payload.nodes.map(supportedNodeSnapshot)
    assert.deepEqual(targetSupportedNodes, sourceSupportedNodes)
    assert.equal(targetExport.payload.statistics.totalNodes, databaseCount)
    assert.deepEqual(targetExport.payload.statistics.nodesByType, firstExport.payload.statistics.nodesByType)

    const depthsRequested = [0, 1, 5, 6, 12]
    const samplesByDepth = depthsRequested.map((depth) => ({
      depth,
      count: firstExport.payload.nodes.filter((node) => depthMap.get(node.keyCode) === depth).length,
    }))
    const maxDepth = Math.max(...depthMap.values())
    const htmlNodeCount = firstExport.payload.nodes.filter((node) => node.bodyFormat === 'html').length
    const tableNodeCount = firstExport.payload.nodes.filter((node) => /<table[\s>]/i.test(node.body || '')).length
    const criterionNodeCount = firstExport.payload.nodes.filter((node) => node.criterion !== null).length
    const rootDiagnostic = await app.db.query(NODE_UID).findMany({
      where: {
        tree: sourceTree.id,
        keyCode: { $in: ['ROOT', 'ROOT-1', 'ROOT-2'] },
      },
      select: ['id', 'keyCode', 'title', 'sortOrder', 'status'],
      populate: { parent: { select: ['id', 'keyCode'] }, nodeType: { select: ['typeCode'] } },
    })
    const rootKeyCounts = {}
    for (const node of firstExport.payload.nodes) {
      if (['ROOT', 'ROOT-1', 'ROOT-2'].includes(node.keyCode)) {
        rootKeyCounts[node.keyCode] = (rootKeyCounts[node.keyCode] || 0) + 1
      }
    }

    console.log(JSON.stringify({
      treeCode: firstExport.payload.treeCode,
      databaseNodes: databaseCount,
      exportedNodes: firstExport.payload.nodes.length,
      rootNodes: firstExport.payload.statistics.rootNodes,
      childNodes: firstExport.payload.statistics.childNodes,
      nodesByType: firstExport.payload.statistics.nodesByType,
      nodeTypeDefinitions: firstExport.payload.nodeTypes.length,
      maxDepth,
      samplesByDepth,
      htmlNodeCount,
      tableNodeCount,
      criterionNodeCount,
      rootKeyCounts,
      rootDiagnostic: (rootDiagnostic || []).map((node) => ({
        keyCode: node.keyCode,
        parentKeyCode: node.parent?.keyCode || null,
        title: node.title,
        sortOrder: node.sortOrder,
        status: node.status,
        nodeTypeCode: node.nodeType?.typeCode || null,
      })),
      sourcePreview: sourcePreviewCtx.body.summary,
      roundTripPreview: targetPreviewCtx.body.summary,
    }, null, 2))
  } finally {
    if (temporaryTree?.id) {
      if (temporaryBatchCode) {
        await app.db.query(BATCH_UID).deleteMany({ where: { tree: temporaryTree.id } }).catch(() => {})
      }
      const temporaryNodes = await app.db.query(NODE_UID).findMany({
        where: { tree: temporaryTree.id },
        select: ['id'],
        orderBy: { id: 'desc' },
      }).catch(() => [])
      for (const node of temporaryNodes || []) {
        await app.db.query(NODE_UID).delete({ where: { id: node.id } }).catch(() => {})
      }
      await app.db.query(TREE_UID).delete({ where: { id: temporaryTree.id } }).catch(() => {})
    }
  }

  if (temporaryTree?.id) {
    const remainingTree = await app.db.query(TREE_UID).findOne({
      where: { id: temporaryTree.id },
      select: ['id'],
    })
    assert.equal(remainingTree, null, 'temporary round-trip tree was not removed')
  }
})
