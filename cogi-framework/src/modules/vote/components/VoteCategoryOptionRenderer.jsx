import { useMemo, useState } from 'react'
import {
  CBadge,
  CButton,
  CFormCheck,
  CFormLabel,
  CFormSelect,
  CModal,
  CModalBody,
  CModalHeader,
  CModalTitle,
} from '@coreui/react'
import { buildProtectedFileUrl, resolveMediaUrl } from '../../../utils/mediaUrl'

function resolveOptionImageUrl(option) {
  const fileAssetId = Number(option?.imageAssetId || 0)
  const protectedUrl = buildProtectedFileUrl({
    fileAssetId: Number.isInteger(fileAssetId) && fileAssetId > 0 ? fileAssetId : null,
    url: String(option?.imageUrl || '').trim(),
  })
  return protectedUrl || resolveMediaUrl(String(option?.imageUrl || '').trim()) || ''
}

function parseDisplayMode(value) {
  const normalized = String(value || '').trim().toUpperCase()
  if (['TEXT_LIST', 'IMAGE_LIST', 'IMAGE_GRID'].includes(normalized)) return normalized
  return 'TEXT_LIST'
}

export default function VoteCategoryOptionRenderer({
  category,
  selections = [],
  readOnly = false,
  disabled = false,
  onToggle,
  onRankChange,
}) {
  const [zoomImage, setZoomImage] = useState(null)
  const voteType = String(category?.voteType || 'SINGLE')
  const displayMode = parseDisplayMode(category?.displayMode)
  const options = Array.isArray(category?.options) ? category.options : []
  const rankCount = Number(category?.rankCount || 0)
  const rankWeights = category?.rankWeights && typeof category.rankWeights === 'object' ? category.rankWeights : {}

  const selectedOptionIds = useMemo(() => new Set((selections || []).map((item) => Number(item.optionId))), [selections])
  const rankByOptionId = useMemo(() => {
    const map = new Map()
    ;(selections || []).forEach((item) => {
      if (item?.rank === null || item?.rank === undefined) return
      map.set(Number(item.optionId), Number(item.rank))
    })
    return map
  }, [selections])

  function canInteract() {
    return !readOnly && !disabled
  }

  function openZoom(event, option) {
    event.preventDefault()
    event.stopPropagation()
    const imageUrl = resolveOptionImageUrl(option)
    if (!imageUrl) return
    setZoomImage({
      url: imageUrl,
      title: option?.title || 'Ảnh phương án',
    })
  }

  function renderStatus(optionId) {
    if (voteType === 'RANKED') {
      const currentRank = rankByOptionId.get(Number(optionId))
      if (!currentRank) return <CBadge color='light' textColor='dark'>Chưa xếp hạng</CBadge>
      const score = Number(rankWeights?.[currentRank] ?? rankWeights?.[String(currentRank)] ?? 0)
      return <CBadge color='success'>Hạng {currentRank} · {score} điểm</CBadge>
    }
    return selectedOptionIds.has(Number(optionId))
      ? <CBadge color='success'>Đã chọn</CBadge>
      : <CBadge color='light' textColor='dark'>Chưa chọn</CBadge>
  }

  function renderRankControl(option) {
    if (voteType !== 'RANKED') return null
    const optionId = Number(option.id)
    const selectedRank = rankByOptionId.get(optionId) || ''
    return (
      <div className='mt-2' onClick={(event) => event.stopPropagation()}>
        <CFormLabel className='small mb-1'>Thứ hạng</CFormLabel>
        <CFormSelect
          size='sm'
          value={selectedRank}
          disabled={!canInteract()}
          onChange={(event) => onRankChange?.(optionId, event.target.value)}
        >
          <option value=''>Chưa xếp hạng</option>
          {Array.from({ length: Math.max(rankCount, 0) }, (_, index) => index + 1).map((rank) => {
            const score = Number(rankWeights?.[rank] ?? rankWeights?.[String(rank)] ?? 0)
            return <option key={rank} value={rank}>Hạng {rank} ({score} điểm)</option>
          })}
        </CFormSelect>
      </div>
    )
  }

  function renderOption(option) {
    const optionId = Number(option.id)
    const imageUrl = resolveOptionImageUrl(option)
    const selected = selectedOptionIds.has(optionId)
    const cardClickable = canInteract() && voteType !== 'RANKED'
    const showImage = displayMode !== 'TEXT_LIST'

    return (
      <div
        key={optionId}
        className={`border rounded p-2 ${selected ? 'border-primary bg-primary-subtle' : ''}`}
        role={cardClickable ? 'button' : undefined}
        tabIndex={cardClickable ? 0 : undefined}
        onClick={() => {
          if (!cardClickable) return
          onToggle?.(optionId)
        }}
        onKeyDown={(event) => {
          if (!cardClickable) return
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            onToggle?.(optionId)
          }
        }}
      >
        <div className={`d-flex ${displayMode === 'IMAGE_GRID' ? 'flex-column' : 'align-items-start'} gap-2`}>
          {showImage ? (
            <div style={{ width: displayMode === 'IMAGE_GRID' ? '100%' : 72 }}>
              {imageUrl ? (
                <button
                  type='button'
                  className='p-0 border-0 bg-transparent w-100'
                  onClick={(event) => openZoom(event, option)}
                >
                  <img
                    src={imageUrl}
                    alt={option.title || 'Ảnh phương án'}
                    style={{
                      width: '100%',
                      height: displayMode === 'IMAGE_GRID' ? 160 : 72,
                      objectFit: 'cover',
                      borderRadius: 8,
                      border: '1px solid #dee2e6',
                    }}
                  />
                </button>
              ) : (
                <div
                  className='d-flex align-items-center justify-content-center text-muted small border rounded'
                  style={{
                    width: '100%',
                    height: displayMode === 'IMAGE_GRID' ? 160 : 72,
                    background: '#f8f9fa',
                  }}
                >
                  Không có ảnh
                </div>
              )}
            </div>
          ) : null}
          <div className='flex-grow-1'>
            <div className='d-flex justify-content-between align-items-start gap-2'>
              <div>
                <div className='fw-semibold'>{option.title}</div>
                {option.description ? <div className='small text-muted'>{option.description}</div> : null}
              </div>
              <div>{renderStatus(optionId)}</div>
            </div>
            {voteType === 'RANKED' ? renderRankControl(option) : (
              readOnly ? null : (
                <div className='mt-2' onClick={(event) => event.stopPropagation()}>
                  <CFormCheck
                    type={voteType === 'SINGLE' ? 'radio' : 'checkbox'}
                    name={`vote-category-${Number(category?.id || 0)}`}
                    checked={selected}
                    onChange={() => onToggle?.(optionId)}
                    disabled={!canInteract()}
                    label={voteType === 'SINGLE' ? 'Chọn phương án này' : 'Đánh dấu phương án này'}
                  />
                </div>
              )
            )}
          </div>
        </div>
      </div>
    )
  }

  const wrapperClass = displayMode === 'IMAGE_GRID' ? 'row g-2' : 'd-grid gap-2'

  return (
    <>
      <div className={wrapperClass}>
        {options.map((option) => (
          displayMode === 'IMAGE_GRID'
            ? <div className='col-12 col-sm-6 col-lg-4' key={option.id}>{renderOption(option)}</div>
            : renderOption(option)
        ))}
      </div>
      <CModal visible={Boolean(zoomImage)} size='lg' alignment='center' onClose={() => setZoomImage(null)}>
        <CModalHeader><CModalTitle>{zoomImage?.title || 'Xem ảnh'}</CModalTitle></CModalHeader>
        <CModalBody>
          {zoomImage?.url ? <img src={zoomImage.url} alt={zoomImage.title || 'Xem ảnh'} style={{ width: '100%', height: 'auto', borderRadius: 8 }} /> : null}
          <div className='d-flex justify-content-end mt-3'>
            <CButton color='secondary' variant='outline' onClick={() => setZoomImage(null)}>Đóng</CButton>
          </div>
        </CModalBody>
      </CModal>
    </>
  )
}
