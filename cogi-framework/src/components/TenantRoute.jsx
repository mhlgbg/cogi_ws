import { useEffect, useState } from 'react'
import { Navigate, useLocation, useParams } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { useTenant } from '../contexts/TenantContext'
import { buildTenantUrl } from '../utils/tenantRouting'
import { normalizeInternalRedirect } from '../utils/internalRedirect'
import { resolveTenantRouteGuard } from '../utils/tenantRouteGuard'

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
  const guardAction = resolveTenantRouteGuard({
    requireAuth,
    authStatus: auth?.status,
    isChecking: auth?.isChecking,
    isAuthenticated: auth?.isAuthenticated,
  })
  const loginIsMainDomain = hasTenantPathParam || nextIsMainDomain

  useEffect(() => {
    let cancelled = false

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
  }, [location.pathname, location.search, location.hash, requestedTenantCode, resolveTenantAccess])

  if (guardAction === 'checking-auth') {
    return <div>Đang xác minh phiên đăng nhập...</div>
  }

  if (guardAction === 'auth-error') {
    return (
      <div>
        <p>Không thể xác minh phiên đăng nhập do lỗi kết nối hoặc hệ thống.</p>
        <button type="button" onClick={() => auth?.retryVerification?.()}>
          Thử lại
        </button>
      </div>
    )
  }

  if (guardAction === 'redirect-login') {
    return <Navigate to={buildLoginRedirectPath(requestedTenantCode, location, loginIsMainDomain, auth?.sessionExpired)} replace />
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
      isMainDomain: loginIsMainDomain,
      fallbackToLogin: !auth?.isAuthenticated,
    })

    if (entryTarget && normalizeComparablePath(entryTarget) !== comparableLocationPath) {
      return <Navigate to={entryTarget} replace />
    }
  }

  if (!requireAuth) {
    if (!tenant?.hasResolvedTenant && tenant?.tenantAccessError && !tenant?.isMainDomain) {
      const message = tenant.tenantAccessError === 'tenant_not_found'
        ? 'Tên miền này chưa được gán tenant.'
        : 'Không thể xác định tenant. Vui lòng thử lại.'

      return (
        <div>
          <p>{message}</p>
          <button
            type="button"
            onClick={() => {
              setHasCheckedTenant(false)
              Promise.resolve(resolveTenantAccess?.({ tenantCode: requestedTenantCode }))
                .finally(() => setHasCheckedTenant(true))
            }}
          >
            Thử lại
          </button>
        </div>
      )
    }

    return <>{children}</>
  }

  if (!hasResolvedRequestedTenant) {
    if (auth?.isAuthenticated) {
      return <Navigate to={buildChooseTenantRedirectPath(requestedTenantCode, location)} replace />
    }

    return <Navigate to={buildLoginRedirectPath(requestedTenantCode, location, loginIsMainDomain, auth?.sessionExpired)} replace />
  }

  if (requireAuth && !tenant?.hasTenant) {
    return <Navigate to={buildChooseTenantRedirectPath(requestedTenantCode, location)} replace />
  }

  return <>{children}</>
}
