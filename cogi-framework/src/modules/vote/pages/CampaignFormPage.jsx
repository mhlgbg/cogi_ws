import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CButton, CCard, CCardBody, CCardHeader, CCol, CForm, CFormInput, CFormLabel, CFormSelect, CFormTextarea, CRow } from '@coreui/react'
import { createVoteCampaign } from '../services/voteService'

function message(error) {
  return error?.response?.data?.error?.message || error?.response?.data?.message || error?.message || 'Không thể tạo chiến dịch'
}

export default function CampaignFormPage() {
  const navigate = useNavigate()
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [form, setForm] = useState({
    name: '',
    description: '',
    voteType: 'SINGLE',
    participantScopeMode: 'ALL_TENANT',
    minSelections: '',
    maxSelections: '',
    rankCount: '',
    rankScoreConfig: '{"1":5,"2":3,"3":1}',
    startAt: '',
    endAt: '',
  })

  function setField(name, value) {
    setForm((prev) => ({ ...prev, [name]: value }))
  }

  async function submit(event) {
    event.preventEvent?.()
    event.preventDefault()
    setSubmitting(true)
    setError('')
    try {
      let rankScoreConfig = null
      if (form.voteType === 'RANKED') {
        try { rankScoreConfig = JSON.parse(form.rankScoreConfig) } catch { throw new Error('Cấu hình điểm xếp hạng phải là JSON hợp lệ') }
      }
      const data = await createVoteCampaign({
        ...form,
        rankScoreConfig,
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
        <CCardHeader className='d-flex justify-content-between align-items-center bg-white'>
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
                <CFormLabel>Hình thức</CFormLabel>
                <CFormSelect value={form.voteType} onChange={(event) => setField('voteType', event.target.value)}>
                  <option value='SINGLE'>Chọn một</option>
                  <option value='MULTIPLE'>Chọn nhiều</option>
                  <option value='RANKED'>Xếp hạng</option>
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
                <CFormLabel>Mô tả</CFormLabel>
                <CFormTextarea rows={3} value={form.description} onChange={(event) => setField('description', event.target.value)} />
              </CCol>
              {form.voteType === 'MULTIPLE' ? (
                <>
                  <CCol md={3}><CFormLabel>Số lựa chọn tối thiểu</CFormLabel><CFormInput type='number' min='1' value={form.minSelections} onChange={(event) => setField('minSelections', event.target.value)} /></CCol>
                  <CCol md={3}><CFormLabel>Số lựa chọn tối đa</CFormLabel><CFormInput type='number' min='1' value={form.maxSelections} onChange={(event) => setField('maxSelections', event.target.value)} /></CCol>
                </>
              ) : null}
              {form.voteType === 'RANKED' ? (
                <>
                  <CCol md={3}><CFormLabel>Số hạng</CFormLabel><CFormInput type='number' min='1' value={form.rankCount} onChange={(event) => setField('rankCount', event.target.value)} /></CCol>
                  <CCol md={9}><CFormLabel>Cấu hình điểm JSON</CFormLabel><CFormInput value={form.rankScoreConfig} onChange={(event) => setField('rankScoreConfig', event.target.value)} /></CCol>
                </>
              ) : null}
              <CCol md={6}><CFormLabel>Bắt đầu</CFormLabel><CFormInput type='datetime-local' value={form.startAt} onChange={(event) => setField('startAt', event.target.value)} /></CCol>
              <CCol md={6}><CFormLabel>Kết thúc</CFormLabel><CFormInput type='datetime-local' value={form.endAt} onChange={(event) => setField('endAt', event.target.value)} /></CCol>
              <CCol xs={12}>
                <CButton type='submit' color='primary' disabled={submitting}>{submitting ? 'Đang lưu...' : 'Lưu chiến dịch'}</CButton>
              </CCol>
            </CRow>
          </CForm>
        </CCardBody>
      </CCard>
    </div>
  )
}
