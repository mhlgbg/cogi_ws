import { createElement } from 'react'
import { Navigate } from 'react-router-dom'
import Forbidden from '../../pages/Forbidden'
import { useAuth } from '../../contexts/AuthContext'
import TenantManager from '../pages/TenantManager.jsx'
import PlatformFeatureManager from '../pages/PlatformFeatureManager.jsx'
import PlatformGameTypeManager from '../pages/PlatformGameTypeManager.jsx'
import PlatformCurriculumManager from '../pages/PlatformCurriculumManager.jsx'
import PlatformStructuredTreeManager from '../pages/PlatformStructuredTreeManager.jsx'
import PlatformSettingsPage from '../pages/PlatformSettingsPage.jsx'
import PermissionDebugger from '../pages/PermissionDebugger.jsx'
import StravaOperationsPage from '../pages/StravaOperationsPage.jsx'
import StravaWebhookEventDetailPage from '../pages/StravaWebhookEventDetailPage.jsx'
import StravaSyncJobDetailPage from '../pages/StravaSyncJobDetailPage.jsx'
import PlatformSystemInfoPage from '../pages/PlatformSystemInfoPage.jsx'
import PlatformStorageOperationsPage from '../pages/PlatformStorageOperationsPage.jsx'
import PlatformPageBuilderModuleCatalog from '../pages/PlatformPageBuilderModuleCatalog.jsx'

export const platformNavGroups = [
  {
    type: 'group',
    name: 'Platform Workspace',
    code: 'platform',
    order: 0,
    items: [
      {
        type: 'item',
        name: 'Thông tin hệ thống',
        key: 'platform.system-info',
        path: '/platform/system-info',
        order: 0,
      },
      {
        type: 'item',
        name: 'Storage Operations',
        key: 'platform.storage-operations',
        path: '/platform/storage-operations',
        order: 1,
      },
      {
        type: 'item',
        name: 'Tenant Manager',
        key: 'platform.tenants',
        path: '/platform/tenants',
        order: 2,
      },
      {
        type: 'item',
        name: 'Feature Manager',
        key: 'platform.features',
        path: '/platform/features',
        order: 3,
      },
      {
        type: 'item',
        name: 'Game Type Licensing',
        key: 'platform.game-types',
        path: '/platform/game-types',
        order: 4,
      },
      {
        type: 'item',
        name: 'Curriculum Manager',
        key: 'platform.curriculums',
        path: '/platform/curriculums',
        order: 5,
      },
      {
        type: 'item',
        name: 'Structured Tree Manager',
        key: 'platform.structured-trees',
        path: '/platform/structured-trees',
        order: 6,
      },
      {
        type: 'item',
        name: 'Platform Settings',
        key: 'platform.settings',
        path: '/platform/settings',
        order: 7,
      },
      {
        type: 'item',
        name: 'Page Builder Modules',
        key: 'platform.page-builder-modules',
        path: '/platform/page-builder/modules',
        order: 8,
      },
      {
        type: 'item',
        name: 'Strava Operations',
        key: 'platform.integrations.strava',
        path: '/platform/integrations/strava',
        order: 9,
      },
      {
        type: 'item',
        name: 'Permission Debugger',
        key: 'platform.permission-debug',
        path: '/platform/permission-debug',
        order: 10,
      },
    ],
  },
]

export function PlatformAccessGuard({ children }) {
  const auth = useAuth()

  if (auth?.isChecking || auth?.status === 'checking') {
    return createElement('div', null, 'Đang xác minh phiên đăng nhập...')
  }

  if (auth?.status === 'error') {
    return createElement(
      'div',
      null,
      createElement('p', null, 'Không thể xác minh phiên đăng nhập do lỗi kết nối hoặc hệ thống.'),
      createElement('button', { type: 'button', onClick: () => auth?.retryVerification?.() }, 'Thử lại'),
    )
  }

  if (auth?.user?.isPlatformAdmin !== true) {
    return createElement(Forbidden)
  }

  return children
}

const platformRoutes = [
  {
    index: true,
    element: createElement(Navigate, { to: 'tenants', replace: true }),
  },
  {
    path: 'system-info',
    element: createElement(PlatformSystemInfoPage),
  },
  {
    path: 'storage-operations',
    element: createElement(PlatformStorageOperationsPage),
  },
  {
    path: 'tenants',
    element: createElement(TenantManager),
  },
  {
    path: 'features',
    element: createElement(PlatformFeatureManager),
  },
  {
    path: 'game-types',
    element: createElement(PlatformGameTypeManager),
  },
  {
    path: 'curriculums',
    element: createElement(PlatformCurriculumManager),
  },
  {
    path: 'structured-trees',
    element: createElement(PlatformStructuredTreeManager),
  },
  {
    path: 'settings',
    element: createElement(PlatformSettingsPage),
  },
  {
    path: 'page-builder/modules',
    element: createElement(PlatformPageBuilderModuleCatalog),
  },
  {
    path: 'integrations/strava',
    element: createElement(StravaOperationsPage),
  },
  {
    path: 'integrations/strava/webhook-events/:id',
    element: createElement(StravaWebhookEventDetailPage),
  },
  {
    path: 'integrations/strava/sync-jobs/:id',
    element: createElement(StravaSyncJobDetailPage),
  },
  {
    path: 'permission-debug',
    element: createElement(PermissionDebugger),
  },
]

export default platformRoutes
