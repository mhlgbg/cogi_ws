import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import {
  CAlert, CBadge, CButton, CCard, CCardBody, CCardHeader, CCol, CForm,
  CFormInput, CFormLabel, CFormSelect, CModal, CModalBody, CModalFooter,
  CModalHeader, CModalTitle, CRow, CSpinner, CTable, CTableBody,
  CTableDataCell, CTableHead, CTableHeaderCell, CTableRow,
} from '@coreui/react'
import {
  createFeeItem, deleteFeeItem, getFeeSheetById, getLearners, updateFeeItem, updateFeeSheet,
} from '../services/feeSheetService'
import FeeSheetImportModal from '../components/FeeSheetImportModal'
import { useAuth } from '../../../contexts/AuthContext'
import { useTenant } from '../../../contexts/TenantContext'

function money(value) {
  return new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 }).format(Number(value || 0))
}

function readNumber(value) {
  let text = String(value ?? '').trim().replace(/\s/g, '')
  if (!text) return 0
  if (text.includes('.') && text.includes(',')) {
    text = text.replace(/\./g, '').replace(/,/g, '.')
  } else if (/^-?\d{1,3}(?:\.\d{3})+$/.test(text)) {
    text = text.replace(/\./g, '')
  } else if (/^-?\d{1,3}(?:,\d{3})+$/.test(text)) {
    text = text.replace(/,/g, '')
  } else {
    text = text.replace(/,/g, '.')
  }
  const parsed = Number(text)
  return Number.isFinite(parsed) ? parsed : 0
}

function sanitizeInteger(value) {
  const digits = String(value ?? '').replace(/\D/g, '')
  return digits.replace(/^0+(?=\d)/, '')
}

function sanitizeDecimal(value) {
  let text = String(value ?? '').replace(/[^\d.]/g, '')
  const dot = text.indexOf('.')
  if (dot >= 0) text = `${text.slice(0, dot + 1)}${text.slice(dot + 1).replace(/\./g, '')}`
  text = text.replace(/^0+(?=\d)/, '')
  return text
}

function formatMoneyInput(value) {
  const number = readNumber(value)
  return number ? new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 }).format(number) : ''
}

function createFeeItemMemoryKey({ userId, tenantId, feeSheetId }) {
  return `cogi:fee-item:last-create:user:${userId || 'unknown'}:tenant:${tenantId || 'unknown'}:fee-sheet:${feeSheetId || 'unknown'}`
}

function readFeeItemMemory(key) {
  try {
    const raw = window.sessionStorage.getItem(key)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return null
    return parsed
  } catch {
    return null
  }
}

function toSafeQuantity(value) {
  const quantity = Number(sanitizeInteger(value))
  return Number.isInteger(quantity) && quantity >= 0 ? String(quantity) : '0'
}

function toSafePercent(value) {
  const percent = readNumber(value)
  if (!Number.isFinite(percent) || percent < 0) return '0'
  return String(Math.min(100, percent))
}

function toSafeMoney(value) {
  const moneyValue = readNumber(value)
  return moneyValue > 0 ? formatMoneyInput(moneyValue) : ''
}

function emptyItem() {
  return {
    learnerId: '',
    itemName: '',
    quantity: '0',
    unitPrice: '',
    discountPercent: '0',
    discountAmount: '',
    note: '',
  }
}

function formatStatus(status) {
  const normalized = String(status || '').toLowerCase()
  if (normalized === 'paid') return { color: 'success', label: 'Đã thanh toán' }
  if (normalized === 'partial') return { color: 'warning', label: 'Thanh toán một phần' }
  return { color: 'secondary', label: 'Chưa thanh toán' }
}

