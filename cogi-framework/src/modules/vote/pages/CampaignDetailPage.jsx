import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  CBadge,
  CButton,
  CCard,
  CCardBody,
  CCardHeader,
  CForm,
  CFormCheck,
  CFormInput,
  CFormLabel,
  CFormSelect,
  CFormTextarea,
  CNav,
  CNavItem,
  CNavLink,
  CSpinner,
  CTable,
  CTableBody,
  CTableDataCell,
  CTableHead,
  CTableHeaderCell,
  CTableRow,
} from '@coreui/react'
import {
  addVoteManager,
  addVoteOption,
  addVoteParticipant,
  closeVoteCampaign,
  deleteVoteOption,
  exportVoteCampaign,
  getVoteAuditLogs,
  getVoteCampaignDetail,
  getVoteResults,
  getVoteTenantUsers,
  grantVoteRetry,
  invalidateVoteBallot,
  listVoteBallots,
  openVoteCampaign,
  removeVoteManager,
  removeVoteParticipant,
  revokeVoteRetry,
  updateVoteCampaign,
  updateVoteOption,
} from '../services/voteService'
import { uploadTenantStorageFile } from '../../content-management/services/tenantStorageService'
import { ballotStatusColor, ballotStatusLabel, campaignStatusLabel, retryGrantStatusLabel, voteTypeLabel } from '../utils/voteLabels'
import VotePreviewModal from '../components/VotePreviewModal'

const TABS = [
  ['overview', 'Tổng quan'],
  ['configuration', 'Cấu hình'],
  ['options', 'Đối tượng bình chọn'],
  ['participants', 'Người tham gia'],
  ['managers', 'Quản trị viên'],
  ['ballots', 'Phiếu bình chọn'],
  ['results', 'Kết quả'],
  ['audit', 'Nhật ký hoạt động'],
]

function message(error, fallback) {
  return error?.response?.data?.error?.message || error?.response?.data?.message || error?.message || fallback
}

function displayUser(user) {
  return user?.fullName || user?.username || user?.email || `User #${user?.id || ''}`
}

function localDateTime(value) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}

