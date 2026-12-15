import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import api from '../api/axios'
import { useAuth } from './AuthContext'
import { resolveMediaUrl } from '../utils/mediaUrl'
import { buildTenantUrl, isBrowserOnMainDomain } from '../utils/tenantRouting'
import { clearTenantTitleSettings, persistTenantTitleSettings } from '../utils/tenantPageTitle'
import { resolveTenantHomeLink } from '../utils/tenantRouting'

const TenantContext = createContext(null)

function normalizePath(path) {
  const rawPath = String(path || '').trim()
  if (!rawPath) return ''
  if (/^https?:\/\//i.test(rawPath)) {
    try {
      return new URL(rawPath).pathname || '/'
    } catch {
      return rawPath
    }
  }

  return rawPath.startsWith('/') ? rawPath : `/${rawPath}`
}

function isPublicOrAuthPath(path) {
  const normalizedPath = normalizePath(path)
  if (!normalizedPath) return false

  if (
    normalizedPath === '/'
    || normalizedPath === '/login'
    || normalizedPath === '/forgot-password'
    || normalizedPath === '/reset-password'
    || normalizedPath === '/activate'
    || normalizedPath === '/set-password'
  ) {
    return true
  }

  return normalizedPath === '/dang-ky-tuyen-sinh' || normalizedPath.startsWith('/dang-ky-tuyen-sinh/')
}

function isLocalhostBrowser() {
  if (typeof window === 'undefined') return false
  const hostname = String(window.location.hostname || '').trim().toLowerCase()
  return hostname === 'localhost' || hostname === '127.0.0.1'
}

function toAbsoluteUrl(url) {
  return resolveMediaUrl(url)
}

function extractTenantLogoUrlFromMedia(logo) {
  if (!logo) return ''

  const direct = toAbsoluteUrl(logo?.url)
  if (direct) return direct

  const attrs = toAbsoluteUrl(logo?.attributes?.url)
  if (attrs) return attrs

  const dataDirect = toAbsoluteUrl(logo?.data?.url)
  if (dataDirect) return dataDirect

  const dataAttrs = toAbsoluteUrl(logo?.data?.attributes?.url)
  if (dataAttrs) return dataAttrs

  const firstArray = toAbsoluteUrl(Array.isArray(logo) ? logo[0]?.url : '')
  if (firstArray) return firstArray

  return ''
}

function readTenantFromStorage() {
  const tenantCode = localStorage.getItem('tenantCode')
  const tenantName = localStorage.getItem('tenantName')
  const tenantShortName = localStorage.getItem('tenantShortName')
  const tenantLogoUrl = localStorage.getItem('tenantLogoUrl')
  const tenantFaviconUrl = localStorage.getItem('tenantFaviconUrl')
  const tenantChatAvatarUrl = localStorage.getItem('tenantChatAvatarUrl')
  const tenantLogoRaw = localStorage.getItem('tenantLogo')
  const tenantHomeLinkRaw = localStorage.getItem('tenantHomeLink')
  const tenantIdRaw = localStorage.getItem('tenantId')
  const userTenantIdRaw = localStorage.getItem('userTenantId')
  const defaultFeatureCode = localStorage.getItem('defaultFeatureCode')
  const defaultPublicRoute = localStorage.getItem('defaultPublicRoute')
  const defaultProtectedRoute = localStorage.getItem('defaultProtectedRoute')
  const siteTitle = localStorage.getItem('tenantSiteTitle')
  const titleSuffix = localStorage.getItem('tenantTitleSuffix')
  const isMainDomainRaw = localStorage.getItem('isMainDomain')
  const tenantRolesRaw = localStorage.getItem('tenantRoles')

  if (!tenantCode || !tenantName || !tenantIdRaw || !userTenantIdRaw) {
    return null
  }

  const tenantId = Number(tenantIdRaw)
  const userTenantId = Number(userTenantIdRaw)
  if (!Number.isFinite(tenantId) || !Number.isFinite(userTenantId)) {
    return null
  }

  let roles = []
  if (tenantRolesRaw) {
    try {
      const parsedRoles = JSON.parse(tenantRolesRaw)
      roles = Array.isArray(parsedRoles) ? parsedRoles : []
    } catch {
      roles = []
    }
  }

  let tenantLogo = null
  if (tenantLogoRaw) {
    try {
      tenantLogo = JSON.parse(tenantLogoRaw)
    } catch {
      tenantLogo = null
    }
  }

  let tenantHomeLink = null
  if (tenantHomeLinkRaw) {
    try {
      tenantHomeLink = JSON.parse(tenantHomeLinkRaw)
    } catch {
      tenantHomeLink = null
    }
  }

  const normalizedTenantLogoUrl = toAbsoluteUrl(tenantLogoUrl) || extractTenantLogoUrlFromMedia(tenantLogo)
  const resolvedTenantHomeLink = resolveTenantHomeLink({ tenantHomeLink }, {
    tenantCode,
    isMainDomain: isMainDomainRaw === 'true' || isBrowserOnMainDomain(),
  })

  return {
    tenantCode,
    tenantName,
    tenantShortName: tenantShortName || '',
    tenantLogo: tenantLogo || null,
    tenantLogoUrl: normalizedTenantLogoUrl,
    tenantFaviconUrl: toAbsoluteUrl(tenantFaviconUrl) || '',
    tenantChatAvatarUrl: toAbsoluteUrl(tenantChatAvatarUrl) || '',
    siteTitle: siteTitle || '',
    titleSuffix: titleSuffix || '',
    settings: {
      siteTitle: siteTitle || '',
      titleSuffix: titleSuffix || '',
      tenantHomeLink: resolvedTenantHomeLink,
    },
    tenantHomeLink: resolvedTenantHomeLink,
    tenantId,
    userTenantId,
    defaultFeatureCode: defaultFeatureCode || '',
    defaultPublicRoute: defaultPublicRoute || '',
    defaultProtectedRoute: defaultProtectedRoute || '',
    isMainDomain: isMainDomainRaw === 'true' || isBrowserOnMainDomain(),
    roles,
  }
}

