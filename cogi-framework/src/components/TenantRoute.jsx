import { useEffect, useState } from 'react'
import { Navigate, useLocation, useParams } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { useTenant } from '../contexts/TenantContext'
import { buildTenantUrl } from '../utils/tenantRouting'
import { normalizeInternalRedirect } from '../utils/internalRedirect'

function normalizeComparablePath(path) {
  const normalizedPath = String(path || '').trim()
  if (!normalizedPath) return '/'
  if (normalizedPath === '/') return '/'
  return normalizedPath.replace(/\/+$/, '') || '/'
}

function buildLoginRedirectPath(tenantCode, location, isMainDomain, sessionExpired) {
  const searchParams = new URLSearchParams()
  const redirectTarget = `${location.pathname || '/'}${location.search || ''}${location.hash || ''}`
  const safeRedirectTarget = normalizeInternalRedirect(redirectTarget)
  if (safeRedirectTarget) {
    searchParams.set('redirect', safeRedirectTarget)
  }

  const loginPath = buildTenantUrl('/login', { tenantCode, isMainDomain }) || '/login'
  if (sessionExpired) searchParams.set('sessionExpired', '1')
  const query = searchParams.toString()
  return query ? `${loginPath}?${query}` : loginPath
}

function buildChooseTenantRedirectPath(tenantCode, location) {
  const searchParams = new URLSearchParams()
  const redirectTarget = `${location.pathname || '/'}${location.search || ''}${location.hash || ''}`
  const safeRedirectTarget = normalizeInternalRedirect(redirectTarget)
  if (safeRedirectTarget) {
    searchParams.set('redirect', safeRedirectTarget)
  }

  const normalizedTenantCode = String(tenantCode || '').trim()
  if (normalizedTenantCode) {
    searchParams.set('tenantCode', normalizedTenantCode)
  }

  const query = searchParams.toString()
  return query ? `/choose-tenant?${query}` : '/choose-tenant'
}

export default function TenantRoute({ children, requireAuth = true }) {
  const auth = useAuth()
  const tenant = useTenant()
  const resolveTenantAccess = tenant?.resolveTenantAccess
  const location = useLocation()
  const params = useParams()
  const [hasCheckedTenant, setHasCheckedTenant] = useState(false)
  const requestedTenantCode = String(params?.tenantCode || tenant?.resolvedTenant?.tenantCode || tenant?.currentTenant?.tenantCode || '').trim()
  const hasTenantPathParam = Boolean(params?.tenantCode)
  const resolvedTenantCode = String(tenant?.resolvedTenant?.tenantCode || '').trim()
  const nextIsMainDomain = Boolean(tenant?.isMainDomain)
  const comparableLocationPath = normalizeComparablePath(location.pathname)
  const comparableTenantEntryPath = normalizeComparablePath(`/t/${requestedTenantCode}`)
  const isTenantEntryPath = comparableLocationPath === '/' || (requestedTenantCode && comparableLocationPath === comparableTenantEntryPath)
  const hasResolvedRequestedTenant = hasTenantPathParam
    ? Boolean(requestedTenantCode && resolvedTenantCode && requestedTenantCode.toLowerCase() === resolvedTenantCode.toLowerCase())
    : Boolean(tenant?.hasResolvedTenant)

  useEffect(() => {
    let cancelled = false

    if (requireAuth && auth?.status !== 'authenticated') {
      return () => {
        cancelled = true
      }
    }

    async function ensureTenant() {
      setHasCheckedTenant(false)
      await resolveTenantAccess?.({ tenantCode: requestedTenantCode })
      if (!cancelled) {
        setHasCheckedTenant(true)
      }
    }

    ensureTenant()

    return () => {
      cancelled = true
    }
  }, [auth?.status, requireAuth, location.pathname, location.search, location.hash, requestedTenantCode, resolveTenantAccess])

  if (requireAuth && (auth?.isChecking || auth?.status === 'checking')) {
    return <div>Đang xác minh phiên đăng nhập...</div>
  }

  if (requireAuth && auth?.status === 'error') {
    return (
      <div>
        <p>Không thể xác minh phiên đăng nhập do lỗi kết nối hoặc hệ thống.</p>
        <button type="button" onClick={() => auth?.retryVerification?.()}>
          Thử lại
        </button>
      </div>
    )
  }

  if (tenant?.isResolvingTenant || !hasCheckedTenant) {
    return <div>Đang xác định tenant...</div>
  }

  if (hasTenantPathParam && !hasResolvedRequestedTenant) {
    if (auth?.isAuthenticated) {
      return <Navigate to={buildChooseTenantRedirectPath('', location)} replace />
    }

    return <Navigate to={buildLoginRedirectPath('', location, false, auth?.sessionExpired)} replace />
  }

  if (isTenantEntryPath && hasResolvedRequestedTenant) {
    const entryTarget = tenant?.resolvePublicRoutePath?.({
      tenantCode: requestedTenantCode,
      isMainDomain: nextIsMainDomain,
      fallbackToLogin: !auth?.isAuthenticated,
    })

    if (entryTarget && normalizeComparablePath(entryTarget) !== comparableLocationPath) {
      return <Navigate to={entryTarget} replace />
    }
  }

  if (!requireAuth) {
    return <>{children}</>
  }

  if (requireAuth && !auth?.isAuthenticated) {
    return <Navigate to={buildLoginRedirectPath(requestedTenantCode, location, nextIsMainDomain, auth?.sessionExpired)} replace />
  }

  if (!hasResolvedRequestedTenant) {
    if (auth?.isAuthenticated) {
      return <Navigate to={buildChooseTenantRedirectPath(requestedTenantCode, location)} replace />
    }

    return <Navigate to={buildLoginRedirectPath(requestedTenantCode, location, nextIsMainDomain, auth?.sessionExpired)} replace />
  }

  if (requireAuth && !tenant?.hasTenant) {
    return <Navigate to={buildChooseTenantRedirectPath(requestedTenantCode, location)} replace />
  }

  return <>{children}</>
}
