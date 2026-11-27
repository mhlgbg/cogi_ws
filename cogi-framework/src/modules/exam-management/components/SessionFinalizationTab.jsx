import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  CAlert,
  CBadge,
  CButton,
  CCard,
  CCardBody,
  CFormCheck,
  CFormInput,
  CFormLabel,
  CFormSelect,
  CModal,
  CModalBody,
  CModalFooter,
  CModalHeader,
  CModalTitle,
  CTable,
  CTableBody,
  CTableDataCell,
  CTableHead,
  CTableHeaderCell,
  CTableRow,
} from '@coreui/react'
import {
  checkCampaignSessionFinalization,
  finalizeCampaignPreparedSessions,
  openCampaignExams,
  closeCampaignExams,
  openExamPrecheckByCampaign,
} from '../services/examSessionApi'

function refOf(row) {
  return String(row?.documentId || row?.id || '')
}

export default function SessionFinalizationTab({ campaignId, sessions = [], onOpenSession, onRefreshSessions }) {
  const [slotFilter, setSlotFilter] = useState('')
  const [subjectFilter, setSubjectFilter] = useState('')
  const [sessionStatusFilter, setSessionStatusFilter] = useState('')
  const [keyword, setKeyword] = useState('')
  const [selected, setSelected] = useState([])
  const [checks, setChecks] = useState({})
  const [openChecks, setOpenChecks] = useState({})
  const [loading, setLoading] = useState(false)
  const [acting, setActing] = useState(false)
  const [notice, setNotice] = useState(null)
  const [detailRef, setDetailRef] = useState('')
  const [preview, setPreview] = useState(null)
  const [showConfirm, setShowConfirm] = useState(false)

  const refreshChecks = useCallback(async (sessionIds = []) => {
    if (!campaignId) return null
    setLoading(true)
    setNotice(null)
    try {
      const selectedRows = sessionIds.length
        ? sessions.filter((row) => sessionIds.includes(refOf(row)))
        : sessions
      const draftRefs = selectedRows
        .filter((row) => String(row.status || '').toLowerCase() === 'draft')
        .map(refOf)
        .filter(Boolean)
      const readyRefs = selectedRows
        .filter((row) => String(row.status || '').toLowerCase() === 'ready')
        .map(refOf)
        .filter(Boolean)

      const [finalizationResult, openResult] = await Promise.all([
        draftRefs.length
          ? checkCampaignSessionFinalization(campaignId, draftRefs)
          : Promise.resolve({ sessions: [], totals: {} }),
        readyRefs.length
          ? openExamPrecheckByCampaign(campaignId, readyRefs)
          : Promise.resolve({ sessions: [], totals: {} }),
      ])

      setChecks((previous) => {
        const next = { ...previous }
        for (const row of finalizationResult?.sessions || []) {
          next[String(row.sessionId)] = row
          if (row.sessionDocumentId) next[String(row.sessionDocumentId)] = row
        }
        return next
      })
      setOpenChecks((previous) => {
        const next = { ...previous }
        for (const row of openResult?.sessions || []) {
          next[String(row.sessionId)] = row
          if (row.sessionDocumentId) next[String(row.sessionDocumentId)] = row
        }
        return next
      })
      return { finalization: finalizationResult, open: openResult }
    } catch (error) {
      setNotice({ color: 'danger', message: error?.response?.data?.error?.message || 'Không kiểm tra được điều kiện chốt phiên.' })
      return null
    } finally {
      setLoading(false)
    }
  }, [campaignId, sessions])

  useEffect(() => {
    refreshChecks(sessions.map(refOf).filter(Boolean))
  }, [campaignId, sessions, refreshChecks])

  const slots = useMemo(() => {
    const map = new Map()
    sessions.forEach((row) => row.slot && map.set(String(row.slot.id || row.slot.documentId), row.slot))
    return Array.from(map.values())
  }, [sessions])
  const subjects = useMemo(() => {
    const map = new Map()
    sessions.forEach((row) => row.subject && map.set(String(row.subject.id || row.subject.documentId), row.subject))
    return Array.from(map.values())
  }, [sessions])
  const filtered = useMemo(() => sessions.filter((row) =>
    (!slotFilter || String(row.slot?.id || row.slot?.documentId || '') === slotFilter)
    && (!subjectFilter || String(row.subject?.id || row.subject?.documentId || '') === subjectFilter)
    && (!sessionStatusFilter || String(row.status || '') === sessionStatusFilter)
    && (!keyword || `${row.code || ''} ${row.name || ''}`.toLocaleLowerCase('vi').includes(keyword.toLocaleLowerCase('vi')))
  ), [sessions, slotFilter, subjectFilter, sessionStatusFilter, keyword])

  const allFilteredSelected = filtered.length > 0
    && filtered.every((row) => selected.includes(refOf(row)))

  function toggleAll() {
    const refs = filtered.map(refOf)
    setSelected((current) => allFilteredSelected
      ? current.filter((ref) => !refs.includes(ref))
      : Array.from(new Set([...current, ...refs])))
  }

  async function checkSelected() {
    const ids = selected.length ? selected : filtered.map(refOf)
    const result = await refreshChecks(ids)
    if (result) {
      const draftTotals = result.finalization?.totals || {}
      const openTotals = result.open?.totals || {}
      const parts = []
      if ((draftTotals.sessions || 0) > 0) {
        parts.push(`Chốt: ${draftTotals.eligibleSessions || 0}/${draftTotals.sessions || 0} phiên đủ điều kiện`)
      }
      if ((openTotals.sessions || 0) > 0) {
        parts.push(`Mở thi: ${openTotals.canOpen ?? openTotals.eligibleSessions ?? 0}/${openTotals.sessions || 0} phiên đủ điều kiện`)
      }
      setNotice({
        color: 'success',
        message: parts.join('. ') || 'Đã kiểm tra các phiên đã chọn.',
      })
    }
  }

  async function openConfirm() {
    if (!selected.length) return
    const draftRefs = selected.filter((ref) => {
      const row = sessions.find((item) => refOf(item) === ref)
      return String(row?.status || '').toLowerCase() === 'draft'
    })
    if (!draftRefs.length) {
      setNotice({ color: 'secondary', message: 'Chỉ phiên nháp mới có thể chốt.' })
      return
    }
    const result = await refreshChecks(draftRefs)
    if (result) {
      setPreview(result)
      setShowConfirm(true)
    }
  }

  async function finalizeSelected() {
    setActing(true)
    setNotice(null)
    try {
      const result = await finalizeCampaignPreparedSessions(campaignId, selected)
      await refreshChecks()
      if (typeof onRefreshSessions === 'function') await onRefreshSessions()
      if (result?.sessions?.length) {
        const perSession = result.sessions.map((row) =>
          row.status === 'success'
            ? `${row.sessionCode}: Chốt thành công`
            : `${row.sessionCode}: ${row.errors?.join('; ') || 'Không thể chốt phiên'}`
        )
        setNotice({
          color: result?.totals?.failed ? 'warning' : 'success',
          message: `Chốt xong: ${perSession.join(' | ')}`,
        })
      } else {
        setNotice({
          color: result?.totals?.failed ? 'warning' : 'success',
          message: `Chốt xong: ${result?.totals?.successful || 0} phiên thành công, ${result?.totals?.failed || 0} phiên thất bại.`,
        })
      }
      setShowConfirm(false)
      setPreview(null)
    } catch (error) {
      setNotice({ color: 'danger', message: error?.response?.data?.error?.message || 'Không chốt được các phiên đã chọn.' })
    } finally {
      setActing(false)
    }
  }

  async function openSelected() {
    if (!selected.length) return
    const readyRefs = selected.filter((ref) => {
      const row = sessions.find((item) => refOf(item) === ref)
      return String(row?.status || '').toLowerCase() === 'ready'
        && String(row?.settings?.examAccessStatus || '').toLowerCase() !== 'closed'
    })
    if (!readyRefs.length) {
      setNotice({ color: 'secondary', message: 'Chỉ phiên đã chốt, chưa đóng mới có thể mở thi.' })
      return
    }
    if (!window.confirm('Mở thi chính thức cho các phiên đã chọn? Thao tác chỉ ảnh hưởng các phiên được chọn.')) return
    setActing(true)
    setNotice(null)
    try {
      const result = await openCampaignExams(campaignId, readyRefs)
      const failedDetails = (result?.sessions || [])
        .filter((row) => row.status === 'failed')
        .map((row) => `${row.sessionCode || row.sessionDocumentId || 'Phiên'}: ${(row.errors || []).join('; ')}`)
      setNotice({
        color: result?.totals?.failed ? 'warning' : 'success',
        message: result?.totals?.failed
          ? `Mở thi: ${result?.totals?.successful || 0} phiên thành công, ${result?.totals?.failed || 0} phiên thất bại.${failedDetails.length ? ` ${failedDetails.join(' | ')}` : ''}`
          : `Mở thi: ${result?.totals?.successful || 0} phiên thành công.`,
      })
      await refreshChecks()
      if (typeof onRefreshSessions === 'function') await onRefreshSessions()
    } catch (error) {
      setNotice({ color: 'danger', message: error?.response?.data?.error?.message || 'Không mở được các phiên đã chọn.' })
    } finally {
      setActing(false)
    }
  }

  async function closeSelected() {
    if (!selected.length) return
    const readyRefs = selected.filter((ref) => {
      const row = sessions.find((item) => refOf(item) === ref)
      return String(row?.status || '').toLowerCase() === 'ready'
    })
    if (!readyRefs.length) {
      setNotice({ color: 'secondary', message: 'Chỉ phiên đã chốt mới có thể đóng tiếp nhận.' })
      return
    }
    if (!window.confirm('Đóng tiếp nhận lượt thi mới cho các phiên đã chọn? Các bài đang làm sẽ giữ deadline hiện có.')) return
    setActing(true)
    setNotice(null)
    try {
      const result = await closeCampaignExams(campaignId, readyRefs)
      const failedDetails = (result?.sessions || [])
        .filter((row) => row.status === 'failed')
        .map((row) => `${row.sessionCode || row.sessionDocumentId || 'Phiên'}: ${(row.errors || []).join('; ')}`)
      setNotice({
        color: result?.totals?.failed ? 'warning' : 'success',
        message: result?.totals?.failed
          ? `Đóng thi: ${result?.totals?.successful || 0} phiên thành công, ${result?.totals?.failed || 0} phiên thất bại.${failedDetails.length ? ` ${failedDetails.join(' | ')}` : ''}`
          : `Đóng thi: ${result?.totals?.successful || 0} phiên thành công.`,
      })
      await refreshChecks()
      if (typeof onRefreshSessions === 'function') await onRefreshSessions()
    } catch (error) {
      setNotice({ color: 'danger', message: error?.response?.data?.error?.message || 'Không đóng được các phiên đã chọn.' })
    } finally {
      setActing(false)
    }
  }

  return (
    <CCard>
      <CCardBody>
        {notice ? <CAlert color={notice.color} className='mb-3'>{notice.message}</CAlert> : null}
        <div className='row g-3 mb-3'>
          <div className='col-md-3'>
            <CFormLabel>Ca thi</CFormLabel>
            <CFormSelect value={slotFilter} onChange={(event) => setSlotFilter(event.target.value)}>
              <option value=''>Tất cả</option>
              {slots.map((slot) => <option key={slot.id || slot.documentId} value={String(slot.id || slot.documentId)}>{slot.code || slot.name}</option>)}
            </CFormSelect>
          </div>
          <div className='col-md-3'>
            <CFormLabel>Môn thi</CFormLabel>
            <CFormSelect value={subjectFilter} onChange={(event) => setSubjectFilter(event.target.value)}>
              <option value=''>Tất cả</option>
              {subjects.map((subject) => <option key={subject.id || subject.documentId} value={String(subject.id || subject.documentId)}>{subject.code || subject.title}</option>)}
            </CFormSelect>
          </div>
          <div className='col-md-3'>
            <CFormLabel>Trạng thái phiên</CFormLabel>
            <CFormSelect value={sessionStatusFilter} onChange={(event) => setSessionStatusFilter(event.target.value)}>
              <option value=''>Tất cả</option>
              <option value='draft'>Nháp</option>
              <option value='ready'>Sẵn sàng</option>
            </CFormSelect>
          </div>
          <div className='col-md-3'>
            <CFormLabel>Tìm phiên</CFormLabel>
            <CFormInput value={keyword} onChange={(event) => setKeyword(event.target.value)} placeholder='Mã hoặc tên phiên' />
          </div>
        </div>
        <div className='d-flex justify-content-between align-items-center gap-2 flex-wrap mb-3'>
          <div className='small text-medium-emphasis'>Đã chọn {selected.length} phiên.</div>
          <div className='d-flex gap-2'>
            <CButton size='sm' color='secondary' variant='outline' onClick={checkSelected} disabled={loading || acting}>Kiểm tra điều kiện chốt</CButton>
            <CButton
              size='sm'
              color='success'
              onClick={openConfirm}
              disabled={loading || acting || !selected.length || !selected.some((ref) => String(sessions.find((item) => refOf(item) === ref)?.status || '').toLowerCase() === 'draft')}
            >
              Chốt phiên thi
            </CButton>
            <CButton
              size='sm'
              color='primary'
              onClick={openSelected}
              disabled={acting || !selected.length || !selected.some((ref) => String(sessions.find((item) => refOf(item) === ref)?.status || '').toLowerCase() === 'ready')}
            >
              Mở thi
            </CButton>
            <CButton
              size='sm'
              color='danger'
              variant='outline'
              onClick={closeSelected}
              disabled={acting || !selected.length || !selected.some((ref) => String(sessions.find((item) => refOf(item) === ref)?.status || '').toLowerCase() === 'ready')}
            >
              Đóng tiếp nhận
            </CButton>
          </div>
        </div>
        <CTable responsive hover>
          <CTableHead>
            <CTableRow>
              <CTableHeaderCell><CFormCheck checked={allFilteredSelected} onChange={toggleAll} /></CTableHeaderCell>
              <CTableHeaderCell>Mã phiên</CTableHeaderCell>
              <CTableHeaderCell>Tên phiên</CTableHeaderCell>
              <CTableHeaderCell>Ca thi</CTableHeaderCell>
              <CTableHeaderCell>Môn thi</CTableHeaderCell>
              <CTableHeaderCell>Số đề</CTableHeaderCell>
              <CTableHeaderCell>Thí sinh hợp lệ</CTableHeaderCell>
              <CTableHeaderCell>Đã phân phối</CTableHeaderCell>
              <CTableHeaderCell>Còn thiếu</CTableHeaderCell>
              <CTableHeaderCell>Trạng thái kiểm tra</CTableHeaderCell>
              <CTableHeaderCell>Trạng thái phiên</CTableHeaderCell>
              <CTableHeaderCell>Thao tác</CTableHeaderCell>
            </CTableRow>
          </CTableHead>
          <CTableBody>
            {filtered.map((row) => {
              const ref = refOf(row)
              const isReady = String(row.status || '').toLowerCase() === 'ready'
              const check = isReady
                ? (openChecks[ref] || openChecks[String(row.id)])
                : (checks[ref] || checks[String(row.id)])
              const accessStatus = String(row.settings?.examAccessStatus || '').toLowerCase()
              return (
                <CTableRow key={ref}>
                  <CTableDataCell><CFormCheck checked={selected.includes(ref)} onChange={() => setSelected((current) => current.includes(ref) ? current.filter((item) => item !== ref) : [...current, ref])} /></CTableDataCell>
                  <CTableDataCell>{row.code}</CTableDataCell>
                  <CTableDataCell>{row.name}</CTableDataCell>
                  <CTableDataCell>{row.slot?.code || row.slot?.name || '—'}</CTableDataCell>
                  <CTableDataCell>{row.subject?.code || row.subject?.title || '—'}</CTableDataCell>
                  <CTableDataCell>{check?.examForms ?? check?.lockedExamForms ?? check?.totalExamForms ?? 0}</CTableDataCell>
                  <CTableDataCell>{check?.eligibleCandidates ?? 0}</CTableDataCell>
                  <CTableDataCell>{check?.alreadyAssigned ?? check?.confirmedAssignments ?? 0}</CTableDataCell>
                  <CTableDataCell>{check?.missingAssignments ?? (isReady ? 0 : 0)}</CTableDataCell>
                  <CTableDataCell>
                    {isReady ? (
                      check
                        ? <CBadge color={check.canOpen ? 'success' : 'danger'}>{check.canOpen ? 'Đủ điều kiện mở thi' : 'Có lỗi mở thi'}</CBadge>
                        : <CBadge color='secondary'>Chưa kiểm tra mở thi</CBadge>
                    ) : (
                      check
                        ? <CBadge color={check.canFinalize ? 'success' : 'danger'}>{check.canFinalize ? 'Đủ điều kiện chốt' : 'Có lỗi chốt'}</CBadge>
                        : <CBadge color='secondary'>Chưa kiểm tra chốt</CBadge>
                    )}
                    {detailRef === ref && check?.errors?.length ? (
                      <ul className='small text-danger mt-2 mb-0 ps-3'>{check.errors.map((item) => <li key={item}>{item}</li>)}</ul>
                    ) : null}
                    {detailRef === ref && check?.warnings?.length ? (
                      <ul className='small text-warning mt-2 mb-0 ps-3'>{check.warnings.map((item) => <li key={item}>{item}</li>)}</ul>
                    ) : null}
                  </CTableDataCell>
                  <CTableDataCell>
                    <div>
                      {isReady
                        ? 'Đã chốt'
                        : 'Nháp'}
                    </div>
                    {row.settings?.examMode === 'official' ? (
                      <CBadge color={accessStatus === 'open' ? 'success' : accessStatus === 'closed' ? 'dark' : 'secondary'}>
                        {accessStatus === 'open'
                          ? 'Đang mở thi'
                          : accessStatus === 'closed'
                            ? 'Đã đóng tiếp nhận'
                            : 'Chưa mở thi'}
                      </CBadge>
                    ) : null}
                  </CTableDataCell>
                  <CTableDataCell>
                    <div className='d-flex gap-2'>
                      <CButton size='sm' variant='outline' color='secondary' onClick={() => setDetailRef(detailRef === ref ? '' : ref)}>Chi tiết</CButton>
                      <CButton size='sm' variant='outline' color='secondary' onClick={() => onOpenSession?.(row)}>Xem phiên</CButton>
                    </div>
                  </CTableDataCell>
                </CTableRow>
              )
            })}
          </CTableBody>
        </CTable>
      </CCardBody>
      <CModal visible={showConfirm} backdrop='static' onClose={() => !acting && setShowConfirm(false)} alignment='center' size='lg'>
        <CModalHeader><CModalTitle>Xác nhận chốt phiên thi</CModalTitle></CModalHeader>
        <CModalBody>
          <p>Chốt sẽ khóa snapshot, xác nhận assignment dự kiến và chuyển phiên đủ điều kiện sang ready.</p>
          <div><strong>Phiên được chọn:</strong> {selected.length}</div>
          <div><strong>Phiên đủ điều kiện:</strong> {preview?.totals?.eligibleSessions || 0}</div>
          <div><strong>Phiên có lỗi:</strong> {preview?.totals?.blockedSessions || 0}</div>
          <div><strong>Số đề sẽ khóa:</strong> {preview?.totals?.examForms || 0}</div>
          <div><strong>Assignment sẽ xác nhận:</strong> {preview?.totals?.alreadyAssigned || 0}</div>
          {preview?.sessions?.filter((row) => row.errors?.length).map((row) => (
            <CAlert color='danger' className='mt-3 mb-0' key={row.sessionId}>
              <strong>{row.sessionCode}:</strong> {row.errors.join('; ')}
            </CAlert>
          ))}
        </CModalBody>
        <CModalFooter>
          <CButton color='secondary' variant='outline' disabled={acting} onClick={() => setShowConfirm(false)}>Hủy</CButton>
          <CButton color='success' disabled={acting || !preview?.totals?.eligibleSessions} onClick={finalizeSelected}>
            {acting ? 'Đang chốt...' : 'Xác nhận chốt'}
          </CButton>
        </CModalFooter>
      </CModal>
    </CCard>
  )
}
