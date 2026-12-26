import { useEffect, useMemo, useState } from 'react'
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
  CFormLabel,
  CFormSelect,
  CFormTextarea,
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
import FileAssetPickerModal from '../learning-management/components/FileAssetPickerModal'
import PageBuilderImageModuleRenderer from './PageBuilderImageModule'
import PageBuilderImageSliderModuleRenderer from './PageBuilderImageSliderModule'
import { getLegacyMediaUrl, normalizeMediaReferenceInput, resolveMediaReferenceUrl } from './pageBuilderMediaReference'
import {
  copySharedContent,
  createSharedContent,
  deleteSharedContent,
  draftSharedContent,
  getSharedContent,
  getSharedContentReferences,
  getSharedContents,
  publishSharedContent,
  updateSharedContent,
} from './sharedContentService'

const SHARED_TYPES = [
  { value: 'html', label: 'HTML' },
  { value: 'menu', label: 'Menu' },
  { value: 'image-slider', label: 'Image Slider' },
  { value: 'image', label: 'Image' },
]

function getApiMessage(error, fallback) {
  return error?.response?.data?.error?.message || error?.response?.data?.message || error?.message || fallback
}

function createDefaultContentByType(type) {
  if (type === 'menu') return { items: [] }
  if (type === 'image-slider') return { items: [] }
  if (type === 'image') return { media: null, url: '', title: '', alt: '', caption: '', link: '', openInNewTab: false }
  return {}
}

function createEmptyForm(type = 'html') {
  return {
    type,
    name: '',
    code: '',
    status: 'draft',
    html: '',
    content: createDefaultContentByType(type),
  }
}

function normalizeFormFromRow(row) {
  const type = String(row?.type || 'html')
  const content = row?.content && typeof row.content === 'object'
    ? { ...row.content }
    : createDefaultContentByType(type)
  if (type === 'image') {
    content.media = normalizeMediaReferenceInput(content.media || content.url || '')
  }
  if (type === 'image-slider') {
    const items = Array.isArray(content.items) ? content.items : []
    content.items = items.map((item) => ({
      ...item,
      media: normalizeMediaReferenceInput(item?.media || item?.imageUrl || item?.url || ''),
    }))
  }
  return {
    type,
    name: String(row?.name || ''),
    code: String(row?.code || ''),
    status: String(row?.status || 'draft'),
    html: String(row?.html || ''),
    content,
  }
}

function normalizeMenuItemsInput(value) {
  const source = Array.isArray(value) ? value : []
  return source.map((item) => ({
    label: String(item?.label || item?.title || '').trim(),
    path: String(item?.path || item?.url || '').trim(),
    children: normalizeMenuItemsInput(item?.children),
  })).filter((item) => item.label || item.path || item.children.length > 0)
}

function buildPayloadFromForm(form) {
  const payload = {
    type: form.type,
    name: String(form.name || '').trim(),
    code: String(form.code || '').trim(),
    status: form.status === 'published' ? 'published' : 'draft',
  }
  if (form.type === 'html') {
    payload.html = String(form.html || '')
    payload.content = null
    return payload
  }

  if (form.type === 'menu') {
    const items = normalizeMenuItemsInput(form.content?.items)
    payload.content = {
      items,
      menuJournal: items,
    }
    payload.html = ''
    return payload
  }

  if (form.type === 'image-slider') {
    const items = Array.isArray(form.content?.items)
      ? form.content.items
        .map((item) => ({
          media: normalizeMediaReferenceInput(item?.media || item?.imageUrl || ''),
          imageUrl: getLegacyMediaUrl(item?.media || item?.imageUrl || ''),
          title: String(item?.title || '').trim(),
          alt: String(item?.alt || '').trim(),
          caption: String(item?.caption || '').trim(),
          link: String(item?.link || '').trim(),
          openInNewTab: item?.openInNewTab === true,
        }))
        .filter((item) => item.media || item.imageUrl)
      : []
    payload.content = {
      items,
    }
    payload.html = ''
    return payload
  }

  const media = normalizeMediaReferenceInput(form.content?.media || form.content?.url || '')
  payload.content = {
    media,
    url: getLegacyMediaUrl(media),
    title: String(form.content?.title || '').trim(),
    alt: String(form.content?.alt || '').trim(),
    caption: String(form.content?.caption || '').trim(),
    link: String(form.content?.link || '').trim(),
    openInNewTab: form.content?.openInNewTab === true,
  }
  payload.html = ''
  return payload
}

