import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  CAlert,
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
import SimpleHtmlEditor from '../../admission-management/components/SimpleHtmlEditor'
import FileAssetPickerModal from '../../learning-management/components/FileAssetPickerModal'
import {
  createResource,
  createResourceCategory,
  deleteResource,
  deleteResourceCategory,
  draftResource,
  executeResourceImport,
  getApiMessage,
  getResourceCategories,
  getResourceCategoryTree,
  getResources,
  previewResourceList,
  previewResourceUrl,
  publishResource,
  reorderResourceCategories,
  updateResource,
  updateResourceCategory,
} from '../services/resourceService'
import { uploadTenantStorageFile } from '../services/tenantStorageService'

const EMPTY_RESOURCE = {
  title: '',
  code: '',
  slug: '',
  description: '',
  categoryId: '',
  documentNumber: '',
  issuingAuthority: '',
  issuedDate: '',
  publicAt: '',
  sourceUrl: '',
  externalUrl: '',
  sortOrder: 0,
  status: 'draft',
  files: [],
}

function slugify(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, (char) => (char === 'Đ' ? 'D' : 'd'))
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

function flattenCategories(nodes, output = []) {
  for (const node of nodes || []) {
    output.push(node)
    flattenCategories(node.children || [], output)
  }
  return output
}

function toLocalDateTime(value) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const offset = date.getTimezoneOffset() * 60000
  return new Date(date.getTime() - offset).toISOString().slice(0, 16)
}

