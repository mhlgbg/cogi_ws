function decodeBase64Url(value) {
  if (typeof window !== 'undefined' && typeof window.atob === 'function') {
    const normalized = value.replace(/-/g, '+').replace(/_/g, '/')
    const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=')
    return window.atob(padded)
  }

  return ''
}

export function readJwtExp(token) {
  if (typeof token !== 'string') return null
  const parts = token.trim().split('.')
  if (parts.length !== 3) return null

  try {
    const payload = decodeBase64Url(parts[1])
    if (!payload) return null
    const parsed = JSON.parse(payload)
    const exp = Number(parsed?.exp)
    return Number.isFinite(exp) ? exp : null
  } catch {
    return null
  }
}

export function isJwtExpiredOrMalformed(token) {
  if (typeof token !== 'string' || !token.trim()) return true
  const parts = token.trim().split('.')
  if (parts.length !== 3) return true

  const exp = readJwtExp(token)
  if (exp === null) return true
  return exp * 1000 <= Date.now()
}