function normalizeTenantContextPayload(payload) {
  const tenantHomeLinkSource = payload?.tenantHomeLink || payload?.settings?.tenantHomeLink || payload?.settings?.tenantHomeLinkConfig || payload?.homeLink || {}
  const parsedTenantHomeLink = resolveTenantHomeLink({
    tenantHomeLink: tenantHomeLinkSource,
    settings: payload?.settings || {},
    tenantCode: String(payload?.code || '').trim(),
    isMainDomain: isBrowserOnMainDomain(),
  }, {
    tenantCode: String(payload?.code || '').trim(),
    isMainDomain: isBrowserOnMainDomain(),
  })

  return {
    tenantCode: String(payload?.code || '').trim(),
    tenantName: String(payload?.name || payload?.displayName || '').trim(),
    tenantLogoUrl: toAbsoluteUrl(payload?.logo || ''),
    tenantFaviconUrl: toAbsoluteUrl(payload?.favicon || ''),
    tenantChatAvatarUrl: toAbsoluteUrl(payload?.chatAvatar || ''),
    siteTitle: String(payload?.siteTitle || '').trim(),
    defaultPageTitle: String(payload?.defaultPageTitle || '').trim(),
    titleSuffix: String(payload?.titleSuffix || '').trim(),
    settings: {
      siteTitle: String(payload?.siteTitle || '').trim(),
      titleSuffix: String(payload?.titleSuffix || '').trim(),
      tenantHomeLink: parsedTenantHomeLink,
    },
    tenantHomeLink: parsedTenantHomeLink,
    defaultPublicRoute: String(payload?.defaultPublicRoute || '').trim(),
    defaultProtectedRoute: String(payload?.defaultProtectedRoute || '').trim(),
    isMainDomain: isBrowserOnMainDomain(),
  }
}

