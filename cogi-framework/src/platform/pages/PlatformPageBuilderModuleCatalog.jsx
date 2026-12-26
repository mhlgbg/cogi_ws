import { useEffect, useMemo, useState } from 'react'
import {
  CAlert,
  CBadge,
  CButton,
  CCard,
  CCardBody,
  CCardHeader,
  CCol,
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
import { useNavigate } from 'react-router-dom'
import { getApiMessage, getPlatformPageBuilderModuleCatalog, getPlatformPageBuilderModuleCatalogDetail } from '../services/platformApi'

export default function PlatformPageBuilderModuleCatalog() {
  const navigate = useNavigate()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [rows, setRows] = useState([])
  const [q, setQ] = useState('')
  const [group, setGroup] = useState('')
  const [detail, setDetail] = useState(null)
  const [detailLoading, setDetailLoading] = useState(false)

  async function load() {
    setLoading(true)
    setError('')
    try {
      const result = await getPlatformPageBuilderModuleCatalog({
        q: q.trim() || undefined,
        group: group || undefined,
      })
      setRows(result.data)
    } catch (requestError) {
      setRows([])
      setError(getApiMessage(requestError, 'Không tải được danh mục Page Builder Module'))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
  }, [])

  const groups = useMemo(() => Array.from(new Set(rows.map((item) => item.group).filter(Boolean))).sort(), [rows])

  async function openDetail(row) {
    setDetailLoading(true)
    setDetail(null)
    setError('')
    try {
      setDetail(await getPlatformPageBuilderModuleCatalogDetail(row.code))
    } catch (requestError) {
      setError(getApiMessage(requestError, 'Không tải được chi tiết Module'))
    } finally {
      setDetailLoading(false)
    }
  }

  return (
    <div className='container-fluid py-4'>
      <CCard className='border-0 shadow-sm'>
        <CCardHeader><strong>Danh mục Page Builder Module</strong></CCardHeader>
        <CCardBody>
          {error ? <CAlert color='danger'>{error}</CAlert> : null}
          <CRow className='g-3 mb-3 align-items-end'>
            <CCol md={5}>
              <CFormLabel>Tìm kiếm</CFormLabel>
              <CFormInput value={q} onChange={(event) => setQ(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && load()} placeholder='Tên, code hoặc mô tả...' />
            </CCol>
            <CCol md={4}>
              <CFormLabel>Nhóm module</CFormLabel>
              <CFormSelect value={group} onChange={(event) => setGroup(event.target.value)}>
                <option value=''>Tất cả nhóm</option>
                {groups.map((item) => <option key={item} value={item}>{item}</option>)}
              </CFormSelect>
            </CCol>
            <CCol md={3} className='d-flex justify-content-end'>
              <CButton color='primary' onClick={load} disabled={loading}>Tìm</CButton>
            </CCol>
          </CRow>

          {loading ? (
            <div className='d-flex align-items-center gap-2 py-4'><CSpinner size='sm' />Đang tải...</div>
          ) : (
            <CTable hover responsive align='middle'>
              <CTableHead>
                <CTableRow>
                  <CTableHeaderCell>Module</CTableHeaderCell>
                  <CTableHeaderCell>Nhóm</CTableHeaderCell>
                  <CTableHeaderCell>Phiên bản</CTableHeaderCell>
                  <CTableHeaderCell>Tenant</CTableHeaderCell>
                  <CTableHeaderCell>Page</CTableHeaderCell>
                  <CTableHeaderCell>Instance</CTableHeaderCell>
                  <CTableHeaderCell>Trạng thái Page</CTableHeaderCell>
                  <CTableHeaderCell>Hành động</CTableHeaderCell>
                </CTableRow>
              </CTableHead>
              <CTableBody>
                {rows.length === 0 ? (
                  <CTableRow><CTableDataCell colSpan={8} className='text-center text-body-secondary'>Không có Module Type.</CTableDataCell></CTableRow>
                ) : rows.map((row) => (
                  <CTableRow key={row.code}>
                    <CTableDataCell>
                      <div className='fw-semibold'>{row.name}</div>
                      <code>{row.code}</code>
                      <div className='small text-body-secondary'>{row.description}</div>
                    </CTableDataCell>
                    <CTableDataCell>{row.group}</CTableDataCell>
                    <CTableDataCell>{row.version}</CTableDataCell>
                    <CTableDataCell>{row.usage.tenantCount}</CTableDataCell>
                    <CTableDataCell>{row.usage.pageCount}</CTableDataCell>
                    <CTableDataCell>{row.usage.instanceCount}</CTableDataCell>
                    <CTableDataCell>
                      <div className='d-flex flex-wrap gap-1'>
                        <CBadge color='warning'>Draft {row.usage.draftPageCount}</CBadge>
                        <CBadge color='success'>Published {row.usage.publishedPageCount}</CBadge>
                        <CBadge color='secondary'>Template {row.usage.templateCount}</CBadge>
                      </div>
                    </CTableDataCell>
                    <CTableDataCell>
                      <CButton size='sm' color='primary' variant='outline' onClick={() => openDetail(row)}>Chi tiết</CButton>
                    </CTableDataCell>
                  </CTableRow>
                ))}
              </CTableBody>
            </CTable>
          )}
        </CCardBody>
      </CCard>

      <CModal visible={Boolean(detail) || detailLoading} size='xl' scrollable onClose={() => setDetail(null)}>
        <CModalHeader><CModalTitle>{detail?.name || 'Chi tiết Module'}</CModalTitle></CModalHeader>
        <CModalBody>
          {detailLoading ? <CSpinner size='sm' /> : detail ? (
            <>
              <CRow className='g-3 mb-4'>
                <CCol md={8}>
                  <p className='mb-2'><strong>Code:</strong> <code>{detail.code}</code></p>
                  <p className='mb-2'><strong>Mô tả:</strong> {detail.description}</p>
                  <p className='mb-2'><strong>Nhóm:</strong> {detail.group}</p>
                  <p className='mb-2'><strong>Icon:</strong> {detail.icon}</p>
                </CCol>
                <CCol md={4}>
                  <p className='mb-2'><strong>Phiên bản:</strong> {detail.version}</p>
                  <p className='mb-2'><strong>Contract:</strong> {detail.contractVersion}</p>
                  <p className='mb-2'><strong>Schema:</strong> {detail.schemaVersion}</p>
                </CCol>
              </CRow>

              <CRow className='g-3 mb-4'>
                <CCol md={6}>
                  <CCard><CCardHeader><strong>Configuration Schema</strong></CCardHeader><CCardBody><pre className='mb-0 small'>{JSON.stringify(detail.configSchema, null, 2)}</pre></CCardBody></CCard>
                </CCol>
                <CCol md={6}>
                  <CCard><CCardHeader><strong>Parameter Schema</strong></CCardHeader><CCardBody><pre className='mb-0 small'>{JSON.stringify(detail.parameterSchema, null, 2)}</pre></CCardBody></CCard>
                </CCol>
                <CCol xs={12}>
                  <CCard><CCardHeader><strong>Default Configuration</strong></CCardHeader><CCardBody><pre className='mb-0 small'>{JSON.stringify(detail.defaultConfig, null, 2)}</pre></CCardBody></CCard>
                </CCol>
              </CRow>

              {(detail.tenants || []).length === 0 ? (
                <CAlert color='secondary'>Module chưa được sử dụng.</CAlert>
              ) : detail.tenants.map((tenant) => (
                <CCard key={tenant.tenantId} className='mb-3'>
                  <CCardHeader><strong>{tenant.tenantName || tenant.tenantCode}</strong> <code>{tenant.tenantCode}</code></CCardHeader>
                  <CCardBody>
                    {(tenant.pages || []).map((page) => (
                      <div key={page.documentId} className='d-flex justify-content-between align-items-start gap-3 border-bottom py-2'>
                        <div>
                          <div className='fw-semibold'>{page.title || page.slug}</div>
                          <div className='small text-body-secondary'>
                            <code>{page.slug}</code> • {page.status} • {page.isTemplate ? 'Template' : 'Page'}
                          </div>
                          <div className='small'>Instances: {(page.instances || []).join(', ')}</div>
                        </div>
                        <CButton
                          size='sm'
                          color='info'
                          variant='outline'
                          onClick={() => navigate(`/page-builder/pages?tenant=${encodeURIComponent(tenant.tenantCode)}&slug=${encodeURIComponent(page.slug)}&pageId=${encodeURIComponent(page.pageId)}`)}
                        >
                          Quản trị Page
                        </CButton>
                      </div>
                    ))}
                  </CCardBody>
                </CCard>
              ))}
            </>
          ) : null}
        </CModalBody>
        <CModalFooter>
          <CButton color='secondary' onClick={() => setDetail(null)}>Đóng</CButton>
        </CModalFooter>
      </CModal>
    </div>
  )
}
