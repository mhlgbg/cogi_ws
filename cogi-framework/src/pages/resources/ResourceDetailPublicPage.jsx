import { useEffect, useState } from 'react'
import { CAlert, CCard, CCardBody, CCol, CRow, CSpinner } from '@coreui/react'
import { Link, useParams } from 'react-router-dom'
import { getPublicResource } from '../../modules/content-management/services/resourceService'
import { buildProtectedFileUrl } from '../../utils/mediaUrl'
import { buildTenantUrl } from '../../utils/tenantRouting'
import useTenantPageTitle from '../../utils/useTenantPageTitle'

function sanitizeHtml(value) {
  const source = String(value || '')
  if (!source || typeof document === 'undefined') return ''
  const root = new DOMParser().parseFromString(source, 'text/html')
  root.querySelectorAll('script,style,iframe,object,embed,link,meta,base').forEach((node) => node.remove())
  root.querySelectorAll('*').forEach((element) => {
    Array.from(element.attributes).forEach((attribute) => {
      if (attribute.name.toLowerCase().startsWith('on')) element.removeAttribute(attribute.name)
      if (['href', 'src'].includes(attribute.name.toLowerCase()) && /^javascript:/i.test(attribute.value.trim())) element.removeAttribute(attribute.name)
    })
  })
  return root.body.innerHTML
}

function formatDate(value) {
  if (!value) return ''
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('vi-VN')
}

function getFileUrl(file) {
  return file?.resolvedUrl || buildProtectedFileUrl({
    fileAssetId: file?.id,
    storageProvider: file?.provider,
    url: file?.url,
  }) || ''
}

export default function ResourceDetailPublicPage() {
  const { tenantCode, resourceSlug } = useParams()
  const [resource, setResource] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  useTenantPageTitle(resource?.title || 'Tài nguyên')

  useEffect(() => {
    let active = true
    setLoading(true)
    getPublicResource(resourceSlug)
      .then((item) => { if (active) setResource(item) })
      .catch((requestError) => { if (active) setError(requestError?.response?.data?.error?.message || requestError?.message || 'Không tải được tài nguyên') })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [resourceSlug])

  if (loading) return <div className='d-flex gap-2 align-items-center py-5'><CSpinner size='sm' />Đang tải...</div>
  if (error) return <CAlert color='danger'>{error}</CAlert>
  if (!resource) return <CAlert color='secondary'>Không tìm thấy tài nguyên.</CAlert>

  return (
    <CRow className='py-4'>
      <CCol lg={10} xl={9} className='mx-auto'>
        <div className='mb-3'><Link to={buildTenantUrl(tenantCode, '/tai-nguyen')}>← Tất cả tài nguyên</Link></div>
        <CCard>
          <CCardBody>
            <h1 className='h3'>{resource.title}</h1>
            <div className='d-flex gap-3 flex-wrap text-body-secondary mb-4'>
              {resource.documentNumber ? <span>Số hiệu: {resource.documentNumber}</span> : null}
              {resource.issuingAuthority ? <span>Đơn vị ban hành: {resource.issuingAuthority}</span> : null}
              {resource.issuedDate ? <span>Ngày ban hành: {formatDate(resource.issuedDate)}</span> : null}
              {resource.publicAt ? <span>Ngày công bố: {formatDate(resource.publicAt)}</span> : null}
            </div>
            {resource.description ? <div className='mb-4 resource-description' dangerouslySetInnerHTML={{ __html: sanitizeHtml(resource.description) }} /> : null}
            <h2 className='h5'>Tệp đính kèm</h2>
            <div className='d-grid gap-2 mb-4'>
              {(resource.files || []).map((file) => (
                <div key={file.id} className='border rounded p-3 d-flex justify-content-between align-items-center gap-3 flex-wrap'>
                  <div><strong>{file.originalName || file.fileName}</strong><div className='small text-body-secondary'>{file.mimeType || 'File'}{file.size ? ` • ${Number(file.size).toLocaleString()} bytes` : ''}</div></div>
                  <a className='btn btn-primary btn-sm' href={getFileUrl(file)} target='_blank' rel='noreferrer'>Xem / tải xuống</a>
                </div>
              ))}
              {(resource.files || []).length === 0 ? <div className='text-body-secondary'>Không có file đính kèm.</div> : null}
            </div>
            {resource.externalUrl ? <a className='btn btn-outline-primary' href={resource.externalUrl} target='_blank' rel='noreferrer'>Mở liên kết ngoài</a> : null}
          </CCardBody>
        </CCard>
      </CCol>
    </CRow>
  )
}
