const NODE_UID = 'api::structured-node.structured-node'
const TREE_UID = 'api::structured-tree.structured-tree'

const SCHEMA_VERSION = '1.0'
const QUERY_PAGE_SIZE = 500

function normalizeKey(value) {
  if (value === null || value === undefined) return ''
  return String(value).trim().replace(/\s+/g, ' ')
}

function sortTreeNodes(nodes) {
  const nodeByKey = new Map()
  const duplicateKeys = []

  for (const node of nodes) {
    const keyCode = normalizeKey(node?.keyCode)
    if (!keyCode) {
      throw new Error('Structured tree contains a node without keyCode')
    }
    if (nodeByKey.has(keyCode)) duplicateKeys.push(keyCode)
    nodeByKey.set(keyCode, node)
  }

  if (duplicateKeys.length > 0) {
    throw new Error(`Duplicate keyCode in tree: ${duplicateKeys.slice(0, 5).join(', ')}`)
  }

  for (const node of nodes) {
    const parentKeyCode = normalizeKey(node?.parent?.keyCode)
    if (parentKeyCode && !nodeByKey.has(parentKeyCode)) {
      throw new Error(`Parent "${parentKeyCode}" for node "${node.keyCode}" is outside the exported tree or missing`)
    }
  }

  const depthByKey = new Map()
  const getDepth = (keyCode, path = new Set()) => {
    if (depthByKey.has(keyCode)) return depthByKey.get(keyCode)
    if (path.has(keyCode)) {
      throw new Error(`Cycle detected at node "${keyCode}"`)
    }

    const node = nodeByKey.get(keyCode)
    const parentKeyCode = normalizeKey(node?.parent?.keyCode)
    if (!parentKeyCode) {
      depthByKey.set(keyCode, 0)
      return 0
    }

    const nextPath = new Set(path)
    nextPath.add(keyCode)
    const depth = getDepth(parentKeyCode, nextPath) + 1
    depthByKey.set(keyCode, depth)
    return depth
  }

  for (const keyCode of nodeByKey.keys()) getDepth(keyCode)

  return [...nodes].sort((left, right) => {
    const leftKey = normalizeKey(left.keyCode)
    const rightKey = normalizeKey(right.keyCode)
    const depthDifference = depthByKey.get(leftKey) - depthByKey.get(rightKey)
    if (depthDifference !== 0) return depthDifference

    const leftParent = normalizeKey(left.parent?.keyCode)
    const rightParent = normalizeKey(right.parent?.keyCode)
    const parentDifference = leftParent.localeCompare(rightParent)
    if (parentDifference !== 0) return parentDifference

    const sortDifference = Number(left.sortOrder || 0) - Number(right.sortOrder || 0)
    if (sortDifference !== 0) return sortDifference
    return leftKey.localeCompare(rightKey)
  })
}

function buildExportPayload(tree, rawNodes, exportedAt = new Date().toISOString()) {
  const sortedNodes = sortTreeNodes(rawNodes)
  const usedNodeTypes = new Map()
  const nodesByType = {}

  for (const nodeType of tree?.nodeTypes || []) {
    const nodeTypeCode = normalizeKey(nodeType?.typeCode)
    if (nodeTypeCode) {
      usedNodeTypes.set(nodeTypeCode, {
        typeCode: nodeTypeCode,
        title: nodeType.title || '',
        description: nodeType.description ?? null,
        status: nodeType.status || null,
        allowedParentTypes: nodeType.allowedParentTypes ?? null,
        metadata: nodeType.metadata ?? null,
      })
    }
  }

  const nodes = sortedNodes.map((node) => {
    const nodeType = node?.nodeType || {}
    const nodeTypeCode = normalizeKey(nodeType.typeCode)
    if (!nodeTypeCode) {
      throw new Error(`Node "${node.keyCode}" does not have a node type`)
    }

    nodesByType[nodeTypeCode] = (nodesByType[nodeTypeCode] || 0) + 1
    if (!usedNodeTypes.has(nodeTypeCode)) {
      usedNodeTypes.set(nodeTypeCode, {
        typeCode: nodeTypeCode,
        title: nodeType.title || '',
        description: nodeType.description ?? null,
        status: nodeType.status || null,
        allowedParentTypes: nodeType.allowedParentTypes ?? null,
        metadata: nodeType.metadata ?? null,
      })
    }

    return {
      keyCode: normalizeKey(node.keyCode),
      parentKeyCode: normalizeKey(node.parent?.keyCode) || null,
      nodeTypeCode,
      title: node.title ?? '',
      body: node.body ?? '',
      bodyFormat: node.bodyFormat || 'text',
      requirement: node.requirement ?? null,
      criterion: node.criterion ?? null,
      metadata: node.metadata ?? null,
      sortOrder: Number(node.sortOrder || 0),
      status: node.status || 'draft',
    }
  })

  const rootNodeCount = nodes.filter((node) => node.parentKeyCode === null).length

  return {
    schemaVersion: SCHEMA_VERSION,
    exportedAt,
    treeCode: normalizeKey(tree.treeCode),
    title: tree.title || '',
    description: tree.description ?? null,
    body: tree.body ?? null,
    status: tree.status || 'draft',
    nodeTypes: [...usedNodeTypes.values()].sort((left, right) => left.typeCode.localeCompare(right.typeCode)),
    statistics: {
      totalNodes: nodes.length,
      rootNodes: rootNodeCount,
      childNodes: nodes.length - rootNodeCount,
      nodesByType,
    },
    nodes,
  }
}

