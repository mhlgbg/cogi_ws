import { useEffect, useMemo, useState } from 'react'
import {
  CAlert,
  CBadge,
  CButton,
  CCol,
  CFormCheck,
  CFormInput,
  CFormLabel,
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
  confirmFeeSheetImport,
  downloadFeeSheetImportTemplate,
  inspectFeeSheetImport,
  previewFeeSheetImport,
} from '../services/feeSheetService'

const MAPPING_FIELDS = [
  { key: 'learnerCode', label: 'Mã học sinh', required: true },
  { key: 'learnerName', label: 'Họ tên', required: false },
  { key: 'quantity', label: 'Số lượng / Tổng buổi', required: true },
  { key: 'unitPrice', label: 'Đơn giá', required: true },
  { key: 'discountPercent', label: 'Giảm giá phần trăm', required: false },
  { key: 'discountAmount', label: 'Giảm giá bằng tiền', required: false },
  { key: 'itemName', label: 'Tên mặt hàng tùy chỉnh', required: false },
  { key: 'note', label: 'Ghi chú', required: false },
]

function actionMeta(action) {
  const value = String(action || '').toUpperCase()
  if (value === 'CREATE') return { label: 'Tạo mới', color: 'success' }
  if (value === 'UPDATE') return { label: 'Cập nhật', color: 'info' }
  if (value === 'SKIP') return { label: 'Không thay đổi', color: 'secondary' }
  return { label: 'Lỗi', color: 'danger' }
}

function money(value) {
  return new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 }).format(Number(value || 0))
}

function downloadBlob(blob, fileName) {
  const url = window.URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.URL.revokeObjectURL(url)
}

