import api from '../../../api/axios'

function toText(value) {
  if (value === null || value === undefined) return ''
  return String(value).trim()
}

function readStatus(raw) {
  return toText(raw?.feeSheetStatus || raw?.status) || 'draft'
}

function normalizeFeeItem(raw) {
  if (!raw || typeof raw !== 'object') return null
  const amount = Number(raw.amount || 0)
  const paidAmount = Number(raw.paidAmount || 0)
  return {
    id: raw.id,
    itemName: toText(raw.itemName) || null,
    effectiveItemName: toText(raw.effectiveItemName),
    learner: raw.learner && typeof raw.learner === 'object'
      ? { id: raw.learner.id, code: toText(raw.learner.code), name: toText(raw.learner.name) }
      : null,
    learnerCodeSnapshot: toText(raw.learnerCodeSnapshot),
    learnerNameSnapshot: toText(raw.learnerNameSnapshot),
    quantity: Number(raw.quantity || 0),
    unitPrice: Number(raw.unitPrice || 0),
    discountPercent: Number(raw.discountPercent || 0),
    discountAmount: Number(raw.discountAmount || 0),
    grossAmount: Number(raw.grossAmount || 0),
    amount,
    paidAmount,
    remaining: Math.max(0, amount - paidAmount),
    status: toText(raw.status || raw.feeItemPaymentStatus) || 'unpaid',
    note: toText(raw.note),
  }
}

function normalizeFeeSheet(raw) {
  if (!raw || typeof raw !== 'object') return null
  const feeItems = (Array.isArray(raw.feeItems) ? raw.feeItems : []).map(normalizeFeeItem).filter(Boolean)
  return {
    id: raw.id,
    name: toText(raw.name),
    code: toText(raw.code),
    itemCode: toText(raw.itemCode),
    itemName: toText(raw.itemName),
    sourceCode: toText(raw.sourceCode),
    period: toText(raw.period),
    fromDate: raw.fromDate || null,
    toDate: raw.toDate || null,
    feeSheetStatus: readStatus(raw),
    status: readStatus(raw),
    isPubliclyPublished: raw.isPubliclyPublished === true,
    note: toText(raw.note),
    updatedAt: raw.updatedAt || null,
    feeItems,
    feeItemsCount: Number(raw.feeItemsCount || feeItems.length || 0),
  }
}

export async function getFeeSheetPage({ page = 1, pageSize = 10, q = '' } = {}) {
  const response = await api.get('/fee-sheets', {
    params: { 'pagination[page]': page, 'pagination[pageSize]': pageSize, q: toText(q), populate: '*' },
  })
  return {
    rows: (Array.isArray(response?.data?.data) ? response.data.data : []).map(normalizeFeeSheet).filter(Boolean),
    pagination: response?.data?.meta?.pagination || { page: 1, pageSize: 10, pageCount: 1, total: 0 },
  }
}

export async function getFeeSheetById(id) {
  const response = await api.get(`/fee-sheets/${id}`, { params: { populate: '*' } })
  return normalizeFeeSheet(response?.data?.data || null)
}

export async function createFeeSheet(payload) {
  const response = await api.post('/fee-sheets', { data: payload })
  return normalizeFeeSheet(response?.data?.data || null)
}

export async function updateFeeSheet(id, payload) {
  const response = await api.put(`/fee-sheets/${id}`, { data: payload })
  return normalizeFeeSheet(response?.data?.data || null)
}

export async function getLearners(keyword = '') {
  const response = await api.get('/learners', { params: { 'pagination[pageSize]': 100, q: toText(keyword) } })
  return (Array.isArray(response?.data?.data) ? response.data.data : []).map((item) => ({
    id: item.id,
    code: toText(item.code),
    name: toText(item.fullName),
  }))
}

export async function createFeeItem(feeSheetId, payload) {
  const response = await api.post(`/fee-sheets/${feeSheetId}/fee-items`, { data: payload })
  return normalizeFeeItem(response?.data?.data || null)
}

export async function updateFeeItem(feeSheetId, feeItemId, payload) {
  const response = await api.put(`/fee-sheets/${feeSheetId}/fee-items/${feeItemId}`, { data: payload })
  return normalizeFeeItem(response?.data?.data || null)
}

export async function deleteFeeItem(feeSheetId, feeItemId) {
  await api.delete(`/fee-sheets/${feeSheetId}/fee-items/${feeItemId}`)
}

export async function getFeeItemListing({ feeSheetId, keyword = '', status = '', page = 1, pageSize = 20 } = {}) {
  const response = await api.get('/fee-items/listing', {
    params: { feeSheetId, keyword: toText(keyword), feeItemPaymentStatus: toText(status), status: toText(status), page, pageSize },
  })
  return {
    rows: (Array.isArray(response?.data?.data) ? response.data.data : []).map(normalizeFeeItem).filter(Boolean),
    pagination: response?.data?.pagination || { page: 1, pageSize, total: 0 },
    summary: response?.data?.summary || { totalAmount: 0, totalPaid: 0, totalRemaining: 0 },
  }
}

export async function inspectFeeSheetImport(file) {
  const formData = new FormData()
  formData.append('file', file)
  const response = await api.post('/fee-sheets/import/inspect', formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
  })
  return response?.data?.data || { sheetNames: [], sheets: [] }
}

export async function downloadFeeSheetImportTemplate(mode = 'empty') {
  const response = await api.get('/fee-sheets/import/template', {
    params: { mode },
    responseType: 'blob',
  })
  const disposition = String(response.headers?.['content-disposition'] || '')
  const matched = disposition.match(/filename="?([^";]+)"?/i)
  return {
    blob: response.data,
    fileName: matched?.[1] || (mode === 'illustrated' ? 'fee-sheet-import-example.xlsx' : 'fee-sheet-import-empty.xlsx'),
  }
}

export async function previewFeeSheetImport({ feeSheetId = null, file, sheetName, headerRow, mapping, metadata = {} }) {
  const formData = new FormData()
  formData.append('file', file)
  formData.append('sheetName', toText(sheetName))
  formData.append('headerRow', String(headerRow || 1))
  formData.append('mapping', JSON.stringify(mapping || {}))
  formData.append('metadata', JSON.stringify(metadata || {}))
  const path = feeSheetId
    ? `/fee-sheets/${feeSheetId}/import/preview`
    : '/fee-sheets/import/preview'
  const response = await api.post(path, formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
  })
  return response?.data?.data || null
}

export async function confirmFeeSheetImport({ feeSheetId = null, previewToken, selectedRowNumbers = [] }) {
  const path = feeSheetId
    ? `/fee-sheets/${feeSheetId}/import/confirm`
    : '/fee-sheets/import/confirm'
  const response = await api.post(path, { data: { previewToken, selectedRowNumbers } })
  return response?.data?.data || null
}
