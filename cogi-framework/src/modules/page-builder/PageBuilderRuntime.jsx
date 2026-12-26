import { useEffect, useMemo, useState } from 'react'
import { CAlert, CButton, CSpinner } from '@coreui/react'
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import api from '../../api/axios'
import { useTenant } from '../../contexts/TenantContext'
import { buildProtectedFileUrl, resolveMediaUrl } from '../../utils/mediaUrl'
import { buildTenantUrl } from '../../utils/tenantRouting'
import { getTenantConfigByKey } from '../content-management/services/tenantConfigService'
import { getPublicBuilderPage, getPublicBuilderHome, normalizePage } from './pageBuilderService'
import {
  mergeInstanceSearchParams,
  normalizeModuleInstanceState,
  resolveInstanceParams as resolveInstanceParamsFromState,
} from './pageBuilderRuntimeState'
import { getPublicSharedContent } from './sharedContentService'
import { PAGE_BUILDER_MODULE_REGISTRY } from './moduleRegistry'
import LegacyPublicPageDetail from '../../pages/public/PublicPageDetailPage'
import PageBuilderMenuModuleRenderer, { normalizeMenuItems } from './PageBuilderMenuModule'
import PageBuilderImageModuleRenderer from './PageBuilderImageModule'
import PageBuilderImageSliderModuleRenderer from './PageBuilderImageSliderModule'
import {
  resolveCustomHtmlInlineContent,
  resolveCustomHtmlSharedCode,
  resolveCustomHtmlSharedContent,
  resolveCustomHtmlSource,
} from './customHtmlResolver'
import './page-builder.css'

function sanitizeHtml(value) {
  const source = String(value || '')
  if (!source || typeof DOMParser === 'undefined') return ''
  const doc = new DOMParser().parseFromString(source, 'text/html')
  doc.querySelectorAll('script,style,iframe,object,embed,link,meta,base').forEach((node) => node.remove())
  doc.querySelectorAll('*').forEach((element) => {
    Array.from(element.attributes).forEach((attribute) => {
      const name = attribute.name.toLowerCase()
      const rawValue = attribute.value.trim()
      if (name.startsWith('on') || ((name === 'href' || name === 'src') && /^javascript:/i.test(rawValue))) {
        element.removeAttribute(attribute.name)
      }
    })
  })
  return doc.body.innerHTML
}

function normalizeRelation(value) {
  if (!value) return null
  if (value.data && typeof value.data === 'object') {
    const row = value.data
    if (row.attributes && typeof row.attributes === 'object') {
      return { id: row.id, ...row.attributes }
    }
    return row
  }
  if (value.attributes && typeof value.attributes === 'object') {
    return { id: value.id, ...value.attributes }
  }
  return value
}

function normalizeMedia(value) {
  const media = normalizeRelation(value)
  if (!media || typeof media !== 'object') return null
  const providerMetadata = media.provider_metadata && typeof media.provider_metadata === 'object'
    ? media.provider_metadata
    : (media.providerMetadata && typeof media.providerMetadata === 'object' ? media.providerMetadata : null)
  const nestedProviderMetadata = media.attributes?.provider_metadata && typeof media.attributes.provider_metadata === 'object'
    ? media.attributes.provider_metadata
    : (media.attributes?.providerMetadata && typeof media.attributes.providerMetadata === 'object' ? media.attributes.providerMetadata : null)
  const fileAssetId = Number(
    media.fileAssetId
    || providerMetadata?.bridgedFromFileAssetId
    || nestedProviderMetadata?.bridgedFromFileAssetId
    || 0,
  ) || null
  const storageProvider = String(media.provider || media.attributes?.provider || '').trim().toLowerCase()
  const rawUrl = String(media.url || media.attributes?.url || '').trim()
  const resolvedUrl = buildProtectedFileUrl({
    fileAssetId,
    storageProvider,
    url: rawUrl,
  }) || resolveMediaUrl(rawUrl)
  return {
    ...media,
    fileAssetId,
    storageProvider,
    url: resolvedUrl,
    attributes: media.attributes
      ? {
        ...media.attributes,
        fileAssetId,
        storageProvider,
        url: resolvedUrl,
      }
      : media.attributes,
  }
}

function normalizeArticle(row) {
  if (!row || typeof row !== 'object') return null
  const base = row?.attributes && typeof row.attributes === 'object'
    ? { id: row.id, ...row.attributes }
    : row
  return {
    ...base,
    cover: normalizeMedia(base.cover),
    author: normalizeRelation(base.author),
    category: normalizeRelation(base.category),
    blocks: Array.isArray(base.blocks)
      ? base.blocks.map((block) => {
        if (!block || typeof block !== 'object') return null
        if (block.__component === 'shared.media') {
          return { ...block, file: normalizeMedia(block.file) }
        }
        if (block.__component === 'shared.slider') {
          const files = Array.isArray(block.files)
            ? block.files
            : (Array.isArray(block.files?.data) ? block.files.data : [])
          return { ...block, files: files.map(normalizeMedia).filter(Boolean) }
        }
        return block
      }).filter(Boolean)
      : [],
  }
}

