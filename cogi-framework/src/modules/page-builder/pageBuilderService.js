import api from '../../api/axios'
import { normalizePageLayoutForEditor } from './pageBuilderRuntimeState'

function unwrap(payload) {
  if (payload && typeof payload === 'object' && 'data' in payload) return payload.data
  return payload
}

function normalizeRow(row) {
  if (!row || typeof row !== 'object') return null
  const directCells = Array.isArray(row.cells) ? row.cells : []
  const columns = Array.isArray(row.columns) ? row.columns : []
  const normalizeCell = (cell) => ({
    id: String(cell.id || ''),
    style: cell.style && typeof cell.style === 'object' ? cell.style : {},
    responsive: cell.responsive && typeof cell.responsive === 'object' ? cell.responsive : {},
    moduleConfig: cell.moduleConfig && typeof cell.moduleConfig === 'object' ? cell.moduleConfig : {},
    actions: Array.isArray(cell.actions) ? cell.actions : [],
    moduleType: String(cell.moduleType || ''),
    instanceId: String(cell.instanceId || cell.id || ''),
    params: cell.params && typeof cell.params === 'object' ? cell.params : {},
    bindings: cell.bindings && typeof cell.bindings === 'object' ? cell.bindings : {},
    slot: String(cell.slot || ''),
  })
  const normalizedColumns = columns.map((column) => ({
    id: String(column.id || ''),
    style: column.style && typeof column.style === 'object' ? column.style : {},
    responsive: column.responsive && typeof column.responsive === 'object' ? column.responsive : {},
    cells: Array.isArray(column.cells) ? column.cells.map(normalizeCell).filter((cell) => cell.id && cell.moduleType) : [],
  }))
  return {
    id: String(row.id || ''),
    style: row.style && typeof row.style === 'object' ? row.style : {},
    responsive: row.responsive && typeof row.responsive === 'object' ? row.responsive : {},
    cells: [
      ...directCells.map(normalizeCell),
      ...normalizedColumns.flatMap((column) => column.cells),
    ].filter((cell) => cell.id && cell.moduleType),
    columns: normalizedColumns,
  }
}

export function normalizePageLayout(layout) {
  return normalizePageLayoutForEditor(layout)
}

export function normalizePage(row) {
  if (!row || typeof row !== 'object') return null
  const base = row.attributes && typeof row.attributes === 'object'
    ? { id: row.id, ...row.attributes }
    : row
  return {
    ...base,
    layout: normalizePageLayout(base.layout),
  }
}

export function getApiMessage(error, fallback) {
  return error?.response?.data?.error?.message || error?.response?.data?.message || error?.message || fallback
}

export async function getBuilderPages(params = {}) {
  const response = await api.get('/page-builder/pages', { params })
  return unwrap(response.data)
}

export async function getBuilderPage(id, options = {}) {
  const response = await api.get(`/page-builder/pages/${encodeURIComponent(id)}`, {
    params: options.preview ? { preview: 'true' } : undefined,
  })
  return unwrap(response.data)
}

export async function createBuilderPage(payload) {
  const response = await api.post('/page-builder/pages', { data: payload })
  return unwrap(response.data)
}

export async function updateBuilderPage(id, payload) {
  const response = await api.put(`/page-builder/pages/${encodeURIComponent(id)}`, { data: payload })
  return unwrap(response.data)
}

export async function deleteBuilderPage(id) {
  const response = await api.delete(`/page-builder/pages/${encodeURIComponent(id)}`)
  return unwrap(response.data)
}

export async function publishBuilderPage(id) {
  const response = await api.post(`/page-builder/pages/${encodeURIComponent(id)}/publish`)
  return unwrap(response.data)
}

export async function draftBuilderPage(id) {
  const response = await api.post(`/page-builder/pages/${encodeURIComponent(id)}/draft`)
  return unwrap(response.data)
}

export async function copyBuilderPage(id, payload = {}) {
  const response = await api.post(`/page-builder/pages/${encodeURIComponent(id)}/copy`, { data: payload })
  return unwrap(response.data)
}

export async function createBuilderTemplate(payload) {
  const response = await api.post('/page-builder/templates', { data: payload })
  return unwrap(response.data)
}

export async function getBuilderTemplates() {
  const response = await api.get('/page-builder/templates')
  return unwrap(response.data)
}

export async function getPublicBuilderPage(slug, options = {}) {
  const response = await api.get(`/public/page-builder/pages/${encodeURIComponent(slug)}`, {
    params: options.preview ? { preview: 'true' } : undefined,
  })
  return unwrap(response.data)
}

export async function getPublicBuilderHome() {
  const response = await api.get('/public/page-builder/pages/home')
  return unwrap(response.data)
}
