function normalizeParentKeyValue(value) {
  if (value === null || value === undefined) return ''
  return String(value).trim().replace(/\s+/g, ' ')
}

function hasOwnField(source, fieldName) {
  return Object.prototype.hasOwnProperty.call(source || {}, fieldName)
}

function normalizeMetadataValue(metadata) {
  if (metadata && typeof metadata === 'object' && !Array.isArray(metadata)) {
    const cleanEntries = Object.entries(metadata).filter(([, value]) => value !== undefined)
    return cleanEntries.length > 0 ? Object.fromEntries(cleanEntries) : null
  }
  return null
}

function mergeMetadataForUpdate(existingMetadata, importNode) {
  const base = existingMetadata && typeof existingMetadata === 'object' && !Array.isArray(existingMetadata)
    ? { ...existingMetadata }
    : {}

  if (hasOwnField(importNode, 'metadata')) {
    const importMetadata = normalizeMetadataValue(importNode.metadata)
    if (importMetadata) {
      Object.assign(base, importMetadata)
    } else {
      for (const key of Object.keys(base)) delete base[key]
    }
  }

  if (hasOwnField(importNode, 'sourceReference')) {
    base.sourceReference = importNode.sourceReference || null
  }

  const entries = Object.entries(base).filter(([, value]) => value !== undefined)
  return entries.length > 0 ? Object.fromEntries(entries) : null
}

function resolveFieldValue(existingValue, importNode, fieldName) {
  if (hasOwnField(importNode, fieldName)) {
    return importNode[fieldName]
  }
  return existingValue
}

async function resolveParentForUpdate(treeId, importNode, existingParentId, resolveParentNode, trx) {
  if (!hasOwnField(importNode, 'parentKeyCode')) {
    return existingParentId ?? null
  }

  const parentKeyCode = importNode.parentKeyCode
  if (parentKeyCode === null || parentKeyCode === undefined || String(parentKeyCode).trim() === '') {
    return null
  }

  const normalizedParentKey = normalizeParentKeyValue(parentKeyCode)
  return await resolveParentNode(treeId, normalizedParentKey, trx)
}

function isSameParentId(leftParentId, rightParentId, leftKeyCode, rightKeyCode) {
  const left = leftParentId === undefined ? null : leftParentId
  const right = rightParentId === undefined ? null : rightParentId
  if (left === null && right === null) return true
  if (leftKeyCode && rightKeyCode && normalizeParentKeyValue(leftKeyCode) === normalizeParentKeyValue(rightKeyCode)) return true
  if (left !== null && right !== null) return Number(left) === Number(right)
  return false
}

async function getParentConflictMessageForExistingNode(treeId, importNode, existingParentId, existingParentKeyCode, resolveParentNode, trx) {
  if (!hasOwnField(importNode, 'parentKeyCode')) return ''

  const requestedParentKey = normalizeParentKeyValue(importNode.parentKeyCode)
  const currentParentKey = normalizeParentKeyValue(existingParentKeyCode)

  if (!requestedParentKey && !currentParentKey) return ''
  if (requestedParentKey && currentParentKey && requestedParentKey === currentParentKey) return ''

  const requestedParentId = await resolveParentForUpdate(treeId, importNode, existingParentId, resolveParentNode, trx)
  if (isSameParentId(requestedParentId, existingParentId, requestedParentKey, currentParentKey)) return ''

  const requestedKey = requestedParentKey || '(root)'
  const currentKey = currentParentKey || '(root)'

  return `Parent change is not allowed for existing node "${importNode.keyCode}". Current parent: ${currentKey}, requested: ${requestedKey}.`
}

function buildUpdateDataForExistingNode(existingNode, importNode, parentId) {
  const nextMetadata = mergeMetadataForUpdate(existingNode?.metadata || null, importNode || {})
  const titleValue = resolveFieldValue(existingNode?.title || '', importNode, 'title')
  const nextBodyFormat = normalizeBodyFormat(
    resolveFieldValue(existingNode?.bodyFormat || BODY_FORMAT_TEXT, importNode, 'bodyFormat'),
    BODY_FORMAT_TEXT,
  )
  const nextBody = sanitizeBodyByFormat(
    resolveFieldValue(existingNode?.body, importNode, 'body'),
    nextBodyFormat,
  )

  return {
    title: titleValue === undefined || titleValue === null ? '' : String(titleValue),
    body: nextBody,
    bodyFormat: nextBodyFormat,
    requirement: resolveFieldValue(existingNode?.requirement, importNode, 'requirement'),
    criterion: resolveFieldValue(existingNode?.criterion, importNode, 'criterion'),
    metadata: nextMetadata,
    parent: parentId ?? null,
    sortOrder: resolveFieldValue(existingNode?.sortOrder ?? 0, importNode, 'sortOrder'),
  }
}

function snapshotFromNode(node) {
  return {
    title: node?.title || '',
    body: node?.body || '',
    bodyFormat: normalizeBodyFormat(node?.bodyFormat || BODY_FORMAT_TEXT, BODY_FORMAT_TEXT),
    requirement: node?.requirement || null,
    criterion: node?.criterion || null,
    metadata: node?.metadata || null,
    parentId: node?.parentId ?? node?.parent ?? null,
    sortOrder: node?.sortOrder ?? 0,
  }
}

module.exports = {
  hasOwnField,
  mergeMetadataForUpdate,
  resolveFieldValue,
  resolveParentForUpdate,
  getParentConflictMessageForExistingNode,
  buildUpdateDataForExistingNode,
  snapshotFromNode,
}
const {
  BODY_FORMAT_TEXT,
  normalizeBodyFormat,
  sanitizeBodyByFormat,
} = require('../../structured-node/services/structured-node-html')
