import { useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import {
  CAlert,
  CBadge,
  CButton,
  CCard,
  CCardBody,
  CCardHeader,
  CCol,
  CFormInput,
  CFormCheck,
  CFormLabel,
  CFormSelect,
  CModal,
  CModalBody,
  CModalFooter,
  CModalHeader,
  CModalTitle,
  CPagination,
  CPaginationItem,
  CRow,
  CSpinner,
  CTable,
  CTableBody,
  CTableDataCell,
  CTableHead,
  CTableHeaderCell,
  CTableRow,
} from '@coreui/react'
import { createManualPayment, getLearnerPaymentDebt, getPaymentTrackingPage, getReceivedPaymentProfiles } from '../services/paymentTrackingService'
import { getLearners } from '../services/feeSheetService'
import { useAuth } from '../../../contexts/AuthContext'
import { useTenant } from '../../../contexts/TenantContext'
import { processBankStatementManually } from '../services/bankReconciliationService'

function getApiMessage(error, fallback) {
  return error?.response?.data?.error?.message || error?.response?.data?.message || error?.message || fallback
}

function formatMoney(value) {
  const number = Number(value || 0)
  return new Intl.NumberFormat('vi-VN').format(number)
}

function formatDateTime(value) {
  if (!value) return '-'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '-'
  return date.toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })
}

function formatMethod(method) {
  const normalized = String(method || '').toLowerCase()
  if (normalized === 'transfer') return { color: 'info', label: 'Chuyển khoản' }
  if (normalized === 'other') return { color: 'secondary', label: 'Khác' }
  return { color: 'success', label: 'Tiền mặt' }
}

function formatProcessingStatus(status) {
  const normalized = String(status || '').toLowerCase()
  if (normalized === 'received') return 'Đã ghi nhận'
  if (normalized === 'identified') return 'Đã xác định học viên'
  if (normalized === 'allocated') return 'Đã phân bổ'
  if (normalized === 'unallocated') return 'Chưa phân bổ'
  if (normalized === 'cancelled') return 'Đã hủy'
  return status || '-'
}

function formatAllocationStatus(status) {
  const normalized = String(status || '').toLowerCase()
  if (normalized === 'allocated') return { color: 'success', label: 'Đã phân bổ hết' }
  if (normalized === 'partial') return { color: 'warning', label: 'Phân bổ một phần' }
  if (normalized === 'cancelled') return { color: 'secondary', label: 'Đã hủy' }
  return { color: 'info', label: 'Chưa phân bổ' }
}

function getTenantMemoryKey(userId, tenantCode) {
  return `cogi.payment-input:${String(userId || 'anonymous')}:${String(tenantCode || 'unknown')}`
}

function getRememberKey(field, userId, tenantCode) {
  return `${getTenantMemoryKey(userId, tenantCode)}:${field}`
}

