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
  checkCampaignExamDistribution,
  distributeCampaignExams,
  verifyCampaignExamDistribution,
} from '../services/examSessionApi'

function sessionRef(row) {
  return row?.documentId || row?.id || ''
}

function distributionBadge(row) {
  if (!row) return <CBadge color='secondary'>Chưa kiểm tra</CBadge>
  const states = {
    no_forms: { color: 'secondary', label: 'Chưa có đề' },
    no_candidates: { color: 'secondary', label: 'Chưa có thí sinh' },
    unassigned: { color: 'info', label: 'Chưa phân phối' },
    partial: { color: 'warning', label: 'Đã phân phối một phần' },
    complete_provisional: { color: 'primary', label: 'Đã đủ đề – chưa chốt' },
    confirmed: { color: 'success', label: 'Đã xác nhận chính thức' },
    blocked: { color: 'danger', label: 'Có lỗi dữ liệu' },
  }
  const item = states[row.distributionState] || { color: 'secondary', label: 'Chưa xác định' }
  return <CBadge color={item.color}>{item.label}</CBadge>
}

export default function ExamDistributionTab({ campaignId, sessions = [], onOpenSession }) {
  const [slotFilter, setSlotFilter] = useState('')
  const [subjectFilter, setSubjectFilter] = useState('')
  const [sessionStatusFilter, setSessionStatusFilter] = useState('')
  const [distributionFilter, setDistributionFilter] = useState('')
  const [keyword, setKeyword] = useState('')
  const [stats, setStats] = useState({})
  const [selected, setSelected] = useState([])
  const [loading, setLoading] = useState(false)
  const [acting, setActing] = useState(false)
  const [notice, setNotice] = useState(null)
  const [detailRef, setDetailRef] = useState('')
  const [preview, setPreview] = useState(null)
  const [showConfirm, setShowConfirm] = useState(false)

  const statsByRef = useMemo(() => {
    const result = {}
    for (const row of Object.values(stats || {})) {
      if (row?.sessionDocumentId) result[String(row.sessionDocumentId)] = row
      if (row?.sessionId !== undefined) result[String(row.sessionId)] = row
      if (row?.sessionCode) result[String(row.sessionCode)] = row
    }
    return result
  }, [stats])

  const slotOptions = useMemo(() => {
    const map = new Map()
    for (const row of sessions) {
      if (row?.slot) map.set(String(row.slot.id || row.slot.documentId || ''), row.slot)
    }
    return Array.from(map.values()).filter(Boolean)
  }, [sessions])

  const subjectOptions = useMemo(() => {
    const map = new Map()
    for (const row of sessions) {
      if (row?.subject) map.set(String(row.subject.id || row.subject.documentId || ''), row.subject)
    }
    return Array.from(map.values()).filter(Boolean)
  }, [sessions])

  const filteredSessions = useMemo(() => sessions.filter((row) => {
    const stat = statsByRef[String(sessionRef(row))] || statsByRef[String(row.code)]
    const distributionState = stat?.distributionState || 'unchecked'
    return (!slotFilter || String(row?.slot?.id || row?.slot?.documentId || '') === slotFilter)
      && (!subjectFilter || String(row?.subject?.id || row?.subject?.documentId || '') === subjectFilter)
      && (!sessionStatusFilter || String(row?.status || '') === sessionStatusFilter)
      && (!distributionFilter || distributionFilter === distributionState)
      && (!keyword || `${row.code || ''} ${row.name || ''}`.toLocaleLowerCase('vi').includes(keyword.toLocaleLowerCase('vi')))
  }), [sessions, statsByRef, slotFilter, subjectFilter, sessionStatusFilter, distributionFilter, keyword])

  const selectedFilteredCount = filteredSessions.filter((row) => selected.includes(String(sessionRef(row)))).length
  const allFilteredSelected = filteredSessions.length > 0 && selectedFilteredCount === filteredSessions.length

  const refreshStats = useCallback(async (sessionIds = []) => {
    if (!campaignId) return null
    setLoading(true)
    setNotice(null)
    try {
      const result = await checkCampaignExamDistribution(campaignId, sessionIds.length ? { sessionIds } : {})
      setStats((previous) => {
        const next = { ...previous }
        for (const row of result?.sessions || []) {
          next[String(row.sessionId)] = row
        }
        return next
      })
      return result
    } catch (error) {
      setNotice({ color: 'danger', message: error?.response?.data?.error?.message || 'Không kiểm tra được điều kiện phân phối đề.' })
      return null
    } finally {
      setLoading(false)
    }
  }, [campaignId])

  useEffect(() => {
    refreshStats()
  }, [campaignId, sessions.length, refreshStats])

  function toggleSession(ref) {
    setSelected((previous) => previous.includes(ref)
      ? previous.filter((item) => item !== ref)
      : [...previous, ref])
  }

  function toggleAllFiltered() {
    const filteredRefs = filteredSessions.map((row) => String(sessionRef(row)))
    setSelected((previous) => allFilteredSelected
      ? previous.filter((item) => !filteredRefs.includes(item))
      : Array.from(new Set([...previous, ...filteredRefs])))
  }

  async function checkSelected() {
    const ids = selected.length ? selected : filteredSessions.map((row) => sessionRef(row))
    const result = await refreshStats(ids)
    if (result) {
      setNotice({
        color: result.totals?.eligibleSessions === result.totals?.sessions ? 'success' : 'warning',
        message: `Đã kiểm tra ${result.totals?.sessions || 0} phiên. Có ${result.totals?.eligibleSessions || 0} phiên đủ điều kiện phân phối dự kiến.`,
      })
    }
  }

  async function openDistributionConfirm() {
    if (!selected.length) return
    const checked = await refreshStats(selected)
    if (checked) {
      setPreview(checked)
      setShowConfirm(true)
    }
  }

  async function confirmDistribution() {
    setActing(true)
    setNotice(null)
    try {
      const result = await distributeCampaignExams(campaignId, selected)
      const totals = result?.totals || {}
      await refreshStats()
      setNotice({
        color: totals.failed ? 'warning' : 'success',
        message: `Phân phối xong: ${totals.newlyAssigned || 0} đề mới, ${totals.successful || 0} phiên thành công, ${totals.skipped || 0} phiên bị bỏ qua, ${totals.failed || 0} phiên thất bại.`,
      })
      setShowConfirm(false)
      setPreview(null)
    } catch (error) {
      setNotice({ color: 'danger', message: error?.response?.data?.error?.message || 'Không phân phối được đề.' })
    } finally {
      setActing(false)
    }
  }

  async function verifySelected() {
    if (!selected.length) return
    setActing(true)
    try {
      const result = await verifyCampaignExamDistribution(campaignId, selected)
      await refreshStats()
      const blocked = result?.sessions?.filter((row) => row.errors?.length).length || 0
      setNotice({
        color: blocked ? 'warning' : 'success',
        message: blocked
          ? `Đối soát hoàn tất; ${blocked} phiên có vấn đề cần xử lý.`
          : `Đối soát hoàn tất ${result?.sessions?.length || 0} phiên, database không bị thay đổi.`,
      })
    } catch (error) {
      setNotice({ color: 'danger', message: error?.response?.data?.error?.message || 'Không đối soát được phân phối.' })
    } finally {
      setActing(false)
    }
  }

  return (
    <CCard>
      <CCardBody>
        {notice ? <CAlert color={notice.color} className='mb-3'>{notice.message}</CAlert> : null}
        <div className='row g-3 mb-3'>
          <div className='col-md-2'>
            <CFormLabel>Ca thi</CFormLabel>
            <CFormSelect value={slotFilter} onChange={(event) => setSlotFilter(event.target.value)}>
              <option value=''>Tất cả</option>
              {slotOptions.map((slot) => <option key={slot.id || slot.documentId} value={String(slot.id || slot.documentId)}>{slot.code || slot.name}</option>)}
            </CFormSelect>
          </div>
          <div className='col-md-2'>
            <CFormLabel>Môn thi</CFormLabel>
            <CFormSelect value={subjectFilter} onChange={(event) => setSubjectFilter(event.target.value)}>
              <option value=''>Tất cả</option>
              {subjectOptions.map((subject) => <option key={subject.id || subject.documentId} value={String(subject.id || subject.documentId)}>{subject.code || subject.title || subject.name}</option>)}
            </CFormSelect>
          </div>
          <div className='col-md-2'>
            <CFormLabel>Trạng thái phiên</CFormLabel>
            <CFormSelect value={sessionStatusFilter} onChange={(event) => setSessionStatusFilter(event.target.value)}>
              <option value=''>Tất cả</option>
              <option value='draft'>Bản nháp</option>
              <option value='ready'>Sẵn sàng</option>
            </CFormSelect>
          </div>
          <div className='col-md-2'>
            <CFormLabel>Trạng thái phân phối</CFormLabel>
            <CFormSelect value={distributionFilter} onChange={(event) => setDistributionFilter(event.target.value)}>
              <option value=''>Tất cả</option>
              <option value='unassigned'>Chưa phân phối</option>
              <option value='partial'>Phân phối một phần</option>
              <option value='complete_provisional'>Đã đủ đề – chưa chốt</option>
              <option value='confirmed'>Đã xác nhận chính thức</option>
              <option value='no_forms'>Chưa có đề</option>
              <option value='no_candidates'>Chưa có thí sinh</option>
              <option value='blocked'>Bị chặn</option>
            </CFormSelect>
          </div>
          <div className='col-md-4'>
            <CFormLabel>Tìm phiên</CFormLabel>
            <CFormInput value={keyword} onChange={(event) => setKeyword(event.target.value)} placeholder='Mã hoặc tên phiên' />
          </div>
        </div>

        <div className='d-flex justify-content-between align-items-center gap-2 flex-wrap mb-3'>
          <div className='small text-medium-emphasis'>
            Đã chọn {selected.length} phiên trong số {sessions.length} phiên đã tải; danh sách hiện lọc {filteredSessions.length} phiên.
          </div>
          <div className='d-flex gap-2 flex-wrap'>
            <CButton size='sm' color='secondary' variant='outline' onClick={checkSelected} disabled={loading || acting}>Kiểm tra điều kiện</CButton>
            <CButton size='sm' color='secondary' variant='outline' onClick={verifySelected} disabled={acting || !selected.length}>Kiểm tra phân phối</CButton>
            <CButton size='sm' color='primary' onClick={openDistributionConfirm} disabled={loading || acting || !selected.length}>Phân phối đề</CButton>
          </div>
        </div>

        <CTable responsive hover align='middle'>
          <CTableHead>
            <CTableRow>
              <CTableHeaderCell>
                <CFormCheck checked={allFilteredSelected} onChange={toggleAllFiltered} aria-label='Chọn tất cả phiên trong danh sách đã lọc' />
              </CTableHeaderCell>
              <CTableHeaderCell>Mã phiên</CTableHeaderCell>
              <CTableHeaderCell>Tên phiên</CTableHeaderCell>
              <CTableHeaderCell>Ca thi</CTableHeaderCell>
              <CTableHeaderCell>Môn thi</CTableHeaderCell>
              <CTableHeaderCell>Đề đã chọn</CTableHeaderCell>
              <CTableHeaderCell>Đề đã chốt</CTableHeaderCell>
              <CTableHeaderCell>Thí sinh hợp lệ</CTableHeaderCell>
              <CTableHeaderCell>Đã phân phối</CTableHeaderCell>
              <CTableHeaderCell>Chưa phân phối</CTableHeaderCell>
              <CTableHeaderCell>Trạng thái / điều kiện</CTableHeaderCell>
              <CTableHeaderCell>Thao tác</CTableHeaderCell>
            </CTableRow>
          </CTableHead>
          <CTableBody>
            {filteredSessions.length === 0 ? (
              <CTableRow>              <CTableDataCell colSpan={12} className='text-center text-medium-emphasis'>Không có phiên phù hợp bộ lọc</CTableDataCell></CTableRow>
            ) : null}
            {filteredSessions.map((session) => {
              const ref = String(sessionRef(session))
              const stat = statsByRef[ref] || statsByRef[String(session.code)]
              return (
                <CTableRow key={ref}>
                  <CTableDataCell><CFormCheck checked={selected.includes(ref)} onChange={() => toggleSession(ref)} aria-label={`Chọn phiên ${session.code}`} /></CTableDataCell>
                  <CTableDataCell>{session.code}</CTableDataCell>
                  <CTableDataCell>{session.name}</CTableDataCell>
                  <CTableDataCell>{session.slot?.code || session.slot?.name || '—'}</CTableDataCell>
                  <CTableDataCell>{session.subject?.code || session.subject?.title || '—'}</CTableDataCell>
                  <CTableDataCell>{stat?.selectedExamForms ?? 0}</CTableDataCell>
                  <CTableDataCell>{stat?.lockedExamForms ?? 0}</CTableDataCell>
                  <CTableDataCell>{stat?.eligibleCandidates ?? 0}</CTableDataCell>
                  <CTableDataCell>{stat?.alreadyAssigned ?? 0}</CTableDataCell>
                  <CTableDataCell>{stat?.unassigned ?? 0}</CTableDataCell>
                  <CTableDataCell>
                    {distributionBadge(stat)}
                    {detailRef === ref && stat?.errors?.length ? (
                      <ul className='small text-danger mt-2 mb-0 ps-3'>
                        {stat.errors.map((item) => <li key={item}>{item}</li>)}
                      </ul>
                    ) : null}
                    {detailRef === ref && stat?.warnings?.length ? (
                      <ul className='small text-warning mt-2 mb-0 ps-3'>
                        {stat.warnings.map((item) => <li key={item}>{item}</li>)}
                      </ul>
                    ) : null}
                  </CTableDataCell>
                  <CTableDataCell>
                    <div className='d-flex gap-2'>
                      <CButton size='sm' color='secondary' variant='outline' onClick={() => setDetailRef(detailRef === ref ? '' : ref)}>Điều kiện</CButton>
                      <CButton size='sm' color='secondary' variant='outline' onClick={() => onOpenSession?.(session)}>Chi tiết</CButton>
                    </div>
                  </CTableDataCell>
                </CTableRow>
              )
            })}
          </CTableBody>
        </CTable>
      </CCardBody>

      <CModal visible={showConfirm} backdrop='static' onClose={() => !acting && setShowConfirm(false)} alignment='center' size='lg'>
        <CModalHeader><CModalTitle>Xác nhận phân phối đề</CModalTitle></CModalHeader>
        <CModalBody>
          <p>Thao tác này chỉ phân phối dự kiến cho thí sinh chưa có đề. Các đề đã phân phối trước đó được giữ nguyên. Phiên không được chốt và không chuyển sang trạng thái ready.</p>
          <div><strong>Phiên đã chọn:</strong> {selected.length}</div>
          <div><strong>Phiên đủ điều kiện:</strong> {preview?.totals?.eligibleSessions || 0}</div>
          <div><strong>Phiên không đủ điều kiện:</strong> {Math.max(0, (preview?.totals?.sessions || 0) - (preview?.totals?.eligibleSessions || 0))}</div>
          <div><strong>Thí sinh đã có đề:</strong> {preview?.totals?.alreadyAssigned || 0}</div>
          <div><strong>Thí sinh còn thiếu đề:</strong> {preview?.totals?.unassigned || 0}</div>
          {preview?.sessions?.filter((row) => row.errors?.length).map((row) => (
            <CAlert color='danger' className='mt-3 mb-0' key={row.sessionId}>
              <strong>{row.sessionCode}:</strong> {row.errors.join('; ')}
            </CAlert>
          ))}
        </CModalBody>
        <CModalFooter>
          <CButton color='secondary' variant='outline' disabled={acting} onClick={() => setShowConfirm(false)}>Hủy</CButton>
          <CButton color='primary' disabled={acting || !preview?.totals?.eligibleSessions} onClick={confirmDistribution}>
            {acting ? 'Đang phân phối...' : 'Xác nhận phân phối'}
          </CButton>
        </CModalFooter>
      </CModal>
    </CCard>
  )
}
