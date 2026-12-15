import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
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
  CNav,
  CNavItem,
  CNavLink,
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
  confirmBankStatements,
  getBankStatementBatches,
  getBankStatementBatchDetail,
  downloadBankStatementFile,
  getPendingBankStatements,
  linkBankStatementPayment,
  markBankStatementNotFee,
  previewBankStatement,
  recheckBankStatement,
  restoreBankStatement,
  saveBankStatementPreview,
  updateBankStatementSelection,
} from '../services/bankReconciliationService'

function money(value) {
  return new Intl.NumberFormat('vi-VN').format(Number(value || 0))
}

function dateTime(value) {
  if (!value) return '-'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '-' : date.toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })
}

function message(error, fallback) {
  return error?.response?.data?.error?.message || error?.response?.data?.message || error?.message || fallback
}

const resultLabels = {
  matched: ['Khớp công nợ', 'success'],
  underpaid: ['Nộp thiếu', 'warning'],
  overpaid: ['Nộp thừa', 'info'],
  no_debt: ['Không còn công nợ', 'secondary'],
  unidentified: ['Chưa nhận diện', 'danger'],
  multiple_learners: ['Nhiều ứng viên', 'warning'],
  duplicate: ['Đã ghi nhận', 'secondary'],
  manual_duplicate_suspected: ['Nghi trùng nhập tay', 'warning'],
  cancelled_payment: ['Liên quan giao dịch đã hủy', 'warning'],
  missing_reference: ['Thiếu mã tham chiếu', 'danger'],
  debit_ignored: ['Ghi nợ - bỏ qua', 'secondary'],
  needs_review: ['Cần kiểm tra', 'warning'],
  invalid: ['Không hợp lệ', 'danger'],
  not_fee: ['Không thuộc học phí', 'secondary'],
}

function batchStatus(status) {
  return {
    preview: 'Chờ lưu',
    saved: 'Đã lưu',
    partially_processed: 'Đã xử lý một phần',
    processed: 'Đã xử lý',
  }[status] || status || '-'
}