function mergeTenantState(baseTenant, resolvedTenant) {
  const base = baseTenant && typeof baseTenant === 'object' ? baseTenant : {}
  const resolved = resolvedTenant && typeof resolvedTenant === 'object' ? resolvedTenant : {}

  const mergedTenantHomeLink = resolveTenantHomeLink({
    tenantCode: String(resolved.tenantCode || base.tenantCode || '').trim(),
    tenantHomeLink: resolved.tenantHomeLink || base.tenantHomeLink || resolved.settings?.tenantHomeLink || base.settings?.tenantHomeLink,
    settings: resolved.settings || base.settings || {},
    isMainDomain: typeof resolved.isMainDomain === 'boolean' ? resolved.isMainDomain : Boolean(base.isMainDomain),
  }, {
    tenantCode: String(resolved.tenantCode || base.tenantCode || '').trim(),
    isMainDomain: typeof resolved.isMainDomain === 'boolean' ? resolved.isMainDomain : Boolean(base.isMainDomain),
  })

  return {
    tenantCode: String(resolved.tenantCode || base.tenantCode || '').trim(),
    tenantName: String(resolved.tenantName || base.tenantName || '').trim(),
    tenantShortName: String(base.tenantShortName || '').trim(),
    tenantLogo: base.tenantLogo || null,
    tenantLogoUrl: toAbsoluteUrl(resolved.tenantLogoUrl || base.tenantLogoUrl || ''),
    tenantFaviconUrl: toAbsoluteUrl(resolved.tenantFaviconUrl || base.tenantFaviconUrl || ''),
    tenantChatAvatarUrl: toAbsoluteUrl(resolved.tenantChatAvatarUrl || base.tenantChatAvatarUrl || ''),
    siteTitle: String(resolved.siteTitle || base.siteTitle || '').trim(),
    defaultPageTitle: String(resolved.defaultPageTitle || base.defaultPageTitle || '').trim(),
    titleSuffix: String(resolved.titleSuffix || base.titleSuffix || '').trim(),
    settings: {
      siteTitle: String(resolved.siteTitle || base.siteTitle || '').trim(),
      titleSuffix: String(resolved.titleSuffix || base.titleSuffix || '').trim(),
      tenantHomeLink: mergedTenantHomeLink,
    },
    tenantHomeLink: mergedTenantHomeLink,
    tenantId: Number(base.tenantId),
    userTenantId: Number(base.userTenantId),
    defaultFeatureCode: String(base.defaultFeatureCode || '').trim(),
    defaultPublicRoute: String(resolved.defaultPublicRoute || base.defaultPublicRoute || '').trim(),
    defaultProtectedRoute: String(resolved.defaultProtectedRoute || base.defaultProtectedRoute || '').trim(),
    isMainDomain: typeof resolved.isMainDomain === 'boolean' ? resolved.isMainDomain : Boolean(base.isMainDomain),
    roles: Array.isArray(base.roles) ? base.roles : [],
  }
}

export function useTenant() {
  return useContext(TenantContext)
}

