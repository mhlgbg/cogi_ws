import { useEffect, useMemo, useRef, useState } from 'react'
import { buildTenantUrl } from '../../utils/tenantRouting'
import { normalizeInternalRedirect } from '../../utils/internalRedirect'
import { normalizeMediaReferenceInput, resolveMediaReferenceUrl } from './pageBuilderMediaReference'

function toText(value) {
  return value === null || value === undefined ? '' : String(value).trim()
}

function toNumber(value, fallback) {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : fallback
}

function normalizeItems(input) {
  const source = Array.isArray(input) ? input : []
  return source.map((item, index) => {
    const media = normalizeMediaReferenceInput(item?.media || item?.imageUrl || item?.url || '')
    const src = resolveMediaReferenceUrl(media)
    return {
      id: toText(item?.id) || `slide-${index + 1}`,
      media,
      src,
      title: toText(item?.title),
      alt: toText(item?.alt || item?.title),
      caption: toText(item?.caption || item?.description),
      link: toText(item?.link),
      openInNewTab: item?.openInNewTab === true,
    }
  }).filter((item) => item.src)
}

function resolveAspectRatio(config) {
  const ratio = toText(config?.aspectRatio || '3:1').toLowerCase()
  if (ratio === 'auto' || ratio === 'original') return ''
  if (['1:1', '4:3', '16:9', '3:1', '4:1'].includes(ratio)) return ratio.replace(':', ' / ')
  if (ratio === 'custom') {
    const custom = toText(config?.customAspectRatio)
    if (/^\d+(\.\d+)?\s*:\s*\d+(\.\d+)?$/.test(custom)) {
      return custom.replace(':', ' / ')
    }
  }
  return '3 / 1'
}

function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(false)
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined
    const media = window.matchMedia('(prefers-reduced-motion: reduce)')
    setReduced(media.matches)
    const onChange = (event) => setReduced(event.matches)
    if (typeof media.addEventListener === 'function') media.addEventListener('change', onChange)
    else media.addListener(onChange)
    return () => {
      if (typeof media.removeEventListener === 'function') media.removeEventListener('change', onChange)
      else media.removeListener(onChange)
    }
  }, [])
  return reduced
}

