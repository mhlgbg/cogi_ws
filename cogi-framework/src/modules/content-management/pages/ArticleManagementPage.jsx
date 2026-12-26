import { useEffect, useMemo, useState } from 'react'
import {
  CAlert,
  CBadge,
  CButton,
  CCard,
  CCardBody,
  CCardHeader,
  CCol,
  CForm,
  CFormInput,
  CFormLabel,
  CFormSelect,
  CFormTextarea,
  CModal,
  CModalBody,
  CModalFooter,
  CModalHeader,
  CModalTitle,
  CPagination,
  CPaginationItem,
  CRow,
  CSpinner,
} from '@coreui/react'
import {
  createArticle,
  deleteArticle,
  editArticleWithAi,
  getArticleById,
  getArticles,
  getMediaUrl,
  getRelationId,
  batchAddMissingArticleCovers,
  previewArticleImport,
  updateArticle,
  uploadMediaFiles,
} from '../services/articleService'
import TenantImagePicker from '../components/TenantImagePicker'
import SimpleHtmlEditor from '../../admission-management/components/SimpleHtmlEditor'
import { createAuthor, getAuthors } from '../services/authorService'
import { createCategory, getCategories } from '../services/categoryService'

const BLOCK_TYPES = [
  { value: 'shared.rich-text', label: 'Rich text' },
  { value: 'shared.quote', label: 'Quote' },
  { value: 'shared.media', label: 'Media' },
  { value: 'shared.slider', label: 'Slider' },
]

function createLocalId(prefix = 'item') {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

function slugifyVietnamese(value) {
  const normalized = String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, (char) => (char === 'Đ' ? 'D' : 'd'))
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-')

  return normalized.slice(0, 160).replace(/-+$/g, '')
}

function toDatetimeLocalValue(value) {
  const raw = String(value || '').trim()
  if (!raw) return ''

  const date = new Date(raw)
  if (Number.isNaN(date.getTime())) return ''

  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  const hours = String(date.getHours()).padStart(2, '0')
  const minutes = String(date.getMinutes()).padStart(2, '0')

  return `${year}-${month}-${day}T${hours}:${minutes}`
}

function fromDatetimeLocalValue(value) {
  const raw = String(value || '').trim()
  if (!raw) return null

  const date = new Date(raw)
  if (Number.isNaN(date.getTime())) return null
  return date.toISOString()
}

function formatReadableDateTime(value) {
  const raw = String(value || '').trim()
  if (!raw) return '-'

  const date = new Date(raw)
  if (Number.isNaN(date.getTime())) return '-'

  const day = String(date.getDate()).padStart(2, '0')
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const year = date.getFullYear()
  const hours = String(date.getHours()).padStart(2, '0')
  const minutes = String(date.getMinutes()).padStart(2, '0')

  return `${day}/${month}/${year} ${hours}:${minutes}`
}

function getApiMessage(error, fallback) {
  return error?.response?.data?.error?.message || error?.response?.data?.message || error?.message || fallback
}

function buildPages(currentPage, pageCount) {
  const maxButtons = 7
  const pages = []

  if (pageCount <= maxButtons) {
    for (let index = 1; index <= pageCount; index += 1) pages.push(index)
    return pages
  }

  const left = Math.max(1, currentPage - 2)
  const right = Math.min(pageCount, currentPage + 2)

  pages.push(1)
  if (left > 2) pages.push('...')

  for (let index = left; index <= right; index += 1) {
    if (index !== 1 && index !== pageCount) pages.push(index)
  }

  if (right < pageCount - 1) pages.push('...')
  pages.push(pageCount)

  return pages
}

function getBlockLabel(type) {
  return BLOCK_TYPES.find((item) => item.value === type)?.label || type
}

function createEmptyBlock(type) {
  switch (type) {
    case 'shared.quote':
      return {
        localId: createLocalId('block'),
        __component: type,
        title: '',
        body: '',
      }
    case 'shared.media':
      return {
        localId: createLocalId('block'),
        __component: type,
        file: null,
        pendingFile: null,
      }
    case 'shared.slider':
      return {
        localId: createLocalId('block'),
        __component: type,
        files: [],
        pendingFiles: [],
      }
    case 'shared.rich-text':
    default:
      return {
        localId: createLocalId('block'),
        __component: 'shared.rich-text',
        body: '',
      }
  }
}

function normalizeBlockForForm(block) {
  const type = String(block?.__component || '').trim()
  const baseId = createLocalId('block')

  if (type === 'shared.quote') {
    return {
      localId: baseId,
      __component: type,
      title: block?.title || '',
      body: block?.body || '',
    }
  }

  if (type === 'shared.media') {
    return {
      localId: baseId,
      __component: type,
      file: block?.file || null,
      pendingFile: null,
    }
  }

  if (type === 'shared.slider') {
    return {
      localId: baseId,
      __component: type,
      files: Array.isArray(block?.files) ? block.files.filter(Boolean) : [],
      pendingFiles: [],
    }
  }

  return {
    localId: baseId,
    __component: 'shared.rich-text',
    body: block?.body || '',
  }
}

function getFileLabel(file, fallback) {
  return file?.name || file?.alternativeText || file?.caption || fallback
}

function extractContextImages(blocks) {
  const images = []
  for (const block of Array.isArray(blocks) ? blocks : []) {
    if (block?.__component === 'shared.media') {
      if (block.file) images.push(block.file)
      continue
    }
    if (block?.__component === 'shared.slider') {
      images.push(...(Array.isArray(block.files) ? block.files.filter(Boolean) : []))
      continue
    }
    if (block?.__component === 'shared.rich-text' && typeof DOMParser !== 'undefined') {
      const documentNode = new DOMParser().parseFromString(String(block.body || ''), 'text/html')
      documentNode.querySelectorAll('img').forEach((node) => {
        const src = String(node.getAttribute('src') || '').trim()
        if (src) images.push({ kind: 'external', url: src, name: node.getAttribute('alt') || 'Ảnh trong bài viết' })
      })
    }
  }
  return images
}

function extractFirstValidImage(blocks) {
  for (const block of Array.isArray(blocks) ? blocks : []) {
    if (block?.__component === 'shared.media' && block.file) return block.file
    if (block?.__component === 'shared.slider') {
      const file = (Array.isArray(block.files) ? block.files : []).find(Boolean)
      if (file) return file
    }
    if (block?.__component === 'shared.rich-text' && typeof DOMParser !== 'undefined') {
      const documentNode = new DOMParser().parseFromString(String(block.body || ''), 'text/html')
      const nodes = Array.from(documentNode.querySelectorAll('img[src]'))
      for (const node of nodes) {
        const src = String(node?.getAttribute('src') || '').trim()
        const alt = String(node?.getAttribute('alt') || '').toLower()
        const className = String(node?.getAttribute('class') || '').toLower()
        const width = Number(node?.getAttribute('width') || 0)
        const height = Number(node?.getAttribute('height') || 0)
        const suspiciousName = /(logo|icon|favicon|pixel|spacer)/i.test(`${src} ${alt} ${className}`)
        if (src && !/^javascript:/i.test(src) && !suspiciousName && !(width === 1 || height === 1)) {
          return { kind: 'external', url: src, name: node?.getAttribute('alt') || 'Ảnh trong bài viết' }
        }
      }
    }
  }
  return null
}

function normalizeArticleForm(article) {
  return {
    title: article?.title || '',
    slug: article?.slug || '',
    sourceUrl: article?.sourceUrl || '',
    description: article?.description || '',
    seoTitle: article?.seoTitle || '',
    seoDescription: article?.seoDescription || '',
    seoKeywords: article?.seoKeywords || '',
    authorId: article?.author?.id ? String(article.author.id) : '',
    categoryId: article?.category?.id ? String(article.category.id) : '',
    publicAt: toDatetimeLocalValue(article?.publicAt),
    publishState: article?.publishedAt ? 'published' : 'draft',
    publishedAt: article?.publishedAt || null,
    blocks: Array.isArray(article?.blocks) ? article.blocks.map(normalizeBlockForForm) : [],
  }
}

function getDefaultArticleForm() {
  return {
    title: '',
    slug: '',
    sourceUrl: '',
    description: '',
    seoTitle: '',
    seoDescription: '',
    seoKeywords: '',
    authorId: '',
    categoryId: '',
    publicAt: '',
    publishState: 'draft',
    publishedAt: null,
    blocks: [createEmptyBlock('shared.rich-text')],
  }
}

