import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import {
  CAlert,
  CBadge,
  CButton,
  CButtonGroup,
  CCard,
  CCardBody,
  CCardHeader,
  CCol,
  CFormCheck,
  CFormInput,
  CFormLabel,
  CFormSelect,
  CFormTextarea,
  CRow,
  CSpinner,
} from '@coreui/react'
import {
  archiveLearningObject,
  archiveLearningObjectCurriculumLink,
  attachLearningObjectCurriculumLinks,
  createContentBlock,
  deleteContentBlock,
  getContentBlocks,
  getCurriculumNodes,
  getCurriculumTrees,
  getLearningManagementBootstrap,
  getLearningObject,
  getLearningObjects,
  getLearningObjectCurriculumLinks,
  patchLearningObject,
  publishLearningObject,
  reorderContentBlocks,
  unpublishLearningObject,
  updateContentBlock,
} from '../services/learningObjectApi'

function getApiMessage(error, fallback) {
  return error?.response?.data?.error?.message || error?.response?.data?.message || error?.message || fallback
}

function getEntityId(entity) {
  if (!entity) return ''
  return entity.documentId || entity.id || ''
}

function mapRelationIds(values = []) {
  return (Array.isArray(values) ? values : []).map((item) => getEntityId(item)).filter(Boolean)
}

function emptyBlockForm(learningObject = '') {
  return {
    learningObject,
    type: 'text',
    title: '',
    content: '',
    htmlContent: '',
    order: '0',
    question: '',
    formula: '',
    visualAsset: '',
    contentBlockStatus: 'active',
  }
}

function parseJsonOrThrow(rawValue, label) {
  const text = String(rawValue || '').trim()
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    throw new Error(`${label} phải là JSON hợp lệ`)
  }
}

