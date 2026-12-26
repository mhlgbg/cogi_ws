import { useMemo } from 'react'
import { buildTenantUrl } from '../../utils/tenantRouting'
import { normalizeInternalRedirect } from '../../utils/internalRedirect'
import { normalizeMediaReferenceInput, resolveMediaReferenceUrl } from './pageBuilderMediaReference'

function toText(value) {
  return value === null || value === undefined ? '' : String(value).trim()
}

function normalizeAlign(value) {
  const text = toText(value).toLowerCase()
  return ['left', 'center', 'right'].includes(text) ? text : 'center'
}

function resolveAspectRatio(config) {
  const ratio = toText(config?.aspectRatio || 'auto').toLowerCase()
  if (!ratio || ratio === 'auto' || ratio === 'original') return ''
  if (['1:1', '4:3', '16:9', '3:1', '4:1'].includes(ratio)) return ratio.replace(':', ' / ')
  if (ratio === 'custom') {
    const custom = toText(config?.customAspectRatio)
    if (/^\d+(\.\d+)?\s*:\s*\d+(\.\d+)?$/.test(custom)) {
      return custom.replace(':', ' / ')
    }
  }
  return ''
}

function resolveMedia(content) {
  const media = normalizeMediaReferenceInput(content?.media)
  if (media) return media
  const fallback = normalizeMediaReferenceInput(content?.url || '')
  return fallback
}

function resolveLink(content) {
  const raw = toText(content?.link)
  if (!raw) return ''
  if (/^https?:\/\//i.test(raw)) return raw
  return normalizeInternalRedirect(raw)
}

export default function PageBuilderImageModuleRenderer({
  content = {},
  config = {},
  tenantContext = {},
  navigate,
}) {
  const media = useMemo(() => resolveMedia(content), [content])
  const src = useMemo(() => resolveMediaReferenceUrl(media), [media])
  const align = normalizeAlign(config?.align)
  const aspectRatio = resolveAspectRatio(config)
  const objectFit = toText(config?.objectFit || config?.fit || 'contain') || 'contain'
  const objectPosition = toText(config?.objectPosition || 'center') || 'center'
  const width = toText(config?.width || '100%') || '100%'
  const maxWidth = toText(config?.maxWidth || '') || '100%'
  const borderRadius = toText(config?.borderRadius || '0px') || '0px'
  const lazy = config?.lazy !== false
  const showTitle = config?.showTitle === true
  const showCaption = config?.showCaption === true
  const link = resolveLink(content)
  const tenantCode = toText(tenantContext?.tenantCode)
  const isMainDomain = tenantContext?.isMainDomain === true
  const title = toText(content?.title)
  const caption = toText(content?.caption)
  const alt = toText(content?.alt || title || caption || '')

  if (!src) return null

  const image = (
    <img
      src={src}
      alt={alt}
      loading={lazy ? 'lazy' : 'eager'}
      style={{
        width: '100%',
        height: aspectRatio ? '100%' : 'auto',
        objectFit,
        objectPosition,
        borderRadius,
        display: 'block',
      }}
    />
  )

  function onClickImage() {
    if (!link) return
    if (/^https?:\/\//i.test(link)) {
      window.open(link, '_blank', 'noopener,noreferrer')
      return
    }
    const tenantPath = buildTenantUrl(link, { tenantCode, isMainDomain }) || link
    if (typeof navigate === 'function') navigate({ type: 'internal', path: tenantPath })
  }

  return (
    <figure className={`page-builder-image align-${align}`} style={{ width, maxWidth, margin: align === 'center' ? '0 auto' : align === 'right' ? '0 0 0 auto' : '0' }}>
      <div className='page-builder-image-frame' style={{ aspectRatio: aspectRatio || undefined }}>
        {link ? (
          <button type='button' className='page-builder-image-link-btn' onClick={onClickImage}>
            {image}
          </button>
        ) : image}
      </div>
      {showTitle && title ? <figcaption className='page-builder-image-title'>{title}</figcaption> : null}
      {showCaption && caption ? <figcaption className='page-builder-image-caption'>{caption}</figcaption> : null}
    </figure>
  )
}
