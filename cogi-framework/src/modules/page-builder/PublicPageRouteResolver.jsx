import { useEffect, useState } from 'react'
import { CAlert, CSpinner } from '@coreui/react'
import { useParams } from 'react-router-dom'
import PublicLayout from '../../layouts/PublicLayout'
import LegacyPublicPageDetail from '../../pages/public/PublicPageDetailPage'
import { getPublicPageBySlug } from '../content-management/services/publicPageService'
import PageBuilderRuntimePage from './PageBuilderRuntime'
import { getPublicBuilderPage, normalizePage } from './pageBuilderService'
import { PUBLIC_PAGE_RESOLUTION_STATE, resolveUnifiedPublicRoute } from './publicPageResolverState'

export default function PublicPageRouteResolver() {
  const params = useParams()
  const slug = String(params?.slug || '').trim()
  const tenantCode = String(params?.tenantCode || '').trim()
  const [resolved, setResolved] = useState({
    state: PUBLIC_PAGE_RESOLUTION_STATE.LOADING,
    pageBuilderPage: null,
    legacyPublicPage: null,
    errorMessage: '',
  })

  useEffect(() => {
    let active = true
    setResolved({
      state: PUBLIC_PAGE_RESOLUTION_STATE.LOADING,
      pageBuilderPage: null,
      legacyPublicPage: null,
      errorMessage: '',
    })

    resolveUnifiedPublicRoute({
      slug,
      loadPageBuilderBySlug: async (resolvedSlug) => {
        const payload = await getPublicBuilderPage(resolvedSlug)
        return normalizePage(payload?.data || payload)
      },
      loadLegacyPublicPageBySlug: async (resolvedSlug) => getPublicPageBySlug(resolvedSlug),
    }).then((result) => {
      if (!active) return
      setResolved(result)
    })

    return () => { active = false }
  }, [slug, tenantCode])

  if (resolved.state === PUBLIC_PAGE_RESOLUTION_STATE.LOADING) {
    return (
      <PublicLayout mode='bare'>
        <div className='d-flex align-items-center justify-content-center py-5'>
          <CSpinner size='sm' />
          <span className='ms-2'>Đang tải trang...</span>
        </div>
      </PublicLayout>
    )
  }

  if (resolved.state === PUBLIC_PAGE_RESOLUTION_STATE.LEGACY_PUBLIC_PAGE_FOUND) {
    return (
      <PublicLayout>
        <LegacyPublicPageDetail preloadedPage={resolved.legacyPublicPage} disableInitialFetch />
      </PublicLayout>
    )
  }

  if (resolved.state === PUBLIC_PAGE_RESOLUTION_STATE.ERROR) {
    return (
      <PublicLayout mode='bare'>
        <CAlert color='danger'>{resolved.errorMessage || 'Không tải được trang public'}</CAlert>
      </PublicLayout>
    )
  }

  if (resolved.state === PUBLIC_PAGE_RESOLUTION_STATE.NOT_FOUND) {
    return (
      <PublicLayout mode='bare'>
        <CAlert color='secondary'>Không tìm thấy trang public.</CAlert>
      </PublicLayout>
    )
  }

  return (
    <PublicLayout mode='bare'>
      <PageBuilderRuntimePage page={resolved.pageBuilderPage} />
    </PublicLayout>
  )
}