export default function LearningObjectEditorPage() {
  const { id } = useParams()
  const navigate = useNavigate()

  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [conflict, setConflict] = useState(false)
  const [activeTab, setActiveTab] = useState('content')

  const [bootstrap, setBootstrap] = useState(null)
  const [learningObject, setLearningObject] = useState(null)
  const [contentBlocks, setContentBlocks] = useState([])
  const [editingBlock, setEditingBlock] = useState(null)
  const [blockForm, setBlockForm] = useState(emptyBlockForm())

  const [curriculumTrees, setCurriculumTrees] = useState([])
  const [selectedTree, setSelectedTree] = useState('')
  const [curriculumNodes, setCurriculumNodes] = useState([])
  const [selectedNodes, setSelectedNodes] = useState([])
  const [selectedPurposes, setSelectedPurposes] = useState(['learn'])
  const [curriculumLinks, setCurriculumLinks] = useState([])

  const [classificationForm, setClassificationForm] = useState({
    subject: '',
    grade: '',
    knowledgeNodes: [],
    skills: [],
    difficulty: '',
    estimatedMinutes: '',
  })

  const [advancedForm, setAdvancedForm] = useState({
    code: '',
    slug: '',
    version: '',
    prerequisites: [],
    tags: '',
    metadata: '',
  })
  const [availableLearningObjects, setAvailableLearningObjects] = useState([])

  const difficulties = bootstrap?.difficulties || []
  const contentBlockTypes = bootstrap?.contentBlockTypes || []
  const contentBlockStatuses = bootstrap?.contentBlockStatuses || []
  const learningObjectStatuses = bootstrap?.learningObjectStatuses || []

  useEffect(() => {
    loadEditor()
  }, [id])

  function hydrateForms(detail) {
    setClassificationForm({
      subject: getEntityId(detail?.subject),
      grade: getEntityId(detail?.grade),
      knowledgeNodes: mapRelationIds(detail?.knowledgeNodes),
      skills: mapRelationIds(detail?.skills),
      difficulty: detail?.difficulty || '',
      estimatedMinutes: detail?.estimatedMinutes ? String(detail.estimatedMinutes) : '',
    })
    setAdvancedForm({
      code: detail?.code || '',
      slug: detail?.slug || '',
      version: detail?.version || '',
      prerequisites: mapRelationIds(detail?.prerequisites),
      tags: detail?.tags ? JSON.stringify(detail.tags, null, 2) : '',
      metadata: detail?.metadata ? JSON.stringify(detail.metadata, null, 2) : '',
    })
    setBlockForm((prev) => ({ ...emptyBlockForm(getEntityId(detail)), ...prev }))
  }

  async function loadEditor() {
    setLoading(true)
    setError('')
    setConflict(false)
    try {
      const [bootData, detail, contentPayload, treePayload, linkPayload, learningObjectPayload] = await Promise.all([
        getLearningManagementBootstrap(),
        getLearningObject(id),
        getContentBlocks(id).catch(() => ({ blocks: [] })),
        getCurriculumTrees({ status: 'draft', page: 1, pageSize: 100 }).catch(() => ({ data: [] })),
        getLearningObjectCurriculumLinks(id, { page: 1, pageSize: 100 }).catch(() => ({ data: [] })),
        getLearningObjects({ page: 1, pageSize: 200 }).catch(() => ({ data: [] })),
      ])
      const activeTreesPayload = await getCurriculumTrees({ status: 'active', page: 1, pageSize: 100 }).catch(() => ({ data: [] }))
      const trees = [...(treePayload?.data || []), ...(activeTreesPayload?.data || [])].filter((tree, index, all) =>
        all.findIndex((item) => getEntityId(item) === getEntityId(tree)) === index,
      )
      setBootstrap(bootData)
      setLearningObject(detail)
      setContentBlocks(Array.isArray(contentPayload?.blocks) ? contentPayload.blocks : [])
      setCurriculumTrees(trees)
      setCurriculumLinks(Array.isArray(linkPayload?.data) ? linkPayload.data : [])
      setAvailableLearningObjects((Array.isArray(learningObjectPayload?.data) ? learningObjectPayload.data : []).filter((item) => getEntityId(item) !== getEntityId(detail)))
      hydrateForms(detail)
    } catch (requestError) {
      setError(getApiMessage(requestError, 'Không thể tải Learning Object editor'))
    } finally {
      setLoading(false)
    }
  }

  async function runWithConflictHandling(action, fallbackMessage) {
    setSaving(true)
    setError('')
    setSuccess('')
    setConflict(false)
    try {
      const result = await action()
      return result
    } catch (requestError) {
      if (Number(requestError?.response?.status || 0) === 409) {
        setConflict(true)
      }
      setError(getApiMessage(requestError, fallbackMessage))
      return null
    } finally {
      setSaving(false)
    }
  }

  async function patchLearningObjectSection(payload, successMessage) {
    if (!learningObject) return null
    const response = await runWithConflictHandling(
      () => patchLearningObject(getEntityId(learningObject), { ...payload, expectedUpdatedAt: learningObject.updatedAt }),
      'Không thể lưu thay đổi',
    )
    if (!response) return null
    setLearningObject(response)
    hydrateForms(response)
    setSuccess(successMessage)
    return response
  }

  async function handleSaveClassification() {
    await patchLearningObjectSection({
      subject: classificationForm.subject || null,
      grade: classificationForm.grade || null,
      knowledgeNodes: classificationForm.knowledgeNodes,
      skills: classificationForm.skills,
      difficulty: classificationForm.difficulty || null,
      estimatedMinutes: classificationForm.estimatedMinutes === '' ? null : Number(classificationForm.estimatedMinutes),
    }, 'Đã lưu phân loại')
  }

  async function handleSaveAdvanced() {
    let tags = null
    let metadata = null
    try {
      tags = parseJsonOrThrow(advancedForm.tags, 'Tags')
      metadata = parseJsonOrThrow(advancedForm.metadata, 'Metadata')
    } catch (parseError) {
      setError(parseError.message)
      return
    }

    await patchLearningObjectSection({
      code: advancedForm.code,
      slug: advancedForm.slug || null,
      version: advancedForm.version || null,
      prerequisites: advancedForm.prerequisites,
      tags,
      metadata,
    }, 'Đã lưu thiết lập nâng cao')
  }

  async function handlePublish() {
    if (!learningObject) return
    const response = await runWithConflictHandling(
      () => publishLearningObject(getEntityId(learningObject), { expectedUpdatedAt: learningObject.updatedAt }),
      'Không thể publish Learning Object',
    )
    if (!response) return
    setLearningObject(response)
    hydrateForms(response)
    setSuccess('Đã publish Learning Object')
  }

  async function handleUnpublish() {
    if (!learningObject) return
    const response = await runWithConflictHandling(
      () => unpublishLearningObject(getEntityId(learningObject), { expectedUpdatedAt: learningObject.updatedAt }),
      'Không thể unpublish Learning Object',
    )
    if (!response) return
    setLearningObject(response)
    hydrateForms(response)
    setSuccess('Đã chuyển về draft')
  }

  async function handleArchive() {
    if (!learningObject) return
    const response = await runWithConflictHandling(
      () => archiveLearningObject(getEntityId(learningObject), { expectedUpdatedAt: learningObject.updatedAt }),
      'Không thể archive Learning Object',
    )
    if (!response) return
    setLearningObject(response)
    hydrateForms(response)
    setSuccess('Đã archive Learning Object')
  }

  async function refreshContentBlocks() {
    if (!learningObject) return
    const payload = await getContentBlocks(getEntityId(learningObject))
    setContentBlocks(Array.isArray(payload?.blocks) ? payload.blocks : [])
  }

  async function handleSaveBlock() {
    if (!learningObject) return
    const payload = {
      learningObject: getEntityId(learningObject),
      type: blockForm.type,
      title: blockForm.title || null,
      content: blockForm.content || null,
      htmlContent: blockForm.htmlContent || null,
      order: Number(blockForm.order || 0),
      question: blockForm.question || null,
      formula: blockForm.formula || null,
      visualAsset: blockForm.visualAsset || null,
      contentBlockStatus: blockForm.contentBlockStatus,
    }

    await runWithConflictHandling(async () => {
      if (editingBlock) {
        await updateContentBlock(getEntityId(editingBlock), payload)
      } else {
        await createContentBlock(payload)
      }
      await refreshContentBlocks()
      setEditingBlock(null)
      setBlockForm(emptyBlockForm(getEntityId(learningObject)))
    }, 'Không thể lưu Content Block')
    setSuccess(editingBlock ? 'Đã cập nhật block' : 'Đã thêm block')
  }

  async function handleDeleteBlock(block) {
    await runWithConflictHandling(async () => {
      await deleteContentBlock(getEntityId(block))
      await refreshContentBlocks()
    }, 'Không thể xóa block')
    setSuccess('Đã xóa block')
  }

  async function moveBlock(block, direction) {
    if (!learningObject) return
    const sorted = [...contentBlocks].sort((a, b) => a.order - b.order)
    const currentIndex = sorted.findIndex((item) => getEntityId(item) === getEntityId(block))
    const targetIndex = direction === 'up' ? currentIndex - 1 : currentIndex + 1
    if (currentIndex < 0 || targetIndex < 0 || targetIndex >= sorted.length) return
    const swapped = [...sorted]
    const tmp = swapped[currentIndex]
    swapped[currentIndex] = swapped[targetIndex]
    swapped[targetIndex] = tmp
    const orderedBlockIds = swapped.map((item) => getEntityId(item))

    await runWithConflictHandling(async () => {
      const payload = await reorderContentBlocks({
        learningObject: getEntityId(learningObject),
        orderedBlockIds,
      })
      setContentBlocks(Array.isArray(payload?.blocks) ? payload.blocks : [])
    }, 'Không thể đổi thứ tự block')
    setSuccess('Đã cập nhật thứ tự block')
  }

  async function refreshCurriculumLinks() {
    if (!learningObject) return
    const payload = await getLearningObjectCurriculumLinks(getEntityId(learningObject), { page: 1, pageSize: 100 })
    setCurriculumLinks(Array.isArray(payload?.data) ? payload.data : [])
  }

  async function loadTreeNodes(treeRef) {
    setSelectedTree(treeRef)
    setSelectedNodes([])
    if (!treeRef) {
      setCurriculumNodes([])
      return
    }
    const payload = await getCurriculumNodes(treeRef, { page: 1, pageSize: 100 })
    setCurriculumNodes(Array.isArray(payload?.data) ? payload.data : [])
  }

  async function handleAttachCurriculum() {
    if (!learningObject || !selectedNodes.length || !selectedPurposes.length) {
      setError('Chọn node và purpose trước khi lưu liên kết')
      return
    }
    await runWithConflictHandling(async () => {
      await attachLearningObjectCurriculumLinks(getEntityId(learningObject), {
        structuredNodes: selectedNodes,
        purposes: selectedPurposes,
      })
      await refreshCurriculumLinks()
      setSelectedNodes([])
    }, 'Không thể lưu liên kết chương trình')
    setSuccess('Đã lưu liên kết chương trình')
  }

  async function handleArchiveLink(link) {
    await runWithConflictHandling(async () => {
      await archiveLearningObjectCurriculumLink(getEntityId(link))
      await refreshCurriculumLinks()
    }, 'Không thể archive liên kết')
    setSuccess('Đã archive liên kết')
  }

  async function handleReattachLink(link) {
    if (!learningObject || !link?.structuredNode) return
    await runWithConflictHandling(async () => {
      await attachLearningObjectCurriculumLinks(getEntityId(learningObject), {
        structuredNode: getEntityId(link.structuredNode),
        purpose: link.purpose,
      })
      await refreshCurriculumLinks()
    }, 'Không thể kích hoạt lại liên kết')
    setSuccess('Đã kích hoạt lại liên kết')
  }

  const sortedBlocks = useMemo(
    () => [...contentBlocks].sort((a, b) => a.order - b.order),
    [contentBlocks],
  )

  if (loading) {
    return (
      <div className='py-4 d-flex align-items-center gap-2'>
        <CSpinner size='sm' />
        <span>Đang tải Learning Object editor...</span>
      </div>
    )
  }

  if (!learningObject) {
    return <CAlert color='danger'>Không tìm thấy Learning Object</CAlert>
  }

  return (
    <div className='container-fluid py-4'>
      <CCard className='border-0 shadow-sm mb-3'>
        <CCardHeader className='bg-white d-flex justify-content-between align-items-center flex-wrap gap-2'>
          <div>
            <div className='fw-semibold'>{learningObject.title || learningObject.code}</div>
            <div className='small text-body-secondary'>
              {learningObject.code} · {learningObject.slug || 'no-slug'} · cập nhật {learningObject.updatedAt ? new Date(learningObject.updatedAt).toLocaleString() : '-'}
            </div>
          </div>
          <div className='d-flex gap-2 flex-wrap'>
            <CBadge color={learningObject.learningObjectStatus === 'active' ? 'success' : learningObject.learningObjectStatus === 'archived' ? 'secondary' : 'warning'}>
              {learningObject.learningObjectStatus}
            </CBadge>
            <CButton color='secondary' variant='outline' onClick={() => navigate('/learning/learning-objects')}>Quay lại</CButton>
            <CButton color='success' onClick={handlePublish} disabled={saving}>Publish</CButton>
            <CButton color='warning' variant='outline' onClick={handleUnpublish} disabled={saving}>Unpublish</CButton>
            <CButton color='danger' variant='outline' onClick={handleArchive} disabled={saving}>Archive</CButton>
          </div>
        </CCardHeader>
        <CCardBody>
          {success ? <CAlert color='success'>{success}</CAlert> : null}
          {error ? <CAlert color='danger'>{error}</CAlert> : null}
          {conflict ? (
            <CAlert color='warning' className='d-flex justify-content-between align-items-center'>
              <span>Dữ liệu đã được thay đổi ở phiên khác.</span>
              <CButton size='sm' color='warning' variant='outline' onClick={loadEditor}>Tải lại</CButton>
            </CAlert>
          ) : null}

          <CButtonGroup className='mb-3'>
            <CButton color={activeTab === 'content' ? 'primary' : 'secondary'} variant={activeTab === 'content' ? undefined : 'outline'} onClick={() => setActiveTab('content')}>Nội dung</CButton>
            <CButton color={activeTab === 'curriculum' ? 'primary' : 'secondary'} variant={activeTab === 'curriculum' ? undefined : 'outline'} onClick={() => setActiveTab('curriculum')}>Liên kết chương trình</CButton>
            <CButton color={activeTab === 'classification' ? 'primary' : 'secondary'} variant={activeTab === 'classification' ? undefined : 'outline'} onClick={() => setActiveTab('classification')}>Phân loại</CButton>
            <CButton color={activeTab === 'advanced' ? 'primary' : 'secondary'} variant={activeTab === 'advanced' ? undefined : 'outline'} onClick={() => setActiveTab('advanced')}>Thiết lập nâng cao</CButton>
          </CButtonGroup>

          {activeTab === 'content' ? (
            <CRow className='g-3'>
              <CCol lg={7}>
                <CCard className='border'>
                  <CCardHeader>Danh sách Content Block</CCardHeader>
                  <CCardBody className='d-flex flex-column gap-2'>
                    {sortedBlocks.length === 0 ? <div className='text-body-secondary'>Chưa có block nào.</div> : sortedBlocks.map((block) => (
                      <div key={getEntityId(block)} className='border rounded p-2 d-flex justify-content-between align-items-start gap-2'>
                        <div>
                          <div className='fw-semibold'>#{block.order} · {block.type}</div>
                          <div>{block.title || '(không tiêu đề)'}</div>
                          <div className='small text-body-secondary'>{block.contentBlockStatus}</div>
                        </div>
                        <div className='d-flex gap-1'>
                          <CButton size='sm' color='secondary' variant='outline' onClick={() => moveBlock(block, 'up')}>↑</CButton>
                          <CButton size='sm' color='secondary' variant='outline' onClick={() => moveBlock(block, 'down')}>↓</CButton>
                          <CButton size='sm' color='info' variant='outline' onClick={() => {
                            setEditingBlock(block)
                            setBlockForm({
                              learningObject: getEntityId(learningObject),
                              type: block.type || 'text',
                              title: block.title || '',
                              content: block.content || '',
                              htmlContent: block.htmlContent || '',
                              order: String(block.order ?? 0),
                              question: getEntityId(block.question),
                              formula: getEntityId(block.formula),
                              visualAsset: getEntityId(block.visualAsset),
                              contentBlockStatus: block.contentBlockStatus || 'active',
                            })
                          }}>Sửa</CButton>
                          <CButton size='sm' color='danger' variant='outline' onClick={() => handleDeleteBlock(block)}>Xóa</CButton>
                        </div>
                      </div>
                    ))}
                  </CCardBody>
                </CCard>
              </CCol>
              <CCol lg={5}>
                <CCard className='border'>
                  <CCardHeader>{editingBlock ? 'Sửa block' : 'Thêm block'}</CCardHeader>
                  <CCardBody>
                    <CRow className='g-2'>
                      <CCol xs={6}>
                        <CFormLabel>Loại</CFormLabel>
                        <CFormSelect value={blockForm.type} onChange={(event) => setBlockForm((prev) => ({ ...prev, type: event.target.value }))}>
                          {contentBlockTypes.map((type) => <option key={type} value={type}>{type}</option>)}
                        </CFormSelect>
                      </CCol>
                      <CCol xs={6}>
                        <CFormLabel>Trạng thái</CFormLabel>
                        <CFormSelect value={blockForm.contentBlockStatus} onChange={(event) => setBlockForm((prev) => ({ ...prev, contentBlockStatus: event.target.value }))}>
                          {contentBlockStatuses.map((status) => <option key={status} value={status}>{status}</option>)}
                        </CFormSelect>
                      </CCol>
                      <CCol xs={12}>
                        <CFormLabel>Tiêu đề</CFormLabel>
                        <CFormInput value={blockForm.title} onChange={(event) => setBlockForm((prev) => ({ ...prev, title: event.target.value }))} />
                      </CCol>
                      <CCol xs={12}>
                        <CFormLabel>Nội dung text</CFormLabel>
                        <CFormTextarea rows={4} value={blockForm.content} onChange={(event) => setBlockForm((prev) => ({ ...prev, content: event.target.value }))} />
                      </CCol>
                      <CCol xs={12}>
                        <CFormLabel>Nội dung HTML</CFormLabel>
                        <CFormTextarea rows={4} value={blockForm.htmlContent} onChange={(event) => setBlockForm((prev) => ({ ...prev, htmlContent: event.target.value }))} />
                      </CCol>
                      <CCol xs={12} className='d-flex gap-2'>
                        <CButton color='primary' onClick={handleSaveBlock} disabled={saving}>{saving ? 'Đang lưu...' : 'Lưu block'}</CButton>
                        {editingBlock ? <CButton color='secondary' variant='outline' onClick={() => { setEditingBlock(null); setBlockForm(emptyBlockForm(getEntityId(learningObject))) }}>Hủy sửa</CButton> : null}
                      </CCol>
                    </CRow>
                  </CCardBody>
                </CCard>
              </CCol>
            </CRow>
          ) : null}

          {activeTab === 'curriculum' ? (
            <CRow className='g-3'>
              <CCol md={5}>
                <CFormLabel>Structured Tree</CFormLabel>
                <CFormSelect value={selectedTree} onChange={(event) => loadTreeNodes(event.target.value)}>
                  <option value=''>Chọn tree</option>
                  {curriculumTrees.map((tree) => (
                    <option key={getEntityId(tree)} value={getEntityId(tree)}>{tree.treeCode} - {tree.title} ({tree.status})</option>
                  ))}
                </CFormSelect>
              </CCol>
              <CCol md={7}>
                <CFormLabel>Purpose</CFormLabel>
                <div className='d-flex gap-3'>
                  {['learn', 'practice', 'assess'].map((purpose) => (
                    <CFormCheck
                      key={purpose}
                      type='checkbox'
                      label={purpose}
                      checked={selectedPurposes.includes(purpose)}
                      onChange={() => setSelectedPurposes((prev) => prev.includes(purpose) ? prev.filter((item) => item !== purpose) : [...prev, purpose])}
                    />
                  ))}
                </div>
              </CCol>
              <CCol xs={12}>
                <div className='border rounded p-2' style={{ maxHeight: 250, overflowY: 'auto' }}>
                  {curriculumNodes.map((node) => (
                    <label key={getEntityId(node)} className='d-flex gap-2 py-1 align-items-start'>
                      <input
                        type='checkbox'
                        checked={selectedNodes.includes(getEntityId(node))}
                        onChange={() => setSelectedNodes((prev) => prev.includes(getEntityId(node)) ? prev.filter((item) => item !== getEntityId(node)) : [...prev, getEntityId(node)])}
                        disabled={node.status === 'archived'}
                      />
                      <span>
                        <strong>{node.keyCode}</strong> {node.title || node.body || ''}
                        <div className='small text-body-secondary'>{node.nodeType?.typeCode || 'node'} · {node.status}</div>
                      </span>
                    </label>
                  ))}
                </div>
              </CCol>
              <CCol xs={12}>
                <CButton color='primary' onClick={handleAttachCurriculum} disabled={saving}>Lưu liên kết</CButton>
              </CCol>
              <CCol xs={12}>
                <CCard className='border'>
                  <CCardHeader>Liên kết hiện có</CCardHeader>
                  <CCardBody className='d-flex flex-column gap-2'>
                    {curriculumLinks.map((link) => (
                      <div key={getEntityId(link)} className='border rounded p-2 d-flex justify-content-between align-items-center gap-2'>
                        <div>
                          <div><strong>{link.structuredNode?.keyCode || '-'}</strong> {link.structuredNode?.title || '-'}</div>
                          <div className='small text-body-secondary'>{link.purpose} · {link.status}</div>
                        </div>
                        <div className='d-flex gap-2'>
                          {link.status === 'active'
                            ? <CButton size='sm' color='secondary' variant='outline' onClick={() => handleArchiveLink(link)}>Archive</CButton>
                            : <CButton size='sm' color='primary' variant='outline' onClick={() => handleReattachLink(link)}>Reattach</CButton>}
                        </div>
                      </div>
                    ))}
                  </CCardBody>
                </CCard>
              </CCol>
            </CRow>
          ) : null}

          {activeTab === 'classification' ? (
            <CRow className='g-3'>
              <CCol md={6}>
                <CFormLabel>Subject</CFormLabel>
                <CFormSelect value={classificationForm.subject} onChange={(event) => setClassificationForm((prev) => ({ ...prev, subject: event.target.value }))}>
                  <option value=''>Chọn subject</option>
                  {(bootstrap?.subjects || []).map((item) => <option key={getEntityId(item)} value={getEntityId(item)}>{item.title || item.code}</option>)}
                </CFormSelect>
              </CCol>
              <CCol md={6}>
                <CFormLabel>Grade</CFormLabel>
                <CFormSelect value={classificationForm.grade} onChange={(event) => setClassificationForm((prev) => ({ ...prev, grade: event.target.value }))}>
                  <option value=''>Chọn grade</option>
                  {(bootstrap?.grades || []).map((item) => <option key={getEntityId(item)} value={getEntityId(item)}>{item.title || item.code}</option>)}
                </CFormSelect>
              </CCol>
              <CCol md={6}>
                <CFormLabel>Knowledge Nodes</CFormLabel>
                <CFormSelect multiple value={classificationForm.knowledgeNodes} style={{ minHeight: 140 }} onChange={(event) => setClassificationForm((prev) => ({ ...prev, knowledgeNodes: Array.from(event.target.selectedOptions).map((option) => option.value) }))}>
                  {(bootstrap?.knowledgeNodes || []).map((item) => <option key={getEntityId(item)} value={getEntityId(item)}>{item.title || item.code}</option>)}
                </CFormSelect>
              </CCol>
              <CCol md={6}>
                <CFormLabel>Skills</CFormLabel>
                <CFormSelect multiple value={classificationForm.skills} style={{ minHeight: 140 }} onChange={(event) => setClassificationForm((prev) => ({ ...prev, skills: Array.from(event.target.selectedOptions).map((option) => option.value) }))}>
                  {(bootstrap?.skills || []).map((item) => <option key={getEntityId(item)} value={getEntityId(item)}>{item.title || item.code}</option>)}
                </CFormSelect>
              </CCol>
              <CCol md={6}>
                <CFormLabel>Difficulty</CFormLabel>
                <CFormSelect value={classificationForm.difficulty} onChange={(event) => setClassificationForm((prev) => ({ ...prev, difficulty: event.target.value }))}>
                  <option value=''>Chọn độ khó</option>
                  {difficulties.map((item) => <option key={item} value={item}>{item}</option>)}
                </CFormSelect>
              </CCol>
              <CCol md={6}>
                <CFormLabel>Estimated Minutes</CFormLabel>
                <CFormInput value={classificationForm.estimatedMinutes} onChange={(event) => setClassificationForm((prev) => ({ ...prev, estimatedMinutes: event.target.value }))} />
              </CCol>
              <CCol xs={12}>
                <CButton color='primary' onClick={handleSaveClassification} disabled={saving}>Lưu phân loại</CButton>
              </CCol>
            </CRow>
          ) : null}

          {activeTab === 'advanced' ? (
            <CRow className='g-3'>
              <CCol md={4}>
                <CFormLabel>Code</CFormLabel>
                <CFormInput value={advancedForm.code} onChange={(event) => setAdvancedForm((prev) => ({ ...prev, code: event.target.value }))} />
              </CCol>
              <CCol md={4}>
                <CFormLabel>Slug</CFormLabel>
                <CFormInput value={advancedForm.slug} onChange={(event) => setAdvancedForm((prev) => ({ ...prev, slug: event.target.value }))} />
              </CCol>
              <CCol md={4}>
                <CFormLabel>Version</CFormLabel>
                <CFormInput value={advancedForm.version} onChange={(event) => setAdvancedForm((prev) => ({ ...prev, version: event.target.value }))} />
              </CCol>
              <CCol xs={12}>
                <CFormLabel>Prerequisites</CFormLabel>
                <CFormSelect multiple value={advancedForm.prerequisites} style={{ minHeight: 130 }} onChange={(event) => setAdvancedForm((prev) => ({ ...prev, prerequisites: Array.from(event.target.selectedOptions).map((option) => option.value) }))}>
                  {availableLearningObjects.map((item) => <option key={getEntityId(item)} value={getEntityId(item)}>{item.title || item.code}</option>)}
                </CFormSelect>
              </CCol>
              <CCol md={6}>
                <CFormLabel>Tags (JSON)</CFormLabel>
                <CFormTextarea rows={6} value={advancedForm.tags} onChange={(event) => setAdvancedForm((prev) => ({ ...prev, tags: event.target.value }))} />
              </CCol>
              <CCol md={6}>
                <CFormLabel>Metadata (JSON)</CFormLabel>
                <CFormTextarea rows={6} value={advancedForm.metadata} onChange={(event) => setAdvancedForm((prev) => ({ ...prev, metadata: event.target.value }))} />
              </CCol>
              <CCol xs={12}>
                <CButton color='primary' onClick={handleSaveAdvanced} disabled={saving}>Lưu nâng cao</CButton>
              </CCol>
            </CRow>
          ) : null}
        </CCardBody>
      </CCard>

      <div className='small text-body-secondary'>
        Trạng thái khả dụng: {learningObjectStatuses.join(', ')}
      </div>
    </div>
  )
}
