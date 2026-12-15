import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import {
  CAlert,
  CBadge,
  CButton,
  CCard,
  CCardBody,
  CCardHeader,
  CCol,
  CFormCheck,
  CFormInput,
  CFormSelect,
  CModal,
  CModalBody,
  CModalFooter,
  CModalHeader,
  CModalTitle,
  CRow,
  CSpinner,
  CTable,
  CTableBody,
  CTableDataCell,
  CTableHead,
  CTableHeaderCell,
  CTableRow,
} from '@coreui/react'
import {
  cancelPayment,
  getPaymentTrackingById,
  getReceivedPaymentProfiles,
  reversePaymentAllocation,
  updatePaymentInformation,
} from '../services/paymentTrackingService'

function getApiMessage(error, fallback) {
  return error?.response?.data?.error?.message || error?.response?.data?.message || error?.message || fallback
}

function formatMoney(value) {
  return new Intl.NumberFormat('vi-VN').format(Number(value || 0))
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

function toVietnamDateTimeInput(value) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date)
  const read = (type) => parts.find((part) => part.type === type)?.value || ''
  return `${read('year')}-${read('month')}-${read('day')}T${read('hour')}:${read('minute')}`
}

function formatAuditField(field) {
  return {
    paymentDate: 'Ngày nhận tiền',
    method: 'Phương thức',
    receivedAccount: 'Tài khoản nhận tiền',
    externalRef: 'Mã tham chiếu',
    transferContent: 'Nội dung chuyển khoản',
    note: 'Ghi chú',
  }[field] || field
}

function formatAuditValue(field, value) {
  if (field === 'paymentDate') return value ? formatDateTime(value) : 'Không có'
  if (field === 'method') return formatMethod(value).label
  if (field === 'receivedAccount') {
    if (!value || typeof value !== 'object' || !value.accountNumber) return 'Không có'
    return [value.bankName, value.accountNumber, value.accountHolder].filter(Boolean).join(' · ')
  }
  return value ?? 'Không có'
}

function formatStatus(status) {
  const normalized = String(status || '').toLowerCase()
  if (normalized === 'paid') return { color: 'success', label: 'Đã thu đủ' }
  if (normalized === 'partial') return { color: 'warning', label: 'Thu một phần' }
  return { color: 'secondary', label: 'Chưa thu' }
}

