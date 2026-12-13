import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import {
  CAlert,
  CBadge,
  CButton,
  CCard,
  CCardBody,
  CCol,
  CContainer,
  CRow,
  CSpinner,
} from '@coreui/react'
import {
  enterLearnerExamSession,
  listLearnerExamSessions,
} from '../services/learnerExamSessionApi'

function formatDate(value) {
  if (!value) return 'Chưa cấu hình'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? 'Chưa cấu hình' : date.toLocaleString('vi-VN')
}

function statusBadge(row, now = Date.now()) {
  if (row?.participationStatus === 'in_progress') return <CBadge color='warning'>Đang làm bài</CBadge>
  if (row?.participationStatus === 'submitted') return <CBadge color='success'>Đã nộp</CBadge>
  if (row?.participationStatus === 'retry_granted') return <CBadge color='info'>Được phép thi lại</CBadge>
  if (row?.participationStatus === 'expired') return <CBadge color='danger'>Hết thời gian</CBadge>
  if (row?.examMode === 'official' && row?.examAccessStatus === 'closed') return <CBadge color='dark'>Đã đóng thi</CBadge>
  if (row?.examMode === 'official' && row?.examAccessStatus === 'not_open') return <CBadge color='secondary'>Chờ cán bộ mở phiên</CBadge>
  if (row?.startAt && now < new Date(row.startAt).getTime()) return <CBadge color='secondary'>Sắp thi</CBadge>
  if (row?.endAt && now >= new Date(row.endAt).getTime()) return <CBadge color='dark'>Đã kết thúc</CBadge>
  if (row?.startAt && (!row.endAt || now < new Date(row.endAt).getTime())) return <CBadge color='success'>Đang trong giờ thi</CBadge>
  if (row?.status === 'draft') return <CBadge color='secondary'>Đang chuẩn bị</CBadge>
  if (row?.status === 'ready') return <CBadge color='primary'>Sẵn sàng thi</CBadge>
  return <CBadge color='secondary'>Chưa mở thi</CBadge>
}

export default function LearnerExamSessionsPage() {
  const navigate = useNavigate()
  const { tenantCode } = useParams()
  const [loading, setLoading] = useState(true)
  const [entering, setEntering] = useState('')
  const [rows, setRows] = useState([])
  const [error, setError] = useState('')
  const [now, setNow] = useState(() => Date.now())

  async function load() {
    setLoading(true)
    setError('')
    try {
      const result = await listLearnerExamSessions()
      setRows(Array.isArray(result?.data) ? result.data : Array.isArray(result) ? result : [])
    } catch (requestError) {
      setError(requestError?.response?.data?.error?.message || 'Không tải được danh sách phiên thi.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [])
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30000)
    return () => window.clearInterval(timer)
  }, [])

  async function enterSession(row) {
    setEntering(String(row.id))
    setError('')
    try {
      const result = await enterLearnerExamSession(row.documentId || row.id)
      const attemptId = result?.attempt?.documentId || result?.attempt?.id
      if (!attemptId) throw new Error('Không nhận được lượt thi')
      navigate(tenantCode
        ? `/t/${encodeURIComponent(tenantCode)}/assessment-runner/${attemptId}`
        : `/assessment-runner/${attemptId}`)
    } catch (requestError) {
      setError(requestError?.response?.data?.error?.message || requestError?.message || 'Không thể vào phiên thi.')
    } finally {
      setEntering('')
    }
  }

  return (
    <CContainer fluid className='py-4'>
      <div className='fs-4 fw-semibold mb-3'>Các phiên thi của tôi</div>
      {error ? <CAlert color='danger'>{error}</CAlert> : null}
      {loading ? <CSpinner /> : null}
      {!loading && rows.length === 0 ? <CAlert color='info'>Bạn chưa được ghi danh vào phiên thi nào.</CAlert> : null}
      <CRow className='g-3'>
        {rows.map((row) => (
          <CCol key={row.id} md={6} xl={4}>
            <CCard className='h-100'>
              <CCardBody>
                <div className='d-flex justify-content-between align-items-start gap-2 mb-3'>
                  <div>
                    <div className='small text-body-secondary'>{row.code}</div>
                    <div className='fw-semibold'>{row.name}</div>
                  </div>
                  {statusBadge(row, now)}
                </div>
                <div className='small text-body-secondary mb-1'>Môn thi</div>
                <div className='mb-2'>{row.subject?.title || row.subject?.code || '—'}</div>
                <div className='small text-body-secondary mb-1'>Đợt thi</div>
                <div className='mb-2'>{row.campaign?.name || row.campaign?.code || '—'}</div>
                <div className='small text-body-secondary mb-1'>Ca thi</div>
                <div className='mb-2'>{row.slot?.name || row.slot?.code || '—'} — {formatDate(row.slot?.startAt || row.startAt)}</div>
                <div className='small text-body-secondary mb-1'>Thời gian phiên</div>
                <div className='mb-2'>{formatDate(row.startAt)} - {formatDate(row.endAt)}</div>
                <div className='small text-body-secondary mb-1'>Thời lượng</div>
                <div className='mb-3'>{row.durationMinutes ? `${row.durationMinutes} phút` : 'Chưa cấu hình'}</div>
                <div className='small text-body-secondary mb-1'>Địa điểm / phòng</div>
                <div className='mb-2'>{row.examLocation || row.roomName || row.roomCode ? [row.examLocation, row.roomName || row.roomCode].filter(Boolean).join(' — ') : 'Chưa cập nhật'}</div>
                <div className='small text-body-secondary mb-1'>Chế độ thi</div>
                <div className='mb-3'>{row.examMode === 'practice' ? 'Thi thử (Practice)' : 'Thi chính thức'}</div>
                {row.status === 'draft' ? <CAlert color='secondary' className='py-2'>Phiên đang chuẩn bị và chưa mở thi.</CAlert> : null}
                {row.examMode === 'official' && row.examAccessStatus === 'not_open' ? <CAlert color='secondary' className='py-2'>Phiên chính thức đã chốt, đang chờ cán bộ coi thi mở phiên.</CAlert> : null}
                {row.participationStatus === 'retry_granted' ? <CAlert color='info' className='py-2'>Cán bộ coi thi đã cấp cho bạn một lượt thi mới.</CAlert> : null}
                <CButton
                  color='primary'
                  disabled={
                    entering === String(row.id)
                    || (row.status !== 'ready' && row.examMode !== 'practice')
                    || (row.examMode === 'official' && row.examAccessStatus !== 'open')
                    || row.participationStatus === 'submitted'
                    || (row.participationStatus === 'expired' && !row.retryGrantPending)
                    || (row.startAt && now < new Date(row.startAt).getTime())
                    || (row.endAt && now >= new Date(row.endAt).getTime())
                  }
                  onClick={() => enterSession(row)}
                >
                  {entering === String(row.id)
                    ? 'Đang vào...'
                    : row.participationStatus === 'in_progress'
                      ? 'Tiếp tục làm bài'
                      : row.participationStatus === 'retry_granted'
                      ? 'Vào thi lại'
                      : row.examMode === 'official' && row.examAccessStatus !== 'open'
                        ? 'Chờ mở thi'
                        : row.status === 'draft'
                        ? row.examMode === 'practice'
                          ? 'Vào thi thử'
                          : 'Chưa mở thi'
                        : 'Vào thi'}
                </CButton>
              </CCardBody>
            </CCard>
          </CCol>
        ))}
      </CRow>
    </CContainer>
  )
}
