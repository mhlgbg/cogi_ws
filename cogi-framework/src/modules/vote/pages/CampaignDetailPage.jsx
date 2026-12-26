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
  addVoteCategory,
  addVoteManager,
  addVoteOption,
  addVoteParticipant,
  closeVoteCampaign,
  deleteVoteCategory,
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
  updateVoteCategory,
  updateVoteOption,
} from '../services/voteService'
import { uploadTenantStorageFile } from '../../content-management/services/tenantStorageService'
import { buildProtectedFileUrl, resolveMediaUrl } from '../../../utils/mediaUrl'
import { ballotStatusColor, ballotStatusLabel, campaignStatusLabel, retryGrantStatusLabel } from '../utils/voteLabels'
import VotePreviewModal from '../components/VotePreviewModal'

const TABS = [
  ['overview', 'Tổng quan'],
  ['configuration', 'Cấu hình'],
  ['categories', 'Hạng mục'],
  ['options', 'Phương án'],
  ['participants', 'Người tham gia'],
  ['managers', 'Quản trị viên'],
  ['ballots', 'Phiếu bình chọn'],
  ['results', 'Kết quả'],
  ['audit', 'Nhật ký hoạt động'],
]

const DISPLAY_MODE_OPTIONS = [
  { value: 'TEXT_LIST', label: 'Danh sách văn bản' },
  { value: 'IMAGE_LIST', label: 'Danh sách kèm ảnh' },
  { value: 'IMAGE_GRID', label: 'Lưới thẻ ảnh' },
]

function displayModeLabel(value) {
  const found = DISPLAY_MODE_OPTIONS.find((item) => item.value === value)
  return found?.label || 'Danh sách văn bản'
}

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

function resolveOptionImageUrl(option) {
  const fileAssetId = Number(option?.imageAssetId || 0)
  const protectedUrl = buildProtectedFileUrl({
    fileAssetId: Number.isInteger(fileAssetId) && fileAssetId > 0 ? fileAssetId : null,
    url: String(option?.imageUrl || '').trim(),
  })
  return protectedUrl || resolveMediaUrl(String(option?.imageUrl || '').trim()) || ''
}

function readLastOptionCategoryId(campaignId) {
  if (typeof window === 'undefined') return ''
  const key = String(campaignId || '').trim()
  if (!key) return ''
  return String(window.localStorage.getItem(`vote:last-option-category:${key}`) || '').trim()
}

function writeLastOptionCategoryId(campaignId, categoryId) {
  if (typeof window === 'undefined') return
  const key = String(campaignId || '').trim()
  if (!key) return
  const value = String(categoryId || '').trim()
  if (!value) {
    window.localStorage.removeItem(`vote:last-option-category:${key}`)
    return
  }
  window.localStorage.setItem(`vote:last-option-category:${key}`, value)
}

function parseRankCount(value, fallback = 1) {
  const parsed = Number(value)
  if (!Number.isInteger(parsed) || parsed < 1) return fallback
  return parsed
}

function normalizeRankWeightsByCount(rankWeights, rankCount) {
  const next = {}
  for (let rank = 1; rank <= rankCount; rank += 1) {
    const raw = rankWeights?.[rank] ?? rankWeights?.[String(rank)] ?? ''
    next[rank] = raw
  }
  return next
}

