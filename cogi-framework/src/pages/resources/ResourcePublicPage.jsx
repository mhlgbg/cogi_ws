import { useEffect, useMemo, useState } from 'react'
import { CAlert, CButton, CCard, CCardBody, CCol, CFormInput, CFormSelect, CRow, CSpinner } from '@coreui/react'
import { Link, useParams } from 'react-router-dom'
import { buildTenantUrl } from '../../utils/tenantRouting'
import { getPublicResourceCategories, getPublicResources } from '../../modules/content-management/services/resourceService'
import { buildProtectedFileUrl } from '../../utils/mediaUrl'
import useTenantPageTitle from '../../utils/useTenantPageTitle'

function flatten(nodes, output = []) {
  for (const node of nodes || []) {
    output.push(node)
    flatten(node.children || [], output)
  }
  return output
}

function fileUrl(file) {
  return file?.resolvedUrl || buildProtectedFileUrl({
    fileAssetId: file?.id,
    storageProvider: file?.provider,
    url: file?.url,
  }) || ''
}

function fileIcon(file) {
  const mime = String(file?.mimeType || '').toLowerCase()
  if (mime.includes('pdf')) return 'PDF'
  if (mime.startsWith('image/')) return 'ẢNH'
  if (mime.includes('word')) return 'DOC'
  if (mime.includes('sheet') || mime.includes('excel')) return 'XLS'
  if (mime.includes('presentation') || mime.includes('powerpoint')) return 'PPT'
  if (mime.includes('zip') || mime.includes('compressed')) return 'ZIP'
  return 'FILE'
}

function formatDate(value) {
  if (!value) return ''
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('vi-VN')
}

