import publicApi from '../../../api/publicAxios'

function text(value) {
  return value === null || value === undefined ? '' : String(value).trim()
}

export async function getPublicFeeLookupConfig({ tenantCode = '', accessToken = '' } = {}) {
  const response = await publicApi.get('/fee-public/config', {
    params: { tenantCode: text(tenantCode), accessToken: text(accessToken) },
  })
  return response?.data?.data || null
}

export async function getPublicFeeLookupClass({ tenantCode = '', accessToken = '', classCode }) {
  const response = await publicApi.get(`/fee-public/classes/${encodeURIComponent(classCode)}`, {
    params: { tenantCode: text(tenantCode), accessToken: text(accessToken) },
  })
  return response?.data?.data || null
}

export async function getPublicFeeLookupDetail({ tenantCode = '', accessToken = '', classCode, learnerCode }) {
  const response = await publicApi.get(`/fee-public/classes/${encodeURIComponent(classCode)}/learners/${encodeURIComponent(learnerCode)}`, {
    params: { tenantCode: text(tenantCode), accessToken: text(accessToken) },
  })
  return response?.data?.data || null
}
