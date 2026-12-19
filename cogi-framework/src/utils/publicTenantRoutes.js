const PUBLIC_EXACT_PATHS = new Set([
  '/',
  '/login',
  '/forgot-password',
  '/reset-password',
  '/activate',
  '/set-password',
])

const PUBLIC_PATH_PREFIXES = [
  '/journal',
  '/page',
  '/article',
  '/category',
  '/journal-category',
  '/journal-archive',
  '/journal-issue',
  '/archive',
  '/frame',
  '/lucky-wheel',
  '/msg',
  '/join',
  '/community',
  '/fee-lookup',
  '/dang-ky-tuyen-sinh',
  '/dang-ky-tuyen-sinh-v1',
  '/tra-cuu-tuyen-sinh',
  '/tra-cuu-diem',
  '/tra-cuu-phuc-khao',
  '/campaign',
  '/assessment-runner',
]

function normalizePathname(pathname) {
  const rawPathname = String(pathname || '').trim().split(/[?#]/, 1)[0]
  const withLeadingSlash = rawPathname.startsWith('/') ? rawPathname : `/${rawPathname}`
  const normalized = withLeadingSlash.replace(/\/+$/, '')
  return normalized || '/'
}

export function stripTenantPathPrefix(pathname) {
  const normalized = normalizePathname(pathname)
  if (normalized === '/') return normalized

  const segments = normalized.split('/').filter(Boolean)
  if (segments[0]?.toLowerCase() !== 't' || segments.length < 2) {
    return normalized
  }

  const tenantPath = `/${segments.slice(2).join('/')}`
  return tenantPath === '/' ? '/' : normalizePathname(tenantPath)
}

export function isPublicTenantRoute(pathname) {
  const normalized = stripTenantPathPrefix(pathname).toLowerCase()
  if (PUBLIC_EXACT_PATHS.has(normalized)) return true
  if (/^\/[^/]+\/login$/i.test(normalized)) return true

  return PUBLIC_PATH_PREFIXES.some((prefix) => (
    normalized === prefix || normalized.startsWith(`${prefix}/`)
  ))
}