export default function TenantContextProvider({ children }) {
  const auth = useAuth()
  const [currentTenant, setCurrentTenant] = useState(() => readTenantFromStorage())
  const [resolvedTenant, setResolvedTenant] = useState(() => readTenantFromStorage())
  const [isResolvingTenant, setIsResolvingTenant] = useState(false)
  const [tenantAccessError, setTenantAccessError] = useState('')
  const [isMainDomain, setIsMainDomain] = useState(() => readTenantFromStorage()?.isMainDomain ?? isBrowserOnMainDomain())
  const tenantGeneration = useRef(0)
  const tenantRequestRef = useRef({ key: '', generation: -1, promise: null })
  const currentTenantRef = useRef(currentTenant)
  const resolvedTenantRef = useRef(resolvedTenant)
  const isMainDomainRef = useRef(isMainDomain)
  currentTenantRef.current = currentTenant
  resolvedTenantRef.current = resolvedTenant
  isMainDomainRef.current = isMainDomain

  const selectTenant = (tenantContextItem) => {
    tenantGeneration.current += 1
    tenantRequestRef.current = { key: '', generation: -1, promise: null }
    const tenantHomeLinkSource = tenantContextItem?.tenantHomeLink || tenantContextItem?.settings?.tenantHomeLink || tenantContextItem?.homeLink || {}
    const tenantHomeLink = resolveTenantHomeLink({
      tenantHomeLink: tenantHomeLinkSource,
      settings: tenantContextItem?.settings || {},
      tenantCode: String(tenantContextItem?.tenantCode || '').trim(),
      isMainDomain: isBrowserOnMainDomain(),
    }, {
      tenantCode: String(tenantContextItem?.tenantCode || '').trim(),
      isMainDomain: isBrowserOnMainDomain(),
    })

    const nextTenant = {
      tenantCode: String(tenantContextItem?.tenantCode || '').trim(),
      tenantName: String(tenantContextItem?.tenantName || '').trim(),
      tenantShortName: String(tenantContextItem?.tenantShortName || '').trim(),
      tenantLogo: tenantContextItem?.tenantLogo || null,
      tenantLogoUrl: toAbsoluteUrl(tenantContextItem?.tenantLogoUrl || '') || extractTenantLogoUrlFromMedia(tenantContextItem?.tenantLogo),
      tenantFaviconUrl: toAbsoluteUrl(tenantContextItem?.tenantFaviconUrl || tenantContextItem?.favicon || ''),
      tenantChatAvatarUrl: toAbsoluteUrl(tenantContextItem?.tenantChatAvatarUrl || ''),
      siteTitle: String(tenantContextItem?.siteTitle || tenantContextItem?.settings?.siteTitle || '').trim(),
      titleSuffix: String(tenantContextItem?.titleSuffix || tenantContextItem?.settings?.titleSuffix || '').trim(),
      settings: {
        siteTitle: String(tenantContextItem?.siteTitle || tenantContextItem?.settings?.siteTitle || '').trim(),
        titleSuffix: String(tenantContextItem?.titleSuffix || tenantContextItem?.settings?.titleSuffix || '').trim(),
        tenantHomeLink,
      },
      tenantHomeLink,
      tenantId: Number(tenantContextItem?.tenantId),
      userTenantId: Number(tenantContextItem?.userTenantId),
      defaultFeatureCode: String(tenantContextItem?.defaultFeatureCode || '').trim(),
      defaultPublicRoute: String(tenantContextItem?.defaultPublicRoute || '').trim(),
      defaultProtectedRoute: String(tenantContextItem?.defaultProtectedRoute || '').trim(),
      isMainDomain: isBrowserOnMainDomain(),
      roles: Array.isArray(tenantContextItem?.roles) ? tenantContextItem.roles : [],
    }

    if (
      !nextTenant.tenantCode
      || !nextTenant.tenantName
      || !Number.isFinite(nextTenant.tenantId)
      || !Number.isFinite(nextTenant.userTenantId)
    ) {
      return
    }

    localStorage.setItem('tenantCode', nextTenant.tenantCode)
    localStorage.setItem('tenantName', nextTenant.tenantName)
    localStorage.setItem('tenantShortName', nextTenant.tenantShortName)
    localStorage.setItem('tenantLogoUrl', nextTenant.tenantLogoUrl)
    localStorage.setItem('tenantFaviconUrl', nextTenant.tenantFaviconUrl)
    localStorage.setItem('tenantChatAvatarUrl', nextTenant.tenantChatAvatarUrl)
    localStorage.setItem('tenantLogo', JSON.stringify(nextTenant.tenantLogo || null))
    localStorage.setItem('tenantHomeLink', JSON.stringify(nextTenant.tenantHomeLink || null))
    localStorage.setItem('tenantSiteTitle', nextTenant.siteTitle)
    localStorage.setItem('tenantTitleSuffix', nextTenant.titleSuffix)
    localStorage.setItem('tenantId', String(nextTenant.tenantId))
    localStorage.setItem('userTenantId', String(nextTenant.userTenantId))
    localStorage.setItem('defaultFeatureCode', nextTenant.defaultFeatureCode)
    localStorage.setItem('defaultPublicRoute', nextTenant.defaultPublicRoute)
    localStorage.setItem('defaultProtectedRoute', nextTenant.defaultProtectedRoute)
    localStorage.setItem('isMainDomain', String(nextTenant.isMainDomain))
    localStorage.setItem('tenantRoles', JSON.stringify(nextTenant.roles))
    localStorage.removeItem('featureContext')

    currentTenantRef.current = nextTenant
    resolvedTenantRef.current = nextTenant
    isMainDomainRef.current = nextTenant.isMainDomain
    setTenantAccessError('')
    setIsResolvingTenant(false)
    setCurrentTenant(nextTenant)
    setResolvedTenant(nextTenant)
    setIsMainDomain(nextTenant.isMainDomain)
  }

  const clearTenant = useCallback(() => {
    tenantGeneration.current += 1
    tenantRequestRef.current = { key: '', generation: -1, promise: null }
    currentTenantRef.current = null
    resolvedTenantRef.current = null
    isMainDomainRef.current = isBrowserOnMainDomain()
    localStorage.removeItem('tenantCode')
    localStorage.removeItem('tenantName')
    localStorage.removeItem('tenantShortName')
    localStorage.removeItem('tenantLogoUrl')
    localStorage.removeItem('tenantFaviconUrl')
    localStorage.removeItem('tenantChatAvatarUrl')
    localStorage.removeItem('tenantLogo')
    localStorage.removeItem('tenantHomeLink')
    localStorage.removeItem('tenantId')
    localStorage.removeItem('userTenantId')
    localStorage.removeItem('defaultFeatureCode')
    localStorage.removeItem('defaultPublicRoute')
    localStorage.removeItem('defaultProtectedRoute')
    localStorage.removeItem('isMainDomain')
    localStorage.removeItem('tenantRoles')
    localStorage.removeItem('featureContext')
    clearTenantTitleSettings()
    setCurrentTenant(null)
    setResolvedTenant(null)
    setIsMainDomain(isBrowserOnMainDomain())
  }, [])

  const resolveTenantAccess = useCallback((options = {}) => {
    const generation = tenantGeneration.current
    const requestedTenantCode = String(options?.tenantCode || '').trim()
    const knownTenantCode = String(
      requestedTenantCode
      || currentTenantRef.current?.tenantCode
      || resolvedTenantRef.current?.tenantCode
      || '',
    ).trim()
    const requestKey = knownTenantCode.toLowerCase()

    if (
      tenantRequestRef.current.promise
      && tenantRequestRef.current.generation === generation
      && tenantRequestRef.current.key === requestKey
    ) {
      return tenantRequestRef.current.promise
    }

    setIsResolvingTenant(true)
    setTenantAccessError('')

    const requestPromise = (async () => {
      try {

      if (!knownTenantCode && isLocalhostBrowser()) {
        if (generation !== tenantGeneration.current) return null
        setResolvedTenant((previous) => previous || currentTenantRef.current || null)
        setIsMainDomain(isBrowserOnMainDomain())
        return null
      }

      const requestConfig = requestedTenantCode
        ? {
          headers: {
            'x-tenant-code': requestedTenantCode,
          },
        }
        : undefined

      const response = await api.get('/tenant-context', requestConfig)
      if (generation !== tenantGeneration.current) return null
      const resolved = normalizeTenantContextPayload(response?.data)
      if (!resolved.tenantCode) {
        setResolvedTenant((previous) => previous || null)
        return null
      }

      setIsMainDomain(isBrowserOnMainDomain())

      const nextResolvedTenant = mergeTenantState(
        currentTenantRef.current || resolvedTenantRef.current,
        resolved,
      )
      persistTenantTitleSettings(nextResolvedTenant)
      setResolvedTenant(nextResolvedTenant)

      setCurrentTenant((previous) => {
        if (!previous) return previous
        if (String(previous.tenantCode || '').trim().toLowerCase() !== resolved.tenantCode.toLowerCase()) {
          return previous
        }

        const nextTenant = mergeTenantState(previous, resolved)
        localStorage.setItem('tenantName', nextTenant.tenantName)
        localStorage.setItem('tenantLogoUrl', nextTenant.tenantLogoUrl)
        localStorage.setItem('tenantFaviconUrl', nextTenant.tenantFaviconUrl)
        localStorage.setItem('tenantChatAvatarUrl', nextTenant.tenantChatAvatarUrl)
        localStorage.setItem('tenantHomeLink', JSON.stringify(nextTenant.tenantHomeLink || null))
        localStorage.setItem('tenantSiteTitle', nextTenant.siteTitle)
        localStorage.setItem('tenantTitleSuffix', nextTenant.titleSuffix)
        localStorage.setItem('defaultPublicRoute', nextTenant.defaultPublicRoute)
        localStorage.setItem('defaultProtectedRoute', nextTenant.defaultProtectedRoute)
        localStorage.setItem('isMainDomain', String(nextTenant.isMainDomain))
        return nextTenant
      })

      return resolved
      } catch (error) {
        if (generation !== tenantGeneration.current) return null
        const statusCode = error?.response?.status
        if (statusCode === 404) {
          setTenantAccessError('tenant_not_found')
          clearTenant()
        } else if (statusCode === 403) {
          setTenantAccessError('tenant_access_denied')
        } else if (!error?.response) {
          setTenantAccessError('network')
        } else if (statusCode >= 500) {
          setTenantAccessError('system')
        }
        setResolvedTenant((previous) => previous || currentTenantRef.current || null)
        return null
      } finally {
        if (generation === tenantGeneration.current) {
          setIsResolvingTenant(false)
        }
      }
    })()

    tenantRequestRef.current = { key: requestKey, generation, promise: requestPromise }
    requestPromise.finally(() => {
      if (tenantRequestRef.current.promise === requestPromise) {
        tenantRequestRef.current = { key: '', generation: -1, promise: null }
      }
    })

    return requestPromise
  }, [clearTenant])

  const resolvePublicRoutePath = useCallback((options = {}) => {
    const sourceTenant = resolvedTenantRef.current || currentTenantRef.current || {}
    const tenantCode = String(options?.tenantCode || sourceTenant?.tenantCode || '').trim()
    const fallbackToLogin = Boolean(options?.fallbackToLogin)
    const configuredPath = String(sourceTenant?.defaultPublicRoute || '').trim()
    const nextIsMainDomain = typeof options?.isMainDomain === 'boolean' ? options.isMainDomain : isMainDomainRef.current

    if (configuredPath) {
      return buildTenantUrl(configuredPath, { tenantCode, isMainDomain: nextIsMainDomain })
    }

    if (fallbackToLogin) {
      return buildTenantUrl('/login', { tenantCode, isMainDomain: nextIsMainDomain })
    }

    return buildTenantUrl('/', { tenantCode, isMainDomain: nextIsMainDomain })
  }, [])

  const resolveProtectedRoutePath = useCallback((options = {}) => {
    const sourceTenant = currentTenantRef.current || resolvedTenantRef.current || {}
    const tenantCode = String(options?.tenantCode || sourceTenant?.tenantCode || '').trim()
    const nextIsMainDomain = typeof options?.isMainDomain === 'boolean' ? options.isMainDomain : isMainDomainRef.current
    const configuredProtectedPath = String(sourceTenant?.defaultProtectedRoute || '').trim()
    const configuredFeaturePath = String(sourceTenant?.defaultFeatureCode || '').trim()
    const nextPath = !isPublicOrAuthPath(configuredProtectedPath) && configuredProtectedPath
      ? configuredProtectedPath
      : configuredFeaturePath || '/dashboard'
    const shouldForceTenantPath = Boolean(options?.forceTenantPath)

    return buildTenantUrl(nextPath, {
      tenantCode,
      isMainDomain: shouldForceTenantPath ? nextIsMainDomain : false,
    })
  }, [])

  useEffect(() => {
    if (!auth?.isAuthenticated) {
      const pathname = typeof window !== 'undefined'
        ? String(window.location?.pathname || '').trim()
        : ''
      const isPublicRoute = /^\/(?:t\/[^/]+)?(?:$|\/(?:journal(?:\/.*)?|page\/.*|article\/.*|category\/.*|archive\/.*|journal-category\/.*|journal-archive\/.*|journal-issue\/.*|frame\/.*|lucky-wheel\/.*|msg\/.*|join\/.*|community(?:\/.*)?|dang-ky-tuyen-sinh(?:\/.*)?|tra-cuu-tuyen-sinh\/.*|tra-cuu-diem\/.*|tra-cuu-phuc-khao\/.*|campaign\/.*|assessment-runner\/.*|login|forgot-password|reset-password|activate|set-password))$/i.test(pathname)

      if (!isPublicRoute) {
        clearTenant()
      }
    }
  }, [auth?.isAuthenticated, clearTenant])

  useEffect(() => {
    let cancelled = false

    async function hydrateTenantContext() {
      if (!currentTenant?.tenantCode) {
        return
      }
      if (auth?.status !== 'authenticated') {
        return
      }
      const generation = tenantGeneration.current

      try {
        await resolveTenantAccess({ tenantCode: currentTenant.tenantCode })
        if (cancelled) return
        if (generation !== tenantGeneration.current) return
      } catch (error) {
        if (error?.response?.status === 404) {
          setTenantAccessError('tenant_not_found')
          clearTenant()
        } else if (error?.response?.status === 403) {
          setTenantAccessError('tenant_access_denied')
        } else if (!error?.response) {
          setTenantAccessError('network')
        } else if (error?.response?.status >= 500) {
          setTenantAccessError('system')
        }
        // Keep existing selected tenant state for network and system failures.
      } finally {
        if (!cancelled) {
          setIsResolvingTenant(false)
        }
      }
    }

    hydrateTenantContext()

    return () => {
      cancelled = true
    }
  }, [auth?.status, currentTenant?.tenantCode, resolveTenantAccess, clearTenant])

  const value = useMemo(
    () => ({
      currentTenant,
      resolvedTenant,
      hasTenant: Boolean(currentTenant?.tenantCode),
      hasResolvedTenant: Boolean(resolvedTenant?.tenantCode || currentTenant?.tenantCode),
      isResolvingTenant,
      tenantAccessError,
      isMainDomain,
      resolveTenantAccess,
      resolvePublicRoutePath,
      resolveProtectedRoutePath,
      selectTenant,
      clearTenant,
    }),
    [
      currentTenant,
      resolvedTenant,
      isResolvingTenant,
      isMainDomain,
      tenantAccessError,
      resolveTenantAccess,
      resolvePublicRoutePath,
      resolveProtectedRoutePath,
      clearTenant,
    ],
  )

  return <TenantContext.Provider value={value}>{children}</TenantContext.Provider>
}

export { TenantContext }