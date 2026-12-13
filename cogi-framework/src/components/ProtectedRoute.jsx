import { Navigate, useLocation, useParams } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { useTenant } from '../contexts/TenantContext'
import { buildTenantUrl } from '../utils/tenantRouting'
import { normalizeInternalRedirect } from '../utils/internalRedirect'

function buildLoginRedirectPath(tenantCode, location, isMainDomain) {
  const searchParams = new URLSearchParams()
  const redirectTarget = `${location.pathname || '/'}${location.search || ''}${location.hash || ''}`
  const safeRedirectTarget = normalizeInternalRedirect(redirectTarget)
  if (safeRedirectTarget) {
    searchParams.set('redirect', safeRedirectTarget)
  }

  const loginPath = buildTenantUrl('/login', { tenantCode, isMainDomain }) || '/login'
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

export default function ProtectedRoute({ children, requireTenant = true }) {
  const auth = useAuth()
  const tenant = useTenant()
  const location = useLocation()
  const params = useParams()
  const requestedTenantCode = String(params?.tenantCode || tenant?.resolvedTenant?.tenantCode || tenant?.currentTenant?.tenantCode || '').trim()
  const nextIsMainDomain = Boolean(tenant?.isMainDomain)

  if (auth?.isChecking || auth?.status === 'checking') {
    return <div>Đang xác minh phiên đăng nhập...</div>
  }

  if (auth?.status === 'error') {
    return (
      <div>
        <p>Không thể xác minh phiên đăng nhập do lỗi kết nối hoặc hệ thống.</p>
        <button type="button" onClick={() => auth?.retryVerification?.()}>
          Thử lại
        </button>
      </div>
    )
  }

  if (!auth?.isAuthenticated) {
    const loginPath = buildLoginRedirectPath(requestedTenantCode, location, nextIsMainDomain)
    const separator = loginPath.includes('?') ? '&' : '?'
    return <Navigate to={auth?.sessionExpired ? `${loginPath}${separator}sessionExpired=1` : loginPath} replace />
  }

  if (requireTenant && !tenant?.hasTenant) {
    return <Navigate to={buildChooseTenantRedirectPath(requestedTenantCode, location)} replace />
  }

  return <>{children}</>
}