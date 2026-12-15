import axios from 'axios'
import { resolveApiBaseUrl } from '../utils/apiBaseUrl'

const publicApiBaseUrl = resolveApiBaseUrl()

const publicApi = axios.create({
  baseURL: publicApiBaseUrl,
  headers: {
    'Content-Type': 'application/json',
  },
})

publicApi.interceptors.request.use((config) => {
  if (typeof window === 'undefined') return config
  const tenantCode = String(window.localStorage.getItem('tenantCode') || '').trim()
  if (tenantCode) {
    config.headers = config.headers || {}
    if (!config.headers['x-tenant-code']) config.headers['x-tenant-code'] = tenantCode
  }
  return config
})

export default publicApi