function fromLocalDateTime(value) {
  if (!value) return null
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

function formatDate(value) {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleDateString('vi-VN')
}

function fileLabel(file) {
  return file?.originalName || file?.fileName || file?.name || `File #${file?.id || ''}`
}

function categoryPathLabel(node, byId) {
  const names = []
  let current = node
  const visited = new Set()
  while (current && !visited.has(String(current.id))) {
    visited.add(String(current.id))
    names.unshift(current.name)
    current = byId.get(String(current.parent?.id || current.parentId || ''))
  }
  return names.join(' / ')
}

export default function ResourceManagementPage() {
  const [loading, setLoading] = useState(false)
  const [categoryTree, setCategoryTree] = useState([])
  const [categoryRows, setCategoryRows] = useState([])
  const [selectedCategoryId, setSelectedCategoryId] = useState('')
  const [expanded, setExpanded] = useState(() => new Set())
  const [includeDescendants, setIncludeDescendants] = useState(false)
  const [resources, setResources] = useState([])
  const [meta, setMeta] = useState(null)
  const [page, setPage] = useState(1)
  const [pageSize] = useState(20)
  const [q, setQ] = useState('')
  const [qDraft, setQDraft] = useState('')
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  const [showResourceModal, setShowResourceModal] = useState(false)
  const [editingResourceId, setEditingResourceId] = useState(null)
  const [resourceLoading, setResourceLoading] = useState(false)
  const [resourceForm, setResourceForm] = useState({ ...EMPTY_RESOURCE })
  const [pendingFiles, setPendingFiles] = useState([])
  const [showFilePicker, setShowFilePicker] = useState(false)

  const [showCategoryModal, setShowCategoryModal] = useState(false)
  const [editingCategoryId, setEditingCategoryId] = useState(null)
  const [categoryLoading, setCategoryLoading] = useState(false)
  const [categoryForm, setCategoryForm] = useState({
    name: '',
    code: '',
    slug: '',
    description: '',
    parentId: '',
    sortOrder: 0,
    isActive: true,
  })

  const [showUrlModal, setShowUrlModal] = useState(false)
  const [importUrl, setImportUrl] = useState('')
  const [pendingImportUrl, setPendingImportUrl] = useState('')
  const [importCategoryId, setImportCategoryId] = useState('')
  const [importLoading, setImportLoading] = useState(false)
  const [urlPreview, setUrlPreview] = useState(null)

  const [showListModal, setShowListModal] = useState(false)
  const [listUrl, setListUrl] = useState('')
  const [listCandidates, setListCandidates] = useState([])
  const [listReport, setListReport] = useState(null)

  const categories = useMemo(() => flattenCategories(categoryTree), [categoryTree])
  const categoryById = useMemo(() => new Map(categories.map((item) => [String(item.id), item])), [categories])

  const loadCategories = useCallback(async () => {
    const [treeResult, flatResult] = await Promise.all([
      getResourceCategoryTree(),
      getResourceCategories({ includeInactive: true }),
    ])
    setCategoryTree(Array.isArray(treeResult?.data) ? treeResult.data : [])
    setCategoryRows(Array.isArray(flatResult?.data) ? flatResult.data : [])
  }, [])

  const loadResources = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const result = await getResources({
        page,
        pageSize,
        q,
        categoryId: selectedCategoryId,
        includeDescendants,
        status,
      })
      setResources(result?.data || [])
      setMeta(result?.meta || null)
    } catch (requestError) {
      setResources([])
      setMeta(null)
      setError(getApiMessage(requestError, 'Không tải được danh sách tài nguyên'))
    } finally {
      setLoading(false)
    }
  }, [includeDescendants, page, pageSize, q, selectedCategoryId, status])

  useEffect(() => {
    loadCategories().catch((requestError) => setError(getApiMessage(requestError, 'Không tải được danh mục tài nguyên')))
  }, [loadCategories])

  useEffect(() => {
    loadResources()
  }, [loadResources])

  function setSelectedCategory(id) {
    setSelectedCategoryId(String(id || ''))
    setPage(1)
  }

  function toggleExpanded(id) {
    setExpanded((current) => {
      const next = new Set(current)
      if (next.has(String(id))) next.delete(String(id))
      else next.add(String(id))
      return next
    })
  }

  function renderCategoryNode(node, depth = 0) {
    const id = String(node.id)
    const hasChildren = Array.isArray(node.children) && node.children.length > 0
    const isExpanded = expanded.has(id)
    return (
      <div key={id}>
        <div
          className={`d-flex align-items-center rounded px-2 py-2 mb-1 ${selectedCategoryId === id ? 'bg-primary-subtle' : ''}`}
          style={{ paddingLeft: 8 + depth * 18 }}
        >
          <CButton
            type='button'
            size='sm'
            color='light'
            className='px-1 me-1'
            disabled={!hasChildren}
            onClick={() => toggleExpanded(id)}
          >
            {hasChildren ? (isExpanded ? '▾' : '▸') : '·'}
          </CButton>
          <button
            type='button'
            className='btn btn-link text-start text-decoration-none flex-grow-1 px-1 py-0'
            onClick={() => setSelectedCategory(id)}
          >
            <span className={!node.isActive ? 'text-body-secondary' : ''}>{node.name}</span>
          </button>
          <CButton
            type='button'
            size='sm'
            color='success'
            variant='ghost'
            title='Thêm danh mục con'
            onClick={() => openCategoryModal(null, id)}
          >
            +
          </CButton>
          <CButton
            type='button'
            size='sm'
            color='info'
            variant='ghost'
            title='Sửa danh mục'
            onClick={() => openCategoryModal(node)}
          >
            ✎
          </CButton>
          <CButton
            type='button'
            size='sm'
            color='danger'
            variant='ghost'
            title='Xóa danh mục'
            onClick={() => handleDeleteCategory(node)}
          >
            ×
          </CButton>
        </div>
        {hasChildren && isExpanded ? node.children.map((child) => renderCategoryNode(child, depth + 1)) : null}
      </div>
    )
  }

  function openCategoryModal(category = null, parentId = '') {
    setEditingCategoryId(category?.id || null)
    setCategoryForm({
      name: category?.name || '',
      code: category?.code || '',
      slug: category?.slug || '',
      description: category?.description || '',
      parentId: category?.parent?.id ? String(category.parent.id) : String(parentId || ''),
      sortOrder: Number(category?.sortOrder || 0),
      isActive: category?.isActive !== false,
    })
    setShowCategoryModal(true)
  }

  function closeCategoryModal() {
    if (categoryLoading) return
    setShowCategoryModal(false)
    setEditingCategoryId(null)
  }

  async function saveCategory() {
    const name = String(categoryForm.name || '').trim()
    if (!name) {
      setError('Tên danh mục không được trống')
      return
    }
    setCategoryLoading(true)
    setError('')
    try {
      const payload = {
        ...categoryForm,
        name,
        slug: categoryForm.slug || slugify(name),
        parent: categoryForm.parentId || null,
        sortOrder: Number(categoryForm.sortOrder || 0),
      }
      delete payload.parentId
      const saved = editingCategoryId
        ? await updateResourceCategory(editingCategoryId, payload)
        : await createResourceCategory(payload)
      await loadCategories()
      if (saved?.id) {
        setSelectedCategory(saved.id)
        setResourceForm((current) => ({ ...current, categoryId: String(saved.id) }))
        setImportCategoryId(String(saved.id))
      }
      setSuccess(editingCategoryId ? 'Đã cập nhật danh mục' : 'Đã tạo danh mục và tự động chọn')
      closeCategoryModal()
    } catch (requestError) {
      setError(getApiMessage(requestError, 'Không thể lưu danh mục'))
    } finally {
      setCategoryLoading(false)
    }
  }

  async function handleDeleteCategory(category) {
    if (!window.confirm(`Xóa danh mục "${category.name}"? Resource và danh mục con sẽ không bị tự động xóa.`)) return
    setError('')
    try {
      await deleteResourceCategory(category.id)
      if (String(category.id) === selectedCategoryId) setSelectedCategory('')
      await loadCategories()
      await loadResources()
    } catch (requestError) {
      setError(getApiMessage(requestError, 'Không thể xóa danh mục. Hãy kiểm tra Resource và danh mục con đang sử dụng.'))
    }
  }

  async function moveCategory(category, direction) {
    const siblings = categories.filter((item) => (
      String(item.parent?.id || '') === String(category.parent?.id || '')
    )).sort((a, b) => Number(a.sortOrder || 0) - Number(b.sortOrder || 0))
    const index = siblings.findIndex((item) => String(item.id) === String(category.id))
    const target = index + direction
    if (target < 0 || target >= siblings.length) return
    const reordered = [...siblings]
    const [item] = reordered.splice(index, 1)
    reordered.splice(target, 0, item)
    try {
      await reorderResourceCategories(reordered.map((entry, sortOrder) => ({ id: entry.id, sortOrder })))
      await loadCategories()
    } catch (requestError) {
      setError(getApiMessage(requestError, 'Không thể sắp xếp danh mục'))
    }
  }

  function openResourceModal(resource = null) {
    setPendingImportUrl('')
    setEditingResourceId(resource?.id || null)
    setPendingFiles([])
    setResourceForm({
      ...EMPTY_RESOURCE,
      title: resource?.title || '',
      code: resource?.code || '',
      slug: resource?.slug || '',
      description: resource?.description || '',
      categoryId: String(resource?.category?.id || selectedCategoryId || ''),
      documentNumber: resource?.documentNumber || '',
      issuingAuthority: resource?.issuingAuthority || '',
      issuedDate: resource?.issuedDate ? String(resource.issuedDate).slice(0, 10) : '',
      publicAt: toLocalDateTime(resource?.publicAt),
      sourceUrl: resource?.sourceUrl || '',
      externalUrl: resource?.externalUrl || '',
      sortOrder: Number(resource?.sortOrder || 0),
      status: resource?.publishedAt ? 'published' : 'draft',
      files: Array.isArray(resource?.files) ? resource.files : [],
    })
    setShowResourceModal(true)
  }

  function closeResourceModal() {
    if (resourceLoading) return
    setShowResourceModal(false)
    setEditingResourceId(null)
    setPendingFiles([])
    setPendingImportUrl('')
  }

  async function saveResource() {
    const title = String(resourceForm.title || '').trim()
    if (!title) {
      setError('Tiêu đề tài nguyên không được trống')
      return
    }
    if (!resourceForm.categoryId) {
      setError('Vui lòng chọn danh mục')
      return
    }
    setResourceLoading(true)
    setError('')
    try {
      const uploaded = []
      for (const file of pendingFiles) {
        const asset = await uploadTenantStorageFile({
          file,
          moduleKey: 'resource',
          featureKey: 'resource.manage',
          entityType: 'resource',
          isPublic: resourceForm.status === 'published',
        })
        uploaded.push(asset)
      }
      const files = [...resourceForm.files, ...uploaded].filter(Boolean)
      const payload = {
        title,
        code: resourceForm.code || null,
        slug: resourceForm.slug || slugify(title),
        description: resourceForm.description || null,
        category: resourceForm.categoryId,
        files: files.map((file) => file.id).filter(Boolean),
        documentNumber: resourceForm.documentNumber || null,
        issuingAuthority: resourceForm.issuingAuthority || null,
        issuedDate: resourceForm.issuedDate || null,
        publicAt: fromLocalDateTime(resourceForm.publicAt),
        sourceUrl: resourceForm.sourceUrl || null,
        externalUrl: resourceForm.externalUrl || null,
        sortOrder: Number(resourceForm.sortOrder || 0),
      }
      if (pendingImportUrl) {
        await executeResourceImport({
          categoryId: resourceForm.categoryId,
          publish: resourceForm.status === 'published',
          items: [{
            url: pendingImportUrl,
            title: payload.title,
            description: payload.description,
            documentNumber: payload.documentNumber,
            issuingAuthority: payload.issuingAuthority,
            issuedDate: payload.issuedDate,
            sourceUrl: payload.sourceUrl,
            externalUrl: payload.externalUrl,
            sortOrder: payload.sortOrder,
          }],
        })
        closeResourceModal()
        setSuccess('Đã import tài nguyên từ URL')
        await loadResources()
        return
      }
      if (editingResourceId) {
        await updateResource(editingResourceId, payload, resourceForm.status)
      } else {
        await createResource(payload, resourceForm.status)
      }
      closeResourceModal()
      setSuccess(editingResourceId ? 'Đã cập nhật tài nguyên' : 'Đã tạo tài nguyên')
      await loadResources()
    } catch (requestError) {
      setError(getApiMessage(requestError, 'Không thể lưu tài nguyên'))
    } finally {
      setResourceLoading(false)
    }
  }

  async function handleDeleteResource(resource) {
    if (!window.confirm(`Xóa tài nguyên "${resource.title}"? FileAsset dùng chung sẽ không bị xóa.`)) return
    try {
      await deleteResource(resource.id)
      await loadResources()
    } catch (requestError) {
      setError(getApiMessage(requestError, 'Không thể xóa tài nguyên'))
    }
  }

  async function togglePublish(resource) {
    try {
      if (resource.publishedAt) await draftResource(resource.documentId || resource.id)
      else await publishResource(resource.documentId || resource.id)
      await loadResources()
    } catch (requestError) {
      setError(getApiMessage(requestError, 'Không thể đổi trạng thái tài nguyên'))
    }
  }

  function moveResourceFile(index, direction) {
    const next = [...resourceForm.files]
    const target = index + direction
    if (target < 0 || target >= next.length) return
    const [item] = next.splice(index, 1)
    next.splice(target, 0, item)
    setResourceForm((current) => ({ ...current, files: next }))
  }

  function openUrlImport() {
    setImportUrl('')
    setUrlPreview(null)
    setImportCategoryId(selectedCategoryId || '')
    setShowUrlModal(true)
  }

  async function handlePreviewUrl() {
    if (!importUrl.trim()) return
    setImportLoading(true)
    setError('')
    try {
      const preview = await previewResourceUrl(importUrl.trim(), importCategoryId)
      setUrlPreview(preview)
    } catch (requestError) {
      setError(getApiMessage(requestError, 'Không thể phân tích URL'))
    } finally {
      setImportLoading(false)
    }
  }

  function openUrlAsResource() {
    if (!urlPreview) return
    setResourceForm({
      ...EMPTY_RESOURCE,
      title: urlPreview.title || '',
      slug: slugify(urlPreview.title || ''),
      description: urlPreview.description || '',
      categoryId: importCategoryId || selectedCategoryId || '',
      sourceUrl: urlPreview.sourceUrl || importUrl,
      externalUrl: urlPreview.externalUrl || '',
      files: Array.isArray(urlPreview.files) ? urlPreview.files : [],
    })
    setPendingImportUrl(urlPreview.sourceUrl || urlPreview.url || importUrl)
    setEditingResourceId(null)
    setShowUrlModal(false)
    setShowResourceModal(true)
  }

  function openListImport() {
    setListUrl('')
    setListCandidates([])
    setListReport(null)
    setImportCategoryId(selectedCategoryId || '')
    setShowListModal(true)
  }

  async function handlePreviewList() {
    if (!listUrl.trim()) return
    setImportLoading(true)
    setError('')
    try {
      const result = await previewResourceList(listUrl.trim(), importCategoryId)
      const candidates = Array.isArray(result?.items) ? result.items : Array.isArray(result) ? result : []
      setListCandidates(candidates.map((item) => ({ ...item, selected: item.exists !== true, title: item.title || '' })))
    } catch (requestError) {
      setError(getApiMessage(requestError, 'Không thể phân tích danh sách nguồn'))
    } finally {
      setImportLoading(false)
    }
  }

  async function handleExecuteList() {
    if (!importCategoryId) {
      setError('Vui lòng chọn danh mục đích')
      return
    }
    const items = listCandidates
      .filter((item) => item.selected)
      .map(({ selected: _selected, ...item }) => item)
    if (!items.length) return
    setImportLoading(true)
    try {
      const result = await executeResourceImport({
        sourceUrl: listUrl,
        categoryId: importCategoryId,
        items,
      })
      setListReport(result)
      await loadResources()
    } catch (requestError) {
      setError(getApiMessage(requestError, 'Import danh sách thất bại'))
    } finally {
      setImportLoading(false)
    }
  }

  const selectedCategory = categoryById.get(String(selectedCategoryId))
  const categoryOptions = categoryRows.length ? categoryRows : categories

  return (
    <CRow className='g-4'>
      <CCol xs={12}>
        {error ? <CAlert color='danger' dismissible onClose={() => setError('')}>{error}</CAlert> : null}
        {success ? <CAlert color='success' dismissible onClose={() => setSuccess('')}>{success}</CAlert> : null}
      </CCol>

      <CCol md={4} lg={3}>
        <CCard className='ai-card h-100'>
          <CCardHeader className='d-flex align-items-center justify-content-between'>
            <strong>Danh mục</strong>
            <CButton size='sm' color='success' onClick={() => openCategoryModal(null, '')}>+ Gốc</CButton>
          </CCardHeader>
          <CCardBody className='p-2'>
            <button
              type='button'
              className={`btn w-100 text-start mb-2 ${!selectedCategoryId ? 'btn-primary' : 'btn-outline-secondary'}`}
              onClick={() => setSelectedCategory('')}
            >
              Tất cả tài nguyên
            </button>
            {categoryTree.map((node) => renderCategoryNode(node))}
            <hr />
            <CFormCheck
              id='include-descendants'
              label='Bao gồm danh mục con'
              checked={includeDescendants}
              onChange={(event) => setIncludeDescendants(event.target.checked)}
            />
            {selectedCategory ? (
              <div className='d-grid gap-2 mt-3'>
                <CButton size='sm' color='secondary' variant='outline' onClick={() => moveCategory(selectedCategory, -1)}>Lên</CButton>
                <CButton size='sm' color='secondary' variant='outline' onClick={() => moveCategory(selectedCategory, 1)}>Xuống</CButton>
              </div>
            ) : null}
          </CCardBody>
        </CCard>
      </CCol>

      <CCol md={8} lg={9}>
        <CCard className='ai-card mb-4'>
          <CCardHeader>
            <strong>{selectedCategory ? categoryPathLabel(selectedCategory, categoryById) : 'Tất cả tài nguyên'}</strong>
          </CCardHeader>
          <CCardBody>
            <CRow className='g-3 align-items-end'>
              <CCol md={5}>
                <CFormInput
                  label='Tìm kiếm'
                  value={qDraft}
                  onChange={(event) => setQDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      setPage(1)
                      setQ(qDraft.trim())
                    }
                  }}
                />
              </CCol>
              <CCol md={3}>
                <CFormLabel>Trạng thái</CFormLabel>
                <CFormSelect value={status} onChange={(event) => { setPage(1); setStatus(event.target.value) }}>
                  <option value=''>Tất cả</option>
                  <option value='draft'>Draft</option>
                  <option value='published'>Published</option>
                </CFormSelect>
              </CCol>
              <CCol md={4} className='d-flex gap-2 justify-content-end'>
                <CButton color='secondary' variant='outline' onClick={() => { setPage(1); setQ(qDraft.trim()) }}>Tìm</CButton>
                <CButton color='info' onClick={openUrlImport}>Nhập URL</CButton>
                <CButton color='warning' onClick={openListImport}>Nhập danh sách</CButton>
                <CButton color='success' onClick={() => openResourceModal()}>+ Thêm</CButton>
              </CCol>
            </CRow>
          </CCardBody>
        </CCard>

        <CCard className='ai-card'>
          <CCardBody>
            {loading ? (
              <div className='d-flex align-items-center gap-2 py-4'><CSpinner size='sm' />Đang tải...</div>
            ) : (
              <CTable hover responsive align='middle'>
                <CTableHead>
                  <CTableRow>
                    <CTableHeaderCell>Tài nguyên</CTableHeaderCell>
                    <CTableHeaderCell>Danh mục</CTableHeaderCell>
                    <CTableHeaderCell>Số hiệu</CTableHeaderCell>
                    <CTableHeaderCell>Ngày ban hành</CTableHeaderCell>
                    <CTableHeaderCell>Files</CTableHeaderCell>
                    <CTableHeaderCell>Trạng thái</CTableHeaderCell>
                    <CTableHeaderCell>Hành động</CTableHeaderCell>
                  </CTableRow>
                </CTableHead>
                <CTableBody>
                  {resources.length === 0 ? (
                    <CTableRow><CTableDataCell colSpan={7} className='text-center text-body-secondary'>Không có tài nguyên.</CTableDataCell></CTableRow>
                  ) : resources.map((resource) => (
                    <CTableRow key={resource.documentId || resource.id}>
                      <CTableDataCell>
                        <div className='fw-semibold'>{resource.title}</div>
                        <div className='small text-body-secondary'>{resource.slug || resource.code || '—'}</div>
                      </CTableDataCell>
                      <CTableDataCell>{resource.category?.name || '—'}</CTableDataCell>
                      <CTableDataCell>{resource.documentNumber || '—'}</CTableDataCell>
                      <CTableDataCell>{formatDate(resource.issuedDate)}</CTableDataCell>
                      <CTableDataCell>{Array.isArray(resource.files) ? resource.files.length : 0}</CTableDataCell>
                      <CTableDataCell>{resource.publishedAt ? 'Published' : 'Draft'}</CTableDataCell>
                      <CTableDataCell>
                        <div className='d-flex flex-wrap gap-1'>
                          <CButton size='sm' color='info' variant='outline' onClick={() => openResourceModal(resource)}>Sửa</CButton>
                          <CButton size='sm' color='primary' variant='outline' onClick={() => togglePublish(resource)}>{resource.publishedAt ? 'Draft' : 'Xuất bản'}</CButton>
                          <CButton size='sm' color='danger' variant='outline' onClick={() => handleDeleteResource(resource)}>Xóa</CButton>
                        </div>
                      </CTableDataCell>
                    </CTableRow>
                  ))}
                </CTableBody>
              </CTable>
            )}
            <div className='d-flex justify-content-between align-items-center mt-3'>
              <span className='small text-body-secondary'>
                {meta?.pagination?.total ?? meta?.total ?? resources.length} tài nguyên
              </span>
              <div className='d-flex gap-2'>
                <CButton size='sm' color='secondary' variant='outline' disabled={page <= 1} onClick={() => setPage((value) => Math.max(1, value - 1))}>Trước</CButton>
                <span className='px-2 py-1'>{page}/{meta?.pagination?.pageCount ?? meta?.pageCount ?? 1}</span>
                <CButton size='sm' color='secondary' variant='outline' disabled={page >= (meta?.pagination?.pageCount ?? meta?.pageCount ?? 1)} onClick={() => setPage((value) => value + 1)}>Sau</CButton>
              </div>
            </div>
          </CCardBody>
        </CCard>
      </CCol>

      <CModal visible={showCategoryModal} backdrop='static' onClose={closeCategoryModal}>
        <CModalHeader><CModalTitle>{editingCategoryId ? 'Sửa danh mục' : 'Thêm danh mục'}</CModalTitle></CModalHeader>
        <CModalBody>
          <CRow className='g-3'>
            <CCol xs={12}><CFormInput label='Tên' value={categoryForm.name} onChange={(e) => setCategoryForm((v) => ({ ...v, name: e.target.value, slug: v.slug || slugify(e.target.value) }))} /></CCol>
            <CCol md={6}><CFormInput label='Code' value={categoryForm.code} onChange={(e) => setCategoryForm((v) => ({ ...v, code: e.target.value }))} /></CCol>
            <CCol md={6}><CFormInput label='Slug' value={categoryForm.slug} onChange={(e) => setCategoryForm((v) => ({ ...v, slug: e.target.value }))} /></CCol>
            <CCol xs={12}>
              <CFormLabel>Danh mục cha</CFormLabel>
              <CFormSelect value={categoryForm.parentId} onChange={(e) => setCategoryForm((v) => ({ ...v, parentId: e.target.value }))}>
                <option value=''>Danh mục gốc</option>
                {categoryOptions.filter((item) => String(item.id) !== String(editingCategoryId)).map((item) => (
                  <option key={item.id} value={item.id}>{categoryPathLabel(item, categoryById)}</option>
                ))}
              </CFormSelect>
            </CCol>
            <CCol xs={12}><CFormTextarea label='Mô tả' rows={3} value={categoryForm.description} onChange={(e) => setCategoryForm((v) => ({ ...v, description: e.target.value }))} /></CCol>
            <CCol md={6}><CFormInput label='Thứ tự' type='number' value={categoryForm.sortOrder} onChange={(e) => setCategoryForm((v) => ({ ...v, sortOrder: e.target.value }))} /></CCol>
            <CCol md={6} className='d-flex align-items-end'><CFormCheck label='Hoạt động' checked={categoryForm.isActive} onChange={(e) => setCategoryForm((v) => ({ ...v, isActive: e.target.checked }))} /></CCol>
          </CRow>
        </CModalBody>
        <CModalFooter>
          <CButton color='secondary' onClick={closeCategoryModal} disabled={categoryLoading}>Đóng</CButton>
          <CButton color='primary' onClick={saveCategory} disabled={categoryLoading}>{categoryLoading ? 'Đang lưu...' : 'Lưu danh mục'}</CButton>
        </CModalFooter>
      </CModal>

      <CModal visible={showResourceModal} backdrop='static' size='xl' onClose={closeResourceModal}>
        <CModalHeader><CModalTitle>{editingResourceId ? 'Sửa tài nguyên' : 'Thêm tài nguyên'}</CModalTitle></CModalHeader>
        <CModalBody>
          <CRow className='g-3'>
            <CCol md={8}><CFormInput label='Tiêu đề *' value={resourceForm.title} onChange={(e) => setResourceForm((v) => ({ ...v, title: e.target.value, slug: v.slug || slugify(e.target.value) }))} /></CCol>
            <CCol md={4}>
              <CFormLabel>Danh mục *</CFormLabel>
              <div className='d-flex gap-2'>
                <CFormSelect value={resourceForm.categoryId} onChange={(e) => setResourceForm((v) => ({ ...v, categoryId: e.target.value }))}>
                  <option value=''>Chọn danh mục</option>
                  {categoryOptions.map((item) => <option key={item.id} value={item.id}>{categoryPathLabel(item, categoryById)}</option>)}
                </CFormSelect>
                <CButton color='success' variant='outline' onClick={() => openCategoryModal(null, resourceForm.categoryId || selectedCategoryId)}>+ Mới</CButton>
              </div>
            </CCol>
            <CCol md={4}><CFormInput label='Code' value={resourceForm.code} onChange={(e) => setResourceForm((v) => ({ ...v, code: e.target.value }))} /></CCol>
            <CCol md={4}><CFormInput label='Slug' value={resourceForm.slug} onChange={(e) => setResourceForm((v) => ({ ...v, slug: e.target.value }))} /></CCol>
            <CCol md={4}>
              <CFormLabel>Trạng thái</CFormLabel>
              <CFormSelect value={resourceForm.status} onChange={(e) => setResourceForm((v) => ({ ...v, status: e.target.value }))}>
                <option value='draft'>Draft</option>
                <option value='published'>Published</option>
              </CFormSelect>
            </CCol>
            <CCol xs={12}>
              <SimpleHtmlEditor
                label='Mô tả'
                value={resourceForm.description}
                onChange={(value) => setResourceForm((v) => ({ ...v, description: value }))}
                rows={8}
                showImageControls={false}
                showColorControls={false}
              />
            </CCol>
            <CCol md={6}><CFormInput label='Số hiệu' value={resourceForm.documentNumber} onChange={(e) => setResourceForm((v) => ({ ...v, documentNumber: e.target.value }))} /></CCol>
            <CCol md={6}><CFormInput label='Đơn vị ban hành' value={resourceForm.issuingAuthority} onChange={(e) => setResourceForm((v) => ({ ...v, issuingAuthority: e.target.value }))} /></CCol>
            <CCol md={4}><CFormInput label='Ngày ban hành' type='date' value={resourceForm.issuedDate} onChange={(e) => setResourceForm((v) => ({ ...v, issuedDate: e.target.value }))} /></CCol>
            <CCol md={4}><CFormInput label='Ngày công bố' type='datetime-local' value={resourceForm.publicAt} onChange={(e) => setResourceForm((v) => ({ ...v, publicAt: e.target.value }))} /></CCol>
            <CCol md={4}><CFormInput label='Thứ tự' type='number' value={resourceForm.sortOrder} onChange={(e) => setResourceForm((v) => ({ ...v, sortOrder: e.target.value }))} /></CCol>
            <CCol md={6}><CFormInput label='Source URL' value={resourceForm.sourceUrl} onChange={(e) => setResourceForm((v) => ({ ...v, sourceUrl: e.target.value }))} /></CCol>
            <CCol md={6}><CFormInput label='External URL' value={resourceForm.externalUrl} onChange={(e) => setResourceForm((v) => ({ ...v, externalUrl: e.target.value }))} /></CCol>
            <CCol xs={12}>
              <CFormLabel>Files</CFormLabel>
              <div className='d-flex gap-2 mb-2'>
                <CFormInput type='file' multiple onChange={(e) => setPendingFiles(Array.from(e.target.files || []))} />
                <CButton color='secondary' variant='outline' onClick={() => setShowFilePicker(true)}>Chọn FileAsset</CButton>
              </div>
              <div className='border rounded p-2'>
                {resourceForm.files.length === 0 && pendingFiles.length === 0 ? <span className='text-body-secondary'>Chưa có file.</span> : null}
                {resourceForm.files.map((file, index) => (
                  <div key={file.id || index} className='d-flex align-items-center justify-content-between gap-2 py-1'>
                    <span>{index + 1}. {fileLabel(file)} <small className='text-body-secondary'>({file.mimeType || 'file'})</small></span>
                    <div className='d-flex gap-1'>
                      <CButton size='sm' color='secondary' variant='outline' disabled={index === 0} onClick={() => moveResourceFile(index, -1)}>↑</CButton>
                      <CButton size='sm' color='secondary' variant='outline' disabled={index === resourceForm.files.length - 1} onClick={() => moveResourceFile(index, 1)}>↓</CButton>
                      <CButton size='sm' color='danger' variant='outline' onClick={() => setResourceForm((v) => ({ ...v, files: v.files.filter((_, itemIndex) => itemIndex !== index) }))}>Gỡ</CButton>
                    </div>
                  </div>
                ))}
                {pendingFiles.map((file, index) => (
                  <div key={`${file.name}-${index}`} className='d-flex align-items-center justify-content-between py-1 text-info'>
                    <span>Chờ upload: {file.name}</span>
                    <CButton size='sm' color='danger' variant='outline' onClick={() => setPendingFiles((items) => items.filter((_, itemIndex) => itemIndex !== index))}>Gỡ</CButton>
                  </div>
                ))}
              </div>
            </CCol>
          </CRow>
        </CModalBody>
        <CModalFooter>
          <CButton color='secondary' onClick={closeResourceModal} disabled={resourceLoading}>Đóng</CButton>
          <CButton color='primary' onClick={saveResource} disabled={resourceLoading}>{resourceLoading ? 'Đang lưu...' : 'Lưu tài nguyên'}</CButton>
        </CModalFooter>
      </CModal>

      <FileAssetPickerModal
        visible={showFilePicker}
        onClose={() => setShowFilePicker(false)}
        title='Chọn FileAsset cho Resource'
        moduleKey=''
        uploadModuleKey='resource'
        featureKey='resource.manage'
        entityType='resource'
        onSelect={(file) => setResourceForm((v) => ({ ...v, files: v.files.some((item) => String(item.id) === String(file.id)) ? v.files : [...v.files, file] }))}
      />

      <CModal visible={showUrlModal} backdrop='static' size='lg' onClose={() => !importLoading && setShowUrlModal(false)}>
        <CModalHeader><CModalTitle>Nhập Resource từ URL</CModalTitle></CModalHeader>
        <CModalBody>
          <CRow className='g-3'>
            <CCol xs={12}><CFormInput label='URL file' value={importUrl} onChange={(e) => setImportUrl(e.target.value)} /></CCol>
            <CCol xs={12} className='d-flex gap-2 align-items-end'>
              <div className='flex-grow-1'>
                <CFormLabel>Danh mục</CFormLabel>
                <CFormSelect value={importCategoryId} onChange={(e) => setImportCategoryId(e.target.value)}>
                  <option value=''>Chọn danh mục</option>
                  {categoryOptions.map((item) => <option key={item.id} value={item.id}>{categoryPathLabel(item, categoryById)}</option>)}
                </CFormSelect>
              </div>
              <CButton color='success' variant='outline' onClick={() => openCategoryModal(null, importCategoryId || '')}>+ Danh mục</CButton>
              <CButton color='primary' onClick={handlePreviewUrl} disabled={importLoading}>{importLoading ? 'Đang phân tích...' : 'Phân tích'}</CButton>
            </CCol>
            {urlPreview ? <CCol xs={12}><CAlert color='info'><div className='fw-semibold'>{urlPreview.title || 'Tài nguyên'}</div><div>{urlPreview.mimeType || 'Không xác định'} • {Number(urlPreview.size || 0).toLocaleString()} bytes</div><div className='small'>{urlPreview.sourceUrl || importUrl}</div></CAlert></CCol> : null}
          </CRow>
        </CModalBody>
        <CModalFooter>
          <CButton color='secondary' onClick={() => setShowUrlModal(false)} disabled={importLoading}>Đóng</CButton>
          <CButton color='primary' disabled={!urlPreview || !importCategoryId || importLoading} onClick={openUrlAsResource}>Tiếp tục biên tập</CButton>
        </CModalFooter>
      </CModal>

      <CModal visible={showListModal} backdrop='static' size='xl' onClose={() => !importLoading && setShowListModal(false)}>
        <CModalHeader><CModalTitle>Import danh sách tài nguyên</CModalTitle></CModalHeader>
        <CModalBody>
          <CRow className='g-3 mb-3'>
            <CCol md={8}><CFormInput label='URL trang danh sách' value={listUrl} onChange={(e) => setListUrl(e.target.value)} /></CCol>
            <CCol md={4}>
              <CFormLabel>Danh mục đích</CFormLabel>
              <div className='d-flex gap-2'>
                <CFormSelect value={importCategoryId} onChange={(e) => setImportCategoryId(e.target.value)}>
                  <option value=''>Chọn danh mục</option>
                  {categoryOptions.map((item) => <option key={item.id} value={item.id}>{categoryPathLabel(item, categoryById)}</option>)}
                </CFormSelect>
                <CButton color='success' variant='outline' onClick={() => openCategoryModal(null, importCategoryId || selectedCategoryId)}>+</CButton>
              </div>
            </CCol>
          </CRow>
          <div className='d-flex justify-content-end mb-3'><CButton color='primary' onClick={handlePreviewList} disabled={importLoading}>{importLoading ? 'Đang phân tích...' : 'Preview danh sách'}</CButton></div>
          {listCandidates.length > 0 ? (
            <CTable responsive hover small>
              <CTableHead><CTableRow><CTableHeaderCell>Chọn</CTableHeaderCell><CTableHeaderCell>Tiêu đề</CTableHeaderCell><CTableHeaderCell>URL</CTableHeaderCell><CTableHeaderCell>Trạng thái</CTableHeaderCell></CTableRow></CTableHead>
              <CTableBody>
                {listCandidates.map((item, index) => (
                  <CTableRow key={`${item.sourceUrl}-${index}`}>
                    <CTableDataCell><CFormCheck checked={item.selected} onChange={(e) => setListCandidates((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, selected: e.target.checked } : row))} /></CTableDataCell>
                    <CTableDataCell><CFormInput value={item.title || ''} onChange={(e) => setListCandidates((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, title: e.target.value } : row))} /></CTableDataCell>
                    <CTableDataCell className='small text-break'>{item.sourceUrl || item.url || '—'}</CTableDataCell>
                    <CTableDataCell>{item.exists ? 'Đã tồn tại' : item.warning || 'Sẵn sàng'}</CTableDataCell>
                  </CTableRow>
                ))}
              </CTableBody>
            </CTable>
          ) : null}
          {listReport ? <CAlert color={listReport.failed > 0 ? 'warning' : 'success'}>Đã chọn {listReport.selected || 0}; tạo mới {listReport.created || 0}; bỏ qua {listReport.skipped || 0}; file reuse {listReport.reused || 0}; upload mới {listReport.uploadedNew || 0}; thất bại {listReport.failed || 0}.</CAlert> : null}
        </CModalBody>
        <CModalFooter>
          <CButton color='secondary' onClick={() => setShowListModal(false)} disabled={importLoading}>Đóng</CButton>
          <CButton color='success' onClick={handleExecuteList} disabled={importLoading || !importCategoryId || !listCandidates.some((item) => item.selected)}>Import đã chọn</CButton>
        </CModalFooter>
      </CModal>
    </CRow>
  )
}