export default function BankStatementReconciliationPage() {
  const navigate = useNavigate()
  const [tab, setTab] = useState('import')
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [file, setFile] = useState(null)
  const [preview, setPreview] = useState(null)
  const [profileId, setProfileId] = useState('')
  const [pending, setPending] = useState([])
  const [batches, setBatches] = useState([])
  const [detailBatch, setDetailBatch] = useState(null)
  const [filter, setFilter] = useState({ q: '', matchResult: '' })

  const selectedIds = useMemo(
    () => pending.filter((row) => row.selected && row.processingStatus !== 'ignored').map((row) => row.id),
    [pending],
  )
  const selectedAmount = useMemo(
    () => pending.filter((row) => selectedIds.includes(row.id)).reduce((sum, row) => sum + Number(row.creditAmount || 0), 0),
    [pending, selectedIds],
  )

  async function loadPending() {
    const result = await getPendingBankStatements({ page: 1, pageSize: 100, q: filter.q, matchResult: filter.matchResult })
    setPending(Array.isArray(result?.rows) ? result.rows : [])
  }

  async function loadBatches() {
    const result = await getBankStatementBatches({ page: 1, pageSize: 30 })
    setBatches(Array.isArray(result?.rows) ? result.rows : [])
  }

  useEffect(() => {
    let mounted = true
    async function load() {
      if (tab === 'import') return
      setLoading(true)
      setError('')
      try {
        if (tab === 'pending') {
          const result = await getPendingBankStatements({ page: 1, pageSize: 100, q: filter.q, matchResult: filter.matchResult })
          if (mounted) setPending(Array.isArray(result?.rows) ? result.rows : [])
        } else {
          const result = await getBankStatementBatches({ page: 1, pageSize: 30 })
          if (mounted) setBatches(Array.isArray(result?.rows) ? result.rows : [])
        }
      } catch (requestError) {
        if (mounted) setError(message(requestError, 'Không tải được dữ liệu đối soát'))
      } finally {
        if (mounted) setLoading(false)
      }
    }
    load()
    return () => { mounted = false }
  }, [tab, filter.q, filter.matchResult])

  async function handlePreview() {
    if (!file) return
    setLoading(true)
    setError('')
    setSuccess('')
    try {
      const next = await previewBankStatement(file, profileId || null)
      setPreview(next)
      if (next?.selectedPaymentProfileId) setProfileId(String(next.selectedPaymentProfileId))
    } catch (requestError) {
      setPreview(null)
      setError(message(requestError, 'Không thể đọc sao kê'))
    } finally {
      setLoading(false)
    }
  }

  async function handleSavePreview() {
    if (!preview?.previewToken || !profileId) return
    setSaving(true)
    setError('')
    try {
      await saveBankStatementPreview(preview.previewToken, Number(profileId))
      setSuccess('Đã lưu đợt sao kê. Chưa tạo Payment hoặc gạch công nợ.')
      setTab('pending')
      await loadPending()
    } catch (requestError) {
      setError(message(requestError, 'Không thể lưu sao kê'))
    } finally {
      setSaving(false)
    }
  }

  async function setSelected(row, selected) {
    setPending((current) => current.map((item) => item.id === row.id ? { ...item, selected } : item))
    try {
      await updateBankStatementSelection([row.id], selected)
    } catch (requestError) {
      setError(message(requestError, 'Không thể cập nhật lựa chọn'))
      await loadPending()
    }
  }

  async function confirmSelected() {
    if (!selectedIds.length) return
    if (!window.confirm(`Xác nhận thu ${selectedIds.length} giao dịch, tổng ${money(selectedAmount)} đ?`)) return
    setSaving(true)
    setError('')
    setSuccess('')
    try {
      const result = await confirmBankStatements(selectedIds)
      const failed = result?.results?.filter((entry) => !entry.success) || []
      setSuccess(`Đã ghi nhận ${result?.confirmed || 0} giao dịch. Thất bại: ${result?.failed || 0}.`)
      if (failed.length) setError(failed.map((entry) => `Dòng ${entry.transactionId}: ${entry.message}`).join(' | '))
      await loadPending()
      await loadBatches()
    } catch (requestError) {
      setError(message(requestError, 'Không thể xác nhận giao dịch'))
    } finally {
      setSaving(false)
    }
  }

  async function markNotFee(row) {
    const reason = window.prompt('Lý do không thuộc học phí:')
    if (!reason) return
    try {
      await markBankStatementNotFee(row.id, reason)
      await loadPending()
    } catch (requestError) {
      setError(message(requestError, 'Không thể phân loại giao dịch'))
    }
  }

  async function linkExistingPayment(row) {
    if (!row.paymentId) return
    if (!window.confirm(`Liên kết dòng sao kê với Payment #${row.paymentId} hiện có? Không tạo Payment mới.`)) return
    try {
      await linkBankStatementPayment(row.id, row.paymentId)
      await loadPending()
    } catch (requestError) {
      setError(message(requestError, 'Không thể liên kết Payment hiện có'))
    }
  }

  async function recheck(row) {
    try {
      await recheckBankStatement(row.id)
      await loadPending()
    } catch (requestError) {
      setError(message(requestError, 'Không thể đối chiếu lại'))
    }
  }

  async function restore(row) {
    try {
      await restoreBankStatement(row.id)
      await loadPending()
    } catch (requestError) {
      setError(message(requestError, 'Không thể đưa giao dịch trở lại danh sách chờ'))
    }
  }

  function openManualModal(row) {
    navigate('/payment-tracking', {
      state: {
        bankStatementDraft: {
          transactionId: row.id,
          learnerId: row.learnerId,
          learnerCode: row.learnerCode,
          learnerName: row.learnerName,
          paymentDate: row.transactionDate,
          amount: row.creditAmount,
          receivedPaymentProfileId: row.receivedPaymentProfileId,
          externalRef: row.externalRef,
          transferContent: row.description,
        },
      },
    })
  }

  async function openBatchDetail(id) {
    setLoading(true)
    try {
      setDetailBatch(await getBankStatementBatchDetail(id))
    } catch (requestError) {
      setError(message(requestError, 'Không tải được chi tiết đợt import'))
    } finally {
      setLoading(false)
    }
  }

  async function downloadBatch(batch) {
    try {
      const result = await downloadBankStatementFile(batch.id)
      const url = URL.createObjectURL(result.blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = result.fileName
      anchor.click()
      URL.revokeObjectURL(url)
    } catch (requestError) {
      setError(message(requestError, 'Không tải được file gốc'))
    }
  }

  return (
    <CRow className='g-4'>
      <CCol xs={12}>
        <h3 className='mb-1'>Đối soát ngân hàng</h3>
        <div className='text-body-secondary'>Import sao kê Techcombank, đối chiếu học phí và xác nhận theo từng giao dịch.</div>
      </CCol>
      <CCol xs={12}>
        <CNav variant='tabs'>
          {[['import', 'Import sao kê'], ['pending', 'Giao dịch chờ đối soát'], ['history', 'Lịch sử import']].map(([key, label]) => (
            <CNavItem key={key}><CNavLink active={tab === key} href='#' onClick={(event) => { event.preventDefault(); setTab(key) }}>{label}</CNavLink></CNavItem>
          ))}
        </CNav>
      </CCol>
      <CCol xs={12}>
        {error ? <CAlert color='danger'>{error}</CAlert> : null}
        {success ? <CAlert color='success'>{success}</CAlert> : null}
      </CCol>

      {tab === 'import' ? (
        <CCol xs={12}>
          <CCard>
            <CCardHeader><strong>Import sao kê Techcombank</strong></CCardHeader>
            <CCardBody>
              <CRow className='g-3 align-items-end'>
                <CCol lg={7}><CFormInput type='file' label='File sao kê .xlsx' accept='.xlsx' onChange={(event) => setFile(event.target.files?.[0] || null)} disabled={loading || saving} /></CCol>
                <CCol lg={5}><CButton color='primary' disabled={!file || loading || saving} onClick={handlePreview}>{loading ? 'Đang phân tích...' : 'Phân tích file'}</CButton></CCol>
              </CRow>

              {preview ? (
                <>
                  <CRow className='g-3 mt-2'>
                    <CCol md={3}><div className='small text-body-secondary'>Ngân hàng</div><strong>{preview.bank?.bankName}</strong></CCol>
                    <CCol md={3}><div className='small text-body-secondary'>Số tài khoản</div><strong>{preview.bank?.accountNumber}</strong></CCol>
                    <CCol md={3}><div className='small text-body-secondary'>Tổng ghi có</div><strong>{money(preview.summary?.creditTotal)}</strong></CCol>
                    <CCol md={3}><div className='small text-body-secondary'>Tổng ghi nợ</div><strong>{money(preview.summary?.debitTotal)}</strong></CCol>
                  </CRow>
                  <CRow className='g-3 mt-2 align-items-end'>
                    <CCol md={8}>
                      <CFormSelect label='Payment Profile tương ứng tài khoản sao kê' value={profileId} onChange={(event) => setProfileId(event.target.value)}>
                        <option value=''>Chọn hồ sơ thanh toán</option>
                        {(preview.profiles || []).map((profile) => (
                          <option key={profile.id} value={profile.id}>{profile.name} · {profile.bankName} · {profile.accountNumber}</option>
                        ))}
                      </CFormSelect>
                    </CCol>
                    <CCol md={4}><CButton color='success' disabled={!profileId || saving} onClick={handleSavePreview}>{saving ? 'Đang lưu...' : 'Lưu dữ liệu sao kê'}</CButton></CCol>
                  </CRow>
                  {preview.profileRequired ? <CAlert color='warning' className='mt-3'>Tài khoản {preview.bank?.accountNumber} chưa có Payment Profile đang hoạt động phù hợp.</CAlert> : null}
                  <CTable responsive hover small className='mt-3'>
                    <CTableHead><CTableRow>
                      <CTableHeaderCell>Ngày</CTableHeaderCell>
                      <CTableHeaderCell>Tham chiếu</CTableHeaderCell>
                      <CTableHeaderCell>Diễn giải</CTableHeaderCell>
                      <CTableHeaderCell>Học viên</CTableHeaderCell>
                      <CTableHeaderCell className='text-end'>Nhận</CTableHeaderCell>
                      <CTableHeaderCell className='text-end'>Công nợ</CTableHeaderCell>
                      <CTableHeaderCell>Kết quả</CTableHeaderCell>
                    </CTableRow></CTableHead>
                    <CTableBody>
                      {(preview.rows || []).map((row) => {
                        const result = resultLabels[row.matchResult] || [row.matchResult, 'secondary']
                        return (
                          <CTableRow key={`${row.transactionKey}-${row.rowNumber}`}>
                            <CTableDataCell>{dateTime(row.transactionDate)}</CTableDataCell>
                            <CTableDataCell>{row.externalRef || '-'}</CTableDataCell>
                            <CTableDataCell title={row.description}>{String(row.description || '').slice(0, 80)}</CTableDataCell>
                            <CTableDataCell>{row.learnerCode || row.detectedLearnerCode || '-'}</CTableDataCell>
                            <CTableDataCell className='text-end'>{money(row.creditAmount)}</CTableDataCell>
                            <CTableDataCell className='text-end'>{money(row.debtAmount)}</CTableDataCell>
                            <CTableDataCell><CBadge color={result[1]}>{result[0]}</CBadge></CTableDataCell>
                          </CTableRow>
                        )
                      })}
                    </CTableBody>
                  </CTable>
                </>
              ) : null}
            </CCardBody>
          </CCard>
        </CCol>
      ) : null}

      {tab === 'pending' ? (
        <CCol xs={12}>
          <CCard>
            <CCardHeader className='d-flex justify-content-between align-items-center gap-2 flex-wrap'>
              <strong>Giao dịch chờ đối soát</strong>
              <div className='d-flex gap-2 align-items-center flex-wrap'>
                <span className='small text-body-secondary'>Đã chọn: {selectedIds.length} · {money(selectedAmount)} đ</span>
                <CButton color='primary' disabled={!selectedIds.length || saving} onClick={confirmSelected}>{saving ? 'Đang xử lý...' : 'Xác nhận thu tiền và gạch nợ'}</CButton>
                <CButton color='secondary' variant='outline' onClick={async () => {
                  const matched = pending.filter((row) => row.matchResult === 'matched' && row.processingStatus !== 'ignored')
                  await updateBankStatementSelection(matched.map((row) => row.id), true)
                  await loadPending()
                }}>Chọn tất cả khớp</CButton>
              </div>
            </CCardHeader>
            <CCardBody>
              <CRow className='g-3 mb-3'>
                <CCol md={8}><CFormInput placeholder='Mã học sinh, tên, tham chiếu hoặc diễn giải' value={filter.q} onChange={(event) => setFilter((current) => ({ ...current, q: event.target.value }))} /></CCol>
                <CCol md={4}>
                  <CFormSelect value={filter.matchResult} onChange={(event) => setFilter((current) => ({ ...current, matchResult: event.target.value }))}>
                    <option value=''>Tất cả kết quả</option>
                    {Object.entries(resultLabels).map(([key, value]) => <option key={key} value={key}>{value[0]}</option>)}
                  </CFormSelect>
                </CCol>
              </CRow>
              {loading ? <div className='text-center py-4'><CSpinner /></div> : (
                <CTable responsive hover align='middle'>
                  <CTableHead><CTableRow>
                    <CTableHeaderCell></CTableHeaderCell>
                    <CTableHeaderCell>Ngày</CTableHeaderCell>
                    <CTableHeaderCell>Tham chiếu</CTableHeaderCell>
                    <CTableHeaderCell>Diễn giải</CTableHeaderCell>
                    <CTableHeaderCell>Học viên</CTableHeaderCell>
                    <CTableHeaderCell className='text-end'>Tiền nhận</CTableHeaderCell>
                    <CTableHeaderCell className='text-end'>Công nợ</CTableHeaderCell>
                    <CTableHeaderCell className='text-end'>Chênh lệch</CTableHeaderCell>
                    <CTableHeaderCell>Kết quả</CTableHeaderCell>
                    <CTableHeaderCell>Thao tác</CTableHeaderCell>
                  </CTableRow></CTableHead>
                  <CTableBody>
                    {pending.map((row) => {
                      const result = resultLabels[row.matchResult] || [row.matchResult, 'secondary']
                      return (
                        <CTableRow key={row.id}>
                          <CTableDataCell><CFormCheck checked={row.selected === true} disabled={!['matched', 'needs_review'].includes(row.matchResult) && !row.selected} onChange={(event) => setSelected(row, event.target.checked)} /></CTableDataCell>
                          <CTableDataCell>{dateTime(row.transactionDate)}</CTableDataCell>
                          <CTableDataCell>{row.externalRef || '-'}</CTableDataCell>
                          <CTableDataCell title={row.description}>{String(row.description || '').slice(0, 70)}</CTableDataCell>
                          <CTableDataCell>{row.learnerCode ? `${row.learnerCode} · ${row.learnerName || ''}` : '-'}</CTableDataCell>
                          <CTableDataCell className='text-end'>{money(row.creditAmount)}</CTableDataCell>
                          <CTableDataCell className='text-end'>{money(row.debtAmount)}</CTableDataCell>
                          <CTableDataCell className='text-end'>{money(row.differenceAmount)}</CTableDataCell>
                          <CTableDataCell><CBadge color={result[1]}>{result[0]}</CBadge></CTableDataCell>
                          <CTableDataCell>
                            <div className='d-flex gap-2'>
                              {row.paymentId ? <CButton size='sm' color='warning' variant='outline' onClick={() => linkExistingPayment(row)}>Liên kết Payment #{row.paymentId}</CButton> : null}
                              <CButton size='sm' color='primary' variant='outline' onClick={() => openManualModal(row)}>Xử lý</CButton>
                              <CButton size='sm' color='info' variant='outline' onClick={() => recheck(row)}>Đối chiếu lại</CButton>
                              <CButton size='sm' color='secondary' variant='outline' onClick={() => markNotFee(row)}>Không thuộc học phí</CButton>
                              {row.processingStatus === 'ignored' ? <CButton size='sm' color='warning' variant='outline' onClick={() => restore(row)}>Đưa lại danh sách chờ</CButton> : null}
                            </div>
                          </CTableDataCell>
                        </CTableRow>
                      )
                    })}
                  </CTableBody>
                </CTable>
              )}
            </CCardBody>
          </CCard>
        </CCol>
      ) : null}

      {tab === 'history' ? (
        <CCol xs={12}>
          <CCard>
            <CCardHeader><strong>Lịch sử import</strong></CCardHeader>
            <CCardBody>
              <CTable responsive hover>
                <CTableHead><CTableRow>
                  <CTableHeaderCell>Mã đợt</CTableHeaderCell>
                  <CTableHeaderCell>Tệp</CTableHeaderCell>
                  <CTableHeaderCell>Tài khoản</CTableHeaderCell>
                  <CTableHeaderCell>Khoảng thời gian</CTableHeaderCell>
                  <CTableHeaderCell>Thời điểm import</CTableHeaderCell>
                  <CTableHeaderCell>Người import</CTableHeaderCell>
                  <CTableHeaderCell>Giao dịch</CTableHeaderCell>
                  <CTableHeaderCell>File gốc</CTableHeaderCell>
                  <CTableHeaderCell>Trạng thái</CTableHeaderCell>
                  <CTableHeaderCell>Thao tác</CTableHeaderCell>
                </CTableRow></CTableHead>
                <CTableBody>
                  {batches.map((batch) => (
                    <CTableRow key={batch.id}>
                      <CTableDataCell>{batch.code}</CTableDataCell>
                      <CTableDataCell>{batch.fileName}</CTableDataCell>
                      <CTableDataCell>{batch.bankName} · {batch.accountNumber}</CTableDataCell>
                      <CTableDataCell>{dateTime(batch.periodFrom)} - {dateTime(batch.periodTo)}</CTableDataCell>
                      <CTableDataCell>{dateTime(batch.importedAt)}</CTableDataCell>
                      <CTableDataCell>{batch.importedBy || '-'}</CTableDataCell>
                      <CTableDataCell>
                        Có: {batch.summary?.creditCount || 0} · Tiền: {money(batch.summary?.creditTotal)} đ<br />
                        Đã ghi nhận: {batch.summary?.confirmedCount || 0} · Chưa xử lý: {batch.summary?.pendingCount || 0}<br />
                        Trùng: {batch.summary?.duplicateCount || 0} · Không thuộc học phí: {batch.summary?.notFeeCount || 0}
                      </CTableDataCell>
                      <CTableDataCell><CBadge color={batch.originalFileAvailable ? 'success' : 'secondary'}>{batch.originalFileAvailable ? 'Đã lưu' : 'File không còn tồn tại'}</CBadge></CTableDataCell>
                      <CTableDataCell>{batchStatus(batch.status)}</CTableDataCell>
                      <CTableDataCell>
                        <div className='d-flex gap-2 flex-wrap'>
                          <CButton size='sm' color='primary' variant='outline' onClick={() => openBatchDetail(batch.id)}>Xem chi tiết</CButton>
                          <CButton size='sm' color='secondary' variant='outline' disabled={!batch.originalFileAvailable} onClick={() => downloadBatch(batch)}>Tải file gốc</CButton>
                        </div>
                      </CTableDataCell>
                    </CTableRow>
                  ))}
                </CTableBody>
              </CTable>
            </CCardBody>
          </CCard>
        </CCol>
      ) : null}

      <CModal visible={Boolean(detailBatch)} size='xl' scrollable backdrop='static' onClose={() => setDetailBatch(null)}>
        <CModalHeader><CModalTitle>Chi tiết đợt import {detailBatch?.code || ''}</CModalTitle></CModalHeader>
        <CModalBody>
          {detailBatch ? (
            <>
              <CRow className='g-3 mb-3'>
                <CCol md={4}><strong>File:</strong> {detailBatch.fileName}</CCol>
                <CCol md={4}><strong>Tài khoản:</strong> {detailBatch.bankName} · {detailBatch.accountNumber}</CCol>
                <CCol md={4}><strong>Trạng thái:</strong> {batchStatus(detailBatch.status)}</CCol>
                <CCol md={6}><strong>Khoảng thời gian:</strong> {dateTime(detailBatch.periodFrom)} - {dateTime(detailBatch.periodTo)}</CCol>
                <CCol md={6}><strong>Import:</strong> {dateTime(detailBatch.importedAt)} · {detailBatch.importedBy || '-'}</CCol>
              </CRow>
              <CTable responsive hover small>
                <CTableHead><CTableRow>
                  <CTableHeaderCell>Ngày</CTableHeaderCell>
                  <CTableHeaderCell>Tham chiếu</CTableHeaderCell>
                  <CTableHeaderCell>Diễn giải</CTableHeaderCell>
                  <CTableHeaderCell>Học viên</CTableHeaderCell>
                  <CTableHeaderCell className='text-end'>Tiền</CTableHeaderCell>
                  <CTableHeaderCell>Kết quả</CTableHeaderCell>
                  <CTableHeaderCell>Xử lý</CTableHeaderCell>
                  <CTableHeaderCell>Payment</CTableHeaderCell>
                </CTableRow></CTableHead>
                <CTableBody>
                  {(detailBatch.transactions || []).map((row) => (
                    <CTableRow key={row.id}>
                      <CTableDataCell>{dateTime(row.transactionDate)}</CTableDataCell>
                      <CTableDataCell>{row.externalRef || '-'}</CTableDataCell>
                      <CTableDataCell title={row.description}>{String(row.description || '').slice(0, 80)}</CTableDataCell>
                      <CTableDataCell>{row.learnerCode ? `${row.learnerCode} · ${row.learnerName || ''}` : '-'}</CTableDataCell>
                      <CTableDataCell className='text-end'>{money(row.creditAmount || row.debitAmount)}</CTableDataCell>
                      <CTableDataCell>{resultLabels[row.matchResult]?.[0] || row.matchResult}</CTableDataCell>
                      <CTableDataCell>{row.processingStatus}</CTableDataCell>
                      <CTableDataCell>{row.paymentId ? <CButton size='sm' variant='outline' onClick={() => navigate(`/payment-tracking/${row.paymentId}`)}>#{row.paymentId}</CButton> : '-'}</CTableDataCell>
                    </CTableRow>
                  ))}
                </CTableBody>
              </CTable>
            </>
          ) : null}
        </CModalBody>
        <CModalFooter>
          {detailBatch?.originalFileAvailable ? <CButton color='primary' variant='outline' onClick={() => downloadBatch(detailBatch)}>Tải file gốc</CButton> : <span className='text-body-secondary me-auto'>File gốc không được lưu hoặc không còn tồn tại.</span>}
          <CButton color='secondary' onClick={() => setDetailBatch(null)}>Đóng</CButton>
        </CModalFooter>
      </CModal>
    </CRow>
  )
}