export default function PageBuilderImageSliderModuleRenderer({
  items = [],
  config = {},
  tenantContext = {},
  navigate,
}) {
  const reducedMotion = usePrefersReducedMotion()
  const normalizedItems = useMemo(() => normalizeItems(items), [items])
  const [activeIndex, setActiveIndex] = useState(0)
  const [pausedByUser, setPausedByUser] = useState(false)
  const [hovering, setHovering] = useState(false)
  const [focusing, setFocusing] = useState(false)
  const [isTabVisible, setIsTabVisible] = useState(typeof document === 'undefined' ? true : document.visibilityState !== 'hidden')
  const [touchStartX, setTouchStartX] = useState(null)
  const wrapperRef = useRef(null)

  const total = normalizedItems.length
  const hasMultiple = total > 1
  const intervalMs = Math.max(1000, Math.min(30000, Math.floor(toNumber(config?.interval, 4000))))
  const loop = config?.loop !== false
  const autoplay = config?.autoplay !== false && !reducedMotion
  const pauseOnHover = config?.pauseOnHover !== false
  const pauseOnFocus = config?.pauseOnFocus !== false
  const showArrows = config?.showArrows !== false
  const showDots = config?.showDots !== false
  const showTitle = config?.showTitle === true
  const showCaption = config?.showCaption === true
  const transition = toText(config?.transition || 'slide').toLowerCase() === 'fade' ? 'fade' : 'slide'
  const objectFit = toText(config?.objectFit || 'cover') || 'cover'
  const objectPosition = toText(config?.objectPosition || 'center') || 'center'
  const aspectRatio = resolveAspectRatio(config)
  const borderRadius = toText(config?.borderRadius || '0px') || '0px'
  const width = toText(config?.width || '100%') || '100%'
  const maxWidth = toText(config?.maxWidth || '') || '100%'
  const align = ['left', 'center', 'right'].includes(toText(config?.align).toLowerCase()) ? toText(config?.align).toLowerCase() : 'center'
  const overlayOpacity = Math.max(0, Math.min(100, Math.floor(toNumber(config?.overlayOpacity, 0))))
  const titleColor = toText(config?.titleColor || '#ffffff') || '#ffffff'
  const arrowColor = toText(config?.arrowColor || '#ffffff') || '#ffffff'
  const dotColor = toText(config?.dotColor || '#ffffff') || '#ffffff'
  const showPlayPauseButton = config?.showPlayPauseButton !== false
  const playPauseButtonSize = Math.max(16, Math.min(48, Math.floor(toNumber(config?.playPauseButtonSize, 24))))
  const playPauseButtonOffset = Math.max(0, Math.min(48, Math.floor(toNumber(config?.playPauseButtonOffset, 12))))
  const playPausePlayingBgColor = toText(config?.playPausePlayingBgColor || '#dc2626') || '#dc2626'
  const playPausePausedBgColor = toText(config?.playPausePausedBgColor || '#64748b') || '#64748b'
  const playPauseIconColor = toText(config?.playPauseIconColor || '#ffffff') || '#ffffff'
  const showPlayPauseControl = hasMultiple && autoplay && (showPlayPauseButton || autoplay)

  useEffect(() => {
    setActiveIndex(0)
  }, [total])

  useEffect(() => {
    if (!hasMultiple || !autoplay || pausedByUser) return undefined
    if (pauseOnHover && hovering) return undefined
    if (pauseOnFocus && focusing) return undefined
    if (!isTabVisible) return undefined

    const timer = window.setInterval(() => {
      setActiveIndex((current) => {
        if (current + 1 < total) return current + 1
        return loop ? 0 : current
      })
    }, intervalMs)
    return () => window.clearInterval(timer)
  }, [autoplay, focusing, hasMultiple, hovering, intervalMs, isTabVisible, loop, pauseOnFocus, pauseOnHover, pausedByUser, total])

  useEffect(() => {
    if (typeof document === 'undefined') return undefined
    const onVisibilityChange = () => setIsTabVisible(document.visibilityState !== 'hidden')
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => document.removeEventListener('visibilitychange', onVisibilityChange)
  }, [])

  const active = normalizedItems[activeIndex] || null
  if (!active) return null

  function toSlide(nextIndex) {
    if (!hasMultiple) return
    if (nextIndex < 0) {
      setActiveIndex(loop ? total - 1 : 0)
      return
    }
    if (nextIndex >= total) {
      setActiveIndex(loop ? 0 : total - 1)
      return
    }
    setActiveIndex(nextIndex)
  }

  function openSlideLink(item) {
    const raw = toText(item?.link)
    if (!raw) return
    if (/^https?:\/\//i.test(raw)) {
      if (item?.openInNewTab === true) window.open(raw, '_blank', 'noopener,noreferrer')
      else window.location.assign(raw)
      return
    }
    const normalized = normalizeInternalRedirect(raw)
    if (!normalized) return
    const tenantCode = toText(tenantContext?.tenantCode)
    const isMainDomain = tenantContext?.isMainDomain === true
    const tenantPath = buildTenantUrl(normalized, { tenantCode, isMainDomain }) || normalized
    if (typeof navigate === 'function') navigate({ type: 'internal', path: tenantPath })
  }

  function onKeyDown(event) {
    if (event.key === 'ArrowLeft') {
      event.preventDefault()
      toSlide(activeIndex - 1)
    }
    if (event.key === 'ArrowRight') {
      event.preventDefault()
      toSlide(activeIndex + 1)
    }
  }

  return (
    <section
      ref={wrapperRef}
      className={`page-builder-image-slider transition-${transition}`}
      style={{ width, maxWidth, margin: align === 'center' ? '0 auto' : align === 'right' ? '0 0 0 auto' : '0' }}
      onMouseEnter={() => setHovering(true)}
      onMouseLeave={() => setHovering(false)}
      onFocus={() => setFocusing(true)}
      onBlur={() => setFocusing(false)}
      onKeyDown={onKeyDown}
      onTouchStart={(event) => setTouchStartX(event.changedTouches?.[0]?.clientX ?? null)}
      onTouchEnd={(event) => {
        if (touchStartX === null) return
        const endX = event.changedTouches?.[0]?.clientX ?? touchStartX
        const delta = endX - touchStartX
        if (Math.abs(delta) >= 48) toSlide(activeIndex + (delta < 0 ? 1 : -1))
        setTouchStartX(null)
      }}
      tabIndex={0}
      role='region'
      aria-label='Image Slider'
    >
      <div className='page-builder-image-slider-stage' style={{ aspectRatio: aspectRatio || undefined, borderRadius }}>
        <button type='button' className='page-builder-image-slider-image-btn' onClick={() => openSlideLink(active)}>
          <img
            src={active.src}
            alt={active.alt || active.title || 'slide'}
            style={{ objectFit, objectPosition }}
            loading={activeIndex === 0 ? 'eager' : 'lazy'}
          />
          {(showTitle || showCaption) ? (
            <div className='page-builder-image-slider-overlay' style={{ backgroundColor: `rgba(0,0,0,${overlayOpacity / 100})` }}>
              <div
                className='page-builder-image-slider-copy'
                style={{
                  color: titleColor,
                  paddingRight: showPlayPauseControl ? `${playPauseButtonOffset + playPauseButtonSize + 20}px` : undefined,
                }}
              >
                {showTitle && active.title ? <h3>{active.title}</h3> : null}
                {showCaption && active.caption ? <p>{active.caption}</p> : null}
              </div>
            </div>
          ) : null}
        </button>

        {hasMultiple && showArrows ? (
          <>
            <button type='button' className='page-builder-image-slider-arrow prev' style={{ color: arrowColor }} onClick={() => toSlide(activeIndex - 1)} aria-label='Slide trước'>
              ‹
            </button>
            <button type='button' className='page-builder-image-slider-arrow next' style={{ color: arrowColor }} onClick={() => toSlide(activeIndex + 1)} aria-label='Slide sau'>
              ›
            </button>
          </>
        ) : null}

        {showPlayPauseControl ? (
          <button
            type='button'
            className='page-builder-image-slider-play-pause'
            style={{
              width: `${playPauseButtonSize}px`,
              height: `${playPauseButtonSize}px`,
              right: `${playPauseButtonOffset}px`,
              bottom: `${playPauseButtonOffset}px`,
              backgroundColor: pausedByUser ? playPausePausedBgColor : playPausePlayingBgColor,
              color: playPauseIconColor,
            }}
            onClick={() => setPausedByUser((current) => !current)}
            aria-label={pausedByUser ? 'Tiếp tục tự động chuyển slide' : 'Tạm dừng tự động chuyển slide'}
            title={pausedByUser ? 'Tiếp tục tự động chuyển slide' : 'Tạm dừng tự động chuyển slide'}
            aria-pressed={pausedByUser}
          >
            <span className={`page-builder-image-slider-play-pause-icon ${pausedByUser ? 'play' : 'pause'}`} aria-hidden='true' />
          </button>
        ) : null}
      </div>

      <div className='page-builder-image-slider-controls'>
        {hasMultiple && showDots ? (
          <div className='page-builder-image-slider-dots' role='tablist' aria-label='Chấm điều hướng'>
            {normalizedItems.map((item, index) => (
              <button
                type='button'
                key={`${item.id}:${index}`}
                className={`page-builder-image-slider-dot${index === activeIndex ? ' active' : ''}`}
                style={{ backgroundColor: index === activeIndex ? dotColor : 'rgba(255,255,255,0.5)' }}
                aria-label={`Đi tới slide ${index + 1}`}
                onClick={() => toSlide(index)}
              />
            ))}
          </div>
        ) : null}
      </div>
    </section>
  )
}
