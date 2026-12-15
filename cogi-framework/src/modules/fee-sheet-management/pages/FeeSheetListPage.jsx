import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  CAlert, CBadge, CButton, CCard, CCardBody, CCardHeader, CCol, CForm,
  CFormCheck, CFormInput, CFormLabel, CModal, CModalBody, CModalFooter, CModalHeader,
  CModalTitle, CPagination, CPaginationItem, CRow, CSpinner, CTable,
  CTableBody, CTableDataCell, CTableHead, CTableHeaderCell, CTableRow,
} from '@coreui/react'
import { createFeeSheet, getFeeSheetPage, updateFeeSheet } from '../services/feeSheetService'
import FeeSheetImportModal from '../components/FeeSheetImportModal'

function formatStatus(status) {
  const value = String(status || '').toLowerCase()
  if (value === 'open') return { color: 'info', label: 'Đang mở' }
  if (value === 'closed') return { color: 'secondary', label: 'Đã đóng' }
  if (value === 'approved') return { color: 'success', label: 'Đã duyệt' }
  return { color: 'warning', label: 'Nháp' }
}

function emptyForm() {
  return { name: '', code: '', itemCode: '', itemName: '', sourceCode: '', period: '', fromDate: '', toDate: '', note: '' }
}

export default function FeeSheetListPage() {
  const navigate = useNavigate()
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [rows, setRows] = useState([])
  const [pagination, setPagination] = useState({ page: 1, pageSize: 10, pageCount: 1, total: 0 })
  const [page, setPage] = useState(1)
  const [q, setQ] = useState('')
  const [qDraft, setQDraft] = useState('')
  const [visible, setVisible] = useState(false)
  const [importVisible, setImportVisible] = useState(false)
  const [form, setForm] = useState(emptyForm())

  async function load() {
    setLoading(true)
    setError('')
    try {
      const result = await getFeeSheetPage({ page, pageSize: 10, q })
      setRows(result.rows)
      setPagination(result.pagination)
    } catch (loadError) {
      setError(loadError?.response?.data?.error?.message || 'Không tải được danh sách bảng phí')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [page, q])

  async function togglePublic(row, checked) {
    setError('')
    try {
      await updateFeeSheet(row.id, { isPubliclyPublished: checked })
      setSuccess(checked ? 'Đã công bố bảng phí.' : 'Đã tắt công khai bảng phí.')
      await load()
    } catch (requestError) {
      setError(requestError?.response?.data?.error?.message || 'Không thể cập nhật trạng thái công khai.')
    }
  }

  async function approveFeeSheet(row) {
    if (!window.confirm('Duyệt bảng báo phí và công khai để học sinh tra cứu?')) return
    setError('')
    try {
      await updateFeeSheet(row.id, {
        feeSheetStatus: 'approved',
        isPubliclyPublished: true,
      })
      setSuccess('Đã duyệt và công khai bảng báo phí.')
      await load()
    } catch (approveError) {
      setError(approveError?.response?.data?.error?.message || 'Không thể duyệt bảng báo phí.')
    }
  }

  async function handleCreate() {
    if (!form.name.trim()) return setError('Tên bảng phí không được trống')
    setSaving(true)
    setError('')
    try {
      await createFeeSheet({ ...form, name: form.name.trim(), feeSheetStatus: 'draft' })
      setSuccess('Tạo bảng phí thành công')
      setVisible(false)
      setForm(emptyForm())
      await load()
    } catch (saveError) {
      setError(saveError?.response?.data?.error?.message || 'Không thể tạo bảng phí')
    } finally {
      setSaving(false)
    }
  }

  const pages = useMemo(() => {
    const count = Number(pagination.pageCount || 1)
    return Array.from({ length: count }, (_, index) => index + 1)
  }, [pagination.pageCount])

  return (
    <CRow className='g-4'>
      <CCol xs={12}>
        {error ? <CAlert color='danger'>{error}</CAlert> : null}
        {success ? <CAlert color='success'>{success}</CAlert> : null}
        <CCard>
          <CCardHeader className='d-flex justify-content-between align-items-center'>
            <strong>Danh sách bảng phí</strong>
            <div className='d-flex gap-2'>
              <CButton color='success' variant='outline' onClick={() => setImportVisible(true)}>Tạo bảng phí từ Excel</CButton>
              <CButton color='success' onClick={() => setVisible(true)}>Tạo bảng phí</CButton>
            </div>
          </CCardHeader>
          <CCardBody>
            <CRow className='g-3 mb-3'>
              <CCol md={10}>
                <CFormInput placeholder='Tìm theo tên bảng phí...' value={qDraft} onChange={(event) => setQDraft(event.target.value)} />
              </CCol>
              <CCol md={2} className='d-flex gap-2'>
                <CButton color='primary' onClick={() => { setPage(1); setQ(qDraft.trim()) }}>Tìm</CButton>
                <CButton color='secondary' variant='outline' onClick={() => { setPage(1); setQ(''); setQDraft('') }}>Reset</CButton>
              </CCol>
            </CRow>
            {loading ? <CSpinner /> : (
              <CTable hover responsive>
                <CTableHead>
                  <CTableRow>
                    <CTableHeaderCell>#</CTableHeaderCell>
                    <CTableHeaderCell>Tên</CTableHeaderCell>
                    <CTableHeaderCell>Mã mặt hàng</CTableHeaderCell>
                    <CTableHeaderCell>Nguồn hàng</CTableHeaderCell>
                    <CTableHeaderCell>Kỳ thu</CTableHeaderCell>
                    <CTableHeaderCell>Trạng thái</CTableHeaderCell>
                    <CTableHeaderCell>Công khai</CTableHeaderCell>
                    <CTableHeaderCell>Thao tác</CTableHeaderCell>
                  </CTableRow>
                </CTableHead>
                <CTableBody>
                  {rows.length === 0 ? (
                    <CTableRow><CTableDataCell colSpan={8} className='text-center'>Chưa có bảng phí</CTableDataCell></CTableRow>
                  ) : rows.map((row, index) => {
                    const status = formatStatus(row.status)
                    return (
                      <CTableRow key={row.id}>
                        <CTableDataCell>{(page - 1) * 10 + index + 1}</CTableDataCell>
                        <CTableDataCell>{row.name}</CTableDataCell>
                        <CTableDataCell>{row.itemCode || '-'}</CTableDataCell>
                        <CTableDataCell>{row.sourceCode || '-'}</CTableDataCell>
                        <CTableDataCell>{row.period || '-'}</CTableDataCell>
                        <CTableDataCell><CBadge color={status.color}>{status.label}</CBadge></CTableDataCell>
                        <CTableDataCell>
                          <CFormCheck
                            checked={row.isPubliclyPublished === true}
                            label={row.isPubliclyPublished ? 'Đang công khai' : 'Chưa công khai'}
                            onChange={(event) => togglePublic(row, event.target.checked)}
                          />
                        </CTableDataCell>
                        <CTableDataCell>
                          <div className='d-flex gap-2 flex-wrap'>
                            <CButton size='sm' color='primary' variant='outline' onClick={() => navigate(`/fee-sheets/${row.id}`)}>Sửa Bảng báo phí</CButton>
                            <CButton
                              size='sm'
                              color='success'
                              onClick={() => approveFeeSheet(row)}
                              disabled={row.status === 'approved'}
                            >
                              {row.status === 'approved' ? 'Đã duyệt' : 'Duyệt Bảng báo phí'}
                            </CButton>
                          </div>
                        </CTableDataCell>
                      </CTableRow>
                    )
                  })}
                </CTableBody>
              </CTable>
            )}
            <CPagination align='end'>
              {pages.map((item) => <CPaginationItem key={item} active={item === page} onClick={() => setPage(item)}>{item}</CPaginationItem>)}
            </CPagination>
          </CCardBody>
        </CCard>
      </CCol>
      <CModal visible={visible} onClose={() => setVisible(false)} backdrop='static'>
        <CModalHeader><CModalTitle>Tạo bảng phí</CModalTitle></CModalHeader>
        <CModalBody>
          <CForm>
            <CRow className='g-3'>
              {[
                ['name', 'Tên bảng phí'],
                ['code', 'Mã định danh'],
                ['itemCode', 'Mã mặt hàng'],
                ['itemName', 'Tên mặt hàng'],
                ['sourceCode', 'Nguồn hàng'],
                ['period', 'Kỳ thu'],
                ['fromDate', 'Từ ngày'],
                ['toDate', 'Đến ngày'],
              ].map(([key, label]) => (
                <CCol md={key === 'name' || key === 'itemName' ? 12 : 6} key={key}>
                  <CFormLabel>{label}</CFormLabel>
                  <CFormInput type={key === 'fromDate' || key === 'toDate' ? 'date' : 'text'} value={form[key]} onChange={(event) => setForm((current) => ({ ...current, [key]: event.target.value }))} />
                </CCol>
              ))}
              <CCol xs={12}>
                <CFormLabel>Ghi chú</CFormLabel>
                <CFormInput value={form.note} onChange={(event) => setForm((current) => ({ ...current, note: event.target.value }))} />
              </CCol>
            </CRow>
          </CForm>
        </CModalBody>
        <CModalFooter>
          <CButton color='secondary' variant='outline' onClick={() => setVisible(false)}>Hủy</CButton>
          <CButton color='primary' onClick={handleCreate} disabled={saving}>{saving ? 'Đang lưu...' : 'Lưu'}</CButton>
        </CModalFooter>
      </CModal>
      <FeeSheetImportModal
        visible={importVisible}
        onClose={() => setImportVisible(false)}
        onImported={(result) => {
          setImportVisible(false)
          setSuccess('Import bảng phí thành công')
          if (result?.feeSheetId) navigate(`/fee-sheets/${result.feeSheetId}`)
          else load()
        }}
      />
    </CRow>
  )
}