function createIdempotencyKey() {
  if (window.crypto?.randomUUID) return window.crypto.randomUUID()
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function buildPages(currentPage, totalPages) {
  const pages = []
  const pageCount = Math.max(1, totalPages)

  if (pageCount <= 7) {
    for (let index = 1; index <= pageCount; index += 1) pages.push(index)
    return pages
  }


  pages.push(1)
  const start = Math.max(2, currentPage - 1)
  const end = Math.min(pageCount - 1, currentPage + 1)
  if (start > 2) pages.push('...')
  for (let index = start; index <= end; index += 1) pages.push(index)
  if (end < pageCount - 1) pages.push('...')
  pages.push(pageCount)
  return pages
}

export default function PaymentTrackingPage() {
  const navigate = useNavigate()
  const location = useLocation()
  const auth = useAuth()
  const tenant = useTenant()
  const userId = auth?.user?.id || auth?.tokenUser?.id || 'anonymous'
  const tenantCode = String(tenant?.currentTenant?.tenantCode || tenant?.resolvedTenant?.tenantCode || 'unknown')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [rows, setRows] = useState([])
  const [summary, setSummary] = useState({ totalAmount: 0, totalAllocated: 0, totalUnallocated: 0 })
  const [filters, setFilters] = useState({ keyword: '', method: '', dateFrom: '', dateTo: '', status: '', account: '', allocationStatus: '', source: '' })
  const [pagination, setPagination] = useState({ page: 1, pageSize: 20, total: 0 })
  const [collectOpen, setCollectOpen] = useState(false)
  const [learnerKeyword, setLearnerKeyword] = useState('')
  const [learnerOptions, setLearnerOptions] = useState([])
  const [selectedLearner, setSelectedLearner] = useState(null)
  const [debt, setDebt] = useState(null)
  const [allocationRows, setAllocationRows] = useState([])
  const [collectForm, setCollectForm] = useState({
    amount: '',
    paymentDate: new Date().toISOString().slice(0, 16),
    method: 'cash',
    externalRef: '',
    transferContent: '',
    note: '',
  })
  const [saving, setSaving] = useState(false)
  const [receivedProfiles, setReceivedProfiles] = useState([])
  const [receivedProfileId, setReceivedProfileId] = useState('')
  const [rememberPaymentInput, setRememberPaymentInput] = useState(false)
  const [idempotencyKey, setIdempotencyKey] = useState('')
  const [replacementForPaymentId, setReplacementForPaymentId] = useState('')
  const [bankStatementTransactionId, setBankStatementTransactionId] = useState(null)
  const [refreshKey, setRefreshKey] = useState(0)
  const learnerSearchRef = useRef(null)
  const amountInputRef = useRef(null)
  const [allocationAdjustedManually, setAllocationAdjustedManually] = useState(false)

  const totalPages = Math.max(1, Math.ceil((pagination.total || 0) / (pagination.pageSize || 20)))
  const pages = useMemo(() => buildPages(pagination.page || 1, totalPages), [pagination.page, totalPages])
  const currentDebt = Number(debt?.summary?.totalRemaining || 0)
  const receivedAmount = Number(collectForm.amount || 0)
  const allocatedTotal = allocationRows.reduce((sum, item) => sum + Number(item.allocation || 0), 0)
  const allocationInvalid = allocatedTotal > receivedAmount + 0.000001
  const amountMatchesDebt = receivedAmount > 0 && Math.abs(receivedAmount - currentDebt) < 0.000001
  const amountDifference = receivedAmount - currentDebt
  const hasUnsavedPaymentData = Boolean(
    selectedLearner
    || learnerKeyword
    || collectForm.amount
    || collectForm.externalRef
    || collectForm.transferContent
    || collectForm.note
    || allocationRows.some((item) => Number(item.allocation || 0) > 0)
  )

  useEffect(() => {
    let mounted = true

    async function load() {
      setLoading(true)
      setError('')
      try {
        const result = await getPaymentTrackingPage({
          page: pagination.page,
          pageSize: pagination.pageSize,
          keyword: filters.keyword,
          method: filters.method,
          dateFrom: filters.dateFrom,
          dateTo: filters.dateTo,
          status: filters.status,
          account: filters.account,
          allocationStatus: filters.allocationStatus,
          source: filters.source,
        })

        if (!mounted) return
        setRows(Array.isArray(result?.rows) ? result.rows : [])
        setSummary(result?.summary || { totalAmount: 0, totalAllocated: 0, totalUnallocated: 0 })
        setPagination((current) => ({
          ...current,
          page: Number(result?.pagination?.page || current.page || 1),
          pageSize: Number(result?.pagination?.pageSize || current.pageSize || 20),
          total: Number(result?.pagination?.total || 0),
        }))
      } catch (requestError) {
        if (!mounted) return
        setRows([])
        setSummary({ totalAmount: 0, totalAllocated: 0, totalUnallocated: 0 })
        setPagination((current) => ({ ...current, total: 0 }))
        setError(getApiMessage(requestError, 'Không tải được danh sách hóa đơn'))
      } finally {
        if (mounted) setLoading(false)
      }
    }

    load()
    return () => {
      mounted = false
    }
  }, [filters.keyword, filters.method, filters.dateFrom, filters.dateTo, filters.status, filters.account, filters.allocationStatus, filters.source, pagination.page, pagination.pageSize, refreshKey])

  useEffect(() => {
    if (!collectOpen) return
    let mounted = true
    async function loadProfiles() {
      try {
        const profiles = await getReceivedPaymentProfiles()
        if (!mounted) return
        setReceivedProfiles(profiles)
        if (!receivedProfileId) {
          const rememberedProfileId = sessionStorage.getItem(getRememberKey('receivedProfileId', userId, tenantCode)) || ''
          const defaultProfile = profiles.find((profile) => String(profile.id) === String(rememberedProfileId))
            || profiles.find((profile) => profile.isFeeCollectionProfile)
            || profiles.find((profile) => profile.isDefault)
          setReceivedProfileId(defaultProfile ? String(defaultProfile.id) : '')
        }
      } catch {
        setReceivedProfiles([])
      }
    }
    if (!idempotencyKey) {
      setIdempotencyKey(createIdempotencyKey())
    }
    const rememberedDate = !bankStatementTransactionId ? sessionStorage.getItem(getRememberKey('paymentDate', userId, tenantCode)) : ''
    const rememberedMethod = !bankStatementTransactionId ? sessionStorage.getItem(getRememberKey('method', userId, tenantCode)) : ''
    setRememberPaymentInput(bankStatementTransactionId ? false : sessionStorage.getItem(getRememberKey('remember', userId, tenantCode)) === 'true')
    if (!bankStatementTransactionId && (rememberedDate || rememberedMethod)) {
      setCollectForm((current) => ({
        ...current,
        ...(rememberedDate ? { paymentDate: rememberedDate } : {}),
        ...(rememberedMethod ? { method: rememberedMethod } : {}),
      }))
    }
    loadProfiles()
    return () => { mounted = false }
  }, [bankStatementTransactionId, collectOpen, idempotencyKey, receivedProfileId, tenantCode, userId])

  useEffect(() => {
    const draft = location.state?.bankStatementDraft
    if (!draft) return
    let mounted = true
    async function openDraft() {
      setBankStatementTransactionId(Number(draft.transactionId) || null)
      setReceivedProfileId(draft.receivedPaymentProfileId ? String(draft.receivedPaymentProfileId) : '')
      setRememberPaymentInput(false)
      setCollectForm((current) => ({
        ...current,
        amount: String(draft.amount || ''),
        paymentDate: draft.paymentDate ? new Date(draft.paymentDate).toISOString().slice(0, 16) : current.paymentDate,
        method: 'transfer',
        externalRef: draft.externalRef || '',
        transferContent: draft.transferContent || '',
        note: '',
      }))
      setIdempotencyKey(`bank-statement-draft:${draft.transactionId}:${createIdempotencyKey()}`)
      if (draft.learnerId) {
        try {
          const learner = { id: draft.learnerId, code: draft.learnerCode, name: draft.learnerName }
          const debt = await getLearnerPaymentDebt(learner.id)
          if (!mounted) return
          setSelectedLearner(learner)
          setLearnerKeyword(`${learner.code} - ${learner.name}`)
          setDebt(debt)
          setAllocationRows((debt?.items || []).map((item) => ({ ...item, allocation: 0 })))
        } catch (requestError) {
          if (mounted) setError(getApiMessage(requestError, 'Không tải được công nợ học viên'))
        }
      }
      if (mounted) setCollectOpen(true)
    }
    openDraft()
    return () => { mounted = false }
  }, [location.state])

  function updateFilter(key, value) {
    setPagination((current) => ({ ...current, page: 1 }))
    setFilters((current) => ({ ...current, [key]: value }))
  }

  async function searchLearners(value) {
    setLearnerKeyword(value)
    if (!value.trim()) {
      setLearnerOptions([])
      return
    }
    try {
      setLearnerOptions(await getLearners(value))
    } catch {
      setLearnerOptions([])
    }
  }

  async function chooseLearner(learner) {
    setSelectedLearner(learner)
    setLearnerKeyword(`${learner.code} - ${learner.name}`)
    setLearnerOptions([])
    try {
      const nextDebt = await getLearnerPaymentDebt(learner.id)
      setDebt(nextDebt)
      setAllocationRows((nextDebt?.items || []).map((item) => ({ ...item, allocation: 0 })))
      setAllocationAdjustedManually(false)
      setCollectForm((current) => ({ ...current, amount: '' }))
      window.requestAnimationFrame(() => amountInputRef.current?.focus())
    } catch (requestError) {
      setError(getApiMessage(requestError, 'Không tải được công nợ học viên'))
      setDebt(null)
      setAllocationRows([])
    }
  }

  function updateAllocation(feeItemId, value) {
    setAllocationAdjustedManually(true)
    setAllocationRows((current) => current.map((item) => item.id === feeItemId
      ? { ...item, allocation: Math.max(0, Number(value || 0)) }
      : item))
  }

  function toggleAllocation(feeItemId, checked) {
    setAllocationAdjustedManually(true)
    setAllocationRows((current) => current.map((item) => item.id === feeItemId
      ? { ...item, allocation: checked ? Number(item.remaining || 0) : 0 }
      : item))
  }

  function toggleAllAllocations(checked) {
    setAllocationAdjustedManually(true)
    setAllocationRows((current) => current.map((item) => ({
      ...item,
      allocation: checked && item.allocatable ? Number(item.remaining || 0) : 0,
    })))
  }

  function updateReceivedAmount(value) {
    const amount = Math.max(0, Number(value || 0))
    setCollectForm((current) => ({ ...current, amount: value }))
    if (!allocationAdjustedManually && amount > 0 && Math.abs(amount - currentDebt) < 0.000001) {
      setAllocationRows((current) => current.map((item) => ({
        ...item,
        allocation: item.allocatable ? Number(item.remaining || 0) : 0,
      })))
    }
  }

  function collectFullDebt() {
    setAllocationAdjustedManually(true)
    setAllocationRows((current) => current.map((item) => ({
      ...item,
      allocation: item.allocatable ? Number(item.remaining || 0) : 0,
    })))
  }

  function collectOldDebtFirst() {
    setAllocationAdjustedManually(true)
    let amount = Number(collectForm.amount || 0)
    const nextRows = allocationRows.map((item) => ({ ...item, allocation: 0 }))
    for (const item of [...nextRows].sort((left, right) => {
      const leftTime = new Date(left.feeSheet?.fromDate || 0).getTime()
      const rightTime = new Date(right.feeSheet?.fromDate || 0).getTime()
      if (leftTime !== rightTime) return leftTime - rightTime
      return Number(left.id) - Number(right.id)
    })) {
      if (!item.allocatable || amount <= 0) continue
      const allocation = Math.min(amount, Number(item.remaining || 0))
      item.allocation = allocation
      amount -= allocation
    }
    setAllocationRows(nextRows)
  }

  function clearAllocations() {
    setAllocationAdjustedManually(true)
    setAllocationRows((current) => current.map((item) => ({ ...item, allocation: 0 })))
  }

  function requestCloseCollectModal() {
    if (saving) return
    if (hasUnsavedPaymentData && !window.confirm('Dữ liệu thu tiền chưa lưu. Bạn có chắc muốn đóng?')) return
    resetCollectTransaction()
    setCollectOpen(false)
  }

  function openCollectModal() {
    setError('')
    resetCollectTransaction()
    setIdempotencyKey(createIdempotencyKey())
    setCollectOpen(true)
  }

  function resetCollectTransaction() {
    setSelectedLearner(null)
    setLearnerKeyword('')
    setLearnerOptions([])
    setDebt(null)
    setAllocationRows([])
    setAllocationAdjustedManually(false)
    setReplacementForPaymentId('')
    setBankStatementTransactionId(null)
    setCollectForm((current) => ({
      ...current,
      amount: '',
      externalRef: '',
      transferContent: '',
      note: '',
    }))
  }

  async function submitManualPayment(saveMode = 'close') {
    if (!selectedLearner && !collectForm.amount) return
    setSaving(true)
    setError('')
    try {
      const allocations = allocationRows
        .filter((item) => item.allocatable && Number(item.allocation || 0) > 0)
        .map((item) => ({ feeItemId: item.id, amount: Number(item.allocation) }))
      if (bankStatementTransactionId) {
        await processBankStatementManually(bankStatementTransactionId, {
          learnerId: selectedLearner?.id || null,
          allocations,
          note: collectForm.note,
        })
      } else {
        await createManualPayment({
          learnerId: selectedLearner?.id || null,
          amount: collectForm.amount,
          paymentDate: collectForm.paymentDate,
          method: collectForm.method,
          externalRef: collectForm.externalRef,
          transferContent: collectForm.transferContent,
          note: collectForm.note,
          idempotencyKey,
          receivedPaymentProfileId: collectForm.method === 'transfer' && receivedProfileId ? Number(receivedProfileId) : null,
          replacementForPaymentId: replacementForPaymentId ? Number(replacementForPaymentId) : null,
          allocations,
        })
      }
      if (rememberPaymentInput) {
        sessionStorage.setItem(getRememberKey('remember', userId, tenantCode), 'true')
        sessionStorage.setItem(getRememberKey('paymentDate', userId, tenantCode), collectForm.paymentDate)
        sessionStorage.setItem(getRememberKey('method', userId, tenantCode), collectForm.method)
        if (receivedProfileId) sessionStorage.setItem(getRememberKey('receivedProfileId', userId, tenantCode), receivedProfileId)
      } else {
        sessionStorage.removeItem(getRememberKey('remember', userId, tenantCode))
      }
      if (saveMode === 'continue') {
        setSelectedLearner(null)
        setLearnerKeyword('')
        setDebt(null)
        setAllocationRows([])
        setAllocationAdjustedManually(false)
        setReplacementForPaymentId('')
        setCollectForm((current) => ({
          ...current,
          externalRef: '',
          transferContent: '',
          amount: '',
          note: '',
        }))
        setIdempotencyKey(createIdempotencyKey())
        window.requestAnimationFrame(() => learnerSearchRef.current?.focus())
      } else {
        resetCollectTransaction()
        setCollectOpen(false)
      }
      setRefreshKey((current) => current + 1)
      setPagination((current) => ({ ...current, page: 1 }))
    } catch (requestError) {
      const code = requestError?.response?.data?.code
      if (code === 'CANCELLED_PAYMENT_REPLACEMENT_REQUIRED') {
        const cancelledId = requestError?.response?.data?.details?.cancelledPaymentId
        if (window.confirm('Mã tham chiếu này thuộc giao dịch đã hủy. Xác nhận ghi nhận thay thế và không tạo dòng tiền trùng?')) {
          setReplacementForPaymentId(String(cancelledId || ''))
          setError('Đã xác nhận thay thế. Nhấn Lưu lại để tiếp tục.')
        } else {
          setError('Giao dịch thay thế chưa được xác nhận.')
        }
      } else {
        setError(getApiMessage(requestError, 'Không thể ghi nhận thu tiền'))
      }
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
    <CRow className='g-4'>
      <CCol xs={12}>
        <CCard>
          <CCardHeader><strong>Quản lý thu tiền</strong></CCardHeader>
          <CCardBody>
            <CRow className='g-3'>
              <CCol md={4}>
                <CFormInput
                  label='Từ khóa'
                  placeholder='Mã học viên, họ tên, mã giao dịch, mã tham chiếu hoặc ghi chú'
                  value={filters.keyword}
                  onChange={(event) => updateFilter('keyword', event.target.value)}
                />
              </CCol>
              <CCol md={2}>
                <CFormSelect label='Phương thức' value={filters.method} onChange={(event) => updateFilter('method', event.target.value)}>
                  <option value=''>Tất cả</option>
                  <option value='cash'>Tiền mặt</option>
                  <option value='transfer'>Chuyển khoản</option>
                  <option value='other'>Khác</option>
                </CFormSelect>
              </CCol>
              <CCol md={3}>
                <CFormInput label='Từ ngày' type='datetime-local' value={filters.dateFrom} onChange={(event) => updateFilter('dateFrom', event.target.value)} />
              </CCol>
              <CCol md={3}>
                <CFormInput label='Đến ngày' type='datetime-local' value={filters.dateTo} onChange={(event) => updateFilter('dateTo', event.target.value)} />
              </CCol>
              <CCol md={3}><CFormInput label='Tài khoản nhận tiền' value={filters.account} onChange={(event) => updateFilter('account', event.target.value)} /></CCol>
              <CCol md={3}>
                <CFormSelect label='Trạng thái giao dịch' value={filters.status} onChange={(event) => updateFilter('status', event.target.value)}>
                  <option value=''>Tất cả</option>
                  <option value='received'>Đã ghi nhận</option>
                  <option value='identified'>Đã xác định học viên</option>
                  <option value='allocated'>Đã phân bổ hết</option>
                  <option value='unallocated'>Chưa phân bổ</option>
                  <option value='cancelled'>Đã hủy</option>
                </CFormSelect>
              </CCol>
              <CCol md={3}>
                <CFormSelect label='Trạng thái phân bổ' value={filters.allocationStatus} onChange={(event) => updateFilter('allocationStatus', event.target.value)}>
                  <option value=''>Tất cả</option>
                  <option value='unallocated'>Chưa phân bổ</option>
                  <option value='partial'>Phân bổ một phần</option>
                  <option value='allocated'>Đã phân bổ hết</option>
                </CFormSelect>
              </CCol>
              <CCol md={3}>
                <CFormSelect label='Nguồn ghi nhận' value={filters.source} onChange={(event) => updateFilter('source', event.target.value)}>
                  <option value=''>Tất cả</option>
                  <option value='manual'>Thủ công</option>
                  <option value='bank_statement'>Import sao kê</option>
                </CFormSelect>
              </CCol>
            </CRow>
          </CCardBody>
        </CCard>
      </CCol>

      <CCol md={4}>
        <CCard><CCardBody><div className='text-body-secondary small mb-1'>Tổng thu</div><div className='fs-4 fw-semibold'>{formatMoney(summary.totalAmount)}</div></CCardBody></CCard>
      </CCol>
      <CCol md={4}>
        <CCard><CCardBody><div className='text-body-secondary small mb-1'>Đã phân bổ</div><div className='fs-4 fw-semibold text-success'>{formatMoney(summary.totalAllocated)}</div></CCardBody></CCard>
      </CCol>
      <CCol md={4}>
        <CCard><CCardBody><div className='text-body-secondary small mb-1'>Chưa phân bổ</div><div className='fs-4 fw-semibold text-warning'>{formatMoney(summary.totalUnallocated)}</div></CCardBody></CCard>
      </CCol>

      <CCol xs={12}>
        {error ? <CAlert color='danger'>{error}</CAlert> : null}
        <CCard>
          <CCardHeader className='d-flex justify-content-between align-items-center flex-wrap gap-3'>
            <strong>Danh sách giao dịch thu</strong>
            <div className='d-flex align-items-center gap-2'>
              <CButton color='primary' onClick={openCollectModal}>Thu tiền</CButton>
              <span className='text-body-secondary small'>Tổng: {pagination.total || 0}</span>
              <CFormSelect
                size='sm'
                style={{ width: 96 }}
                value={pagination.pageSize}
                onChange={(event) => setPagination((current) => ({ ...current, page: 1, pageSize: Number(event.target.value) || 20 }))}
              >
                <option value={10}>10</option>
                <option value={20}>20</option>
                <option value={50}>50</option>
              </CFormSelect>
            </div>
          </CCardHeader>
          <CCardBody>
            {loading ? (
              <div className='d-flex align-items-center gap-2'>
                <CSpinner size='sm' />
                <span>Đang tải dữ liệu...</span>
              </div>
            ) : (
              <>
                <CTable hover responsive align='middle' className='mb-3'>
                  <CTableHead>
                    <CTableRow>
                      <CTableHeaderCell>Mã giao dịch</CTableHeaderCell>
                      <CTableHeaderCell>Học viên</CTableHeaderCell>
                      <CTableHeaderCell>Ngày thu</CTableHeaderCell>
                      <CTableHeaderCell>Phương thức</CTableHeaderCell>
                      <CTableHeaderCell className='text-end'>Số tiền</CTableHeaderCell>
                      <CTableHeaderCell className='text-end'>Đã phân bổ</CTableHeaderCell>
                      <CTableHeaderCell className='text-end'>Chưa phân bổ</CTableHeaderCell>
                      <CTableHeaderCell>Tài khoản nhận</CTableHeaderCell>
                      <CTableHeaderCell>Mã tham chiếu</CTableHeaderCell>
                      <CTableHeaderCell>Trạng thái</CTableHeaderCell>
                      <CTableHeaderCell>Trạng thái phân bổ</CTableHeaderCell>
                      <CTableHeaderCell className='text-end'>Khoản thu</CTableHeaderCell>
                      <CTableHeaderCell>Ghi chú</CTableHeaderCell>
                      <CTableHeaderCell>Chi tiết</CTableHeaderCell>
                    </CTableRow>
                  </CTableHead>
                  <CTableBody>
                    {rows.length > 0 ? rows.map((item) => {
                      const method = formatMethod(item.method)
                      return (
                        <CTableRow key={item.id}>
                          <CTableDataCell>{item.code || `PAY-${item.id}`}</CTableDataCell>
                          <CTableDataCell>{item.learner?.name || '-'}</CTableDataCell>
                          <CTableDataCell>{formatDateTime(item.paymentDate)}</CTableDataCell>
                          <CTableDataCell><CBadge color={method.color}>{method.label}</CBadge></CTableDataCell>
                          <CTableDataCell className='text-end'>{formatMoney(item.amount)}</CTableDataCell>
                          <CTableDataCell className='text-end'>{formatMoney(item.allocatedAmount)}</CTableDataCell>
                          <CTableDataCell className='text-end'>{formatMoney(item.unallocatedAmount)}</CTableDataCell>
                          <CTableDataCell>{item.receivedAccountNumber || item.receivedBankName || '-'}</CTableDataCell>
                          <CTableDataCell>{item.externalRef || '-'}</CTableDataCell>
                          <CTableDataCell>{formatProcessingStatus(item.status)}</CTableDataCell>
                          <CTableDataCell><CBadge color={formatAllocationStatus(item.allocationStatus).color}>{formatAllocationStatus(item.allocationStatus).label}</CBadge></CTableDataCell>
                          <CTableDataCell className='text-end'>{item.allocationCount || 0}</CTableDataCell>
                          <CTableDataCell>{item.note || '-'}</CTableDataCell>
                          <CTableDataCell>
                            <CButton size='sm' color='primary' variant='outline' onClick={() => navigate(`/payment-tracking/${item.id}`)}>Xem</CButton>
                          </CTableDataCell>
                        </CTableRow>
                      )
                    }) : (
                      <CTableRow>
                        <CTableDataCell colSpan={15} className='text-center text-body-secondary'>Không có dữ liệu</CTableDataCell>
                      </CTableRow>
                    )}
                  </CTableBody>
                </CTable>

                <div className='d-flex justify-content-center'>
                  <CPagination>
                    <CPaginationItem disabled={(pagination.page || 1) <= 1} onClick={() => setPagination((current) => ({ ...current, page: Math.max(1, (current.page || 1) - 1) }))}>Prev</CPaginationItem>
                    {pages.map((item, index) => (
                      <CPaginationItem
                        key={`${item}-${index}`}
                        active={item === pagination.page}
                        disabled={item === '...'}
                        onClick={() => {
                          if (typeof item === 'number') setPagination((current) => ({ ...current, page: item }))
                        }}
                      >
                        {item}
                      </CPaginationItem>
                    ))}
                    <CPaginationItem disabled={(pagination.page || 1) >= totalPages} onClick={() => setPagination((current) => ({ ...current, page: Math.min(totalPages, (current.page || 1) + 1) }))}>Next</CPaginationItem>
                  </CPagination>
                </div>
              </>
            )}
          </CCardBody>
        </CCard>
      </CCol>
    </CRow>
    <CModal
      size='xl'
      visible={collectOpen}
      onClose={requestCloseCollectModal}
      backdrop='static'
      alignment='center'
      scrollable
      className='payment-collection-modal'
    >
      <CModalHeader className='position-sticky top-0 bg-body' style={{ zIndex: 1055 }}>
        <CModalTitle>Ghi nhận thu tiền</CModalTitle>
      </CModalHeader>
      <CModalBody style={{ maxHeight: 'calc(100vh - 180px)', overflowY: 'auto' }}>
        {error ? <CAlert color='danger'>{error}</CAlert> : null}
        <CRow className='g-3'>
          <CCol xs={12}>
            <CFormLabel>Tìm học viên theo mã hoặc họ tên</CFormLabel>
            <CFormInput
              ref={learnerSearchRef}
              value={learnerKeyword}
              onChange={(event) => searchLearners(event.target.value)}
              placeholder='Nhập mã hoặc họ tên'
            />
            {learnerOptions.length > 0 ? (
              <div className='border rounded mt-1 overflow-auto' style={{ maxHeight: 180 }}>
                {learnerOptions.map((learner) => (
                  <CButton
                    key={learner.id}
                    color='light'
                    className='d-block w-100 text-start border-0'
                    onClick={() => chooseLearner(learner)}
                  >
                    <strong>{learner.code}</strong> - {learner.name}
                  </CButton>
                ))}
              </div>
            ) : null}
          </CCol>
          {selectedLearner ? (
            <CCol xs={12}>
              <CCard className='bg-body-tertiary'><CCardBody>
                <strong>{selectedLearner.code} - {selectedLearner.name}</strong>
              </CCardBody></CCard>
            </CCol>
          ) : null}

          <CCol lg={5}>
            <CCard className='h-100'>
              <CCardHeader><strong>Thông tin giao dịch</strong></CCardHeader>
              <CCardBody>
                <CRow className='g-3'>
                  <CCol xs={12} sm={6} lg={12}><CFormInput label='Ngày nhận tiền' type='datetime-local' value={collectForm.paymentDate} disabled={Boolean(bankStatementTransactionId)} onChange={(event) => setCollectForm((current) => ({ ...current, paymentDate: event.target.value }))} /></CCol>
                  <CCol xs={12} sm={6} lg={12}>
                    <CFormSelect label='Phương thức thanh toán' value={collectForm.method} disabled={Boolean(bankStatementTransactionId)} onChange={(event) => setCollectForm((current) => ({ ...current, method: event.target.value }))}>
                      <option value='cash'>Tiền mặt</option>
                      <option value='transfer'>Chuyển khoản</option>
                      <option value='other'>Khác</option>
                    </CFormSelect>
                  </CCol>
                  {collectForm.method === 'transfer' ? (
                    <CCol xs={12}>
                      <CFormSelect label='Tài khoản thực tế nhận tiền' value={receivedProfileId} disabled={Boolean(bankStatementTransactionId)} onChange={(event) => setReceivedProfileId(event.target.value)}>
                        <option value=''>Chọn tài khoản nhận tiền</option>
                        {receivedProfiles.map((profile) => (
                          <option key={profile.id} value={profile.id}>
                            {profile.bankName} - {profile.accountNumber}{profile.isFeeCollectionProfile ? ' (cấu hình học phí)' : (profile.isDefault ? ' (mặc định tenant)' : '')}
                          </option>
                        ))}
                      </CFormSelect>
                    </CCol>
                  ) : null}
                  <CCol xs={12}><CFormInput label='Mã tham chiếu ngân hàng' value={collectForm.externalRef} disabled={Boolean(bankStatementTransactionId)} onChange={(event) => setCollectForm((current) => ({ ...current, externalRef: event.target.value }))} /></CCol>
                  <CCol xs={12}><CFormInput label='Nội dung chuyển khoản nguyên văn' value={collectForm.transferContent} disabled={Boolean(bankStatementTransactionId)} onChange={(event) => setCollectForm((current) => ({ ...current, transferContent: event.target.value }))} /></CCol>
                  <CCol xs={12}>
                    <CFormInput
                      ref={amountInputRef}
                      label='Số tiền thực nhận'
                      type='number'
                      min='0'
                      value={collectForm.amount}
                      disabled={Boolean(bankStatementTransactionId)}
                      onChange={(event) => updateReceivedAmount(event.target.value)}
                      invalid={allocationInvalid}
                    />
                    {selectedLearner && collectForm.amount !== '' ? (
                      amountMatchesDebt
                        ? <CAlert color='success' className='py-2 mt-2 mb-0'>
                          Số tiền thực nhận khớp tổng công nợ.
                          {Math.abs(allocatedTotal - currentDebt) < 0.000001 ? ' Đã đề xuất phân bổ toàn bộ.' : ' Phương án phân bổ hiện tại được giữ nguyên.'}
                        </CAlert>
                        : amountDifference < 0
                          ? <CAlert color='warning' className='py-2 mt-2 mb-0'>Nộp thiếu so với công nợ: {formatMoney(Math.abs(amountDifference))} đ. Vui lòng chủ động phân bổ.</CAlert>
                          : <CAlert color='info' className='py-2 mt-2 mb-0'>Nộp thừa so với công nợ: {formatMoney(amountDifference)} đ. Vui lòng phân bổ phần phù hợp.</CAlert>
                    ) : null}
                  </CCol>
                  <CCol xs={12}><CFormInput label='Ghi chú' value={collectForm.note} onChange={(event) => setCollectForm((current) => ({ ...current, note: event.target.value }))} /></CCol>
                  <CCol xs={12}>
                    <CFormCheck
                      label='Ghi nhớ ngày, phương thức và tài khoản'
                      checked={rememberPaymentInput}
                      onChange={(event) => setRememberPaymentInput(event.target.checked)}
                    />
                  </CCol>
                </CRow>
              </CCardBody>
            </CCard>
          </CCol>

          <CCol lg={7}>
            <CCard className='h-100'>
              <CCardHeader>
                <div className='d-flex justify-content-between align-items-center gap-2 flex-wrap'>
                  <strong>Công nợ và phân bổ</strong>
                  <div className='d-flex gap-2 flex-wrap'>
                    <CButton size='sm' color='success' onClick={collectFullDebt}>Thu đủ công nợ</CButton>
                    <CButton size='sm' color='info' variant='outline' onClick={collectOldDebtFirst}>Nợ cũ trước</CButton>
                    <CButton size='sm' color='secondary' variant='outline' onClick={clearAllocations}>Bỏ phân bổ</CButton>
                  </div>
                </div>
              </CCardHeader>
              <CCardBody>
                {allocationRows.length ? (
                  <CTable responsive small>
                    <CTableHead><CTableRow>
                      <CTableHeaderCell style={{ width: 44 }}>
                        <CFormCheck
                          aria-label='Chọn tất cả khoản phí'
                          checked={allocationRows.length > 0 && allocationRows.filter((item) => item.allocatable).every((item) => Number(item.allocation || 0) === Number(item.remaining || 0))}
                          onChange={(event) => toggleAllAllocations(event.target.checked)}
                          disabled={!allocationRows.some((item) => item.allocatable)}
                        />
                      </CTableHeaderCell>
                      <CTableHeaderCell>Khoản phí</CTableHeaderCell>
                      <CTableHeaderCell className='text-end'>Phải thu</CTableHeaderCell>
                      <CTableHeaderCell className='text-end'>Đã thu</CTableHeaderCell>
                      <CTableHeaderCell className='text-end'>Còn nợ</CTableHeaderCell>
                      <CTableHeaderCell style={{ width: 150 }}>Phân bổ</CTableHeaderCell>
                    </CTableRow></CTableHead>
                    <CTableBody>
                      {allocationRows.map((item) => (
                        <CTableRow key={item.id} className={item.allocatable ? '' : 'text-body-secondary'}>
                          <CTableDataCell>
                            <CFormCheck
                              aria-label={`Chọn ${item.effectiveName || 'khoản phí'}`}
                              checked={item.allocatable && Number(item.allocation || 0) === Number(item.remaining || 0) && Number(item.remaining || 0) > 0}
                              onChange={(event) => toggleAllocation(item.id, event.target.checked)}
                              disabled={!item.allocatable}
                            />
                          </CTableDataCell>
                          <CTableDataCell>
                            <strong>{item.effectiveName || '-'}</strong>
                            <div className='small text-body-secondary'>{item.feeSheet?.name || '-'}{item.feeSheet?.status === 'draft' ? ' (nháp)' : ''}</div>
                          </CTableDataCell>
                          <CTableDataCell className='text-end'>{formatMoney(item.amount)}</CTableDataCell>
                          <CTableDataCell className='text-end'>{formatMoney(item.paid)}</CTableDataCell>
                          <CTableDataCell className='text-end'>{formatMoney(item.remaining)}</CTableDataCell>
                          <CTableDataCell>
                            <CFormInput
                              type='number'
                              min='0'
                              max={item.remaining}
                              disabled={!item.allocatable}
                              value={item.allocation || ''}
                              onChange={(event) => updateAllocation(item.id, event.target.value)}
                            />
                          </CTableDataCell>
                        </CTableRow>
                      ))}
                    </CTableBody>
                  </CTable>
                ) : (
                  <CAlert color='info' className='mb-3'>Chưa chọn học viên hoặc không có khoản phí còn nợ.</CAlert>
                )}
                <CCard className='bg-body-tertiary'>
                  <CCardBody>
                    <CRow className='g-2'>
                      <CCol md={6}><div className='small text-body-secondary'>Tổng công nợ hiện tại</div><strong>{formatMoney(debt?.summary?.totalRemaining || 0)} đ</strong></CCol>
                      <CCol md={6}><div className='small text-body-secondary'>Số tiền thực nhận</div><strong>{formatMoney(collectForm.amount)} đ</strong></CCol>
                      <CCol md={6}><div className='small text-body-secondary'>Tổng phân bổ</div><strong>{formatMoney(allocationRows.reduce((sum, item) => sum + Number(item.allocation || 0), 0))} đ</strong></CCol>
                      <CCol md={6}><div className='small text-body-secondary'>Chưa phân bổ</div><strong>{formatMoney(Math.max(0, Number(collectForm.amount || 0) - allocationRows.reduce((sum, item) => sum + Number(item.allocation || 0), 0)))} đ</strong></CCol>
                      <CCol xs={12}><div className='small text-body-secondary'>Công nợ dự kiến sau thu</div><strong>{formatMoney(Math.max(0, Number(debt?.summary?.totalRemaining || 0) - allocationRows.reduce((sum, item) => sum + Number(item.allocation || 0), 0)))} đ</strong></CCol>
                    </CRow>
                  </CCardBody>
                </CCard>
                {allocationInvalid ? (
                  <CAlert color='danger' className='mt-3 mb-0'>
                    Tổng phân bổ đang vượt số tiền thực nhận. Vui lòng điều chỉnh trước khi lưu.
                  </CAlert>
                ) : null}
              </CCardBody>
            </CCard>
          </CCol>
        </CRow>
      </CModalBody>
      <CModalFooter className='position-sticky bottom-0 bg-body' style={{ zIndex: 1055 }}>
        <CButton color='secondary' variant='outline' disabled={saving} onClick={requestCloseCollectModal}>Hủy</CButton>
        {!bankStatementTransactionId ? <CButton color='secondary' disabled={saving || receivedAmount <= 0 || allocationInvalid} onClick={() => submitManualPayment('continue')}>{saving ? 'Đang lưu...' : 'Lưu và nhập tiếp'}</CButton> : null}
        <CButton color='primary' disabled={saving || receivedAmount <= 0 || allocationInvalid} onClick={() => submitManualPayment('close')}>{saving ? 'Đang lưu...' : 'Lưu và đóng'}</CButton>
      </CModalFooter>
    </CModal>
    </>
  )
}