function stripHtml(value) {
  return String(value || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
}

function getArticleCoverUrl(article, fallbackUrl = '') {
  const cover = normalizeMedia(article?.cover)
  const coverUrl = String(cover?.url || '').trim()
  if (coverUrl) return coverUrl
  return String(fallbackUrl || '').trim()
}

function formatDisplayDate(value) {
  const timestamp = Date.parse(String(value || ''))
  if (Number.isNaN(timestamp)) return ''
  return new Date(timestamp).toLocaleDateString('vi-VN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
}

function toPositiveInt(value, fallback = 1) {
  const parsed = Number(value)
  if (!Number.isInteger(parsed) || parsed <= 0) return fallback
  return parsed
}

function toNumberInRange(value, min, max, fallback) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.max(min, Math.min(max, parsed))
}

function resolveArticleDetailPath(config, article, tenantContext) {
  const slug = String(article?.slug || '').trim()
  if (!slug) return '#'
  const customPath = String(config?.detailPagePath || '').trim()
  if (customPath) {
    const next = new URLSearchParams()
    next.set('articleSlug', slug)
    if (config?.passCategoryToDetail !== false && article?.category?.slug) {
      next.set('categorySlug', String(article.category.slug))
    }
    const delimiter = customPath.includes('?') ? '&' : '?'
    const resolved = `${customPath}${delimiter}${next.toString()}`
    return buildTenantUrl(resolved, tenantContext) || resolved
  }
  const fallback = `/article/${encodeURIComponent(slug)}`
  return buildTenantUrl(fallback, tenantContext) || fallback
}

function resolveCategoryPath(config, params, tenantContext) {
  const categorySlug = String(params?.categorySlug || '').trim()
  const customPath = String(config?.readMorePagePath || '').trim()
  if (!customPath) return ''
  if (!config?.passCategoryToReadMore) {
    return buildTenantUrl(customPath, tenantContext) || customPath
  }
  if (!categorySlug) {
    return buildTenantUrl(customPath, tenantContext) || customPath
  }
  const next = new URLSearchParams()
  next.set('categorySlug', categorySlug)
  const delimiter = customPath.includes('?') ? '&' : '?'
  const resolved = `${customPath}${delimiter}${next.toString()}`
  return buildTenantUrl(resolved, tenantContext) || resolved
}

function CustomHtmlModule({ params, config }) {
  const [shared, setShared] = useState(null)
  const [sharedLoading, setSharedLoading] = useState(false)
  const [sharedError, setSharedError] = useState('')
  const source = resolveCustomHtmlSource(config, params)
  const sharedCode = resolveCustomHtmlSharedCode(config, params)
  const inlineHtml = resolveCustomHtmlInlineContent(config, params)
  useEffect(() => {
    if (source !== 'shared' || !sharedCode) {
      setShared(null)
      setSharedLoading(false)
      setSharedError('')
      return undefined
    }
    let active = true
    setSharedLoading(true)
    setSharedError('')
    getPublicSharedContent('html', sharedCode)
      .then((row) => { if (active) setShared(row) })
      .catch((requestError) => {
        if (!active) return
        setShared(null)
        setSharedError(requestError?.response?.data?.error?.message || 'Không tải được Shared HTML')
      })
      .finally(() => {
        if (active) setSharedLoading(false)
      })
    return () => { active = false }
  }, [sharedCode, source])

  if (source === 'shared') {
    if (!sharedCode) {
      return <CAlert color='warning' className='mb-0 py-2'>Module Custom HTML chưa cấu hình Shared HTML.</CAlert>
    }
    if (sharedLoading) return <CSpinner size='sm' />
    if (sharedError) return <CAlert color='danger' className='mb-0 py-2'>{sharedError}</CAlert>
    const sharedHtml = sanitizeHtml(resolveCustomHtmlSharedContent(shared))
    if (!sharedHtml) {
      return <CAlert color='warning' className='mb-0 py-2'>Shared HTML không tồn tại hoặc không có nội dung publish.</CAlert>
    }
    return <div className='page-builder-custom-html' dangerouslySetInnerHTML={{ __html: sharedHtml }} />
  }

  const html = sanitizeHtml(inlineHtml)
  if (!html) return null
  return <div className='page-builder-custom-html' dangerouslySetInnerHTML={{ __html: html }} />
}

function MenuModule({ params, config, tenantContext }) {
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(true)
  const source = String(config?.source || params?.source || 'tenant-config')
  const sharedCode = String(config?.sharedCode || params?.sharedCode || '').trim()
  const configKey = String(config?.configKey || params?.configKey || 'menuJournal').trim() || 'menuJournal'

  useEffect(() => {
    let active = true
    setLoading(true)
    if (source === 'inline') {
      const sourceItems = Array.isArray(config?.inlineItems)
        ? config.inlineItems
        : Array.isArray(params?.inlineItems)
          ? params.inlineItems
          : Array.isArray(params?.items)
          ? params.items
          : Array.isArray(config?.items)
            ? config.items
            : []
      setItems(normalizeMenuItems(sourceItems))
      setLoading(false)
      return () => { active = false }
    }

    if (source === 'shared' && sharedCode) {
      getPublicSharedContent('menu', sharedCode)
        .then((row) => {
          if (!active) return
          const sourceItems = row?.content?.items || row?.content?.menuJournal || []
          setItems(normalizeMenuItems(sourceItems))
        })
        .catch(() => { if (active) setItems([]) })
        .finally(() => { if (active) setLoading(false) })
      return () => { active = false }
    }

    getTenantConfigByKey(configKey, {
      tenantCode: tenantContext?.tenantCode || '',
    }).then((tenantConfig) => {
      if (!active) return
      const sourceItems = Array.isArray(tenantConfig?.jsonContent?.menuJournal)
        ? tenantConfig.jsonContent.menuJournal
        : Array.isArray(tenantConfig?.jsonContent?.items)
          ? tenantConfig.jsonContent.items
          : Array.isArray(tenantConfig?.jsonContent)
          ? tenantConfig.jsonContent
          : []
      setItems(normalizeMenuItems(sourceItems))
    }).catch(() => { if (active) setItems([]) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [config?.inlineItems, config?.items, configKey, params?.inlineItems, params?.items, sharedCode, source, tenantContext?.tenantCode])

  if (loading) return <CSpinner size='sm' />
  if (items.length === 0) return null
  return <PageBuilderMenuModuleRenderer menuItems={items} config={{ ...config, ...params }} tenantContext={tenantContext} />
}

function CategoryArticleListModule({ instanceId, config, params, updateParams, emitAction, navigate, tenantContext }) {
  const [rows, setRows] = useState([])
  const [meta, setMeta] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [categoryTitle, setCategoryTitle] = useState('')
  const [invalidCategory, setInvalidCategory] = useState(false)
  const [draftSearch, setDraftSearch] = useState(String(params?.q || ''))

  useEffect(() => {
    setDraftSearch(String(params?.q || ''))
  }, [params?.q])

  useEffect(() => {
    let active = true
    setLoading(true)
    setError('')
    setInvalidCategory(false)
    const page = Math.max(1, Number(params?.page || 1))
    const pageSize = Math.max(1, Number(config?.pageSize || params?.pageSize || 10))
    const q = String(params?.q || '').trim()
    const categorySlug = String(params?.categorySlug || '').trim()
    const excludedSlugs = String(config?.excludeArticleSlugs || '')
      .split(',')
      .map((item) => item.trim().toLowerCase())
      .filter(Boolean)

    Promise.resolve().then(async () => {
      if (categorySlug) {
        const categoryRes = await api.get('/categories', {
          params: {
            'filters[slug][$eq]': categorySlug,
            'fields[0]': 'name',
            'fields[1]': 'slug',
            'pagination[page]': 1,
            'pagination[pageSize]': 1,
          },
        })
        const categories = Array.isArray(categoryRes?.data?.data) ? categoryRes.data.data : []
        const firstCategory = categories[0]?.attributes && typeof categories[0]?.attributes === 'object'
          ? { id: categories[0].id, ...categories[0].attributes }
          : categories[0]
        if (!firstCategory) {
          if (!active) return
          setInvalidCategory(true)
          setRows([])
          setMeta({ pagination: { page: 1, pageCount: 1, pageSize, total: 0 } })
          setCategoryTitle('')
          return
        }
        setCategoryTitle(String(firstCategory.name || '').trim())
      } else {
        setCategoryTitle('')
      }

      const response = await api.get('/articles', {
        params: {
          status: 'published',
          'fields[0]': 'title',
          'fields[1]': 'slug',
          'fields[2]': 'description',
          'fields[3]': 'publicAt',
          'fields[4]': 'publishedAt',
          'pagination[page]': page,
          'pagination[pageSize]': pageSize,
          'populate[cover][fields][0]': 'url',
          'populate[cover][fields][1]': 'name',
          'populate[cover][fields][2]': 'provider',
          'populate[cover][fields][3]': 'fileAssetId',
          'populate[cover][fields][4]': 'provider_metadata',
          'populate[author][fields][0]': 'name',
          'populate[category][fields][0]': 'name',
          'populate[category][fields][1]': 'slug',
          ...(q ? { 'filters[$or][0][title][$containsi]': q } : {}),
          ...(categorySlug ? { 'filters[category][slug][$eq]': categorySlug } : {}),
          'sort[0]': 'publicAt:desc',
          'sort[1]': 'id:desc',
        },
      })
      if (!active) return
      const payload = response?.data
      let source = Array.isArray(payload?.data) ? payload.data.map(normalizeArticle).filter(Boolean) : []
      if (excludedSlugs.length > 0) {
        source = source.filter((item) => !excludedSlugs.includes(String(item?.slug || '').trim().toLowerCase()))
      }
      setRows(source)
      setMeta(payload?.meta || null)
    }).catch((requestError) => {
      if (!active) return
      setRows([])
      setMeta(null)
      setError(requestError?.response?.data?.error?.message || 'Không tải được bài viết')
    }).finally(() => {
      if (active) setLoading(false)
    })
    return () => { active = false }
  }, [config?.excludeArticleSlugs, config?.pageSize, params?.categorySlug, params?.page, params?.pageSize, params?.q])

  const pageCount = Number(meta?.pagination?.pageCount || 1)
  const page = Number(meta?.pagination?.page || params?.page || 1)
  const displayMode = String(config?.displayMode || params?.displayMode || 'list')
  const showSummary = (config?.showSummary ?? params?.showSummary) !== false
  const showPublishDate = (config?.showPublishDate ?? params?.showPublishDate) !== false
  const showAuthor = (config?.showAuthor ?? params?.showAuthor) === true
  const showCategory = (config?.showCategory ?? params?.showCategory) === true
  const showMeta = showPublishDate || showAuthor || showCategory
  const showCover = (config?.showCover ?? params?.showCover) !== false
  const showSearch = (config?.showSearch ?? params?.showSearch) !== false
  const showPagination = (config?.showPagination ?? params?.showPagination) !== false
  const fallbackCoverUrl = String(config?.defaultCoverUrl || '').trim()
  const itemGap = String(config?.itemGap || '12px').trim() || '12px'
  const showModuleTitle = config?.showModuleTitle === true
  const moduleTitle = config?.useCategoryTitle && categoryTitle
    ? categoryTitle
    : String(config?.moduleTitle || '').trim()
  const titleMaxLines = toPositiveInt(config?.titleMaxLines, 2)
  const summaryMaxLines = toPositiveInt(config?.summaryMaxLines, 3)
  const gridColumnsDesktop = toNumberInRange(config?.gridColumnsDesktop, 1, 6, 3)
  const gridColumnsTablet = toNumberInRange(config?.gridColumnsTablet, 1, 4, 2)
  const gridColumnsMobile = toNumberInRange(config?.gridColumnsMobile, 1, 2, 1)

  function submitSearch(event) {
    event.preventDefault()
    updateParams({ q: draftSearch.trim(), page: 1 })
  }

  function renderArticleMeta(article) {
    const parts = []
    if (showPublishDate) {
      const displayDate = formatDisplayDate(article?.publicAt || article?.publishedAt || '')
      if (displayDate) parts.push(displayDate)
    }
    if (showAuthor) {
      const authorName = String(article?.author?.name || '').trim()
      if (authorName) parts.push(authorName)
    }
    if (showCategory) {
      const categoryName = String(article?.category?.name || '').trim()
      if (categoryName) parts.push(categoryName)
    }
    if (parts.length === 0) return null
    return <div className='small text-body-secondary'>{parts.join(' • ')}</div>
  }

  function openArticle(article) {
    const actionPayload = {
      slug: article.slug,
      articleSlug: article.slug,
      documentId: article.documentId || article.id,
      categorySlug: article?.category?.slug || '',
    }
    const handled = emitAction?.('articleSelected', actionPayload) === true
    if (!handled) {
      const nextPath = resolveArticleDetailPath(config, article, tenantContext)
      if (nextPath && nextPath !== '#') navigate(nextPath)
    }
  }

  function renderArticleTitle(article) {
    return (
      <button
        type='button'
        className='btn btn-link fw-semibold text-decoration-none p-0 text-start'
        style={{
          color: String(config?.articleTitleColor || '').trim() || undefined,
          fontSize: String(config?.articleTitleSize || '').trim() || undefined,
          fontWeight: String(config?.articleTitleWeight || '').trim() || undefined,
          lineHeight: '1.45',
          display: '-webkit-box',
          WebkitLineClamp: titleMaxLines,
          WebkitBoxOrient: 'vertical',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
        }}
        onClick={() => openArticle(article)}
      >
        {article.title || article.slug || `Bài viết #${article.id || ''}`}
      </button>
    )
  }

  function renderArticleSummary(article) {
    if (!showSummary) return null
    const text = stripHtml(article?.description || '')
    if (!text) return null
    return (
      <div
        className='small text-body-secondary'
        style={{
          display: '-webkit-box',
          WebkitLineClamp: summaryMaxLines,
          WebkitBoxOrient: 'vertical',
          overflow: 'hidden',
        }}
      >
        {text}
      </div>
    )
  }

  function renderArticleCard(article, options = {}) {
    const coverUrl = getArticleCoverUrl(article, fallbackCoverUrl)
    const aspectRatio = String(config?.coverAspectRatio || '16 / 9').trim() || '16 / 9'
    const showDivider = config?.showItemDivider === true && !options.isLast
    return (
      <div
        key={article.documentId || article.id || article.slug}
        className='page-builder-article-list-item'
        style={{
          borderBottom: showDivider ? '1px solid rgba(148, 163, 184, 0.35)' : undefined,
          paddingBottom: showDivider ? '10px' : undefined,
        }}
      >
        {(displayMode === 'list' || displayMode === 'grid' || displayMode === 'featured') && showCover && coverUrl ? (
          <div
            className='mb-2'
            style={{
              width: displayMode === 'list' ? String(config?.thumbnailWidth || '180px') : '100%',
              maxWidth: '100%',
              aspectRatio,
              borderRadius: String(config?.coverBorderRadius || '10px'),
              overflow: 'hidden',
              flexShrink: 0,
            }}
          >
            <img
              src={coverUrl}
              alt={article.title || 'Article cover'}
              onError={(event) => {
                if (fallbackCoverUrl && event.currentTarget.src !== fallbackCoverUrl) {
                  event.currentTarget.src = fallbackCoverUrl
                } else {
                  event.currentTarget.style.display = 'none'
                }
              }}
              style={{
                width: '100%',
                height: '100%',
                objectFit: String(config?.coverObjectFit || 'cover'),
                objectPosition: String(config?.coverObjectPosition || 'center'),
                display: 'block',
              }}
            />
          </div>
        ) : null}
        <div className='d-flex flex-column gap-1'>
          {renderArticleTitle(article)}
          {showMeta ? renderArticleMeta(article) : null}
          {renderArticleSummary(article)}
        </div>
      </div>
    )
  }

  return (
    <div className='page-builder-category-list' data-instance={instanceId}>
      {showModuleTitle && moduleTitle ? (
        <div
          className='mb-3'
          style={{
            color: String(config?.moduleTitleColor || '').trim() || undefined,
            background: String(config?.moduleTitleBackground || '').trim() || undefined,
            fontSize: String(config?.moduleTitleSize || '').trim() || undefined,
            fontWeight: String(config?.moduleTitleWeight || '').trim() || undefined,
            textAlign: String(config?.moduleTitleAlign || '').trim() || undefined,
            padding: String(config?.moduleTitlePadding || '').trim() || undefined,
            borderBottom: String(config?.moduleTitleDivider || '').trim() || undefined,
          }}
        >
          {moduleTitle}
        </div>
      ) : null}
      {showSearch ? (
        <form onSubmit={submitSearch} className='page-builder-search mb-3'>
          <input
            value={draftSearch}
            onChange={(event) => setDraftSearch(event.target.value)}
            placeholder='Tìm bài viết'
          />
          <CButton type='submit' size='sm' color='primary'>Tìm</CButton>
        </form>
      ) : null}
      {error ? <CAlert color='danger'>{error}</CAlert> : null}
      {invalidCategory ? (
        <CAlert color='warning' className='mb-3'>
          Danh mục "{String(params?.categorySlug || '').trim()}" không tồn tại hoặc không công khai.
        </CAlert>
      ) : null}
      {loading ? <CSpinner size='sm' /> : (
        <div
          className={displayMode === 'grid' ? 'page-builder-article-grid' : 'd-flex flex-column'}
          style={{
            gap: itemGap,
            ...(displayMode === 'grid'
              ? {
                  '--pb-article-grid-columns-desktop': String(gridColumnsDesktop),
                  '--pb-article-grid-columns-tablet': String(gridColumnsTablet),
                  '--pb-article-grid-columns-mobile': String(gridColumnsMobile),
                  '--pb-article-grid-gap': String(config?.gridGap || itemGap).trim() || itemGap,
                }
              : {}),
          }}
        >
          {rows.map((article, index) => {
            if (displayMode === 'text-list') {
              return (
                <div key={article.documentId || article.id || article.slug}>
                  {renderArticleTitle(article)}
                  {showPublishDate ? renderArticleMeta(article) : null}
                </div>
              )
            }

            if (displayMode === 'featured' && index > 0) {
              return (
                <div key={article.documentId || article.id || article.slug} className='d-flex flex-column gap-1'>
                  {renderArticleTitle(article)}
                  {config?.showPublishDate !== false ? renderArticleMeta(article) : null}
                </div>
              )
            }

            if (displayMode === 'list') {
              return (
                <div key={article.documentId || article.id || article.slug} className='d-flex gap-3 align-items-start'>
                  {renderArticleCard(article, { isLast: index === rows.length - 1 })}
                </div>
              )
            }

            return renderArticleCard(article, { isLast: index === rows.length - 1 })
          })}
          {rows.length === 0 ? <div className='text-body-secondary'>Không có bài viết.</div> : null}
        </div>
      )}
      {showPagination ? (
        <div className='d-flex justify-content-end gap-2 mt-3'>
          <CButton size='sm' color='secondary' variant='outline' disabled={loading || page <= 1} onClick={() => updateParams({ page: page - 1 })}>Trước</CButton>
          <span className='px-2 py-1'>{page}/{pageCount}</span>
          <CButton size='sm' color='secondary' variant='outline' disabled={loading || page >= pageCount} onClick={() => updateParams({ page: page + 1 })}>Sau</CButton>
        </div>
      ) : null}
      {config?.showReadMoreButton === true ? (
        <div className='mt-3 d-flex'>
          <CButton
            color='primary'
            variant='outline'
            size='sm'
            onClick={() => {
              const nextPath = resolveCategoryPath(config, params, tenantContext)
              if (nextPath) navigate(nextPath)
            }}
            disabled={!String(config?.readMorePagePath || '').trim()}
          >
            {String(config?.readMoreLabel || 'Xem thêm').trim() || 'Xem thêm'}
          </CButton>
        </div>
      ) : null}
    </div>
  )
}

function ArticleDetailModule({ config, params }) {
  const [article, setArticle] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    const slug = String(params?.articleSlug || '').trim()
    if (!slug) {
      setArticle(null)
      setError('Module Article Detail chưa cấu hình articleSlug.')
      return undefined
    }
    let active = true
    setLoading(true)
    api.get('/articles', {
      params: {
        populate: '*',
        status: 'published',
        'filters[slug][$eq]': slug,
        'pagination[page]': 1,
        'pagination[pageSize]': 1,
      },
    }).then((response) => {
      if (!active) return
      const row = Array.isArray(response?.data?.data) ? normalizeArticle(response.data.data[0]) : null
      setArticle(row)
    }).catch((requestError) => {
      if (!active) return
      setError(requestError?.response?.data?.error?.message || 'Không tải được bài viết')
    }).finally(() => {
      if (active) setLoading(false)
    })
    return () => { active = false }
  }, [params?.articleSlug])
  if (loading) return <CSpinner size='sm' />
  if (error) return <CAlert color='danger'>{error}</CAlert>
  if (!article) return null
  const blocks = Array.isArray(article.blocks) ? article.blocks : []
  const contentOnly = config?.showContent !== false
  const showTitle = config?.showTitle !== false
  const showSummary = config?.showSummary === true
  const showCover = config?.showCover === true
  const showCategory = config?.showCategory === true
  const showAuthor = config?.showAuthor === true
  const showPublishedAt = config?.showPublishedAt !== false
  const showUpdatedAt = config?.showUpdatedAt === true
  const coverUrl = getArticleCoverUrl(article)

  function renderBlock(block, index) {
  if (block.__component === 'shared.rich-text') {
    const safeHtml = sanitizeHtml(block.body)
    if (!safeHtml) return null
    return (
      <div
        key={`${block.__component}-${index}`}
        className='page-builder-article-detail-richtext'
        dangerouslySetInnerHTML={{ __html: safeHtml }}
      />
    )
  }
  if (block.__component === 'shared.quote') {
    return (
      <blockquote key={`${block.__component}-${index}`} className='border-start border-4 ps-3 m-0'>
        {block.title ? <div className='fw-semibold mb-2'>{block.title}</div> : null}
        <p className='mb-0'>{block.body || ''}</p>
      </blockquote>
    )
  }
  if (block.__component === 'shared.media') {
    const mediaUrl = String(block?.file?.url || '').trim()
    if (!mediaUrl) return null
    return (
      <figure key={`${block.__component}-${index}`} className='m-0'>
        <img src={mediaUrl} alt={article.title || 'Article media'} style={{ maxWidth: '100%', borderRadius: 12 }} />
      </figure>
    )
  }
  if (block.__component === 'shared.slider') {
    const files = Array.isArray(block.files) ? block.files : []
    if (files.length === 0) return null
    return (
      <div key={`${block.__component}-${index}`} className='d-flex flex-column gap-3'>
        {files.map((file, fileIndex) => {
          const mediaUrl = String(file?.url || '').trim()
          if (!mediaUrl) return null
          return (
            <img
              key={`${block.__component}-${index}-${fileIndex}`}
              src={mediaUrl}
              alt={article.title || `Slide ${fileIndex + 1}`}
              style={{ maxWidth: '100%', borderRadius: 12 }}
            />
          )
        })}
      </div>
    )
  }
  return null
  }

  return (
    <article className='page-builder-article-detail'>
    {showTitle ? (
      <h1
        style={{
          fontSize: String(config?.titleFontSize || '').trim() || undefined,
          fontWeight: String(config?.titleFontWeight || '').trim() || undefined,
          color: String(config?.titleColor || '').trim() || undefined,
          textAlign: String(config?.titleAlign || '').trim() || undefined,
        }}
      >
        {article.title || params?.articleSlug}
      </h1>
    ) : null}

    {(showPublishedAt || showUpdatedAt || showAuthor || showCategory) ? (
      <div
        className='small text-body-secondary mb-3'
        style={{ textAlign: String(config?.metadataAlign || '').trim() || undefined }}
      >
        {[
          showPublishedAt ? `Ngày đăng: ${formatDisplayDate(article.publicAt || article.publishedAt || '')}` : '',
          showUpdatedAt ? `Cập nhật: ${formatDisplayDate(article.updatedAt || '')}` : '',
          showAuthor ? `Tác giả: ${String(article?.author?.name || '').trim()}` : '',
          showCategory ? `Chuyên mục: ${String(article?.category?.name || '').trim()}` : '',
        ].filter(Boolean).join(' • ')}
      </div>
    ) : null}

    {showCover && coverUrl ? (
      <div className='mb-3'>
        <img
          src={coverUrl}
          alt={article.title || 'Article cover'}
          onError={(event) => { event.currentTarget.style.display = 'none' }}
          style={{ maxWidth: '100%', borderRadius: 12 }}
        />
      </div>
    ) : null}
    {showSummary && article.description ? <p className='lead'>{stripHtml(article.description)}</p> : null}

    {contentOnly ? (
      blocks.length > 0
        ? <div className='d-flex flex-column' style={{ gap: String(config?.blockGap || '16px').trim() || '16px' }}>{blocks.map(renderBlock)}</div>
        : <div className='text-body-secondary'>Bài viết chưa có nội dung.</div>
    ) : null}
    </article>
  )
}

function ResourceListModule({ params, emitAction, navigate, tenantContext }) {
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(false)
  useEffect(() => {
    let active = true
    setLoading(true)
    api.get('/public/resources', {
      params: {
        page: params?.page || 1,
        pageSize: params?.pageSize || 10,
        categorySlug: params?.categorySlug || undefined,
        q: params?.q || undefined,
      },
    }).then((response) => {
      if (active) setItems(Array.isArray(response?.data?.data) ? response.data.data : [])
    }).catch(() => {
      if (active) setItems([])
    }).finally(() => {
      if (active) setLoading(false)
    })
    return () => { active = false }
  }, [params?.categorySlug, params?.page, params?.pageSize, params?.q])
  if (loading) return <CSpinner size='sm' />
  return (
    <div className='page-builder-resource-list'>
      {items.map((resource) => (
        <div key={resource.id || resource.slug} className='mb-2'>
          <button
            type='button'
            className='btn btn-link p-0 fw-semibold'
            onClick={() => {
              const payload = {
                slug: resource.slug,
                resourceSlug: resource.slug,
                id: resource.id,
              }
              const handled = emitAction?.('resourceSelected', payload) === true
              if (!handled) {
                const fallbackPath = buildTenantUrl(`/tai-nguyen/all/${encodeURIComponent(String(resource.slug || '').trim())}`, tenantContext)
                  || `/tai-nguyen/all/${encodeURIComponent(String(resource.slug || '').trim())}`
                navigate(fallbackPath)
              }
            }}
          >
            {resource.title}
          </button>
        </div>
      ))}
      {items.length === 0 ? <div className='text-body-secondary'>Không có tài nguyên.</div> : null}
    </div>
  )
}

function ImageModule({ config, params, navigate, tenantContext }) {
  const [shared, setShared] = useState(null)
  const source = String(params?.source || config?.source || 'inline').toLowerCase()
  const sharedCode = String(params?.sharedCode || config?.sharedCode || '').trim()
  useEffect(() => {
    if (source !== 'shared' || !sharedCode) {
      setShared(null)
      return undefined
    }
    let active = true
    getPublicSharedContent('image', sharedCode)
      .then((row) => { if (active) setShared(row) })
      .catch(() => { if (active) setShared(null) })
    return () => { active = false }
  }, [sharedCode, source])

  const sharedContent = shared?.content && typeof shared.content === 'object' ? shared.content : null
  const inlineContent = {
    media: config?.media || null,
    url: params?.fileAssetUrl || config?.url || '',
    title: config?.title || '',
    alt: config?.alt || params?.alt || '',
    caption: config?.caption || '',
    link: config?.link || '',
    openInNewTab: config?.openInNewTab === true,
  }
  const content = source === 'shared' ? (sharedContent || {}) : inlineContent
  return (
    <PageBuilderImageModuleRenderer
      content={content}
      config={config}
      tenantContext={tenantContext}
      navigate={navigate}
    />
  )
}

function ImageSliderModule({ config, params, navigate, tenantContext }) {
  const [shared, setShared] = useState(null)
  const source = String(params?.source || config?.source || 'inline').toLowerCase()
  const sharedCode = String(params?.sharedCode || config?.sharedCode || '').trim()
  useEffect(() => {
    if (source !== 'shared' || !sharedCode) {
      setShared(null)
      return undefined
    }
    let active = true
    getPublicSharedContent('image-slider', sharedCode)
      .then((row) => { if (active) setShared(row) })
      .catch(() => { if (active) setShared(null) })
    return () => { active = false }
  }, [sharedCode, source])

  const sharedContent = shared?.content && typeof shared.content === 'object' ? shared.content : {}
  const providedItems = source === 'shared'
    ? (Array.isArray(sharedContent.items) ? sharedContent.items : [])
    : (Array.isArray(config?.items) ? config.items : (Array.isArray(params?.items) ? params.items : []))
  const sliderConfig = source === 'shared'
    ? { ...config, ...sharedContent }
    : config
  return (
    <PageBuilderImageSliderModuleRenderer
      items={providedItems}
      config={sliderConfig}
      navigate={navigate}
      tenantContext={tenantContext}
    />
  )
}

const moduleRegistry = {
  'custom-html': {
    name: 'Custom HTML',
    description: 'Hiển thị HTML tùy chỉnh hoặc Shared HTML đã publish.',
    icon: 'cilCode',
    group: 'static',
    version: '1.0.0',
    contractVersion: 1,
    schemaVersion: 1,
    configSchema: {
      source: { type: 'enum', enum: ['inline', 'shared'], default: 'inline' },
      html: { type: 'html', default: '' },
      sharedCode: { type: 'slug', requiredIf: { source: 'shared' } },
    },
    parameterSchema: {},
    Component: CustomHtmlModule,
    Renderer: CustomHtmlModule,
    defaults: { html: '', source: 'inline', sharedCode: '' },
  },
  menu: {
    name: 'Menu',
    description: 'Menu đa cấp từ config hoặc Shared Content.',
    icon: 'cilMenu',
    group: 'static',
    version: '1.0.0',
    contractVersion: 1,
    schemaVersion: 1,
    configSchema: {
      source: { type: 'enum', enum: ['inline', 'tenant-config', 'shared'], default: 'inline' },
      configKey: { type: 'string', default: 'menuJournal' },
      sharedCode: { type: 'slug', requiredIf: { source: 'shared' } },
      inlineItems: { type: 'json', default: [] },
      layout: { type: 'enum', enum: ['horizontal', 'vertical'], default: 'horizontal' },
      align: { type: 'enum', enum: ['left', 'center', 'right'], default: 'left' },
      maxWidth: { type: 'string', default: '1280px' },
      sticky: { type: 'boolean', default: false },
      showHomeIcon: { type: 'boolean', default: false },
      showAccount: { type: 'boolean', default: false },
      backgroundColor: { type: 'color', default: '#16458b' },
      textColor: { type: 'color', default: '#ffffff' },
      hoverBackgroundColor: { type: 'color', default: '#2563eb' },
      hoverTextColor: { type: 'color', default: '#ffffff' },
      submenuBackgroundColor: { type: 'color', default: '#ffffff' },
      submenuTextColor: { type: 'color', default: '#16458b' },
      itemHeight: { type: 'string', default: '48px' },
      itemSpacing: { type: 'string', default: '16px' },
      fontSize: { type: 'string', default: '14px' },
      fontWeight: { type: 'string', default: '600' },
    },
    parameterSchema: {},
    Component: MenuModule,
    Renderer: MenuModule,
    defaults: {
      source: 'inline',
      configKey: 'menuJournal',
      sharedCode: '',
      inlineItems: [],
      layout: 'horizontal',
      align: 'left',
      maxWidth: '1280px',
      sticky: false,
      showHomeIcon: false,
      showAccount: false,
      backgroundColor: '#16458b',
      textColor: '#ffffff',
      hoverBackgroundColor: '#2563eb',
      hoverTextColor: '#ffffff',
      submenuBackgroundColor: '#ffffff',
      submenuTextColor: '#16458b',
      itemHeight: '48px',
      itemSpacing: '16px',
      fontSize: '14px',
      fontWeight: '600',
    },
  },
  'category-article-list': {
    name: 'Article List',
    description: 'Danh sách bài viết với nhiều chế độ hiển thị và điều hướng cấu hình.',
    icon: 'cilList',
    group: 'dynamic',
    version: '1.0.0',
    contractVersion: 1,
    schemaVersion: 1,
    configSchema: {
      displayMode: { type: 'enum', enum: ['featured', 'list', 'text-list', 'grid'], default: 'list' },
      pageSize: { type: 'integer', default: 10, min: 1, max: 100 },
      showSearch: { type: 'boolean', default: true },
      showPagination: { type: 'boolean', default: true },
      showModuleTitle: { type: 'boolean', default: false },
      moduleTitle: { type: 'string', default: '' },
      useCategoryTitle: { type: 'boolean', default: false },
      showCover: { type: 'boolean', default: true },
      showSummary: { type: 'boolean', default: true },
      showPublishDate: { type: 'boolean', default: true },
      showAuthor: { type: 'boolean', default: false },
      showCategory: { type: 'boolean', default: false },
      showItemDivider: { type: 'boolean', default: false },
      titleMaxLines: { type: 'integer', default: 2, min: 1, max: 6 },
      summaryMaxLines: { type: 'integer', default: 3, min: 1, max: 10 },
      excludeArticleSlugs: { type: 'string', default: '' },
      detailPagePath: { type: 'string', default: '' },
      passCategoryToDetail: { type: 'boolean', default: true },
      showReadMoreButton: { type: 'boolean', default: false },
      readMoreLabel: { type: 'string', default: 'Xem thêm' },
      readMorePagePath: { type: 'string', default: '' },
      passCategoryToReadMore: { type: 'boolean', default: true },
    },
    parameterSchema: {
      categorySlug: { type: 'slug', allowedSources: ['fixed', 'route', 'pageQuery', 'instanceQuery'], writable: true },
      q: { type: 'string', default: '', maxLength: 200, allowedSources: ['instanceQuery'], writable: true },
      page: { type: 'integer', default: 1, min: 1, allowedSources: ['instanceQuery'], writable: true },
      pageSize: { type: 'integer', default: 10, allowedSources: ['fixed'], writable: false },
    },
    outputs: ['articleSelected'],
    Component: CategoryArticleListModule,
    Renderer: CategoryArticleListModule,
    defaults: {
      categorySlug: '',
      q: '',
      page: 1,
      pageSize: 10,
      displayMode: 'list',
      showSearch: true,
      showPagination: true,
      showModuleTitle: false,
      moduleTitle: '',
      useCategoryTitle: false,
      showCover: true,
      showSummary: true,
      showPublishDate: true,
      showAuthor: false,
      showCategory: false,
      showItemDivider: false,
      titleMaxLines: 2,
      summaryMaxLines: 3,
      excludeArticleSlugs: '',
      detailPagePath: '',
      passCategoryToDetail: true,
      showReadMoreButton: false,
      readMoreLabel: 'Xem thêm',
      readMorePagePath: '',
      passCategoryToReadMore: true,
    },
  },
  'article-detail': {
    name: 'Article Detail',
    description: 'Hiển thị chi tiết bài viết từ API Article.',
    icon: 'cilNotes',
    group: 'dynamic',
    version: '1.0.0',
    contractVersion: 1,
    schemaVersion: 1,
    configSchema: {
      showTitle: { type: 'boolean', default: true },
      showPublishedAt: { type: 'boolean', default: true },
      showUpdatedAt: { type: 'boolean', default: false },
      showAuthor: { type: 'boolean', default: false },
      showCategory: { type: 'boolean', default: false },
      showSummary: { type: 'boolean', default: false },
      showCover: { type: 'boolean', default: false },
      showContent: { type: 'boolean', default: true },
      blockGap: { type: 'string', default: '16px' },
      titleFontSize: { type: 'string', default: '' },
      titleColor: { type: 'color', default: '' },
      titleFontWeight: { type: 'string', default: '' },
      titleAlign: { type: 'enum', enum: ['left', 'center', 'right'], default: 'left' },
      metadataAlign: { type: 'enum', enum: ['left', 'center', 'right'], default: 'left' },
    },
    parameterSchema: {
      articleSlug: { type: 'slug', required: true, allowedSources: ['fixed', 'route', 'pageQuery', 'instanceQuery'], writable: true },
    },
    Component: ArticleDetailModule,
    Renderer: ArticleDetailModule,
    defaults: {
      articleSlug: '',
      showTitle: true,
      showPublishedAt: true,
      showUpdatedAt: false,
      showAuthor: false,
      showCategory: false,
      showSummary: false,
      showCover: false,
      showContent: true,
      blockGap: '16px',
      titleFontSize: '',
      titleColor: '',
      titleFontWeight: '',
      titleAlign: 'left',
      metadataAlign: 'left',
    },
  },
  'resource-list': {
    name: 'Resource List',
    description: 'Danh sách tài nguyên công khai.',
    icon: 'cilFolder',
    group: 'dynamic',
    version: '1.0.0',
    contractVersion: 1,
    schemaVersion: 1,
    configSchema: { pageSize: { type: 'integer', default: 10, min: 1, max: 100 } },
    parameterSchema: {
      resourceCategorySlug: { type: 'slug', allowedSources: ['fixed', 'route', 'pageQuery', 'instanceQuery'], writable: true },
      q: { type: 'string', default: '', maxLength: 200, allowedSources: ['instanceQuery'], writable: true },
      page: { type: 'integer', default: 1, min: 1, allowedSources: ['instanceQuery'], writable: true },
    },
    outputs: ['resourceSelected'],
    Component: ResourceListModule,
    Renderer: ResourceListModule,
    defaults: { categorySlug: '', q: '', page: 1, pageSize: 10 },
  },
  image: {
    name: 'Image',
    description: 'Hiển thị một FileAsset hoặc URL ảnh hợp lệ.',
    icon: 'cilImage',
    group: 'static',
    version: '1.0.0',
    contractVersion: 1,
    schemaVersion: 1,
    configSchema: {
      source: { type: 'enum', enum: ['inline', 'shared'], default: 'inline' },
      sharedCode: { type: 'slug', requiredIf: { source: 'shared' } },
      media: { type: 'json', default: null },
      url: { type: 'url', default: '' },
      title: { type: 'string', default: '' },
      alt: { type: 'string', default: '' },
      caption: { type: 'string', default: '' },
      objectFit: { type: 'enum', enum: ['cover', 'contain', 'fill', 'none'], default: 'contain' },
      objectPosition: { type: 'enum', enum: ['center', 'top', 'bottom', 'left', 'right'], default: 'center' },
      align: { type: 'enum', enum: ['left', 'center', 'right'], default: 'center' },
      width: { type: 'string', default: '100%' },
      maxWidth: { type: 'string', default: '' },
      aspectRatio: { type: 'enum', enum: ['auto', '1:1', '4:3', '16:9', '3:1', '4:1', 'custom'], default: 'auto' },
      customAspectRatio: { type: 'string', default: '' },
      borderRadius: { type: 'string', default: '0px' },
      showTitle: { type: 'boolean', default: false },
      showCaption: { type: 'boolean', default: false },
      link: { type: 'url', default: '' },
      openInNewTab: { type: 'boolean', default: false },
      lazy: { type: 'boolean', default: true },
    },
    parameterSchema: {
      fileAssetUrl: { type: 'url', allowedSources: ['fixed'], writable: false },
    },
    Component: ImageModule,
    Renderer: ImageModule,
    defaults: {
      source: 'inline',
      sharedCode: '',
      media: null,
      fileAssetUrl: '',
      url: '',
      title: '',
      alt: '',
      caption: '',
      objectFit: 'contain',
      objectPosition: 'center',
      align: 'center',
      width: '100%',
      maxWidth: '',
      aspectRatio: 'auto',
      customAspectRatio: '',
      borderRadius: '0px',
      showTitle: false,
      showCaption: false,
      link: '',
      openInNewTab: false,
      lazy: true,
    },
  },
  'image-slider': {
    name: 'Image Slider',
    description: 'Slider ảnh tái sử dụng slider hiện có.',
    icon: 'cilCarousel',
    group: 'static',
    version: '1.0.0',
    contractVersion: 1,
    schemaVersion: 1,
    configSchema: {
      source: { type: 'enum', enum: ['inline', 'shared'], default: 'inline' },
      sharedCode: { type: 'slug', requiredIf: { source: 'shared' } },
      items: { type: 'json', default: [] },
      width: { type: 'string', default: '100%' },
      maxWidth: { type: 'string', default: '' },
      align: { type: 'enum', enum: ['left', 'center', 'right'], default: 'center' },
      aspectRatio: { type: 'enum', enum: ['auto', '1:1', '4:3', '16:9', '3:1', '4:1', 'custom'], default: '3:1' },
      customAspectRatio: { type: 'string', default: '' },
      objectFit: { type: 'enum', enum: ['cover', 'contain', 'fill', 'none'], default: 'cover' },
      objectPosition: { type: 'enum', enum: ['center', 'top', 'bottom', 'left', 'right'], default: 'center' },
      borderRadius: { type: 'string', default: '0px' },
      autoplay: { type: 'boolean', default: true },
      pauseOnHover: { type: 'boolean', default: true },
      pauseOnFocus: { type: 'boolean', default: true },
      showArrows: { type: 'boolean', default: true },
      showDots: { type: 'boolean', default: true },
      showTitle: { type: 'boolean', default: false },
      showCaption: { type: 'boolean', default: false },
      transition: { type: 'enum', enum: ['slide', 'fade'], default: 'slide' },
      overlayOpacity: { type: 'integer', default: 0, min: 0, max: 100 },
      titleColor: { type: 'color', default: '#ffffff' },
      arrowColor: { type: 'color', default: '#ffffff' },
      dotColor: { type: 'color', default: '#ffffff' },
      showPlayPauseButton: { type: 'boolean', default: true },
      playPauseButtonSize: { type: 'integer', default: 24, min: 16, max: 48 },
      playPauseButtonOffset: { type: 'integer', default: 12, min: 0, max: 48 },
      playPausePlayingBgColor: { type: 'color', default: '#dc2626' },
      playPausePausedBgColor: { type: 'color', default: '#64748b' },
      playPauseIconColor: { type: 'color', default: '#ffffff' },
      loop: { type: 'boolean', default: true },
      interval: { type: 'integer', default: 4000, min: 1000, max: 30000 },
    },
    parameterSchema: {},
    Component: ImageSliderModule,
    Renderer: ImageSliderModule,
    defaults: {
      source: 'inline',
      sharedCode: '',
      items: [],
      width: '100%',
      maxWidth: '',
      align: 'center',
      aspectRatio: '3:1',
      customAspectRatio: '',
      objectFit: 'cover',
      objectPosition: 'center',
      borderRadius: '0px',
      autoplay: true,
      pauseOnHover: true,
      pauseOnFocus: true,
      showArrows: true,
      showDots: true,
      showTitle: false,
      showCaption: false,
      transition: 'slide',
      overlayOpacity: 0,
      titleColor: '#ffffff',
      arrowColor: '#ffffff',
      dotColor: '#ffffff',
      showPlayPauseButton: true,
      playPauseButtonSize: 24,
      playPauseButtonOffset: 12,
      playPausePlayingBgColor: '#dc2626',
      playPausePausedBgColor: '#64748b',
      playPauseIconColor: '#ffffff',
      loop: true,
      interval: 4000,
    },
  },
}

function resolveInstanceParams(instance, routeParams, searchParams) {
  const type = moduleRegistry[instance.moduleType]
  if (!type) return { ...instance.params }
  const normalizedState = normalizeModuleInstanceState(type, instance)
  return resolveInstanceParamsFromState(
    normalizedState.params,
    normalizedState.params,
    normalizedState.bindings,
    instance.instanceId,
    routeParams,
    searchParams,
  )
}

function resolveModuleConfig(instance) {
  const type = moduleRegistry[instance.moduleType]
  if (!type) return instance.moduleConfig && typeof instance.moduleConfig === 'object' ? instance.moduleConfig : {}
  return normalizeModuleInstanceState(type, instance).moduleConfig
}

function styleToCss(style = {}, responsive = {}) {
  const output = {}
  const shadowPreset = String(style.shadowPreset || '').trim().toLowerCase()
  const shadowByPreset = {
    small: '0 1px 3px rgba(15, 23, 42, 0.12)',
    medium: '0 4px 12px rgba(15, 23, 42, 0.16)',
    large: '0 8px 24px rgba(15, 23, 42, 0.22)',
  }
  const map = {
    backgroundColor: 'backgroundColor',
    textColor: 'color',
    borderColor: 'borderColor',
    borderWidth: 'borderWidth',
    borderStyle: 'borderStyle',
    borderRadius: 'borderRadius',
    margin: 'margin',
    padding: 'padding',
    gap: 'gap',
    minHeight: 'minHeight',
    maxHeight: 'maxHeight',
    overflow: 'overflow',
  }
  for (const [key, cssKey] of Object.entries(map)) {
    if (style[key] !== undefined && style[key] !== null && String(style[key]).trim() !== '') {
      output[cssKey] = String(style[key])
    }
  }
  if (!output.boxShadow && shadowPreset && shadowByPreset[shadowPreset]) {
    output.boxShadow = shadowByPreset[shadowPreset]
  }
  const contentAlign = String(style.contentAlign || '').trim().toLowerCase()
  if (contentAlign === 'center') output.justifySelf = 'center'
  if (contentAlign === 'right') output.justifySelf = 'end'
  if (contentAlign === 'left') output.justifySelf = 'start'
  const contentVerticalAlign = String(style.contentVerticalAlign || '').trim().toLowerCase()
  if (contentVerticalAlign === 'top') output.alignSelf = 'start'
  if (contentVerticalAlign === 'center') output.alignSelf = 'center'
  if (contentVerticalAlign === 'bottom') output.alignSelf = 'end'
  if (style.backgroundImage) {
    output.backgroundImage = `url("${String(style.backgroundImage).replace(/"/g, '')}")`
  }
  if (responsive.desktopColumns) output['--desktop-columns'] = String(responsive.desktopColumns)
  if (responsive.tabletColumns) output['--tablet-columns'] = String(responsive.tabletColumns)
  if (responsive.mobileColumns) output['--mobile-columns'] = String(responsive.mobileColumns)
  return output
}

function resolvePageLayoutDefaults(layout) {
  const pageStyle = layout?.pageStyle && typeof layout.pageStyle === 'object' ? layout.pageStyle : {}
  const widthMode = String(pageStyle.defaultContentWidthMode || 'custom').trim()
  const contentMaxWidth = widthMode === 'full'
    ? '100%'
    : String(widthMode === 'custom' ? (pageStyle.defaultContentMaxWidth || '1280px') : widthMode).trim() || '1280px'
  return {
    backgroundColor: String(pageStyle.backgroundColor || '').trim(),
    contentMaxWidth,
    contentAlign: String(pageStyle.defaultContentAlign || 'center').trim().toLowerCase(),
    defaultRowGap: String(pageStyle.defaultRowGap || '0px').trim() || '0px',
    defaultHorizontalGutter: String(pageStyle.defaultHorizontalGutter || '16px').trim() || '16px',
    mobileHorizontalGutter: String(pageStyle.mobileHorizontalGutter || '12px').trim() || '12px',
  }
}

function resolveRowLayout(row, pageDefaults) {
  const responsive = row?.responsive && typeof row.responsive === 'object' ? row.responsive : {}
  const widthMode = String(responsive.widthMode || 'full').trim()
  const contentWidthMode = String(responsive.contentWidthMode || 'inherit-page').trim()
  const contentAlign = String(responsive.contentAlign || 'inherit-page').trim()
  const gutterMode = String(responsive.gutterMode || 'inherit-page').trim()
  const maxWidth = contentWidthMode === 'full'
    ? '100%'
    : contentWidthMode === 'custom'
      ? String(responsive.contentMaxWidth || pageDefaults.contentMaxWidth).trim()
      : pageDefaults.contentMaxWidth
  const justifyContent = contentAlign === 'left'
    ? 'flex-start'
    : contentAlign === 'right'
      ? 'flex-end'
      : (pageDefaults.contentAlign === 'left' ? 'flex-start' : pageDefaults.contentAlign === 'right' ? 'flex-end' : 'center')
  const horizontalGutter = gutterMode === 'custom'
    ? String(responsive.horizontalGutter || pageDefaults.defaultHorizontalGutter).trim()
    : pageDefaults.defaultHorizontalGutter
  const mobileHorizontalGutter = gutterMode === 'custom'
    ? String(responsive.mobileHorizontalGutter || pageDefaults.mobileHorizontalGutter).trim()
    : pageDefaults.mobileHorizontalGutter
  const verticalAlign = String(responsive.verticalAlign || 'top').trim().toLowerCase()
  const alignItems = verticalAlign === 'center'
    ? 'center'
    : verticalAlign === 'bottom'
      ? 'end'
      : verticalAlign === 'stretch'
        ? 'stretch'
        : 'start'
  return {
    widthMode,
    maxWidth,
    justifyContent,
    horizontalGutter,
    mobileHorizontalGutter,
    cellGap: String(responsive.cellGap || '0px').trim() || '0px',
    alignItems,
  }
}

function collectModuleCells(rows, output = []) {
  const sourceRows = Array.isArray(rows) ? rows : []
  for (const row of sourceRows) {
    const cells = Array.isArray(row?.cells) ? row.cells : []
    for (const cell of cells) {
      const cellType = String(cell?.cellType || '').toLowerCase()
      const nestedRows = Array.isArray(cell?.rows) ? cell.rows : []
      const hasNested = nestedRows.length > 0
      if (cellType === 'layout' || (!cell?.moduleType && hasNested)) {
        collectModuleCells(nestedRows, output)
      } else {
        output.push(cell)
      }
    }
  }
  return output
}

export default function PageBuilderRuntimePage({ page: pageFromResolver = null, editorMode = false }) {
  const params = useParams()
  const tenantState = useTenant()
  const slug = String(params?.slug || '').trim()
  const tenantCode = String(params?.tenantCode || tenantState?.currentTenant?.tenantCode || tenantState?.resolvedTenant?.tenantCode || '').trim()
  const isMainDomain = Boolean(tenantState?.isMainDomain)
  const location = useLocation()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const [page, setPage] = useState(() => normalizePage(pageFromResolver))
  const [loading, setLoading] = useState(() => !pageFromResolver)
  const [error, setError] = useState('')
  const [legacyFallback, setLegacyFallback] = useState(false)

  useEffect(() => {
    if (pageFromResolver) {
      setPage(normalizePage(pageFromResolver))
      setError('')
      setLegacyFallback(false)
      setLoading(false)
      return undefined
    }

    let active = true
    setLoading(true)
    setError('')
    setLegacyFallback(false)
    const request = slug
      ? getPublicBuilderPage(slug)
      : getPublicBuilderHome()
    Promise.resolve(request).then((payload) => {
      if (!active) return
      const normalized = normalizePage(payload?.data || payload)
      setPage(normalized)
    }).catch((requestError) => {
      if (!active) return
      if (requestError?.response?.status === 404) {
        setLegacyFallback(Boolean(slug))
      } else {
        setError(requestError?.response?.data?.error?.message || 'Không tải được Page Builder')
      }
    }).finally(() => {
      if (active) setLoading(false)
    })
    return () => { active = false }
  }, [pageFromResolver, slug, tenantCode])

  const searchParamsObject = useMemo(() => searchParams, [searchParams])

  function createUpdateParams(instance) {
    return (changes) => {
      const next = mergeInstanceSearchParams(searchParamsObject, instance.instanceId, changes)
      const nextSearch = next.toString()
      const nextUrl = `${location.pathname}${nextSearch ? `?${nextSearch}` : ''}`
      const currentUrl = `${location.pathname}${location.search}`
      if (nextUrl !== currentUrl) navigate(nextUrl, { replace: false })
    }
  }

  function navigateDestination(destination) {
    if (!destination || typeof destination !== 'object') return
    if (destination.type === 'external') {
      const url = String(destination.url || '')
      if (!/^https?:\/\//i.test(url)) return
      window.open(url, '_blank', 'noopener,noreferrer')
      return
    }
    if (destination.type === 'internal') {
      navigate(String(destination.path || '/'), { replace: false })
      return
    }
  }

  function createEmitAction(sourceInstance) {
    return (eventName, payload) => {
      const actions = Array.isArray(sourceInstance.actions) ? sourceInstance.actions : []
      const matching = actions.filter((action) => action?.event === eventName)
      if (matching.length === 0) return false

      let next = new URLSearchParams(searchParamsObject)
      let handled = false
      const allCells = collectModuleCells(page?.layout?.rows || [])
      for (const action of matching) {
        if (action.kind === 'NAVIGATE') {
          navigateDestination(action.destination || {})
          handled = true
          continue
        }
        if (action.kind !== 'UPDATE_PARAMS') continue
        const target = allCells.find((cell) => cell.instanceId === action.targetInstanceId)
        if (!target) continue
        const targetDefinition = moduleRegistry[target.moduleType]
        if (!targetDefinition) continue
        const targetParams = targetDefinition.parameterSchema || {}
        const mapping = action.mapping && typeof action.mapping === 'object' ? action.mapping : {}
        const patch = {}
        let conflict = false
        for (const [paramName, mappingRule] of Object.entries(mapping)) {
          const paramDefinition = targetParams[paramName]
          if (!paramDefinition || paramDefinition.writable !== true) {
            conflict = true
            break
          }
          if (Object.prototype.hasOwnProperty.call(mappingRule || {}, 'constant')) {
            patch[paramName] = mappingRule.constant
          } else if (mappingRule?.fromPayload) {
            patch[paramName] = payload?.[mappingRule.fromPayload]
          }
        }
        if (conflict) continue
        next = mergeInstanceSearchParams(next, target.instanceId, patch)
        handled = true
      }
      const nextSearch = next.toString()
      const nextUrl = `${location.pathname}${nextSearch ? `?${nextSearch}` : ''}`
      if (nextUrl !== `${location.pathname}${location.search}`) navigate(nextUrl, { replace: false })
      return handled
    }
  }

  if (loading) return <div className='d-flex align-items-center justify-content-center py-5'><CSpinner size='sm' /><span className='ms-2'>Đang tải trang...</span></div>
  if (legacyFallback) {
    return <LegacyPublicPageDetail />
  }
  if (error) return <CAlert color='danger'>{error}</CAlert>
  if (!page) return <CAlert color='secondary'>Không tìm thấy trang đã publish.</CAlert>

  const layout = page.layout || { rows: [], style: {} }
  const pageDefaults = resolvePageLayoutDefaults(layout)
  const runtimeStyle = {
    ...styleToCss(layout.style, layout.responsive),
    '--pb-row-gap': pageDefaults.defaultRowGap,
  }
  if (pageDefaults.backgroundColor) runtimeStyle.backgroundColor = pageDefaults.backgroundColor
  function renderRows(rows, path = 'root') {
    return (Array.isArray(rows) ? rows : []).map((row, rowIndex) => (
      <div
        key={row.id || `${path}-row-${rowIndex + 1}`}
        className='page-builder-row-outer'
        style={{
          ...styleToCss(row.style, row.responsive),
          ...(String(row?.responsive?.widthMode || 'full').trim() === 'contained'
            ? { maxWidth: pageDefaults.contentMaxWidth, marginLeft: 'auto', marginRight: 'auto' }
            : {}),
        }}
      >
        {(() => {
          const rowLayout = resolveRowLayout(row, pageDefaults)
          const rowInnerStyle = {
            width: '100%',
            maxWidth: rowLayout.maxWidth,
            justifyContent: rowLayout.justifyContent,
            '--pb-row-gutter': rowLayout.horizontalGutter,
            '--pb-row-gutter-mobile': rowLayout.mobileHorizontalGutter,
            '--pb-row-cell-gap': rowLayout.cellGap,
            '--pb-row-align-items': rowLayout.alignItems,
          }
          return (
            <div className='page-builder-row-inner-wrap' style={{ justifyContent: rowLayout.justifyContent }}>
              <div className='page-builder-row-inner' style={rowInnerStyle}>
                <div className='page-builder-row-grid' data-pb-row-id={String(row?.id || '')}>
                  {(Array.isArray(row.cells) ? row.cells : []).map((cell, cellIndex) => {
                    const instanceId = String(cell.instanceId || cell.id || `${path}-cell-${cellIndex + 1}`)
                    const cellType = String(cell?.cellType || '').toLowerCase()
                    const nestedRows = Array.isArray(cell?.rows) ? cell.rows : []
                    const hasNested = nestedRows.length > 0
                    const rendersNested = cellType === 'layout' || (!cell?.moduleType && hasNested)
                    const desktopSpan = Math.max(1, Math.min(12, Number(cell?.responsive?.desktopSpan || 12) || 12))
                    const tabletSpan = Math.max(1, Math.min(12, Number(cell?.responsive?.tabletSpan || desktopSpan) || desktopSpan))
                    const mobileSpan = Math.max(1, Math.min(12, Number(cell?.responsive?.mobileSpan || 12) || 12))
                    const cellStyle = {
                      ...styleToCss(cell.style, cell.responsive),
                      '--pb-cell-span-desktop': String(desktopSpan),
                      '--pb-cell-span-tablet': String(tabletSpan),
                      '--pb-cell-span-mobile': String(mobileSpan),
                    }

                    if (rendersNested) {
                      return (
                        <div
                          key={instanceId}
                          className='page-builder-cell'
                          style={cellStyle}
                          data-instance-id={instanceId}
                          data-pb-cell-id={String(cell?.id || '')}
                        >
                          {hasNested ? renderRows(nestedRows, `${path}-${rowIndex + 1}-${cellIndex + 1}`) : (
                            editorMode ? <div className='border rounded p-2 text-body-secondary small'>Nested layout trống. Chọn Cell để thêm dòng con.</div> : null
                          )}
                        </div>
                      )
                    }

                    if (!String(cell?.moduleType || '').trim()) {
                      return (
                        <div
                          key={instanceId}
                          className='page-builder-cell'
                          style={cellStyle}
                          data-instance-id={instanceId}
                          data-pb-cell-id={String(cell?.id || '')}
                        >
                          {editorMode ? <div className='border rounded p-2 text-body-secondary small'>Cell trống. Chọn Module trong panel cấu hình.</div> : null}
                        </div>
                      )
                    }

                    const registration = moduleRegistry[cell.moduleType]
                    if (!registration) {
                      return <CAlert key={instanceId} color='warning'>Module "{cell.moduleType}" chưa đăng ký.</CAlert>
                    }
                    const resolvedParams = resolveInstanceParams({ ...cell, instanceId }, params, searchParamsObject)
                    const Component = registration.Component
                    return (
                      <div
                        key={instanceId}
                        className='page-builder-cell'
                        style={cellStyle}
                        data-instance-id={instanceId}
                        data-pb-cell-id={String(cell?.id || '')}
                      >
                        <Component
                          instanceId={instanceId}
                          config={resolveModuleConfig({ ...cell, instanceId })}
                          params={resolvedParams}
                          updateParams={createUpdateParams({ ...cell, instanceId })}
                          emitAction={createEmitAction({ ...cell, instanceId })}
                          navigate={navigateDestination}
                          tenantContext={{ tenantCode, isMainDomain }}
                        />
                      </div>
                    )
                  })}
                  {editorMode && (!Array.isArray(row.cells) || row.cells.length === 0) ? (
                    <div className='page-builder-cell'>
                      <div className='border rounded p-2 text-body-secondary small'>Row chưa có cột. Thêm cột từ Structure Navigator hoặc Panel.</div>
                    </div>
                  ) : null}
                </div>
              </div>
            </div>
          )
        })()}
      </div>
    ))
  }

  return (
    <div className='page-builder-runtime' style={runtimeStyle}>
      {renderRows(layout.rows || [])}
    </div>
  )
}
