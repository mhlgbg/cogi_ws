import crypto from 'node:crypto'
const {
  buildUpdateDataForExistingNode,
  getParentConflictMessageForExistingNode,
  snapshotFromNode,
} = require('./import-update-utils')
const {
  BODY_FORMAT_TEXT,
  normalizeBodyFormat,
  validateBodyFormatForNodeType,
} = require('../../structured-node/services/structured-node-html')

const TREE_UID = 'api::structured-tree.structured-tree'
const NODE_UID = 'api::structured-node.structured-node'
const NODE_TYPE_UID = 'api::structured-node-type.structured-node-type'

const MAX_FILE_BYTES = 5 * 1024 * 1024
const MAX_NODES = 5000
const PREVIEW_STORE = (globalThis as any).__cogiStructuredImportPreviewStore || ((globalThis as any).__cogiStructuredImportPreviewStore = new Map())
const PREVIEW_TTL_MS = 15 * 60 * 1000

async function computeTreeSnapshotHash(treeId: any): Promise<string> {
  const rows = await strapi.db.query(NODE_UID).findMany({
    where: { tree: treeId },
    select: ['id', 'keyCode', 'title', 'body', 'bodyFormat', 'status', 'sortOrder', 'requirement', 'criterion', 'metadata'],
    populate: { nodeType: { select: ['id', 'typeCode'] }, parent: { select: ['id', 'keyCode'] } },
  })

  const normalized = (rows || []).map((row: any) => ({
    keyCode: normalizeKey(row.keyCode),
    nodeTypeCode: row.nodeType?.typeCode || '',
    parentKeyCode: normalizeKey(row.parent?.keyCode),
    title: row.title || '',
    body: row.body || '',
    bodyFormat: normalizeBodyFormat(row.bodyFormat, BODY_FORMAT_TEXT),
    status: row.status || 'draft',
    sortOrder: row.sortOrder || 0,
    requirement: row.requirement || null,
    criterion: row.criterion || null,
    metadata: row.metadata || null,
  })).sort((a: any, b: any) => a.keyCode.localeCompare(b.keyCode))

  return computeHash(normalized)
}

function normalizeKey(value: any): string {
  if (!value) return ''
  return String(value).trim().replace(/\s+/g, ' ')
}

function computeHash(data: any): string {
  return crypto.createHash('sha256').update(JSON.stringify(data ?? null)).digest('hex')
}

function validateNodeData(node: any): string[] {
  const errors = []
  if (!node.keyCode) errors.push('keyCode is required')
  if (!node.nodeTypeCode) errors.push('nodeTypeCode is required')
  if (node.title !== undefined && typeof node.title !== 'string') errors.push('title must be a string')
  if (node.body !== undefined && typeof node.body !== 'string') errors.push('body must be a string')
  if (node.bodyFormat !== undefined && !['text', 'html'].includes(String(node.bodyFormat).trim().toLowerCase())) {
    errors.push('bodyFormat must be one of: text, html')
  }
  return errors
}

async function resolveNodeType(treeId: any, typeCode: any): Promise<any> {
  const normalized = normalizeKey(typeCode)
  if (!normalized) return null

  const nodeType = await strapi.db.query(NODE_TYPE_UID).findOne({
    where: { typeCode: normalized },
    select: ['id'],
  })

  return nodeType?.id || null
}

async function findExistingNode(treeId: any, keyCode: any): Promise<any> {
  const normalized = normalizeKey(keyCode)
  if (!normalized) return null

  return strapi.db.query(NODE_UID).findOne({
    where: { tree: treeId, keyCode: normalized },
    select: ['id', 'keyCode', 'title', 'body', 'bodyFormat', 'requirement', 'criterion', 'metadata', 'status', 'sortOrder'],
    populate: {
      nodeType: { select: ['id', 'typeCode'] },
      parent: { select: ['id', 'keyCode'] },
    },
  })
}

async function resolveParentNode(treeId: any, parentKeyCode: any): Promise<any> {
  if (!parentKeyCode) return null

  const normalized = normalizeKey(parentKeyCode)
  if (!normalized) return null

  const parent = await strapi.db.query(NODE_UID).findOne({
    where: { tree: treeId, keyCode: normalized },
    select: ['id'],
  })

  return parent?.id || null
}

