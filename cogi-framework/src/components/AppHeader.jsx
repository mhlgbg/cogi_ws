import { useNavigate } from 'react-router-dom'
import { useEffect, useState } from 'react'
import { useAuth } from '../contexts/AuthContext'
import { useFeature } from '../contexts/FeatureContext'
import { useTenant } from '../contexts/TenantContext'
import { getPlatformSystemInfo } from '../platform/services/platformApi'
import { resolvePlatformAdminFlag } from '../auth/platformAdminIdentity'

export default function AppHeader({ onToggleSidebar }) {
  const navigate = useNavigate()
  const auth = useAuth()
  const tenant = useTenant()
  const feature = useFeature()
  const [systemInfo, setSystemInfo] = useState(null)
  const isPlatformAdmin = resolvePlatformAdminFlag(auth)

  useEffect(() => {
    if (!isPlatformAdmin) return undefined
    let mounted = true
    getPlatformSystemInfo()
      .then((data) => { if (mounted) setSystemInfo(data) })
      .catch(() => {})
    return () => { mounted = false }
  }, [isPlatformAdmin])

  const roleText = feature?.status === 'loaded'
    ? (feature?.roles || [])
      .map((role) => role?.label || role?.name || role?.code)
      .filter(Boolean)
      .join(', ')
    : ''
  const roleStatusText = feature?.status === 'loading' || feature?.status === 'idle'
    ? 'Đang tải vai trò...'
    : feature?.status === 'error'
      ? 'Không thể tải vai trò'
      : feature?.status === 'unauthorized'
        ? 'Đang xác minh phiên...'
        : ''

  const tenantName = tenant?.currentTenant?.tenantShortName
    || tenant?.currentTenant?.tenantName
    || tenant?.currentTenant?.tenantCode
    || '-'

  const tenantCode = tenant?.currentTenant?.tenantCode
    ? `(${tenant.currentTenant.tenantCode})`
    : ''

  const userDisplayName = auth?.user?.fullName
    ? `${auth.user.fullName} (${auth?.user?.username || auth?.user?.email || 'Unknown user'})`
    : auth?.user?.username || auth?.user?.email || 'Unknown user'

  const handleSwitchTenant = () => {
    tenant?.clearTenant?.()
    navigate('/choose-tenant', { replace: true })
  }

  const handleLogout = () => {
    auth?.logout?.()
    navigate('/login', { replace: true })
  }

  return (
    <header className="tenant-header">
      <div className="tenant-header-left">
        <button type="button" className="tenant-header-sidebar-toggle" onClick={onToggleSidebar}>
          ☰
        </button>
        {/*
        {tenantLogoUrl ? (
          <img src={tenantLogoUrl} alt={tenantName} className="tenant-header-logo" />
        ) : (
          <div className="tenant-header-logo tenant-header-logo-fallback">{toInitials(tenantName)}</div>
        )}
        */}
        <div className="tenant-header-meta">
          {isPlatformAdmin ? (
            <div className="tenant-header-roles">
              {systemInfo?.environment || 'ENV UNKNOWN'} · Backend {systemInfo?.releaseId || 'UNKNOWN'} · Frontend {import.meta.env.VITE_COGI_RELEASE_ID || 'UNKNOWN'}
            </div>
          ) : null}
          <div className="tenant-header-user">
            Xin chào: {userDisplayName}
          </div>
          <div className="tenant-header-tenant">
            Đang ở không gian số của: {tenantName} {tenantCode}
          </div>
          <div className="tenant-header-roles">
            (Các) Vai trò: {roleStatusText || roleText || '-'}
          </div>
        </div>
      </div>

      <div className="tenant-header-actions">
        <button type="button" onClick={handleSwitchTenant} className="tenant-header-action">
          Đổi Không Gian Số
        </button>
        <button type="button" onClick={handleLogout} className="tenant-header-action">
          Đăng Xuất
        </button>
      </div>
    </header>
  )
}
