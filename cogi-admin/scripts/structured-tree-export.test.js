const assert = require('node:assert/strict')
const test = require('node:test')

const {
  buildExportPayload,
  createExportFileName,
  sortTreeNodes,
} = require('../src/api/structured-tree/services/structured-tree-export')

const nodeType = {
  typeCode: 'section',
  title: 'Section',
  description: 'Section description',
  status: 'active',
  allowedParentTypes: [],
  metadata: { order: 1 },
}

test('export preserves import-compatible nodes and stable parent keys', () => {
  const tree = {
    treeCode: 'MATH-2018',
    title: 'Math',
    description: 'Description',
    body: '<p>Tree body</p>',
    status: 'active',
  }
  const rows = [
    {
      keyCode: 'CHILD',
      title: 'Child',
      body: '<p>Latest body</p>',
      bodyFormat: 'html',
      requirement: { id: 'R1' },
      criterion: { id: 'C1' },
      metadata: { sourceReference: 'DOC-1', page: 5 },
      status: 'active',
      sortOrder: 2,
      parent: { keyCode: 'ROOT' },
      nodeType,
    },
    {
      keyCode: 'ROOT',
      title: 'Root',
      body: '',
      bodyFormat: 'text',
      requirement: null,
      criterion: null,
      metadata: null,
      status: 'draft',
      sortOrder: 0,
      parent: null,
      nodeType,
    },
  ]

  const payload = buildExportPayload(tree, rows, '2026-11-21T03:00:00.000Z')

  assert.equal(payload.schemaVersion, '1.0')
  assert.deepEqual(payload.nodes.map((node) => node.keyCode), ['ROOT', 'CHILD'])
  assert.deepEqual(payload.nodes[1], {
    keyCode: 'CHILD',
    parentKeyCode: 'ROOT',
    nodeTypeCode: 'section',
    title: 'Child',
    body: '<p>Latest body</p>',
    bodyFormat: 'html',
    requirement: { id: 'R1' },
    criterion: { id: 'C1' },
    metadata: { sourceReference: 'DOC-1', page: 5 },
    sortOrder: 2,
    status: 'active',
  })
  assert.deepEqual(payload.statistics, {
    totalNodes: 2,
    rootNodes: 1,
    childNodes: 1,
    nodesByType: { section: 2 },
  })
})

test('export rejects duplicate, missing-parent, and cyclic structures', () => {
  assert.throws(
    () => sortTreeNodes([
      { keyCode: 'DUPLICATE', sortOrder: 0, parent: null },
      { keyCode: 'DUPLICATE', sortOrder: 1, parent: null },
    ]),
    /Duplicate keyCode/,
  )

  assert.throws(
    () => sortTreeNodes([{ keyCode: 'CHILD', parent: { keyCode: 'MISSING' } }]),
    /outside the exported tree or missing/,
  )

  assert.throws(
    () => sortTreeNodes([
      { keyCode: 'A', parent: { keyCode: 'B' } },
      { keyCode: 'B', parent: { keyCode: 'A' } },
    ]),
    /Cycle detected/,
  )
})

test('export file names use the tree code and local timestamp', () => {
  const localDate = new Date(2026, 10, 21, 10, 34, 43)
  assert.equal(
    createExportFileName('MATH-2018', localDate),
    'MATH-2018-export-20261121-103443.json',
  )
})
