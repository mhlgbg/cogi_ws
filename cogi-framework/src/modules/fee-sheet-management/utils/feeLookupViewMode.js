export const FEE_LOOKUP_VIEW_MODE_KEY = 'cogi.feeLookup.viewMode'
export const DEFAULT_FEE_LOOKUP_VIEW_MODE = 'grid'

const VALID_VIEW_MODES = new Set(['grid', 'list'])

export function readFeeLookupViewMode(storage) {
  try {
    const value = storage?.getItem?.(FEE_LOOKUP_VIEW_MODE_KEY)
    return VALID_VIEW_MODES.has(value) ? value : DEFAULT_FEE_LOOKUP_VIEW_MODE
  } catch {
    return DEFAULT_FEE_LOOKUP_VIEW_MODE
  }
}

export function saveFeeLookupViewMode(storage, value) {
  if (!VALID_VIEW_MODES.has(value)) return false

  try {
    storage?.setItem?.(FEE_LOOKUP_VIEW_MODE_KEY, value)
    return Boolean(storage?.setItem)
  } catch {
    return false
  }
}

export function filterFeeLookupLearners(rows, keyword) {
  const learners = Array.isArray(rows) ? rows : []
  const key = String(keyword || '').trim().toLowerCase()
  if (!key) return learners

  return learners.filter((row) => (
    `${row?.code || ''} ${row?.fullName || ''}`.toLowerCase().includes(key)
  ))
}

export function buildFeeLookupDetailPath(learnerCode, accessToken = '') {
  const normalizedCode = encodeURIComponent(String(learnerCode || '').trim())
  const normalizedToken = String(accessToken || '').trim()
  const tokenQuery = normalizedToken
    ? `?accessToken=${encodeURIComponent(normalizedToken)}`
    : ''

  return `learner/${normalizedCode}${tokenQuery}`
}
