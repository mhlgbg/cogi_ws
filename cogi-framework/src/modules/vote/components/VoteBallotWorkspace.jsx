import { useEffect, useMemo, useRef, useState } from 'react'
import { CBadge, CButton, CCard, CCardBody, CCardHeader, CSpinner } from '@coreui/react'
import {
  getVoteCampaignPreview,
  getVoteOwnDraft,
  getVoteParticipantView,
  getVoteSubmitContext,
  saveVoteOwnDraft,
  submitVote,
} from '../services/voteService'
import { ballotStatusLabel } from '../utils/voteLabels'
import VoteCategoryOptionRenderer from './VoteCategoryOptionRenderer'

function message(error) {
  return error?.response?.data?.error?.message || error?.response?.data?.message || error?.message || 'Không thể xử lý yêu cầu'
}

function toSelectionMap(categories = []) {
  const result = {}
  categories.forEach((category) => {
    result[Number(category.categoryId)] = (category.selections || []).map((selection) => ({
      optionId: Number(selection.optionId),
      rank: selection.rank === null || selection.rank === undefined ? null : Number(selection.rank),
    }))
  })
  return result
}

function toPayloadCategories(selectionByCategory = {}) {
  return Object.entries(selectionByCategory).map(([categoryId, selections]) => ({
    categoryId: Number(categoryId),
    selections: (Array.isArray(selections) ? selections : []).map((selection) => ({
      optionId: Number(selection.optionId),
      rank: selection.rank === null || selection.rank === undefined ? null : Number(selection.rank),
    })),
  }))
}

function hasPendingSelections(selectionByCategory = {}) {
  return Object.values(selectionByCategory).some((selections) => Array.isArray(selections) && selections.length > 0)
}

function toSelectionMapFromBallotItems(items = []) {
  const map = {}
  items.forEach((item) => {
    const categoryId = Number(item?.categoryId)
    if (!Number.isInteger(categoryId) || categoryId <= 0) return
    if (!Array.isArray(map[categoryId])) map[categoryId] = []
    map[categoryId].push({
      optionId: Number(item?.optionId),
      rank: item?.rankPosition === null || item?.rankPosition === undefined ? null : Number(item.rankPosition),
    })
  })
  return map
}

function categoryCompletionError(campaign, category, selections) {
  const voteType = category.voteType
  const completionPolicy = campaign?.completionPolicy || 'ALL_REQUIRED'
  const requiredByPolicy = completionPolicy === 'ALL_REQUIRED' ? true : Boolean(category.isRequired)
  const list = Array.isArray(selections) ? selections : []
  if (!list.length) return requiredByPolicy ? 'Bắt buộc phải trả lời hạng mục này.' : ''
  if (voteType === 'SINGLE' && list.length !== 1) return 'Hạng mục SINGLE phải chọn đúng 1 phương án.'
  if (voteType === 'MULTIPLE') {
    const min = Number(category.minSelections || 0)
    const max = Number(category.maxSelections || 0)
    if (min > 0 && list.length < min) return `Chọn ít nhất ${min} phương án hoặc bỏ trống toàn bộ.`
    if (max > 0 && list.length > max) return `Chỉ được chọn tối đa ${max} phương án.`
  }
  if (voteType === 'RANKED') {
    const rankCount = Number(category.rankCount || 0)
    if (list.length !== rankCount) return `Cần chọn đủ ${rankCount} thứ hạng hoặc bỏ trống toàn bộ.`
    const seenRank = new Set()
    for (const item of list) {
      const rank = Number(item.rank)
      if (!Number.isInteger(rank) || rank < 1 || rank > rankCount) return 'Thứ hạng không hợp lệ.'
      if (seenRank.has(rank)) return 'Trùng thứ hạng trong cùng hạng mục.'
      seenRank.add(rank)
    }
  }
  return ''
}