function treeRefWhere(treeRef) {
  const stringRef = String(treeRef || '').trim()
  if (!stringRef) return null

  if (/^\d+$/.test(stringRef)) {
    return {
      $or: [
        { id: Number(stringRef) },
        { documentId: stringRef },
      ],
    }
  }

  return {
    $or: [
      { documentId: stringRef },
      { treeCode: stringRef },
    ],
  }
}

async function getTreeForExport(strapi, treeRef) {
  const where = treeRefWhere(treeRef)
  if (!where) return null

  return strapi.db.query(TREE_UID).findOne({
    where,
    select: ['id', 'documentId', 'treeCode', 'title', 'description', 'body', 'status'],
    populate: {
      nodeTypes: {
        select: [
          'typeCode',
          'title',
          'description',
          'status',
          'allowedParentTypes',
          'metadata',
        ],
      },
    },
  })
}

async function getAllTreeNodes(strapi, treeId) {
  const nodes = []
  let offset = 0

  while (true) {
    const page = await strapi.db.query(NODE_UID).findMany({
      where: { tree: treeId },
      orderBy: { id: 'asc' },
      select: [
        'id',
        'keyCode',
        'title',
        'body',
        'bodyFormat',
        'requirement',
        'criterion',
        'metadata',
        'status',
        'sortOrder',
      ],
      populate: {
        parent: {
          select: ['id', 'keyCode'],
        },
        nodeType: {
          select: [
            'id',
            'typeCode',
            'title',
            'description',
            'status',
            'allowedParentTypes',
            'metadata',
          ],
        },
      },
      limit: QUERY_PAGE_SIZE,
      offset,
    })

    if (!Array.isArray(page) || page.length === 0) break
    nodes.push(...page)
    if (page.length < QUERY_PAGE_SIZE) break
    offset += page.length
  }

  return nodes
}

async function validateParentTreeScope(strapi, treeId, nodes) {
  const parentIds = [...new Set(
    nodes
      .map((node) => node?.parent?.id)
      .filter((parentId) => parentId !== null && parentId !== undefined)
      .map(Number),
  )]

  for (let offset = 0; offset < parentIds.length; offset += QUERY_PAGE_SIZE) {
    const parentPage = parentIds.slice(offset, offset + QUERY_PAGE_SIZE)
    const parents = await strapi.db.query(NODE_UID).findMany({
      where: { id: { $in: parentPage } },
      select: ['id'],
      populate: { tree: { select: ['id'] } },
    })
    const parentTreeById = new Map(parents.map((parent) => [Number(parent.id), Number(parent.tree?.id)]))

    for (const node of nodes) {
      const parentId = Number(node?.parent?.id)
      if (!parentId) continue
      if (parentPage.includes(parentId) && parentTreeById.get(parentId) !== Number(treeId)) {
        throw new Error(`Node "${node.keyCode}" has a parent in another tree`)
      }
    }
  }
}

function createExportFileName(treeCode, exportedAt = new Date()) {
  const date = exportedAt instanceof Date ? exportedAt : new Date(exportedAt)
  const pad = (value) => String(value).padStart(2, '0')
  const timestamp = [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    '-',
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds()),
  ].join('')
  const safeTreeCode = String(treeCode || 'structured-tree').replace(/[^A-Za-z0-9._-]+/g, '-')
  return `${safeTreeCode}-export-${timestamp}.json`
}

async function exportStructuredTree(strapi, treeRef, exportedAt = new Date()) {
  const tree = await getTreeForExport(strapi, treeRef)
  if (!tree) return null

  const nodes = await getAllTreeNodes(strapi, tree.id)
  const payload = buildExportPayload(tree, nodes, exportedAt.toISOString())
  await validateParentTreeScope(strapi, tree.id, nodes)

  return {
    payload,
    fileName: createExportFileName(tree.treeCode, exportedAt),
    contentType: 'application/json; charset=utf-8',
    body: Buffer.from(`${JSON.stringify(payload, null, 2)}\n`, 'utf8'),
  }
}

module.exports = {
  QUERY_PAGE_SIZE,
  SCHEMA_VERSION,
  buildExportPayload,
  createExportFileName,
  exportStructuredTree,
  getAllTreeNodes,
  getTreeForExport,
  sortTreeNodes,
  treeRefWhere,
  validateParentTreeScope,
}
