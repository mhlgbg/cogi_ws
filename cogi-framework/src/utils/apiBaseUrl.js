const DEV_API_BASE_URL = 'http://localhost:1339/api'
const DEV_BACKEND_ORIGIN = 'http://localhost:1339'
const PROD_DEFAULT_API_BASE_URL = '/api'

function readViteEnv() {
  if (typeof import.meta === 'undefined' || !import.meta.env) {
    return {}
  }

  return import.meta.env
}

function trimTrailingSlash(value) {
  return String(value || '').trim().replace(/\/+$/, '')
}

function toAbsoluteOrigin(value) {
  const raw = String(value || '').trim()
  if (!/^https?:\/\//i.test(raw)) return ''

  try {
    return new URL(raw).origin
  } catch {
    return ''
  }
}

function normalizeConfiguredApiBaseUrl(value) {
  const raw = String(value || '').trim()
  if (!raw) return ''

  if (/^https?:\/\//i.test(raw)) {
    return trimTrailingSlash(raw)
  }

  if (raw.startsWith('/')) {
    const normalized = trimTrailingSlash(raw)
    return normalized || '/'
  }

  return ''
}

function normalizeWindowOrigin(windowOrigin) {
  const raw = String(windowOrigin || '').trim()
  if (!raw) return ''

  try {
    return new URL(raw).origin
  } catch {
    return ''
  }
}

function defaultWindowOrigin() {
  if (typeof window === 'undefined') return ''
  return normalizeWindowOrigin(window.location?.origin || '')
}

export function resolveApiBaseUrl(options = {}) {
  const env = readViteEnv()
  const configured = normalizeConfiguredApiBaseUrl(
    Object.prototype.hasOwnProperty.call(options, 'apiBaseUrl')
      ? options.apiBaseUrl
      : env.VITE_API_BASE_URL,
  )

  if (configured) return configured

  const isDev = Object.prototype.hasOwnProperty.call(options, 'isDev')
    ? Boolean(options.isDev)
    : Boolean(env.DEV)

  if (isDev) return DEV_API_BASE_URL
  return PROD_DEFAULT_API_BASE_URL
}

export function resolveBackendOrigin(options = {}) {
  const env = readViteEnv()

  const configuredBackendOrigin = toAbsoluteOrigin(
    Object.prototype.hasOwnProperty.call(options, 'backendUrl')
      ? options.backendUrl
      : env.VITE_BACKEND_URL,
  )
  if (configuredBackendOrigin) return configuredBackendOrigin

  const apiBase = resolveApiBaseUrl({
    apiBaseUrl: Object.prototype.hasOwnProperty.call(options, 'apiBaseUrl')
      ? options.apiBaseUrl
      : env.VITE_API_BASE_URL,
    isDev: Object.prototype.hasOwnProperty.call(options, 'isDev') ? options.isDev : env.DEV,
  })

  const apiOrigin = toAbsoluteOrigin(apiBase)
  if (apiOrigin) return apiOrigin

  const windowOrigin = normalizeWindowOrigin(
    Object.prototype.hasOwnProperty.call(options, 'windowOrigin')
      ? options.windowOrigin
      : defaultWindowOrigin(),
  )
  if (windowOrigin) return windowOrigin

  const isDev = Object.prototype.hasOwnProperty.call(options, 'isDev')
    ? Boolean(options.isDev)
    : Boolean(env.DEV)
  return isDev ? DEV_BACKEND_ORIGIN : ''
}

