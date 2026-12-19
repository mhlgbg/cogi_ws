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
import {
  buildFeeLookupDetailPath,
  filterFeeLookupLearners,
  readFeeLookupViewMode,
  saveFeeLookupViewMode,
} from '../utils/feeLookupViewMode'
import './FeeLookupPublicPage.css'

function money(value) {
  return new Intl.NumberFormat('vi-VN').format(Number(value || 0))
}

function ViewModeIcon({ mode }) {
  if (mode === 'list') {
    return (
      <svg className='fee-lookup-view-icon' viewBox='0 0 20 20' aria-hidden='true'>
        <path d='M3 4h2v2H3V4Zm4 0h10v2H7V4ZM3 9h2v2H3V9Zm4 0h10v2H7V9ZM3 14h2v2H3v-2Zm4 0h10v2H7v-2Z' />
      </svg>
    )
  }

  return (
    <svg className='fee-lookup-view-icon' viewBox='0 0 20 20' aria-hidden='true'>
      <path d='M3 3h6v6H3V3Zm8 0h6v6h-6V3ZM3 11h6v6H3v-6Zm8 0h6v6h-6v-6Z' />
    </svg>
  )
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
  const [viewMode, setViewMode] = useState(() => {
    try {
      return readFeeLookupViewMode(window.localStorage)
    } catch {
      return 'grid'
    }
  })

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
    return filterFeeLookupLearners(classData?.learners, keyword)
  }, [classData, keyword])

  async function copyText(value) {
    if (!value) return
    try {
      await navigator.clipboard?.writeText(value)
    } catch {
      // Clipboard access can be blocked by browser policy.
    }
  }

  function selectViewMode(nextMode) {
    setViewMode(nextMode)
    try {
      saveFeeLookupViewMode(window.localStorage, nextMode)
    } catch {
      // Keep the in-memory selection when browser storage is unavailable.
    }
  }

  function openLearnerDetail(learner) {
    navigate(buildFeeLookupDetailPath(learner.code, accessToken))
  }

  if (loading) return <div className='p-4 text-center'><CSpinner /></div>
  if (error) return <div className='p-4'><CAlert color='danger'>{error}</CAlert></div>

  if (detail) {
    return (
      <div className='fee-lookup-page p-3 p-md-4'>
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
    <div className={`fee-lookup-page p-3 p-md-4 ${viewMode === 'grid' ? 'fee-lookup-page-wide' : ''}`}>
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
      <div className='fee-lookup-toolbar mb-3'>
        <CFormInput
          className='fee-lookup-search'
          placeholder='Tìm theo mã học sinh hoặc họ tên'
          value={keyword}
          onChange={(event) => setKeyword(event.target.value)}
        />
        <div className='fee-lookup-view-switch' role='group' aria-label='Chế độ hiển thị báo phí'>
          <CButton
            color='secondary'
            variant={viewMode === 'grid' ? undefined : 'outline'}
            className={viewMode === 'grid' ? 'fee-lookup-view-button active' : 'fee-lookup-view-button'}
            aria-label='Hiển thị dạng lưới'
            title='Dạng lưới'
            aria-pressed={viewMode === 'grid'}
            onClick={() => selectViewMode('grid')}
          >
            <ViewModeIcon mode='grid' />
          </CButton>
          <CButton
            color='secondary'
            variant={viewMode === 'list' ? undefined : 'outline'}
            className={viewMode === 'list' ? 'fee-lookup-view-button active' : 'fee-lookup-view-button'}
            aria-label='Hiển thị dạng danh sách'
            title='Dạng danh sách'
            aria-pressed={viewMode === 'list'}
            onClick={() => selectViewMode('list')}
          >
            <ViewModeIcon mode='list' />
          </CButton>
        </div>
      </div>
      {viewMode === 'grid' ? (
        filteredLearners.length ? (
          <div className='fee-lookup-grid'>
            {filteredLearners.map((learner) => (
              <CCard key={learner.code} className='fee-lookup-card h-100'>
                <CCardBody className='fee-lookup-card-body'>
                  <div>
                    <div className='fw-semibold fee-lookup-card-name'>{learner.fullName}</div>
                    <div className='small text-body-secondary'>Mã học sinh: {learner.code}</div>
                  </div>
                  <div className='fee-lookup-card-amount'>
                    <div className='small text-body-secondary'>Số tiền báo phí</div>
                    <div className='fw-semibold text-danger'>{money(learner.remaining)} đ</div>
                  </div>
                  <CButton
                    size='sm'
                    color='secondary'
                    variant='outline'
                    className='align-self-start'
                    onClick={() => openLearnerDetail(learner)}
                  >
                    Xem chi tiết
                  </CButton>
                </CCardBody>
              </CCard>
            ))}
          </div>
        ) : (
          <CCard>
            <CCardBody>
              <CAlert color='info' className='mb-0'>
                {Number(classData?.statistics?.totalLearners || 0) === 0
                  ? 'Lớp chưa có học sinh.'
                  : 'Chưa có học sinh nào trong báo phí cần thanh toán.'}
              </CAlert>
            </CCardBody>
          </CCard>
        )
      ) : (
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
                    <CButton size='sm' color='primary' variant='outline' onClick={() => openLearnerDetail(learner)}>Xem chi tiết</CButton>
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
      )}
    </div>
  )
}
