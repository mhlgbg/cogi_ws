import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  CAlert, CButton, CCard, CCardBody, CCol, CFormInput, CRow,
  CSpinner, CTable, CTableBody, CTableDataCell, CTableHead,
  CTableHeaderCell, CTableRow,
} from '@coreui/react'
import {
  getPublicFeeLookupConfig,
  getPublicFeeLookupClass,
  getPublicFeeLookupDetail,
} from '../services/feeLookupPublicService'

function money(value) {
  return new Intl.NumberFormat('vi-VN').format(Number(value || 0))
}

export default function FeeLookupPublicPage() {
  const navigate = useNavigate()
  const params = useParams()
  const [searchParams] = useSearchParams()
  const tenantCode = params.tenantCode || searchParams.get('tenantCode') || ''
  const classCode = params.classCode || searchParams.get('classCode') || ''
  const learnerCode = params.learnerCode || ''
  const accessToken = searchParams.get('accessToken') || searchParams.get('token') || ''
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [config, setConfig] = useState(null)
  const [classData, setClassData] = useState(null)
  const [detail, setDetail] = useState(null)
  const [keyword, setKeyword] = useState('')

  useEffect(() => {
    let robots = document.querySelector('meta[name="robots"]')
    if (!robots) {
      robots = document.createElement('meta')
      robots.setAttribute('name', 'robots')
      document.head.appendChild(robots)
    }
    robots.setAttribute('content', 'noindex,nofollow,noarchive')
  }, [])

  useEffect(() => {
    let mounted = true
    async function load() {
      setLoading(true)
      setError('')
      try {
        const nextConfig = await getPublicFeeLookupConfig({ tenantCode, accessToken })
        if (!mounted) return
        setConfig(nextConfig)
        if (learnerCode) {
          const nextDetail = await getPublicFeeLookupDetail({ tenantCode, accessToken, classCode, learnerCode })
          if (mounted) setDetail(nextDetail)
        } else {
          const nextClass = await getPublicFeeLookupClass({ tenantCode, accessToken, classCode })
          if (mounted) setClassData(nextClass)
        }
      } catch (requestError) {
        if (mounted) setError(requestError?.response?.data?.error?.message || 'Không thể tải dữ liệu tra cứu.')
      } finally {
        if (mounted) setLoading(false)
      }
    }
    if (classCode) load()
    else {
      setLoading(false)
      setError('Thiếu mã lớp.')
    }
    return () => { mounted = false }
  }, [tenantCode, classCode, learnerCode, accessToken])

  const filteredLearners = useMemo(() => {
    const rows = Array.isArray(classData?.learners) ? classData.learners : []
    const key = keyword.trim().toLowerCase()
    if (!key) return rows
    return rows.filter((row) => `${row.code} ${row.fullName}`.toLowerCase().includes(key))
  }, [classData, keyword])

  async function copyText(value) {
    if (!value) return
    try { await navigator.clipboard?.writeText(value) } catch {}
  }

  if (loading) return <div className='p-4 text-center'><CSpinner /></div>
  if (error) return <div className='p-4'><CAlert color='danger'>{error}</CAlert></div>

  if (detail) {
    return (
      <div className='p-3 p-md-4' style={{ maxWidth: 980, margin: '0 auto' }}>
        <CButton color='secondary' variant='outline' className='mb-3' onClick={() => navigate(-1)}>Quay lại danh sách lớp</CButton>
        <CCard className='mb-3'>
          <CCardBody>
            <div className='small text-body-secondary'>{config?.tenantName || config?.unitName || 'Đơn vị'}</div>
            <h3 className='mb-1'>{detail.learner.fullName}</h3>
            <div>Mã học sinh: <strong>{detail.learner.code}</strong></div>
            <div className='fs-4 fw-semibold text-danger mt-2'>Tổng tiền học phí: {money(detail.remainingTotal)} đ</div>
          </CCardBody>
        </CCard>
        <CCard className='mb-3'>
          <CCardBody>
            <CTable hover responsive align='middle'>
              <CTableHead><CTableRow>
                <CTableHeaderCell>Nội dung</CTableHeaderCell>
                <CTableHeaderCell className='text-end'>SL</CTableHeaderCell>
                <CTableHeaderCell className='text-end'>Đơn giá</CTableHeaderCell>
                <CTableHeaderCell className='text-end'>Phải thu</CTableHeaderCell>
                <CTableHeaderCell className='text-end'>Đã thu</CTableHeaderCell>
                <CTableHeaderCell className='text-end'>Còn thu</CTableHeaderCell>
              </CTableRow></CTableHead>
              <CTableBody>
                {(detail.fees || []).length ? detail.fees.map((fee) => (
                  <CTableRow key={fee.id}>
                    <CTableDataCell>{fee.name || '-'}</CTableDataCell>
                    <CTableDataCell className='text-end'>{fee.quantity}</CTableDataCell>
                    <CTableDataCell className='text-end'>{money(fee.unitPrice)}</CTableDataCell>
                    <CTableDataCell className='text-end'>{money(fee.amount)}</CTableDataCell>
                    <CTableDataCell className='text-end'>{money(fee.paid)}</CTableDataCell>
                    <CTableDataCell className='text-end fw-semibold text-danger'>{money(fee.remaining)}</CTableDataCell>
                  </CTableRow>
                )) : <CTableRow><CTableDataCell colSpan={6} className='text-center'>Không có khoản phí còn nợ.</CTableDataCell></CTableRow>}
              </CTableBody>
            </CTable>
          </CCardBody>
        </CCard>
        {detail.remainingTotal <= 0 ? (
          <CAlert color='success'>Học sinh đã thanh toán đủ tất cả khoản phí công bố.</CAlert>
        ) : detail.payment?.qrDataUrl ? (
          <CCard>
            <CCardBody className='text-center'>
              <h5 className='mb-3'>Thanh toán VietQR</h5>
              <div className='d-inline-block p-2 bg-white rounded'>
                <img
                  src={detail.payment.qrDataUrl}
                  alt='VietQR'
                  style={{ display: 'block', maxWidth: 360, width: 'min(360px, 82vw)', height: 'auto', background: '#fff' }}
                />
              </div>
              <div className='mt-3 mx-auto text-start' style={{ maxWidth: 520 }}>
                <div className='d-flex justify-content-between align-items-center gap-2 border-bottom py-2'>
                  <span><strong>Ngân hàng:</strong> {detail.payment.bankName || '-'}</span>
                </div>
                <div className='d-flex justify-content-between align-items-center gap-2 border-bottom py-2'>
                  <span><strong>Chủ tài khoản:</strong> {detail.payment.accountHolder || '-'}</span>
                </div>
                <div className='d-flex justify-content-between align-items-center gap-2 border-bottom py-2'>
                  <span><strong>Số tài khoản:</strong> {detail.payment.accountNumber || '-'}</span>
                  <CButton size='sm' color='secondary' variant='outline' onClick={() => copyText(detail.payment.accountNumber)}>Sao chép</CButton>
                </div>
                <div className='d-flex justify-content-between align-items-center gap-2 border-bottom py-2'>
                  <span><strong>Số tiền:</strong> {money(detail.remainingTotal)} đ</span>
                  <CButton size='sm' color='secondary' variant='outline' onClick={() => copyText(String(detail.remainingTotal))}>Sao chép</CButton>
                </div>
                <div className='d-flex justify-content-between align-items-center gap-2 py-2'>
                  <span className='text-break'><strong>Nội dung chuyển khoản:</strong> {detail.payment.transferContent || '-'}</span>
                  <CButton size='sm' color='secondary' variant='outline' onClick={() => copyText(detail.payment.transferContent)}>Sao chép</CButton>
                </div>
              </div>
              {detail.payment.paymentInstruction ? (
                <CAlert color='info' className='text-start mt-3 mb-2' style={{ whiteSpace: 'pre-wrap' }}>
                  <strong>Hướng dẫn thanh toán</strong><br />
                  {detail.payment.paymentInstruction}
                </CAlert>
              ) : null}
              {detail.payment.reconciliationNotice ? (
                <CAlert color='warning' className='text-start mb-2' style={{ whiteSpace: 'pre-wrap' }}>
                  <strong>Thời gian đối soát</strong><br />
                  {detail.payment.reconciliationNotice}
                </CAlert>
              ) : null}
              {detail.payment.supportPhone || detail.payment.supportEmail ? (
                <CAlert color='secondary' className='text-start mb-0' style={{ whiteSpace: 'pre-wrap' }}>
                  <strong>Hỗ trợ</strong><br />
                  {[detail.payment.supportPhone, detail.payment.supportEmail].filter(Boolean).join(' · ')}
                </CAlert>
              ) : null}
            </CCardBody>
          </CCard>
        ) : (
          <CAlert color='warning'>
            Chưa cấu hình hồ sơ nhận thanh toán học phí hợp lệ. Tra cứu công nợ vẫn hoạt động, nhưng chưa thể sinh VietQR.
          </CAlert>
        )}
      </div>
    )
  }

  return (
    <div className='p-3 p-md-4' style={{ maxWidth: 980, margin: '0 auto' }}>
      <h2 className='mb-1'>Báo phí lớp {classData?.class?.code || classCode}</h2>
      <div className='text-body-secondary mb-1'>{config?.unitName || config?.tenantName || 'Đơn vị'}</div>
      <div className='text-body-secondary mb-3'>
        Lớp: {classData?.class?.name || '-'} · Mã lớp: {classData?.class?.code || classCode}
      </div>
      <CRow className='g-2 mb-3'>
        <CCol xs={12} sm={6}>
          <CCard className='h-100'>
            <CCardBody className='text-center'>
              <div className='small text-body-secondary'>Tổng số học sinh</div>
              <div className='fs-4 fw-semibold'>{Number(classData?.statistics?.totalLearners || 0)}</div>
            </CCardBody>
          </CCard>
        </CCol>
        <CCol xs={12} sm={6}>
          <CCard className='h-100'>
            <CCardBody className='text-center'>
              <div className='small text-body-secondary'>Học sinh trong báo phí</div>
              <div className='fs-5 fw-semibold text-danger'>
                {Number(classData?.statistics?.learnersInDebt || 0)} / {Number(classData?.statistics?.totalLearners || 0)}
              </div>
            </CCardBody>
          </CCard>
        </CCol>
      </CRow>
      <CFormInput className='mb-3' placeholder='Tìm theo mã học sinh hoặc họ tên' value={keyword} onChange={(event) => setKeyword(event.target.value)} />
      <CCard>
        <CCardBody>
          {filteredLearners.length ? (
            filteredLearners.map((learner) => (
              <div key={learner.code} className='d-flex justify-content-between align-items-center gap-3 border-bottom py-3'>
                <div>
                  <div className='fw-semibold'>{learner.fullName}</div>
                  <div className='small text-body-secondary'>{learner.code}</div>
                </div>
                <div className='text-end'>
                  <div className='fw-semibold text-danger'>{money(learner.remaining)} đ</div>
                  <CButton size='sm' color='primary' variant='outline' onClick={() => navigate(`learner/${encodeURIComponent(learner.code)}${accessToken ? `?accessToken=${encodeURIComponent(accessToken)}` : ''}`)}>Xem chi tiết</CButton>
                </div>
              </div>
            ))
          ) : (
            <CAlert color='info' className='mb-0'>
              {Number(classData?.statistics?.totalLearners || 0) === 0
                ? 'Lớp chưa có học sinh.'
                : 'Chưa có học sinh nào trong báo phí cần thanh toán.'}
            </CAlert>
          )}
        </CCardBody>
      </CCard>
    </div>
  )
}
