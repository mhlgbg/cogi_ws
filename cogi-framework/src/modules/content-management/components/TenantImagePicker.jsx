import { useEffect, useMemo, useState } from 'react'
import {
  CAlert,
  CButton,
  CCol,
  CFormInput,
  CFormLabel,
  CModal,
  CModalBody,
  CModalFooter,
  CModalHeader,
  CModalTitle,
  CNav,
  CNavItem,
  CNavLink,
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
import { getTenantStorageFiles, getApiMessage as getStorageApiMessage, uploadTenantStorageFile } from '../services/tenantStorageService'
import { importTenantImageUrl } from '../services/articleService'
import { getMediaUrl } from '../services/articleService'

function imageAssetRow(asset) {
  if (!asset) return null
  const id = Number(asset.fileAssetId || asset.id || 0) || null
  return {
    kind: id ? 'file-asset' : 'external',
    fileAssetId: id,
    fileAssetRef: id ? `fa:${id}` : '',
    id: id ? `fa:${id}` : '',
    name: asset.originalName || asset.name || asset.fileName || 'Ảnh',
    url: asset.resolvedUrl || asset.url || '',
  }
}

export default function TenantImagePicker({
  visible,
  onClose,
  onSelect,
  title = 'Chọn ảnh',
  contextImages = [],
}) {
  const [activeTab, setActiveTab] = useState('upload')
  const [loading, setLoading] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState('')
  const [library, setLibrary] = useState([])
  const [q, setQ] = useState('')
  const [qDraft, setQDraft] = useState('')
  const [page, setPage] = useState(1)
  const [pageCount, setPageCount] = useState(1)
  const [selectedFile, setSelectedFile] = useState(null)
  const [uploadPreviewUrl, setUploadPreviewUrl] = useState('')
  const [url, setUrl] = useState('')
  const [urlMode, setUrlMode] = useState('upload')
  const [urlPreview, setUrlPreview] = useState('')
  const [selected, setSelected] = useState(null)

  const hasContext = Array.isArray(contextImages) && contextImages.length > 0
  const tabs = useMemo(() => [
    { key: 'upload', label: 'Tải ảnh mới' },
    { key: 'library', label: 'Thư viện ảnh' },
    ...(hasContext ? [{ key: 'context', label: 'Ảnh có sẵn' }] : []),
    { key: 'url', label: 'Nhập URL' },
  ], [hasContext])

  useEffect(() => {
    if (!visible) return
    setError('')
    setSelected(null)
  }, [visible])

  useEffect(() => {
    if (!visible || activeTab !== 'library') return
    let cancelled = false
    async function loadLibrary() {
      setLoading(true)
      setError('')
      try {
        const payload = await getTenantStorageFiles({ page, pageSize: 24, keyword: q || undefined })
        if (cancelled) return
        const rows = (payload?.data || []).filter((item) => String(item?.mimeType || '').toLowerCase().startsWith('image/'))
        setLibrary(rows)
        setPageCount(Number(payload?.pagination?.pageCount || 1))
      } catch (requestError) {
        if (!cancelled) setError(getStorageApiMessage(requestError, 'Không tải được thư viện ảnh'))
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    loadLibrary()
    return () => { cancelled = true }
  }, [visible, activeTab, page, q])

  useEffect(() => {
    if (!selectedFile) {
      setUploadPreviewUrl('')
      return undefined
    }
    const objectUrl = URL.createObjectURL(selectedFile)
    setUploadPreviewUrl(objectUrl)
    return () => URL.revokeObjectURL(objectUrl)
  }, [selectedFile])

  function reset() {
    setError('')
    setSelected(null)
    setSelectedFile(null)
    setUrl('')
    setUrlPreview('')
  }

  function handleClose() {
    if (loading || uploading) return
    reset()
    onClose?.()
  }

  async function handleUpload() {
    if (!selectedFile) {
      setError('Vui lòng chọn một ảnh')
      return
    }
    if (!String(selectedFile.type || '').toLowerCase().startsWith('image/')) {
      setError('Tệp đã chọn không phải là ảnh')
      return
    }
    if (selectedFile.size > 10 * 1024 * 1024) {
      setError('Dung lượng ảnh tối đa là 10 MB')
      return
    }
    setUploading(true)
    setError('')
    try {
      const uploaded = await uploadTenantStorageFile({
        file: selectedFile,
        moduleKey: 'article',
        featureKey: 'article.manage',
        entityType: 'article',
        isPublic: true,
      })
      if (!uploaded?.id) throw new Error('Upload ảnh thất bại')
      setSelected(imageAssetRow(uploaded))
    } catch (requestError) {
      setError(getStorageApiMessage(requestError, 'Không upload được ảnh'))
    } finally {
      setUploading(false)
    }
  }

  async function handleUrlPreview() {
    const normalized = String(url || '').trim()
    if (!/^https?:\/\//i.test(normalized)) {
      setError('URL ảnh phải bắt đầu bằng http:// hoặc https://')
      setUrlPreview('')
      return
    }
    setError('')
    setUrlPreview(normalized)
    setSelected(null)
  }

  async function handleUrlConfirm() {
    if (!/^https?:\/\//i.test(String(url || '').trim())) {
      setError('URL ảnh không hợp lệ')
      return
    }
    if (urlMode === 'direct') {
      setSelected({ kind: 'external', url: String(url).trim(), name: 'Ảnh URL trực tiếp' })
      return
    }
    setUploading(true)
    setError('')
    try {
      const imported = await importTenantImageUrl(url, 'upload')
      setSelected(imported ? imageAssetRow(imported) : null)
      if (!imported) setError('Không tải được ảnh')
    } catch (requestError) {
      setError(getStorageApiMessage(requestError, 'Không tải được ảnh từ URL'))
    } finally {
      setUploading(false)
    }
  }

  function handleConfirm() {
    if (!selected) {
      setError('Vui lòng chọn hoặc tải một ảnh trước')
      return
    }
    onSelect?.(selected)
    handleClose()
  }

  return (
    <CModal visible={visible} backdrop='static' size='xl' onClose={handleClose}>
      <CModalHeader><CModalTitle>{title}</CModalTitle></CModalHeader>
      <CModalBody>
        {error ? <CAlert color='danger'>{error}</CAlert> : null}
        <CNav variant='tabs' role='tablist' className='mb-3'>
          {tabs.map((tab) => (
            <CNavItem key={tab.key}>
              <CNavLink active={activeTab === tab.key} onClick={() => { setActiveTab(tab.key); setError('') }}>{tab.label}</CNavLink>
            </CNavItem>
          ))}
        </CNav>

        {activeTab === 'upload' ? (
          <CRow className='g-3'>
            <CCol md={7}>
              <CFormLabel>Chọn ảnh từ máy tính</CFormLabel>
              <CFormInput type='file' accept='image/*' onChange={(event) => { setSelectedFile(event.target.files?.[0] || null); setSelected(null) }} disabled={uploading} />
            </CCol>
            <CCol md={5} className='d-flex align-items-end'>
              <CButton color='primary' onClick={handleUpload} disabled={uploading || !selectedFile}>{uploading ? 'Đang tải...' : 'Tải lên Tenant Storage'}</CButton>
            </CCol>
            {uploadPreviewUrl ? <CCol xs={12}><img src={uploadPreviewUrl} alt='Xem trước ảnh tải lên' style={{ width: '100%', maxHeight: 360, objectFit: 'contain', borderRadius: 12 }} /></CCol> : null}
          </CRow>
        ) : null}

        {activeTab === 'library' ? (
          <>
            <CRow className='g-2 mb-3'>
              <CCol md={8}><CFormInput value={qDraft} onChange={(event) => setQDraft(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { setPage(1); setQ(qDraft.trim()) } }} placeholder='Tìm theo tên file' /></CCol>
              <CCol md={4}><CButton color='secondary' variant='outline' onClick={() => { setPage(1); setQ(qDraft.trim()) }} disabled={loading}>Tìm kiếm</CButton></CCol>
            </CRow>
            {loading ? <div className='d-flex align-items-center gap-2 py-3'><CSpinner size='sm' />Đang tải thư viện ảnh...</div> : (
              <CTable hover responsive align='middle'>
                <CTableHead><CTableRow><CTableHeaderCell style={{ width: 90 }}>Chọn</CTableHeaderCell><CTableHeaderCell>Tên file</CTableHeaderCell><CTableHeaderCell style={{ width: 150 }}>Ảnh</CTableHeaderCell></CTableRow></CTableHead>
                <CTableBody>
                  {library.length === 0 ? <CTableRow><CTableDataCell colSpan={3} className='text-center text-body-secondary'>Không có ảnh trong thư viện</CTableDataCell></CTableRow> : library.map((asset) => {
                    const row = imageAssetRow(asset)
                    return (
                      <CTableRow key={row.id} active={selected?.id === row.id}>
                        <CTableDataCell><CButton size='sm' color={selected?.id === row.id ? 'primary' : 'secondary'} variant={selected?.id === row.id ? undefined : 'outline'} onClick={() => setSelected(row)}>Chọn</CButton></CTableDataCell>
                        <CTableDataCell>{asset.originalName || asset.fileName || '-'}</CTableDataCell>
                        <CTableDataCell>{asset.resolvedUrl ? <img src={asset.resolvedUrl} alt={asset.originalName || 'Ảnh'} style={{ width: 96, height: 72, objectFit: 'cover', borderRadius: 8 }} /> : null}</CTableDataCell>
                      </CTableRow>
                    )
                  })}
                </CTableBody>
              </CTable>
            )}
            {pageCount > 1 ? <CPagination className='mt-3'><CPaginationItem disabled={page <= 1} onClick={() => setPage((value) => Math.max(1, value - 1))}>Trước</CPaginationItem><CPaginationItem active>{page}/{pageCount}</CPaginationItem><CPaginationItem disabled={page >= pageCount} onClick={() => setPage((value) => Math.min(pageCount, value + 1))}>Sau</CPaginationItem></CPagination> : null}
          </>
        ) : null}

        {activeTab === 'context' ? (
          <div className='d-flex flex-wrap gap-3'>
            {contextImages.map((image, index) => {
              const row = imageAssetRow(image)
              const preview = row?.url || getMediaUrl(image)
              if (!row && !preview) return null
              const contextRow = row?.kind === 'file-asset' ? row : { kind: 'external', url: preview, name: `Ảnh có sẵn ${index + 1}`, id: `context-${index}` }
              return (
                <CButton key={contextRow.id} color={selected?.id === contextRow.id ? 'primary' : 'secondary'} variant={selected?.id === contextRow.id ? undefined : 'outline'} onClick={() => setSelected(contextRow)} style={{ width: 180, height: 150, padding: 8 }}>
                  {preview ? <img src={preview} alt='' style={{ width: '100%', height: '110px', objectFit: 'cover', borderRadius: 8 }} /> : null}
                </CButton>
              )
            })}
          </div>
        ) : null}

        {activeTab === 'url' ? (
          <CRow className='g-3'>
            <CCol xs={12}>
              <CFormLabel>URL ảnh</CFormLabel>
              <CFormInput value={url} onChange={(event) => { setUrl(event.target.value); setUrlPreview(''); setSelected(null) }} placeholder='https://example.com/image.jpg' />
            </CCol>
            <CCol xs={12} className='d-flex gap-3 flex-wrap'>
              <CButton color={urlMode === 'upload' ? 'primary' : 'secondary'} variant={urlMode === 'upload' ? undefined : 'outline'} onClick={() => setUrlMode('upload')}>Tải về Tenant Storage</CButton>
              <CButton color={urlMode === 'direct' ? 'primary' : 'secondary'} variant={urlMode === 'direct' ? undefined : 'outline'} onClick={() => setUrlMode('direct')}>Sử dụng URL trực tiếp</CButton>
              <CButton color='secondary' variant='outline' onClick={handleUrlPreview}>Xem trước</CButton>
              {urlMode === 'direct' ? <CButton color='primary' onClick={handleUrlConfirm}>Chọn URL trực tiếp</CButton> : <CButton color='primary' onClick={handleUrlConfirm} disabled={uploading}>{uploading ? 'Đang tải...' : 'Tải về và chọn'}</CButton>}
            </CCol>
            {urlMode === 'direct' && /^http:\/\//i.test(url.trim()) ? <CCol xs={12}><CAlert color='warning'>URL HTTP có thể bị trình duyệt chặn trên website HTTPS. Ảnh sẽ phụ thuộc vào website nguồn.</CAlert></CCol> : null}
            {urlMode === 'direct' ? <CCol xs={12}><CAlert color='secondary'>Ảnh URL trực tiếp phụ thuộc vào website nguồn và không được lưu trong Tenant Storage.</CAlert></CCol> : null}
            {urlPreview ? <CCol xs={12}><img src={urlPreview} alt='Xem trước URL ảnh' onError={() => setError('Không thể xem trước ảnh từ URL này')} style={{ width: '100%', maxHeight: 360, objectFit: 'contain', borderRadius: 12 }} /></CCol> : null}
          </CRow>
        ) : null}

        {selected?.url ? (
          <div className='mt-3'>
            <div className='small text-body-secondary mb-2'>Ảnh đã chọn</div>
            <img src={selected.url} alt={selected.name || 'Ảnh đã chọn'} style={{ width: '100%', maxHeight: 360, objectFit: 'contain', borderRadius: 12 }} />
          </div>
        ) : null}
      </CModalBody>
      <CModalFooter>
        <CButton color='secondary' variant='outline' onClick={handleClose}>Hủy</CButton>
        <CButton color='primary' onClick={handleConfirm} disabled={loading || uploading}>Chọn ảnh</CButton>
      </CModalFooter>
    </CModal>
  )
}