function detectCycleInNodes(nodes: any[], nodeToParentMap: Map<any, any>): any[] {
  const cycles: any[] = []

  const visitNode = (nodeId: any, visited: Set<any> = new Set(), stack: any[] = []): boolean => {
    if (visited.has(nodeId)) return false

    const parentNodeId = nodeToParentMap.get(nodeId)
    if (!parentNodeId) return false

    if (stack.includes(parentNodeId)) {
      cycles.push({
        node: nodeId,
        cycle: [...stack, parentNodeId, nodeId],
      })
      return true
    }

    visited.add(nodeId)
    visitNode(parentNodeId, visited, [...stack, nodeId])
    return false
  }

  for (const node of nodes) {
    visitNode(node.id || node.keyCode)
  }

  return cycles
}

export default {
  async preview(ctx: any) {
    const { treeId, nodes, nodeTypes, treeCode: exportedTreeCode } = ctx.request.body

    if (!treeId) {
      return ctx.badRequest('treeId is required')
    }

    if (!Array.isArray(nodes) || nodes.length === 0) {
      return ctx.badRequest('nodes must be a non-empty array')
    }

    if (nodes.length > MAX_NODES) {
      return ctx.badRequest(`Exceeded maximum nodes (${MAX_NODES}). Provided: ${nodes.length}`)
    }

    try {
      const tree = await (strapi.entityService as any).findOne(TREE_UID, treeId, { fields: ['id', 'treeCode'] })
      if (!tree) {
        return ctx.notFound('Tree not found')
      }

      const payloadHash = computeHash({ treeId, nodes, nodeTypes: nodeTypes || null, treeCode: exportedTreeCode || null })
      const currentSnapshotHash = await computeTreeSnapshotHash(treeId)
      const previewId = `preview-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`

      const validationErrors: any[] = []
      const nodeIndexMap = new Map()
      const parentRefMap = new Map()
      const summary: Record<string, any> = { new: 0, updated: 0, unchanged: 0, conflicts: 0, errors: [] }
      const nodeTypeSummary: Record<string, any> = {
        existing: [],
        missing: [],
        conflicts: [],
      }
      const missingTypeCodes = new Set<string>()

      if (Array.isArray(nodeTypes)) {
        const seenTypeCodes = new Set<string>()
        for (const definition of nodeTypes) {
          const typeCode = normalizeKey((definition as any)?.typeCode)
          if (!typeCode) {
            nodeTypeSummary.conflicts.push({
              typeCode: '',
              errors: ['Node type definition is missing typeCode'],
            })
            summary.conflicts++
            continue
          }
          if (seenTypeCodes.has(typeCode)) {
            nodeTypeSummary.conflicts.push({
              typeCode,
              errors: ['Duplicate typeCode within nodeTypes'],
            })
            summary.conflicts++
            continue
          }
          seenTypeCodes.add(typeCode)

          const existingType = await strapi.db.query(NODE_TYPE_UID).findOne({
            where: { typeCode },
            select: ['id', 'typeCode', 'title', 'description', 'status', 'allowedParentTypes', 'metadata'],
          })

          if (!existingType) {
            if (!normalizeKey((definition as any)?.title)) {
              nodeTypeSummary.conflicts.push({
                typeCode,
                errors: ['Missing Node Type title'],
              })
              summary.conflicts++
              continue
            }
            missingTypeCodes.add(typeCode)
            nodeTypeSummary.missing.push({
              typeCode,
              title: String((definition as any)?.title || ''),
            })
            continue
          }

          const definitionConflicts: string[] = []
          for (const fieldName of ['title', 'description', 'status', 'allowedParentTypes', 'metadata']) {
            if (!Object.prototype.hasOwnProperty.call(definition || {}, fieldName)) continue
            const importedValue = (definition as any)[fieldName] ?? null
            const existingValue = (existingType as any)[fieldName] ?? null
            if (JSON.stringify(importedValue) !== JSON.stringify(existingValue)) {
              definitionConflicts.push(fieldName)
            }
          }

          if (definitionConflicts.length > 0) {
            nodeTypeSummary.conflicts.push({
              typeCode,
              errors: [`Existing definition differs in: ${definitionConflicts.join(', ')}. Existing values will be preserved.`],
            })
          } else {
            nodeTypeSummary.existing.push({
              typeCode,
              title: (existingType as any)?.title || '',
            })
          }
        }
      }

      const treeCodeMismatch = exportedTreeCode
        && normalizeKey(exportedTreeCode) !== normalizeKey((tree as any).treeCode)
        ? {
            exportedTreeCode: normalizeKey(exportedTreeCode),
            selectedTreeCode: normalizeKey((tree as any).treeCode),
            message: 'JSON treeCode does not match the selected tree. Import will use the selected treeId only.',
          }
        : null

      for (let i = 0; i < nodes.length; i++) {
        const nodeData = nodes[i]
        const idx = i + 1

        const nodeErrors = validateNodeData(nodeData)
        if (nodeErrors.length > 0) {
          validationErrors.push({
            rowNumber: idx,
            keyCode: nodeData.keyCode || 'N/A',
            errors: nodeErrors,
          })
          summary.conflicts++
          continue
        }

        const normalizedKeyCode = normalizeKey(nodeData.keyCode)
        if (nodeIndexMap.has(normalizedKeyCode)) {
          validationErrors.push({
            rowNumber: idx,
            keyCode: nodeData.keyCode,
            errors: ['Duplicate keyCode within import'],
          })
          summary.conflicts++
          continue
        }

        nodeIndexMap.set(normalizedKeyCode, { ...nodeData, rowNumber: idx })

        if (nodeData.parentKeyCode) {
          const parentKey = normalizeKey(nodeData.parentKeyCode)
          parentRefMap.set(normalizedKeyCode, parentKey)
        }
      }

      const cycleCheckResult = detectCycleInNodes(Array.from(nodeIndexMap.values()), parentRefMap)
      if (cycleCheckResult.length > 0) {
        for (const cycleInfo of cycleCheckResult) {
          validationErrors.push({
            keyCode: cycleInfo.node,
            errors: [`Cycle detected: ${cycleInfo.cycle.join(' -> ')}`],
          })
          summary.conflicts++
        }
      }

      for (const [normalizedKeyCode, nodeData] of nodeIndexMap.entries()) {
        if (validationErrors.some((e: any) => normalizeKey(e.keyCode) === normalizedKeyCode)) {
          continue
        }

        const parentKeyCode = normalizeKey((nodeData as any)?.parentKeyCode)
        if (parentKeyCode) {
          const parentExistsInTree = !!(await resolveParentNode(treeId, parentKeyCode))
          const parentExistsInImport = nodeIndexMap.has(parentKeyCode)
          if (!parentExistsInTree && !parentExistsInImport) {
            validationErrors.push({
              rowNumber: (nodeData as any).rowNumber,
              keyCode: nodeData.keyCode,
              errors: [`Parent keyCode "${parentKeyCode}" not found in this tree or in the current import batch`],
            })
            summary.conflicts++
            continue
          }
        }

        const typeId = await resolveNodeType(treeId, nodeData.nodeTypeCode)
        const importedTypeCode = normalizeKey(nodeData.nodeTypeCode)
        if (!typeId && !missingTypeCodes.has(importedTypeCode)) {
          validationErrors.push({
            rowNumber: (nodeData as any).rowNumber,
            keyCode: nodeData.keyCode,
            errors: [`Node type "${nodeData.nodeTypeCode}" not found`],
          })
          summary.conflicts++
          continue
        }

        const existingNode = await findExistingNode(treeId, nodeData.keyCode)
        const existingNodeTypeCode = String((existingNode as any)?.nodeType?.typeCode || '').trim().toLowerCase()
        const importNodeTypeCode = String((nodeData as any)?.nodeTypeCode || '').trim().toLowerCase()
        if (existingNode && existingNodeTypeCode && importNodeTypeCode && existingNodeTypeCode !== importNodeTypeCode) {
          validationErrors.push({
            rowNumber: (nodeData as any).rowNumber,
            keyCode: nodeData.keyCode,
            errors: [`Node type change is not allowed for existing node "${nodeData.keyCode}". Current type: ${existingNodeTypeCode}, requested: ${importNodeTypeCode}.`],
          })
          summary.conflicts++
          continue
        }

        const targetNodeTypeCode = existingNodeTypeCode || importNodeTypeCode
        const resolvedBodyFormat = normalizeBodyFormat((nodeData as any)?.bodyFormat, BODY_FORMAT_TEXT)
        const bodyFormatValidationError = validateBodyFormatForNodeType(targetNodeTypeCode, resolvedBodyFormat)
        if (bodyFormatValidationError) {
          validationErrors.push({
            rowNumber: (nodeData as any).rowNumber,
            keyCode: nodeData.keyCode,
            errors: [bodyFormatValidationError],
          })
          summary.conflicts++
          continue
        }

        if (existingNode) {
          const existingParentId = (existingNode as any)?.parent?.id || null
          const parentConflictMessage = await getParentConflictMessageForExistingNode(
            treeId,
            nodeData,
            existingParentId,
            (existingNode as any)?.parent?.keyCode || null,
            resolveParentNode,
            null,
          )

          if (parentConflictMessage) {
            validationErrors.push({
              rowNumber: (nodeData as any).rowNumber,
              keyCode: nodeData.keyCode,
              errors: [parentConflictMessage],
            })
            summary.conflicts++
            continue
          }

          const nextData = buildUpdateDataForExistingNode({
            ...existingNode,
            bodyFormat: normalizeBodyFormat((existingNode as any)?.bodyFormat, BODY_FORMAT_TEXT),
          }, {
            ...nodeData,
            bodyFormat: resolvedBodyFormat,
          }, existingParentId)

          const newDataHash = computeHash({
            keyCode: normalizedKeyCode,
            nodeTypeCode: nodeData.nodeTypeCode,
            ...snapshotFromNode({
              ...nextData,
              parentId: nextData.parent ?? null,
            }),
          })

          const existingDataHash = computeHash({
            keyCode: existingNode.keyCode,
            nodeTypeCode: (existingNode as any).nodeType?.typeCode,
            ...snapshotFromNode({
              ...existingNode,
              parentId: (existingNode as any)?.parent?.id || null,
            }),
          })

          if (newDataHash === existingDataHash) {
            summary.unchanged++
          } else {
            summary.updated++
          }
        } else {
          summary.new++
        }
      }

      const preview = {
        previewId,
        treeId,
        treCode: (tree as any).treeCode,
        treeCode: normalizeKey((tree as any).treeCode),
        exportedTreeCode: exportedTreeCode ? normalizeKey(exportedTreeCode) : null,
        treeCodeMismatch,
        timestamp: new Date().toISOString(),
        expiresAt: new Date(Date.now() + PREVIEW_TTL_MS).toISOString(),
        payloadHash,
        snapshotHash: currentSnapshotHash,
        totalNodes: nodes.length,
        validationErrors,
        summary,
        nodes: Array.from(nodeIndexMap.values()),
        nodeTypes: Array.isArray(nodeTypes) ? nodeTypes : null,
        nodeTypeSummary,
      }

      PREVIEW_STORE.set(previewId, preview)

      ctx.body = {
        previewId,
        timestamp: preview.timestamp,
        expiresAt: preview.expiresAt,
        payloadHash,
        snapshotHash: currentSnapshotHash,
        totalNodes: nodes.length,
        summary,
        validationErrors: validationErrors.slice(0, 100),
        warnings: validationErrors.length > 100 ? `Showing first 100 errors, total: ${validationErrors.length}` : undefined,
        nodeTypeSummary,
        treeCodeMismatch,
      }
    } catch (error: any) {
      ctx.internalServerError(error.message)
    }
  },

  async getPreview(ctx: any) {
    const { previewId } = ctx.params

    try {
      const preview = PREVIEW_STORE.get(previewId)

      if (!preview) {
        return ctx.notFound('Preview not found or expired')
      }

      if (new Date(preview.expiresAt) < new Date()) {
        PREVIEW_STORE.delete(previewId)
        return ctx.notFound('Preview expired')
      }

      ctx.body = preview
    } catch (error: any) {
      ctx.internalServerError(error.message)
    }
  },
}
