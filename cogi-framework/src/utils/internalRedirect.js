function decodeRepeatedly(value, maxDepth = 3) {
  let decoded = String(value || '')

  for (let index = 0; index < maxDepth; index += 1) {
    if (!/%[0-9a-f]{2}/i.test(decoded)) break

    try {
      const next = decodeURIComponent(decoded)
      if (next === decoded) break
      decoded = next
    } catch {
      return null
    }
  }

  return decoded
}

function hasControlCharacters(value) {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code <= 31 || code === 127) return true
  }
  return false
}

export function normalizeInternalRedirect(value) {
  const raw = String(value || '').trim()
  if (!raw) return ''
  if (hasControlCharacters(raw)) return ''
  if (raw.includes('\\')) return ''

  const decoded = decodeRepeatedly(raw)
  if (!decoded) return ''
  if (hasControlCharacters(decoded)) return ''
  if (decoded.includes('\\')) return ''
  if (!decoded.startsWith('/')) return ''
  if (decoded.startsWith('//')) return ''
  if (/^[\s]*[a-z][a-z0-9+.-]*:/i.test(decoded)) return ''

  let parsed
  try {
    parsed = new URL(decoded, 'http://localhost')
  } catch {
    return ''
  }

  if (parsed.origin !== 'http://localhost') return ''
  if (!parsed.pathname || !parsed.pathname.startsWith('/')) return ''

  const normalizedPath = decoded.startsWith(parsed.pathname)
    ? decoded
    : `${parsed.pathname}${parsed.search}${parsed.hash}`

  if (normalizedPath.startsWith('//')) return ''
  return normalizedPath
}