function SharedContentPreview({ row }) {
  if (!row) return null

  if (row.type === 'html') {
    return (
      <div>
        <CFormLabel>Preview HTML</CFormLabel>
        <div className='border rounded p-3' style={{ maxHeight: 320, overflow: 'auto' }} dangerouslySetInnerHTML={{ __html: String(row.html || '') }} />
      </div>
    )
  }

  if (row.type === 'menu') {
    const items = Array.isArray(row?.content?.items) ? row.content.items : []
    return (
      <div>
        <CFormLabel>Menu items</CFormLabel>
        <pre className='border rounded p-3 mb-0' style={{ maxHeight: 320, overflow: 'auto' }}>{JSON.stringify(items, null, 2)}</pre>
      </div>
    )
  }

  if (row.type === 'image-slider') {
    const items = Array.isArray(row?.content?.items) ? row.content.items : []
    return (
      <div>
        <CFormLabel>Slider items ({items.length})</CFormLabel>
        <div className='border rounded p-2'>
          <PageBuilderImageSliderModuleRenderer items={items} config={{ width: '100%', aspectRatio: '3:1', objectFit: 'cover', autoplay: true, interval: 4000, loop: true, pauseOnHover: true, pauseOnFocus: true, showArrows: true, showDots: true, showTitle: false, showCaption: false, overlayOpacity: 0, transition: 'slide' }} />
        </div>
      </div>
    )
  }

  const image = row?.content || {}
  return (
    <div>
      <CFormLabel>Image preview</CFormLabel>
      <div className='border rounded p-2'>
        <PageBuilderImageModuleRenderer content={image} config={{ width: '100%', maxWidth: '360px', objectFit: 'contain', align: 'left', showCaption: true }} />
      </div>
    </div>
  )
}

