export function createTenantResolutionTracker() {
  let generation = 0
  let sequence = 0
  let activeRequest = null

  return {
    begin(key) {
      activeRequest = {
        generation,
        id: ++sequence,
        key: String(key || '').toLowerCase(),
      }
      return activeRequest
    },
    canReuse(request) {
      return Boolean(
        request
        && request.generation === generation
        && activeRequest?.id === request.id,
      )
    },
    finish(request) {
      if (!this.isCurrent(request)) return false
      activeRequest = null
      return true
    },
    get generation() {
      return generation
    },
    invalidate() {
      generation += 1
      sequence += 1
      activeRequest = null
    },
    isCurrent(request) {
      return Boolean(
        request
        && request.generation === generation
        && activeRequest?.id === request.id,
      )
    },
  }
}

export function classifyTenantResolutionError(error) {
  if (error?.code === 'ERR_CANCELED') return 'canceled'

  const statusCode = error?.response?.status
  if (statusCode === 404) return 'tenant_not_found'
  if (statusCode === 403) return 'tenant_access_denied'
  if (!error?.response) return 'network'
  if (statusCode >= 500) return 'system'
  return 'system'
}
