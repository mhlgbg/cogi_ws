import { useEffect, useMemo, useState } from 'react'
import {
  CAlert,
  CButton,
  CCard,
  CCardBody,
  CCardHeader,
  CCol,
  CFormSwitch,
  CFormInput,
  CFormLabel,
  CFormSelect,
  CFormTextarea,
  CRow,
  CSpinner,
} from '@coreui/react'
import {
  getFeeCollectionConfig,
  getFeeCollectionPaymentProfiles,
  updateFeeCollectionConfig,
} from '../services/paymentTrackingService'

function getApiMessage(error, fallback) {
  return error?.response?.data?.error?.message || error?.response?.data?.message || error?.message || fallback
}

export default function FeeCollectionConfigPage() {
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [profiles, setProfiles] = useState([])
  const [initialProfileId, setInitialProfileId] = useState('')
  const [form, setForm] = useState({
    enabled: true,
    accessToken: '',
    paymentProfileId: '',
    transferContentTemplate: '{learnerCode}',
    paymentInstruction: '',
    reconciliationNotice: '',
    supportContact: '',
  })

  useEffect(() => {
    let mounted = true
    async function load() {
      setLoading(true)
      setError('')
      try {
        const [config, rows] = await Promise.all([
          getFeeCollectionConfig(),
          getFeeCollectionPaymentProfiles(),
        ])
        if (!mounted) return
        setProfiles(rows)
        const initialProfileIdValue = config?.paymentProfileId ? String(config.paymentProfileId) : ''
        setInitialProfileId(initialProfileIdValue)
        setForm({
          enabled: config?.enabled !== false,
          accessToken: config?.accessToken || '',
          paymentProfileId: initialProfileIdValue,
          transferContentTemplate: config?.transferContentTemplate || '{learnerCode}',
          paymentInstruction: config?.paymentInstruction || '',
          reconciliationNotice: config?.reconciliationNotice || '',
          supportContact: config?.supportContact || '',
        })
      } catch (loadError) {
        if (mounted) setError(getApiMessage(loadError, 'Không tải được cấu hình khoản thu'))
      } finally {
        if (mounted) setLoading(false)
      }
    }
    load()
    return () => { mounted = false }
  }, [])

  const selectedProfile = useMemo(
    () => profiles.find((profile) => String(profile.id) === String(form.paymentProfileId)) || null,
    [profiles, form.paymentProfileId],
  )

  const transferPreview = useMemo(() => {
    const learnerCode = 'G37242'
    const learnerName = 'NGUYEN VAN AN'
    return String(form.transferContentTemplate || '')
      .replaceAll('{learnerCode}', learnerCode)
      .replaceAll('{fullName}', learnerName)
  }, [form.transferContentTemplate])

  async function save() {
    setSaving(true)
    setError('')
    setSuccess('')
    try {
      if (String(form.paymentProfileId) !== initialProfileId &&
        !window.confirm('Xác nhận thay đổi hồ sơ nhận thanh toán học phí?')) return
      await updateFeeCollectionConfig({
        enabled: form.enabled,
        accessToken: form.accessToken,
        paymentProfileId: form.paymentProfileId ? Number(form.paymentProfileId) : null,
        transferContentTemplate: form.transferContentTemplate,
        paymentInstruction: form.paymentInstruction,
        reconciliationNotice: form.reconciliationNotice,
        supportContact: form.supportContact,
      })
      setInitialProfileId(String(form.paymentProfileId))
      setSuccess('Đã lưu cấu hình khoản thu.')
    } catch (saveError) {
      setError(getApiMessage(saveError, 'Không thể lưu cấu hình khoản thu'))
    } finally {
      setSaving(false)
    }
  }

  if (loading) return <div className='text-center py-5'><CSpinner /></div>

  return (
    <CRow className='g-4'>
      <CCol xs={12}>
        <CCard>
          <CCardHeader><strong>Cấu hình khoản thu</strong></CCardHeader>
          <CCardBody>
            {error ? <CAlert color='danger'>{error}</CAlert> : null}
            {success ? <CAlert color='success'>{success}</CAlert> : null}

            <CRow className='g-3'>
              <CCol xs={12}>
                <CFormSwitch
                  label='Bật tra cứu học phí công khai'
                  checked={form.enabled}
                  onChange={(event) => setForm((current) => ({ ...current, enabled: event.target.checked }))}
                />
              </CCol>
              <CCol md={8}>
                <CFormLabel>Hồ sơ nhận thanh toán học phí</CFormLabel>
                <CFormSelect
                  value={form.paymentProfileId}
                  onChange={(event) => setForm((current) => ({ ...current, paymentProfileId: event.target.value }))}
                >
                  <option value=''>Chưa cấu hình hồ sơ nhận học phí</option>
                  {profiles.map((profile) => (
                    <option key={profile.id} value={profile.id}>
                      {profile.name} - {profile.bankName} - {profile.accountNumber}{profile.isDefault ? ' (mặc định tenant)' : ''}
                    </option>
                  ))}
                </CFormSelect>
              </CCol>
              <CCol md={4}>
                <CFormInput
                  label='Mã truy cập tra cứu'
                  value={form.accessToken}
                  onChange={(event) => setForm((current) => ({ ...current, accessToken: event.target.value }))}
                />
              </CCol>

              {selectedProfile ? (
                <CCol xs={12}>
                  <CCard className='bg-body-tertiary'>
                    <CCardBody>
                      <div><strong>Ngân hàng:</strong> {selectedProfile.bankName || '-'}</div>
                      <div><strong>Số tài khoản:</strong> {selectedProfile.accountNumber || '-'}</div>
                      <div><strong>Chủ tài khoản:</strong> {selectedProfile.accountHolder || '-'}</div>
                      <div className='small text-body-secondary mt-2'>Thông tin chỉ đọc. Tài khoản được quản lý tại Hồ sơ thanh toán dùng chung.</div>
                    </CCardBody>
                  </CCard>
                </CCol>
              ) : (
                <CCol xs={12}><CAlert color='warning'>Chưa cấu hình hồ sơ nhận học phí. Tra cứu công nợ vẫn hoạt động nhưng không sinh VietQR.</CAlert></CCol>
              )}

              <CCol md={8}>
                <CFormInput
                  label='Mẫu nội dung chuyển khoản'
                  value={form.transferContentTemplate}
                  onChange={(event) => setForm((current) => ({ ...current, transferContentTemplate: event.target.value }))}
                />
                <div className='small text-body-secondary mt-1'>Biến hỗ trợ: {'{learnerCode}'} và {'{fullName}'}</div>
              </CCol>
              <CCol md={4}>
                <CFormInput label='Ví dụ xem trước' value={transferPreview} readOnly />
              </CCol>
              <CCol xs={12}>
                <CFormTextarea
                  label='Hướng dẫn thanh toán'
                  rows={3}
                  value={form.paymentInstruction}
                  onChange={(event) => setForm((current) => ({ ...current, paymentInstruction: event.target.value }))}
                />
              </CCol>
              <CCol md={6}>
                <CFormInput
                  label='Thông báo thời gian đối soát'
                  value={form.reconciliationNotice}
                  onChange={(event) => setForm((current) => ({ ...current, reconciliationNotice: event.target.value }))}
                />
              </CCol>
              <CCol md={6}>
                <CFormInput
                  label='Thông tin hỗ trợ'
                  value={form.supportContact}
                  onChange={(event) => setForm((current) => ({ ...current, supportContact: event.target.value }))}
                />
              </CCol>
              <CCol xs={12} className='d-flex justify-content-end'>
                <CButton color='primary' disabled={saving} onClick={save}>
                  {saving ? 'Đang lưu...' : 'Lưu cấu hình'}
                </CButton>
              </CCol>
            </CRow>
          </CCardBody>
        </CCard>
      </CCol>
    </CRow>
  )
}
