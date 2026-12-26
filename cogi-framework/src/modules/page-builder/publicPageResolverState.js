function toApiMessage(error, fallback) {
  return error?.response?.data?.error?.message || error?.response?.data?.message || error?.message || fallback
}

function extractLegacyRow(payload) {
  if (Array.isArray(payload?.data)) return payload.data[0] || null
  if (payload?.data && typeof payload.data === 'object') return payload.data
  return null
}

export const PUBLIC_PAGE_RESOLUTION_STATE = {
  LOADING: 'loading',
  PAGE_BUILDER_FOUND: 'page-builder-found',
  LEGACY_PUBLIC_PAGE_FOUND: 'legacy-public-page-found',
  NOT_FOUND: 'not-found',
  ERROR: 'error',
}

export async function resolveUnifiedPublicRoute({
  slug,
  loadPageBuilderBySlug,
  loadLegacyPublicPageBySlug,
}) {
  const normalizedSlug = String(slug || '').trim()
  if (!normalizedSlug) {
    return {
      state: PUBLIC_PAGE_RESOLUTION_STATE.NOT_FOUND,
      pageBuilderPage: null,
      legacyPublicPage: null,
      errorMessage: '',
    }
  }

  try {
    const pageBuilderPage = await loadPageBuilderBySlug(normalizedSlug)
    if (pageBuilderPage) {
      return {
        state: PUBLIC_PAGE_RESOLUTION_STATE.PAGE_BUILDER_FOUND,
        pageBuilderPage,
        legacyPublicPage: null,
        errorMessage: '',
      }
    }
  } catch (error) {
    const status = Number(error?.response?.status || 0)
    if (status !== 404) {
      return {
        state: PUBLIC_PAGE_RESOLUTION_STATE.ERROR,
        pageBuilderPage: null,
        legacyPublicPage: null,
        errorMessage: toApiMessage(error, 'Không tải được Page Builder'),
      }
    }
  }

  try {
    const legacyPayload = await loadLegacyPublicPageBySlug(normalizedSlug)
    const legacyPublicPage = extractLegacyRow(legacyPayload)
    if (legacyPublicPage) {
      return {
        state: PUBLIC_PAGE_RESOLUTION_STATE.LEGACY_PUBLIC_PAGE_FOUND,
        pageBuilderPage: null,
        legacyPublicPage,
        errorMessage: '',
      }
    }
    return {
      state: PUBLIC_PAGE_RESOLUTION_STATE.NOT_FOUND,
      pageBuilderPage: null,
      legacyPublicPage: null,
      errorMessage: '',
    }
  } catch (error) {
    const status = Number(error?.response?.status || 0)
    if (status === 404) {
      return {
        state: PUBLIC_PAGE_RESOLUTION_STATE.NOT_FOUND,
        pageBuilderPage: null,
        legacyPublicPage: null,
        errorMessage: '',
      }
    }
    return {
      state: PUBLIC_PAGE_RESOLUTION_STATE.ERROR,
      pageBuilderPage: null,
      legacyPublicPage: null,
      errorMessage: toApiMessage(error, 'Không tải được PublicPage'),
    }
  }
}
