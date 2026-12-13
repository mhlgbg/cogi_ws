import { Navigate } from 'react-router-dom'
import { useFeature } from '../contexts/FeatureContext'

export default function FeatureRoute({ featureKey, featureKeys, children }) {
  const feature = useFeature()
  const requiredKeys = Array.isArray(featureKeys)
    ? featureKeys.filter(Boolean)
    : (featureKey ? [featureKey] : [])

  if (feature?.status === 'idle' || feature?.status === 'loading' || feature?.isLoading) {
    return <div>Đang tải quyền truy cập...</div>
  }

  if (feature?.status === 'error') {
    if (feature?.errorKind === 'tenant_not_member') {
      return <div>Tài khoản hiện không thuộc tenant này. Vui lòng chọn tenant phù hợp.</div>
    }

    return (
      <div>
        <p>Không thể tải quyền truy cập. Vui lòng kiểm tra kết nối và thử lại.</p>
        <button type="button" onClick={() => feature?.loadFeatureContext?.()}>
          Thử lại
        </button>
      </div>
    )
  }

  if (feature?.status === 'unauthorized') {
    return <div>Đang xác minh lại phiên đăng nhập...</div>
  }

  if (requiredKeys.length === 0) {
    return <>{children}</>
  }

  if (requiredKeys.some((key) => feature?.hasFeature?.(key))) {
    return <>{children}</>
  }

  return <Navigate to="/forbidden" replace />
}
