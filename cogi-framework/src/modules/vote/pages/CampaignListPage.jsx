import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CBadge, CButton, CCard, CCardBody, CCardHeader, CSpinner } from '@coreui/react'
import { listVoteCampaigns } from '../services/voteService'
import { campaignStatusLabel } from '../utils/voteLabels'

function message(error) {
  return error?.response?.data?.error?.message || error?.response?.data?.message || error?.message || 'Không thể tải chiến dịch'
}

function statusColor(status) {
  if (status === 'OPEN') return 'success'
  if (status === 'CLOSED') return 'secondary'
  return 'warning'
}

export default function CampaignListPage() {
  const navigate = useNavigate()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [campaigns, setCampaigns] = useState([])

  async function load() {
    setLoading(true)
    setError('')
    try {
      const data = await listVoteCampaigns()
      setCampaigns(Array.isArray(data) ? data : [])
    } catch (requestError) {
      setError(message(requestError))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [])

  return (
    <div className='container-fluid py-4'>
      <CCard className='border-0 shadow-sm'>
        <CCardHeader className='d-flex justify-content-between align-items-center bg-white'>
          <strong>Chiến dịch bình chọn</strong>
          <div className='d-flex gap-2'>
            <CButton size='sm' color='secondary' variant='outline' onClick={load}>Tải lại</CButton>
            <CButton size='sm' color='info' variant='outline' onClick={() => navigate('/vote/my-campaigns')}>Bình chọn của tôi</CButton>
            <CButton size='sm' color='primary' onClick={() => navigate('/vote/campaigns/create')}>Tạo chiến dịch</CButton>
          </div>
        </CCardHeader>
        <CCardBody>
          {error ? <div className='alert alert-danger'>{error}</div> : null}
          {loading ? <CSpinner size='sm' /> : (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', minWidth: 780, borderCollapse: 'collapse' }}>
                <thead>
                  <tr>
                    <th style={{ padding: 8, borderBottom: '1px solid #ddd', textAlign: 'left' }}>Tên chiến dịch</th>
                    <th style={{ padding: 8, borderBottom: '1px solid #ddd' }}>Completion policy</th>
                    <th style={{ padding: 8, borderBottom: '1px solid #ddd' }}>Người tham gia</th>
                    <th style={{ padding: 8, borderBottom: '1px solid #ddd' }}>Trạng thái</th>
                    <th style={{ padding: 8, borderBottom: '1px solid #ddd' }}>Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {campaigns.length === 0 ? (
                    <tr><td colSpan={5} style={{ padding: 12 }}>Chưa có chiến dịch nào</td></tr>
                  ) : campaigns.map((item) => (
                    <tr key={item.id}>
                      <td style={{ padding: 10, borderBottom: '1px solid #eee' }}>
                        <strong>{item.name}</strong>
                        <div className='text-muted small'>{item.description || '-'}</div>
                      </td>
                      <td style={{ padding: 10, borderBottom: '1px solid #eee' }}>{item.completionPolicy || '-'}</td>
                      <td style={{ padding: 10, borderBottom: '1px solid #eee' }}>{item.participantScopeMode === 'ALL_TENANT' ? 'Toàn bộ thành viên' : 'Danh sách được chỉ định'}</td>
                      <td style={{ padding: 10, borderBottom: '1px solid #eee' }}><CBadge color={statusColor(item.campaignStatus)}>{campaignStatusLabel(item.campaignStatus)}</CBadge></td>
                      <td style={{ padding: 10, borderBottom: '1px solid #eee' }}>
                        <CButton size='sm' color='info' variant='outline' onClick={() => navigate(`/vote/campaigns/${item.id}`)}>Quản trị</CButton>
                        {' '}
                        <CButton size='sm' color='primary' variant='outline' onClick={() => navigate(`/vote/campaigns/${item.id}/submit`)}>Bình chọn</CButton>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CCardBody>
      </CCard>
    </div>
  )
}
