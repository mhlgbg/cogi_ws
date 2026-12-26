import api from '../../api/axios'

export async function getSharedContents(params = {}) {
  const response = await api.get('/shared-content', { params })
  return response?.data || { data: [], meta: {} }
}

export async function getSharedContent(id) {
  const response = await api.get(`/shared-content/${encodeURIComponent(id)}`)
  return response?.data?.data || response?.data
}

export async function createSharedContent(payload) {
  const response = await api.post('/shared-content', { data: payload })
  return response?.data?.data || response?.data
}

export async function updateSharedContent(id, payload) {
  const response = await api.put(`/shared-content/${encodeURIComponent(id)}`, { data: payload })
  return response?.data?.data || response?.data
}

export async function deleteSharedContent(id) {
  const response = await api.delete(`/shared-content/${encodeURIComponent(id)}`)
  return response?.data?.data || response?.data
}

export async function publishSharedContent(id) {
  const response = await api.post(`/shared-content/${encodeURIComponent(id)}/publish`)
  return response?.data?.data || response?.data
}

export async function draftSharedContent(id) {
  const response = await api.post(`/shared-content/${encodeURIComponent(id)}/draft`)
  return response?.data?.data || response?.data
}

export async function copySharedContent(id, payload = {}) {
  const response = await api.post(`/shared-content/${encodeURIComponent(id)}/copy`, { data: payload })
  return response?.data?.data || response?.data
}

export async function getSharedContentReferences(id) {
  const response = await api.get(`/shared-content/${encodeURIComponent(id)}/references`)
  return response?.data?.data || response?.data
}

export async function getPublicSharedContent(type, code) {
  const response = await api.get(`/public/shared-content/${encodeURIComponent(type)}/${encodeURIComponent(code)}`)
  return response?.data?.data || response?.data
}
