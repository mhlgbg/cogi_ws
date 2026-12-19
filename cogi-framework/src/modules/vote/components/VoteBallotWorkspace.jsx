import { useEffect, useState } from 'react'
import { CButton, CCard, CCardBody, CCardHeader, CFormCheck, CFormLabel, CSpinner } from '@coreui/react'
import Select from 'react-select'
import { getVoteCampaignPreview, getVoteParticipantView, getVoteSubmitContext, submitVote } from '../services/voteService'
import { ballotStatusLabel, voteTypeLabel } from '../utils/voteLabels'

function message(error) {
  return error?.response?.data?.error?.message || error?.response?.data?.message || error?.message || 'Không thể gửi phiếu'
}

function buildSelections(context, selectedIds, rankOptionByPosition) {
  return context?.campaign?.voteType === 'RANKED'
    ? Object.entries(rankOptionByPosition)
        .filter(([, option]) => option)
        .map(([rankPosition, option]) => ({
          optionId: Number(option.value),
          rankPosition: Number(rankPosition),
        }))
        .sort((left, right) => left.rankPosition - right.rankPosition)
    : selectedIds.map((optionId) => ({ optionId }))
}

function validateSelections(context, selections) {
  const campaign = context?.campaign
  const voteType = campaign?.voteType
  if (voteType === 'SINGLE' && selections.length !== 1) {
    throw new Error('Chọn đúng một đối tượng.')
  }
  if (voteType === 'MULTIPLE') {
    const min = Number(campaign.minSelections || 0)
    const max = Number(campaign.maxSelections || 0)
    if ((min > 0 && selections.length < min) || (max > 0 && selections.length > max)) {
      throw new Error(`Chọn từ ${min || 1} đến ${max || 'n'} đối tượng.`)
    }
  }
  if (voteType === 'RANKED') {
    const required = Number(campaign.rankCount || 0)
    const ranks = selections.map((item) => item.rankPosition)
    if (
      selections.length !== required
      || new Set(ranks).size !== ranks.length
      || ranks.some((rank) => !Number.isInteger(rank) || rank < 1 || rank > required)
    ) {
      throw new Error(`Chọn đủ ${required} đối tượng và dùng mỗi thứ hạng một lần.`)
    }
  }
}

