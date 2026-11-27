const assert = require('node:assert/strict')
const { after, before, test } = require('node:test')

const LINK_UID = 'api::learning-object-structured-node-link.learning-object-structured-node-link'
const LO_UID = 'api::learning-object.learning-object'
const TENANT_UID = 'api::tenant.tenant'
const TREE_UID = 'api::structured-tree.structured-tree'
const NODE_UID = 'api::structured-node.structured-node'

let app

before(async () => {
  const { compileStrapi, createStrapi } = require('@strapi/strapi')
  const appContext = await compileStrapi()
  app = await createStrapi(appContext).load()
  global.strapi = app
})

after(async () => {
  if (app) await app.destroy()
})

function unique(label) {
  return `${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

test('Learning Object curriculum mapping supports tenant isolation, duplicate protection, archive and reattach', async (t) => {
  const tree = await app.db.query(TREE_UID).findOne({
    where: { treeCode: 'MATH-2018' },
    select: ['id', 'treeCode', 'status'],
  })
  if (!tree) {
    t.skip('Local MATH-2018 tree is not available')
    return
  }
  const draftNode = await app.db.query(NODE_UID).findOne({
    where: {
      tree: tree.id,
      status: 'draft',
    },
    select: ['id', 'documentId', 'keyCode', 'status'],
  })
  if (!draftNode) {
    t.skip('Local MATH-2018 draft node is not available')
    return
  }

  const tenants = await app.db.query(TENANT_UID).findMany({
    where: { tenantStatus: 'active' },
    select: ['id', 'code', 'tenantStatus'],
    limit: 2,
  })
  if ((tenants || []).length < 2) {
    t.skip('At least two active tenants are required')
    return
  }
  const tenantA = tenants[0]
  const tenantB = tenants[1]

  const learningObjectA = await app.db.query(LO_UID).create({
    data: {
      code: unique('MAP-LO-A'),
      title: 'Mapping test object A',
      learningObjectStatus: 'draft',
      tenant: tenantA.id,
    },
  })
  const learningObjectB = await app.db.query(LO_UID).create({
    data: {
      code: unique('MAP-LO-B'),
      title: 'Mapping test object B',
      learningObjectStatus: 'draft',
      tenant: tenantB.id,
    },
  })

  try {
    const link = await app.db.query(LINK_UID).create({
      data: {
        tenant: tenantA.id,
        learningObject: learningObjectA.id,
        structuredNode: draftNode.id,
        tenantId: tenantA.id,
        learningObjectId: learningObjectA.id,
        structuredNodeId: draftNode.id,
        purpose: 'learn',
        status: 'active',
        audit: [{ action: 'create', occurredAt: new Date().toISOString() }],
      },
    })

    const duplicateShouldFail = app.db.query(LINK_UID).create({
      data: {
        tenant: tenantA.id,
        learningObject: learningObjectA.id,
        structuredNode: draftNode.id,
        tenantId: tenantA.id,
        learningObjectId: learningObjectA.id,
        structuredNodeId: draftNode.id,
        purpose: 'learn',
        status: 'active',
      },
    })
    await assert.rejects(duplicateShouldFail)

    const tenantBLookup = await app.db.query(LINK_UID).findOne({
      where: {
        tenant: { id: { $eq: tenantB.id } },
        learningObject: { id: { $eq: learningObjectA.id } },
      },
    })
    assert.equal(tenantBLookup, null)

    await app.db.query(LINK_UID).update({
      where: { id: link.id },
      data: {
        status: 'archived',
        archivedAt: new Date().toISOString(),
        audit: [{ action: 'archive', occurredAt: new Date().toISOString() }],
      },
    })
    await app.db.query(LINK_UID).update({
      where: { id: link.id },
      data: {
        status: 'active',
        reactivatedAt: new Date().toISOString(),
        archivedAt: null,
        audit: [
          { action: 'archive', occurredAt: new Date().toISOString() },
          { action: 'reactivate', occurredAt: new Date().toISOString() },
        ],
      },
    })

    const reactivated = await app.db.query(LINK_UID).findOne({
      where: { id: link.id },
      select: ['id', 'status', 'reactivatedAt'],
    })
    assert.equal(reactivated.status, 'active')
    assert.ok(reactivated.reactivatedAt)

    const reverseRows = await app.db.query(LINK_UID).findMany({
      where: {
        tenant: { id: { $eq: tenantA.id } },
        structuredNode: { id: { $eq: draftNode.id } },
        status: 'active',
      },
      populate: {
        learningObject: { select: ['id', 'code', 'title', 'learningObjectStatus'] },
      },
    })
    assert.equal(reverseRows.some((row) => row.learningObject?.id === learningObjectA.id), true)
    assert.equal(reverseRows.some((row) => row.learningObject?.id === learningObjectB.id), false)

    const remainingLinks = await app.db.query(LINK_UID).count({
      where: {
        tenant: { id: { $eq: tenantA.id } },
        learningObject: { id: { $eq: learningObjectA.id } },
      },
    })
    assert.equal(remainingLinks, 1)
  } finally {
    await app.db.query(LINK_UID).deleteMany({
      where: {
        tenant: { id: { $in: [tenantA.id, tenantB.id] } },
      },
    })
    await app.db.query(LO_UID).deleteMany({ where: { id: { $in: [learningObjectA.id, learningObjectB.id] } } })
  }
})