export default function CampaignDetailPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const activeTab = TABS.some(([key]) => key === searchParams.get('tab')) ? searchParams.get('tab') : 'overview'
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [data, setData] = useState(null)
  const [users, setUsers] = useState([])
  const [optionForm, setOptionForm] = useState({ title: '', description: '', displayOrder: '', imageFile: null, imageAssetId: null })
  const [editingOptionId, setEditingOptionId] = useState(null)
  const [participantUserId, setParticipantUserId] = useState('')
  const [managerUserId, setManagerUserId] = useState('')
  const [ballotData, setBallotData] = useState({ ballots: [], grants: [] })
  const [results, setResults] = useState(null)
  const [auditLogs, setAuditLogs] = useState([])
  const [config, setConfig] = useState(null)
  const [previewVisible, setPreviewVisible] = useState(false)

  const userMap = useMemo(() => new Map(users.map((user) => [Number(user.id), user])), [users])

  function setTab(tab) {
    const next = new URLSearchParams(searchParams)
    next.set('tab', tab)
    setSearchParams(next)
  }

  async function loadCore() {
    setLoading(true)
    setError('')
    try {
      const next = await getVoteCampaignDetail(id)
      setData(next)
      setConfig({
        name: next.campaign.name,
        description: next.campaign.description || '',
        voteType: next.campaign.voteType,
        participantScopeMode: next.campaign.participantScopeMode,
        minSelections: next.campaign.minSelections ?? '',
        maxSelections: next.campaign.maxSelections ?? '',
        rankCount: next.campaign.rankCount ?? '',
        rankScoreConfig: JSON.stringify(next.campaign.rankScoreConfig || {}),
        startAt: localDateTime(next.campaign.startAt),
        endAt: localDateTime(next.campaign.endAt),
        resultPublished: Boolean(next.campaign.resultPublished),
        identityDetailPublished: Boolean(next.campaign.identityDetailPublished),
      })
    } catch (requestError) {
      setError(message(requestError, 'Không thể tải chiến dịch'))
    } finally {
      setLoading(false)
    }
  }

  async function loadUsers() {
    const rows = await getVoteTenantUsers(id)
    setUsers(Array.isArray(rows) ? rows : [])
  }

  async function loadTabData(tab) {
    if (!id) return
    try {
      if (['participants', 'managers'].includes(tab)) await loadUsers()
      if (tab === 'ballots') setBallotData(await listVoteBallots(id))
      if (tab === 'results') setResults(await getVoteResults(id))
      if (tab === 'audit') setAuditLogs(await getVoteAuditLogs(id))
    } catch (requestError) {
      setError(message(requestError, 'Không thể tải dữ liệu tab'))
    }
  }

  useEffect(() => { loadCore() }, [id])
  useEffect(() => { loadTabData(activeTab) }, [activeTab, id])

  async function perform(action, successMessage, options = {}) {
    setBusy(true)
    setError('')
    setSuccess('')
    try {
      await action()
      setSuccess(successMessage)
      if (options.core !== false) await loadCore()
      if (options.tab !== false) await loadTabData(activeTab)
    } catch (requestError) {
      setError(message(requestError, 'Thao tác thất bại'))
    } finally {
      setBusy(false)
    }
  }

  async function saveConfig(event) {
    event.preventDefault()
    let rankScoreConfig = config.rankScoreConfig
    if (config.voteType === 'RANKED') {
      try { rankScoreConfig = JSON.parse(config.rankScoreConfig) } catch { setError('Cấu hình điểm xếp hạng phải là JSON hợp lệ'); return }
    } else {
      rankScoreConfig = null
    }
    await perform(() => updateVoteCampaign(id, { ...config, rankScoreConfig }), 'Đã lưu cấu hình')
  }

  function editOption(option) {
    setEditingOptionId(option.id)
    setOptionForm({
      title: option.title || '',
      description: option.description || '',
      displayOrder: option.displayOrder ?? '',
      imageFile: null,
      imageAssetId: option.imageAssetId || null,
    })
  }

  async function saveOption(event) {
    event.preventDefault()
    await perform(async () => {
      let imageAssetId = optionForm.imageAssetId
      if (optionForm.imageFile) {
        const asset = await uploadTenantStorageFile({
          file: optionForm.imageFile,
          moduleKey: 'vote-option',
          featureKey: 'vote.campaign.manage',
          entityType: 'vote-option',
          entityId: editingOptionId ? String(editingOptionId) : String(id),
          isPublic: true,
        })
        imageAssetId = asset?.id
      }
      const payload = {
        title: optionForm.title,
        description: optionForm.description,
        displayOrder: optionForm.displayOrder,
        imageAssetId,
      }
      if (editingOptionId) await updateVoteOption(id, editingOptionId, payload)
      else await addVoteOption(id, payload)
      setEditingOptionId(null)
      setOptionForm({ title: '', description: '', displayOrder: '', imageFile: null, imageAssetId: null })
    }, editingOptionId ? 'Đã cập nhật đối tượng' : 'Đã thêm đối tượng')
  }

  async function exportExcel() {
    setBusy(true)
    setError('')
    try {
      const blob = await exportVoteCampaign(id)
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = `vote-campaign-${id}.xlsx`
      anchor.click()
      URL.revokeObjectURL(url)
      await loadTabData('audit')
    } catch (requestError) {
      setError(message(requestError, 'Không thể xuất Excel'))
    } finally {
      setBusy(false)
    }
  }

  const campaign = data?.campaign
  const activeGrantFor = (userId) => ballotData.grants?.find((grant) => Number(grant.userId) === Number(userId) && grant.status === 'GRANTED')

  return (
    <div className='container-fluid py-4'>
      <CCard className='border-0 shadow-sm'>
        <CCardHeader className='d-flex justify-content-between align-items-center bg-white gap-2 flex-wrap'>
          <div>
            <strong>{campaign?.name || 'Chiến dịch bình chọn'}</strong>
            {campaign ? <div className='small text-muted'>#{campaign.id} · {voteTypeLabel(campaign.voteType)} · {campaign.participantScopeMode}</div> : null}
          </div>
          <div className='d-flex gap-2 flex-wrap'>
            {campaign ? <CBadge color={campaign.campaignStatus === 'OPEN' ? 'success' : campaign.campaignStatus === 'CLOSED' ? 'secondary' : 'warning'}>{campaignStatusLabel(campaign.campaignStatus)}</CBadge> : null}
            <CButton size='sm' color='info' variant='outline' onClick={() => setPreviewVisible(true)}>Xem trước bình chọn</CButton>
            <CButton size='sm' color='light' onClick={() => navigate('/vote/campaigns')}>Danh sách</CButton>
          </div>
        </CCardHeader>
        <CCardBody>
          {error ? <div className='alert alert-danger'>{error}</div> : null}
          {success ? <div className='alert alert-success'>{success}</div> : null}
          {loading ? <CSpinner size='sm' /> : data ? (
            <>
              <CNav variant='tabs' className='mb-3 flex-nowrap' style={{ overflowX: 'auto' }}>
                {TABS.map(([key, label]) => (
                  <CNavItem key={key}><CNavLink active={activeTab === key} onClick={() => setTab(key)} style={{ cursor: 'pointer', whiteSpace: 'nowrap' }}>{label}</CNavLink></CNavItem>
                ))}
              </CNav>

              {activeTab === 'overview' ? (
                <div className='row g-3'>
                  <div className='col-lg-8'>
                    <CForm className='d-grid gap-2'>
                      <h5>{campaign.name}</h5>
                      <div className='text-muted'>{campaign.description || 'Chưa có mô tả.'}</div>
                      <div>Phiếu hợp lệ hiện hành: <strong>{data.activeBallotCount}</strong></div>
                      <div>Khởi tạo: {new Date(campaign.createdAt).toLocaleString('vi-VN')}</div>
                      <div>Khóa cấu hình: {campaign.coreConfigLockedAt ? new Date(campaign.coreConfigLockedAt).toLocaleString('vi-VN') : 'Chưa có phiếu đầu tiên'}</div>
                      <div>Kết quả công khai: <CBadge color={campaign.resultPublished ? 'success' : 'secondary'}>{campaign.resultPublished ? 'Bật' : 'Tắt'}</CBadge></div>
                      <div>Danh tính/chi tiết công khai: <CBadge color={campaign.identityDetailPublished ? 'success' : 'secondary'}>{campaign.identityDetailPublished ? 'Bật' : 'Tắt'}</CBadge></div>
                    </CForm>
                  </div>
                  <div className='col-lg-4 d-grid gap-2 align-content-start'>
                    <CButton color='success' disabled={busy || campaign.campaignStatus === 'OPEN'} onClick={() => perform(() => openVoteCampaign(id), campaign.campaignStatus === 'CLOSED' ? 'Đã mở lại chiến dịch' : 'Đã mở chiến dịch')}>Mở/Mở lại chiến dịch</CButton>
                    <CButton color='secondary' variant='outline' disabled={busy || campaign.campaignStatus !== 'OPEN'} onClick={() => perform(() => closeVoteCampaign(id), 'Đã đóng chiến dịch')}>Đóng nhận phiếu</CButton>
                    <CButton color='primary' variant='outline' onClick={() => navigate(`/vote/campaigns/${id}/submit`)}>Mở trang bình chọn</CButton>
                  </div>
                </div>
              ) : null}

              {activeTab === 'configuration' && config ? (
                <CForm onSubmit={saveConfig} className='row g-3'>
                  <div className='col-md-6'><CFormLabel>Tên chiến dịch</CFormLabel><CFormInput value={config.name} onChange={(e) => setConfig((v) => ({ ...v, name: e.target.value }))} required /></div>
                  <div className='col-md-3'><CFormLabel>Phạm vi người tham gia</CFormLabel><CFormSelect value={config.participantScopeMode} onChange={(e) => setConfig((v) => ({ ...v, participantScopeMode: e.target.value }))}><option value='ALL_TENANT'>Toàn bộ tenant</option><option value='ASSIGNED'>Danh sách chỉ định</option></CFormSelect></div>
                  <div className='col-md-3'><CFormLabel>Hình thức</CFormLabel><CFormSelect disabled={Boolean(campaign.coreConfigLockedAt)} value={config.voteType} onChange={(e) => setConfig((v) => ({ ...v, voteType: e.target.value }))}><option value='SINGLE'>Chọn một</option><option value='MULTIPLE'>Chọn nhiều</option><option value='RANKED'>Xếp hạng</option></CFormSelect></div>
                  <div className='col-12'><CFormLabel>Mô tả</CFormLabel><CFormTextarea rows={3} value={config.description} onChange={(e) => setConfig((v) => ({ ...v, description: e.target.value }))} /></div>
                  {config.voteType === 'MULTIPLE' ? <>
                    <div className='col-md-3'><CFormLabel>Min</CFormLabel><CFormInput type='number' min='1' disabled={Boolean(campaign.coreConfigLockedAt)} value={config.minSelections} onChange={(e) => setConfig((v) => ({ ...v, minSelections: e.target.value }))} /></div>
                    <div className='col-md-3'><CFormLabel>Max</CFormLabel><CFormInput type='number' min='1' disabled={Boolean(campaign.coreConfigLockedAt)} value={config.maxSelections} onChange={(e) => setConfig((v) => ({ ...v, maxSelections: e.target.value }))} /></div>
                  </> : null}
                  {config.voteType === 'RANKED' ? <>
                    <div className='col-md-3'><CFormLabel>Số hạng</CFormLabel><CFormInput type='number' min='1' disabled={Boolean(campaign.coreConfigLockedAt)} value={config.rankCount} onChange={(e) => setConfig((v) => ({ ...v, rankCount: e.target.value }))} /></div>
                    <div className='col-md-9'><CFormLabel>Điểm theo hạng (JSON)</CFormLabel><CFormInput disabled={Boolean(campaign.coreConfigLockedAt)} value={config.rankScoreConfig} onChange={(e) => setConfig((v) => ({ ...v, rankScoreConfig: e.target.value }))} /></div>
                  </> : null}
                  <div className='col-md-6'><CFormLabel>Bắt đầu</CFormLabel><CFormInput type='datetime-local' value={config.startAt} onChange={(e) => setConfig((v) => ({ ...v, startAt: e.target.value }))} /></div>
                  <div className='col-md-6'><CFormLabel>Kết thúc</CFormLabel><CFormInput type='datetime-local' value={config.endAt} onChange={(e) => setConfig((v) => ({ ...v, endAt: e.target.value }))} /></div>
                  <div className='col-md-6'><CFormCheck label='Công bố tổng hợp cho participant' checked={config.resultPublished} onChange={(e) => setConfig((v) => ({ ...v, resultPublished: e.target.checked }))} /></div>
                  <div className='col-md-6'><CFormCheck label='Công bố danh tính và phiếu chi tiết' checked={config.identityDetailPublished} onChange={(e) => setConfig((v) => ({ ...v, identityDetailPublished: e.target.checked }))} /></div>
                  {!config.resultPublished && config.identityDetailPublished ? <div className='col-12 alert alert-warning mb-0'>Chi tiết được công bố trong khi tổng hợp bị ẩn; người tham gia có thể tự suy luận tổng hợp.</div> : null}
                  <div className='col-12'><CButton type='submit' color='primary' disabled={busy}>Lưu cấu hình</CButton></div>
                </CForm>
              ) : null}

              {activeTab === 'options' ? (
                <div className='row g-3'>
                  <div className='col-lg-5'>
                    <CCard className='border'><CCardHeader><strong>{editingOptionId ? 'Sửa đối tượng' : 'Thêm đối tượng'}</strong></CCardHeader><CCardBody>
                      <CForm onSubmit={saveOption} className='d-grid gap-2'>
                        <div><CFormLabel>Tiêu đề</CFormLabel><CFormInput value={optionForm.title} onChange={(e) => setOptionForm((v) => ({ ...v, title: e.target.value }))} required /></div>
                        <div><CFormLabel>Mô tả</CFormLabel><CFormTextarea rows={3} value={optionForm.description} onChange={(e) => setOptionForm((v) => ({ ...v, description: e.target.value }))} /></div>
                        <div><CFormLabel>Thứ tự</CFormLabel><CFormInput type='number' value={optionForm.displayOrder} onChange={(e) => setOptionForm((v) => ({ ...v, displayOrder: e.target.value }))} /></div>
                        <div><CFormLabel>Ảnh</CFormLabel><CFormInput type='file' accept='image/*' onChange={(e) => setOptionForm((v) => ({ ...v, imageFile: e.target.files?.[0] || null }))} /></div>
                        <div className='d-flex gap-2'><CButton type='submit' color='primary' disabled={busy}>{editingOptionId ? 'Cập nhật' : 'Thêm'}</CButton>{editingOptionId ? <CButton color='light' type='button' onClick={() => { setEditingOptionId(null); setOptionForm({ title: '', description: '', displayOrder: '', imageFile: null, imageAssetId: null }) }}>Hủy</CButton> : null}</div>
                      </CForm>
                    </CCardBody></CCard>
                  </div>
                  <div className='col-lg-7'>
                    <CTable responsive hover align='middle'><CTableHead><CTableRow><CTableHeaderCell>Đối tượng</CTableHeaderCell><CTableHeaderCell>Ảnh</CTableHeaderCell><CTableHeaderCell>Thứ tự</CTableHeaderCell><CTableHeaderCell>Thao tác</CTableHeaderCell></CTableRow></CTableHead><CTableBody>
                      {data.options.map((option) => <CTableRow key={option.id}><CTableDataCell><strong>{option.title}</strong><div className='small text-muted'>{option.description || '-'}</div></CTableDataCell><CTableDataCell>{option.imageUrl ? <img src={option.imageUrl} alt='' style={{ width: 56, height: 56, objectFit: 'cover', borderRadius: 6 }} /> : '-'}</CTableDataCell><CTableDataCell>{option.displayOrder}</CTableDataCell><CTableDataCell><div className='d-flex gap-1'><CButton size='sm' color='warning' variant='outline' onClick={() => editOption(option)}>Sửa</CButton><CButton size='sm' color='danger' variant='outline' onClick={() => { if (window.confirm('Xóa logic đối tượng? Phiếu lịch sử sẽ được giữ.')) perform(() => deleteVoteOption(id, option.id), 'Đã xóa đối tượng') }}>Xóa</CButton></div></CTableDataCell></CTableRow>)}
                    </CTableBody></CTable>
                  </div>
                </div>
              ) : null}

              {activeTab === 'participants' ? (
                <div>
                  {campaign.participantScopeMode !== 'ASSIGNED' ? <div className='alert alert-info'>Chiến dịch áp dụng toàn bộ thành viên active của tenant. Không cần tạo participant row.</div> : (
                    <CForm onSubmit={(event) => { event.preventDefault(); perform(() => addVoteParticipant(id, participantUserId), 'Đã thêm người tham gia').then(() => setParticipantUserId('')) }} className='d-flex gap-2 mb-3 align-items-end'>
                      <div style={{ minWidth: 320 }}><CFormLabel>Chọn thành viên tenant</CFormLabel><CFormSelect value={participantUserId} onChange={(e) => setParticipantUserId(e.target.value)} required><option value=''>-- Chọn --</option>{users.map((user) => <option key={user.id} value={user.id}>{displayUser(user)} {user.email ? `(${user.email})` : ''}</option>)}</CFormSelect></div>
                      <CButton type='submit' color='primary' disabled={busy}>Thêm</CButton>
                    </CForm>
                  )}
                  <CTable responsive hover><CTableHead><CTableRow><CTableHeaderCell>Người tham gia</CTableHeaderCell><CTableHeaderCell>User ID</CTableHeaderCell><CTableHeaderCell>Thao tác</CTableHeaderCell></CTableRow></CTableHead><CTableBody>{data.participants.map((item) => <CTableRow key={item.id}><CTableDataCell>{displayUser(userMap.get(Number(item.userId)))}</CTableDataCell><CTableDataCell>{item.userId}</CTableDataCell><CTableDataCell><CButton size='sm' color='danger' variant='outline' disabled={busy} onClick={() => perform(() => removeVoteParticipant(id, item.id), 'Đã loại người tham gia')}>Loại</CButton></CTableDataCell></CTableRow>)}</CTableBody></CTable>
                </div>
              ) : null}

              {activeTab === 'managers' ? (
                <div>
                  <CForm onSubmit={(event) => { event.preventDefault(); perform(() => addVoteManager(id, managerUserId), 'Đã thêm đồng quản trị').then(() => setManagerUserId('')) }} className='d-flex gap-2 mb-3 align-items-end'>
                    <div style={{ minWidth: 320 }}><CFormLabel>Chọn đồng quản trị</CFormLabel><CFormSelect value={managerUserId} onChange={(e) => setManagerUserId(e.target.value)} required><option value=''>-- Chọn --</option>{users.map((user) => <option key={user.id} value={user.id}>{displayUser(user)} {user.email ? `(${user.email})` : ''}</option>)}</CFormSelect></div>
                    <CButton type='submit' color='primary' disabled={busy}>Thêm</CButton>
                  </CForm>
                  <CTable responsive hover><CTableHead><CTableRow><CTableHeaderCell>Quản trị viên</CTableHeaderCell><CTableHeaderCell>Vai trò</CTableHeaderCell><CTableHeaderCell>Thao tác</CTableHeaderCell></CTableRow></CTableHead><CTableBody>{data.managers.map((item) => <CTableRow key={item.id}><CTableDataCell>{displayUser(userMap.get(Number(item.userId)))}<div className='small text-muted'>User #{item.userId}</div></CTableDataCell><CTableDataCell><CBadge color={item.role === 'CREATOR' ? 'primary' : 'info'}>{item.role}</CBadge></CTableDataCell><CTableDataCell>{item.role === 'CO_MANAGER' ? <CButton size='sm' color='danger' variant='outline' disabled={busy} onClick={() => perform(() => removeVoteManager(id, item.userId), 'Đã thu hồi đồng quản trị')}>Thu hồi</CButton> : '-'}</CTableDataCell></CTableRow>)}</CTableBody></CTable>
                </div>
              ) : null}

              {activeTab === 'ballots' ? (
                <div>
                  <div className='d-flex justify-content-between align-items-center mb-2'><strong>Phiếu bình chọn</strong><span className='text-muted'>{ballotData.ballots?.length || 0} phiếu lịch sử</span></div>
                  <CTable responsive hover><CTableHead><CTableRow><CTableHeaderCell>Người gửi</CTableHeaderCell><CTableHeaderCell>Lựa chọn</CTableHeaderCell><CTableHeaderCell>Trạng thái</CTableHeaderCell><CTableHeaderCell>Thời điểm</CTableHeaderCell><CTableHeaderCell>Thao tác</CTableHeaderCell></CTableRow></CTableHead><CTableBody>
                    {(ballotData.ballots || []).map((ballot) => {
                      const activeGrant = activeGrantFor(ballot.voter.id)
                      return <CTableRow key={ballot.id}>
                        <CTableDataCell>{displayUser(ballot.voter)}<div className='small text-muted'>{ballot.voter.email}</div></CTableDataCell>
                        <CTableDataCell>{ballot.items.map((item) => `${item.optionTitle}${item.rankPosition ? ` (#${item.rankPosition})` : ''}`).join(', ') || '-'}</CTableDataCell>
                        <CTableDataCell><CBadge color={ballotStatusColor(ballot.invalidationStatus)}>{ballotStatusLabel(ballot.invalidationStatus)}</CBadge>{activeGrant ? <div className='small text-warning mt-1'>{retryGrantStatusLabel(activeGrant.status)}</div> : null}</CTableDataCell>
                        <CTableDataCell>{new Date(ballot.submittedAt).toLocaleString('vi-VN')}</CTableDataCell>
                        <CTableDataCell>
                          {ballot.invalidationStatus === 'ACTIVE' && ballot.isCurrentValid ? (
                            <CButton size='sm' color='danger' variant='outline' onClick={() => { const reason = window.prompt('Lý do hủy phiếu?'); if (reason?.trim()) perform(() => invalidateVoteBallot(id, ballot.id, reason), 'Đã hủy phiếu') }}>Hủy phiếu</CButton>
                          ) : ballot.invalidationStatus === 'INVALIDATED' && activeGrant ? (
                            <div className='d-flex gap-2 align-items-center flex-wrap'><span className='small text-muted'>Đã cho phép bình chọn lại</span><CButton size='sm' color='danger' variant='outline' onClick={() => perform(() => revokeVoteRetry(id, activeGrant.id, 'Thu hồi bởi quản trị'), 'Đã thu hồi quyền bình chọn lại')}>Thu hồi quyền bình chọn lại</CButton></div>
                          ) : ballot.invalidationStatus === 'INVALIDATED' && !ballot.voterHasCurrentValidBallot ? (
                            <CButton size='sm' color='warning' variant='outline' onClick={() => { const reason = window.prompt('Lý do cho phép bình chọn lại?', 'Cho phép bình chọn lại'); if (reason?.trim()) perform(() => grantVoteRetry(id, ballot.voter.id, reason), 'Đã cho phép bình chọn lại') }}>Cho phép bình chọn lại</CButton>
                          ) : <span className='text-muted small'>Không có thao tác</span>}
                        </CTableDataCell>
                      </CTableRow>
                    })}
                  </CTableBody></CTable>
                  <h6 className='mt-4'>Quyền bình chọn lại</h6>
                  <CTable responsive small><CTableHead><CTableRow><CTableHeaderCell>User</CTableHeaderCell><CTableHeaderCell>Trạng thái</CTableHeaderCell><CTableHeaderCell>Lý do</CTableHeaderCell><CTableHeaderCell>Thao tác</CTableHeaderCell></CTableRow></CTableHead><CTableBody>{(ballotData.grants || []).map((grant) => <CTableRow key={grant.id}><CTableDataCell>{grant.userId}</CTableDataCell><CTableDataCell>{retryGrantStatusLabel(grant.status)}</CTableDataCell><CTableDataCell>{grant.reason || '-'}</CTableDataCell><CTableDataCell>{grant.status === 'GRANTED' ? <CButton size='sm' color='danger' variant='outline' onClick={() => perform(() => revokeVoteRetry(id, grant.id, 'Thu hồi bởi quản trị'), 'Đã thu hồi quyền bình chọn lại')}>Thu hồi quyền bình chọn lại</CButton> : 'Không có thao tác'}</CTableDataCell></CTableRow>)}</CTableBody></CTable>
                </div>
              ) : null}

              {activeTab === 'results' ? (
                <div>
                  <div className='d-flex justify-content-between align-items-center mb-3'><div>Phiếu hợp lệ: <strong>{results?.ballotCount || 0}</strong></div><CButton color='primary' variant='outline' onClick={exportExcel} disabled={busy}>Xuất Excel</CButton></div>
                  <CTable responsive hover><CTableHead><CTableRow><CTableHeaderCell>Hạng</CTableHeaderCell><CTableHeaderCell>Đối tượng</CTableHeaderCell><CTableHeaderCell>Lượt chọn</CTableHeaderCell><CTableHeaderCell>Điểm</CTableHeaderCell></CTableRow></CTableHead><CTableBody>{(results?.rows || []).map((row) => <CTableRow key={row.optionId}><CTableDataCell><CBadge color={row.rank === 1 ? 'success' : 'secondary'}>{row.rank}</CBadge></CTableDataCell><CTableDataCell>{row.title}</CTableDataCell><CTableDataCell>{row.votes}</CTableDataCell><CTableDataCell>{row.score}</CTableDataCell></CTableRow>)}</CTableBody></CTable>
                  <div className='small text-muted'>Đồng điểm/đồng lượt được giữ cùng thứ hạng. Option đã xóa logic không được tính vào kết quả hiện hành.</div>
                </div>
              ) : null}

              {activeTab === 'audit' ? (
                <CTable responsive hover small><CTableHead><CTableRow><CTableHeaderCell>Thời điểm</CTableHeaderCell><CTableHeaderCell>Người thực hiện</CTableHeaderCell><CTableHeaderCell>Hành động</CTableHeaderCell><CTableHeaderCell>Đối tượng</CTableHeaderCell><CTableHeaderCell>Lý do</CTableHeaderCell></CTableRow></CTableHead><CTableBody>{auditLogs.map((item) => <CTableRow key={item.id}><CTableDataCell>{new Date(item.occurredAt).toLocaleString('vi-VN')}</CTableDataCell><CTableDataCell>{displayUser(item.actor)}</CTableDataCell><CTableDataCell><CBadge color='info'>{item.actionType}</CBadge></CTableDataCell><CTableDataCell>{item.targetType} #{item.targetId}</CTableDataCell><CTableDataCell>{item.reason || '-'}</CTableDataCell></CTableRow>)}</CTableBody></CTable>
              ) : null}
            </>
          ) : null}
        </CCardBody>
      </CCard>
      <VotePreviewModal
        visible={previewVisible}
        campaignId={id}
        onClose={() => setPreviewVisible(false)}
      />
    </div>
  )
}
