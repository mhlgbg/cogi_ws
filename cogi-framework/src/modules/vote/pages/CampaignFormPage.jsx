import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CButton, CCard, CCardBody, CCardHeader, CCol, CForm, CFormCheck, CFormInput, CFormLabel, CFormSelect, CFormTextarea, CRow } from '@coreui/react'
import { createVoteCampaign } from '../services/voteService'

function message(error) {
  return error?.response?.data?.error?.message || error?.response?.data?.message || error?.message || 'Không thể tạo chiến dịch'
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

function buildRankWeights(rankCount, rankWeights) {
  const result = {}
  for (let rank = 1; rank <= rankCount; rank += 1) {
    const raw = rankWeights?.[rank] ?? rankWeights?.[String(rank)]
    const score = typeof raw === 'number' ? raw : Number(String(raw ?? '').trim())
    if (!Number.isFinite(score) || score < 0) {
      throw new Error(`Điểm cho hạng ${rank} không hợp lệ`)
    }
    result[rank] = score
  }
  return result
}

function buildCategory(form) {
  const category = {
    title: form.categoryTitle || 'Hạng mục 1',
    description: form.categoryDescription || '',
    sortOrder: 0,
    voteType: form.voteType,
    isRequired: true,
    displayMode: form.displayMode || 'TEXT_LIST',
  }
  if (form.voteType === 'MULTIPLE') {
    category.minSelections = form.minSelections || 1
    category.maxSelections = form.maxSelections || form.minSelections || 1
  }
  if (form.voteType === 'RANKED') {
    const rankCount = parseRankCount(form.rankCount, 1)
    category.rankCount = rankCount
    category.rankWeights = buildRankWeights(rankCount, form.rankWeights)
  }
  return category
}

export default function CampaignFormPage() {
  const navigate = useNavigate()
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [form, setForm] = useState({
    name: '',
    description: '',
    completionPolicy: 'ALL_REQUIRED',
    participantScopeMode: 'ALL_TENANT',
    categoryTitle: 'Hạng mục 1',
    categoryDescription: '',
    voteType: 'SINGLE',
    minSelections: '1',
    maxSelections: '1',
    rankCount: '3',
    rankWeights: {},
    displayMode: 'TEXT_LIST',
    resultPublished: false,
    identityDetailPublished: false,
    startAt: '',
    endAt: '',
  })

  function setField(name, value) {
    setForm((prev) => ({ ...prev, [name]: value }))
  }

  function setVoteType(nextVoteType) {
    setForm((previous) => {
      if (nextVoteType === 'RANKED') {
        const rankCount = parseRankCount(previous.rankCount, 3)
        return {
          ...previous,
          voteType: nextVoteType,
          rankCount: String(rankCount),
          rankWeights: normalizeRankWeightsByCount(previous.rankWeights, rankCount),
        }
      }
      return {
        ...previous,
        voteType: nextVoteType,
      }
    })
  }

  function setRankCount(value) {
    setForm((previous) => {
      const rankCount = parseRankCount(value, 1)
      return {
        ...previous,
        rankCount: String(rankCount),
        rankWeights: normalizeRankWeightsByCount(previous.rankWeights, rankCount),
      }
    })
  }

  async function submit(event) {
    event.preventDefault()
    setSubmitting(true)
    setError('')
    try {
      const data = await createVoteCampaign({
        ...form,
        categories: [buildCategory(form)],
      })
      navigate(`/vote/campaigns/${data.id}`)
    } catch (requestError) {
      setError(message(requestError))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className='container-fluid py-4'>
      <CCard className='border-0 shadow-sm'>
        <CCardHeader className='d-flex justify-content-between align-items-center'>
          <strong>Tạo chiến dịch bình chọn</strong>
          <CButton color='light' onClick={() => navigate('/vote/campaigns')}>Quay lại</CButton>
        </CCardHeader>
        <CCardBody>
          {error ? <div className='alert alert-danger'>{error}</div> : null}
          <CForm onSubmit={submit}>
            <CRow className='g-3'>
              <CCol md={6}>
                <CFormLabel>Tên chiến dịch</CFormLabel>
                <CFormInput value={form.name} onChange={(event) => setField('name', event.target.value)} required />
              </CCol>
              <CCol md={3}>
                <CFormLabel>completionPolicy</CFormLabel>
                <CFormSelect value={form.completionPolicy} onChange={(event) => setField('completionPolicy', event.target.value)}>
                  <option value='ALL_REQUIRED'>ALL_REQUIRED</option>
                  <option value='ALLOW_PARTIAL'>ALLOW_PARTIAL</option>
                </CFormSelect>
              </CCol>
              <CCol md={3}>
                <CFormLabel>Phạm vi người tham gia</CFormLabel>
                <CFormSelect value={form.participantScopeMode} onChange={(event) => setField('participantScopeMode', event.target.value)}>
                  <option value='ALL_TENANT'>Toàn bộ thành viên tenant</option>
                  <option value='ASSIGNED'>Danh sách được chỉ định</option>
                </CFormSelect>
              </CCol>

              <CCol xs={12}>
                <CFormLabel>Mô tả chiến dịch</CFormLabel>
                <CFormTextarea rows={2} value={form.description} onChange={(event) => setField('description', event.target.value)} />
              </CCol>

              <CCol xs={12}><hr className='my-0' /></CCol>
              <CCol xs={12}><strong>Hạng mục mặc định khi tạo mới</strong></CCol>
              <CCol md={6}><CFormLabel>Tên hạng mục</CFormLabel><CFormInput value={form.categoryTitle} onChange={(event) => setField('categoryTitle', event.target.value)} required /></CCol>
              <CCol md={3}>
                <CFormLabel>Hình thức</CFormLabel>
                <CFormSelect value={form.voteType} onChange={(event) => setVoteType(event.target.value)}>
                  <option value='SINGLE'>SINGLE</option>
                  <option value='MULTIPLE'>MULTIPLE</option>
                  <option value='RANKED'>RANKED</option>
                </CFormSelect>
              </CCol>
              <CCol md={3}>
                <CFormLabel>Kiểu hiển thị phương án</CFormLabel>
                <CFormSelect value={form.displayMode} onChange={(event) => setField('displayMode', event.target.value)}>
                  <option value='TEXT_LIST'>Danh sách văn bản</option>
                  <option value='IMAGE_LIST'>Danh sách kèm ảnh</option>
                  <option value='IMAGE_GRID'>Lưới thẻ ảnh</option>
                </CFormSelect>
              </CCol>
              <CCol md={3} className='d-flex align-items-end'>
                <CFormCheck label='Công bố tổng hợp' checked={form.resultPublished} onChange={(event) => setField('resultPublished', event.target.checked)} />
              </CCol>
              <CCol xs={12}><CFormLabel>Mô tả hạng mục</CFormLabel><CFormTextarea rows={2} value={form.categoryDescription} onChange={(event) => setField('categoryDescription', event.target.value)} /></CCol>

              {form.voteType === 'MULTIPLE' ? (
                <>
                  <CCol md={3}><CFormLabel>Min</CFormLabel><CFormInput type='number' min='1' value={form.minSelections} onChange={(event) => setField('minSelections', event.target.value)} /></CCol>
                  <CCol md={3}><CFormLabel>Max</CFormLabel><CFormInput type='number' min='1' value={form.maxSelections} onChange={(event) => setField('maxSelections', event.target.value)} /></CCol>
                </>
              ) : null}
              {form.voteType === 'RANKED' ? (
                <>
                  <CCol md={3}><CFormLabel>Số hạng</CFormLabel><CFormInput type='number' min='1' value={form.rankCount} onChange={(event) => setRankCount(event.target.value)} /></CCol>
                  <CCol md={9}>
                    <CFormLabel>Điểm theo hạng</CFormLabel>
                    <CRow className='g-2'>
                      {Array.from({ length: parseRankCount(form.rankCount, 1) }, (_, index) => index + 1).map((rank) => (
                        <CCol xs={6} md={3} key={rank}>
                          <CFormLabel className='small'>Hạng {rank}</CFormLabel>
                          <CFormInput type='number' min='0' step='0.01' value={form.rankWeights?.[rank] ?? ''} onChange={(event) => setForm((previous) => ({ ...previous, rankWeights: { ...(previous.rankWeights || {}), [rank]: event.target.value } }))} required />
                        </CCol>
                      ))}
                    </CRow>
                  </CCol>
                </>
              ) : null}

              <CCol md={6}><CFormLabel>Bắt đầu</CFormLabel><CFormInput type='datetime-local' value={form.startAt} onChange={(event) => setField('startAt', event.target.value)} /></CCol>
              <CCol md={6}><CFormLabel>Kết thúc</CFormLabel><CFormInput type='datetime-local' value={form.endAt} onChange={(event) => setField('endAt', event.target.value)} /></CCol>
              <CCol xs={12}><CFormCheck label='Công bố danh tính và phiếu chi tiết' checked={form.identityDetailPublished} onChange={(event) => setField('identityDetailPublished', event.target.checked)} /></CCol>
              <CCol xs={12}>
                <CButton type='submit' color='primary' disabled={submitting}>{submitting ? 'Đang lưu...' : 'Tạo chiến dịch'}</CButton>
              </CCol>
            </CRow>
          </CForm>
        </CCardBody>
      </CCard>
    </div>
  )
}