export default function VoteBallotWorkspace({ campaignId, preview = false, onBack }) {
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [saveState, setSaveState] = useState('')
  const [context, setContext] = useState(null)
  const [view, setView] = useState(null)
  const [draftRevision, setDraftRevision] = useState(0)
  const [draftConfigRevision, setDraftConfigRevision] = useState(0)
  const [selectionByCategory, setSelectionByCategory] = useState({})
  const [previewBallot, setPreviewBallot] = useState(null)

  const savingTimerRef = useRef(null)
  const isDirtyRef = useRef(false)
  const isUnmountedRef = useRef(false)
  const latestSelectionRef = useRef({})
  const draftRevisionRef = useRef(0)
  const draftConfigRevisionRef = useRef(0)
  const saveInFlightRef = useRef(null)
  const submitInProgressRef = useRef(false)

  useEffect(() => {
    latestSelectionRef.current = selectionByCategory
  }, [selectionByCategory])

  function applyDraftRevision(nextDraftRevision, nextConfigRevision) {
    const resolvedDraftRevision = Number(nextDraftRevision || 0)
    const resolvedConfigRevision = Number(nextConfigRevision || 0)
    draftRevisionRef.current = resolvedDraftRevision
    draftConfigRevisionRef.current = resolvedConfigRevision
    setDraftRevision(resolvedDraftRevision)
    setDraftConfigRevision(resolvedConfigRevision)
  }

  async function loadAll() {
    setLoading(true)
    setError('')
    setSuccess('')
    setSaveState('')
    try {
      if (preview) {
        const previewContext = await getVoteCampaignPreview(campaignId)
        if (isUnmountedRef.current) return
        setContext(previewContext)
        setView(null)
        applyDraftRevision(0, Number(previewContext?.campaign?.configRevision || 0))
        setSelectionByCategory({})
        isDirtyRef.current = false
        return
      }

      const [submitContext, participantView, draft] = await Promise.all([
        getVoteSubmitContext(campaignId),
        getVoteParticipantView(campaignId),
        getVoteOwnDraft(campaignId),
      ])
      if (isUnmountedRef.current) return
      setContext(submitContext)
      setView(participantView)
      const draftSelections = draft?.exists ? toSelectionMap(draft.categories) : {}
      setSelectionByCategory(draftSelections)
      applyDraftRevision(
        Number(draft?.draftRevision || 0),
        Number(draft?.configRevision || submitContext?.campaign?.configRevision || 0),
      )
      isDirtyRef.current = false
      if (draft?.exists) {
        setSaveState(`Bản nháp đã được lưu trên máy chủ lúc ${new Date(draft.updatedAt).toLocaleString('vi-VN')}`)
      }
      if (draft?.staleConfig) {
        setError('Bản nháp đang dùng cấu hình cũ. Vui lòng rà soát và lưu lại trước khi nộp.')
      }
    } catch (requestError) {
      if (!isUnmountedRef.current) setError(message(requestError))
    } finally {
      if (!isUnmountedRef.current) setLoading(false)
    }
  }

  useEffect(() => {
    isUnmountedRef.current = false
    loadAll()
    return () => {
      isUnmountedRef.current = true
      if (savingTimerRef.current) clearTimeout(savingTimerRef.current)
    }
  }, [campaignId, preview])

  async function flushSaveDraft(force = false) {
    if (preview) {
      return {
        saved: true,
        draftRevision: draftRevisionRef.current,
        configRevision: draftConfigRevisionRef.current,
      }
    }

    if (saveInFlightRef.current) {
      await saveInFlightRef.current
    }

    if (!isDirtyRef.current && !force) {
      return {
        saved: true,
        draftRevision: draftRevisionRef.current,
        configRevision: draftConfigRevisionRef.current,
      }
    }

    setSaving(true)
    setSaveState('Đang lưu bản nháp lên máy chủ...')
    const savePromise = (async () => {
      const res = await saveVoteOwnDraft(campaignId, {
        expectedRevision: draftRevisionRef.current,
        configRevision: draftConfigRevisionRef.current || Number(context?.campaign?.configRevision || 0),
        categories: toPayloadCategories(latestSelectionRef.current),
      })
      if (isUnmountedRef.current) return false
      applyDraftRevision(
        Number(res?.draftRevision || 0),
        Number(res?.configRevision || draftConfigRevisionRef.current || Number(context?.campaign?.configRevision || 0)),
      )
      setSaveState(`Bản nháp đã được lưu trên máy chủ lúc ${new Date(res?.updatedAt || new Date().toISOString()).toLocaleString('vi-VN')}`)
      isDirtyRef.current = false
      return {
        saved: true,
        draftRevision: draftRevisionRef.current,
        configRevision: draftConfigRevisionRef.current,
      }
    })()
    saveInFlightRef.current = savePromise
    try {
      return await savePromise
    } catch (requestError) {
      if (!isUnmountedRef.current) {
        setError(message(requestError))
        setSaveState('Chưa lưu được — thử lại')
      }
      return {
        saved: false,
        draftRevision: draftRevisionRef.current,
        configRevision: draftConfigRevisionRef.current,
      }
    } finally {
      if (saveInFlightRef.current === savePromise) {
        saveInFlightRef.current = null
      }
      if (!isUnmountedRef.current) setSaving(false)
    }
  }

  function scheduleSave() {
    if (preview || submitInProgressRef.current) return
    isDirtyRef.current = true
    setSaveState('Đang chờ lưu bản nháp...')
    if (savingTimerRef.current) clearTimeout(savingTimerRef.current)
    savingTimerRef.current = setTimeout(() => { flushSaveDraft() }, 700)
  }

  function updateCategorySelections(categoryId, updater) {
    setSelectionByCategory((previous) => {
      const currentSelections = Array.isArray(previous[categoryId]) ? previous[categoryId] : []
      const nextSelections = updater(currentSelections)
      const next = {
        ...previous,
        [categoryId]: nextSelections,
      }
      return next
    })
    scheduleSave()
  }

  function toggleSingleOrMultiple(category, optionId) {
    const categoryId = Number(category.id)
    updateCategorySelections(categoryId, (current) => {
      const exists = current.some((item) => Number(item.optionId) === Number(optionId))
      if (category.voteType === 'SINGLE') {
        if (exists) return []
        return [{ optionId: Number(optionId), rank: null }]
      }
      if (exists) return current.filter((item) => Number(item.optionId) !== Number(optionId))
      return [...current, { optionId: Number(optionId), rank: null }]
    })
  }

  function updateRankSelection(category, optionId, rankValue) {
    const categoryId = Number(category.id)
    updateCategorySelections(categoryId, (current) => {
      const parsedRank = rankValue === '' || rankValue === null || rankValue === undefined ? null : Number(rankValue)
      const keep = current.filter((item) => Number(item.optionId) !== Number(optionId))
      if (parsedRank === null) return keep
      const rankPruned = keep.filter((item) => Number(item.rank) !== parsedRank)
      return [...rankPruned, { optionId: Number(optionId), rank: parsedRank }].sort((left, right) => Number(left.rank || 0) - Number(right.rank || 0))
    })
  }

  function clearCategorySelection(categoryId) {
    updateCategorySelections(Number(categoryId), () => [])
  }

  async function submitOfficial(event) {
    event.preventDefault()
    setError('')
    setSuccess('')
    if (preview) return

    const categories = context?.categories || []
    let firstError = ''
    categories.forEach((category) => {
      if (firstError) return
      const currentSelections = selectionByCategory[Number(category.id)] || []
      const validationError = categoryCompletionError(context.campaign, category, currentSelections)
      if (validationError) firstError = `${category.title}: ${validationError}`
    })
    if (firstError) {
      setError(firstError)
      return
    }
    if (!hasPendingSelections(selectionByCategory)) {
      setError('Phiếu không được để trống hoàn toàn.')
      return
    }

    if (savingTimerRef.current) clearTimeout(savingTimerRef.current)
    submitInProgressRef.current = true
    const saved = await flushSaveDraft(true)
    if (!saved?.saved) {
      submitInProgressRef.current = false
      setError('Bản nháp chưa lưu thành công, chưa thể nộp phiếu.')
      return
    }

    setSubmitting(true)
    try {
      const submitDraftRevision = Number(saved?.draftRevision || draftRevisionRef.current || 0)
      const submitConfigRevision = Number(saved?.configRevision || draftConfigRevisionRef.current || Number(context?.campaign?.configRevision || 0))
      await submitVote(campaignId, {
        draftRevision: submitDraftRevision,
        configRevision: submitConfigRevision,
        retryGrantId: view?.personal?.retryGrantId || context?.retryGrantId || null,
      })
      setSuccess('Đã nộp phiếu thành công (được xác nhận từ máy chủ).')
      await loadAll()
    } catch (requestError) {
      setError(message(requestError))
    } finally {
      submitInProgressRef.current = false
      setSubmitting(false)
    }
  }

  async function submitPreview(event) {
    event.preventDefault()
    setError('')
    setSuccess('')
    const categories = context?.categories || []
    const items = []
    for (const category of categories) {
      const selections = selectionByCategory[Number(category.id)] || []
      const validationError = categoryCompletionError({ completionPolicy: 'ALLOW_PARTIAL' }, category, selections)
      if (validationError && selections.length > 0) {
        setError(`${category.title}: ${validationError}`)
        return
      }
      selections.forEach((selection) => {
        const option = (category.options || []).find((item) => Number(item.id) === Number(selection.optionId))
        if (!option) return
        items.push({
          categoryId: Number(category.id),
          categoryTitle: category.title,
          optionId: Number(option.id),
          optionTitle: option.title,
          optionDescription: option.description || '',
          imageUrl: option.imageUrl || null,
          rankPosition: selection.rank === null || selection.rank === undefined ? null : Number(selection.rank),
        })
      })
    }
    if (!items.length) {
      setError('Hãy chọn ít nhất một phương án để xem trước phiếu thử.')
      return
    }
    setPreviewBallot({
      id: 'preview',
      status: 'ACTIVE',
      submittedAt: new Date().toISOString(),
      items,
    })
    setSuccess('Phiếu thử đã được ghi nhận trong chế độ xem trước (không lưu máy chủ).')
  }

  const categories = context?.categories || []
  const displayedBallot = preview ? previewBallot : view?.ownBallot
  const displayedSelectionMap = useMemo(() => toSelectionMapFromBallotItems(displayedBallot?.items || []), [displayedBallot])
  const canStartBallot = preview ? true : Boolean(view?.personal?.canSubmit || view?.personal?.canRetry)
  const hasSubmittedBallot = !preview && Boolean(view?.ownBallot)

  const categoryStatus = useMemo(() => {
    const status = {}
    categories.forEach((category) => {
      const selections = selectionByCategory[Number(category.id)] || []
      status[Number(category.id)] = categoryCompletionError(context?.campaign, category, selections)
    })
    return status
  }, [categories, selectionByCategory, context])

  if (loading) return <div className='d-flex align-items-center gap-2 py-3'><CSpinner size='sm' />Đang tải...</div>
  if (error && !context) return <div className='alert alert-danger mb-0'>{error}</div>
  if (!context) return null

  return (
    <div>
      <div className='d-flex justify-content-between align-items-start gap-3 mb-3'>
        <div>
          <h5 className='mb-1'>{context.campaign.name}</h5>
          <div className='small text-muted mb-1'>{context.campaign.completionPolicy === 'ALL_REQUIRED' ? 'Bắt buộc hoàn thành tất cả hạng mục' : 'Cho phép bỏ qua hạng mục không bắt buộc'}</div>
          <div className='text-muted'>{context.campaign.description || '-'}</div>
        </div>
        {onBack ? <CButton color='light' size='sm' onClick={onBack}>{preview ? 'Quay về quản trị' : 'Quay lại'}</CButton> : null}
      </div>

      {preview ? (
        <div className='alert alert-warning'><strong>Chế độ xem trước</strong> — Không lưu nháp, không nộp phiếu chính thức.</div>
      ) : (
        hasSubmittedBallot ? null : (
          <div className='alert alert-info py-2'>
            <strong>Phiếu của bạn chưa được nộp.</strong> Bản nháp chưa được tính vào kết quả. Bạn cần nhấn Nộp phiếu và nộp thành công để hoàn tất.
          </div>
        )
      )}
      {!preview && saveState ? <div className='small text-muted mb-2'>{saveState}</div> : null}
      {error ? <div className='alert alert-danger'>{error}</div> : null}
      {success ? <div className='alert alert-success'>{success}</div> : null}

      {displayedBallot ? (
        <CCard className='border mb-3'>
          <CCardHeader className='d-flex justify-content-between align-items-center'>
            <strong>{preview ? 'Phiếu thử' : 'Phiếu đã nộp của bạn'}</strong>
            <span className={`badge bg-${displayedBallot.status === 'ACTIVE' ? 'success' : displayedBallot.status === 'INVALIDATED' ? 'secondary' : 'warning'}`}>
              {preview ? 'Phiếu thử' : ballotStatusLabel(displayedBallot.status)}
            </span>
          </CCardHeader>
          <CCardBody>
            <div className='text-muted mb-3'>Thời điểm: {new Date(displayedBallot.submittedAt).toLocaleString('vi-VN')}</div>
            <div className='d-grid gap-3'>
              {categories.map((category) => {
                const selections = displayedSelectionMap[Number(category.id)] || []
                if (!selections.length) return null
                return (
                  <div className='border rounded p-2' key={`submitted-${category.id}`}>
                    <div className='fw-semibold mb-2'>{category.title}</div>
                    <VoteCategoryOptionRenderer
                      category={category}
                      selections={selections}
                      readOnly
                      disabled
                    />
                  </div>
                )
              })}
            </div>
          </CCardBody>
        </CCard>
      ) : null}

      {canStartBallot ? (
        <form onSubmit={preview ? submitPreview : submitOfficial}>
          {!preview && view?.personal?.canRetry ? (
            <div className='alert alert-warning'>Bạn đang sử dụng quyền bình chọn lại đã được cấp. Quyền này sẽ được tiêu thụ khi nộp thành công.</div>
          ) : null}
          <div className='d-grid gap-3'>
            {categories.map((category) => {
              const categoryId = Number(category.id)
              const selections = selectionByCategory[categoryId] || []
              const voteType = category.voteType
              const hasError = categoryStatus[categoryId]

              return (
                <CCard className='border' key={categoryId}>
                  <CCardHeader className='d-flex justify-content-between align-items-center'>
                    <div>
                      <strong>{category.title}</strong>
                      <div className='small text-muted'>
                        {voteType}
                        {voteType === 'MULTIPLE' ? ` · min ${category.minSelections} / max ${category.maxSelections}` : ''}
                        {voteType === 'RANKED' ? ` · ${category.rankCount} thứ hạng` : ''}
                        {!category.isRequired && context.campaign.completionPolicy === 'ALLOW_PARTIAL' ? ' · Không bắt buộc' : ' · Bắt buộc'}
                      </div>
                    </div>
                    <div className='d-flex align-items-center gap-2'>
                      {!preview && hasError ? <CBadge color='warning'>Chưa hợp lệ</CBadge> : <CBadge color='success'>Sẵn sàng</CBadge>}
                      <CButton type='button' size='sm' color='light' onClick={() => clearCategorySelection(categoryId)} disabled={submitting || saving}>Bỏ chọn</CButton>
                    </div>
                  </CCardHeader>
                  <CCardBody>
                    {category.description ? <div className='small text-muted mb-2'>{category.description}</div> : null}
                    <VoteCategoryOptionRenderer
                      category={category}
                      selections={selections}
                      disabled={submitting || saving}
                      onToggle={(optionId) => toggleSingleOrMultiple(category, optionId)}
                      onRankChange={(optionId, rankValue) => updateRankSelection(category, optionId, rankValue)}
                    />
                    {!preview && hasError ? <div className='small text-danger mt-2'>{hasError}</div> : null}
                  </CCardBody>
                </CCard>
              )
            })}
          </div>

          <div className='d-flex gap-2 mt-3'>
            <CButton type='submit' color='primary' disabled={submitting || saving}>
              {submitting ? 'Đang nộp phiếu...' : preview ? 'Gửi phiếu thử' : 'Nộp phiếu bình chọn'}
            </CButton>
            {!preview ? <CButton type='button' color='secondary' variant='outline' onClick={() => flushSaveDraft(true)} disabled={saving || submitting}>Lưu nháp ngay</CButton> : null}
          </div>
        </form>
      ) : (
        displayedBallot ? null : <div className='alert alert-secondary'>Bạn không thể nộp hoặc lưu nháp ở thời điểm hiện tại.</div>
      )}

      {!preview && view?.aggregate ? (
        <div className='mt-4'>
          <h6>Kết quả đã công bố</h6>
          {view.aggregate.categories.map((category) => (
            <CCard className='border mb-2' key={category.categoryId}>
              <CCardHeader>{category.categoryTitle}</CCardHeader>
              <CCardBody className='d-grid gap-2'>
                {category.rows.length === 0 ? <div className='text-muted small'>Chưa có dữ liệu.</div> : category.rows.map((row) => (
                  <div key={row.optionId} className='border rounded p-2'>
                    <strong>#{row.rank} {row.title}</strong>
                    <div className='small text-muted'>
                      {category.voteType === 'RANKED' ? `${row.score} điểm` : `${row.votes} lượt`} · {row.percentage}%
                    </div>
                  </div>
                ))}
              </CCardBody>
            </CCard>
          ))}
        </div>
      ) : null}
    </div>
  )
}

