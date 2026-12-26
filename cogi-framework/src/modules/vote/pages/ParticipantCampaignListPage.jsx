import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CBadge, CButton, CCard, CCardBody, CCardHeader, CSpinner, CTable, CTableBody, CTableDataCell, CTableHead, CTableHeaderCell, CTableRow } from '@coreui/react'
import { listMyVoteCampaigns } from '../services/voteService'
import { campaignStatusLabel } from '../utils/voteLabels'

function personalStatus(item) {
  if (item.personalStatus === 'VALID_BALLOT') return { label: 'Đã bình chọn', color: 'success', action: 'Xem phiếu' }
  if (item.personalStatus === 'RETRY_AVAILABLE') return { label: 'Được bình chọn lại', color: 'warning', action: 'Bình chọn lại' }
  if (item.personalStatus === 'INVALIDATED_NO_GRANT') return { label: 'Phiếu đã hủy', color: 'secondary', action: 'Xem phiếu' }
  if (item.personalStatus === 'DRAFT_IN_PROGRESS') return { label: 'Đang lưu nháp', color: 'primary', action: 'Tiếp tục' }
  if (item.personalStatus === 'NOT_SUBMITTED') return { label: 'Chưa bình chọn', color: 'info', action: 'Bình chọn' }
  return { label: item.canViewBallot ? 'Đã đóng - có thể xem phiếu' : 'Đã đóng', color: 'secondary', action: item.canViewBallot ? 'Xem phiếu' : 'Xem chiến dịch' }
}

export default function ParticipantCampaignListPage() {
  const navigate = useNavigate()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [rows, setRows] = useState([])

  useEffect(() => {
    listMyVoteCampaigns()
      .then((data) => setRows(Array.isArray(data) ? data : []))
      .catch((requestError) => setError(requestError?.response?.data?.error?.message || requestError?.message || 'Không thể tải chiến dịch'))
      .finally(() => setLoading(false))
  }, [])

  return (
    <div className='container-fluid py-4'>
      <CCard className='border-0 shadow-sm'>
        <CCardHeader><strong>Bình chọn dành cho tôi</strong></CCardHeader>
        <CCardBody>
          {error ? <div className='alert alert-danger'>{error}</div> : null}
          {loading ? <CSpinner size='sm' /> : (
            <CTable responsive hover>
              <CTableHead><CTableRow><CTableHeaderCell>Chiến dịch</CTableHeaderCell><CTableHeaderCell>Completion</CTableHeaderCell><CTableHeaderCell>Trạng thái chiến dịch</CTableHeaderCell><CTableHeaderCell>Trạng thái của tôi</CTableHeaderCell><CTableHeaderCell /></CTableRow></CTableHead>
              <CTableBody>
                {rows.map((row) => {
                  const personal = personalStatus(row)
                  return <CTableRow key={row.id}>
                    <CTableDataCell><strong>{row.name}</strong><div className='small text-muted'>{row.description || '-'}</div>{row.submittedAt ? <div className='small text-muted'>Gửi lúc {new Date(row.submittedAt).toLocaleString('vi-VN')}</div> : null}</CTableDataCell>
                    <CTableDataCell>{row.completionPolicy || '-'}</CTableDataCell>
                    <CTableDataCell><CBadge color={row.campaignStatus === 'OPEN' ? 'success' : 'secondary'}>{campaignStatusLabel(row.campaignStatus)}</CBadge></CTableDataCell>
                    <CTableDataCell><CBadge color={personal.color}>{personal.label}</CBadge></CTableDataCell>
                    <CTableDataCell><CButton size='sm' color={row.canSubmit || row.canRetry ? 'primary' : 'info'} variant={row.canSubmit || row.canRetry ? '' : 'outline'} onClick={() => navigate(`/vote/campaigns/${row.id}/submit`)}>{personal.action}</CButton></CTableDataCell>
                  </CTableRow>
                })}
              </CTableBody>
            </CTable>
          )}
        </CCardBody>
      </CCard>
    </div>
  )
}