function toNumericRankWeights(rankCount, rankWeights) {
  const next = {}
  for (let rank = 1; rank <= rankCount; rank += 1) {
    const raw = rankWeights?.[rank] ?? rankWeights?.[String(rank)]
    const score = typeof raw === 'number' ? raw : Number(String(raw ?? '').trim())
    if (!Number.isFinite(score) || score < 0) {
      throw new Error(`Điểm cho hạng ${rank} không hợp lệ`)
    }
    next[rank] = score
  }
  return next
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
  const [participantUserId, setParticipantUserId] = useState('')
  const [managerUserId, setManagerUserId] = useState('')
  const [ballotData, setBallotData] = useState({ ballots: [], grants: [] })
  const [results, setResults] = useState(null)
  const [auditLogs, setAuditLogs] = useState([])
  const [config, setConfig] = useState(null)
  const [previewVisible, setPreviewVisible] = useState(false)
  const [categoryForm, setCategoryForm] = useState({
    id: null,
    title: '',
    description: '',
    sortOrder: '',
    voteType: 'SINGLE',
    minSelections: '',
    maxSelections: '',
    rankCount: '3',
    rankWeights: {},
    isRequired: true,
    displayMode: 'TEXT_LIST',
  })
  const [optionForm, setOptionForm] = useState({ id: null, categoryId: '', title: '', description: '', displayOrder: '', imageFile: null, imageAssetId: null })

  const userMap = useMemo(() => new Map(users.map((user) => [Number(user.id), user])), [users])
  const flatOptions = useMemo(() => (data?.categories || []).flatMap((category) => (category.options || []).map((option) => ({ ...option, categoryTitle: category.title }))), [data])
  const validCategoryIds = useMemo(() => new Set((data?.categories || []).map((category) => String(category.id))), [data])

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
        completionPolicy: next.campaign.completionPolicy || 'ALL_REQUIRED',
        participantScopeMode: next.campaign.participantScopeMode,
        startAt: localDateTime(next.campaign.startAt),
        endAt: localDateTime(next.campaign.endAt),
        resultPublished: Boolean(next.campaign.resultPublished),
        identityDetailPublished: Boolean(next.campaign.identityDetailPublished),
        presentationConfig: next.presentationConfig || { layout: 'list', showImage: true, showDescription: true },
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
  useEffect(() => {
    setOptionForm((previous) => {
      if (previous.id || String(previous.categoryId || '').trim()) return previous
      const lastCategoryId = readLastOptionCategoryId(id)
      if (!lastCategoryId || !validCategoryIds.has(lastCategoryId)) return previous
      return { ...previous, categoryId: lastCategoryId }
    })
  }, [id, validCategoryIds])

  async function perform(action, successMessage, options = {}) {
    setBusy(true)
    setError('')
    setSuccess('')
    try {
      await action()
      setSuccess(successMessage)
      if (options.core !== false) await loadCore()
      if (options.tab !== false) await loadTabData(activeTab)
      return true
    } catch (requestError) {
      setError(message(requestError, 'Thao tác thất bại'))
      return false
    } finally {
      setBusy(false)
    }
  }

  async function saveConfig(event) {
    event.preventDefault()
    await perform(() => updateVoteCampaign(id, config), 'Đã lưu cấu hình')
  }

  function editCategory(category) {
    setCategoryForm({
      id: category.id,
      title: category.title || '',
      description: category.description || '',
      sortOrder: category.sortOrder ?? '',
      voteType: category.voteType,
      minSelections: category.minSelections ?? '',
      maxSelections: category.maxSelections ?? '',
      rankCount: category.rankCount ?? '',
      rankWeights: normalizeRankWeightsByCount(category.rankWeights || {}, parseRankCount(category.rankCount, 1)),
      isRequired: Boolean(category.isRequired),
      displayMode: category.displayMode || 'TEXT_LIST',
    })
  }

  async function saveCategory(event) {
    event.preventDefault()
    let rankedPayload = null
    if (categoryForm.voteType === 'RANKED') {
      try {
        const rankCount = parseRankCount(categoryForm.rankCount, 1)
        rankedPayload = {
          rankCount,
          rankWeights: toNumericRankWeights(rankCount, categoryForm.rankWeights),
        }
      } catch (validationError) {
        setError(message(validationError, 'Điểm theo hạng không hợp lệ'))
        return
      }
    }
    const payload = {
      title: categoryForm.title,
      description: categoryForm.description,
      sortOrder: categoryForm.sortOrder,
      voteType: categoryForm.voteType,
      minSelections: categoryForm.minSelections,
      maxSelections: categoryForm.maxSelections,
      rankCount: rankedPayload ? rankedPayload.rankCount : categoryForm.rankCount,
      rankWeights: rankedPayload ? rankedPayload.rankWeights : null,
      isRequired: categoryForm.isRequired,
      displayMode: categoryForm.displayMode || 'TEXT_LIST',
    }
    const ok = categoryForm.id
      ? await perform(() => updateVoteCategory(id, categoryForm.id, payload), 'Đã cập nhật hạng mục')
      : await perform(() => addVoteCategory(id, payload), 'Đã thêm hạng mục')
    if (!ok) return
    setCategoryForm({
      id: null,
      title: '',
      description: '',
      sortOrder: '',
      voteType: 'SINGLE',
      minSelections: '',
      maxSelections: '',
      rankCount: '3',
      rankWeights: {},
      isRequired: true,
      displayMode: 'TEXT_LIST',
    })
  }

  function setCategoryVoteType(nextVoteType) {
    setCategoryForm((previous) => {
      if (nextVoteType === 'RANKED') {
        const rankCount = parseRankCount(previous.rankCount, 3)
        return {
          ...previous,
          voteType: nextVoteType,
          rankCount: String(rankCount),
          rankWeights: normalizeRankWeightsByCount(previous.rankWeights, rankCount),
        }
      }
      return { ...previous, voteType: nextVoteType }
    })
  }

  function setCategoryRankCount(value) {
    setCategoryForm((previous) => {
      const rankCount = parseRankCount(value, 1)
      return {
        ...previous,
        rankCount: String(rankCount),
        rankWeights: normalizeRankWeightsByCount(previous.rankWeights, rankCount),
      }
    })
  }

  function editOption(option) {
    writeLastOptionCategoryId(id, option.categoryId)
    setOptionForm({
      id: option.id,
      categoryId: option.categoryId || '',
      title: option.title || '',
      description: option.description || '',
      displayOrder: option.displayOrder ?? '',
      imageFile: null,
      imageAssetId: option.imageAssetId || null,
    })
  }

  async function saveOption(event) {
    event.preventDefault()
    const selectedCategoryId = String(optionForm.categoryId || '').trim()
    await perform(async () => {
      let imageAssetId = optionForm.imageAssetId
      if (optionForm.imageFile) {
        const asset = await uploadTenantStorageFile({
          file: optionForm.imageFile,
          moduleKey: 'vote-option',
          featureKey: 'vote.campaign.manage',
          entityType: 'vote-option',
          entityId: optionForm.id ? String(optionForm.id) : String(id),
          isPublic: true,
        })
        imageAssetId = asset?.id
      }
      const payload = {
        categoryId: optionForm.categoryId,
        title: optionForm.title,
        description: optionForm.description,
        displayOrder: optionForm.displayOrder,
        imageAssetId,
      }
      if (optionForm.id) await updateVoteOption(id, optionForm.id, payload)
      else await addVoteOption(id, payload)
      if (selectedCategoryId) writeLastOptionCategoryId(id, selectedCategoryId)
      setOptionForm({ id: null, categoryId: selectedCategoryId, title: '', description: '', displayOrder: '', imageFile: null, imageAssetId: null })
    }, optionForm.id ? 'Đã cập nhật phương án' : 'Đã thêm phương án')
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
  const activeGrantFor = (userIdValue) => ballotData.grants?.find((grant) => Number(grant.userId) === Number(userIdValue) && grant.status === 'GRANTED')

  return (
    <div className='container-fluid py-4'>
      <CCard className='border-0 shadow-sm'>
        <CCardHeader className='d-flex justify-content-between align-items-center bg-white gap-2 flex-wrap'>
          <div>
            <strong>{campaign?.name || 'Chiến dịch bình chọn'}</strong>
            {campaign ? <div className='small text-muted'>#{campaign.id} · {campaign.completionPolicy} · {campaign.participantScopeMode}</div> : null}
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
                    <h5>{campaign.name}</h5>
                    <div className='text-muted'>{campaign.description || 'Chưa có mô tả.'}</div>
                    <div className='mt-2'>Phiếu hợp lệ hiện hành: <strong>{data.activeBallotCount}</strong></div>
                    <div>Số hạng mục: <strong>{data.categories.length}</strong></div>
                    <div>Khóa cấu hình: {campaign.coreConfigLockedAt ? new Date(campaign.coreConfigLockedAt).toLocaleString('vi-VN') : 'Chưa có phiếu đầu tiên'}</div>
                  </div>
                  <div className='col-lg-4 d-grid gap-2 align-content-start'>
                    <CButton color='success' disabled={busy || campaign.campaignStatus === 'OPEN'} onClick={() => perform(() => openVoteCampaign(id), campaign.campaignStatus === 'CLOSED' ? 'Đã mở lại chiến dịch' : 'Đã mở chiến dịch')}>Mở/Mở lại chiến dịch</CButton>
                    <CButton color='secondary' variant='outline' disabled={busy || campaign.campaignStatus !== 'OPEN'} onClick={() => perform(() => closeVoteCampaign(id), 'Đã đóng nhận phiếu')}>Đóng nhận phiếu</CButton>
                    <CButton color='primary' variant='outline' onClick={() => navigate(`/vote/campaigns/${id}/submit`)}>Mở trang bình chọn</CButton>
                  </div>
                </div>
              ) : null}

              {activeTab === 'configuration' && config ? (
                <CForm onSubmit={saveConfig} className='row g-3'>
                  <div className='col-md-6'><CFormLabel>Tên chiến dịch</CFormLabel><CFormInput value={config.name} onChange={(e) => setConfig((v) => ({ ...v, name: e.target.value }))} required /></div>
                  <div className='col-md-3'><CFormLabel>Phạm vi người tham gia</CFormLabel><CFormSelect value={config.participantScopeMode} onChange={(e) => setConfig((v) => ({ ...v, participantScopeMode: e.target.value }))}><option value='ALL_TENANT'>Toàn bộ tenant</option><option value='ASSIGNED'>Danh sách chỉ định</option></CFormSelect></div>
                  <div className='col-md-3'><CFormLabel>completionPolicy</CFormLabel><CFormSelect value={config.completionPolicy} onChange={(e) => setConfig((v) => ({ ...v, completionPolicy: e.target.value }))} disabled={Boolean(campaign.coreConfigLockedAt)}><option value='ALL_REQUIRED'>ALL_REQUIRED</option><option value='ALLOW_PARTIAL'>ALLOW_PARTIAL</option></CFormSelect></div>
                  <div className='col-12'><CFormLabel>Mô tả</CFormLabel><CFormTextarea rows={3} value={config.description} onChange={(e) => setConfig((v) => ({ ...v, description: e.target.value }))} /></div>
                  <div className='col-md-6'><CFormLabel>Bắt đầu</CFormLabel><CFormInput type='datetime-local' value={config.startAt} onChange={(e) => setConfig((v) => ({ ...v, startAt: e.target.value }))} /></div>
                  <div className='col-md-6'><CFormLabel>Kết thúc</CFormLabel><CFormInput type='datetime-local' value={config.endAt} onChange={(e) => setConfig((v) => ({ ...v, endAt: e.target.value }))} /></div>
                  <div className='col-md-6'><CFormCheck label='Công bố tổng hợp cho participant' checked={config.resultPublished} onChange={(e) => setConfig((v) => ({ ...v, resultPublished: e.target.checked }))} /></div>
                  <div className='col-md-6'><CFormCheck label='Công bố danh tính và phiếu chi tiết' checked={config.identityDetailPublished} onChange={(e) => setConfig((v) => ({ ...v, identityDetailPublished: e.target.checked }))} /></div>
                  <div className='col-12'><CButton type='submit' color='primary' disabled={busy}>Lưu cấu hình</CButton></div>
                </CForm>
              ) : null}

              {activeTab === 'categories' ? (
                <div className='row g-3'>
                  <div className='col-lg-5'>
                    <CCard className='border'>
                      <CCardHeader><strong>{categoryForm.id ? 'Sửa hạng mục' : 'Thêm hạng mục'}</strong></CCardHeader>
                      <CCardBody>
                        <CForm onSubmit={saveCategory} className='d-grid gap-2'>
                          <div><CFormLabel>Tiêu đề</CFormLabel><CFormInput value={categoryForm.title} onChange={(e) => setCategoryForm((v) => ({ ...v, title: e.target.value }))} required /></div>
                          <div><CFormLabel>Mô tả</CFormLabel><CFormTextarea rows={2} value={categoryForm.description} onChange={(e) => setCategoryForm((v) => ({ ...v, description: e.target.value }))} /></div>
                          <div><CFormLabel>Thứ tự</CFormLabel><CFormInput type='number' value={categoryForm.sortOrder} onChange={(e) => setCategoryForm((v) => ({ ...v, sortOrder: e.target.value }))} /></div>
                          <div><CFormLabel>Hình thức</CFormLabel><CFormSelect value={categoryForm.voteType} onChange={(e) => setCategoryVoteType(e.target.value)}><option value='SINGLE'>SINGLE</option><option value='MULTIPLE'>MULTIPLE</option><option value='RANKED'>RANKED</option></CFormSelect></div>
                          {categoryForm.voteType === 'MULTIPLE' ? (
                            <div className='row g-2'>
                              <div className='col'><CFormLabel>Min</CFormLabel><CFormInput type='number' min='1' value={categoryForm.minSelections} onChange={(e) => setCategoryForm((v) => ({ ...v, minSelections: e.target.value }))} /></div>
                              <div className='col'><CFormLabel>Max</CFormLabel><CFormInput type='number' min='1' value={categoryForm.maxSelections} onChange={(e) => setCategoryForm((v) => ({ ...v, maxSelections: e.target.value }))} /></div>
                            </div>
                          ) : null}
                          {categoryForm.voteType === 'RANKED' ? (
                            <div className='d-grid gap-2'>
                              <div>
                                <CFormLabel>Số hạng</CFormLabel>
                                <CFormInput type='number' min='1' value={categoryForm.rankCount} onChange={(e) => setCategoryRankCount(e.target.value)} />
                              </div>
                              <div>
                                <CFormLabel>Điểm theo hạng</CFormLabel>
                                <div className='row g-2'>
                                  {Array.from({ length: parseRankCount(categoryForm.rankCount, 1) }, (_, index) => index + 1).map((rank) => (
                                    <div className='col-6' key={rank}>
                                      <CFormLabel className='small'>Hạng {rank}</CFormLabel>
                                      <CFormInput
                                        type='number'
                                        min='0'
                                        step='0.01'
                                        value={categoryForm.rankWeights?.[rank] ?? ''}
                                        onChange={(e) => setCategoryForm((v) => ({ ...v, rankWeights: { ...(v.rankWeights || {}), [rank]: e.target.value } }))}
                                        required
                                      />
                                    </div>
                                  ))}
                                </div>
                              </div>
                            </div>
                          ) : null}
                          <div>
                            <CFormLabel>Kiểu hiển thị phương án</CFormLabel>
                            <CFormSelect value={categoryForm.displayMode} onChange={(e) => setCategoryForm((v) => ({ ...v, displayMode: e.target.value }))}>
                              {DISPLAY_MODE_OPTIONS.map((mode) => (
                                <option key={mode.value} value={mode.value}>{mode.label}</option>
                              ))}
                            </CFormSelect>
                          </div>
                          <CFormCheck label='Hạng mục bắt buộc (áp dụng khi ALLOW_PARTIAL)' checked={categoryForm.isRequired} onChange={(e) => setCategoryForm((v) => ({ ...v, isRequired: e.target.checked }))} />
                          <div className='d-flex gap-2'>
                            <CButton type='submit' color='primary' disabled={busy}>{categoryForm.id ? 'Cập nhật' : 'Thêm'}</CButton>
                            {categoryForm.id ? <CButton type='button' color='light' onClick={() => setCategoryForm({ id: null, title: '', description: '', sortOrder: '', voteType: 'SINGLE', minSelections: '', maxSelections: '', rankCount: '3', rankWeights: {}, isRequired: true, displayMode: 'TEXT_LIST' })}>Hủy</CButton> : null}
                          </div>
                        </CForm>
                      </CCardBody>
                    </CCard>
                  </div>
                  <div className='col-lg-7'>
                    <CTable responsive hover><CTableHead><CTableRow><CTableHeaderCell>Hạng mục</CTableHeaderCell><CTableHeaderCell>Rule</CTableHeaderCell><CTableHeaderCell>Thao tác</CTableHeaderCell></CTableRow></CTableHead><CTableBody>
                      {data.categories.map((category) => (
                        <CTableRow key={category.id}>
                          <CTableDataCell><strong>{category.title}</strong><div className='small text-muted'>{category.description || '-'}</div></CTableDataCell>
                          <CTableDataCell>{category.voteType}{category.voteType === 'MULTIPLE' ? ` (${category.minSelections}-${category.maxSelections})` : ''}{category.voteType === 'RANKED' ? ` (${category.rankCount})` : ''}{` · ${displayModeLabel(category.displayMode)}`}{!category.isRequired ? ' · optional' : ''}</CTableDataCell>
                          <CTableDataCell>
                            <div className='d-flex gap-1'>
                              <CButton size='sm' color='warning' variant='outline' onClick={() => editCategory(category)}>Sửa</CButton>
                              <CButton size='sm' color='danger' variant='outline' onClick={() => { if (window.confirm('Xóa logic hạng mục?')) perform(() => deleteVoteCategory(id, category.id), 'Đã xóa hạng mục') }}>Xóa</CButton>
                            </div>
                          </CTableDataCell>
                        </CTableRow>
                      ))}
                    </CTableBody></CTable>
                  </div>
                </div>
              ) : null}

              {activeTab === 'options' ? (
                <div className='row g-3'>
                  <div className='col-lg-5'>
                    <CCard className='border'>
                      <CCardHeader><strong>{optionForm.id ? 'Sửa phương án' : 'Thêm phương án'}</strong></CCardHeader>
                      <CCardBody>
                        <CForm onSubmit={saveOption} className='d-grid gap-2'>
                          <div><CFormLabel>Hạng mục</CFormLabel><CFormSelect value={optionForm.categoryId} onChange={(e) => { const nextCategoryId = e.target.value; writeLastOptionCategoryId(id, nextCategoryId); setOptionForm((v) => ({ ...v, categoryId: nextCategoryId })) }} required><option value=''>-- Chọn hạng mục --</option>{data.categories.map((category) => <option value={category.id} key={category.id}>{category.title}</option>)}</CFormSelect></div>
                          <div><CFormLabel>Tiêu đề</CFormLabel><CFormInput value={optionForm.title} onChange={(e) => setOptionForm((v) => ({ ...v, title: e.target.value }))} required /></div>
                          <div><CFormLabel>Mô tả</CFormLabel><CFormTextarea rows={2} value={optionForm.description} onChange={(e) => setOptionForm((v) => ({ ...v, description: e.target.value }))} /></div>
                          <div><CFormLabel>Thứ tự</CFormLabel><CFormInput type='number' value={optionForm.displayOrder} onChange={(e) => setOptionForm((v) => ({ ...v, displayOrder: e.target.value }))} /></div>
                          <div><CFormLabel>Ảnh</CFormLabel><CFormInput type='file' accept='image/*' onChange={(e) => setOptionForm((v) => ({ ...v, imageFile: e.target.files?.[0] || null }))} /></div>
                          <div className='d-flex gap-2'>
                            <CButton type='submit' color='primary' disabled={busy}>{optionForm.id ? 'Cập nhật' : 'Thêm'}</CButton>
                            {optionForm.id ? <CButton type='button' color='light' onClick={() => setOptionForm({ id: null, categoryId: readLastOptionCategoryId(id), title: '', description: '', displayOrder: '', imageFile: null, imageAssetId: null })}>Hủy</CButton> : null}
                          </div>
                        </CForm>
                      </CCardBody>
                    </CCard>
                  </div>
                  <div className='col-lg-7'>
                    <CTable responsive hover align='middle'><CTableHead><CTableRow><CTableHeaderCell>Phương án</CTableHeaderCell><CTableHeaderCell>Hạng mục</CTableHeaderCell><CTableHeaderCell>Ảnh</CTableHeaderCell><CTableHeaderCell>Thao tác</CTableHeaderCell></CTableRow></CTableHead><CTableBody>
                      {flatOptions.map((option) => {
                        const imageUrl = resolveOptionImageUrl(option)
                        return (
                          <CTableRow key={option.id}>
                            <CTableDataCell><strong>{option.title}</strong><div className='small text-muted'>{option.description || '-'}</div></CTableDataCell>
                            <CTableDataCell>{option.categoryTitle}</CTableDataCell>
                            <CTableDataCell>{imageUrl ? <img src={imageUrl} alt='' style={{ width: 56, height: 56, objectFit: 'cover', borderRadius: 6 }} /> : '-'}</CTableDataCell>
                            <CTableDataCell>
                              <div className='d-flex gap-1'>
                                <CButton size='sm' color='warning' variant='outline' onClick={() => editOption(option)}>Sửa</CButton>
                                <CButton size='sm' color='danger' variant='outline' onClick={() => { if (window.confirm('Xóa logic phương án?')) perform(() => deleteVoteOption(id, option.id), 'Đã xóa phương án') }}>Xóa</CButton>
                              </div>
                            </CTableDataCell>
                          </CTableRow>
                        )
                      })}
                    </CTableBody></CTable>
                  </div>
                </div>
              ) : null}

              {activeTab === 'participants' ? (
                <div>
                  {campaign.participantScopeMode !== 'ASSIGNED' ? <div className='alert alert-info'>Chiến dịch áp dụng toàn bộ thành viên active của tenant.</div> : (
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
                        <CTableDataCell>{ballot.items.map((item) => `${item.categoryTitle}: ${item.optionTitle}${item.rankPosition ? ` (#${item.rankPosition})` : ''}`).join(', ') || '-'}</CTableDataCell>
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
                </div>
              ) : null}

              {activeTab === 'results' ? (
                <div>
                  <div className='d-flex justify-content-between align-items-center mb-3'><div>Phiếu hợp lệ: <strong>{results?.ballotCount || 0}</strong></div><CButton color='primary' variant='outline' onClick={exportExcel} disabled={busy}>Xuất Excel</CButton></div>
                  {Number(results?.ballotCount || 0) === 0 ? <div className='alert alert-info mb-0'>Chưa có kết quả bình chọn.</div> : (
                    <div className='d-grid gap-3'>
                      {results?.categories?.map((category) => (
                        <CCard key={category.categoryId} className='border'>
                          <CCardHeader><strong>{category.categoryTitle}</strong> <span className='text-muted small'>({category.voteType})</span></CCardHeader>
                          <CCardBody className='d-grid gap-2'>
                            {category.rows.map((row) => (
                              <div key={row.optionId} className='border rounded p-2'>
                                <strong>#{row.rank} {row.title}</strong>
                                <div className='small text-muted'>{category.voteType === 'RANKED' ? `${row.score} điểm` : `${row.votes} lượt`} · {row.percentage}%</div>
                              </div>
                            ))}
                          </CCardBody>
                        </CCard>
                      ))}
                    </div>
                  )}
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

