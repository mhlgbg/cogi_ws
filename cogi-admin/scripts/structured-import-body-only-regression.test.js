const test = require('node:test')
const assert = require('node:assert/strict')

const {
  buildUpdateDataForExistingNode,
  getParentConflictMessageForExistingNode,
  resolveParentForUpdate,
  snapshotFromNode,
} = require('../src/api/platform-structured-import/services/import-update-utils')
const {
  BODY_FORMAT_TEXT,
  normalizeBodyFormat,
  sanitizeBodyByFormat,
  validateBodyFormatForNodeType,
} = require('../src/api/structured-node/services/structured-node-html')

test('body-only patch keeps parent, sortOrder, title, metadata, requirement, criterion', async () => {
  const existingNode = {
    title: 'I. ĐẶC ĐIỂM MÔN HỌC',
    body: 'old body',
    bodyFormat: 'text',
    requirement: { a: 1 },
    criterion: { b: 2 },
    metadata: { sourceReference: 'ref-1', tag: 'x' },
    sortOrder: 7,
  }
  const importNode = { keyCode: 'I', body: 'new body only' }

  const parentId = await resolveParentForUpdate(1, importNode, 999, async () => {
    throw new Error('resolveParentNode should not be called when parentKeyCode is missing')
  }, null)

  const updateData = buildUpdateDataForExistingNode(existingNode, importNode, parentId)

  assert.equal(updateData.parent, 999)
  assert.equal(updateData.title, 'I. ĐẶC ĐIỂM MÔN HỌC')
  assert.equal(updateData.sortOrder, 7)
  assert.equal(updateData.body, 'new body only')
  assert.equal(updateData.bodyFormat, 'text')
  assert.deepEqual(updateData.requirement, { a: 1 })
  assert.deepEqual(updateData.criterion, { b: 2 })
  assert.deepEqual(updateData.metadata, { sourceReference: 'ref-1', tag: 'x' })
})

test('explicit parentKeyCode null clears parent', async () => {
  const importNode = { keyCode: 'I', parentKeyCode: null }
  const parentId = await resolveParentForUpdate(1, importNode, 555, async () => 777, null)
  assert.equal(parentId, null)
})

test('explicit parentKeyCode resolves parent node', async () => {
  const importNode = { keyCode: 'I', parentKeyCode: 'ROOT' }
  let called = false
  const parentId = await resolveParentForUpdate(1, importNode, 555, async (_treeId, keyCode) => {
    called = true
    assert.equal(keyCode, 'ROOT')
    return 42
  }, null)

  assert.equal(called, true)
  assert.equal(parentId, 42)
})

test('existing node parent change is rejected when parentKeyCode differs', async () => {
  const message = await getParentConflictMessageForExistingNode(
    1,
    { keyCode: 'I', parentKeyCode: 'ROOT' },
    null,
    null,
    async (_treeId, _parentKeyCode) => 42,
    null,
  )

  assert.equal(Boolean(message), true)
  assert.match(message, /Parent change is not allowed/)
})

test('existing node parentKeyCode omitted has no parent conflict', async () => {
  const message = await getParentConflictMessageForExistingNode(
    1,
    { keyCode: 'I', body: 'new body only' },
    null,
    null,
    async () => 42,
    null,
  )

  assert.equal(message, '')
})

test('bodyFormat-only patch keeps body content and updates format', async () => {
  const existingNode = {
    title: 'Node',
    body: '<script>alert(1)</script><p>Safe</p>',
    bodyFormat: 'text',
    requirement: null,
    criterion: null,
    metadata: null,
    sortOrder: 0,
  }
  const importNode = { keyCode: 'NODE-1', bodyFormat: 'html' }
  const updateData = buildUpdateDataForExistingNode(existingNode, importNode, null)

  assert.equal(updateData.bodyFormat, 'html')
  assert.match(updateData.body, /<p>Safe<\/p>/)
  assert.doesNotMatch(updateData.body, /<script/i)
})

test('snapshot includes normalized bodyFormat', async () => {
  const snapshot = snapshotFromNode({ title: 'A', body: 'B', bodyFormat: 'HTML', sortOrder: 1 })
  assert.equal(snapshot.bodyFormat, 'html')
})

test('html bodyFormat is rejected for requirement/criterion', async () => {
  const reqMessage = validateBodyFormatForNodeType('requirement', 'html')
  const criterionMessage = validateBodyFormatForNodeType('criterion', 'html')
  const sectionMessage = validateBodyFormatForNodeType('section', 'html')
  assert.match(reqMessage, /does not allow bodyFormat=html/)
  assert.match(criterionMessage, /does not allow bodyFormat=html/)
  assert.equal(sectionMessage, '')
})

test('bodyFormat helper defaults and html sanitizer are stable', async () => {
  assert.equal(normalizeBodyFormat(undefined, BODY_FORMAT_TEXT), 'text')
  assert.equal(normalizeBodyFormat('unknown', BODY_FORMAT_TEXT), 'text')
  const sanitized = sanitizeBodyByFormat('<iframe src=\"https://evil\"></iframe><p>ok</p>', 'html')
  assert.equal(sanitized.includes('iframe'), false)
  assert.match(sanitized, /<p>ok<\/p>/)
})