export default function PaymentTrackingDetailPage() {
  const navigate = useNavigate()
  const { id } = useParams()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [detail, setDetail] = useState(null)
  const [success, setSuccess] = useState('')
  const [editOpen, setEditOpen] = useState(false)
  const [profiles, setProfiles] = useState([])
  const [editing, setEditing] = useState(false)
  const [editConfirmed, setEditConfirmed] = useState(false)
  const [editForm, setEditForm] = useState({
    paymentDate: '',
    method: 'cash',
    receivedPaymentProfileId: '',
    externalRef: '',
    transferContent: '',
    note: '',
    reason: '',
  })

  useEffect(() => {
    let mounted = true

    async function load() {
      setLoading(true)
      setError('')
      try {
        const data = await getPaymentTrackingById(id)
        if (mounted) setDetail(data)
      } catch (requestError) {
        if (mounted) setError(getApiMessage(requestError, 'Không thể tải chi tiết khoản thu'))
      } finally {
        if (mounted) setLoading(false)
      }
    }

    load()
    return () => { mounted = false }
  }, [id])

  const method = formatMethod(detail?.method)
  const allocationStatus = formatAllocationStatus(detail?.allocationStatus)
  const allocationCount = useMemo(() => Array.isArray(detail?.allocations) ? detail.allocations.length : 0, [detail])

  async function openEditModal() {
    setSuccess('')
    setError('')
    setEditConfirmed(false)
    setEditForm({
      paymentDate: toVietnamDateTimeInput(detail?.paymentDate),
      method: detail?.method || 'cash',
      receivedPaymentProfileId: detail?.receivedPaymentProfileId ? String(detail.receivedPaymentProfileId) : '',
      externalRef: detail?.externalRef || '',
      transferContent: detail?.transferContent || '',
      note: detail?.note || '',
      reason: '',
    })
    try {
      const rows = await getReceivedPaymentProfiles()
      setProfiles(rows)
    } catch (requestError) {
      setProfiles([])
      setError(getApiMessage(requestError, 'Không tải được danh sách tài khoản nhận tiền'))
      return
    }
    setEditOpen(true)
  }

  function closeEditModal() {
    if (editing) return
    setEditOpen(false)
  }

  async function submitEdit() {
    if (!editForm.reason.trim()) {
      setError('Vui lòng nhập lý do chỉnh sửa.')
      return
    }
    if (detail?.method === 'transfer' && editForm.method !== 'transfer' && !editConfirmed) {
      setError('Vui lòng xác nhận việc bỏ tài khoản và mã tham chiếu hiện tại.')
      return
    }
    setEditing(true)
    setError('')
    try {
      const paymentDate = editForm.paymentDate
        ? new Date(`${editForm.paymentDate}:00+07:00`).toISOString()
        : detail.paymentDate
      const next = await updatePaymentInformation(id, {
        paymentDate,
        method: editForm.method,
        receivedPaymentProfileId: editForm.method === 'transfer' && editForm.receivedPaymentProfileId
          ? Number(editForm.receivedPaymentProfileId)
          : null,
        externalRef: editForm.method === 'transfer' ? editForm.externalRef : '',
        transferContent: editForm.method === 'transfer' ? editForm.transferContent : '',
        note: editForm.note,
        reason: editForm.reason.trim(),
      })
      setDetail(next)
      setEditOpen(false)
      setSuccess('Đã cập nhật thông tin giao dịch và lưu lịch sử chỉnh sửa.')
    } catch (requestError) {
      setError(getApiMessage(requestError, 'Không thể cập nhật giao dịch'))
    } finally {
      setEditing(false)
    }
  }

  async function reverseAllocation(allocationId) {
    const reason = window.prompt('Nhập lý do hoàn tác phân bổ:')
    if (!reason) return
    if (!window.confirm('Xác nhận hoàn tác phân bổ này?')) return
    try {
      setDetail(await reversePaymentAllocation(id, allocationId, reason))
    } catch (requestError) {
      setError(getApiMessage(requestError, 'Không thể hoàn tác phân bổ'))
    }
  }

  async function cancelRecordedPayment() {
    const reason = window.prompt('Nhập lý do hủy giao dịch:')
    if (!reason) return
    if (!window.confirm('Xác nhận hủy giao dịch và hoàn tác toàn bộ phân bổ?')) return
    try {
      setDetail(await cancelPayment(id, reason))
    } catch (requestError) {
      setError(getApiMessage(requestError, 'Không thể hủy giao dịch'))
    }
  }

  if (loading) {
    return <div className='text-center py-5'><CSpinner color='primary' /></div>
  }

  return (
    <CRow className='g-0'>
      <CCol xs={12}>
        <div className='d-flex justify-content-between align-items-start gap-3 flex-wrap mb-4'>
          <div>
            <h3 className='mb-1'>Chi tiết giao dịch thu</h3>
            <div className='text-body-secondary'>{detail?.learner?.name || '-'} | {formatDateTime(detail?.paymentDate)}</div>
          </div>
          <div className='d-flex gap-2'>
            {detail?.status !== 'cancelled' ? <CButton color='primary' variant='outline' onClick={openEditModal}>Sửa thông tin giao dịch</CButton> : null}
            {detail?.status !== 'cancelled' ? <CButton color='danger' variant='outline' onClick={cancelRecordedPayment}>Hủy giao dịch</CButton> : null}
            <CButton color='light' onClick={() => navigate('/payment-tracking')}>Quay lại</CButton>
          </div>
        </div>

        {error ? <CAlert color='danger'>{error}</CAlert> : null}
        {success ? <CAlert color='success'>{success}</CAlert> : null}
        {detail?.status === 'cancelled' ? (
          <CAlert color='secondary'>
            Giao dịch đã hủy lúc {formatDateTime(detail.cancelledAt)} bởi {detail.cancelledBy || '-'}.
            {detail.cancellationReason ? ` Lý do: ${detail.cancellationReason}` : ''}
          </CAlert>
        ) : null}

        <CRow className='g-3 mb-4'>
          <CCol lg={6}>
            <CCard>
              <CCardHeader><strong>Thông tin khoản thu</strong></CCardHeader>
              <CCardBody>
                <div className='mb-3'><strong>Học viên:</strong> {detail?.learner?.name || '-'}</div>
                <div className='mb-3'><strong>Mã giao dịch:</strong> {detail?.code || '-'}</div>
                <div className='mb-3'><strong>Ngày thu:</strong> {formatDateTime(detail?.paymentDate)}</div>
                <div className='mb-3'><strong>Phương thức:</strong> <CBadge color={method.color}>{method.label}</CBadge></div>
                <div className='mb-3'><strong>Tài khoản nhận:</strong> {detail?.receivedAccountNumber || detail?.receivedBankName || '-'}</div>
                <div className='mb-3'><strong>Mã tham chiếu:</strong> {detail?.externalRef || '-'}</div>
                <div className='mb-3'><strong>Nội dung giao dịch:</strong> {detail?.transferContent || '-'}</div>
                <div className='mb-3'><strong>Nguồn ghi nhận:</strong> {detail?.source || 'manual'}</div>
                {detail?.bankStatementBatchId ? <div className='mb-3'><strong>Đợt sao kê:</strong> #{detail.bankStatementBatchId} · Dòng giao dịch #{detail.bankStatementTransactionId}</div> : null}
                <div className='mb-3'><strong>Ghi chú:</strong> {detail?.note || '-'}</div>
                <div className='mb-3'><strong>Người ghi nhận:</strong> {detail?.recordedBy || '-'}</div>
                <div className='mb-3'><strong>Thời điểm ghi nhận:</strong> {formatDateTime(detail?.recordedAt)}</div>
                <div className='mb-3'><strong>Trạng thái ghi nhận:</strong> {formatProcessingStatus(detail?.status)}</div>
                <div><strong>Trạng thái phân bổ:</strong> <CBadge color={allocationStatus.color}>{allocationStatus.label}</CBadge></div>
                <div><strong>Số khoản thu:</strong> {allocationCount}</div>
              </CCardBody>
            </CCard>
          </CCol>
          <CCol lg={2}><CCard><CCardBody><div className='text-body-secondary small mb-1'>Tổng tiền</div><div className='fs-5 fw-semibold'>{formatMoney(detail?.amount)}</div></CCardBody></CCard></CCol>
          <CCol lg={2}><CCard><CCardBody><div className='text-body-secondary small mb-1'>Đã phân bổ</div><div className='fs-5 fw-semibold text-success'>{formatMoney(detail?.allocatedAmount)}</div></CCardBody></CCard></CCol>
          <CCol lg={2}><CCard><CCardBody><div className='text-body-secondary small mb-1'>Chưa phân bổ</div><div className='fs-5 fw-semibold text-warning'>{formatMoney(detail?.unallocatedAmount)}</div></CCardBody></CCard></CCol>
        </CRow>

        <CCard>
          <CCardHeader><strong>Chi tiết các khoản thu</strong></CCardHeader>
          <CCardBody>
            <CTable hover responsive>
              <CTableHead>
                <CTableRow>
                  <CTableHeaderCell>FeeSheet</CTableHeaderCell>
                  <CTableHeaderCell>Class</CTableHeaderCell>
                  <CTableHeaderCell>Học viên</CTableHeaderCell>
                  <CTableHeaderCell className='text-end'>Phân bổ</CTableHeaderCell>
                  <CTableHeaderCell className='text-end'>Giá trị fee item</CTableHeaderCell>
                  <CTableHeaderCell className='text-end'>Đã thu</CTableHeaderCell>
                  <CTableHeaderCell className='text-end'>Còn lại</CTableHeaderCell>
                  <CTableHeaderCell>Trạng thái</CTableHeaderCell>
                  <CTableHeaderCell>Lịch sử allocation</CTableHeaderCell>
                  <CTableHeaderCell>Thao tác</CTableHeaderCell>
                </CTableRow>
              </CTableHead>
              <CTableBody>
                {Array.isArray(detail?.allocations) && detail.allocations.length > 0 ? detail.allocations.map((item) => {
                  const status = formatStatus(item?.feeItem?.status)
                  return (
                    <CTableRow key={item.id}>
                      <CTableDataCell>{item?.feeItem?.feeSheetName || '-'}</CTableDataCell>
                      <CTableDataCell>{item?.feeItem?.className || '-'}</CTableDataCell>
                      <CTableDataCell>{item?.feeItem?.learnerName || '-'}</CTableDataCell>
                      <CTableDataCell className='text-end'>{formatMoney(item.amount)}</CTableDataCell>
                      <CTableDataCell className='text-end'>{formatMoney(item?.feeItem?.feeItemAmount)}</CTableDataCell>
                      <CTableDataCell className='text-end'>{formatMoney(item?.feeItem?.feeItemPaidAmount)}</CTableDataCell>
                      <CTableDataCell className='text-end'>{formatMoney(item?.feeItem?.feeItemRemaining)}</CTableDataCell>
                      <CTableDataCell><CBadge color={status.color}>{status.label}</CBadge></CTableDataCell>
                      <CTableDataCell>
                        {item.status === 'reversed'
                          ? `Hoàn tác: ${formatDateTime(item.reversedAt)} · ${item.reversedBy || '-'} · ${item.reversalReason || '-'}`
                          : `Phân bổ: ${formatDateTime(item.allocatedAt)} · ${item.allocatedBy || '-'}`}
                      </CTableDataCell>
                      <CTableDataCell>
                        {item.status !== 'reversed' ? (
                          <CButton size='sm' color='warning' variant='outline' onClick={() => reverseAllocation(item.id)}>Hoàn tác</CButton>
                        ) : '-'}
                      </CTableDataCell>
                    </CTableRow>
                  )
                }) : (
                  <CTableRow><CTableDataCell colSpan={10} className='text-center text-body-secondary'>Chưa có khoản thu nào được phân bổ</CTableDataCell></CTableRow>
                )}
              </CTableBody>
            </CTable>
          </CCardBody>
        </CCard>

        <CCard className='mt-4'>
          <CCardHeader><strong>Lịch sử chỉnh sửa</strong></CCardHeader>
          <CCardBody>
            {Array.isArray(detail?.editHistory) && detail.editHistory.length > 0 ? (
              detail.editHistory.slice().reverse().map((entry, index) => (
                <div key={`${entry.at}-${index}`} className='border rounded p-3 mb-3'>
                  <div className='fw-semibold'>{formatDateTime(entry.at)} · {entry.by || '-'}</div>
                  <div className='text-body-secondary mb-2'>Lý do: {entry.reason || '-'}</div>
                  {(entry.changedFields || []).map((change, changeIndex) => (
                    <div key={`${change.field}-${changeIndex}`} className='small'>
                      <strong>{formatAuditField(change.field)}:</strong>{' '}
                      <span>{formatAuditValue(change.field, change.before)}</span>
                      {' → '}
                      <span>{formatAuditValue(change.field, change.after)}</span>
                    </div>
                  ))}
                </div>
              ))
            ) : <div className='text-body-secondary'>Chưa có lần chỉnh sửa nào.</div>}
          </CCardBody>
        </CCard>
      </CCol>

      <CModal visible={editOpen} onClose={closeEditModal} backdrop='static' size='lg' scrollable>
        <CModalHeader><CModalTitle>Sửa thông tin giao dịch</CModalTitle></CModalHeader>
        <CModalBody>
          {error ? <CAlert color='danger'>{error}</CAlert> : null}
          {detail?.source === 'bank_statement' ? (
            <CAlert color='info'>Giao dịch từ sao kê chỉ cho phép chỉnh sửa ghi chú. Thông tin ngân hàng và nội dung sao kê được bảo toàn.</CAlert>
          ) : null}
          <CRow className='g-3 mb-3'>
            <CCol md={6}><CFormInput label='Mã giao dịch' value={detail?.code || ''} readOnly /></CCol>
            <CCol md={6}><CFormInput label='Học viên' value={detail?.learner?.name || '-'} readOnly /></CCol>
            <CCol md={4}><CFormInput label='Số tiền thực nhận' value={formatMoney(detail?.amount)} readOnly /></CCol>
            <CCol md={4}><CFormInput label='Đã phân bổ' value={formatMoney(detail?.allocatedAmount)} readOnly /></CCol>
            <CCol md={4}><CFormInput label='Chưa phân bổ' value={formatMoney(detail?.unallocatedAmount)} readOnly /></CCol>
            <CCol md={6}><CFormInput label='Người ghi nhận' value={detail?.recordedBy || '-'} readOnly /></CCol>
            <CCol md={6}><CFormInput label='Thời điểm ghi nhận' value={formatDateTime(detail?.recordedAt)} readOnly /></CCol>
          </CRow>

          <CRow className='g-3'>
            <CCol md={6}>
              <CFormInput
                label='Ngày giờ nhận tiền'
                type='datetime-local'
                value={editForm.paymentDate}
                disabled={detail?.source === 'bank_statement' || editing}
                onChange={(event) => setEditForm((current) => ({ ...current, paymentDate: event.target.value }))}
              />
            </CCol>
            <CCol md={6}>
              <CFormSelect
                label='Phương thức thanh toán'
                value={editForm.method}
                disabled={detail?.source === 'bank_statement' || editing}
                onChange={(event) => {
                  const method = event.target.value
                  const proposedProfile = profiles.find((profile) => profile.isFeeCollectionProfile)
                    || profiles.find((profile) => profile.isDefault)
                  setEditForm((current) => ({
                    ...current,
                    method,
                    receivedPaymentProfileId: method === 'transfer' && !current.receivedPaymentProfileId && proposedProfile
                      ? String(proposedProfile.id)
                      : current.receivedPaymentProfileId,
                  }))
                  setEditConfirmed(false)
                }}
              >
                <option value='cash'>Tiền mặt</option>
                <option value='transfer'>Chuyển khoản</option>
                <option value='other'>Khác</option>
              </CFormSelect>
            </CCol>
            {editForm.method === 'transfer' ? (
              <CCol xs={12}>
                <CFormSelect
                  label='Tài khoản thực tế nhận tiền'
                  value={editForm.receivedPaymentProfileId}
                  disabled={detail?.source === 'bank_statement' || editing}
                  onChange={(event) => setEditForm((current) => ({ ...current, receivedPaymentProfileId: event.target.value }))}
                >
                  <option value=''>Chọn tài khoản</option>
                  {profiles.map((profile) => (
                    <option key={profile.id} value={profile.id}>{profile.bankName} - {profile.accountNumber}</option>
                  ))}
                </CFormSelect>
              </CCol>
            ) : null}
            {detail?.method === 'transfer' && editForm.method !== 'transfer' ? (
              <CCol xs={12}>
                <CFormCheck
                  label='Xác nhận bỏ tài khoản nhận tiền và mã tham chiếu hiện tại. Thông tin cũ vẫn được giữ trong lịch sử chỉnh sửa.'
                  checked={editConfirmed}
                  onChange={(event) => setEditConfirmed(event.target.checked)}
                />
              </CCol>
            ) : null}
            <CCol md={6}>
              <CFormInput
                label='Mã tham chiếu ngân hàng'
                value={editForm.externalRef}
                disabled={editForm.method !== 'transfer' || detail?.source === 'bank_statement' || editing}
                onChange={(event) => setEditForm((current) => ({ ...current, externalRef: event.target.value }))}
              />
            </CCol>
            <CCol md={6}>
              <CFormInput
                label='Nội dung chuyển khoản'
                value={editForm.transferContent}
                disabled={editForm.method !== 'transfer' || detail?.source === 'bank_statement' || editing}
                onChange={(event) => setEditForm((current) => ({ ...current, transferContent: event.target.value }))}
              />
            </CCol>
            <CCol xs={12}><CFormInput label='Ghi chú' value={editForm.note} disabled={editing} onChange={(event) => setEditForm((current) => ({ ...current, note: event.target.value }))} /></CCol>
            <CCol xs={12}><CFormInput label='Lý do chỉnh sửa' value={editForm.reason} disabled={editing} onChange={(event) => setEditForm((current) => ({ ...current, reason: event.target.value }))} /></CCol>
          </CRow>
        </CModalBody>
        <CModalFooter>
          <CButton color='secondary' variant='outline' onClick={closeEditModal} disabled={editing}>Hủy</CButton>
          <CButton color='primary' onClick={submitEdit} disabled={editing}>{editing ? 'Đang lưu...' : 'Lưu thay đổi'}</CButton>
        </CModalFooter>
      </CModal>
    </CRow>
  )
}