export default function ArticleManagementPage() {
  const [loading, setLoading] = useState(false)
  const [rows, setRows] = useState([])
  const [meta, setMeta] = useState(null)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(10)
  const [q, setQ] = useState('')
  const [qDraft, setQDraft] = useState('')
  const [status, setStatus] = useState('')
  const [success, setSuccess] = useState('')
  const [error, setError] = useState('')

  const [showModal, setShowModal] = useState(false)
  const [editingId, setEditingId] = useState(null)
  const [formLoading, setFormLoading] = useState(false)
  const [detailLoading, setDetailLoading] = useState(false)
  const [relationsLoading, setRelationsLoading] = useState(false)
  const [formData, setFormData] = useState(getDefaultArticleForm())
  const [isSlugManuallyEdited, setIsSlugManuallyEdited] = useState(false)
  const [coverState, setCoverState] = useState({
    current: null,
    pendingFile: null,
    changed: false,
    importedFileAssetId: null,
  })
  const [seoImageState, setSeoImageState] = useState({
    current: null,
    pendingFile: null,
    changed: false,
  })

  const [authors, setAuthors] = useState([])
  const [categories, setCategories] = useState([])

  const [showAuthorModal, setShowAuthorModal] = useState(false)
  const [quickAuthorLoading, setQuickAuthorLoading] = useState(false)
  const [quickAuthorForm, setQuickAuthorForm] = useState({ name: '', email: '' })

  const [showCategoryModal, setShowCategoryModal] = useState(false)
  const [quickCategoryLoading, setQuickCategoryLoading] = useState(false)
  const [quickCategoryForm, setQuickCategoryForm] = useState({ name: '', slug: '', description: '' })
  const [showImportModal, setShowImportModal] = useState(false)
  const [importUrl, setImportUrl] = useState('')
  const [importLoading, setImportLoading] = useState(false)
  const [importError, setImportError] = useState('')
  const [showAiModal, setShowAiModal] = useState(false)
  const [aiBlockId, setAiBlockId] = useState(null)
  const [aiMode, setAiMode] = useState('layout')
  const [aiInstruction, setAiInstruction] = useState('')
  const [aiOriginalHtml, setAiOriginalHtml] = useState('')
  const [aiDraftHtml, setAiDraftHtml] = useState('')
  const [aiLoading, setAiLoading] = useState(false)
  const [aiError, setAiError] = useState('')
  const [showCoverPicker, setShowCoverPicker] = useState(false)
  const [showSeoPicker, setShowSeoPicker] = useState(false)
  const [selectedArticleIds, setSelectedArticleIds] = useState([])
  const [batchCoverLoading, setBatchCoverLoading] = useState(false)

  const total = meta?.pagination?.total ?? 0
  const pageCount = meta?.pagination?.pageCount ?? 1
  const pages = useMemo(() => buildPages(page, pageCount), [page, pageCount])

  const fromToText = useMemo(() => {
    const pagination = meta?.pagination
    if (!pagination || total === 0) return '0'
    const from = (pagination.page - 1) * pagination.pageSize + 1
    const to = Math.min(pagination.page * pagination.pageSize, total)
    return `${from}–${to}/${total}`
  }, [meta, total])

  const coverPreviewUrl = useMemo(() => {
    if (coverState.pendingFile) return ''
    return getMediaUrl(coverState.current)
  }, [coverState])

  const seoImagePreviewUrl = useMemo(() => {
    if (seoImageState.pendingFile) return ''
    return getMediaUrl(seoImageState.current)
  }, [seoImageState])

  async function load() {
    setLoading(true)
    setError('')

    try {
      const res = await getArticles({ page, pageSize, q, status })
      setRows(res?.data || [])
      setMeta(res?.meta || null)
    } catch (loadError) {
      setRows([])
      setMeta(null)
      setError(getApiMessage(loadError, 'Không tải được danh sách article'))
    } finally {
      setLoading(false)
    }
  }

  async function loadRelations() {
    setRelationsLoading(true)

    try {
      const [authorRes, categoryRes] = await Promise.all([
        getAuthors({ page: 1, pageSize: 100, q: '' }),
        getCategories({ page: 1, pageSize: 100, q: '' }),
      ])

      setAuthors(authorRes?.data || [])
      setCategories(categoryRes?.data || [])
      return {
        authors: authorRes?.data || [],
        categories: categoryRes?.data || [],
      }
    } catch (relationError) {
      setError(getApiMessage(relationError, 'Không tải được author/category cho article'))
    } finally {
      setRelationsLoading(false)
    }
  }

  useEffect(() => {
    load()
  }, [page, pageSize, q, status])

  function resetArticleForm() {
    setFormData(getDefaultArticleForm())
    setIsSlugManuallyEdited(false)
    setCoverState({
      current: null,
      pendingFile: null,
      changed: false,
      importedFileAssetId: null,
    })
    setSeoImageState({
      current: null,
      pendingFile: null,
      changed: false,
    })
  }

  async function openCreateModal() {
    setEditingId(null)
    resetArticleForm()
    setShowModal(true)
    const relations = await loadRelations()
    const tenantCode = String(localStorage.getItem('tenantCode') || '').trim()
    const userId = String(localStorage.getItem('tenantId') || localStorage.getItem('userTenantId') || 'user')
    const recentId = String(localStorage.getItem(`article:lastCategory:${tenantCode}:${userId}`) || '').trim()
    if (recentId && (relations?.categories || []).some((item) => String(item.id) === recentId)) {
      setFormData((prev) => ({ ...prev, categoryId: recentId }))
    }
  }

  async function openEditModal(item) {
    const documentId = String(item?.documentId || item?.id || '').trim()
    setEditingId(documentId)
    setShowModal(true)
    setDetailLoading(true)
    setError('')

    try {
      await loadRelations()
      const res = await getArticleById(documentId, { status: 'draft' })
      const article = res?.data || null
      setFormData(normalizeArticleForm(article))
      setIsSlugManuallyEdited(Boolean(String(article?.slug || '').trim()))
      setCoverState({
        current: article?.cover || null,
        pendingFile: null,
        changed: false,
        importedFileAssetId: null,
      })
      setSeoImageState({
        current: article?.seoImage || null,
        pendingFile: null,
        changed: false,
      })
    } catch (detailError) {
      setError(getApiMessage(detailError, 'Không tải được chi tiết article'))
      setShowModal(false)
      setEditingId(null)
    } finally {
      setDetailLoading(false)
    }
  }

  function closeModal() {
    setShowModal(false)
    setEditingId(null)
    setDetailLoading(false)
    resetArticleForm()
  }

  function applySearch() {
    setPage(1)
    setQ(qDraft.trim())
  }

  function onReset() {
    setPage(1)
    setQ('')
    setQDraft('')
    setStatus('')
  }

  function updateBlock(blockId, updater) {
    setFormData((prev) => ({
      ...prev,
      blocks: prev.blocks.map((block) => (block.localId === blockId ? updater(block) : block)),
    }))
  }

  function addBlock(type) {
    setFormData((prev) => ({
      ...prev,
      blocks: [...prev.blocks, createEmptyBlock(type)],
    }))
  }

  function removeBlock(blockId) {
    setFormData((prev) => ({
      ...prev,
      blocks: prev.blocks.filter((block) => block.localId !== blockId),
    }))
  }

  function moveBlock(blockId, direction) {
    setFormData((prev) => {
      const nextBlocks = [...prev.blocks]
      const index = nextBlocks.findIndex((block) => block.localId === blockId)
      if (index < 0) return prev

      const targetIndex = direction === 'up' ? index - 1 : index + 1
      if (targetIndex < 0 || targetIndex >= nextBlocks.length) return prev

      const [current] = nextBlocks.splice(index, 1)
      nextBlocks.splice(targetIndex, 0, current)

      return {
        ...prev,
        blocks: nextBlocks,
      }
    })
  }

  function applyCoverSelection(selection) {
    if (!selection) return
    const fileAssetId = Number(selection.fileAssetId || 0) || null
    if (fileAssetId) {
      setCoverState({
        current: {
          id: `fa:${fileAssetId}`,
          fileAssetId,
          fileAssetRef: `fa:${fileAssetId}`,
          url: selection.url || '',
          name: selection.name || 'Cover',
        },
        pendingFile: null,
        changed: true,
        importedFileAssetId: fileAssetId,
      })
      return
    }
    if (selection.kind === 'external' || /^https?:\/\//i.test(String(selection.url || ''))) {
      setCoverState({
        current: { kind: 'external', url: String(selection.url || '').trim(), name: selection.name || 'Cover URL trực tiếp' },
        pendingFile: null,
        changed: true,
        importedFileAssetId: null,
      })
    }
  }

  function applySeoSelection(selection) {
    if (!selection) return
    const fileAssetId = Number(selection.fileAssetId || 0) || null
    if (fileAssetId) {
      setSeoImageState({
        current: {
          id: `fa:${fileAssetId}`,
          fileAssetId,
          fileAssetRef: `fa:${fileAssetId}`,
          url: selection.url || '',
          name: selection.name || 'SEO image',
        },
        pendingFile: null,
        changed: true,
      })
      return
    }
    if (selection.kind === 'external' || /^https?:\/\//i.test(String(selection.url || ''))) {
      setSeoImageState({
        current: { kind: 'external', url: String(selection.url || '').trim(), name: selection.name || 'SEO image URL trực tiếp' },
        pendingFile: null,
        changed: true,
      })
    }
  }

  function handleGetFirstArticleImage() {
    const firstImage = extractFirstValidImage(formData.blocks)
    if (!firstImage) {
      setError('Không tìm thấy ảnh hợp lệ trong nội dung bài viết')
      return
    }
    if (coverState.current || coverState.pendingFile) {
      if (!window.confirm('Bài viết đã có Cover. Bạn có muốn thay thế bằng ảnh đầu tiên trong bài?')) return
    }
    const fileAssetId = Number(firstImage.fileAssetId || firstImage.id?.replace(/^fa:/i, '') || 0) || null
    if (fileAssetId) {
      applyCoverSelection({ kind: 'file-asset', fileAssetId, url: getMediaUrl(firstImage), name: getFileLabel(firstImage, 'Ảnh đầu tiên') })
    } else {
      const url = getMediaUrl(firstImage) || String(firstImage.url || firstImage.imageUrl || '').trim()
      applyCoverSelection({ kind: 'external', url, name: getFileLabel(firstImage, 'Ảnh đầu tiên') })
    }
  }

  async function handleBatchMissingCovers() {
    if (selectedArticleIds.length === 0) {
      setError('Vui lòng tích chọn ít nhất một bài viết')
      return
    }
    if (!window.confirm(`Bạn đã chọn ${selectedArticleIds.length} bài viết. Xác nhận bổ sung Cover còn thiếu?`)) return
    setBatchCoverLoading(true)
    setError('')
    setSuccess('')
    try {
      const report = await batchAddMissingArticleCovers(selectedArticleIds)
      setSuccess(
        `Tổng số bài được chọn: ${report?.selected || 0}; `
        + `đã bổ sung Cover: ${report?.added || 0}; `
        + `đã có Cover: ${report?.alreadyHasCover || 0}; `
        + `không tìm thấy ảnh: ${report?.notFoundImage || 0}; `
        + `lỗi: ${report?.errors || 0}.`
      )
      await load()
    } catch (requestError) {
      setError(getApiMessage(requestError, 'Không thể bổ sung Cover hàng loạt'))
    } finally {
      setBatchCoverLoading(false)
    }
  }

  async function ensureUploadedIds(files, fallbackMessage) {
    if (!Array.isArray(files) || files.length === 0) return []
    const uploaded = await uploadMediaFiles(files)
    const ids = uploaded.map((item) => getRelationId(item)).filter(Boolean)

    if (ids.length !== files.length) {
      throw new Error(fallbackMessage)
    }

    return ids
  }

  async function serializeBlocks() {
    const normalizedBlocks = []

    for (const block of formData.blocks) {
      if (block.__component === 'shared.rich-text') {
        const nextBody = String(block.body || '').trim()
        if (!nextBody) continue

        normalizedBlocks.push({
          __component: 'shared.rich-text',
          body: nextBody,
        })
        continue
      }

      if (block.__component === 'shared.quote') {
        const nextTitle = String(block.title || '').trim()
        const nextBody = String(block.body || '').trim()
        if (!nextTitle && !nextBody) continue

        normalizedBlocks.push({
          __component: 'shared.quote',
          title: nextTitle || null,
          body: nextBody || null,
        })
        continue
      }

      if (block.__component === 'shared.media') {
        let fileId = getRelationId(block.file)

        if (block.pendingFile) {
          const uploadedIds = await ensureUploadedIds([block.pendingFile], 'Upload media block thất bại')
          fileId = uploadedIds[0] || null
        }

        if (!fileId) continue

        normalizedBlocks.push({
          __component: 'shared.media',
          file: fileId,
        })
        continue
      }

      if (block.__component === 'shared.slider') {
        const existingIds = Array.isArray(block.files)
          ? block.files.map((item) => getRelationId(item)).filter(Boolean)
          : []
        const uploadedIds = await ensureUploadedIds(block.pendingFiles || [], 'Upload slider block thất bại')
        const allIds = Array.from(new Set([...existingIds, ...uploadedIds]))
        if (allIds.length === 0) continue

        normalizedBlocks.push({
          __component: 'shared.slider',
          files: allIds,
        })
      }
    }

    return normalizedBlocks
  }

  async function buildArticlePayload() {
    const title = String(formData.title || '').trim()
    const slug = slugifyVietnamese(String(formData.slug || '').trim() || title)
    const description = String(formData.description || '').trim()
    const seoTitle = String(formData.seoTitle || '').trim()
    const seoDescription = String(formData.seoDescription || '').trim()
    const seoKeywords = String(formData.seoKeywords || '').trim()
    const authorId = String(formData.authorId || '').trim()
    const categoryId = String(formData.categoryId || '').trim()
    const publicAt = fromDatetimeLocalValue(formData.publicAt)
    const sourceUrl = String(formData.sourceUrl || '').trim()

    if (!title) {
      throw new Error('Tiêu đề article không được trống')
    }

    const payload = {
      title,
      sourceUrl: sourceUrl || null,
      description: description || null,
      seoTitle: seoTitle || null,
      seoDescription: seoDescription || null,
      seoKeywords: seoKeywords || null,
      author: authorId || null,
      category: categoryId || null,
      publicAt,
      blocks: await serializeBlocks(),
    }

    if (slug) {
      payload.slug = slug
    }

    if (coverState.pendingFile) {
      const uploadedIds = await ensureUploadedIds([coverState.pendingFile], 'Upload cover thất bại')
      payload.cover = uploadedIds[0] || null
    } else if (coverState.changed && coverState.current?.kind === 'external') {
      payload.cover = { kind: 'external', url: coverState.current.url }
    } else if (!coverState.changed && coverState.importedFileAssetId) {
      payload.cover = `fa:${coverState.importedFileAssetId}`
    } else if (coverState.changed && !coverState.current) {
      payload.cover = null
    } else if (coverState.changed && coverState.current?.fileAssetId) {
      payload.cover = `fa:${coverState.current.fileAssetId}`
    }

    if (seoImageState.pendingFile) {
      const uploadedIds = await ensureUploadedIds([seoImageState.pendingFile], 'Upload SEO image thất bại')
      payload.seoImage = uploadedIds[0] || null
    } else if (seoImageState.changed && seoImageState.current?.kind === 'external') {
      payload.seoImage = { kind: 'external', url: seoImageState.current.url }
    } else if (seoImageState.changed && !seoImageState.current) {
      payload.seoImage = null
    } else if (seoImageState.changed && seoImageState.current?.fileAssetId) {
      payload.seoImage = `fa:${seoImageState.current.fileAssetId}`
    }

    return payload
  }

  async function handleImportArticle() {
    const url = String(importUrl || '').trim()
    if (!url) {
      setImportError('Vui lòng nhập URL Article')
      return
    }

    setImportLoading(true)
    setImportError('')

    try {
      const result = await previewArticleImport(url)
      if (!result) throw new Error('Không nhận được dữ liệu nhập Article')

      if (result.exists && result.existingArticle) {
        setImportError('Article đã tồn tại từ URL nguồn.')
        setImportLoading(false)
        setTimeout(() => {
          openEditModal({
            documentId: result.existingArticle.documentId,
            id: result.existingArticle.id,
          })
          setShowImportModal(false)
        }, 100)
        return
      }

      const article = result.article
      if (!article) throw new Error('Nguồn không trả về dữ liệu Article')

      setEditingId(null)
      setDetailLoading(false)
      await loadRelations()
      setFormData({
        ...getDefaultArticleForm(),
        title: article.title || '',
        slug: article.slug || '',
        sourceUrl: article.sourceUrl || '',
        description: article.description || '',
        seoTitle: article.seoTitle || article.title || '',
        seoDescription: article.seoDescription || '',
        seoKeywords: article.seoKeywords || '',
        publicAt: toDatetimeLocalValue(article.publicAt),
        publishState: 'draft',
        blocks: [
          {
            localId: createLocalId('block'),
            __component: 'shared.rich-text',
            body: article.blocks?.[0]?.body || '',
          },
        ],
      })
      setIsSlugManuallyEdited(false)
      const importedCoverId = Number(article?.cover?.fileAssetId || String(article?.cover?.fileAssetRef || '').replace(/^fa:/i, '') || 0)
      const importedCover = article.cover && importedCoverId > 0
        ? {
          ...article.cover,
          id: `fa:${importedCoverId}`,
          fileAssetId: importedCoverId,
        }
        : null
      setCoverState({
        current: importedCover,
        pendingFile: null,
        changed: false,
        importedFileAssetId: importedCover?.fileAssetId || null,
      })
      setSeoImageState({ current: null, pendingFile: null, changed: false })
      setShowImportModal(false)
      setShowModal(true)

      const tenantCode = String(localStorage.getItem('tenantCode') || '').trim()
      const userId = String(localStorage.getItem('tenantId') || localStorage.getItem('userTenantId') || 'user')
      const recentId = String(localStorage.getItem(`article:lastCategory:${tenantCode}:${userId}`) || '').trim()
      if (recentId) {
        setFormData((prev) => ({ ...prev, categoryId: recentId }))
      }
    } catch (importFailure) {
      setImportError(getApiMessage(importFailure, 'Không thể nhập Article từ URL'))
    } finally {
      setImportLoading(false)
    }
  }

  function openAiEditor(blockId) {
    const block = formData.blocks.find((item) => item.localId === blockId)
    if (!block) return
    setAiBlockId(blockId)
    setAiOriginalHtml(String(block.body || ''))
    setAiDraftHtml('')
    setAiMode('layout')
    setAiInstruction('')
    setAiError('')
    setShowAiModal(true)
  }

  async function runAiEdit() {
    if (!aiBlockId) return
    setAiLoading(true)
    setAiError('')
    setAiDraftHtml('')

    try {
      const result = await editArticleWithAi({
        title: formData.title,
        html: aiOriginalHtml,
        mode: aiMode,
        instruction: aiInstruction,
      })
      if (!result?.html) throw new Error('AI không trả về HTML hợp lệ')
      setAiDraftHtml(result.html)
    } catch (aiFailure) {
      setAiError(getApiMessage(aiFailure, 'Không thể biên tập bằng AI'))
    } finally {
      setAiLoading(false)
    }
  }

  function applyAiResult() {
    const currentBlock = formData.blocks.find((item) => item.localId === aiBlockId)
    if (!currentBlock) return
    if (String(currentBlock.body || '') !== aiOriginalHtml) {
      setAiError('Nội dung editor đã thay đổi. Kết quả AI không được ghi đè tự động.')
      return
    }
    if (!aiDraftHtml) return
    updateBlock(aiBlockId, (current) => ({ ...current, body: aiDraftHtml }))
    setShowAiModal(false)
  }

  async function handleSubmit() {
    setFormLoading(true)
    setError('')

    try {
      const payload = await buildArticlePayload()
      const targetStatus = formData.publishState === 'published' ? 'published' : 'draft'

      if (editingId) {
        await updateArticle(editingId, payload, { status: targetStatus })
        setSuccess('Cập nhật article thành công')
      } else {
        await createArticle(payload, { status: targetStatus })
        setSuccess('Thêm mới article thành công')
        if (!editingId && payload.category) {
          const tenantCode = String(localStorage.getItem('tenantCode') || '').trim()
          const userId = String(localStorage.getItem('tenantId') || localStorage.getItem('userTenantId') || 'user')
          localStorage.setItem(`article:lastCategory:${tenantCode}:${userId}`, String(payload.category))
        }
      }

      closeModal()
      await load()
    } catch (submitError) {
      setError(getApiMessage(submitError, 'Không thể lưu article'))
    } finally {
      setFormLoading(false)
    }
  }

  async function handleDelete(id) {
    if (!window.confirm('Bạn chắc chắn muốn xóa article này?')) return

    setSuccess('')
    setError('')

    try {
      await deleteArticle(id)
      setSuccess('Xóa article thành công')
      await load()
    } catch (deleteError) {
      setError(getApiMessage(deleteError, 'Không thể xóa article'))
    }
  }

  async function handleQuickCreateAuthor() {
    const name = String(quickAuthorForm.name || '').trim()
    const email = String(quickAuthorForm.email || '').trim()

    if (!name) {
      setError('Tên author không được trống')
      return
    }

    setQuickAuthorLoading(true)

    try {
      const created = await createAuthor({
        name,
        email: email || null,
      })

      const createdAuthorId = getRelationId(created?.data || created)
      await loadRelations()
      if (createdAuthorId) {
        setFormData((prev) => ({ ...prev, authorId: String(createdAuthorId) }))
      }
      setQuickAuthorForm({ name: '', email: '' })
      setShowAuthorModal(false)
      setSuccess('Đã tạo nhanh author cho article')
    } catch (quickError) {
      setError(getApiMessage(quickError, 'Không thể tạo nhanh author'))
    } finally {
      setQuickAuthorLoading(false)
    }
  }

  async function handleQuickCreateCategory() {
    const name = String(quickCategoryForm.name || '').trim()
    const slug = String(quickCategoryForm.slug || '').trim()
    const description = String(quickCategoryForm.description || '').trim()

    if (!name) {
      setError('Tên category không được trống')
      return
    }

    setQuickCategoryLoading(true)

    try {
      const payload = {
        name,
        description: description || null,
      }

      if (slug) payload.slug = slug

      const created = await createCategory(payload)
      const createdCategoryId = getRelationId(created?.data || created)
      await loadRelations()
      if (createdCategoryId) {
        setFormData((prev) => ({ ...prev, categoryId: String(createdCategoryId) }))
      }
      setQuickCategoryForm({ name: '', slug: '', description: '' })
      setShowCategoryModal(false)
      setSuccess('Đã tạo nhanh category cho article')
    } catch (quickError) {
      setError(getApiMessage(quickError, 'Không thể tạo nhanh category'))
    } finally {
      setQuickCategoryLoading(false)
    }
  }

  return (
    <CRow className='g-0'>
      <CCol xs={12}>
        <CCard className='mb-4 ai-card'>
          <CCardHeader>
            <strong>Bộ lọc</strong>
          </CCardHeader>
          <CCardBody>
            <CRow className='g-3 ai-form align-items-end'>
              <CCol lg={5} md={6}>
                <CFormInput
                  label='Từ khóa'
                  placeholder='Tìm theo tiêu đề, slug, mô tả, author, category...'
                  value={qDraft}
                  onChange={(event) => setQDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') applySearch()
                  }}
                />
              </CCol>
              <CCol lg={3} md={6}>
                <CFormSelect
                  label='Trạng thái'
                  value={status}
                  onChange={(event) => {
                    setPage(1)
                    setStatus(event.target.value)
                  }}
                >
                  <option value=''>Tất cả</option>
                  <option value='published'>Published</option>
                  <option value='draft'>Draft</option>
                </CFormSelect>
              </CCol>
              <CCol xs={12} className='d-flex justify-content-end gap-2'>
                <CButton color='primary' onClick={applySearch} disabled={loading}>Search</CButton>
                <CButton color='secondary' variant='outline' onClick={onReset} disabled={loading}>Reset</CButton>
              </CCol>
            </CRow>
          </CCardBody>
        </CCard>

        {success ? <CAlert color='success' className='mb-4'>{success}</CAlert> : null}
        {error ? <CAlert color='danger' className='mb-4'>{error}</CAlert> : null}

        <CCard className='ai-card'>
          <CCardHeader className='d-flex align-items-center justify-content-between gap-2 flex-wrap'>
            <div>
              <strong>Articles</strong>
            </div>
            <div className='d-flex align-items-center gap-3'>
              <div className='text-body-secondary small'>{fromToText}</div>
              <CButton color='secondary' variant='outline' onClick={() => {
                setImportUrl('')
                setImportError('')
                setShowImportModal(true)
              }} disabled={loading}>Nhập từ URL</CButton>
              <CButton color='warning' variant='outline' onClick={handleBatchMissingCovers} disabled={loading || batchCoverLoading || selectedArticleIds.length === 0}>
                {batchCoverLoading ? 'Đang bổ sung...' : 'Bổ sung Cover còn thiếu'}
              </CButton>
              <CButton color='success' onClick={openCreateModal} disabled={loading}>+ Thêm mới</CButton>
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
                <div className='article-management-list mb-3' role='list' aria-label='Danh sách bài viết'>
                  {rows.length === 0 ? (
                    <div className='article-management-list-empty text-center text-body-secondary'>Không có dữ liệu</div>
                  ) : rows.map((item, index) => {
                    const coverUrl = getMediaUrl(item.cover)
                    const displayDate = item.publicAt || null
                    const statusText = item.statusLabel || (item.publishedAt ? 'Published' : 'Draft')
                    const statusColor = item.publishedAt ? 'success' : 'secondary'
                    const articleKey = String(item.documentId || item.id || '')

                    return (
                      <article key={item.documentId || item.id} className='article-management-list-item' role='listitem'>
                        <div className='pt-1'>
                          <input
                            type='checkbox'
                            aria-label={`Chọn ${item.title || 'bài viết'}`}
                            checked={selectedArticleIds.includes(articleKey)}
                            onChange={(event) => setSelectedArticleIds((prev) => event.target.checked
                              ? Array.from(new Set([...prev, articleKey]))
                              : prev.filter((value) => value !== articleKey))}
                          />
                        </div>
                        <div className='article-management-list-thumb'>
                          {coverUrl ? (
                            <img
                              src={coverUrl}
                              alt={item.title || 'Article'}
                              className='article-management-list-thumb-image'
                            />
                          ) : (
                            <div className='article-management-list-thumb-placeholder' aria-label='Chưa có cover'>
                              <span aria-hidden='true'>🖼️</span>
                            </div>
                          )}
                        </div>

                        <div className='article-management-list-content'>
                          <div className='article-management-list-title-row'>
                            <div className='article-management-list-order text-body-secondary'>
                              #{(page - 1) * pageSize + index + 1}
                            </div>
                            <h3 className='article-management-list-title'>{item.title || '-'}</h3>
                          </div>

                          <div className='article-management-list-slug text-body-secondary small'>{item.slug || '-'}</div>

                          <div className='article-management-list-meta-row'>
                            <CBadge color={statusColor}>{statusText}</CBadge>
                            <span className='text-body-secondary'>Category: <strong className='text-body'>{item.category?.name || '-'}</strong></span>
                            <span className='text-body-secondary'>Author: <strong className='text-body'>{item.author?.name || '-'}</strong></span>
                          </div>

                          <div className='article-management-list-date-row text-body-secondary small'>
                            <span>Xuất bản: {formatReadableDateTime(displayDate)}</span>
                            <span>Cập nhật: {formatReadableDateTime(item.updatedAt)}</span>
                          </div>

                          <div className='article-management-list-actions'>
                            <CButton
                              size='sm'
                              color='info'
                              variant='outline'
                              title='Sửa bài viết'
                              aria-label='Sửa bài viết'
                              onClick={() => openEditModal(item)}
                            >
                              <span aria-hidden='true' className='me-1'>✏️</span>
                              Sửa
                            </CButton>
                            <CButton
                              size='sm'
                              color='danger'
                              variant='outline'
                              title='Xóa bài viết'
                              aria-label='Xóa bài viết'
                              onClick={() => handleDelete(item.documentId || item.id)}
                            >
                              <span aria-hidden='true' className='me-1'>🗑️</span>
                              Xóa
                            </CButton>
                          </div>
                        </div>
                      </article>
                    )
                  })}
                </div>

                <div className='d-flex flex-wrap justify-content-between align-items-center gap-2'>
                  <div className='d-flex align-items-center gap-2 ai-form'>
                    <span>Page size</span>
                    <CFormInput
                      type='number'
                      min='1'
                      step='1'
                      value={pageSize}
                      onChange={(event) => {
                        const nextValue = Number(event.target.value)
                        setPage(1)
                        setPageSize(Number.isInteger(nextValue) && nextValue > 0 ? nextValue : 10)
                      }}
                      style={{ width: 100 }}
                    />
                  </div>

                  <CPagination align='end' className='mb-0'>
                    <CPaginationItem disabled={page <= 1 || loading} onClick={() => setPage((prev) => Math.max(1, prev - 1))}>Trước</CPaginationItem>
                    {pages.map((item, index) => item === '...'
                      ? <CPaginationItem key={`dots-${index}`} disabled>…</CPaginationItem>
                      : <CPaginationItem key={item} active={item === page} disabled={loading} onClick={() => setPage(item)}>{item}</CPaginationItem>)}
                    <CPaginationItem disabled={page >= pageCount || loading} onClick={() => setPage((prev) => Math.min(pageCount, prev + 1))}>Sau</CPaginationItem>
                  </CPagination>
                </div>
              </>
            )}
          </CCardBody>
        </CCard>

        <CModal backdrop='static' visible={showModal} onClose={closeModal} size='xl'>
          <CModalHeader>
            <CModalTitle>{editingId ? 'Sửa article' : 'Thêm mới article'}</CModalTitle>
          </CModalHeader>
          <CModalBody>
            {detailLoading ? (
              <div className='d-flex align-items-center gap-2'>
                <CSpinner size='sm' />
                <span>Đang tải chi tiết article...</span>
              </div>
            ) : (
              <CForm>
                <CRow className='g-4'>
                  <CCol xs={12}>
                    <CCard className='border-0 shadow-sm'>
                      <CCardHeader>
                        <strong>Thông tin cơ bản</strong>
                      </CCardHeader>
                      <CCardBody>
                        <CRow className='g-3'>
                          <CCol md={8}>
                            <CFormLabel htmlFor='article-title'>Tiêu đề <span className='text-danger'>*</span></CFormLabel>
                            <CFormInput
                              id='article-title'
                              value={formData.title}
                              onChange={(event) => {
                                const nextTitle = event.target.value
                                setFormData((prev) => ({
                                  ...prev,
                                  title: nextTitle,
                                  slug: isSlugManuallyEdited ? prev.slug : slugifyVietnamese(nextTitle),
                                }))
                              }}
                              placeholder='Nhập tiêu đề bài viết'
                              disabled={formLoading}
                            />
                          </CCol>
                          <CCol md={4}>
                            <CFormLabel htmlFor='article-slug'>Slug</CFormLabel>
                            <CFormInput
                              id='article-slug'
                              value={formData.slug}
                              onChange={(event) => {
                                const nextSlug = slugifyVietnamese(event.target.value)
                                setFormData((prev) => ({ ...prev, slug: nextSlug }))
                                setIsSlugManuallyEdited(Boolean(nextSlug))
                              }}
                              placeholder='Để trống để tự sinh'
                              disabled={formLoading}
                            />
                          </CCol>
                          <CCol md={8}>
                            <CFormLabel htmlFor='article-description'>Mô tả ngắn</CFormLabel>
                            <CFormTextarea
                              id='article-description'
                              rows={3}
                              value={formData.description}
                              onChange={(event) => setFormData((prev) => ({ ...prev, description: event.target.value }))}
                              placeholder='Mô tả ngắn cho bài viết'
                              disabled={formLoading}
                            />
                          </CCol>
                          <CCol md={4}>
                            <CFormLabel htmlFor='article-public-at'>Ngày xuất bản</CFormLabel>
                            <CFormInput
                              id='article-public-at'
                              type='datetime-local'
                              value={formData.publicAt}
                              onChange={(event) => setFormData((prev) => ({ ...prev, publicAt: event.target.value }))}
                              disabled={formLoading}
                            />
                          </CCol>
                          <CCol md={4}>
                            <CFormLabel htmlFor='article-publish-state'>Trạng thái publish</CFormLabel>
                            <CFormSelect
                              id='article-publish-state'
                              value={formData.publishState}
                              onChange={(event) => setFormData((prev) => ({ ...prev, publishState: event.target.value }))}
                              disabled={formLoading}
                            >
                              <option value='draft'>Draft</option>
                              <option value='published'>Published</option>
                            </CFormSelect>
                            <div className='small text-body-secondary mt-2'>
                              {formData.publishState === 'published'
                                ? 'Article sẽ được publish ngay khi lưu.'
                                : 'Article được lưu ở trạng thái draft.'}
                            </div>
                          </CCol>
                          <CCol md={6}>
                            <CFormLabel htmlFor='article-seo-title'>SEO title</CFormLabel>
                            <CFormInput
                              id='article-seo-title'
                              value={formData.seoTitle}
                              onChange={(event) => setFormData((prev) => ({ ...prev, seoTitle: event.target.value }))}
                              placeholder='Tiêu đề SEO cho bài viết'
                              disabled={formLoading}
                            />
                          </CCol>
                          <CCol md={6}>
                            <CFormLabel htmlFor='article-seo-keywords'>SEO keywords</CFormLabel>
                            <CFormInput
                              id='article-seo-keywords'
                              value={formData.seoKeywords}
                              onChange={(event) => setFormData((prev) => ({ ...prev, seoKeywords: event.target.value }))}
                              placeholder='Từ khóa SEO, phân tách bằng dấu phẩy'
                              disabled={formLoading}
                            />
                          </CCol>
                          <CCol xs={12}>
                            <CFormLabel htmlFor='article-seo-description'>SEO description</CFormLabel>
                            <CFormTextarea
                              id='article-seo-description'
                              rows={3}
                              value={formData.seoDescription}
                              onChange={(event) => setFormData((prev) => ({ ...prev, seoDescription: event.target.value }))}
                              placeholder='Mô tả SEO cho bài viết'
                              disabled={formLoading}
                            />
                          </CCol>
                        </CRow>
                      </CCardBody>
                    </CCard>
                  </CCol>

                  <CCol lg={6}>
                    <CCard className='border-0 shadow-sm h-100'>
                      <CCardHeader className='d-flex align-items-center justify-content-between gap-2'>
                        <strong>Quan hệ</strong>
                        {relationsLoading ? <span className='small text-body-secondary'>Đang tải lựa chọn...</span> : null}
                      </CCardHeader>
                      <CCardBody>
                        <CRow className='g-3'>
                          <CCol xs={12}>
                            <div className='d-flex justify-content-between align-items-center mb-2 gap-2'>
                              <CFormLabel htmlFor='article-category' className='mb-0'>Category</CFormLabel>
                              <CButton size='sm' color='secondary' variant='outline' onClick={() => setShowCategoryModal(true)} disabled={formLoading || relationsLoading}>+ Tạo nhanh Category</CButton>
                            </div>
                            <CFormSelect
                              id='article-category'
                              value={formData.categoryId}
                              onChange={(event) => setFormData((prev) => ({ ...prev, categoryId: event.target.value }))}
                              disabled={formLoading || relationsLoading}
                            >
                              <option value=''>-- Chưa chọn category --</option>
                              {categories.map((item) => (
                                <option key={item.id} value={item.id}>{item.name || `Category #${item.id}`}</option>
                              ))}
                            </CFormSelect>
                          </CCol>
                          <CCol xs={12}>
                            <div className='d-flex justify-content-between align-items-center mb-2 gap-2'>
                              <CFormLabel htmlFor='article-author' className='mb-0'>Author</CFormLabel>
                              <CButton size='sm' color='secondary' variant='outline' onClick={() => setShowAuthorModal(true)} disabled={formLoading || relationsLoading}>+ Tạo nhanh Author</CButton>
                            </div>
                            <CFormSelect
                              id='article-author'
                              value={formData.authorId}
                              onChange={(event) => setFormData((prev) => ({ ...prev, authorId: event.target.value }))}
                              disabled={formLoading || relationsLoading}
                            >
                              <option value=''>-- Chưa chọn author --</option>
                              {authors.map((item) => (
                                <option key={item.id} value={item.id}>{item.name || `Author #${item.id}`}</option>
                              ))}
                            </CFormSelect>
                          </CCol>
                        </CRow>
                      </CCardBody>
                    </CCard>
                  </CCol>

                  <CCol lg={6}>
                    <CCard className='border-0 shadow-sm h-100'>
                      <CCardHeader>
                        <strong>Cover</strong>
                      </CCardHeader>
                      <CCardBody>
                        {coverPreviewUrl ? (
                          <div className='mb-3'>
                            <img
                              src={coverPreviewUrl}
                              alt={formData.title || 'Cover'}
                              style={{ width: '100%', maxHeight: 260, objectFit: 'cover', borderRadius: 16 }}
                            />
                          </div>
                        ) : null}

                        {coverState.pendingFile ? (
                          <div className='mb-3 small text-body-secondary'>
                            Sẽ upload cover mới: {coverState.pendingFile.name}
                          </div>
                        ) : null}

                        {!coverPreviewUrl && !coverState.pendingFile ? (
                          <div className='mb-3 text-body-secondary small'>Chưa có cover</div>
                        ) : null}

                        <CButton size='sm' color='primary' onClick={() => setShowCoverPicker(true)} disabled={formLoading}>
                          Chọn ảnh Cover
                        </CButton>
                        <CButton size='sm' color='secondary' variant='outline' className='ms-2' onClick={handleGetFirstArticleImage} disabled={formLoading}>
                          Lấy ảnh đầu tiên trong bài
                        </CButton>

                        <div className='d-flex gap-2 mt-3'>
                          <CButton
                            size='sm'
                            color='secondary'
                            variant='outline'
                            onClick={() => setCoverState((prev) => ({
                              ...prev,
                              pendingFile: null,
                              changed: prev.importedFileAssetId ? false : (prev.changed || Boolean(prev.current)),
                            }))}
                            disabled={formLoading || !coverState.pendingFile}
                          >
                            Bỏ file mới chọn
                          </CButton>
                          <CButton
                            size='sm'
                            color='danger'
                            variant='outline'
                            onClick={() => setCoverState({ current: null, pendingFile: null, changed: true, importedFileAssetId: null })}
                            disabled={formLoading || (!coverState.current && !coverState.pendingFile)}
                          >
                            Gỡ cover
                          </CButton>
                        </div>
                      </CCardBody>
                    </CCard>
                  </CCol>

                  <CCol lg={6}>
                    <CCard className='border-0 shadow-sm h-100'>
                      <CCardHeader>
                        <strong>SEO image</strong>
                      </CCardHeader>
                      <CCardBody>
                        {seoImagePreviewUrl ? (
                          <div className='mb-3'>
                            <img
                              src={seoImagePreviewUrl}
                              alt={formData.seoTitle || formData.title || 'SEO image'}
                              style={{ width: '100%', maxHeight: 260, objectFit: 'cover', borderRadius: 16 }}
                            />
                          </div>
                        ) : null}

                        {seoImageState.pendingFile ? (
                          <div className='mb-3 small text-body-secondary'>
                            Sẽ upload SEO image mới: {seoImageState.pendingFile.name}
                          </div>
                        ) : null}

                        {!seoImagePreviewUrl && !seoImageState.pendingFile ? (
                          <div className='mb-3 text-body-secondary small'>Chưa có SEO image</div>
                        ) : null}

                        <CButton size='sm' color='primary' onClick={() => setShowSeoPicker(true)} disabled={formLoading}>
                          Chọn ảnh SEO
                        </CButton>

                        <div className='d-flex gap-2 mt-3'>
                          <CButton
                            size='sm'
                            color='secondary'
                            variant='outline'
                            onClick={() => setSeoImageState((prev) => ({ ...prev, pendingFile: null, changed: prev.changed || Boolean(prev.current) }))}
                            disabled={formLoading || !seoImageState.pendingFile}
                          >
                            Bỏ file mới chọn
                          </CButton>
                          <CButton
                            size='sm'
                            color='danger'
                            variant='outline'
                            onClick={() => setSeoImageState({ current: null, pendingFile: null, changed: true })}
                            disabled={formLoading || (!seoImageState.current && !seoImageState.pendingFile)}
                          >
                            Gỡ SEO image
                          </CButton>
                        </div>
                      </CCardBody>
                    </CCard>
                  </CCol>

                  <CCol xs={12}>
                    <CCard className='border-0 shadow-sm'>
                      <CCardHeader className='d-flex align-items-center justify-content-between gap-2 flex-wrap'>
                        <strong>Blocks</strong>
                        <div className='d-flex gap-2 flex-wrap'>
                          {BLOCK_TYPES.map((item) => (
                            <CButton key={item.value} size='sm' color='secondary' variant='outline' onClick={() => addBlock(item.value)} disabled={formLoading}>
                              + {item.label}
                            </CButton>
                          ))}
                        </div>
                      </CCardHeader>
                      <CCardBody>
                        {formData.blocks.length === 0 ? (
                          <div className='text-body-secondary'>Chưa có block nào. Hãy thêm ít nhất một thành phần nội dung.</div>
                        ) : (
                          <div className='d-flex flex-column gap-3'>
                            {formData.blocks.map((block, index) => (
                              <CCard key={block.localId} className='border'>
                                <CCardHeader className='d-flex justify-content-between align-items-center gap-2 flex-wrap'>
                                  <div>
                                    <strong>#{index + 1} - {getBlockLabel(block.__component)}</strong>
                                  </div>
                                  <div className='d-flex gap-2'>
                                    <CButton size='sm' color='secondary' variant='outline' onClick={() => moveBlock(block.localId, 'up')} disabled={index === 0 || formLoading}>Lên</CButton>
                                    <CButton size='sm' color='secondary' variant='outline' onClick={() => moveBlock(block.localId, 'down')} disabled={index === formData.blocks.length - 1 || formLoading}>Xuống</CButton>
                                    <CButton size='sm' color='danger' variant='outline' onClick={() => removeBlock(block.localId)} disabled={formLoading}>Xóa block</CButton>
                                  </div>
                                </CCardHeader>
                                <CCardBody>
                                  {block.__component === 'shared.rich-text' ? (
                                    <SimpleHtmlEditor
                                      label='Nội dung HTML'
                                      rows={12}
                                      value={block.body}
                                      onChange={(nextValue) => updateBlock(block.localId, (current) => ({ ...current, body: nextValue }))}
                                      placeholder='<p>Nhập nội dung bài viết...</p><h2>Tiêu đề nhỏ</h2><ul><li>Ý chính</li></ul>'
                                      disabled={formLoading}
                                      onAiEdit={() => openAiEditor(block.localId)}
                                      aiEditing={aiLoading && aiBlockId === block.localId}
                                    />
                                  ) : null}

                                  {block.__component === 'shared.quote' ? (
                                    <CRow className='g-3'>
                                      <CCol md={4}>
                                        <CFormLabel htmlFor={`${block.localId}-title`}>Tiêu đề quote</CFormLabel>
                                        <CFormInput
                                          id={`${block.localId}-title`}
                                          value={block.title}
                                          onChange={(event) => updateBlock(block.localId, (current) => ({ ...current, title: event.target.value }))}
                                          placeholder='Ví dụ: Câu nói nổi bật'
                                          disabled={formLoading}
                                        />
                                      </CCol>
                                      <CCol md={8}>
                                        <CFormLabel htmlFor={`${block.localId}-quote-body`}>Nội dung quote</CFormLabel>
                                        <CFormTextarea
                                          id={`${block.localId}-quote-body`}
                                          rows={4}
                                          value={block.body}
                                          onChange={(event) => updateBlock(block.localId, (current) => ({ ...current, body: event.target.value }))}
                                          placeholder='Nhập nội dung quote'
                                          disabled={formLoading}
                                        />
                                      </CCol>
                                    </CRow>
                                  ) : null}

                                  {block.__component === 'shared.media' ? (
                                    <>
                                      {getMediaUrl(block.file) ? (
                                        <div className='mb-3'>
                                          <img
                                            src={getMediaUrl(block.file)}
                                            alt={getFileLabel(block.file, 'Media block')}
                                            style={{ width: '100%', maxHeight: 240, objectFit: 'cover', borderRadius: 12 }}
                                          />
                                        </div>
                                      ) : null}
                                      {block.pendingFile ? (
                                        <div className='mb-2 small text-body-secondary'>Sẽ upload: {block.pendingFile.name}</div>
                                      ) : null}
                                      {!getMediaUrl(block.file) && !block.pendingFile ? (
                                        <div className='mb-2 small text-body-secondary'>Block này chưa có media</div>
                                      ) : null}
                                      <CFormInput
                                        type='file'
                                        accept='image/*,video/*,.pdf,.doc,.docx'
                                        onChange={(event) => {
                                          const nextFile = event.target.files?.[0] || null
                                          updateBlock(block.localId, (current) => ({ ...current, pendingFile: nextFile }))
                                        }}
                                        disabled={formLoading}
                                      />
                                      <div className='d-flex gap-2 mt-3'>
                                        <CButton
                                          size='sm'
                                          color='secondary'
                                          variant='outline'
                                          onClick={() => updateBlock(block.localId, (current) => ({ ...current, pendingFile: null }))}
                                          disabled={formLoading || !block.pendingFile}
                                        >
                                          Bỏ file mới chọn
                                        </CButton>
                                        <CButton
                                          size='sm'
                                          color='danger'
                                          variant='outline'
                                          onClick={() => updateBlock(block.localId, (current) => ({ ...current, file: null, pendingFile: null }))}
                                          disabled={formLoading || (!block.file && !block.pendingFile)}
                                        >
                                          Gỡ media
                                        </CButton>
                                      </div>
                                    </>
                                  ) : null}

                                  {block.__component === 'shared.slider' ? (
                                    <>
                                      <div className='mb-3'>
                                        <div className='fw-semibold mb-2'>Ảnh hiện có</div>
                                        {Array.isArray(block.files) && block.files.length > 0 ? (
                                          <div className='d-flex flex-column gap-2'>
                                            {block.files.map((file, fileIndex) => (
                                              <div key={`${block.localId}-file-${getRelationId(file) || fileIndex}`} className='d-flex align-items-center justify-content-between gap-2 border rounded px-3 py-2'>
                                                <div className='d-flex align-items-center gap-2'>
                                                  {getMediaUrl(file) ? (
                                                    <img
                                                      src={getMediaUrl(file)}
                                                      alt={getFileLabel(file, `Slide ${fileIndex + 1}`)}
                                                      style={{ width: 48, height: 48, borderRadius: 10, objectFit: 'cover' }}
                                                    />
                                                  ) : null}
                                                  <span>{getFileLabel(file, `Slide ${fileIndex + 1}`)}</span>
                                                </div>
                                                <CButton
                                                  size='sm'
                                                  color='danger'
                                                  variant='outline'
                                                  onClick={() => updateBlock(block.localId, (current) => ({
                                                    ...current,
                                                    files: current.files.filter((item) => String(getRelationId(item)) !== String(getRelationId(file))),
                                                  }))}
                                                  disabled={formLoading}
                                                >
                                                  Gỡ
                                                </CButton>
                                              </div>
                                            ))}
                                          </div>
                                        ) : (
                                          <div className='small text-body-secondary'>Chưa có ảnh nào trong slider</div>
                                        )}
                                      </div>

                                      {Array.isArray(block.pendingFiles) && block.pendingFiles.length > 0 ? (
                                        <div className='mb-3'>
                                          <div className='fw-semibold mb-2'>Ảnh sẽ upload</div>
                                          <div className='small text-body-secondary'>
                                            {block.pendingFiles.map((file) => file.name).join(', ')}
                                          </div>
                                        </div>
                                      ) : null}

                                      <CFormInput
                                        type='file'
                                        accept='image/*'
                                        multiple
                                        onChange={(event) => {
                                          const nextFiles = Array.from(event.target.files || [])
                                          updateBlock(block.localId, (current) => ({ ...current, pendingFiles: nextFiles }))
                                        }}
                                        disabled={formLoading}
                                      />
                                      <div className='d-flex gap-2 mt-3'>
                                        <CButton
                                          size='sm'
                                          color='secondary'
                                          variant='outline'
                                          onClick={() => updateBlock(block.localId, (current) => ({ ...current, pendingFiles: [] }))}
                                          disabled={formLoading || !block.pendingFiles?.length}
                                        >
                                          Bỏ danh sách ảnh mới
                                        </CButton>
                                      </div>
                                    </>
                                  ) : null}
                                </CCardBody>
                              </CCard>
                            ))}
                          </div>
                        )}
                      </CCardBody>
                    </CCard>
                  </CCol>
                </CRow>
              </CForm>
            )}
          </CModalBody>
          <CModalFooter>
            <CButton color='secondary' variant='outline' onClick={closeModal} disabled={formLoading}>Đóng</CButton>
            <CButton color='primary' onClick={handleSubmit} disabled={formLoading || detailLoading}>
              {formLoading ? 'Đang lưu...' : editingId ? 'Lưu thay đổi' : 'Tạo article'}
            </CButton>
          </CModalFooter>
        </CModal>

        <CModal backdrop='static' visible={showImportModal} onClose={() => setShowImportModal(false)} size='lg'>
          <CModalHeader>
            <CModalTitle>Nhập Article từ URL</CModalTitle>
          </CModalHeader>
          <CModalBody>
            {importError ? <CAlert color='warning' className='mb-3'>{importError}</CAlert> : null}
            <CFormLabel htmlFor='article-import-url'>URL bài viết</CFormLabel>
            <CFormInput
              id='article-import-url'
              value={importUrl}
              onChange={(event) => setImportUrl(event.target.value)}
              placeholder='https://...'
              disabled={importLoading}
            />
            {importLoading ? (
              <div className='d-flex align-items-center gap-2 mt-3'>
                <CSpinner size='sm' />
                <span>Đang lấy và xử lý Article...</span>
              </div>
            ) : null}
          </CModalBody>
          <CModalFooter>
            <CButton color='secondary' variant='outline' onClick={() => setShowImportModal(false)} disabled={importLoading}>Đóng</CButton>
            <CButton color='primary' onClick={handleImportArticle} disabled={importLoading}>Lấy bài viết</CButton>
          </CModalFooter>
        </CModal>

        <CModal backdrop='static' visible={showAiModal} onClose={() => setShowAiModal(false)} size='xl'>
          <CModalHeader>
            <CModalTitle>AI biên tập</CModalTitle>
          </CModalHeader>
          <CModalBody>
            {aiError ? <CAlert color='warning' className='mb-3'>{aiError}</CAlert> : null}
            <CRow className='g-3'>
              <CCol md={4}>
                <CFormLabel htmlFor='article-ai-mode'>Chế độ</CFormLabel>
                <CFormSelect
                  id='article-ai-mode'
                  value={aiMode}
                  onChange={(event) => setAiMode(event.target.value)}
                  disabled={aiLoading}
                >
                  <option value='layout'>Trình bày đẹp, giữ nguyên câu chữ</option>
                  <option value='rewrite'>Biên tập câu chữ và cách trình bày</option>
                  <option value='custom'>Biên tập theo yêu cầu riêng</option>
                </CFormSelect>
              </CCol>
              <CCol md={8}>
                <CFormLabel htmlFor='article-ai-instruction'>Yêu cầu bổ sung</CFormLabel>
                <CFormTextarea
                  id='article-ai-instruction'
                  rows={3}
                  value={aiInstruction}
                  onChange={(event) => setAiInstruction(event.target.value)}
                  placeholder='Ví dụ: Rút gọn đoạn mở đầu, giữ nguyên tiêu đề và bảng'
                  disabled={aiLoading}
                />
              </CCol>
              {aiDraftHtml ? (
                <CCol xs={12}>
                  <CFormLabel htmlFor='article-ai-preview'>Kết quả xem trước</CFormLabel>
                  <CFormTextarea
                    id='article-ai-preview'
                    rows={16}
                    value={aiDraftHtml}
                    readOnly
                  />
                </CCol>
              ) : null}
            </CRow>
            {aiLoading ? (
              <div className='d-flex align-items-center gap-2 mt-3'>
                <CSpinner size='sm' />
                <span>Đang biên tập...</span>
              </div>
            ) : null}
          </CModalBody>
          <CModalFooter>
            <CButton color='secondary' variant='outline' onClick={() => setShowAiModal(false)} disabled={aiLoading}>Hủy</CButton>
            {aiDraftHtml ? (
              <CButton color='secondary' variant='outline' onClick={runAiEdit} disabled={aiLoading}>AI làm lại</CButton>
            ) : null}
            {!aiDraftHtml ? (
              <CButton color='primary' onClick={runAiEdit} disabled={aiLoading}>Thực hiện</CButton>
            ) : (
              <CButton color='primary' onClick={applyAiResult} disabled={aiLoading}>Áp dụng kết quả</CButton>
            )}
          </CModalFooter>
        </CModal>

        <CModal backdrop='static' visible={showAuthorModal} onClose={() => setShowAuthorModal(false)}>
          <CModalHeader>
            <CModalTitle>Tạo nhanh Author</CModalTitle>
          </CModalHeader>
          <CModalBody>
            <CRow className='g-3'>
              <CCol xs={12}>
                <CFormLabel htmlFor='quick-author-name'>Tên author <span className='text-danger'>*</span></CFormLabel>
                <CFormInput
                  id='quick-author-name'
                  value={quickAuthorForm.name}
                  onChange={(event) => setQuickAuthorForm((prev) => ({ ...prev, name: event.target.value }))}
                  placeholder='Nhập tên author'
                  disabled={quickAuthorLoading}
                />
              </CCol>
              <CCol xs={12}>
                <CFormLabel htmlFor='quick-author-email'>Email</CFormLabel>
                <CFormInput
                  id='quick-author-email'
                  value={quickAuthorForm.email}
                  onChange={(event) => setQuickAuthorForm((prev) => ({ ...prev, email: event.target.value }))}
                  placeholder='Nhập email author'
                  disabled={quickAuthorLoading}
                />
              </CCol>
            </CRow>
          </CModalBody>
          <CModalFooter>
            <CButton color='secondary' variant='outline' onClick={() => setShowAuthorModal(false)} disabled={quickAuthorLoading}>Đóng</CButton>
            <CButton color='primary' onClick={handleQuickCreateAuthor} disabled={quickAuthorLoading}>{quickAuthorLoading ? 'Đang tạo...' : 'Tạo author'}</CButton>
          </CModalFooter>
        </CModal>

        <TenantImagePicker
          visible={showCoverPicker}
          onClose={() => setShowCoverPicker(false)}
          onSelect={applyCoverSelection}
          title='Chọn ảnh Cover'
          contextImages={extractContextImages(formData.blocks)}
        />

        <TenantImagePicker
          visible={showSeoPicker}
          onClose={() => setShowSeoPicker(false)}
          onSelect={applySeoSelection}
          title='Chọn ảnh SEO'
          contextImages={extractContextImages(formData.blocks)}
        />

        <CModal backdrop='static' visible={showCategoryModal} onClose={() => setShowCategoryModal(false)}>
          <CModalHeader>
            <CModalTitle>Tạo nhanh Category</CModalTitle>
          </CModalHeader>
          <CModalBody>
            <CRow className='g-3'>
              <CCol xs={12}>
                <CFormLabel htmlFor='quick-category-name'>Tên category <span className='text-danger'>*</span></CFormLabel>
                <CFormInput
                  id='quick-category-name'
                  value={quickCategoryForm.name}
                  onChange={(event) => setQuickCategoryForm((prev) => ({ ...prev, name: event.target.value }))}
                  placeholder='Nhập tên category'
                  disabled={quickCategoryLoading}
                />
              </CCol>
              <CCol xs={12}>
                <CFormLabel htmlFor='quick-category-slug'>Slug</CFormLabel>
                <CFormInput
                  id='quick-category-slug'
                  value={quickCategoryForm.slug}
                  onChange={(event) => setQuickCategoryForm((prev) => ({ ...prev, slug: event.target.value }))}
                  placeholder='Để trống để tự sinh'
                  disabled={quickCategoryLoading}
                />
              </CCol>
              <CCol xs={12}>
                <CFormLabel htmlFor='quick-category-description'>Mô tả</CFormLabel>
                <CFormTextarea
                  id='quick-category-description'
                  rows={4}
                  value={quickCategoryForm.description}
                  onChange={(event) => setQuickCategoryForm((prev) => ({ ...prev, description: event.target.value }))}
                  placeholder='Nhập mô tả category'
                  disabled={quickCategoryLoading}
                />
              </CCol>
            </CRow>
          </CModalBody>
          <CModalFooter>
            <CButton color='secondary' variant='outline' onClick={() => setShowCategoryModal(false)} disabled={quickCategoryLoading}>Đóng</CButton>
            <CButton color='primary' onClick={handleQuickCreateCategory} disabled={quickCategoryLoading}>{quickCategoryLoading ? 'Đang tạo...' : 'Tạo category'}</CButton>
          </CModalFooter>
        </CModal>
      </CCol>
    </CRow>
  )
}