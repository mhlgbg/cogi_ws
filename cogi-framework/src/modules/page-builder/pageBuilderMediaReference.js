import { resolveMediaUrl } from '../../utils/mediaUrl'

function toText(value) {
  return value === null || value === undefined ? '' : String(value).trim()
}

function toPositiveInteger(value) {
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 0
}

function isHttpUrl(value) {
  return /^https?:\/\//i.test(toText(value))
}

function isRelativeUrl(value) {
  const text = toText(value)
  return text.startsWith('/')
}

function stripQueryAuth(url) {
  const text = toText(url)
  if (!text) return ''
  try {
    const parsed = isHttpUrl(text) ? new URL(text) : new URL(text, 'http://localhost')
    parsed.searchParams.delete('jwt')
    parsed.searchParams.delete('token')
    parsed.searchParams.delete('mediaToken')
    const pathname = parsed.pathname || ''
    const search = parsed.search || ''
    return isHttpUrl(text) ? `${parsed.origin}${pathname}${search}` : `${pathname}${search}`
  } catch {
    return text.replace(/([?&])(jwt|token|mediaToken)=[^&]*/gi, '').replace(/[?&]$/, '')
  }
}

function extractFileAssetIdFromDownloadUrl(url) {
  const text = stripQueryAuth(url)
  if (!text) return 0
  const match = text.match(/\/api\/storage\/files\/(\d+)\/download(?:$|[?#])/i)
  return match ? toPositiveInteger(match[1]) : 0
}

export function buildPublicFileAssetPath(fileAssetId) {
  const id = toPositiveInteger(fileAssetId)
  return id > 0 ? `/api/storage/files/${id}/download` : ''
}

export function normalizeMediaReferenceInput(input) {
  if (!input) return null

  if (typeof input === 'string') {
    const value = stripQueryAuth(input)
    if (!value) return null
    const fileAssetId = extractFileAssetIdFromDownloadUrl(value)
    if (fileAssetId > 0) {
      return {
        kind: 'file-asset',
        fileAssetId,
        url: buildPublicFileAssetPath(fileAssetId),
      }
    }
    if (isHttpUrl(value) || isRelativeUrl(value)) {
      return { kind: 'external', url: value }
    }
    return null
  }

  if (typeof input !== 'object') return null

  const source = input
  const fromUrl = toText(source.url || source.imageUrl)
  const fileAssetId = toPositiveInteger(source.fileAssetId || extractFileAssetIdFromDownloadUrl(fromUrl))
  if (fileAssetId > 0) {
    return {
      kind: 'file-asset',
      fileAssetId,
      url: buildPublicFileAssetPath(fileAssetId),
      isPublic: source.isPublic === true,
      mimeType: toText(source.mimeType),
      provider: toText(source.provider),
      originalName: toText(source.originalName || source.name),
    }
  }

  if (fromUrl && (isHttpUrl(fromUrl) || isRelativeUrl(fromUrl))) {
    return {
      kind: 'external',
      url: stripQueryAuth(fromUrl),
    }
  }

  return null
}

export function resolveMediaReferenceUrl(reference) {
  const normalized = normalizeMediaReferenceInput(reference)
  if (!normalized) return ''
  if (normalized.kind === 'file-asset') {
    return resolveMediaUrl(buildPublicFileAssetPath(normalized.fileAssetId))
  }
  return resolveMediaUrl(normalized.url)
}

export function getLegacyMediaUrl(reference) {
  const normalized = normalizeMediaReferenceInput(reference)
  if (!normalized) return ''
  if (normalized.kind === 'file-asset') return buildPublicFileAssetPath(normalized.fileAssetId)
  return normalized.url
}