function normalizeHeader(value) {
  return String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

function detectField(header) {
  const key = normalizeHeader(header)
  if (['ma hs', 'ma hoc sinh', 'mahs', 'student code', 'learner code', 'studentcode', 'maso hoc sinh'].includes(key)) return 'learnerCode'
  if (['ho ten', 'ho va ten', 'fullname', 'full name', 'ten hoc sinh', 'hovaten'].includes(key)) return 'learnerName'
  if (['tong buoi', 'so luong', 'so buoi', 'quantity', 'sessions', 'tong so buoi'].includes(key)) return 'quantity'
  if (['don gia', 'unit price', 'price', 'gia'].includes(key)) return 'unitPrice'
  if (['giam gia phan tram', 'giam', 'giam %', 'discount percent', 'discount %', 'phan tram giam gia'].includes(key)) return 'discountPercent'
  if (['giam gia bang tien', 'giam tien', 'discount amount', 'discount money', 'so tien giam'].includes(key)) return 'discountAmount'
  if (['ten mat hang tuy chinh', 'ten mat hang', 'item name', 'custom item name', 'ten khoan phi'].includes(key)) return 'itemName'
  if (['ghi chu', 'note', 'description', 'chu thich'].includes(key)) return 'note'
  return ''
}

function emptyMetadata() {
  return {
    name: '',
    code: '',
    itemCode: '',
    itemName: '',
    sourceCode: '',
    period: '',
    fromDate: '',
    toDate: '',
    note: '',
  }
}

export default function FeeSheetImportModal({
  visible,
  feeSheet = null,
  onClose,
  onImported,
}) {
  const feeSheetId = feeSheet?.id || null
  const [file, setFile] = useState(null)
  const [inspectData, setInspectData] = useState(null)
  const [sheetName, setSheetName] = useState('')
  const [headerRow, setHeaderRow] = useState(1)
  const [mapping, setMapping] = useState({})
  const [metadata, setMetadata] = useState(emptyMetadata())
  const [preview, setPreview] = useState(null)
  const [filter, setFilter] = useState('ALL')
  const [error, setError] = useState('')
  const [inspectLoading, setInspectLoading] = useState(false)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [confirmLoading, setConfirmLoading] = useState(false)
  const [templateLoading, setTemplateLoading] = useState('')
  const [selectedRowNumbers, setSelectedRowNumbers] = useState([])

  useEffect(() => {
    if (!visible) {
      setFile(null)
      setInspectData(null)
      setSheetName('')
      setHeaderRow(1)
      setMapping({})
      setMetadata(emptyMetadata())
      setPreview(null)
      setFilter('ALL')
      setError('')
      setInspectLoading(false)
      setPreviewLoading(false)
      setConfirmLoading(false)
      setTemplateLoading('')
      setSelectedRowNumbers([])
    }
  }, [visible])

  useEffect(() => {
    if (visible && feeSheet && !metadata.itemName) {
      setMetadata((current) => ({
        ...current,
        name: feeSheet.name || '',
        code: feeSheet.code || '',
        itemCode: feeSheet.itemCode || '',
        itemName: feeSheet.itemName || '',
        sourceCode: feeSheet.sourceCode || '',
        period: feeSheet.period || '',
        fromDate: feeSheet.fromDate || '',
        toDate: feeSheet.toDate || '',
        note: feeSheet.note || '',
      }))
    }
  }, [visible, feeSheet])

  const activeSheet = useMemo(
    () => (Array.isArray(inspectData?.sheets)
      ? inspectData.sheets.find((item) => item.name === sheetName)
      : null),
    [inspectData, sheetName],
  )

  const headers = useMemo(
    () => (Array.isArray(activeSheet?.headers) ? activeSheet.headers : []),
    [activeSheet],
  )

  const filteredRows = useMemo(() => {
    const rows = Array.isArray(preview?.rows) ? preview.rows : []
    if (filter === 'ALL') return rows
    if (filter === 'SELECTED') return rows.filter((row) => selectedRowNumbers.includes(Number(row.rowNumber)))
    if (filter === 'SKIPPED') return rows.filter((row) => String(row.action || '').toUpperCase() === 'SKIP')
    return rows.filter((row) => String(row.action || '').toUpperCase() === filter)
  }, [preview, filter, selectedRowNumbers])

  const hasBlockingErrors = Boolean(preview?.errorCount > 0)
  const canPreview = Boolean(file)
    && Boolean(sheetName)
    && !previewLoading
    && !confirmLoading
    && (!feeSheetId ? Boolean(String(metadata.name || '').trim()) : true)
  const canConfirm = Boolean(preview?.previewToken)
    && selectedRowNumbers.length > 0
    && !previewLoading
    && !confirmLoading

  async function handleDownloadTemplate(mode) {
    setTemplateLoading(mode)
    setError('')
    try {
      const result = await downloadFeeSheetImportTemplate(mode)
      downloadBlob(result.blob, result.fileName)
    } catch (requestError) {
      setError(requestError?.response?.data?.error?.message || requestError?.message || 'Không thể tải file mẫu.')
    } finally {
      setTemplateLoading('')
    }
  }

  async function handleFileChange(selectedFile) {
    setFile(selectedFile)
    setPreview(null)
    setInspectData(null)
    setSheetName('')
    setHeaderRow(1)
    setMapping({})
    setSelectedRowNumbers([])
    setError('')
    if (!selectedFile) return

    setInspectLoading(true)
    try {
      const result = await inspectFeeSheetImport(selectedFile)
      setInspectData(result)
      const firstSheet = result?.sheets?.[0] || null
      if (firstSheet) {
        setSheetName(firstSheet.name)
        setHeaderRow(Number(firstSheet.recommendedHeaderRow || 1))
        setMapping(firstSheet.mapping || {})
      }
    } catch (requestError) {
      setError(requestError?.response?.data?.error?.message || requestError?.message || 'Không thể đọc file Excel.')
    } finally {
      setInspectLoading(false)
    }
  }

  function handleSheetChange(value) {
    setSheetName(value)
    setPreview(null)
    setSelectedRowNumbers([])
    const nextSheet = inspectData?.sheets?.find((item) => item.name === value)
    if (nextSheet) {
      setHeaderRow(Number(nextSheet.recommendedHeaderRow || 1))
      setMapping(nextSheet.mapping || {})
    }
  }

  function handleHeaderRowChange(value) {
    const nextRow = Math.max(1, Number(value || 1))
    setHeaderRow(nextRow)
    setPreview(null)
    setSelectedRowNumbers([])
    const row = activeSheet?.previewRows?.[nextRow - 1]
    if (Array.isArray(row)) {
      const nextMapping = {}
      row.forEach((header, index) => {
        const field = detectField(header)
        if (field) nextMapping[field] = String(index + 1)
      })
      setMapping(nextMapping)
    }

  }

  function isSelectableRow(row) {
    return ['CREATE', 'UPDATE', 'SKIP'].includes(String(row?.action || '').toUpperCase())
  }

  function toggleRowSelection(rowNumber, checked) {
    const number = Number(rowNumber)
    if (!Number.isInteger(number) || number <= 0) return
    setSelectedRowNumbers((current) => {
      if (checked) return current.includes(number) ? current : [...current, number]
      return current.filter((item) => item !== number)
    })
  }

  function selectQuickAction(action) {
    const rows = Array.isArray(preview?.rows) ? preview.rows : []
    let next = []
    if (action === 'ALL_VALID') {
      next = rows.filter((row) => ['CREATE', 'UPDATE', 'SKIP'].includes(String(row.action || '').toUpperCase()))
    } else if (action === 'CHANGED') {
      next = rows.filter((row) => ['CREATE', 'UPDATE'].includes(String(row.action || '').toUpperCase()))
    } else if (action === 'CREATE') {
      next = rows.filter((row) => String(row.action || '').toUpperCase() === 'CREATE')
    } else if (action === 'UPDATE') {
      next = rows.filter((row) => String(row.action || '').toUpperCase() === 'UPDATE')
    }
    setSelectedRowNumbers(next
      .map((row) => Number(row.rowNumber))
      .filter((rowNumber) => Number.isInteger(rowNumber) && rowNumber > 0))
  }

  function toggleVisibleRows(checked) {
    setSelectedRowNumbers((current) => {
      let next = [...current]
      for (const row of filteredRows) {
        const number = Number(row.rowNumber)
        if (!isSelectableRow(row) || !Number.isInteger(number) || number <= 0) continue
        if (checked) {
          if (!next.includes(number)) next.push(number)
        } else {
          next = next.filter((item) => item !== number)
        }
      }
      return next
    })
  }

  async function handlePreview() {
    if (!canPreview) return
    setPreviewLoading(true)
    setError('')
    try {
      const result = await previewFeeSheetImport({
        feeSheetId,
        file,
        sheetName,
        headerRow,
        mapping,
        metadata: feeSheetId ? {} : metadata,
      })
      setPreview(result)
      setFilter('ALL')
      const defaultSelected = (Array.isArray(result?.rows) ? result.rows : [])
        .filter((row) => ['CREATE', 'UPDATE'].includes(String(row.action || '').toUpperCase()))
        .map((row) => Number(row.rowNumber))
        .filter((rowNumber) => Number.isInteger(rowNumber) && rowNumber > 0)
      setSelectedRowNumbers(defaultSelected)
    } catch (requestError) {
      setPreview(null)
      setError(requestError?.response?.data?.error?.message || requestError?.message || 'Không thể xem trước import.')
    } finally {
      setPreviewLoading(false)
    }
  }

  async function handleConfirm() {
    if (!canConfirm) return
    setConfirmLoading(true)
    setError('')
    try {
      const result = await confirmFeeSheetImport({
        feeSheetId,
        previewToken: preview.previewToken,
        selectedRowNumbers,
      })
      onImported?.(result)
    } catch (requestError) {
      setError(requestError?.response?.data?.error?.message || requestError?.message || 'Không thể xác nhận import.')
    } finally {
      setConfirmLoading(false)
    }
  }

  return (
    <CModal visible={visible} backdrop='static' size='xl' scrollable onClose={() => !previewLoading && !confirmLoading && onClose?.()}>
      <CModalHeader>
        <CModalTitle>{feeSheetId ? 'Import cập nhật dòng phí' : 'Tạo bảng phí từ Excel'}</CModalTitle>
      </CModalHeader>
      <CModalBody>
        <CRow className='g-3 mb-3'>
          <CCol xs={12}>
            <div className='d-flex flex-wrap gap-2'>
              <CButton
                color='secondary'
                variant='outline'
                onClick={() => handleDownloadTemplate('empty')}
                disabled={Boolean(templateLoading) || previewLoading || confirmLoading}
              >
                {templateLoading === 'empty' ? 'Đang tải...' : 'Tải file mẫu trống'}
              </CButton>
              <CButton
                color='secondary'
                variant='outline'
                onClick={() => handleDownloadTemplate('illustrated')}
                disabled={Boolean(templateLoading) || previewLoading || confirmLoading}
              >
                {templateLoading === 'illustrated' ? 'Đang tải...' : 'Tải file mẫu có dữ liệu minh họa'}
              </CButton>
            </div>
          </CCol>
          <CCol xs={12}>
            <CFormLabel>File Excel .xlsx</CFormLabel>
            <CFormInput type='file' accept='.xlsx' disabled={inspectLoading || previewLoading || confirmLoading} onChange={(event) => handleFileChange(event.target.files?.[0] || null)} />
          </CCol>

          {!feeSheetId ? (
            <>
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
                  <CFormInput
                    type={key === 'fromDate' || key === 'toDate' ? 'date' : 'text'}
                    value={metadata[key]}
                    onChange={(event) => setMetadata((current) => ({ ...current, [key]: event.target.value }))}
                    disabled={previewLoading || confirmLoading}
                  />
                </CCol>
              ))}
              <CCol xs={12}>
                <CFormLabel>Ghi chú</CFormLabel>
                <CFormInput value={metadata.note} onChange={(event) => setMetadata((current) => ({ ...current, note: event.target.value }))} disabled={previewLoading || confirmLoading} />
              </CCol>
            </>
          ) : null}

          {inspectData ? (
            <>
              <CCol md={6}>
                <CFormLabel>Worksheet</CFormLabel>
                <CFormSelect value={sheetName} onChange={(event) => handleSheetChange(event.target.value)} disabled={previewLoading || confirmLoading}>
                  {inspectData.sheetNames.map((name) => <option key={name} value={name}>{name}</option>)}
                </CFormSelect>
              </CCol>
              <CCol md={6}>
                <CFormLabel>Dòng tiêu đề</CFormLabel>
                <CFormInput type='number' min='1' value={headerRow} onChange={(event) => handleHeaderRowChange(event.target.value)} disabled={previewLoading || confirmLoading} />
              </CCol>
              {MAPPING_FIELDS.map((field) => (
                <CCol md={6} key={field.key}>
                  <CFormLabel>{field.label}{field.required ? ' *' : ''}</CFormLabel>
                  <CFormSelect
                    value={mapping[field.key] || ''}
                    onChange={(event) => {
                      setMapping((current) => ({ ...current, [field.key]: event.target.value }))
                      setPreview(null)
                      setSelectedRowNumbers([])
                    }}
                    disabled={previewLoading || confirmLoading}
                  >
                    <option value=''>Không ánh xạ</option>
                    {headers.map((header, index) => (
                      <option key={`${field.key}-${index}`} value={String(index + 1)}>
                        Cột {index + 1}: {header || '(trống)'}
                      </option>
                    ))}
                  </CFormSelect>
                </CCol>
              ))}
            </>
          ) : null}
        </CRow>

        {inspectLoading ? <CSpinner size='sm' /> : null}
        {error ? <CAlert color='danger'>{error}</CAlert> : null}

        {preview ? (
          <div className='d-flex flex-column gap-3'>
            <CAlert color={hasBlockingErrors ? 'danger' : 'info'} className='mb-0'>
              Tổng dòng: {preview.totalRows || 0} | Tạo mới: {preview.createCount || 0} | Cập nhật: {preview.updateCount || 0} | Không thay đổi: {preview.skipCount || 0} | Bỏ qua: {preview.skippedCount || preview.skipCount || 0} | Lỗi: {preview.errorCount || 0}<br />
              Tổng phải thu hiện tại: {money(preview.totalAmountOld)} | Dự kiến: {money(preview.totalAmountNew)} | Chênh lệch: {money(preview.difference)}
            </CAlert>
            <div className='small text-body-secondary'>Đã chọn: {selectedRowNumbers.length} dòng hợp lệ</div>
            {hasBlockingErrors ? <CAlert color='warning' className='mb-0'>Có dòng lỗi. Hệ thống không import dòng lỗi. Hãy xem chi tiết, sửa file và xem trước lại.</CAlert> : null}

            <div className='d-flex flex-wrap gap-2'>
              <CButton size='sm' color='primary' variant='outline' onClick={() => selectQuickAction('ALL_VALID')}>Tất cả hợp lệ</CButton>
              <CButton size='sm' color='primary' variant='outline' onClick={() => selectQuickAction('CHANGED')}>Có thay đổi</CButton>
              <CButton size='sm' color='success' variant='outline' onClick={() => selectQuickAction('CREATE')}>Chỉ thêm mới</CButton>
              <CButton size='sm' color='info' variant='outline' onClick={() => selectQuickAction('UPDATE')}>Chỉ cập nhật</CButton>
              <CButton size='sm' color='secondary' variant='outline' onClick={() => setSelectedRowNumbers([])}>Bỏ chọn tất cả</CButton>
              {['ALL', 'CREATE', 'UPDATE', 'SKIP', 'ERROR', 'SELECTED'].map((value) => (
                <CButton
                  key={value}
                  size='sm'
                  color={filter === value ? 'primary' : 'secondary'}
                  variant={filter === value ? undefined : 'outline'}
                  onClick={() => setFilter(value)}
                >
                  {value === 'ALL'
                    ? 'Tất cả'
                    : value === 'SELECTED'
                      ? 'Đã chọn'
                      : value === 'SKIP'
                        ? 'Không thay đổi'
                        : actionMeta(value).label}
                </CButton>
              ))}
            </div>

            <CTable hover responsive align='middle'>
              <CTableHead>
                <CTableRow>
                  <CTableHeaderCell style={{ width: 44 }}>
                    <CFormCheck
                      aria-label='Chọn tất cả dòng hợp lệ đang hiển thị'
                      checked={filteredRows.filter(isSelectableRow).length > 0 && filteredRows.filter(isSelectableRow).every((row) => selectedRowNumbers.includes(Number(row.rowNumber)))}
                      onChange={(event) => toggleVisibleRows(event.target.checked)}
                    />
                  </CTableHeaderCell>
                  <CTableHeaderCell>Dòng</CTableHeaderCell>
                  <CTableHeaderCell>Mã HS</CTableHeaderCell>
                  <CTableHeaderCell>Họ tên Excel / COGI</CTableHeaderCell>
                  <CTableHeaderCell>SL cũ → mới</CTableHeaderCell>
                  <CTableHeaderCell>Đơn giá cũ → mới</CTableHeaderCell>
                  <CTableHeaderCell>Giảm % / tiền</CTableHeaderCell>
                  <CTableHeaderCell>Thành tiền cũ → mới</CTableHeaderCell>
                  <CTableHeaderCell>Đã thu</CTableHeaderCell>
                  <CTableHeaderCell>Còn thu dự kiến</CTableHeaderCell>
                  <CTableHeaderCell>Trạng thái</CTableHeaderCell>
                  <CTableHeaderCell>Lý do</CTableHeaderCell>
                </CTableRow>
              </CTableHead>
              <CTableBody>
                {filteredRows.length ? filteredRows.map((row) => {
                  const action = actionMeta(row.action)
                  return (
                    <CTableRow key={`${row.rowNumber}-${row.learnerCode || 'blank'}`}>
                      <CTableDataCell>
                        <CFormCheck
                          aria-label={`Chọn dòng ${row.rowNumber}`}
                          checked={selectedRowNumbers.includes(Number(row.rowNumber))}
                          disabled={!isSelectableRow(row)}
                          onChange={(event) => toggleRowSelection(row.rowNumber, event.target.checked)}
                        />
                      </CTableDataCell>
                      <CTableDataCell>{row.rowNumber}</CTableDataCell>
                      <CTableDataCell>{row.learnerCode || '-'}</CTableDataCell>
                      <CTableDataCell>
                        <div>{row.excelName || '-'}</div>
                        <div className='small text-body-secondary'>{row.cogiName || '-'}</div>
                      </CTableDataCell>
                      <CTableDataCell>{row.oldQuantity} → {row.newQuantity}</CTableDataCell>
                      <CTableDataCell>{money(row.oldUnitPrice)} → {money(row.newUnitPrice)}</CTableDataCell>
                      <CTableDataCell>{money(row.newDiscountPercent)}% / {money(row.newDiscountAmount)}</CTableDataCell>
                      <CTableDataCell>{money(row.oldAmount)} → {money(row.newAmount)}</CTableDataCell>
                      <CTableDataCell>{money(row.paidAmount)}</CTableDataCell>
                      <CTableDataCell>{money(row.predictedRemaining)}</CTableDataCell>
                      <CTableDataCell><CBadge color={action.color}>{action.label}</CBadge></CTableDataCell>
                      <CTableDataCell>
                        {row.errors?.length ? row.errors.join('; ') : row.warnings?.length ? row.warnings.join('; ') : 'Hợp lệ'}
                      </CTableDataCell>
                    </CTableRow>
                  )
                }) : (
                  <CTableRow><CTableDataCell colSpan={12} className='text-center text-body-secondary'>Không có dòng phù hợp bộ lọc.</CTableDataCell></CTableRow>
                )}
              </CTableBody>
            </CTable>
          </div>
        ) : null}
      </CModalBody>
      <CModalFooter>
        <CButton color='secondary' variant='outline' onClick={onClose} disabled={previewLoading || confirmLoading}>Hủy</CButton>
        <CButton color='primary' variant='outline' onClick={handlePreview} disabled={!canPreview || !mapping.learnerCode || !mapping.quantity || !mapping.unitPrice}>
          {previewLoading ? <><CSpinner size='sm' className='me-2' />Đang xem trước...</> : 'Xem trước'}
        </CButton>
        <CButton color='success' onClick={handleConfirm} disabled={!canConfirm}>
          {confirmLoading ? 'Đang import...' : 'Xác nhận import'}
        </CButton>
      </CModalFooter>
    </CModal>
  )
}