export default function VoteBallotWorkspace({ campaignId, preview = false, onBack }) {
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [context, setContext] = useState(null)
  const [view, setView] = useState(null)
  const [selectedIds, setSelectedIds] = useState([])
  const [rankOptionByPosition, setRankOptionByPosition] = useState({})
  const [previewBallot, setPreviewBallot] = useState(null)

  useEffect(() => {
    let mounted = true
    setLoading(true)
    setError('')
    setSuccess('')
    setContext(null)
    setView(null)
    setSelectedIds([])
    setRankOptionByPosition({})
    setPreviewBallot(null)

    async function load() {
      try {
        const nextContext = preview
          ? await getVoteCampaignPreview(campaignId)
          : await getVoteSubmitContext(campaignId)
        const participantView = preview ? null : await getVoteParticipantView(campaignId)
        if (mounted) {
          setContext(nextContext)
          setView(participantView)
        }
      } catch (requestError) {
        if (mounted) setError(message(requestError))
      } finally {
        if (mounted) setLoading(false)
      }
    }

    load()
    return () => { mounted = false }
  }, [campaignId, preview])

  function toggleOption(optionId) {
    setSelectedIds((previous) => {
      if (previous.includes(optionId)) return previous.filter((value) => value !== optionId)
      return context?.campaign?.voteType === 'SINGLE' ? [optionId] : [...previous, optionId]
    })
  }

  async function handleSubmit(event) {
    event.preventDefault()
    setSubmitting(true)
    setError('')
    setSuccess('')
    try {
      const selections = buildSelections(context, selectedIds, rankOptionByPosition)
      validateSelections(context, selections)
      if (preview) {
        const optionMap = new Map(context.options.map((option) => [Number(option.id), option]))
        setPreviewBallot({
          id: 'preview',
          status: 'ACTIVE',
          submittedAt: new Date().toISOString(),
          items: selections.map((selection) => {
            const option = optionMap.get(Number(selection.optionId))
            return {
              optionId: selection.optionId,
              optionTitle: option?.title || `Đối tượng #${selection.optionId}`,
              optionDescription: option?.description || '',
              imageUrl: option?.imageUrl || null,
              rankPosition: selection.rankPosition || null,
              score: context.campaign.voteType === 'RANKED'
                ? Number(context.campaign.rankScoreConfig?.[String(selection.rankPosition)] || 0)
                : 1,
            }
          }),
        })
        setSuccess('Phiếu thử đã được ghi nhận trong chế độ xem trước.')
        return
      }

      await submitVote(campaignId, {
        selections,
        retryGrantId: view?.personal?.retryGrantId || context.retryGrantId || null,
      })
      setSuccess('Phiếu đã được ghi nhận')
      setContext((previous) => ({ ...previous, ownBallotSubmitted: true }))
      setView(await getVoteParticipantView(campaignId))
      setSelectedIds([])
      setRankOptionByPosition({})
    } catch (requestError) {
      setError(message(requestError))
    } finally {
      setSubmitting(false)
    }
  }

  function retryPreview() {
    setPreviewBallot(null)
    setSelectedIds([])
    setRankOptionByPosition({})
    setError('')
    setSuccess('')
  }

  const displayedBallot = preview ? previewBallot : view?.ownBallot
  const canStartBallot = preview
    ? !previewBallot
    : Boolean(view?.personal?.canSubmit || view?.personal?.canRetry)
  const rankPositions = context?.campaign?.voteType === 'RANKED'
    ? Array.from({ length: Number(context.campaign.rankCount || 0) }, (_, index) => index + 1)
    : []
  const rankedSelectionComplete = context?.campaign?.voteType !== 'RANKED'
    || rankPositions.every((rank) => rankOptionByPosition[rank])
  const selectedRankOptionIds = new Set(
    Object.values(rankOptionByPosition).filter(Boolean).map((option) => Number(option.value)),
  )
  const rankedOptions = (context?.options || []).map((option) => ({
    value: Number(option.id),
    label: option.title,
    option,
  }))

  function formatRankedOption(option, { context: renderContext }) {
    if (!option?.option) return option?.label || ''
    const item = option.option
    if (renderContext === 'value') {
      return (
        <div className='d-flex align-items-center gap-2'>
          {item.imageUrl ? <img src={item.imageUrl} alt='' style={{ width: 28, height: 28, objectFit: 'cover', borderRadius: 4 }} /> : null}
          <span>{item.title}</span>
        </div>
      )
    }
    return (
      <div className='d-flex align-items-center gap-2 py-1'>
        {item.imageUrl ? <img src={item.imageUrl} alt='' style={{ width: 44, height: 44, objectFit: 'cover', borderRadius: 6 }} /> : null}
        <div>
          <div className='fw-semibold'>{item.title}</div>
          {item.description ? <div className='small text-muted'>{item.description}</div> : null}
        </div>
      </div>
    )
  }

  if (loading) return <div className='d-flex align-items-center gap-2 py-3'><CSpinner size='sm' />Đang tải...</div>
  if (error && !context) return <div className='alert alert-danger mb-0'>{error}</div>
  if (!context) return null

  return (
    <div>
      <div className='d-flex justify-content-between align-items-start gap-3 mb-3'>
        <div>
          <h5 className='mb-1'>{context.campaign.name}</h5>
          <div className='small text-muted mb-2'>{voteTypeLabel(context.campaign.voteType)}</div>
          <div className='text-muted'>{context.campaign.description || '-'}</div>
        </div>
        {onBack ? <CButton color='light' size='sm' onClick={onBack}>{preview ? 'Quay về quản trị chiến dịch' : 'Quay lại'}</CButton> : null}
      </div>

      {preview ? (
        <div className='alert alert-warning'>
          <strong>Chế độ xem trước</strong> — Các thao tác thử không được ghi nhận vào kết quả bình chọn.
        </div>
      ) : null}
      {error ? <div className='alert alert-danger'>{error}</div> : null}
      {success ? <div className='alert alert-success'>{success}</div> : null}

      {displayedBallot ? (
        <CCard className='border mb-3'>
          <CCardHeader className='d-flex justify-content-between align-items-center'>
            <strong>{preview ? 'Phiếu thử' : 'Phiếu của bạn'}</strong>
            <span className={`badge bg-${displayedBallot.status === 'ACTIVE' ? 'success' : displayedBallot.status === 'INVALIDATED' ? 'secondary' : 'warning'}`}>
              {preview ? 'Phiếu thử' : ballotStatusLabel(displayedBallot.status)}
            </span>
          </CCardHeader>
          <CCardBody>
            <div className='text-muted mb-3'>Gửi lúc {new Date(displayedBallot.submittedAt).toLocaleString('vi-VN')}</div>
            {displayedBallot.invalidationReason ? (
              <div className='alert alert-secondary'>Lý do hủy phiếu: {displayedBallot.invalidationReason}</div>
            ) : null}
            {displayedBallot.items.map((item) => (
              <div key={item.optionId} className='d-flex align-items-center gap-3 py-2 border-bottom'>
                {item.imageUrl ? <img src={item.imageUrl} alt='' style={{ width: 72, height: 72, objectFit: 'cover', borderRadius: 8 }} /> : null}
                <div className='flex-grow-1'>
                  <strong>{item.optionTitle}</strong>
                  {item.optionDescription ? <div className='small text-muted'>{item.optionDescription}</div> : null}
                </div>
                {context.campaign.voteType === 'RANKED' ? (
                  <div className='text-end'>
                    <div>Hạng <strong>{item.rankPosition}</strong></div>
                    <div className='text-muted'>{item.score} điểm</div>
                  </div>
                ) : null}
              </div>
            ))}
          </CCardBody>
        </CCard>
      ) : null}

      {canStartBallot ? (
        <form onSubmit={handleSubmit}>
          {!preview && view?.personal?.canRetry ? (
            <div className='alert alert-warning'>Bạn đang sử dụng quyền bình chọn lại đã được cấp. Sau khi gửi thành công, quyền này sẽ được tiêu thụ.</div>
          ) : null}
          {context.options.length === 0 ? (
            <div className='text-muted'>Chiến dịch chưa có đối tượng.</div>
          ) : context.campaign.voteType === 'RANKED' ? (
            <div className='row g-3'>
              {rankPositions.map((rank) => {
                const options = rankedOptions.filter((option) => (
                  Number(rankOptionByPosition[rank]?.value) === Number(option.value)
                  || !selectedRankOptionIds.has(Number(option.value))
                ))
                const score = context.campaign.rankScoreConfig?.[String(rank)]
                return (
                  <div className='col-lg-6' key={rank}>
                    <CCard className='border h-100'>
                      <CCardHeader className='d-flex justify-content-between align-items-center'>
                        <strong>Hạng {rank}</strong>
                        <span className='badge bg-primary'>{score} điểm</span>
                      </CCardHeader>
                      <CCardBody>
                        <CFormLabel>Chọn đối tượng</CFormLabel>
                        <Select
                          options={options}
                          value={rankOptionByPosition[rank] || null}
                          onChange={(option) => setRankOptionByPosition((previous) => ({
                            ...previous,
                            [rank]: option || null,
                          }))}
                          isClearable
                          isSearchable
                          isDisabled={submitting}
                          placeholder='Tìm và chọn đối tượng...'
                          noOptionsMessage={() => 'Không còn đối tượng phù hợp'}
                          formatOptionLabel={formatRankedOption}
                          menuPortalTarget={typeof document !== 'undefined' ? document.body : null}
                          menuPosition='fixed'
                          styles={{
                            menu: (provided) => ({ ...provided, zIndex: 9999 }),
                            menuPortal: (provided) => ({ ...provided, zIndex: 9999 }),
                          }}
                        />
                        {rankOptionByPosition[rank]?.option?.description ? (
                          <div className='small text-muted mt-2'>{rankOptionByPosition[rank].option.description}</div>
                        ) : null}
                      </CCardBody>
                    </CCard>
                  </div>
                )
              })}
            </div>
          ) : context.options.map((option) => (
            <div key={option.id} className='d-flex align-items-center gap-3 py-2 border-bottom'>
              {option.imageUrl ? <img src={option.imageUrl} alt='' style={{ width: 64, height: 64, objectFit: 'cover', borderRadius: 8 }} /> : null}
              <CFormCheck
                type={context.campaign.voteType === 'SINGLE' ? 'radio' : 'checkbox'}
                name={`vote-option-${campaignId}`}
                label={<span><strong>{option.title}</strong>{option.description ? <span className='text-muted d-block small'>{option.description}</span> : null}</span>}
                checked={selectedIds.includes(option.id)}
                onChange={() => toggleOption(option.id)}
                disabled={submitting}
              />
            </div>
          ))}
          {context.options.length > 0 ? (
            <CButton type='submit' color='primary' className='mt-3' disabled={submitting || (context.campaign.voteType === 'RANKED' ? !rankedSelectionComplete : selectedIds.length === 0)}>
              {submitting ? 'Đang ghi phiếu...' : preview ? 'Gửi phiếu thử' : 'Xác nhận gửi phiếu'}
            </CButton>
          ) : null}
        </form>
      ) : context.ownBallotSubmitted && !preview ? (
        <div className='alert alert-info'>Phiếu hợp lệ hiện hành đang được hiển thị ở chế độ chỉ xem.</div>
      ) : preview && previewBallot ? (
        <div className='d-flex gap-2 mt-3'>
          <CButton color='primary' variant='outline' onClick={retryPreview}>Thử lại</CButton>
          {onBack ? <CButton color='secondary' variant='outline' onClick={onBack}>Quay về quản trị chiến dịch</CButton> : null}
        </div>
      ) : (
        <div className='alert alert-secondary'>Bạn không thể gửi hoặc bình chọn lại ở thời điểm hiện tại.</div>
      )}

      {!preview && view?.aggregate ? (
        <div className='mt-4'>
          <h6>Kết quả tổng hợp</h6>
          {view.aggregate.rows.map((row) => (
            <div key={row.optionId} className='d-flex justify-content-between py-2 border-bottom'>
              <span>#{row.rank} {row.title}</span>
              <strong>{context.campaign.voteType === 'RANKED' ? `${row.score} điểm` : `${row.votes} lượt`}</strong>
            </div>
          ))}
        </div>
      ) : null}

      {!preview && view?.publishedBallots?.length ? (
        <div className='mt-4'>
          <h6>Phiếu chi tiết đã công bố</h6>
          {view.publishedBallots.map((ballot) => (
            <div key={ballot.id} className='py-2 border-bottom'>
              <strong>{ballot.voter.fullName || ballot.voter.username || ballot.voter.email}</strong>
              <div className='small text-muted'>{ballot.items.map((item) => `${item.optionTitle}${item.rankPosition ? ` (#${item.rankPosition})` : ''}`).join(', ')}</div>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  )
}
