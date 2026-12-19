import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import api from '../api/axios'
import { useAuth } from '../contexts/AuthContext'
import { useTenant } from '../contexts/TenantContext'
import { resolveMediaUrl } from '../utils/mediaUrl'
import { buildTenantUrl } from '../utils/tenantRouting'
import { normalizeInternalRedirect } from '../utils/internalRedirect'

function toAbsoluteUrl(url) {
  return resolveMediaUrl(url)
}

function extractTenantLogoUrl(tenant) {
  const directFromMedia = toAbsoluteUrl(tenant?.logo?.url)
  if (directFromMedia) return directFromMedia

  const directFromMediaAttrs = toAbsoluteUrl(tenant?.logo?.attributes?.url)
  if (directFromMediaAttrs) return directFromMediaAttrs

  const firstFromMediaArray = toAbsoluteUrl(Array.isArray(tenant?.logo) ? tenant.logo[0]?.url : '')
  if (firstFromMediaArray) return firstFromMediaArray

  const direct = toAbsoluteUrl(tenant?.logoUrl)
  if (direct) return direct

  const fromLogoUrl = toAbsoluteUrl(tenant?.logo?.url)
  if (fromLogoUrl) return fromLogoUrl

  const fromLogoDataUrl = toAbsoluteUrl(tenant?.logo?.data?.url)
  if (fromLogoDataUrl) return fromLogoDataUrl

  const fromLogoDataAttrs = toAbsoluteUrl(tenant?.logo?.data?.attributes?.url)
  if (fromLogoDataAttrs) return fromLogoDataAttrs

  const fromLogoAttrs = toAbsoluteUrl(tenant?.logo?.attributes?.url)
  if (fromLogoAttrs) return fromLogoAttrs

  return ''
}

function toInitials(input) {
  const text = String(input || '').trim()
  if (!text) return 'T'
  const parts = text.split(/\s+/).slice(0, 2)
  return parts.map((part) => part.charAt(0).toUpperCase()).join('') || 'T'
}

function mapTenantForContext(item) {
  const tenant = item?.tenant || {}
  return {
    tenantCode: tenant?.code || '',
    tenantName: tenant?.name || tenant?.label || '',
    tenantShortName: tenant?.shortName || '',
    tenantLogo: tenant?.logo || null,
    tenantLogoUrl: extractTenantLogoUrl(tenant),
    tenantId: tenant?.id,
    userTenantId: item?.userTenantId,
    defaultFeatureCode: tenant?.defaultFeatureCode || '',
    defaultPublicRoute: tenant?.defaultPublicRoute || '',
    defaultProtectedRoute: tenant?.defaultProtectedRoute || '',
    isMainDomain: item?.isMainDomain,
    roles: Array.isArray(item?.roles) ? item.roles : [],
  }
}

function resolveTenantLandingPath(tenantItem) {
  const defaultProtectedRoute = String(tenantItem?.defaultProtectedRoute || '').trim()
  if (defaultProtectedRoute.startsWith('/')) return defaultProtectedRoute

  const routePath = String(tenantItem?.defaultFeatureCode || '').trim()
  return routePath.startsWith('/') ? routePath : '/dashboard'
}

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

function buildLoginPath(tenantCode, redirectPath, isMainDomain) {
  const searchParams = new URLSearchParams()
  const normalizedRedirectPath = String(redirectPath || '').trim()
  if (normalizedRedirectPath && normalizedRedirectPath.startsWith('/')) {
    searchParams.set('redirect', normalizedRedirectPath)
  }

  const loginPath = buildTenantUrl('/login', { tenantCode, isMainDomain }) || '/login'
  const query = searchParams.toString()
  return query ? `${loginPath}?${query}` : loginPath
}