export default function SharedContentManagementPage() {
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [q, setQ] = useState('')
  const [qDraft, setQDraft] = useState('')
  const [typeFilter, setTypeFilter] = useState('')
  const [showModal, setShowModal] = useState(false)
  const [editingId, setEditingId] = useState(null)
  const [form, setForm] = useState(createEmptyForm())
  const [showPreview, setShowPreview] = useState(false)
  const [previewRow, setPreviewRow] = useState(null)
  const [showUsageModal, setShowUsageModal] = useState(false)
  const [usageLoading, setUsageLoading] = useState(false)
  const [usageRow, setUsageRow] = useState(null)
  const [usagePages, setUsagePages] = useState([])
  const [showFilePicker, setShowFilePicker] = useState(false)
  const [filePickerTarget, setFilePickerTarget] = useState({ mode: '', index: -1 })
  const [menuJsonDraft, setMenuJsonDraft] = useState('[]')

  async function loadRows() {
    setLoading(true)
    setError('')
    try {
      const payload = await getSharedContents({
        q: q || undefined,
        type: typeFilter || undefined,
        includeUsage: true,
      })
      setRows(Array.isArray(payload?.data) ? payload.data : [])
    } catch (requestError) {
      setRows([])
      setError(getApiMessage(requestError, 'Không tải được danh sách Shared Content'))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadRows()
  }, [q, typeFilter])

  function openCreate(type = 'html') {
    setEditingId(null)
    const next = createEmptyForm(type)
    setForm(next)
    setMenuJsonDraft(JSON.stringify(Array.isArray(next.content?.items) ? next.content.items : [], null, 2))
    setShowModal(true)
  }

  async function openEdit(row) {
    setSaving(true)
    setError('')
    try {
      const detail = await getSharedContent(row.id)
      setEditingId(detail?.id || row.id)
      const next = normalizeFormFromRow(detail || row)
      setForm(next)
      setMenuJsonDraft(JSON.stringify(Array.isArray(next.content?.items) ? next.content.items : [], null, 2))
      setShowModal(true)
    } catch (requestError) {
      setError(getApiMessage(requestError, 'Không tải được chi tiết Shared Content'))
    } finally {
      setSaving(false)
    }
  }

  function openPreview(row) {
    setPreviewRow(row)
    setShowPreview(true)
  }

  async function openUsage(row) {
    setUsageLoading(true)
    setUsageRow(row)
    setShowUsageModal(true)
    try {
      const usage = await getSharedContentReferences(row.id)
      setUsagePages(Array.isArray(usage?.pages) ? usage.pages : [])
    } catch (requestError) {
      setUsagePages([])
      setError(getApiMessage(requestError, 'Không tải được danh sách Page tham chiếu'))
    } finally {
      setUsageLoading(false)
    }
  }

  async function saveShared() {
    if (!String(form.name || '').trim()) {
      setError('Tên nội dung là bắt buộc')
      return
    }
    setSaving(true)
    setError('')
    try {
      let payloadForm = form
      if (form.type === 'menu') {
        const parsed = JSON.parse(menuJsonDraft)
        payloadForm = {
          ...form,
          content: {
            ...(form.content || {}),
            items: normalizeMenuItemsInput(parsed),
          },
        }
      }

      const payload = buildPayloadFromForm(payloadForm)
      if (editingId) {
        await updateSharedContent(editingId, payload)
        setSuccess('Đã cập nhật Shared Content')
      } else {
        await createSharedContent(payload)
        setSuccess('Đã tạo Shared Content')
      }
      setShowModal(false)
      await loadRows()
    } catch (requestError) {
      setError(getApiMessage(requestError, 'Không thể lưu Shared Content'))
    } finally {
      setSaving(false)
    }
  }

  async function togglePublish(row) {
    setError('')
    try {
      if (String(row.status || '') === 'published') {
        await draftSharedContent(row.id)
      } else {
        await publishSharedContent(row.id)
      }
      await loadRows()
    } catch (requestError) {
      setError(getApiMessage(requestError, 'Không đổi được trạng thái Shared Content'))
    }
  }

  async function removeRow(row) {
    if (!window.confirm(`Xóa nội dung dùng chung "${row.name}"?`)) return
    setError('')
    try {
      await deleteSharedContent(row.id)
      await loadRows()
    } catch (requestError) {
      setError(getApiMessage(requestError, 'Không thể xóa Shared Content'))
    }
  }

  async function copyRow(row) {
    setError('')
    try {
      await copySharedContent(row.id, {
        name: `${row.name} copy`,
        code: `${row.code}-copy`,
      })
      setSuccess('Đã sao chép Shared Content')
      await loadRows()
    } catch (requestError) {
      setError(getApiMessage(requestError, 'Không sao chép được Shared Content'))
    }
  }

  const currentUsage = useMemo(() => {
    if (!editingId) return null
    const row = rows.find((item) => Number(item.id) === Number(editingId))
    return row?.usage || null
  }, [editingId, rows])

  function applyMenuJson() {
    try {
      const parsed = JSON.parse(menuJsonDraft)
      const items = normalizeMenuItemsInput(parsed)
      setForm((current) => ({ ...current, content: { ...(current.content || {}), items } }))
      setError('')
    } catch (requestError) {
      setError('Menu JSON không hợp lệ')
    }
  }

  function setSliderItem(index, patch) {
    setForm((current) => {
      const items = Array.isArray(current.content?.items) ? [...current.content.items] : []
      const base = items[index] && typeof items[index] === 'object'
        ? items[index]
        : { media: null, imageUrl: '', title: '', alt: '', caption: '', link: '', openInNewTab: false }
      items[index] = { ...base, ...patch }
      return { ...current, content: { ...(current.content || {}), items } }
    })
  }

  function addSliderItem() {
    setForm((current) => {
      const items = Array.isArray(current.content?.items) ? [...current.content.items] : []
      items.push({ media: null, imageUrl: '', title: '', alt: '', caption: '', link: '', openInNewTab: false })
      return { ...current, content: { ...(current.content || {}), items } }
    })
  }

  function removeSliderItem(index) {
    setForm((current) => {
      const items = Array.isArray(current.content?.items) ? [...current.content.items] : []
      items.splice(index, 1)
      return { ...current, content: { ...(current.content || {}), items } }
    })
  }

  function openFilePicker(mode, index = -1) {
    setFilePickerTarget({ mode, index })
    setShowFilePicker(true)
  }

  function handleSelectFile(file) {
    const media = normalizeMediaReferenceInput({
      fileAssetId: file?.id,
      provider: file?.provider,
      mimeType: file?.mimeType,
      originalName: file?.originalName || file?.fileName,
      isPublic: file?.isPublic === true,
      url: file?.url || file?.resolvedUrl || '',
    })
    if (!media) return
    setShowFilePicker(false)

    if (filePickerTarget.mode === 'image') {
      setForm((current) => ({
        ...current,
        content: {
          ...(current.content || {}),
          media,
          url: getLegacyMediaUrl(media),
          alt: String(current.content?.alt || file?.originalName || file?.fileName || ''),
        },
      }))
      return
    }

    if (filePickerTarget.mode === 'slider-item' && filePickerTarget.index >= 0) {
      setSliderItem(filePickerTarget.index, { media, imageUrl: getLegacyMediaUrl(media), alt: String(file?.originalName || file?.fileName || '') })
    }
  }

  return (
    <>
      <CRow className='g-4'>
        <CCol xs={12}>
          {error ? <CAlert color='danger' dismissible onClose={() => setError('')}>{error}</CAlert> : null}
          {success ? <CAlert color='success' dismissible onClose={() => setSuccess('')}>{success}</CAlert> : null}
          <CCard className='ai-card'>
            <CCardHeader className='d-flex justify-content-between align-items-center flex-wrap gap-2'>
              <strong>Nội dung dùng chung</strong>
              <div className='d-flex gap-2 flex-wrap'>
                {SHARED_TYPES.map((type) => (
                  <CButton key={type.value} color='secondary' variant='outline' onClick={() => openCreate(type.value)}>
                    + {type.label}
                  </CButton>
                ))}
              </div>
            </CCardHeader>
            <CCardBody>
              <CRow className='g-2 mb-3'>
                <CCol md={5}>
                  <CFormLabel>Tìm theo tên hoặc code</CFormLabel>
                  <CFormInput
                    value={qDraft}
                    onChange={(event) => setQDraft(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') setQ(String(qDraft || '').trim())
                    }}
                    placeholder='header-main, menu-top...'
                  />
                </CCol>
                <CCol md={3}>
                  <CFormLabel>Loại nội dung</CFormLabel>
                  <CFormSelect value={typeFilter} onChange={(event) => setTypeFilter(event.target.value)}>
                    <option value=''>Tất cả</option>
                    {SHARED_TYPES.map((type) => <option key={type.value} value={type.value}>{type.label}</option>)}
                  </CFormSelect>
                </CCol>
                <CCol md={4} className='d-flex align-items-end gap-2'>
                  <CButton color='primary' onClick={() => setQ(String(qDraft || '').trim())}>Tìm kiếm</CButton>
                  <CButton color='secondary' variant='outline' onClick={() => { setQDraft(''); setQ(''); setTypeFilter('') }}>Làm mới</CButton>
                </CCol>
              </CRow>

              {loading ? (
                <div className='d-flex gap-2 align-items-center py-4'>
                  <CSpinner size='sm' />
                  <span>Đang tải Shared Content...</span>
                </div>
              ) : (
                <CTable hover responsive align='middle'>
                  <CTableHead>
                    <CTableRow>
                      <CTableHeaderCell>Tên</CTableHeaderCell>
                      <CTableHeaderCell>Code</CTableHeaderCell>
                      <CTableHeaderCell>Loại</CTableHeaderCell>
                      <CTableHeaderCell>Trạng thái</CTableHeaderCell>
                      <CTableHeaderCell className='text-end'>Số Page</CTableHeaderCell>
                      <CTableHeaderCell className='text-end'>Số Instance</CTableHeaderCell>
                      <CTableHeaderCell>Cập nhật</CTableHeaderCell>
                      <CTableHeaderCell>Hành động</CTableHeaderCell>
                    </CTableRow>
                  </CTableHead>
                  <CTableBody>
                    {rows.length === 0 ? (
                      <CTableRow>
                        <CTableDataCell colSpan={8} className='text-center text-body-secondary'>Chưa có Shared Content.</CTableDataCell>
                      </CTableRow>
                    ) : rows.map((row) => (
                      <CTableRow key={row.id}>
                        <CTableDataCell className='fw-semibold'>{row.name}</CTableDataCell>
                        <CTableDataCell><code>{row.code}</code></CTableDataCell>
                        <CTableDataCell>{row.type}</CTableDataCell>
                        <CTableDataCell>
                          <CBadge color={row.status === 'published' ? 'success' : 'secondary'}>{row.status}</CBadge>
                        </CTableDataCell>
                        <CTableDataCell className='text-end'>{Number(row?.usage?.pageCount || 0)}</CTableDataCell>
                        <CTableDataCell className='text-end'>{Number(row?.usage?.instanceCount || 0)}</CTableDataCell>
                        <CTableDataCell>{row.updatedAt ? new Date(row.updatedAt).toLocaleString() : '-'}</CTableDataCell>
                        <CTableDataCell>
                          <div className='d-flex gap-1 flex-wrap'>
                            <CButton size='sm' color='info' variant='outline' onClick={() => openEdit(row)}>Sửa</CButton>
                            <CButton size='sm' color='secondary' variant='outline' onClick={() => openPreview(row)}>Preview</CButton>
                            <CButton size='sm' color='secondary' variant='outline' onClick={() => openUsage(row)}>Trang dùng</CButton>
                            <CButton size='sm' color='primary' variant='outline' onClick={() => togglePublish(row)}>{row.status === 'published' ? 'Draft' : 'Publish'}</CButton>
                            <CButton size='sm' color='secondary' variant='outline' onClick={() => copyRow(row)}>Copy</CButton>
                            <CButton size='sm' color='danger' variant='outline' onClick={() => removeRow(row)}>Xóa</CButton>
                          </div>
                        </CTableDataCell>
                      </CTableRow>
                    ))}
                  </CTableBody>
                </CTable>
              )}
            </CCardBody>
          </CCard>
        </CCol>
      </CRow>

      <CModal visible={showModal} backdrop='static' size='xl' onClose={() => (saving ? null : setShowModal(false))} scrollable>
        <CModalHeader><CModalTitle>{editingId ? 'Cập nhật Shared Content' : 'Tạo Shared Content'}</CModalTitle></CModalHeader>
        <CModalBody>
          {currentUsage?.instanceCount > 0 ? (
            <CAlert color='warning'>
              Nội dung này đang được dùng bởi <strong>{currentUsage.pageCount}</strong> page và <strong>{currentUsage.instanceCount}</strong> module instance.
              Khi publish, các Page tham chiếu sẽ cập nhật ngay.
            </CAlert>
          ) : null}
          <CRow className='g-3'>
            <CCol md={3}>
              <CFormLabel>Loại nội dung</CFormLabel>
              <CFormSelect
                value={form.type}
                disabled={Boolean(editingId)}
                onChange={(event) => setForm((current) => {
                  const nextType = event.target.value
                const next = { ...createEmptyForm(nextType), name: current.name, code: current.code }
                setMenuJsonDraft(JSON.stringify(Array.isArray(next.content?.items) ? next.content.items : [], null, 2))
                return next
                })}
              >
                {SHARED_TYPES.map((type) => <option key={type.value} value={type.value}>{type.label}</option>)}
              </CFormSelect>
            </CCol>
            <CCol md={5}>
              <CFormLabel>Tên</CFormLabel>
              <CFormInput value={form.name} onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))} />
            </CCol>
            <CCol md={4}>
              <CFormLabel>Code</CFormLabel>
              <CFormInput value={form.code} onChange={(event) => setForm((current) => ({ ...current, code: event.target.value }))} />
            </CCol>
            <CCol md={3}>
              <CFormLabel>Trạng thái</CFormLabel>
              <CFormSelect value={form.status} onChange={(event) => setForm((current) => ({ ...current, status: event.target.value }))}>
                <option value='draft'>Draft</option>
                <option value='published'>Published</option>
              </CFormSelect>
            </CCol>

            {form.type === 'html' ? (
              <>
                <CCol xs={12}>
                  <CFormLabel>HTML</CFormLabel>
                  <CFormTextarea rows={10} value={form.html} onChange={(event) => setForm((current) => ({ ...current, html: event.target.value }))} />
                </CCol>
                <CCol xs={12}>
                  <CFormLabel>Preview</CFormLabel>
                  <div className='border rounded p-3' style={{ maxHeight: 280, overflow: 'auto' }} dangerouslySetInnerHTML={{ __html: String(form.html || '') }} />
                </CCol>
              </>
            ) : null}

            {form.type === 'menu' ? (
              <CCol xs={12}>
                <div className='d-flex justify-content-between align-items-center mb-2'>
                  <CFormLabel className='mb-0'>Menu JSON (hỗ trợ children đa cấp)</CFormLabel>
                  <CButton size='sm' color='primary' variant='outline' onClick={applyMenuJson}>Áp dụng JSON</CButton>
                </div>
                <CFormTextarea
                  rows={12}
                  value={menuJsonDraft}
                  onChange={(event) => setMenuJsonDraft(event.target.value)}
                />
              </CCol>
            ) : null}

            {form.type === 'image-slider' ? (
              <CCol xs={12}>
                <div className='d-flex justify-content-between align-items-center mb-2'>
                  <CFormLabel className='mb-0'>Danh sách ảnh slider</CFormLabel>
                  <CButton size='sm' color='success' onClick={addSliderItem}>+ Ảnh</CButton>
                </div>
                {(Array.isArray(form.content?.items) ? form.content.items : []).map((item, index) => (
                  <div key={`slide-${index}`} className='border rounded p-2 mb-2'>
                    <CRow className='g-2'>
                      <CCol md={6}>
                        <CFormInput
                          label='Image URL (external)'
                          value={item.imageUrl || item.url || ''}
                          onChange={(event) => setSliderItem(index, { imageUrl: event.target.value, media: normalizeMediaReferenceInput(event.target.value) })}
                        />
                      </CCol>
                      <CCol md={2} className='d-flex align-items-end'>
                        <CButton size='sm' color='secondary' variant='outline' onClick={() => openFilePicker('slider-item', index)}>
                          Chọn file
                        </CButton>
                      </CCol>
                      <CCol md={4}>
                        <CFormInput
                          label='Tiêu đề'
                          value={item.title || ''}
                          onChange={(event) => setSliderItem(index, { title: event.target.value })}
                        />
                      </CCol>
                      <CCol md={3}>
                        <CFormInput
                          label='Alt text'
                          value={item.alt || ''}
                          onChange={(event) => setSliderItem(index, { alt: event.target.value })}
                        />
                      </CCol>
                      <CCol md={3}>
                        <CFormInput
                          label='Caption'
                          value={item.caption || ''}
                          onChange={(event) => setSliderItem(index, { caption: event.target.value })}
                        />
                      </CCol>
                      <CCol md={6}>
                        <CFormInput
                          label='Link'
                          value={item.link || ''}
                          onChange={(event) => setSliderItem(index, { link: event.target.value })}
                        />
                      </CCol>
                      <CCol md={4} className='d-flex align-items-end'>
                        <CFormCheck
                          label='Mở link tab mới'
                          checked={item.openInNewTab === true}
                          onChange={(event) => setSliderItem(index, { openInNewTab: event.target.checked })}
                        />
                      </CCol>
                      <CCol md={2} className='d-flex align-items-end'>
                        <CButton size='sm' color='danger' variant='outline' onClick={() => removeSliderItem(index)}>Xóa</CButton>
                      </CCol>
                      {item?.media?.kind === 'file-asset' && item?.media?.isPublic === false ? (
                        <CCol xs={12}>
                          <CAlert color='warning' className='mb-0 py-2'>
                            Ảnh này đang là private trong Tenant Storage. Public Page có thể không hiển thị khi chưa đăng nhập.
                          </CAlert>
                        </CCol>
                      ) : null}
                      <CCol xs={12}>
                        <div className='border rounded p-2 bg-light'>
                          <img
                            src={resolveMediaReferenceUrl(item?.media || item?.imageUrl || '')}
                            alt={item?.alt || item?.title || `slide-${index + 1}`}
                            style={{ width: 220, maxWidth: '100%', aspectRatio: '16 / 9', objectFit: 'cover', borderRadius: 6 }}
                          />
                        </div>
                      </CCol>
                    </CRow>
                  </div>
                ))}
              </CCol>
            ) : null}

            {form.type === 'image' ? (
              <>
                <CCol md={8}><CFormInput label='Image URL (external)' value={form.content?.url || ''} onChange={(event) => setForm((current) => ({ ...current, content: { ...(current.content || {}), url: event.target.value, media: normalizeMediaReferenceInput(event.target.value) } }))} /></CCol>
                <CCol md={4} className='d-flex align-items-end'>
                  <CButton size='sm' color='secondary' variant='outline' onClick={() => openFilePicker('image')}>Chọn từ Tenant Storage</CButton>
                </CCol>
                {form.content?.media?.kind === 'file-asset' && form.content?.media?.isPublic === false ? (
                  <CCol xs={12}>
                    <CAlert color='warning' className='py-2 mb-0'>
                      Ảnh đang là private trong Tenant Storage. Public Page có thể không hiển thị với người chưa đăng nhập.
                    </CAlert>
                  </CCol>
                ) : null}
                <CCol md={4}><CFormInput label='Tiêu đề' value={form.content?.title || ''} onChange={(event) => setForm((current) => ({ ...current, content: { ...(current.content || {}), title: event.target.value } }))} /></CCol>
                <CCol md={4}><CFormInput label='Alt' value={form.content?.alt || ''} onChange={(event) => setForm((current) => ({ ...current, content: { ...(current.content || {}), alt: event.target.value } }))} /></CCol>
                <CCol md={4}><CFormInput label='Caption' value={form.content?.caption || ''} onChange={(event) => setForm((current) => ({ ...current, content: { ...(current.content || {}), caption: event.target.value } }))} /></CCol>
                <CCol md={4}><CFormInput label='Link' value={form.content?.link || ''} onChange={(event) => setForm((current) => ({ ...current, content: { ...(current.content || {}), link: event.target.value } }))} /></CCol>
                <CCol md={4} className='d-flex align-items-end'>
                  <CFormCheck label='Mở link tab mới' checked={form.content?.openInNewTab === true} onChange={(event) => setForm((current) => ({ ...current, content: { ...(current.content || {}), openInNewTab: event.target.checked } }))} />
                </CCol>
                <CCol xs={12}>
                  <div className='border rounded p-2 bg-light'>
                    <PageBuilderImageModuleRenderer content={form.content || {}} config={{ width: '100%', maxWidth: '420px', objectFit: 'contain', align: 'left', showCaption: true }} />
                  </div>
                </CCol>
              </>
            ) : null}
          </CRow>
        </CModalBody>
        <CModalFooter>
          <CButton color='secondary' variant='outline' onClick={() => setShowModal(false)} disabled={saving}>Đóng</CButton>
          <CButton color='primary' onClick={saveShared} disabled={saving}>{saving ? 'Đang lưu...' : 'Lưu'}</CButton>
        </CModalFooter>
      </CModal>

      <CModal visible={showPreview} size='lg' onClose={() => setShowPreview(false)} scrollable>
        <CModalHeader><CModalTitle>Preview Shared Content</CModalTitle></CModalHeader>
        <CModalBody>
          <SharedContentPreview row={previewRow} />
        </CModalBody>
      </CModal>

      <CModal visible={showUsageModal} size='lg' onClose={() => setShowUsageModal(false)}>
        <CModalHeader><CModalTitle>Page đang sử dụng: {usageRow?.name || ''}</CModalTitle></CModalHeader>
        <CModalBody>
          {usageLoading ? (
            <div className='d-flex align-items-center gap-2 py-3'>
              <CSpinner size='sm' />
              <span>Đang tải tham chiếu...</span>
            </div>
          ) : (
            <CTable hover responsive>
              <CTableHead>
                <CTableRow>
                  <CTableHeaderCell>Page</CTableHeaderCell>
                  <CTableHeaderCell>Slug</CTableHeaderCell>
                  <CTableHeaderCell>Status</CTableHeaderCell>
                  <CTableHeaderCell>Template</CTableHeaderCell>
                  <CTableHeaderCell className='text-end'>Instance</CTableHeaderCell>
                </CTableRow>
              </CTableHead>
              <CTableBody>
                {usagePages.length === 0 ? (
                  <CTableRow><CTableDataCell colSpan={5} className='text-center text-body-secondary'>Chưa có Page tham chiếu.</CTableDataCell></CTableRow>
                ) : usagePages.map((page) => (
                  <CTableRow key={`${page.documentId || page.id}`}>
                    <CTableDataCell>{page.title}</CTableDataCell>
                    <CTableDataCell><code>{page.slug}</code></CTableDataCell>
                    <CTableDataCell>{page.status}</CTableDataCell>
                    <CTableDataCell>{page.isTemplate ? 'Yes' : 'No'}</CTableDataCell>
                    <CTableDataCell className='text-end'>{page.instanceCount || 0}</CTableDataCell>
                  </CTableRow>
                ))}
              </CTableBody>
            </CTable>
          )}
        </CModalBody>
      </CModal>

      <FileAssetPickerModal
        visible={showFilePicker}
        onClose={() => setShowFilePicker(false)}
        onSelect={handleSelectFile}
        title='Chọn file từ Tenant Storage'
        acceptedKind='image'
        moduleKey='page-builder-shared-content'
        uploadModuleKey='page-builder-shared-content'
        featureKey='shared-content.manage'
        entityType='shared-content'
      />
    </>
  )
}
