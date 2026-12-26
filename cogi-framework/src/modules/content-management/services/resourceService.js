import api from '../../../api/axios'
import { buildProtectedFileUrl, resolveMediaUrl } from '../../../utils/mediaUrl'

function normalizeRelation(value) {
  if (!value) return null
  if (value.data && typeof value.data === 'object') {
    return value.data.attributes
      ? { id: value.data.id, ...value.data.attributes }
      : value.data
  }
  if (value.attributes && typeof value.attributes === 'object') {
    return { id: value.id, ...value.attributes }
  }
  return value
}

export function normalizeResourceFile(value) {
  const file = normalizeRelation(value)
  if (!file || typeof file !== 'object') return null
  const rawUrl = String(file.url || '').trim()
  return {
    ...file,
    resolvedUrl: buildProtectedFileUrl({
      fileAssetId: file.id,
      storageProvider: file.provider,
      url: rawUrl,
    }) || resolveMediaUrl(rawUrl),
  }
}

export function normalizeResource(value) {
  const resource = normalizeRelation(value)
  if (!resource || typeof resource !== 'object') return null
  const files = Array.isArray(resource.files?.data)
    ? resource.files.data
    : Array.isArray(resource.files)
      ? resource.files
      : []
  return {
    ...resource,
    category: normalizeRelation(resource.category),
    tenant: normalizeRelation(resource.tenant),
    files: files.map(normalizeResourceFile).filter(Boolean),
  }
}

export function normalizeResourceCategory(value) {
  const category = normalizeRelation(value)
  if (!category || typeof category !== 'object') return null
  const children = Array.isArray(category.children) ? category.children.map(normalizeResourceCategory).filter(Boolean) : []
  return {
    ...category,
    parent: normalizeRelation(category.parent),
    children,
  }
}

export function getApiMessage(error, fallback) {
  return error?.response?.data?.error?.message || error?.response?.data?.message || error?.message || fallback
}

function normalizeCollection(payload, normalizer) {
  const data = Array.isArray(payload?.data) ? payload.data.map(normalizer).filter(Boolean) : []
  return { ...payload, data, meta: payload?.meta || payload?.pagination || null }
}

export async function getResourceCategories({ q = '', active, includeInactive = true } = {}) {
  const response = await api.get('/resource-categories', {
    params: {
      pagination: { page: 1, pageSize: 500 },
      q: q || undefined,
      isActive: active,
      includeInactive: includeInactive ? 'true' : undefined,
      sort: 'sortOrder:asc',
      populate: 'parent',
    },
  })
  return normalizeCollection(response.data, normalizeResourceCategory)
}

export async function getResourceCategoryTree() {
  const response = await api.get('/resource-categories/tree', { params: { isActive: 'false' } })
  return normalizeCollection(response.data, normalizeResourceCategory)
}

export async function createResourceCategory(payload) {
  const response = await api.post('/resource-categories', { data: payload })
  return normalizeResourceCategory(response?.data?.data || response?.data)
}

export async function updateResourceCategory(id, payload) {
  const response = await api.put(`/resource-categories/${id}`, { data: payload })
  return normalizeResourceCategory(response?.data?.data || response?.data)
}

export async function deleteResourceCategory(id) {
  const response = await api.delete(`/resource-categories/${id}`)
  return response.data
}

export async function reorderResourceCategories(items) {
  const response = await api.post('/resource-categories/reorder', { data: { items } })
  return response.data
}

export async function getResources({
  page = 1,
  pageSize = 20,
  q = '',
  categoryId = '',
  includeDescendants = false,
  status = '',
} = {}) {
  const response = await api.get('/resources', {
    params: {
      pagination: { page, pageSize },
      q: q || undefined,
      categoryId: categoryId || undefined,
      includeDescendants: includeDescendants ? 'true' : undefined,
      status: status || undefined,
      populate: 'category,files',
      sort: 'sortOrder:asc,publicAt:desc',
    },
  })
  return normalizeCollection(response.data, normalizeResource)
}

export async function getResourceById(id, options = {}) {
  const response = await api.get(`/resources/${id}`, {
    params: { populate: 'category,files', status: options.status || 'draft' },
  })
  return { ...response.data, data: normalizeResource(response?.data?.data || response?.data) }
}

export async function createResource(payload, status = 'draft') {
  const response = await api.post('/resources', { data: payload }, { params: { status } })
  return normalizeResource(response?.data?.data || response?.data)
}

export async function updateResource(id, payload, status = 'draft') {
  const response = await api.put(`/resources/${id}`, { data: payload }, { params: { status } })
  return normalizeResource(response?.data?.data || response?.data)
}

export async function deleteResource(id) {
  const response = await api.delete(`/resources/${id}`)
  return response.data
}

export async function publishResource(id) {
  const response = await api.post(`/resources/${id}/publish`)
  return normalizeResource(response?.data?.data || response?.data)
}

export async function draftResource(id) {
  const response = await api.post(`/resources/${id}/draft`)
  return normalizeResource(response?.data?.data || response?.data)
}

export async function previewResourceUrl(url, categoryId = '') {
  const response = await api.post('/resource-import/url/preview', { url, categoryId: categoryId || undefined })
  return response?.data?.data || response?.data
}

export async function previewResourceList(url, categoryId = '') {
  const response = await api.post('/resource-import/list/preview', { url, categoryId: categoryId || undefined })
  return response?.data?.data || response?.data
}

export async function executeResourceImport(payload) {
  const response = await api.post('/resource-import/execute', payload)
  return response?.data?.data || response?.data
}

export async function getPublicResources(params = {}) {
  const response = await api.get('/public/resources', { params })
  return normalizeCollection(response.data, normalizeResource)
}

export async function getPublicResource(slugOrId) {
  const response = await api.get(`/public/resources/${slugOrId}`)
  return normalizeResource(response?.data?.data || response?.data)
}

export async function getPublicResourceCategories() {
  const response = await api.get('/public/resource-categories')
  return normalizeCollection(response.data, normalizeResourceCategory)
}