export default function ChooseTenant() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const auth = useAuth()
  const tenantContext = useTenant()
  const authStatus = auth?.status
  const authIsChecking = auth?.isChecking
  const authIsAuthenticated = auth?.isAuthenticated
  const authToken = auth?.token
  const authTenantContext = auth?.tenantContext
  const authUser = auth?.user
  const authLogout = auth?.logout
  const tenantSelect = tenantContext?.selectTenant
  const tenantClear = tenantContext?.clearTenant
  const tenantMainDomain = tenantContext?.isMainDomain
  const resolveProtectedRoutePath = tenantContext?.resolveProtectedRoutePath

  const [loading, setLoading] = useState(true)
  const [selectingTenant, setSelectingTenant] = useState(false)
  const [error, setError] = useState('')
  const [tenants, setTenants] = useState([])
  const [resolvedUser, setResolvedUser] = useState(null)
  const loadedSessionTokenRef = useRef('')
  const loadingMembershipRef = useRef(false)
  const processedSelectionRef = useRef('')
  const requestedTenantCode = useMemo(
    () => String(searchParams.get('tenantCode') || '').trim().toLowerCase(),
    [searchParams],
  )
  const redirectPath = useMemo(() => {
    const rawRedirect = String(searchParams.get('redirect') || '').trim()
    return normalizeInternalRedirect(rawRedirect)
  }, [searchParams])
  const preserveTenantPath = useMemo(
    () => searchParams.get('preserveTenantPath') === '1',
    [searchParams],
  )
  const resolvePostSelectionPath = useCallback((selectedTenant) => {
    if (redirectPath && !isPublicOrAuthPath(redirectPath)) return redirectPath
    return resolveProtectedRoutePath?.({
      tenantCode: selectedTenant?.tenantCode,
      isMainDomain: tenantMainDomain,
      forceTenantPath: true,
      forceExplicitTenantPath: preserveTenantPath,
    }) || resolveTenantLandingPath(selectedTenant)
  }, [
    redirectPath,
    preserveTenantPath,
    tenantMainDomain,
    resolveProtectedRoutePath,
  ])

  useEffect(() => {
    if (authStatus === 'checking' || authIsChecking) {
      setLoading(true)
      return
    }

    if (!authIsAuthenticated) {
      loadedSessionTokenRef.current = ''
      loadingMembershipRef.current = false
      processedSelectionRef.current = ''
      setLoading(false)
      setTenants([])
      setResolvedUser(null)
      return
    }

    const sessionToken = String(authToken || '').trim()
    if (!sessionToken) {
      setLoading(false)
      return
    }

    if (authTenantContext) {
      loadedSessionTokenRef.current = sessionToken
      loadingMembershipRef.current = false
      const user = authTenantContext?.user || null
      const tenantItems = Array.isArray(authTenantContext?.tenants) ? authTenantContext.tenants : []
      setResolvedUser(user)
      setTenants(tenantItems)
      setLoading(false)
      setError('')
      return
    }

    if (loadedSessionTokenRef.current === sessionToken || loadingMembershipRef.current) {
      return
    }

    let cancelled = false
    loadingMembershipRef.current = true
    setLoading(true)
    setError('')

    async function fetchTenantContext() {
      try {
        const response = await api.get('/auth/my-tenant-context')
        if (cancelled) return

        const payload = response?.data || {}
        const user = payload.user || null
        const tenantItems = Array.isArray(payload.tenants) ? payload.tenants : []

        loadedSessionTokenRef.current = sessionToken
        setResolvedUser(user)
        setTenants(tenantItems)
      } catch (requestError) {
        if (cancelled) return

        if (requestError?.response?.status === 401) {
          authLogout?.({ sessionExpired: true })
          tenantClear?.()
          navigate(
            buildLoginPath(requestedTenantCode, redirectPath, tenantMainDomain),
            { replace: true },
          )
          return
        }

        const apiMessage = requestError?.response?.data?.error?.message
        setError(apiMessage || 'Không thể tải danh sách tenant. Vui lòng thử lại.')
      } finally {
        if (!cancelled) {
          loadingMembershipRef.current = false
          setLoading(false)
        }
      }
    }

    fetchTenantContext()

    return () => {
      cancelled = true
    }
  }, [
    authIsAuthenticated,
    authIsChecking,
    authLogout,
    authStatus,
    authTenantContext,
    authToken,
    navigate,
    redirectPath,
    requestedTenantCode,
    tenantClear,
    tenantMainDomain,
  ])

  useEffect(() => {
    if (loading || error || tenants.length === 0) return

    const selectionKey = [
      String(authToken || ''),
      requestedTenantCode,
      redirectPath,
      tenants.map((item) => String(item?.tenant?.code || '').trim().toLowerCase()).join('|'),
    ].join('::')

    if (processedSelectionRef.current === selectionKey) return
    processedSelectionRef.current = selectionKey

    const matchedTenantItem = requestedTenantCode
      ? tenants.find((item) => String(item?.tenant?.code || '').trim().toLowerCase() === requestedTenantCode)
      : null

    if (matchedTenantItem) {
      const selected = mapTenantForContext(matchedTenantItem)
      tenantSelect?.(selected)
      navigate(resolvePostSelectionPath(selected), { replace: true })
      return
    }

    if (tenants.length === 1) {
      const selected = mapTenantForContext(tenants[0])
      tenantSelect?.(selected)
      navigate(resolvePostSelectionPath(selected), { replace: true })
    }
  }, [
    authToken,
    error,
    loading,
    navigate,
    redirectPath,
    requestedTenantCode,
    resolvePostSelectionPath,
    tenants,
    tenantSelect,
  ])

  const handleSelectTenant = (item) => {
    if (selectingTenant) return
    setSelectingTenant(true)
    const selected = mapTenantForContext(item)
    tenantSelect?.(selected)
    navigate(resolvePostSelectionPath(selected), { replace: true })
  }

  const displayUserName = resolvedUser?.username || resolvedUser?.email || authUser?.username || authUser?.email || 'bạn'
  const canOpenPlatform = authUser?.isPlatformAdmin === true

  function handleUseAnotherAccount() {
    authLogout?.()
    tenantClear?.()
    navigate(buildLoginPath('', redirectPath, false), { replace: true })
  }

  function handleOpenPlatform() {
    navigate('/platform', { replace: true })
  }

  return (
    <div
      style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: '#f5f6fa',
        padding: '16px',
      }}
    >
      <style>
        {`
          .choose-tenant-grid {
            display: grid;
            grid-template-columns: 1fr;
            gap: 12px;
          }

          .choose-tenant-card {
            border: 1px solid #e1e4ea;
            border-radius: 10px;
            padding: 14px;
            display: flex;
            align-items: center;
            gap: 12px;
            background: #fff;
            min-height: 84px;
          }

          .choose-tenant-name-button {
            border: 0;
            background: transparent;
            padding: 0;
            margin: 0;
            text-align: left;
            cursor: pointer;
            font-size: 16px;
            font-weight: 700;
            color: #1f2937;
            line-height: 1.4;
          }

          .choose-tenant-name-button:hover {
            color: #0d6efd;
          }

          .choose-tenant-meta {
            color: #667085;
            font-weight: 500;
          }

          @media (min-width: 992px) {
            .choose-tenant-grid {
              grid-template-columns: repeat(3, minmax(0, 1fr));
            }
          }
        `}
      </style>
      <div
        style={{
          width: '100%',
          maxWidth: '1080px',
          background: '#fff',
          borderRadius: '10px',
          padding: '24px',
          boxShadow: '0 6px 20px rgba(0, 0, 0, 0.08)',
        }}
      >
        <h2 style={{ marginTop: 0, marginBottom: '8px' }}>Chọn đơn vị làm việc</h2>
        <p style={{ marginTop: 0, color: '#555' }}>
          Xin chào {displayUserName}, vui lòng chọn tenant để tiếp tục
        </p>

        {loading && <p>Đang tải danh sách tenant...</p>}

        {!loading && error && (
          <div
            style={{
              color: '#b00020',
              background: '#ffe8ea',
              border: '1px solid #ffcdd2',
              borderRadius: '6px',
              padding: '8px 10px',
            }}
          >
            {error}
          </div>
        )}

        {!loading && !error && tenants.length === 0 && (
          <div
            style={{
              border: '1px solid #e1e4ea',
              borderRadius: '10px',
              padding: '16px',
              background: '#f8fafc',
            }}
          >
            <p style={{ marginTop: 0, marginBottom: '8px', fontWeight: 600 }}>
              Tài khoản hiện tại chưa được cấp tenant nào
            </p>
            <p style={{ marginTop: 0, marginBottom: '16px', color: '#475467' }}>
              Bạn đang đăng nhập với tài khoản <strong>{displayUserName}</strong>.
              Nếu đây không phải tài khoản cần dùng, hãy đăng nhập lại bằng tài khoản khác.
            </p>
            <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
              <button
                type='button'
                onClick={handleUseAnotherAccount}
                style={{
                  border: '1px solid #0d6efd',
                  background: '#0d6efd',
                  color: '#fff',
                  borderRadius: '8px',
                  padding: '10px 14px',
                  cursor: 'pointer',
                  fontWeight: 600,
                }}
              >
                Đăng nhập bằng tài khoản khác
              </button>
              {canOpenPlatform ? (
                <button
                  type='button'
                  onClick={handleOpenPlatform}
                  style={{
                    border: '1px solid #cbd5e1',
                    background: '#fff',
                    color: '#0f172a',
                    borderRadius: '8px',
                    padding: '10px 14px',
                    cursor: 'pointer',
                    fontWeight: 600,
                  }}
                >
                  Vào Platform Workspace
                </button>
              ) : null}
            </div>
          </div>
        )}

        {!loading && !error && tenants.length > 1 && (
          <div className='choose-tenant-grid'>
            {tenants.map((item) => {
              const tenant = item?.tenant || {}
              const roles = Array.isArray(item?.roles) ? item.roles : []
              const tenantName = tenant?.name || tenant?.label || 'Unknown Tenant'
              const tenantLogoUrl = extractTenantLogoUrl(tenant)
              const rolesText = roles
                .map((role) => role?.label || role?.name || role?.code)
                .filter(Boolean)
                .join(', ')
              const tenantMeta = [tenant?.code || '', rolesText].filter(Boolean).join(' - ')

              return (
                <div
                  key={item?.userTenantId || `${tenant?.id}-${tenant?.code}`}
                  className='choose-tenant-card'
                >
                  {tenantLogoUrl ? (
                    <img
                      src={tenantLogoUrl}
                      alt={tenantName}
                      style={{
                        width: '40px',
                        height: '40px',
                        borderRadius: '8px',
                        objectFit: 'contain',
                        border: '1px solid #d7deea',
                        background: '#fff',
                        flex: '0 0 auto',
                      }}
                    />
                  ) : (
                    <div
                      style={{
                        width: '40px',
                        height: '40px',
                        borderRadius: '8px',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        background: '#e2e8f0',
                        color: '#1f2937',
                        fontWeight: 700,
                        border: '1px solid #d7deea',
                        flex: '0 0 auto',
                      }}
                    >
                      {toInitials(tenantName)}
                    </div>
                  )}

                  <div style={{ minWidth: 0, flex: 1 }}>
                    <button
                      type='button'
                      className='choose-tenant-name-button'
                      onClick={() => handleSelectTenant(item)}
                      disabled={selectingTenant}
                      title={`Vào tenant ${tenantName}`}
                    >
                      {tenantName}
                      {tenantMeta ? <span className='choose-tenant-meta'> ({tenantMeta})</span> : null}
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}