export default function ResourcePublicPage() {
  const { tenantCode, categorySlug } = useParams()
  const [loading, setLoading] = useState(false)
  const [categories, setCategories] = useState([])
  const [resources, setResources] = useState([])
  const [meta, setMeta] = useState(null)
  const [q, setQ] = useState('')
  const [qDraft, setQDraft] = useState('')
  const [year, setYear] = useState('')
  const [fileType, setFileType] = useState('')
  const [page, setPage] = useState(1)
  const [error, setError] = useState('')

  useTenantPageTitle('Tài nguyên')
  const flatCategories = useMemo(() => flatten(categories), [categories])
  const activeCategory = useMemo(
    () => flatCategories.find((item) => String(item.slug || '') === String(categorySlug || '')),
    [categorySlug, flatCategories],
  )

  useEffect(() => {
    let active = true
    async function load() {
      setLoading(true)
      setError('')
      try {
        const [categoryResult, resourceResult] = await Promise.all([
          getPublicResourceCategories(),
          getPublicResources({
            page,
            pageSize: 20,
            q: q || undefined,
            categorySlug: categorySlug || undefined,
            year: year || undefined,
            fileType: fileType || undefined,
          }),
        ])
        if (!active) return
        setCategories(categoryResult?.data || [])
        setResources(resourceResult?.data || [])
        setMeta(resourceResult?.meta || null)
      } catch (requestError) {
        if (!active) return
        setResources([])
        setError(requestError?.response?.data?.error?.message || requestError?.message || 'Không tải được tài nguyên')
      } finally {
        if (active) setLoading(false)
      }
    }
    load()
    return () => { active = false }
  }, [categorySlug, fileType, page, q, year])

  const categoryLink = (slug = '') => buildTenantUrl(tenantCode, slug ? `/tai-nguyen/${slug}` : '/tai-nguyen')
  const years = useMemo(() => {
    const values = new Set()
    resources.forEach((resource) => {
      const date = new Date(resource.issuedDate || resource.publicAt)
      if (!Number.isNaN(date.getTime())) values.add(String(date.getFullYear()))
    })
    return Array.from(values).sort((a, b) => Number(b) - Number(a))
  }, [resources])

  return (
    <div className='py-4'>
      <CRow className='g-4'>
        <CCol lg={3}>
          <CCard>
            <CCardBody>
              <h5>Danh mục tài nguyên</h5>
              <div className='d-grid gap-2 mt-3'>
                <Link className={`btn text-start ${categorySlug ? 'btn-outline-secondary' : 'btn-primary'}`} to={categoryLink()}>Tất cả</Link>
                {flatCategories.map((category) => (
                  <Link
                    key={category.id}
                    className={`btn text-start ${category.slug === categorySlug ? 'btn-primary' : 'btn-outline-secondary'}`}
                    to={categoryLink(category.slug)}
                  >
                    {category.name}
                  </Link>
                ))}
              </div>
            </CCardBody>
          </CCard>
        </CCol>
        <CCol lg={9}>
          <CCard className='mb-4'>
            <CCardBody>
              <h2 className='h4 mb-3'>{activeCategory?.name || 'Kho tài nguyên'}</h2>
              {activeCategory?.description ? <p className='text-body-secondary'>{activeCategory.description}</p> : null}
              <CRow className='g-2 align-items-end'>
                <CCol md={6}><CFormInput label='Tìm tài nguyên' value={qDraft} onChange={(e) => setQDraft(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (setPage(1), setQ(qDraft.trim()))} /></CCol>
                <CCol md={2}><CFormSelect label='Năm' value={year} onChange={(e) => { setPage(1); setYear(e.target.value) }}><option value=''>Tất cả</option>{years.map((item) => <option key={item}>{item}</option>)}</CFormSelect></CCol>
                <CCol md={2}><CFormSelect label='Loại file' value={fileType} onChange={(e) => { setPage(1); setFileType(e.target.value) }}><option value=''>Tất cả</option><option value='pdf'>PDF</option><option value='image'>Hình ảnh</option><option value='office'>Office</option><option value='archive'>Nén</option></CFormSelect></CCol>
                <CCol md={2}><CButton className='w-100' color='primary' onClick={() => { setPage(1); setQ(qDraft.trim()) }}>Tìm</CButton></CCol>
              </CRow>
            </CCardBody>
          </CCard>

          {error ? <CAlert color='danger'>{error}</CAlert> : null}
          {loading ? <div className='d-flex gap-2 align-items-center py-4'><CSpinner size='sm' />Đang tải...</div> : null}
          <div className='d-grid gap-3'>
            {!loading && resources.length === 0 ? <CAlert color='secondary'>Chưa có tài nguyên.</CAlert> : null}
            {resources.map((resource) => (
              <CCard key={resource.documentId || resource.id}>
                <CCardBody>
                  <div className='d-flex justify-content-between gap-3 flex-wrap'>
                    <div className='flex-grow-1'>
                      <Link className='h5 text-decoration-none' to={buildTenantUrl(tenantCode, `/tai-nguyen/${resource.category?.slug || categorySlug || 'all'}/${resource.slug}`)}>
                        {resource.title}
                      </Link>
                      <div className='small text-body-secondary mt-1'>
                        {[resource.documentNumber, resource.issuingAuthority, formatDate(resource.issuedDate)].filter(Boolean).join(' • ')}
                      </div>
                    </div>
                    <div className='d-flex gap-2 flex-wrap align-items-start'>
                      {(resource.files || []).map((file) => (
                        <a key={file.id} className='btn btn-sm btn-outline-primary' href={fileUrl(file)} target='_blank' rel='noreferrer'>
                          {fileIcon(file)} · {file.originalName || 'Mở file'}
                        </a>
                      ))}
                      {resource.externalUrl ? <a className='btn btn-sm btn-primary' href={resource.externalUrl} target='_blank' rel='noreferrer'>Liên kết ngoài</a> : null}
                    </div>
                  </div>
                </CCardBody>
              </CCard>
            ))}
          </div>
          <div className='d-flex justify-content-between align-items-center mt-4'>
            <span>{meta?.pagination?.total ?? resources.length} tài nguyên</span>
            <div className='d-flex gap-2'>
              <CButton size='sm' variant='outline' color='secondary' disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>Trước</CButton>
              <span className='px-2 py-1'>{page}/{meta?.pagination?.pageCount || 1}</span>
              <CButton size='sm' variant='outline' color='secondary' disabled={page >= (meta?.pagination?.pageCount || 1)} onClick={() => setPage((value) => value + 1)}>Sau</CButton>
            </div>
          </div>
        </CCol>
      </CRow>
    </div>
  )
}