export default function FeeSheetDetailPage() {
  const navigate = useNavigate()
  const { id } = useParams()
  const auth = useAuth()
  const tenant = useTenant()
  const savingRef = useRef(false)
  const learnerSearchRef = useRef(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [detail, setDetail] = useState(null)
  const [learners, setLearners] = useState([])
  const [learnerKeyword, setLearnerKeyword] = useState('')
  const [visible, setVisible] = useState(false)
  const [importVisible, setImportVisible] = useState(false)
  const [editSheetVisible, setEditSheetVisible] = useState(false)
  const [sheetSaving, setSheetSaving] = useState(false)
  const [sheetForm, setSheetForm] = useState({
    name: '',
    code: '',
    itemCode: '',
    itemName: '',
    sourceCode: '',
    period: '',
    fromDate: '',
    toDate: '',
    note: '',
  })
  const [editing, setEditing] = useState(null)
  const [form, setForm] = useState(emptyItem())

  async function load() {
    setLoading(true)
    try {
      setDetail(await getFeeSheetById(id))
    } catch (loadError) {
      setError(loadError?.response?.data?.error?.message || 'Không thể tải chi tiết bảng phí')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [id])

  function openEditSheet() {
    setSheetForm({
      name: detail?.name || '',
      code: detail?.code || '',
      itemCode: detail?.itemCode || '',
      itemName: detail?.itemName || '',
      sourceCode: detail?.sourceCode || '',
      period: detail?.period || '',
      fromDate: detail?.fromDate || '',
      toDate: detail?.toDate || '',
      note: detail?.note || '',
    })
    setEditSheetVisible(true)
  }

  async function saveFeeSheetEdit() {
    if (!String(sheetForm.name).trim()) {
      setError('Tên bảng báo phí không được trống.')
      return
    }
    setSheetSaving(true)
    setError('')
    try {
      await updateFeeSheet(id, {
        ...sheetForm,
        name: String(sheetForm.name).trim(),
        isPubliclyPublished: detail?.isPubliclyPublished === true,
      })
      setEditSheetVisible(false)
      setSuccess('Đã sửa bảng báo phí.')
      await load()
    } catch (saveError) {
      setError(saveError?.response?.data?.error?.message || 'Không thể sửa bảng báo phí.')
    } finally {
      setSheetSaving(false)
    }
  }

  async function approveFeeSheet() {
    if (!window.confirm('Duyệt bảng báo phí và công khai để học sinh tra cứu?')) return
    setSheetSaving(true)
    setError('')
    try {
      await updateFeeSheet(id, {
        feeSheetStatus: 'approved',
        isPubliclyPublished: true,
      })
      setSuccess('Đã duyệt và công khai bảng báo phí.')
      await load()
    } catch (approveError) {
      setError(approveError?.response?.data?.error?.message || 'Không thể duyệt bảng báo phí.')
    } finally {
      setSheetSaving(false)
    }
  }

  useEffect(() => {
    if (visible && !editing) {
      const timer = window.setTimeout(() => learnerSearchRef.current?.focus(), 50)
      return () => window.clearTimeout(timer)
    }
  }, [visible, editing])

  useEffect(() => {
    if (!visible) return undefined
    let cancelled = false
    const timer = window.setTimeout(async () => {
      try {
        const rows = await getLearners(learnerKeyword)
        if (!cancelled) setLearners(rows)
      } catch {
        if (!cancelled) setLearners([])
      }
    }, 250)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [learnerKeyword, visible])

  function openCreate() {
    setEditing(null)
    const userId = auth?.user?.id || auth?.tokenUser?.id || null
    const tenantId = tenant?.currentTenant?.tenantId || Number(window.localStorage.getItem('tenantId') || 0) || null
    const memoryKey = createFeeItemMemoryKey({ userId, tenantId, feeSheetId: id })
    const memory = readFeeItemMemory(memoryKey)
    setForm({
      learnerId: '',
      itemName: memory?.itemName ? String(memory.itemName).trim() : '',
      quantity: memory?.quantity !== undefined ? toSafeQuantity(memory.quantity) : '0',
      unitPrice: memory?.unitPrice !== undefined ? toSafeMoney(memory.unitPrice) : '',
      discountPercent: memory?.discountPercent !== undefined ? toSafePercent(memory.discountPercent) : '0',
      discountAmount: memory?.discountAmount !== undefined ? toSafeMoney(memory.discountAmount) : '',
      note: memory?.note ? String(memory.note) : '',
    })
    setLearnerKeyword('')
    setLearners([])
    setError('')
    setVisible(true)
  }

  function openEdit(item) {
    setEditing(item)
    setForm({
      learnerId: item.learner?.id ? String(item.learner.id) : '',
      itemName: item.itemName || '',
      quantity: sanitizeInteger(item.quantity),
      unitPrice: item.unitPrice ? money(item.unitPrice) : '',
      discountPercent: sanitizeDecimal(item.discountPercent),
      discountAmount: item.discountAmount ? money(item.discountAmount) : '',
      note: item.note || '',
    })
    setError('')
    setVisible(true)
  }

  function resetCreateDefaults() {
    const userId = auth?.user?.id || null
    const tenantId = tenant?.currentTenant?.tenantId || Number(window.localStorage.getItem('tenantId') || 0) || null
    const memoryKey = createFeeItemMemoryKey({ userId, tenantId, feeSheetId: id })
    try {
      window.sessionStorage.removeItem(memoryKey)
    } catch {
      // Ignore storage restrictions; reset still applies to the current form.
    }
    setForm((current) => ({
      ...emptyItem(),
      learnerId: current.learnerId,
    }))
  }

  async function saveItem() {
    if (savingRef.current) return

    const quantity = readNumber(form.quantity)
    const unitPrice = readNumber(form.unitPrice)
    const discountPercent = readNumber(form.discountPercent)
    const discountAmount = readNumber(form.discountAmount)

    if (!editing && !form.learnerId) {
      setError('Bạn cần tìm và chọn người học.')
      return
    }
    if (!Number.isInteger(quantity) || quantity < 0) {
      setError('Số lượng phải là số nguyên không âm.')
      return
    }
    if (unitPrice < 0 || discountPercent < 0 || discountPercent > 100 || discountAmount < 0) {
      setError('Kiểm tra lại đơn giá, giảm giá phần trăm và giảm giá bằng tiền.')
      return
    }

    savingRef.current = true
    setSaving(true)
    setError('')
    try {
      if (editing) {
        await updateFeeItem(id, editing.id, {
          itemName: form.itemName,
          quantity,
          unitPrice,
          discountPercent,
          discountAmount,
          note: form.note,
        })
        setSuccess('Cập nhật dòng phí thành công.')
      } else {
        await createFeeItem(id, {
          learnerId: Number(form.learnerId),
          itemName: form.itemName,
          quantity,
          unitPrice,
          discountPercent,
          discountAmount,
          note: form.note,
        })
        const userId = auth?.user?.id || null
        const tenantId = tenant?.currentTenant?.tenantId || Number(window.localStorage.getItem('tenantId') || 0) || null
        const memoryKey = createFeeItemMemoryKey({ userId, tenantId, feeSheetId: id })
        try {
          window.sessionStorage.setItem(memoryKey, JSON.stringify({
            itemName: String(form.itemName || '').trim(),
            quantity,
            unitPrice,
            discountPercent,
            discountAmount,
            note: String(form.note || ''),
          }))
        } catch {
          // Storage can be unavailable; the create operation remains successful.
        }
        setSuccess('Thêm dòng phí thành công.')
      }
      setVisible(false)
      setEditing(null)
      setForm(emptyItem())
      await load()
    } catch (saveError) {
      setError(saveError?.response?.data?.error?.message || saveError?.message || 'Không thể lưu dòng phí.')
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  async function removeItem(item) {
    if (!window.confirm('Xóa dòng phí này?')) return
    try {
      await deleteFeeItem(id, item.id)
      setSuccess('Xóa dòng phí thành công.')
      await load()
    } catch (deleteError) {
      setError(deleteError?.response?.data?.error?.message || 'Không thể xóa dòng phí.')
    }
  }

  const preview = useMemo(() => {
    const quantity = readNumber(form.quantity)
    const unitPrice = readNumber(form.unitPrice)
    const discountPercent = readNumber(form.discountPercent)
    const discountAmount = readNumber(form.discountAmount)
    const gross = Math.round((quantity * unitPrice + Number.EPSILON) * 100) / 100
    const percentDiscount = Math.round((gross * discountPercent / 100 + Number.EPSILON) * 100) / 100
    const totalDiscount = Math.round((percentDiscount + discountAmount + Number.EPSILON) * 100) / 100
    const amount = Math.round((Math.max(0, gross - percentDiscount - discountAmount) + Number.EPSILON) * 100) / 100
    return { gross, percentDiscount, discountAmount, totalDiscount, amount }
  }, [form.quantity, form.unitPrice, form.discountPercent, form.discountAmount])

  const totals = useMemo(() => {
    const items = Array.isArray(detail?.feeItems) ? detail.feeItems : []
    const amount = items.reduce((sum, item) => sum + Number(item.amount || 0), 0)
    const paid = items.reduce((sum, item) => sum + Number(item.paidAmount || 0), 0)
    return { itemCount: items.length, amount, paid, remaining: Math.max(0, amount - paid) }
  }, [detail])

  if (loading) return <div className='text-center py-5'><CSpinner /></div>

  return (
    <CRow className='g-4'>
      <CCol xs={12}>
        <div className='d-flex justify-content-between align-items-center mb-3'>
          <div>
            <h3 className='mb-1'>{detail?.name || 'Chi tiết bảng phí'}</h3>
            {detail?.period ? <div className='text-body-secondary'>Kỳ thu: {detail.period}</div> : null}
          </div>
          <div className='d-flex gap-2 flex-wrap'>
            <CButton color='primary' variant='outline' onClick={openEditSheet} disabled={sheetSaving}>Sửa Bảng báo phí</CButton>
            <CButton
              color='success'
              onClick={approveFeeSheet}
              disabled={sheetSaving || detail?.status === 'approved'}
            >
              {detail?.status === 'approved' ? 'Đã duyệt' : 'Duyệt Bảng báo phí'}
            </CButton>
            <CButton color='light' onClick={() => navigate('/fee-sheets')}>Quay lại</CButton>
          </div>
        </div>
        {success ? <CAlert color='success' dismissible onClose={() => setSuccess('')}>{success}</CAlert> : null}
        {error && !visible ? <CAlert color='danger' dismissible onClose={() => setError('')}>{error}</CAlert> : null}
      </CCol>

      <CCol md={3}><CCard><CCardBody><div className='text-muted'>Số dòng phí</div><strong className='fs-5'>{totals.itemCount}</strong></CCardBody></CCard></CCol>
      <CCol md={3}><CCard><CCardBody><div className='text-muted'>Tổng phải thu</div><strong className='fs-5'>{money(totals.amount)}</strong></CCardBody></CCard></CCol>
      <CCol md={3}><CCard><CCardBody><div className='text-muted'>Tổng đã thu</div><strong className='fs-5 text-success'>{money(totals.paid)}</strong></CCardBody></CCard></CCol>
      <CCol md={3}><CCard><CCardBody><div className='text-muted'>Tổng còn phải thu</div><strong className='fs-5 text-warning'>{money(totals.remaining)}</strong></CCardBody></CCard></CCol>

      <CCol xs={12}>
        <CCard>
          <CCardHeader><strong>Thông tin bảng phí</strong></CCardHeader>
          <CCardBody>
            <CRow className='g-3'>
              <CCol md={3}><strong>Mã:</strong> {detail?.code || '-'}</CCol>
              <CCol md={3}><strong>Mã mặt hàng:</strong> {detail?.itemCode || '-'}</CCol>
              <CCol md={3}><strong>Tên mặt hàng:</strong> {detail?.itemName || '-'}</CCol>
              <CCol md={3}><strong>Nguồn hàng:</strong> {detail?.sourceCode || '-'}</CCol>
              <CCol md={3}><strong>Kỳ thu:</strong> {detail?.period || '-'}</CCol>
              <CCol md={3}><strong>Từ ngày:</strong> {detail?.fromDate || '-'}</CCol>
              <CCol md={3}><strong>Đến ngày:</strong> {detail?.toDate || '-'}</CCol>
              <CCol md={3}>
                <strong>Trạng thái:</strong>{' '}
                <CBadge color={detail?.status === 'approved' ? 'success' : detail?.status === 'open' ? 'info' : detail?.status === 'closed' ? 'secondary' : 'warning'}>
                  {detail?.status === 'approved' ? 'Đã duyệt' : detail?.status === 'open' ? 'Đang mở' : detail?.status === 'closed' ? 'Đã đóng' : 'Nháp'}
                </CBadge>
              </CCol>
              <CCol xs={12}><strong>Ghi chú:</strong> {detail?.note || '-'}</CCol>
            </CRow>
          </CCardBody>
        </CCard>
      </CCol>

      <CCol xs={12}>
        <CCard>
          <CCardHeader className='d-flex justify-content-between'>
            <strong>Danh sách dòng phí</strong>
            <div className='d-flex gap-2'>
              <CButton size='sm' color='secondary' variant='outline' onClick={() => setImportVisible(true)}>Import cập nhật dòng phí</CButton>
              <CButton size='sm' color='success' onClick={openCreate}>Thêm dòng phí</CButton>
            </div>
          </CCardHeader>
          <CCardBody>
            <CTable hover responsive align='middle'>
              <CTableHead>
                <CTableRow>
                  <CTableHeaderCell>Mã học sinh</CTableHeaderCell>
                  <CTableHeaderCell>Họ tên</CTableHeaderCell>
                  <CTableHeaderCell>Tên mặt hàng</CTableHeaderCell>
                  <CTableHeaderCell className='text-end'>Số lượng</CTableHeaderCell>
                  <CTableHeaderCell className='text-end'>Đơn giá</CTableHeaderCell>
                  <CTableHeaderCell className='text-end'>Giảm %</CTableHeaderCell>
                  <CTableHeaderCell className='text-end'>Giảm tiền</CTableHeaderCell>
                  <CTableHeaderCell className='text-end'>Thành tiền</CTableHeaderCell>
                  <CTableHeaderCell className='text-end'>Đã thu</CTableHeaderCell>
                  <CTableHeaderCell className='text-end'>Còn phải thu</CTableHeaderCell>
                  <CTableHeaderCell>Trạng thái</CTableHeaderCell>
                  <CTableHeaderCell>Thao tác</CTableHeaderCell>
                </CTableRow>
              </CTableHead>
              <CTableBody>
                {(detail?.feeItems || []).length === 0 ? (
                  <CTableRow><CTableDataCell colSpan={12} className='text-center'>Chưa có dòng phí</CTableDataCell></CTableRow>
                ) : detail.feeItems.map((item) => {
                  const status = formatStatus(item.status)
                  return (
                    <CTableRow key={item.id}>
                      <CTableDataCell>{item.learnerCodeSnapshot || item.learner?.code || '-'}</CTableDataCell>
                      <CTableDataCell>{item.learnerNameSnapshot || item.learner?.name || '-'}</CTableDataCell>
                      <CTableDataCell>
                        {item.effectiveItemName || detail?.itemName || '-'}
                        {item.itemName ? <CBadge color='info' className='ms-1' title='Tên mặt hàng tùy chỉnh'>Tùy chỉnh</CBadge> : null}
                      </CTableDataCell>
                      <CTableDataCell className='text-end'>{sanitizeInteger(item.quantity)}</CTableDataCell>
                      <CTableDataCell className='text-end'>{money(item.unitPrice)}</CTableDataCell>
                      <CTableDataCell className='text-end'>{money(item.discountPercent)}</CTableDataCell>
                      <CTableDataCell className='text-end'>{money(item.discountAmount)}</CTableDataCell>
                      <CTableDataCell className='text-end'>{money(item.amount)}</CTableDataCell>
                      <CTableDataCell className='text-end'>{money(item.paidAmount)}</CTableDataCell>
                      <CTableDataCell className='text-end'>{money(item.remaining)}</CTableDataCell>
                      <CTableDataCell><CBadge color={status.color}>{status.label}</CBadge></CTableDataCell>
                      <CTableDataCell>
                        <CButton size='sm' color='primary' variant='outline' onClick={() => openEdit(item)}>Sửa</CButton>{' '}
                        <CButton size='sm' color='danger' variant='outline' onClick={() => removeItem(item)}>Xóa</CButton>
                      </CTableDataCell>
                    </CTableRow>
                  )
                })}
              </CTableBody>
            </CTable>
          </CCardBody>
        </CCard>
      </CCol>

      <CModal visible={visible} onClose={() => !saving && setVisible(false)} backdrop='static'>
        <CModalHeader><CModalTitle>{editing ? 'Sửa dòng phí' : 'Thêm dòng phí'}</CModalTitle></CModalHeader>
        <CModalBody>
          {error ? <CAlert color='danger'>{error}</CAlert> : null}
          <CForm>
            <CRow className='g-3'>
              {!editing ? (
                <CCol xs={12}>
                  <CFormLabel>Tìm người học</CFormLabel>
                  <CFormInput
                    ref={learnerSearchRef}
                    placeholder='Tìm theo mã học sinh hoặc họ tên'
                    value={learnerKeyword}
                    onChange={(event) => setLearnerKeyword(event.target.value)}
                    disabled={saving}
                  />
                  <CFormLabel className='mt-2'>Chọn người học</CFormLabel>
                  <CFormSelect
                    value={form.learnerId}
                    onChange={(event) => setForm((current) => ({ ...current, learnerId: event.target.value }))}
                    disabled={saving}
                  >
                    <option value=''>Chọn học sinh</option>
                    {learners.map((learner) => (
                      <option key={learner.id} value={learner.id}>{learner.code} - {learner.name}</option>
                    ))}
                  </CFormSelect>
                  {form.learnerId ? (
                    <div className='mt-2 text-body-secondary'>
                      Đã chọn: {learners.find((learner) => String(learner.id) === String(form.learnerId))?.code || ''}{' '}
                      - {learners.find((learner) => String(learner.id) === String(form.learnerId))?.name || ''}
                    </div>
                  ) : null}
                </CCol>
              ) : null}

              <CCol xs={12}>
                <CFormLabel>Tên mặt hàng</CFormLabel>
                <CFormInput
                  value={form.itemName}
                  placeholder={detail?.itemName || 'Tên mặt hàng của bảng phí'}
                  onChange={(event) => setForm((current) => ({ ...current, itemName: event.target.value }))}
                  disabled={saving}
                />
                <div className='small text-body-secondary mt-1'>
                  Để trống sẽ sử dụng tên mặt hàng của bảng phí.
                </div>
              </CCol>

              <CCol md={6}>
                <CFormLabel>Số lượng</CFormLabel>
                <CFormInput
                  type='text'
                  inputMode='numeric'
                  value={form.quantity}
                  onChange={(event) => setForm((current) => ({ ...current, quantity: sanitizeInteger(event.target.value) }))}
                  disabled={saving}
                />
              </CCol>
              <CCol md={6}>
                <CFormLabel>Đơn giá</CFormLabel>
                <CFormInput
                  type='text'
                  inputMode='decimal'
                  value={form.unitPrice}
                  onChange={(event) => setForm((current) => ({ ...current, unitPrice: sanitizeDecimal(event.target.value) }))}
                  onBlur={() => setForm((current) => ({ ...current, unitPrice: formatMoneyInput(current.unitPrice) }))}
                  disabled={saving}
                />
              </CCol>
              <CCol md={6}>
                <CFormLabel>Giảm giá phần trăm</CFormLabel>
                <CFormInput
                  type='text'
                  inputMode='decimal'
                  value={form.discountPercent}
                  onChange={(event) => setForm((current) => ({ ...current, discountPercent: sanitizeDecimal(event.target.value) }))}
                  disabled={saving}
                />
              </CCol>
              <CCol md={6}>
                <CFormLabel>Giảm giá bằng tiền</CFormLabel>
                <CFormInput
                  type='text'
                  inputMode='decimal'
                  value={form.discountAmount}
                  onChange={(event) => setForm((current) => ({ ...current, discountAmount: sanitizeDecimal(event.target.value) }))}
                  onBlur={() => setForm((current) => ({ ...current, discountAmount: formatMoneyInput(current.discountAmount) }))}
                  disabled={saving}
                />
              </CCol>

              <CCol xs={12}>
                <CCard className='bg-body-tertiary'>
                  <CCardBody>
                    <CRow className='g-2'>
                      <CCol md={4}><div className='text-body-secondary'>Thành tiền trước giảm</div><strong>{money(preview.gross)}</strong></CCol>
                      <CCol md={4}><div className='text-body-secondary'>Tổng giảm</div><strong>{money(preview.totalDiscount)}</strong><div className='small text-body-secondary'>Trong đó phần trăm {money(preview.percentDiscount)}</div></CCol>
                      <CCol md={4}><div className='text-body-secondary'>Thành tiền phải thu</div><strong className='text-primary'>{money(preview.amount)}</strong></CCol>
                    </CRow>
                  </CCardBody>
                </CCard>
              </CCol>

              <CCol xs={12}>
                <CFormLabel>Ghi chú</CFormLabel>
                <CFormInput value={form.note} onChange={(event) => setForm((current) => ({ ...current, note: event.target.value }))} disabled={saving} />
              </CCol>
            </CRow>
          </CForm>
        </CModalBody>
        <CModalFooter>
          {!editing ? (
            <CButton
              color='secondary'
              variant='link'
              className='me-auto'
              onClick={resetCreateDefaults}
              disabled={saving}
            >
              Đặt lại mặc định
            </CButton>
          ) : null}
          <CButton color='secondary' variant='outline' onClick={() => setVisible(false)} disabled={saving}>Hủy</CButton>
          <CButton color='primary' onClick={saveItem} disabled={saving}>{saving ? 'Đang lưu...' : 'Lưu'}</CButton>
        </CModalFooter>
      </CModal>
      <CModal visible={editSheetVisible} onClose={() => !sheetSaving && setEditSheetVisible(false)} backdrop='static' size='lg'>
        <CModalHeader><CModalTitle>Sửa Bảng báo phí</CModalTitle></CModalHeader>
        <CModalBody>
          {error ? <CAlert color='danger'>{error}</CAlert> : null}
          <CForm>
            <CRow className='g-3'>
              {[
                ['name', 'Tên bảng báo phí'],
                ['code', 'Mã bảng phí'],
                ['itemCode', 'Mã mặt hàng'],
                ['itemName', 'Tên mặt hàng mặc định'],
                ['sourceCode', 'Nguồn hàng'],
                ['period', 'Kỳ thu'],
                ['fromDate', 'Từ ngày'],
                ['toDate', 'Đến ngày'],
              ].map(([key, label]) => (
                <CCol md={key === 'name' || key === 'itemName' ? 12 : 6} key={key}>
                  <CFormLabel>{label}</CFormLabel>
                  <CFormInput
                    type={key === 'fromDate' || key === 'toDate' ? 'date' : 'text'}
                    value={sheetForm[key]}
                    onChange={(event) => setSheetForm((current) => ({ ...current, [key]: event.target.value }))}
                    disabled={sheetSaving}
                  />
                </CCol>
              ))}
              <CCol xs={12}>
                <CFormLabel>Ghi chú</CFormLabel>
                <CFormInput
                  value={sheetForm.note}
                  onChange={(event) => setSheetForm((current) => ({ ...current, note: event.target.value }))}
                  disabled={sheetSaving}
                />
              </CCol>
            </CRow>
          </CForm>
        </CModalBody>
        <CModalFooter>
          <CButton color='secondary' variant='outline' onClick={() => setEditSheetVisible(false)} disabled={sheetSaving}>Hủy</CButton>
          <CButton color='primary' onClick={saveFeeSheetEdit} disabled={sheetSaving}>{sheetSaving ? 'Đang lưu...' : 'Lưu bảng báo phí'}</CButton>
        </CModalFooter>
      </CModal>
      <FeeSheetImportModal
        visible={importVisible}
        feeSheet={detail}
        onClose={() => setImportVisible(false)}
        onImported={async (result) => {
          setImportVisible(false)
          setSuccess(`Import thành công: thêm ${result?.created || 0}, cập nhật ${result?.updated || 0}, bỏ qua ${result?.skipped || 0}.`)
          await load()
        }}
      />
    </CRow>
  )
}
